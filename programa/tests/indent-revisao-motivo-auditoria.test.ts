import * as path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import {
  classificarMotivo,
  executarAuditoriaMotivo,
  lerArgumentosMotivo,
  paraCsvMotivo,
  resumoMotivo,
  type CotacaoDoMotivo,
  type LinhaMotivo,
} from '../src/utils/indentRevisaoMotivoAuditoria';

// Dados 100% SINTETICOS (repo publico).
const AGORA = new Date('2026-12-12T12:00:00.000Z');
const FUTURO = new Date('2026-12-20T12:00:00.000Z');
const PASSADO = new Date('2026-12-01T12:00:00.000Z');
const CLIENTE = { name: 'Cliente Exemplo Ltda', cnpj: null };
const NEUTRO = 'Volume reduced after review';
const CITA = 'Volume cut for Cliente Exemplo Ltda';

const cotacao = (over: Partial<CotacaoDoMotivo> = {}): CotacaoDoMotivo => ({
  id: 10,
  status: 'ENVIADA',
  revision: 2,
  processNumber: '001/26',
  sentAt: PASSADO,
  respondedAt: null,
  revisionReason: CITA,
  statusSolicitacao: 'COTACAO',
  cliente: CLIENTE,
  parceria: false,
  temResposta: false,
  tokens: [{ revokedAt: null, expiresAt: FUTURO }],
  ...over,
});

describe('lerArgumentosMotivo', () => {
  const ctx = { raizRepo: path.resolve('C:/repo-ficticio'), databaseUrl: 'postgresql://usuario:segredo@127.0.0.1:5433/iq?schema=public' };

  it('--apply e --confirmo-banco: erro 2 "somente leitura"', () => {
    for (const argv of [['--apply'], ['--confirmo-banco', 'x'], ['--saida', 'C:/fora/a.csv', '--apply']]) {
      const r = lerArgumentosMotivo(argv, ctx);
      expect(r).toMatchObject({ ok: false, codigo: 2 });
      expect(r.ok === false && r.erro).toMatch(/somente leitura/);
    }
  });

  it('argumento desconhecido, repetido, sem valor ou id invalido: erro 2', () => {
    for (const argv of [
      ['--foo'],
      ['--saida'],
      ['--saida', 'C:/fora/a.csv', '--saida', 'C:/fora/b.csv'],
      ['--id', '0'],
      ['--id', 'abc'],
      ['--id', '2147483648'],
      ['--id'],
    ]) {
      expect(lerArgumentosMotivo(argv, ctx)).toMatchObject({ ok: false, codigo: 2 });
    }
  });

  it('--saida sem .csv ou dentro do repo: erro 2', () => {
    expect(lerArgumentosMotivo(['--saida', 'C:/fora/a.txt'], ctx)).toMatchObject({ ok: false, codigo: 2 });
    expect(lerArgumentosMotivo(['--saida', 'C:/repo-ficticio/programa/a.csv'], ctx)).toMatchObject({ ok: false, codigo: 2 });
  });

  it('DATABASE_URL vazia ou invalida: erro 2 sem ecoar o valor', () => {
    const vazia = lerArgumentosMotivo([], { ...ctx, databaseUrl: '' });
    expect(vazia).toMatchObject({ ok: false, codigo: 2 });
    expect(vazia.ok === false && vazia.erro).toMatch(/DATABASE_URL nao definida/);
    const invalida = lerArgumentosMotivo([], { ...ctx, databaseUrl: 'isto-nao-e-url' });
    expect(invalida).toMatchObject({ ok: false, codigo: 2 });
    expect(JSON.stringify(invalida)).not.toContain('isto-nao-e-url');
  });

  it('valido: ids ordenados e sem repeticao, banco sem senha', () => {
    const r = lerArgumentosMotivo(['--id', '5', '--id', '3', '--id', '5', '--saida', 'C:/fora/a.csv'], ctx);
    expect(r).toEqual({ ok: true, ids: [3, 5], saida: 'C:/fora/a.csv', banco: '127.0.0.1:5433/iq' });
    expect(JSON.stringify(r)).not.toContain('segredo');
    expect(lerArgumentosMotivo([], ctx)).toMatchObject({ ok: true, ids: [], saida: null });
  });
});

