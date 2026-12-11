import * as path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import {
  ACAO_AUDITORIA,
  REGRA_DESTINO_BACKFILL,
  chaveDoPorto,
  derivarDestino,
  executarBackfillDestino,
  lerArgumentosDestino,
  linhaDeTexto,
  paraCsvDestino,
  resumoDeTexto,
  type CotacaoDoBackfill,
  type LinhaRelatorio,
  type TokenDoBackfill,
} from '../src/utils/indentDestinoBackfill';

// Dados 100% SINTETICOS (repo publico).
const T0 = new Date('2026-01-10T10:00:00.000Z');
const dia = (n: number) => new Date(T0.getTime() + n * 86_400_000);

const token = (id: number, destinationPort: string, over: Partial<TokenDoBackfill> = {}): TokenDoBackfill => ({
  id,
  destinationPort,
  revokedReason: null,
  createdAt: dia(id),
  ...over,
});

const cotacao = (over: Partial<CotacaoDoBackfill> = {}): CotacaoDoBackfill => ({
  id: 1,
  status: 'ENVIADA',
  revision: 1,
  processNumber: '001/26',
  destination: null,
  tokens: [],
  ...over,
});

describe('chaveDoPorto', () => {
  it('caixa, espacos e acento nao diferenciam; letras diferentes diferenciam; NFC/NFD sao a mesma letra', () => {
    expect(chaveDoPorto('  PortoTeste   a ')).toBe(chaveDoPorto('portoteste A'));
    expect(chaveDoPorto('PortoTeste Ã')).toBe(chaveDoPorto('PortoTeste A'));
    expect(chaveDoPorto('Itajaí')).toBe(chaveDoPorto('ITAJAI'));
    expect(chaveDoPorto('PortoTeste A')).not.toBe(chaveDoPorto('PortoTeste B'));
    expect(chaveDoPorto('Porto\u0041\u0303')).toBe(chaveDoPorto('Porto\u00C3'));
  });
});

