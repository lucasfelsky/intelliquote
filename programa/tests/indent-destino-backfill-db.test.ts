import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACAO_AUDITORIA, executarBackfillDestino } from '../src/utils/indentDestinoBackfill';
import { bancoDaUrl } from '../src/utils/forecastCatalogoBackfill';

// Banco descartavel (scripts/test-critical-local.mjs). Sem RUN_DB_TESTS=true o arquivo e pulado.
// Dados 100% sinteticos (repo publico); e-mails @local.test.
const run = process.env.RUN_DB_TESTS === 'true';
const tag = `DESTBF-${Date.now()}`;

describe.skipIf(!run)('Backfill do destino das cotacoes do Indent em Postgres isolado', () => {
  let prisma: any;
  let supplierId: number;
  const quoteIds: Record<string, number> = {};
  const requestIds: number[] = [];
  let seq = 0;

  async function seed(
    key: string,
    opts: { status?: string; destination?: string | null; tokens: Array<{ port: string; reason?: string | null; at?: string }> },
  ): Promise<void> {
    seq += 1;
    const req = await prisma.indentRequest.create({
      data: { origin: 'IQ_INDENT', ownerName: `Dono ${tag}`, processNumber: `${900 + seq}/26` },
    });
    requestIds.push(req.id);
    const quote = await prisma.indentQuote.create({
      data: {
        requestId: req.id,
        supplierId,
        status: opts.status ?? 'ENVIADA',
        currency: 'USD',
        incoterm: 'CFR',
        destination: opts.destination ?? null,
      },
    });
    quoteIds[key] = quote.id;
    let n = 0;
    for (const t of opts.tokens) {
      n += 1;
      await prisma.indentPortalToken.create({
        data: {
          quoteId: quote.id,
          supplierId,
          recipientEmail: `forn${n}@local.test`,
          tokenHash: `${tag}-${key}-${n}`,
          expiresAt: new Date('2027-01-01T00:00:00.000Z'),
          revokedReason: t.reason ?? null,
          destinationPort: t.port,
          createdById: 1,
          createdAt: new Date(t.at ?? `2026-01-0${n}T10:00:00.000Z`),
        },
      });
    }
  }

  const ids = () => Object.values(quoteIds);
  const destinos = async (): Promise<Record<string, string | null>> => {
    const rows = await prisma.indentQuote.findMany({ where: { id: { in: ids() } } });
    return Object.fromEntries(Object.entries(quoteIds).map(([k, id]) => [k, rows.find((r: any) => r.id === id).destination]));
  };
  const auditorias = () => prisma.auditLog.count({ where: { action: ACAO_AUDITORIA, entityId: { in: ids().map(String) } } });

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL!);
    if (url.hostname !== '127.0.0.1' || url.pathname !== '/iq_critical_test') {
      throw new Error('Execute scripts/test-critical-local.mjs para usar um banco descartavel.');
    }
    ({ prisma } = await import('../src/lib/prisma'));

    const supplier = await prisma.indentSupplier.create({ data: { name: `Fornecedor ${tag}`, nameKey: tag.toLowerCase() } });
    supplierId = supplier.id;

    await seed('derivavel', { tokens: [{ port: 'PortoTeste A' }, { port: 'PortoTeste A' }] });
    await seed('branco', { destination: '  ', tokens: [{ port: 'PortoTeste B' }] });
    await seed('ambiguo', { tokens: [{ port: 'PortoTeste A' }, { port: 'PortoTeste B' }] });
    await seed('semDestino', { tokens: [] });
    await seed('invalido', { tokens: [{ port: 'X'.repeat(81) }] });
    await seed('rascunho', { status: 'RASCUNHO', tokens: [{ port: 'PortoTeste A' }] });
    await seed('preenchido', { destination: 'PortoTeste Manual', tokens: [{ port: 'PortoTeste A' }] });
    await seed('falhou', {
      tokens: [{ port: 'PortoTeste X', reason: 'send_failed', at: '2026-01-01T10:00:00.000Z' }, { port: 'PortoTeste Y', at: '2026-01-02T10:00:00.000Z' }],
    });
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.auditLog.deleteMany({ where: { action: ACAO_AUDITORIA, entityId: { in: ids().map(String) } } });
      await prisma.indentPortalToken.deleteMany({ where: { tokenHash: { startsWith: tag } } });
      await prisma.indentQuote.deleteMany({ where: { id: { in: ids() } } });
      await prisma.indentRequest.deleteMany({ where: { id: { in: requestIds } } });
      if (supplierId) await prisma.indentSupplier.deleteMany({ where: { id: supplierId } });
    }
    await prisma?.$disconnect();
  });

  it('dry-run no banco real nao altera nada', async () => {
    const antes = { destinos: await destinos(), audit: await auditorias() };
    const rel = await executarBackfillDestino(prisma, { aplicar: false, ids: ids(), limite: null });
    expect(rel.porClassificacao).toMatchObject({
      DERIVAVEL: 3,
      AMBIGUO: 1,
      SEM_DESTINO: 1,
      INVALIDO: 1,
      RASCUNHO: 1,
      JA_PREENCHIDO: 1,
    });
    expect(rel.porResultado.SERIA_GRAVADA).toBe(3);
    expect({ destinos: await destinos(), audit: await auditorias() }).toEqual(antes);
  });

  it('apply grava so DERIVAVEL, audita cada uma e a 2a rodada nao faz nada', async () => {
    const rel = await executarBackfillDestino(prisma, { aplicar: true, ids: ids(), limite: null });
    expect(rel.porResultado).toMatchObject({ GRAVADA: 3, MUDOU: 0 });
    expect(await destinos()).toEqual({
      derivavel: 'PortoTeste A',
      branco: 'PortoTeste B',
      ambiguo: null,
      semDestino: null,
      invalido: null,
      rascunho: null,
      preenchido: 'PortoTeste Manual',
      falhou: 'PortoTeste Y',
    });
    expect(await auditorias()).toBe(3);
    const log = await prisma.auditLog.findFirst({ where: { action: ACAO_AUDITORIA, entityId: String(quoteIds.branco) } });
    expect(log.entityType).toBe('indent_quote');
    expect(log.performedById).toBeNull();
    expect(log.beforeData).toEqual({ destination: '  ' });
    expect(log.afterData).toEqual({ destination: 'PortoTeste B' });
    expect(log.metadata).toMatchObject({ rule: 'token-unico-v1', source: 'backfill-script' });

    const de = await executarBackfillDestino(prisma, { aplicar: true, ids: ids(), limite: null });
    expect(de.porResultado.GRAVADA).toBe(0);
    expect(de.porClassificacao.DERIVAVEL).toBe(0);
    expect(await auditorias()).toBe(3);
  });

  describe('casca (ts-node)', () => {
    const cwd = path.join(__dirname, '..');
    const rodar = (...args: string[]) =>
      spawnSync(process.execPath, ['node_modules/ts-node/dist/bin.js', '--transpile-only', 'scripts/indent-destino-backfill.ts', ...args], {
        cwd,
        env: process.env,
        encoding: 'utf8',
      });

    it('dry-run: exit 0, stdout sem segredo', () => {
      const r = rodar();
      expect(r.status).toBe(0);
      expect(r.stdout).toContain('DRY-RUN');
      expect(r.stdout).not.toContain('local-test-only');
      expect(r.stdout).not.toContain('postgresql://');
    });

    it('--apply sem --confirmo-banco: exit 2 e nada gravado', () => {
      const r = rodar('--apply');
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('--confirmo-banco');
    });

    it('--apply com --confirmo-banco e --id grava uma cotacao nova', async () => {
      await seed('casca', { tokens: [{ port: 'PortoTeste C' }] });
      const r = rodar('--apply', '--confirmo-banco', bancoDaUrl(process.env.DATABASE_URL!), '--id', String(quoteIds.casca));
      expect(r.status).toBe(0);
      expect(r.stdout).toContain('APPLY');
      expect(r.stdout).not.toContain('postgresql://');
      expect((await destinos()).casca).toBe('PortoTeste C');
    });
  });
});