describe('classificarMotivo', () => {
  it('cita o cliente sem parceria: barrada cita_cliente; com parceria: nao barrada', () => {
    expect(classificarMotivo(cotacao(), AGORA)).toMatchObject({ barrada: true, motivoBarra: 'cita_cliente', situacao: 'OMITIDO_NO_PORTAL' });
    expect(classificarMotivo(cotacao({ parceria: true }), AGORA)).toMatchObject({ barrada: false, motivoBarra: '', situacao: 'VISIVEL_NO_PORTAL' });
  });

  it('frase de comprador: frase_compradora; os dois: ambos', () => {
    expect(classificarMotivo(cotacao({ revisionReason: 'We are the buyer here' }), AGORA).motivoBarra).toBe('frase_compradora');
    expect(classificarMotivo(cotacao({ revisionReason: 'Cliente Exemplo Ltda is our customer' }), AGORA).motivoBarra).toBe('ambos');
  });

  it('sem cliente vinculado + frase de comprador: barrada (igual ao portal)', () => {
    const l = classificarMotivo(cotacao({ cliente: null, revisionReason: 'We are the buyer here' }), AGORA);
    expect(l).toMatchObject({ barrada: true, motivoBarra: 'frase_compradora', temCliente: false });
    expect(classificarMotivo(cotacao({ cliente: null, revisionReason: CITA }), AGORA).barrada).toBe(false);
  });

  it('so espacos: emBranco', () => {
    expect(classificarMotivo(cotacao({ revisionReason: '   \n ' }), AGORA)).toMatchObject({ emBranco: true, barrada: false, tamanhoMotivo: 0 });
    expect(classificarMotivo(cotacao({ revisionReason: '  abc  ' }), AGORA)).toMatchObject({ emBranco: false, tamanhoMotivo: 3 });
  });

  it('RASCUNHO barrada / nao barrada', () => {
    expect(classificarMotivo(cotacao({ status: 'RASCUNHO', sentAt: null, tokens: [] }), AGORA).situacao).toBe('RASCUNHO_BARRADO_NO_ENVIO');
    expect(classificarMotivo(cotacao({ status: 'RASCUNHO', sentAt: null, tokens: [], revisionReason: NEUTRO }), AGORA).situacao).toBe('RASCUNHO_VAI_NO_ENVIO');
  });

  it('ENVIADA com token ativo: VISIVEL/OMITIDO; token expirado ou revogado: FORA_DO_PORTAL', () => {
    expect(classificarMotivo(cotacao({ revisionReason: NEUTRO }), AGORA)).toMatchObject({ situacao: 'VISIVEL_NO_PORTAL', tokensTotal: 1, tokensAtivos: 1, enviada: true });
    expect(classificarMotivo(cotacao({ revisionReason: NEUTRO, tokens: [{ revokedAt: null, expiresAt: PASSADO }] }), AGORA)).toMatchObject({ situacao: 'FORA_DO_PORTAL', tokensAtivos: 0 });
    expect(classificarMotivo(cotacao({ revisionReason: NEUTRO, tokens: [{ revokedAt: PASSADO, expiresAt: FUTURO }] }), AGORA).situacao).toBe('FORA_DO_PORTAL');
    expect(classificarMotivo(cotacao({ revisionReason: NEUTRO, tokens: [] }), AGORA).situacao).toBe('FORA_DO_PORTAL');
  });

  it('RESPONDIDA, com resposta, ACEITA e PERDIDA: FORA_DO_PORTAL', () => {
    expect(classificarMotivo(cotacao({ status: 'RESPONDIDA', respondedAt: PASSADO }), AGORA)).toMatchObject({ situacao: 'FORA_DO_PORTAL', respondida: true });
    expect(classificarMotivo(cotacao({ temResposta: true }), AGORA)).toMatchObject({ situacao: 'FORA_DO_PORTAL', respondida: true });
    expect(classificarMotivo(cotacao({ status: 'ACEITA' }), AGORA).situacao).toBe('FORA_DO_PORTAL');
    expect(classificarMotivo(cotacao({ statusSolicitacao: 'PERDIDA' }), AGORA).situacao).toBe('FORA_DO_PORTAL');
  });

  it('ref segue o formato R<rev> - <numero>', () => {
    expect(classificarMotivo(cotacao({ revision: 3 }), AGORA).ref).toBe('R3 - 001/26');
  });
});

