// Backfill de IndentQuote.destination a partir de IndentPortalToken.destinationPort (cotacoes enviadas antes do #309).
// Logica pura + executor com client Prisma INJETADO (testavel sem banco). A casca fica em scripts/indent-destino-backfill.ts.
// Regra `token-unico-v1`: so grava quando todos os tokens validos da propria cotacao apontam para o mesmo porto.
import type { IndentQuoteStatus, Prisma, PrismaClient } from '@prisma/client';
import { INDENT_PORT_MAX } from '../constants/indentPortal';
import { AuditLogService } from '../services/AuditLogService';
import { bancoDaUrl, celula, dentroDoRepo, inteiroPositivo, type ErroArgumentos } from './forecastCatalogoBackfill';
import { formatQuoteRef } from './indentQuote';
import * as path from 'node:path';

const INT4_MAX = 2147483647; // acima disso o id/limite nao existe no banco (Int4) e so geraria erro de leitura

export const REGRA_DESTINO_BACKFILL = 'token-unico-v1';
export const ACAO_AUDITORIA = 'indent_quote.destination_backfilled';

export type Classificacao =
  | 'DERIVAVEL'
  | 'AMBIGUO'
  | 'SEM_DESTINO'
  | 'JA_PREENCHIDO'
  | 'RASCUNHO'
  | 'INVALIDO'
  | 'NAO_ENCONTRADA';
export type Resultado = 'SERIA_GRAVADA' | 'GRAVADA' | 'PULADA_LIMITE' | 'MUDOU' | 'NAO_GRAVA';

export interface TokenDoBackfill {
  id: number;
  destinationPort: string;
  revokedReason: string | null;
  createdAt: Date;
}

export interface CotacaoDoBackfill {
  id: number;
  status: IndentQuoteStatus;
  revision: number;
  processNumber: string | null;
  destination: string | null;
  tokens: TokenDoBackfill[];
}

export interface Derivacao {
  classificacao: Exclude<Classificacao, 'NAO_ENCONTRADA'>;
  destinoDerivado: string | null;
  valoresDistintos: string[];
  tokenIds: number[];
  divergeDoToken: boolean;
  motivo: string;
}

const CLASSES: readonly Classificacao[] = [
  'DERIVAVEL',
  'AMBIGUO',
  'SEM_DESTINO',
  'JA_PREENCHIDO',
  'RASCUNHO',
  'INVALIDO',
  'NAO_ENCONTRADA',
];
const RESULTADOS: readonly Resultado[] = ['SERIA_GRAVADA', 'GRAVADA', 'PULADA_LIMITE', 'MUDOU', 'NAO_GRAVA'];

