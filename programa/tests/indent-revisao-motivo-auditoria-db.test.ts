import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { executarAuditoriaMotivo } from '../src/utils/indentRevisaoMotivoAuditoria';

// Banco descartavel (scripts/test-critical-local.mjs). Sem RUN_DB_TESTS=true o arquivo e pulado.
// Dados 100% sinteticos (repo publico); e-mails @local.test.
const run = process.env.RUN_DB_TESTS === 'true';
const tag = `MOTAUD-${Date.now()}`;
const CITA = `Volume cut for Cliente Exemplo Ltda ${tag}`;
const NEUTRO = `Volume reduced after review ${tag}`;
const FUTURO = new Date('2099-01-01T00:00:00.000Z');
const ENVIO = new Date('2026-12-01T10:00:00.000Z');

describe.skipIf(!run)('Auditoria do motivo da revisao do Indent em Postgres isolado', () => {
  let prisma: any;
  let clientId: number;
  let supplierSemParceria: number;
  let supplierComParceria: number;
  const quoteIds: Record<string, number> = {};
  const requestIds: number[] = [];
  const csvs: string[] = [];
  let seq = 0;

  async function seed(
    key: string,
    opts: { status: string; revision?: number; reason: string | null; parceria?: boolean; token?: boolean; respondedAt?: Date | null },
  ): Promise<void> {
    seq += 1;
    const req = await prisma.indentRequest.create({
      data: { origin: 'IQ_INDENT', ownerName: `Dono ${tag}`, processNumber: `${800 + seq}/26`, clientId },
    });
    requestIds.push(req.id);
    const quote = await prisma.indentQuote.create({
      data: {
        requestId: req.id,
        supplierId: opts.parceria ? supplierComParceria : supplierSemParceria,
        status: opts.status,
        revision: opts.revision ?? 2,
        currency: 'USD',
        incoterm: 'CFR',
        revisionReason: opts.reason,
        sentAt: opts.status === 'RASCUNHO' ? null : ENVIO,
        respondedAt: opts.respondedAt ?? null,
      },
    });
    quoteIds[key] = quote.id;
    if (opts.token) {
      await prisma.indentPortalToken.create({
        data: {
          quoteId: quote.id,
          supplierId: quote.supplierId,
          recipientEmail: `forn-${key}@local.test`,
          tokenHash: `${tag}-${key}`,
          expiresAt: FUTURO,
          destinationPort: 'PortoTeste A',
          createdById: 1,
        },
      });
    }
  }

  const ids = () => Object.values(quoteIds);
  const fotoDoBanco = async () => {
    const rows = await prisma.indentQuote.findMany({ where: { id: { in: ids() } }, orderBy: { id: 'asc' } });
    return {
      quotes: rows.map((r: any) => [r.id, r.updatedAt.toISOString(), r.revisionReason, r.status]),
      audit: await prisma.auditLog.count(),
      tokens: await prisma.indentPortalToken.count({ where: { tokenHash: { startsWith: tag } } }),
    };
  };

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL!);
    if (url.hostname !== '127.0.0.1' || url.pathname !== '/iq_critical_test') {
      throw new Error('Execute scripts/test-critical-local.mjs para usar um banco descartavel.');
    }
    ({ prisma } = await import('../src/lib/prisma'));

    clientId = (await prisma.indentClient.create({ data: { name: `Cliente Exemplo Ltda ${tag}` } })).id;
    supplierSemParceria = (
      await prisma.indentSupplier.create({ data: { name: `Acme Chemicals ${tag}`, nameKey: `${tag.toLowerCase()}-a`, hasPartnership: false } })
    ).id;
    supplierComParceria = (
      await prisma.indentSupplier.create({ data: { name: `Acme Parceira ${tag}`, nameKey: `${tag.toLowerCase()}-b`, hasPartnership: true } })
    ).id;

    await seed('r1', { status: 'ENVIADA', revision: 1, reason: null, token: true });
    await seed('rascunhoBarrado', { status: 'RASCUNHO', reason: CITA });
    await seed('rascunhoLeva', { status: 'RASCUNHO', reason: NEUTRO });
    await seed('visivel', { status: 'ENVIADA', reason: NEUTRO, token: true });
    await seed('omitido', { status: 'ENVIADA', reason: CITA, token: true });
    await seed('parceria', { status: 'ENVIADA', reason: CITA, token: true, parceria: true });
    await seed('respondida', { status: 'RESPONDIDA', reason: CITA, token: true, respondedAt: new Date('2026-12-02T10:00:00.000Z') });
    await seed('emBranco', { status: 'ENVIADA', reason: '   ', token: true });
  });

  afterAll(async () => {
    for (const f of csvs) fs.rmSync(f, { force: true });
    if (prisma) {
      await prisma.indentPortalToken.deleteMany({ where: { tokenHash: { startsWith: tag } } });
      await prisma.indentQuote.deleteMany({ where: { id: { in: ids() } } });
      await prisma.indentRequest.deleteMany({ where: { id: { in: requestIds } } });
      if (clientId) await prisma.indentClient.deleteMany({ where: { id: clientId } });
      await prisma.indentSupplier.deleteMany({ where: { id: { in: [supplierSemParceria, supplierComParceria].filter(Boolean) } } });
    }
    await prisma?.$disconnect();
  });

  it('executor com ids: contagens exatas e o banco fica IDENTICO', async () => {
    const antes = await fotoDoBanco();
    const rel = await executarAuditoriaMotivo(prisma, { ids: ids(), agora: new Date() });
    expect(rel.contagem).toEqual({
      lidas: 7, // a R1 nao entra (revision > 1)
      comMotivo: 6,
      emBranco: 1,
      enviadas: 4,
      barradas: 3, // rascunhoBarrado, omitido e respondida (sem parceria, citam o cliente)
      visiveisNoPortal: 2,
      rascunhosQueLevamMotivo: 1,
      naoEncontradas: 1,
    });
    const porId = new Map(rel.linhas.map((l) => [l.quoteId, l.situacao]));
    expect(porId.get(quoteIds.rascunhoBarrado)).toBe('RASCUNHO_BARRADO_NO_ENVIO');
    expect(porId.get(quoteIds.rascunhoLeva)).toBe('RASCUNHO_VAI_NO_ENVIO');
    expect(porId.get(quoteIds.visivel)).toBe('VISIVEL_NO_PORTAL');
    expect(porId.get(quoteIds.omitido)).toBe('OMITIDO_NO_PORTAL');
    expect(porId.get(quoteIds.parceria)).toBe('VISIVEL_NO_PORTAL');
    expect(porId.get(quoteIds.respondida)).toBe('FORA_DO_PORTAL');
    expect(porId.get(quoteIds.r1)).toBe('NAO_ENCONTRADA');
    expect(porId.has(quoteIds.emBranco)).toBe(false);
    expect(await fotoDoBanco()).toEqual(antes);
  });

  it('o banco recusa escrita dentro da transacao de leitura', async () => {
    await expect(
      prisma.$transaction(async (tx: any) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        await tx.indentQuote.update({ where: { id: quoteIds.visivel }, data: { revisionReason: 'x' } });
      }),
    ).rejects.toThrow();
  });

  describe('casca (ts-node)', () => {
    const cwd = path.join(__dirname, '..');
    const rodar = (args: string[], env: NodeJS.ProcessEnv = process.env) =>
      spawnSync(process.execPath, ['node_modules/ts-node/dist/bin.js', '--transpile-only', 'scripts/indent-revisao-motivo-auditoria.ts', ...args], {
        cwd,
        env,
        encoding: 'utf8',
      });
    const naoVazou = (texto: string) => {
      expect(texto).not.toContain('postgresql://');
      expect(texto).not.toContain('local-test-only');
      expect(texto).not.toContain('Volume cut');
      expect(texto).not.toContain('Volume reduced');
      expect(texto).not.toContain('Cliente Exemplo');
      expect(texto).not.toContain('Acme');
      expect(texto).not.toContain('@local.test');
    };

    it('sem argumentos: exit 0, so contagens e dica do CSV', () => {
      const r = rodar([]);
      expect(r.status).toBe(0);
      expect(r.stdout).toContain('SOMENTE LEITURA');
      expect(r.stdout).toContain('Detalhe e texto so no CSV');
      naoVazou(r.stdout);
      naoVazou(r.stderr);
    });

    it('--apply: exit 2', () => {
      const r = rodar(['--apply']);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('somente leitura');
    });

    it('--saida dentro do repo: exit 2 e nenhum arquivo criado', () => {
      const alvo = path.join(cwd, `motivos-${tag}.csv`);
      const r = rodar(['--saida', alvo]);
      expect(r.status).toBe(2);
      expect(fs.existsSync(alvo)).toBe(false);
    });

    it('--saida em pasta inexistente: exit 2 e nada lido', () => {
      const alvo = path.join(os.tmpdir(), `nao-existe-${tag}`, 'x.csv');
      const r = rodar(['--saida', alvo]);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('A pasta de --saida nao existe');
      expect(r.stdout).toBe('');
    });

    it('--saida valida: exit 0, texto so no CSV (coluna motivoTexto), stdout sem o texto', () => {
      const alvo = path.join(os.tmpdir(), `motivos-${tag}.csv`);
      csvs.push(alvo);
      const r = rodar(['--saida', alvo]);
      expect(r.status).toBe(0);
      naoVazou(r.stdout);
      const csv = fs.readFileSync(alvo, 'utf8');
      expect(csv.charCodeAt(0)).toBe(0xfeff);
      const cabecalho = csv.slice(1).split('\r\n')[0].split(';');
      expect(cabecalho[cabecalho.length - 1]).toBe('motivoTexto');
      const linhaOmitida = csv.split('\r\n').find((l) => l.startsWith(`${quoteIds.omitido};`));
      expect(linhaOmitida).toBeDefined();
      expect(linhaOmitida).toContain('OMITIDO_NO_PORTAL');
      expect(linhaOmitida).toContain('cita_cliente');
      expect(linhaOmitida!.endsWith(`;${CITA}`)).toBe(true);
      // nenhuma coluna alem da ultima traz o texto, e nao ha e-mail nem nome de fornecedor
      expect(csv).not.toContain('@local.test');
      expect(csv).not.toContain('Acme');
    });

    it('DATABASE_URL vazia: exit 2', () => {
      const r = rodar([], { ...process.env, DATABASE_URL: '' });
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('DATABASE_URL nao definida');
      expect(r.stdout).toBe('');
    });
  });
});