type Lida = {
  id: number;
  status: 'RASCUNHO' | 'ENVIADA' | 'RESPONDIDA';
  revision: number;
  sentAt: Date | null;
  respondedAt: Date | null;
  revisionReason: string | null;
  request: { processNumber: string | null; status: 'COTACAO'; client: { name: string; cnpj: string | null } | null };
  supplier: { hasPartnership: boolean };
  portalResponse: { id: number } | null;
  portalTokens: Array<{ revokedAt: Date | null; expiresAt: Date }>;
};

const lida = (over: Partial<Lida> = {}): Lida => ({
  id: 10,
  status: 'ENVIADA',
  revision: 2,
  sentAt: PASSADO,
  respondedAt: null,
  revisionReason: CITA,
  request: { processNumber: '001/26', status: 'COTACAO', client: CLIENTE },
  supplier: { hasPartnership: false },
  portalResponse: null,
  portalTokens: [{ revokedAt: null, expiresAt: FUTURO }],
  ...over,
});

function dbFalso(linhas: Lida[]) {
  const chamadas: string[] = [];
  const executeRaw = vi.fn(async (strings: TemplateStringsArray) => {
    chamadas.push(`raw:${strings.join('?').trim()}`);
    return 0;
  });
  const findMany = vi.fn(async (args: unknown) => {
    chamadas.push('findMany');
    void args;
    return linhas;
  });
  const tx = { $executeRaw: executeRaw, indentQuote: { findMany } };
  const transaction = vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx));
  return { db: { $transaction: transaction } as unknown as PrismaClient, chamadas, findMany, executeRaw };
}

describe('executarAuditoriaMotivo', () => {
  it('chama SET TRANSACTION READ ONLY antes do findMany, com o where esperado e sem select de e-mail/nomes de fornecedor', async () => {
    const { db, chamadas, findMany } = dbFalso([lida()]);
    await executarAuditoriaMotivo(db, { ids: [], agora: AGORA });
    expect(chamadas).toEqual(['raw:SET TRANSACTION READ ONLY', 'findMany']);
    const args = findMany.mock.calls[0][0] as { where: unknown; select: Record<string, unknown> };
    expect(args.where).toEqual({ revision: { gt: 1 }, revisionReason: { not: null } });
    expect(JSON.stringify(args.select)).not.toMatch(/recipientEmail|email/i);
    expect(args.select.supplier).toEqual({ select: { hasPartnership: true } });
  });

  it('--id entra no where', async () => {
    const { db, findMany } = dbFalso([]);
    await executarAuditoriaMotivo(db, { ids: [4, 9], agora: AGORA });
    expect((findMany.mock.calls[0][0] as { where: unknown }).where).toEqual({
      revision: { gt: 1 },
      revisionReason: { not: null },
      id: { in: [4, 9] },
    });
  });

  it('0 cotacoes: contagens zeradas e CSV so com o cabecalho', async () => {
    const { db } = dbFalso([]);
    const rel = await executarAuditoriaMotivo(db, { ids: [], agora: AGORA });
    expect(rel.contagem).toEqual({
      lidas: 0,
      comMotivo: 0,
      emBranco: 0,
      enviadas: 0,
      barradas: 0,
      visiveisNoPortal: 0,
      rascunhosQueLevamMotivo: 0,
      naoEncontradas: 0,
    });
    const csv = paraCsvMotivo(rel.linhas);
    expect(csv.replace(/^﻿/, '').split('\r\n').filter(Boolean)).toHaveLength(1);
    expect(resumoMotivo(rel, '127.0.0.1:5433/iq').join('\n')).not.toMatch(/Detalhe e texto/);
  });

  it('conta cada situacao, ignora motivo em branco e marca --id inexistente como NAO_ENCONTRADA', async () => {
    const { db } = dbFalso([
      lida({ id: 1 }), // OMITIDO
      lida({ id: 2, revisionReason: NEUTRO }), // VISIVEL
      lida({ id: 3, status: 'RASCUNHO', sentAt: null, portalTokens: [], revisionReason: NEUTRO }), // RASCUNHO_VAI
      lida({ id: 4, status: 'RASCUNHO', sentAt: null, portalTokens: [] }), // RASCUNHO_BARRADO
      lida({ id: 5, status: 'RESPONDIDA', respondedAt: PASSADO }), // FORA
      lida({ id: 6, revisionReason: '    ' }), // em branco
    ]);
    const rel = await executarAuditoriaMotivo(db, { ids: [1, 2, 3, 4, 5, 6, 99], agora: AGORA });
    expect(rel.contagem).toEqual({
      lidas: 6,
      comMotivo: 5,
      emBranco: 1,
      enviadas: 3,
      barradas: 3,
      visiveisNoPortal: 1,
      rascunhosQueLevamMotivo: 1,
      naoEncontradas: 1,
    });
    expect(rel.linhas.map((l) => [l.quoteId, l.situacao])).toEqual([
      [1, 'OMITIDO_NO_PORTAL'],
      [2, 'VISIVEL_NO_PORTAL'],
      [3, 'RASCUNHO_VAI_NO_ENVIO'],
      [4, 'RASCUNHO_BARRADO_NO_ENVIO'],
      [5, 'FORA_DO_PORTAL'],
      [99, 'NAO_ENCONTRADA'],
    ]);
  });
});