/** Chave de comparacao: caixa, espacos e acento NAO diferenciam (decisao do Lucas, 2026-12-11: "Itajai" = "Itajaí"). */
export function chaveDoPorto(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

const maisRecentePrimeiro = (a: TokenDoBackfill, b: TokenDoBackfill): number =>
  b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id;

/** PURA. Ordem: RASCUNHO, JA_PREENCHIDO, SEM_DESTINO, AMBIGUO, INVALIDO, DERIVAVEL. */
export function derivarDestino(c: CotacaoDoBackfill): Derivacao {
  const base = { destinoDerivado: null, valoresDistintos: [] as string[], tokenIds: [] as number[], divergeDoToken: false };
  if (c.status === 'RASCUNHO') return { ...base, classificacao: 'RASCUNHO', motivo: 'rascunho: fora do backfill' };

  // send_failed: o fornecedor nunca recebeu aquele e-mail, entao o porto do token nao conta.
  const validos = c.tokens
    .filter((t) => t.revokedReason !== 'send_failed' && t.destinationPort.trim() !== '')
    .sort(maisRecentePrimeiro);
  const grupos = new Map<string, TokenDoBackfill[]>();
  for (const t of validos) {
    const chave = chaveDoPorto(t.destinationPort);
    grupos.set(chave, [...(grupos.get(chave) ?? []), t]);
  }
  // Texto do token mais recente de cada chave (a lista ja vem do mais recente para o mais antigo).
  const valoresDistintos = [...grupos.values()].map((g) => g[0].destinationPort.trim());
  const tokenIds = validos.map((t) => t.id);

  if (c.destination !== null && c.destination.trim() !== '') {
    // Sem token nao ha com o que divergir.
    const divergeDoToken = validos.length > 0 && !grupos.has(chaveDoPorto(c.destination));
    return {
      classificacao: 'JA_PREENCHIDO',
      destinoDerivado: null,
      valoresDistintos,
      tokenIds,
      divergeDoToken,
      motivo: divergeDoToken ? 'destino preenchido difere dos tokens: nao sobrescreve' : 'destino ja preenchido',
    };
  }
  if (validos.length === 0) {
    return { ...base, classificacao: 'SEM_DESTINO', motivo: 'nenhum token valido com porto (sem fonte confiavel)' };
  }
  if (grupos.size > 1) {
    return {
      ...base,
      classificacao: 'AMBIGUO',
      valoresDistintos,
      tokenIds,
      motivo: `${grupos.size} portos diferentes em ${validos.length} token(s)`,
    };
  }
  const valor = valoresDistintos[0];
  if (valor.length > INDENT_PORT_MAX) {
    return {
      ...base,
      classificacao: 'INVALIDO',
      valoresDistintos,
      tokenIds,
      motivo: `porto com ${valor.length} caracteres (maximo ${INDENT_PORT_MAX})`,
    };
  }
  return {
    ...base,
    classificacao: 'DERIVAVEL',
    destinoDerivado: valor,
    valoresDistintos,
    tokenIds,
    motivo: `1 porto em ${validos.length} token(s)`,
  };
}

// ---------- argumentos do script ----------

export type ConfigDestinoBackfill = {
  ok: true;
  aplicar: boolean;
  ids: number[];
  limite: number | null;
  saida: string | null;
  banco: string;
};

/**
 * Argumentos: [--apply --confirmo-banco <host:porta/banco>] [--id N]... [--limit N] [--saida <arq.csv>].
 * Sem `--apply` e DRY-RUN (somente leitura). CSV dentro do repo e recusado: o repositorio e publico.
 */
export function lerArgumentosDestino(
  argv: readonly string[],
  ctx: { raizRepo: string; databaseUrl: string },
): ConfigDestinoBackfill | ErroArgumentos {
  const falha = (erro: string): ErroArgumentos => ({ ok: false, erro, codigo: 2 });
  const comValor = new Set(['--saida', '--confirmo-banco', '--limit']);
  const valores = new Map<string, string>();
  const ids = new Set<number>();
  let aplicar = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply') {
      if (aplicar) return falha('Argumento repetido: --apply.');
      aplicar = true;
    } else if (arg === '--id' || comValor.has(arg)) {
      const valor = argv[i + 1];
      if (valor === undefined || valor.startsWith('--')) return falha(`Falta o valor de ${arg}.`);
      i += 1;
      if (arg === '--id') {
        const id = inteiroPositivo(valor);
        if (id === null || id > INT4_MAX) return falha('--id deve ser um inteiro positivo (ate 2147483647).');
        ids.add(id);
      } else {
        if (valores.has(arg)) return falha(`Argumento repetido: ${arg}.`);
        valores.set(arg, valor);
      }
    } else {
      return falha(`Argumento desconhecido: ${arg}.`);
    }
  }

  let limite: number | null = null;
  if (valores.has('--limit')) {
    limite = inteiroPositivo(valores.get('--limit'));
    if (limite === null || limite > INT4_MAX) return falha('--limit deve ser um inteiro positivo (ate 2147483647).');
  }

  const saida = valores.get('--saida') ?? null;
  if (saida !== null) {
    if (path.extname(saida).toLowerCase() !== '.csv') return falha('--saida deve terminar em .csv.');
    if (dentroDoRepo(saida, ctx.raizRepo)) {
      return falha('--saida esta dentro do repositorio: grave fora dele (o repositorio e publico).');
    }
  }

  const banco = bancoDaUrl(ctx.databaseUrl);
  const confirmado = valores.get('--confirmo-banco');
  if (aplicar) {
    if (!confirmado) return falha('--apply exige --confirmo-banco <host:porta/banco>.');
    if (banco === '' || confirmado !== banco) {
      return falha('--confirmo-banco nao confere com o banco da DATABASE_URL: nada foi gravado.');
    }
  } else if (confirmado !== undefined) {
    return falha('--confirmo-banco so vale junto com --apply.');
  }
  return { ok: true, aplicar, ids: [...ids].sort((a, b) => a - b), limite, saida, banco };
}

// ---------- executor ----------

export interface LinhaRelatorio {
  quoteId: number;
  ref: string;
  revisao: number;
  status: string;
  destinoAtual: string | null;
  derivacao: Derivacao | null;
  classificacao: Classificacao;
  resultado: Resultado;
}

export interface RelatorioDestino {
  aplicar: boolean;
  linhas: LinhaRelatorio[];
  porClassificacao: Record<Classificacao, number>;
  porResultado: Record<Resultado, number>;
}