describe('derivarDestino', () => {
  const casos: Array<[string, CotacaoDoBackfill, string, string | null]> = [
    ['2 tokens, mesmo porto', cotacao({ tokens: [token(1, 'PortoTeste A'), token(2, 'PortoTeste A')] }), 'DERIVAVEL', 'PortoTeste A'],
    [
      'send_failed nao conta',
      cotacao({ tokens: [token(1, 'PortoTeste B', { revokedReason: 'send_failed' }), token(2, 'PortoTeste A')] }),
      'DERIVAVEL',
      'PortoTeste A',
    ],
    [
      'so send_failed',
      cotacao({ tokens: [token(1, 'PortoTeste B', { revokedReason: 'send_failed' })] }),
      'SEM_DESTINO',
      null,
    ],
    [
      'resend e superseded contam',
      cotacao({
        tokens: [
          token(1, 'PortoTeste A', { revokedReason: 'resend' }),
          token(2, 'PortoTeste A', { revokedReason: 'superseded' }),
          token(3, 'PortoTeste A'),
        ],
      }),
      'DERIVAVEL',
      'PortoTeste A',
    ],
    ['caixa e espacos: texto do mais recente, trimado', cotacao({ tokens: [token(1, 'PortoTeste A'), token(2, ' portoteste  a ')] }), 'DERIVAVEL', 'portoteste  a'],
    ['acento diferente = mesmo porto (grava o texto do token mais recente)', cotacao({ tokens: [token(1, 'PortoTeste Ã'), token(2, 'PortoTeste A')] }), 'DERIVAVEL', 'PortoTeste A'],
    ['portos diferentes', cotacao({ tokens: [token(1, 'PortoTeste A'), token(2, 'PortoTeste B')] }), 'AMBIGUO', null],
    ['81 caracteres', cotacao({ tokens: [token(1, 'X'.repeat(81))] }), 'INVALIDO', null],
    ['80 caracteres', cotacao({ tokens: [token(1, 'X'.repeat(80))] }), 'DERIVAVEL', 'X'.repeat(80)],
    ['destination so espacos', cotacao({ destination: '   ', tokens: [token(1, 'PortoTeste A')] }), 'DERIVAVEL', 'PortoTeste A'],
    ['destination preenchido', cotacao({ destination: 'PortoTeste B', tokens: [token(1, 'PortoTeste A')] }), 'JA_PREENCHIDO', null],
    ['RASCUNHO com tokens', cotacao({ status: 'RASCUNHO', tokens: [token(1, 'PortoTeste A')] }), 'RASCUNHO', null],
    ['RASCUNHO com send_failed', cotacao({ status: 'RASCUNHO', tokens: [token(1, 'PortoTeste A', { revokedReason: 'send_failed' })] }), 'RASCUNHO', null],
    ['sem tokens (markSent)', cotacao({ tokens: [] }), 'SEM_DESTINO', null],
    ['token so com espacos ignorado', cotacao({ tokens: [token(1, '   '), token(2, 'PortoTeste A')] }), 'DERIVAVEL', 'PortoTeste A'],
    ['so token com espacos', cotacao({ tokens: [token(1, '   ')] }), 'SEM_DESTINO', null],
    [
      'envio 1 falhou todo, reenviado com outro porto',
      cotacao({ tokens: [token(1, 'PortoTeste A', { revokedReason: 'send_failed' }), token(2, 'PortoTeste B')] }),
      'DERIVAVEL',
      'PortoTeste B',
    ],
  ];
  it.each(casos)('%s', (_nome, c, classe, destino) => {
    const d = derivarDestino(c);
    expect(d.classificacao).toBe(classe);
    expect(d.destinoDerivado).toBe(destino);
  });

  it.each(['ENVIADA', 'RESPONDIDA', 'ACEITA', 'RECUSADA', 'REVISADA'] as const)('status %s e avaliado', (status) => {
    expect(derivarDestino(cotacao({ status, tokens: [token(1, 'PortoTeste A')] })).classificacao).toBe('DERIVAVEL');
  });

  it('AMBIGUO lista os valores distintos (texto do mais recente de cada chave) e os tokenIds', () => {
    const d = derivarDestino(
      cotacao({ tokens: [token(1, 'PortoTeste A'), token(2, 'PortoTeste B'), token(3, 'portoteste a')] }),
    );
    expect(d.valoresDistintos).toEqual(['portoteste a', 'PortoTeste B']);
    expect(d.tokenIds).toEqual([3, 2, 1]);
  });

  it('desempata por id quando o createdAt e igual (mais recente = maior id)', () => {
    const d = derivarDestino(
      cotacao({ tokens: [token(1, 'PortoTeste A', { createdAt: dia(0) }), token(2, ' portoteste a', { createdAt: dia(0) })] }),
    );
    expect(d.destinoDerivado).toBe('portoteste a');
  });

  it('JA_PREENCHIDO nunca sobrescreve e informa divergencia do token', () => {
    const igual = derivarDestino(cotacao({ destination: 'portoteste  a', tokens: [token(1, 'PortoTeste A')] }));
    expect(igual).toMatchObject({ classificacao: 'JA_PREENCHIDO', destinoDerivado: null, divergeDoToken: false });
    const difere = derivarDestino(cotacao({ destination: 'PortoTeste B', tokens: [token(1, 'PortoTeste A')] }));
    expect(difere).toMatchObject({ classificacao: 'JA_PREENCHIDO', destinoDerivado: null, divergeDoToken: true });
    const semToken = derivarDestino(cotacao({ destination: 'PortoTeste B' }));
    expect(semToken).toMatchObject({ classificacao: 'JA_PREENCHIDO', divergeDoToken: false });
    const soAcento = derivarDestino(cotacao({ destination: 'Itajai', tokens: [token(1, 'Itajaí')] }));
    expect(soAcento).toMatchObject({ classificacao: 'JA_PREENCHIDO', divergeDoToken: false });
  });

  it('o limite de 80 vale para o texto gravado, nao para a chave sem acento', () => {
    const decomposto = 'Á'.repeat(80); // 160 unidades; a chave (sem acento) teria 80
    expect(derivarDestino(cotacao({ tokens: [token(1, decomposto)] })).classificacao).toBe('INVALIDO');
    expect(derivarDestino(cotacao({ tokens: [token(1, 'Á'.repeat(80))] })).classificacao).toBe('DERIVAVEL');
  });
});