describe('saida', () => {
  const linhaCom = (motivoTexto: string, over: Partial<LinhaMotivo> = {}): LinhaMotivo => ({
    ...classificarMotivo(cotacao({ revisionReason: motivoTexto }), AGORA),
    ...over,
  });

  it('resumoMotivo NUNCA traz texto do motivo, cliente, fornecedor, URL, id nem ref', () => {
    const rel = {
      linhas: [linhaCom(CITA)],
      contagem: { lidas: 1, comMotivo: 1, emBranco: 0, enviadas: 1, barradas: 1, visiveisNoPortal: 0, rascunhosQueLevamMotivo: 0, naoEncontradas: 0 },
    };
    const texto = resumoMotivo(rel, '127.0.0.1:5433/iq').join('\n');
    expect(texto).toContain('SOMENTE LEITURA: nada foi gravado.');
    expect(texto).toContain('Banco: 127.0.0.1:5433/iq');
    expect(texto).toContain('R2+ com motivo: 1 | em branco (ignoradas): 0');
    expect(texto).toContain('Detalhe e texto so no CSV: rode de novo com --saida C:\\auditoria-indent\\motivos-r2.csv');
    expect(texto).not.toMatch(/Volume cut|Cliente|Exemplo|Acme|postgresql:\/\/|001\/26|R2 -|id=/);
    // sem a dica quando ja ha --saida
    expect(resumoMotivo(rel, '127.0.0.1:5433/iq', true).join('\n')).not.toMatch(/Detalhe e texto/);
    // todo ASCII
    expect(texto).toMatch(/^[\x20-\x7e\n]*$/);
  });

  it('CSV: todo prefixo de formula (= + - @ TAB CR) recebe apostrofo', () => {
    for (const prefixo of ['=', '+', '-', '@', '\t', '\r']) {
      const csv = paraCsvMotivo([linhaCom(`${prefixo}SOMA(A1)`)]);
      expect(csv).toContain(`'${prefixo}SOMA(A1)`);
    }
  });

  it('CSV: BOM, cabecalho exato, texto so na coluna motivoTexto, aspas para quebra de linha e ;, formula com apostrofo', () => {
    const csv = paraCsvMotivo([
      linhaCom('linha 1\nlinha 2; com ponto e virgula'),
      linhaCom('=cmd|calc', { quoteId: 11 }),
    ]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const corpo = csv.slice(1);
    expect(corpo.startsWith(
      'quoteId;ref;revisao;status;statusSolicitacao;enviada;tokensTotal;tokensAtivos;respondida;parceria;temCliente;barrada;motivoBarra;situacao;tamanhoMotivo;motivoTexto\r\n',
    )).toBe(true);
    expect(corpo.endsWith('\r\n')).toBe(true);
    expect(corpo).toContain('"linha 1\nlinha 2; com ponto e virgula"');
    expect(corpo).toContain(";'=cmd|calc\r\n");
    // o nome do cliente nao e coluna: so aparece se estiver dentro do motivoTexto
    const semMotivo = paraCsvMotivo([linhaCom(NEUTRO)]);
    expect(semMotivo).not.toMatch(/Cliente Exemplo|Exemplo|@/);
    expect(semMotivo).toContain(`;${NEUTRO}\r\n`);
  });
});