// Nunca selecionar recipientEmail nem nome de fornecedor/cliente.
const SELECT_COTACAO = {
  id: true,
  status: true,
  revision: true,
  destination: true,
  request: { select: { processNumber: true } },
  portalTokens: {
    select: { id: true, destinationPort: true, revokedReason: true, createdAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  },
} satisfies Prisma.IndentQuoteSelect;

type LinhaLida = Prisma.IndentQuoteGetPayload<{ select: typeof SELECT_COTACAO }>;

const paraCotacao = (r: LinhaLida): CotacaoDoBackfill => ({
  id: r.id,
  status: r.status,
  revision: r.revision,
  processNumber: r.request.processNumber,
  destination: r.destination,
  tokens: r.portalTokens,
});

type Gravacao = 'GRAVADA' | 'MUDOU';

/** UMA transacao por cotacao. Trava na mesma ordem de lockIndentQuote (solicitacao -> cotacao): sem deadlock com envio/resposta. */
async function gravarUma(db: PrismaClient, id: number, esperado: Derivacao): Promise<Gravacao> {
  return db.$transaction(
    async (tx): Promise<Gravacao> => {
      const head = await tx.$queryRaw<Array<{ requestId: number }>>`SELECT "requestId" FROM "IndentQuote" WHERE id = ${id}`;
      const requestId = head[0]?.requestId;
      if (requestId === undefined) return 'MUDOU';
      await tx.$queryRaw`SELECT id FROM "IndentRequest" WHERE id = ${requestId} FOR NO KEY UPDATE`;
      await tx.$queryRaw`SELECT id FROM "IndentQuote" WHERE id = ${id} FOR NO KEY UPDATE`;

      const relida = await tx.indentQuote.findUnique({ where: { id }, select: SELECT_COTACAO });
      if (!relida) return 'MUDOU';
      const nova = derivarDestino(paraCotacao(relida));
      if (nova.classificacao !== 'DERIVAVEL' || nova.destinoDerivado !== esperado.destinoDerivado) return 'MUDOU';
      const valor = nova.destinoDerivado as string;
      const destinoRelido = relida.destination;

      // Sob a trava, a condicao equivale a (destination IS NULL OR btrim(destination) = '') e e idempotente.
      const { count } = await tx.indentQuote.updateMany({
        where: { id, destination: destinoRelido },
        data: { destination: valor },
      });
      if (count !== 1) return 'MUDOU';

      await AuditLogService.log(
        {
          entityType: 'indent_quote',
          entityId: id,
          action: ACAO_AUDITORIA,
          performedById: null,
          beforeData: { destination: destinoRelido },
          afterData: { destination: valor },
          metadata: { rule: REGRA_DESTINO_BACKFILL, tokenIds: nova.tokenIds, source: 'backfill-script' },
        },
        tx,
      );
      return 'GRAVADA';
    },
    { timeout: 30_000, maxWait: 10_000 },
  );
}

export async function executarBackfillDestino(
  db: PrismaClient,
  opcoes: { aplicar: boolean; ids: number[]; limite: number | null },
): Promise<RelatorioDestino> {
  const lidas = await db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return tx.indentQuote.findMany({
        where: opcoes.ids.length > 0 ? { id: { in: opcoes.ids } } : {},
        orderBy: { id: 'asc' },
        select: SELECT_COTACAO,
      });
    },
    { timeout: 60_000, maxWait: 10_000 },
  );

  const linhas: LinhaRelatorio[] = [];
  let processadas = 0;
  for (const r of lidas) {
    const derivacao = derivarDestino(paraCotacao(r));
    let resultado: Resultado = 'NAO_GRAVA';
    if (derivacao.classificacao === 'DERIVAVEL') {
      if (opcoes.limite !== null && processadas >= opcoes.limite) {
        resultado = 'PULADA_LIMITE';
      } else {
        processadas += 1;
        resultado = opcoes.aplicar ? await gravarUma(db, r.id, derivacao) : 'SERIA_GRAVADA';
      }
    }
    linhas.push({
      quoteId: r.id,
      ref: formatQuoteRef(r.request.processNumber, r.revision),
      revisao: r.revision,
      status: r.status,
      destinoAtual: r.destination,
      derivacao,
      classificacao: derivacao.classificacao,
      resultado,
    });
  }
  const lidos = new Set(lidas.map((r) => r.id));
  for (const id of opcoes.ids.filter((x) => !lidos.has(x))) {
    linhas.push({
      quoteId: id,
      ref: '',
      revisao: 0,
      status: '',
      destinoAtual: null,
      derivacao: null,
      classificacao: 'NAO_ENCONTRADA',
      resultado: 'NAO_GRAVA',
    });
  }
  linhas.sort((a, b) => a.quoteId - b.quoteId);

  const porClassificacao = Object.fromEntries(CLASSES.map((k) => [k, 0])) as Record<Classificacao, number>;
  const porResultado = Object.fromEntries(RESULTADOS.map((k) => [k, 0])) as Record<Resultado, number>;
  for (const l of linhas) {
    porClassificacao[l.classificacao] += 1;
    porResultado[l.resultado] += 1;
  }
  return { aplicar: opcoes.aplicar, linhas, porClassificacao, porResultado };
}