// ---------- client fake ----------

interface LinhaFake {
  id: number;
  requestId: number;
  status: CotacaoDoBackfill['status'];
  revision: number;
  destination: string | null;
  request: { processNumber: string | null };
  portalTokens: TokenDoBackfill[];
}

const linhaFake = (over: Partial<LinhaFake> & { id: number }): LinhaFake => ({
  requestId: 100 + over.id,
  status: 'ENVIADA',
  revision: 1,
  destination: null,
  request: { processNumber: `${String(over.id).padStart(3, '0')}/26` },
  portalTokens: [token(over.id * 10, 'PortoTeste A')],
  ...over,
});

function fakeDb(linhas: LinhaFake[]) {
  const tx = {
    $executeRaw: vi.fn(async () => 0),
    $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...valores: unknown[]) => {
      const sql = strings.join('?');
      if (sql.includes('"requestId"')) {
        const l = linhas.find((x) => x.id === valores[0]);
        return l ? [{ requestId: l.requestId }] : [];
      }
      return [];
    }),
    indentQuote: {
      findMany: vi.fn(async (args: { where: { id?: { in: number[] } } }) =>
        linhas.filter((l) => !args.where.id || args.where.id.in.includes(l.id)).sort((a, b) => a.id - b.id),
      ),
      findUnique: vi.fn(async (args: { where: { id: number } }) => linhas.find((l) => l.id === args.where.id) ?? null),
      updateMany: vi.fn(async (args: { where: { id: number; destination: string | null }; data: { destination: string } }) => {
        const l = linhas.find((x) => x.id === args.where.id);
        if (!l || l.destination !== args.where.destination) return { count: 0 };
        l.destination = args.data.destination;
        return { count: 1 };
      }),
      update: vi.fn(),
    },
    auditLog: { create: vi.fn(async () => ({})) },
  };
  const db = { $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
  return { db: db as unknown as PrismaClient, tx, linhas };
}

const sqlDaChamada = (c: unknown[]): string => (c[0] as TemplateStringsArray).join('?');