// ---------- saida ----------

const COLUNAS = [
  'quoteId',
  'ref',
  'revisao',
  'status',
  'destinoAtual',
  'destinoDerivado',
  'classificacao',
  'resultado',
  'motivo',
  'valoresDistintos',
  'tokenIds',
  'divergeDoToken',
] as const;

/** Texto que o Excel leria como formula (= + - @) ganha `'` na frente. */
const protegido = (v: string): string => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

// Texto vindo do banco no stdout: controles (\n, \r, TAB) viram espaco, para nao forjar linhas.
// eslint-disable-next-line no-control-regex
const umaLinha = (v: string): string => v.replace(/[\x00-\x1f\x7f]+/g, ' ').trim();

function valoresDaLinha(l: LinhaRelatorio): string[] {
  const d = l.derivacao;
  return [
    String(l.quoteId),
    l.ref,
    String(l.revisao),
    l.status,
    l.destinoAtual ?? '',
    d?.destinoDerivado ?? '',
    l.classificacao,
    l.resultado,
    d?.motivo ?? 'id nao encontrado',
    d?.valoresDistintos.join(' | ') ?? '',
    d?.tokenIds.join(' | ') ?? '',
    d?.divergeDoToken ? 'sim' : 'nao',
  ];
}

/** CSV para o Excel pt-BR: BOM UTF-8, separador `;`, CRLF. Sem e-mail nem nome de fornecedor/cliente. */
export function paraCsvDestino(linhas: readonly LinhaRelatorio[]): string {
  const corpo = [COLUNAS.join(';'), ...linhas.map((l) => valoresDaLinha(l).map((v) => celula(protegido(v))).join(';'))];
  return `﻿${corpo.join('\r\n')}\r\n`;
}

/** Uma linha de stdout: porto, id, ref e status (sem e-mail, nome nem DATABASE_URL). */
export function linhaDeTexto(l: LinhaRelatorio): string {
  const d = l.derivacao;
  const atual = l.destinoAtual === null || l.destinoAtual.trim() === '' ? '(vazio)' : `"${umaLinha(l.destinoAtual)}"`;
  const partes = [
    `id=${l.quoteId}`,
    `ref=${l.ref}`,
    `rev=${l.revisao}`,
    `status=${l.status}`,
    `atual=${atual}`,
    `derivado=${d?.destinoDerivado ? `"${umaLinha(d.destinoDerivado)}"` : '-'}`,
    `classe=${l.classificacao}`,
    `resultado=${l.resultado}`,
    `motivo="${d?.motivo ?? 'id nao encontrado'}"`,
  ];
  if (d && (l.classificacao === 'AMBIGUO' || d.divergeDoToken)) {
    partes.push(`valores="${d.valoresDistintos.map(umaLinha).join(' | ')}"`);
  }
  return partes.join(' ');
}

/** Linhas do stdout: cabecalho, banco, resumo e detalhe (sem RASCUNHO nem JA_PREENCHIDO sem divergencia). */
export function resumoDeTexto(rel: RelatorioDestino, banco: string): string[] {
  const c = rel.porClassificacao;
  const r = rel.porResultado;
  const gravou = rel.aplicar ? `GRAVADA: ${r.GRAVADA}` : `SERIA_GRAVADA: ${r.SERIA_GRAVADA}`;
  const detalhe = rel.linhas.filter(
    (l) => l.classificacao !== 'RASCUNHO' && !(l.classificacao === 'JA_PREENCHIDO' && !l.derivacao?.divergeDoToken),
  );
  return [
    rel.aplicar ? 'APPLY: gravacao confirmada.' : 'DRY-RUN (somente leitura): nada foi gravado.',
    `Banco: ${banco}`,
    `Cotacoes lidas: ${rel.linhas.length - c.NAO_ENCONTRADA}`,
    `  DERIVAVEL: ${c.DERIVAVEL} | AMBIGUO: ${c.AMBIGUO} | SEM_DESTINO: ${c.SEM_DESTINO} | JA_PREENCHIDO: ${c.JA_PREENCHIDO} | RASCUNHO: ${c.RASCUNHO} | INVALIDO: ${c.INVALIDO} | NAO_ENCONTRADA: ${c.NAO_ENCONTRADA}`,
    `  ${gravou} | PULADA_LIMITE: ${r.PULADA_LIMITE} | MUDOU: ${r.MUDOU}`,
    ...detalhe.map(linhaDeTexto),
  ];
}