describe('executarBackfillDestino', () => {
  it('dry-run nao escreve: READ ONLY primeiro, sem updateMany/update/auditLog', async () => {
    const { db, tx } = fakeDb([linhaFake({ id: 1 })]);
    const rel = await executarBackfillDestino(db, { aplicar: false, ids: [], limite: null });
    expect(sqlDaChamada(tx.$executeRaw.mock.calls[0])).toContain('SET TRANSACTION READ ONLY');
    expect(tx.indentQuote.updateMany).not.toHaveBeenCalled();
    expect(tx.indentQuote.update).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(rel.linhas[0]).toMatchObject({ classificacao: 'DERIVAVEL', resultado: 'SERIA_GRAVADA' });
  });

  it('apply grava so DERIVAVEL', async () => {
    const { db, tx, linhas } = fakeDb([
      linhaFake({ id: 1 }),
      linhaFake({ id: 2, portalTokens: [token(21, 'PortoTeste A'), token(22, 'PortoTeste B')] }),
      linhaFake({ id: 3, portalTokens: [] }),
      linhaFake({ id: 4, destination: 'PortoTeste C' }),
      linhaFake({ id: 5, status: 'RASCUNHO' }),
      linhaFake({ id: 6, portalTokens: [token(61, 'X'.repeat(81))] }),
    ]);
    const rel = await executarBackfillDestino(db, { aplicar: true, ids: [], limite: null });
    expect(tx.indentQuote.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.indentQuote.updateMany).toHaveBeenCalledWith({
      where: { id: 1, destination: null },
      data: { destination: 'PortoTeste A' },
    });
    expect(linhas[0].destination).toBe('PortoTeste A');
    expect(rel.porResultado).toMatchObject({ GRAVADA: 1, NAO_GRAVA: 5 });
    expect(rel.porClassificacao).toMatchObject({
      DERIVAVEL: 1,
      AMBIGUO: 1,
      SEM_DESTINO: 1,
      JA_PREENCHIDO: 1,
      RASCUNHO: 1,
      INVALIDO: 1,
    });
  });

  it('apply: branco exato relido entra na condicao do updateMany', async () => {
    const { db, tx } = fakeDb([linhaFake({ id: 1, destination: '  ' })]);
    const rel = await executarBackfillDestino(db, { aplicar: true, ids: [], limite: null });
    expect(tx.indentQuote.updateMany).toHaveBeenCalledWith({
      where: { id: 1, destination: '  ' },
      data: { destination: 'PortoTeste A' },
    });
    expect(rel.porResultado.GRAVADA).toBe(1);
  });

  it('apply nao sobrescreve: releitura com destino preenchido -> MUDOU, sem updateMany', async () => {
    const { db, tx, linhas } = fakeDb([linhaFake({ id: 1 })]);
    // A 1a leitura (fora da trava) ve vazio; ate a releitura sob trava alguem preencheu.
    tx.indentQuote.findUnique.mockImplementationOnce(async () => {
      linhas[0].destination = 'PortoTeste Z';
      return linhas[0];
    });
    const rel = await executarBackfillDestino(db, { aplicar: true, ids: [], limite: null });
    expect(rel.linhas[0].resultado).toBe('MUDOU');
    expect(tx.indentQuote.updateMany).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
    expect(linhas[0].destination).toBe('PortoTeste Z');
  });

  it('updateMany com count 0 -> MUDOU e sem auditoria', async () => {
    const { db, tx } = fakeDb([linhaFake({ id: 1 })]);
    tx.indentQuote.updateMany.mockResolvedValueOnce({ count: 0 });
    const rel = await executarBackfillDestino(db, { aplicar: true, ids: [], limite: null });
    expect(rel.linhas[0].resultado).toBe('MUDOU');
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('ambiguo e ignorado no apply', async () => {
    const { db, tx } = fakeDb([linhaFake({ id: 1, portalTokens: [token(11, 'PortoTeste A'), token(12, 'PortoTeste B')] })]);
    const rel = await executarBackfillDestino(db, { aplicar: true, ids: [], limite: null });
    expect(rel.linhas[0]).toMatchObject({ classificacao: 'AMBIGUO', resultado: 'NAO_GRAVA' });
    expect(tx.indentQuote.updateMany).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('auditoria: payload exato e na mesma tx do updateMany', async () => {
    const { db, tx } = fakeDb([linhaFake({ id: 7, destination: ' ', portalTokens: [token(71, 'PortoTeste A'), token(72, 'portoteste a')] })]);
    await executarBackfillDestino(db, { aplicar: true, ids: [], limite: null });
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: {
        entityType: 'indent_quote',
        entityId: '7',
        action: 'indent_quote.destination_backfilled',
        performedById: null,
        beforeData: { destination: ' ' },
        afterData: { destination: 'portoteste a' },
        metadata: { rule: REGRA_DESTINO_BACKFILL, tokenIds: [72, 71], source: 'backfill-script' },
      },
    });
    expect(ACAO_AUDITORIA).toBe('indent_quote.destination_backfilled');
    // Mesma transacao: 1 leitura + 1 escrita, e o updateMany/auditLog saem do mesmo objeto tx.
    expect(db.$transaction).toHaveBeenCalledTimes(2);
    expect(tx.indentQuote.updateMany.mock.invocationCallOrder[0]).toBeLessThan(tx.auditLog.create.mock.invocationCallOrder[0]);
  });

  it('trava na ordem: IndentRequest, depois IndentQuote, ambos antes do updateMany', async () => {
    const { db, tx } = fakeDb([linhaFake({ id: 1 })]);
    await executarBackfillDestino(db, { aplicar: true, ids: [], limite: null });
    const sqls = tx.$queryRaw.mock.calls.map(sqlDaChamada);
    const iRequest = sqls.findIndex((s) => s.includes('"IndentRequest"') && s.includes('FOR NO KEY UPDATE'));
    const iQuote = sqls.findIndex((s) => s.includes('"IndentQuote"') && s.includes('FOR NO KEY UPDATE'));
    expect(iRequest).toBeGreaterThanOrEqual(0);
    expect(iQuote).toBeGreaterThan(iRequest);
    const ordem = tx.$queryRaw.mock.invocationCallOrder;
    expect(ordem[iRequest]).toBeLessThan(ordem[iQuote]);
    expect(ordem[iQuote]).toBeLessThan(tx.indentQuote.updateMany.mock.invocationCallOrder[0]);
  });

  it('idempotencia: 2a execucao sobre o estado pos-1a nao grava nada', async () => {
    const { db, tx } = fakeDb([linhaFake({ id: 1 }), linhaFake({ id: 2 })]);
    const r1 = await executarBackfillDestino(db, { aplicar: true, ids: [], limite: null });
    expect(r1.porResultado.GRAVADA).toBe(2);
    tx.indentQuote.updateMany.mockClear();
    tx.auditLog.create.mockClear();
    const r2 = await executarBackfillDestino(db, { aplicar: true, ids: [], limite: null });
    expect(r2.porResultado.GRAVADA).toBe(0);
    expect(r2.porClassificacao).toMatchObject({ DERIVAVEL: 0, JA_PREENCHIDO: 2 });
    expect(tx.indentQuote.updateMany).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('--limit: 2 GRAVADA + 1 PULADA_LIMITE em ordem de id; a classificacao cobre todas', async () => {
    const { db, linhas } = fakeDb([linhaFake({ id: 3 }), linhaFake({ id: 1 }), linhaFake({ id: 2 })]);
    const rel = await executarBackfillDestino(db, { aplicar: true, ids: [], limite: 2 });
    expect(rel.linhas.map((l) => [l.quoteId, l.resultado])).toEqual([
      [1, 'GRAVADA'],
      [2, 'GRAVADA'],
      [3, 'PULADA_LIMITE'],
    ]);
    expect(rel.porClassificacao.DERIVAVEL).toBe(3);
    expect(linhas.find((l) => l.id === 3)?.destination).toBeNull();
  });

  it('--limit no dry-run: SERIA_GRAVADA ate o limite', async () => {
    const { db } = fakeDb([linhaFake({ id: 1 }), linhaFake({ id: 2 })]);
    const rel = await executarBackfillDestino(db, { aplicar: false, ids: [], limite: 1 });
    expect(rel.porResultado).toMatchObject({ SERIA_GRAVADA: 1, PULADA_LIMITE: 1 });
  });

  it('--id: where.id.in correto e id ausente -> NAO_ENCONTRADA', async () => {
    const { db, tx } = fakeDb([linhaFake({ id: 1 }), linhaFake({ id: 2 })]);
    const rel = await executarBackfillDestino(db, { aplicar: false, ids: [2, 9], limite: null });
    expect(tx.indentQuote.findMany.mock.calls[0][0].where).toEqual({ id: { in: [2, 9] } });
    expect(rel.linhas.map((l) => [l.quoteId, l.classificacao])).toEqual([
      [2, 'DERIVAVEL'],
      [9, 'NAO_ENCONTRADA'],
    ]);
    expect(rel.porClassificacao.NAO_ENCONTRADA).toBe(1);
  });

  it('a leitura nunca seleciona e-mail nem nome', async () => {
    const { db, tx } = fakeDb([linhaFake({ id: 1 })]);
    await executarBackfillDestino(db, { aplicar: false, ids: [], limite: null });
    const select = JSON.stringify(tx.indentQuote.findMany.mock.calls[0][0].select);
    expect(select).not.toMatch(/email|name|supplier|client/i);
  });
});

describe('lerArgumentosDestino', () => {
  const raizRepo = path.resolve('C:\\repo-teste');
  const databaseUrl = 'postgresql://usuario:senha-teste@127.0.0.1:5433/intelliquote?schema=public';
  const ler = (...argv: string[]) => lerArgumentosDestino(argv, { raizRepo, databaseUrl });
  const fora = path.resolve('C:\\fora-do-repo', 'saida.csv');

  it('padrao e dry-run', () => {
    expect(ler()).toEqual({ ok: true, aplicar: false, ids: [], limite: null, saida: null, banco: '127.0.0.1:5433/intelliquote' });
  });

  it('--apply exige --confirmo-banco igual ao banco da URL', () => {
    expect(ler('--apply')).toMatchObject({ ok: false, codigo: 2 });
    expect(ler('--apply', '--confirmo-banco', '127.0.0.1:5433/outro')).toMatchObject({ ok: false, codigo: 2 });
    expect(ler('--apply', '--confirmo-banco', '127.0.0.1:5433/intelliquote')).toMatchObject({ ok: true, aplicar: true });
    expect(lerArgumentosDestino(['--apply', '--confirmo-banco', ''], { raizRepo, databaseUrl: 'lixo' })).toMatchObject({ ok: false });
  });

  it('--confirmo-banco sem --apply e erro', () => {
    expect(ler('--confirmo-banco', '127.0.0.1:5433/intelliquote')).toMatchObject({ ok: false, codigo: 2 });
  });

  it('--id e repetivel, deduplica e ordena', () => {
    expect(ler('--id', '5', '--id', '2', '--id', '5')).toMatchObject({ ok: true, ids: [2, 5] });
  });

  it.each(['2147483647'])('--id e --limit aceitam o maximo do Int4 (%s)', (v) => {
    expect(ler('--limit', v)).toMatchObject({ ok: true, limite: 2147483647 });
    expect(ler('--id', v)).toMatchObject({ ok: true, ids: [2147483647] });
  });

  it.each(['0', '-1', 'abc', '1.5', '2147483648', '99999999999999999999'])('--limit %s e erro', (v) => {
    expect(ler('--limit', v)).toMatchObject({ ok: false, codigo: 2 });
    expect(ler('--id', v)).toMatchObject({ ok: false, codigo: 2 });
  });

  it('--limit valido, repetido, sem valor, argumento desconhecido', () => {
    expect(ler('--limit', '3')).toMatchObject({ ok: true, limite: 3 });
    expect(ler('--limit', '3', '--limit', '4')).toMatchObject({ ok: false });
    expect(ler('--limit')).toMatchObject({ ok: false });
    expect(ler('--apply', '--apply')).toMatchObject({ ok: false });
    expect(ler('--gravar')).toMatchObject({ ok: false });
  });

  it('--saida: exige .csv e recusa dentro do repo', () => {
    expect(ler('--saida', fora)).toMatchObject({ ok: true, saida: fora });
    expect(ler('--saida', path.resolve('C:\\fora-do-repo', 'saida.txt'))).toMatchObject({ ok: false, codigo: 2 });
    expect(ler('--saida', path.join(raizRepo, 'programa', 'saida.csv'))).toMatchObject({ ok: false, codigo: 2 });
  });
});

describe('saida', () => {
  const linha = (over: Partial<LinhaRelatorio> = {}): LinhaRelatorio => ({
    quoteId: 12,
    ref: '001/26',
    revisao: 1,
    status: 'ENVIADA',
    destinoAtual: null,
    derivacao: derivarDestino(cotacao({ id: 12, tokens: [token(1, 'PortoTeste A'), token(2, 'PortoTeste A')] })),
    classificacao: 'DERIVAVEL',
    resultado: 'SERIA_GRAVADA',
    ...over,
  });

  it('CSV: BOM, ponto e virgula, CRLF, aspas, prefixo contra formula; cabecalho sem e-mail/nome', () => {
    const csv = paraCsvDestino([
      linha(),
      linha({ quoteId: 13, destinoAtual: '=SOMA(A1)' }),
      linha({ quoteId: 14, destinoAtual: 'Porto; "Teste"' }),
    ]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.endsWith('\r\n')).toBe(true);
    const [cab, ...corpo] = csv.slice(1).trimEnd().split('\r\n');
    expect(cab).toBe(
      'quoteId;ref;revisao;status;destinoAtual;destinoDerivado;classificacao;resultado;motivo;valoresDistintos;tokenIds;divergeDoToken',
    );
    expect(cab).not.toMatch(/mail|nome/i);
    expect(corpo[0]).toBe('12;001/26;1;ENVIADA;;PortoTeste A;DERIVAVEL;SERIA_GRAVADA;1 porto em 2 token(s);PortoTeste A;2 | 1;nao');
    expect(corpo[1]).toContain(";'=SOMA(A1);");
    expect(corpo[2]).toContain(';"Porto; ""Teste""";');
  });

  it('CSV: TAB e CR iniciais tambem ganham o prefixo contra formula', () => {
    const csv = paraCsvDestino([linha({ quoteId: 15, destinoAtual: '\tPortoTeste' }), linha({ quoteId: 16, destinoAtual: '\rPortoTeste' })]);
    expect(csv).toContain(";'\tPortoTeste;");
    expect(csv).toContain(";\"'\rPortoTeste\";"); // CR dentro da celula: prefixo + aspas do CSV
  });

  it('stdout: controles no destino atual nao forjam linhas', () => {
    const texto = linhaDeTexto(linha({ destinoAtual: 'PortoTeste\nid=99 classe=DERIVAVEL\r\tX' }));
    expect(texto.split(/\r|\n/)).toHaveLength(1);
    expect(texto).toContain('atual="PortoTeste id=99 classe=DERIVAVEL X"');
  });

  it('CSV traz NAO_ENCONTRADA sem derivacao', () => {
    const csv = paraCsvDestino([linha({ quoteId: 9, ref: '', derivacao: null, classificacao: 'NAO_ENCONTRADA', resultado: 'NAO_GRAVA' })]);
    expect(csv).toContain('9;;1;');
  });

  it('stdout: sem @, sem URL de banco e sem senha', () => {
    const l = linha();
    const texto = [
      linhaDeTexto(l),
      ...resumoDeTexto(
        { aplicar: false, linhas: [l], porClassificacao: { DERIVAVEL: 1, AMBIGUO: 0, SEM_DESTINO: 0, JA_PREENCHIDO: 0, RASCUNHO: 0, INVALIDO: 0, NAO_ENCONTRADA: 0 }, porResultado: { SERIA_GRAVADA: 1, GRAVADA: 0, PULADA_LIMITE: 0, MUDOU: 0, NAO_GRAVA: 0 } },
        '127.0.0.1:5433/intelliquote',
      ),
    ].join('\n');
    expect(texto).not.toContain('@');
    expect(texto).not.toContain('postgresql://');
    expect(texto).not.toContain('senha-teste');
    expect(linhaDeTexto(l)).toBe(
      'id=12 ref=001/26 rev=1 status=ENVIADA atual=(vazio) derivado="PortoTeste A" classe=DERIVAVEL resultado=SERIA_GRAVADA motivo="1 porto em 2 token(s)"',
    );
  });

  it('stdout: AMBIGUO mostra valores; RASCUNHO e JA_PREENCHIDO sem divergencia so contam', async () => {
    const { db } = fakeDb([
      linhaFake({ id: 1, portalTokens: [token(11, 'PortoTeste A'), token(12, 'PortoTeste B')] }),
      linhaFake({ id: 2, status: 'RASCUNHO' }),
      linhaFake({ id: 3, destination: 'PortoTeste A' }),
      linhaFake({ id: 4, destination: 'PortoTeste Z' }),
    ]);
    const rel = await executarBackfillDestino(db, { aplicar: false, ids: [], limite: null });
    const texto = resumoDeTexto(rel, '127.0.0.1:5433/intelliquote');
    expect(texto[0]).toContain('DRY-RUN');
    expect(texto[2]).toBe('Cotacoes lidas: 4');
    expect(texto.some((t) => t.startsWith('id=1 ') && t.includes('valores="PortoTeste B | PortoTeste A"'))).toBe(true);
    expect(texto.some((t) => t.startsWith('id=2 '))).toBe(false);
    expect(texto.some((t) => t.startsWith('id=3 '))).toBe(false);
    expect(texto.some((t) => t.startsWith('id=4 ') && t.includes('classe=JA_PREENCHIDO'))).toBe(true);
  });
});
