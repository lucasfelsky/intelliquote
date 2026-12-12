// Auditoria SOMENTE LEITURA do motivo da revisao (IndentQuote.revisionReason) das cotacoes R2+.
// Lista as que o filtro de sigilo barraria hoje (cita o cliente / frase de comprador) e diz onde o texto apareceria para o
// fornecedor depois do PR2. Nao existe modo de escrita: a leitura roda em transacao `SET TRANSACTION READ ONLY`.
// Logica pura + executor com client Prisma INJETADO (testavel sem banco). A casca fica em scripts/indent-revisao-motivo-auditoria.ts.
// O texto do motivo so existe no CSV (--saida, fora do repo). O stdout traz so contagens. Nome de cliente/fornecedor e e-mail
// nunca sao selecionados para a saida: o cliente vira termo de busca em memoria e morre ali.
import type { IndentQuoteStatus, IndentRequestStatus, Prisma, PrismaClient } from '@prisma/client';
import * as path from 'node:path';
import { bancoDaUrl, celula, dentroDoRepo, inteiroPositivo, type ErroArgumentos } from './forecastCatalogoBackfill';
import { buildClientTerms, findClientLeak, hasForbiddenBuyerPhrase, isBlockedForSupplier } from './indentExposure';
import { formatQuoteRef } from './indentQuote';

const INT4_MAX = 2147483647; // acima disso o id nao existe no banco (Int4) e so geraria erro de leitura

export type SituacaoMotivo =
  | 'RASCUNHO_BARRADO_NO_ENVIO'
  | 'RASCUNHO_VAI_NO_ENVIO'
  | 'OMITIDO_NO_PORTAL'
  | 'VISIVEL_NO_PORTAL'
  | 'FORA_DO_PORTAL'
  | 'NAO_ENCONTRADA';

export type MotivoBarra = 'cita_cliente' | 'frase_compradora' | 'ambos' | '';

// ---------- argumentos do script ----------

export type ConfigMotivo = {
  ok: true;
  ids: number[];
  saida: string | null;
  banco: string;
};

/**
 * Argumentos: [--id N]... [--saida <arq.csv>]. NAO existe --apply: o script so le.
 * CSV dentro do repo e recusado: o repositorio e publico e o CSV traz o texto do motivo.
 */
export function lerArgumentosMotivo(
  argv: readonly string[],
  ctx: { raizRepo: string; databaseUrl: string },
): ConfigMotivo | ErroArgumentos {
  const falha = (erro: string): ErroArgumentos => ({ ok: false, erro, codigo: 2 });
  const ids = new Set<number>();
  let saida: string | null = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply' || arg === '--confirmo-banco') {
      return falha('Este script e somente leitura: nao existe --apply.');
    }
    if (arg === '--id' || arg === '--saida') {
      const valor = argv[i + 1];
      if (valor === undefined || valor.startsWith('--')) return falha(`Falta o valor de ${arg}.`);
      i += 1;
      if (arg === '--id') {
        const id = inteiroPositivo(valor);
        if (id === null || id > INT4_MAX) return falha('--id deve ser um inteiro positivo (ate 2147483647).');
        ids.add(id);
      } else {
        if (saida !== null) return falha('Argumento repetido: --saida.');
        saida = valor;
      }
    } else {
      return falha(`Argumento desconhecido: ${arg}.`);
    }
  }

  if (saida !== null) {
    if (path.extname(saida).toLowerCase() !== '.csv') return falha('--saida deve terminar em .csv.');
    if (dentroDoRepo(saida, ctx.raizRepo)) {
      return falha('--saida esta dentro do repositorio: grave fora dele (o repositorio e publico).');
    }
  }

  if (ctx.databaseUrl.trim() === '') {
    return falha('DATABASE_URL nao definida: defina so na sessao (proxy do runbook). Nada foi lido.');
  }
  const banco = bancoDaUrl(ctx.databaseUrl);
  if (banco === '') return falha('DATABASE_URL invalida. Nada foi lido.');

  return { ok: true, ids: [...ids].sort((a, b) => a - b), saida, banco };
}

// ---------- classificacao (pura) ----------

export interface CotacaoDoMotivo {
  id: number;
  status: IndentQuoteStatus;
  revision: number;
  processNumber: string | null;
  sentAt: Date | null;
  respondedAt: Date | null;
  revisionReason: string | null;
  statusSolicitacao: IndentRequestStatus;
  /** Cliente da solicitacao (so para montar os termos de busca; nunca sai). */
  cliente: { name: string; cnpj: string | null } | null;
  parceria: boolean;
  temResposta: boolean;
  tokens: Array<{ revokedAt: Date | null; expiresAt: Date }>;
}

export interface LinhaMotivo {
  quoteId: number;
  ref: string;
  revisao: number;
  status: string;
  statusSolicitacao: string;
  enviada: boolean;
  tokensTotal: number;
  tokensAtivos: number;
  respondida: boolean;
  parceria: boolean;
  temCliente: boolean;
  barrada: boolean;
  motivoBarra: MotivoBarra;
  situacao: SituacaoMotivo;
  tamanhoMotivo: number;
  /** Motivo so com espacos: a linha nao entra no relatorio. */
  emBranco: boolean;
  motivoTexto: string;
}

/** PURA. Mesma regra do portal/e-mail: termos do cliente + frase de comprador, com a parceria ATUAL do fornecedor. */
export function classificarMotivo(c: CotacaoDoMotivo, agora: Date): LinhaMotivo {
  const texto = c.revisionReason ?? '';
  const tamanhoMotivo = texto.trim().length;
  const emBranco = tamanhoMotivo === 0;
  const enviada = c.sentAt !== null;
  const tokensAtivos = c.tokens.filter((t) => t.revokedAt === null && t.expiresAt.getTime() > agora.getTime()).length;
  const respondida = c.respondedAt !== null || c.temResposta;
  const terms = c.cliente ? buildClientTerms(c.cliente) : [];
  const barrada = isBlockedForSupplier(texto, terms, c.parceria);

  let motivoBarra: MotivoBarra = '';
  if (barrada) {
    const citaCliente = findClientLeak({ text: texto }, terms) !== null;
    const frase = hasForbiddenBuyerPhrase(texto);
    motivoBarra = citaCliente && frase ? 'ambos' : citaCliente ? 'cita_cliente' : 'frase_compradora';
  }

  let situacao: SituacaoMotivo;
  if (c.status === 'RASCUNHO') {
    situacao = barrada ? 'RASCUNHO_BARRADO_NO_ENVIO' : 'RASCUNHO_VAI_NO_ENVIO';
  } else if (c.status === 'ENVIADA' && c.statusSolicitacao !== 'PERDIDA' && !respondida && tokensAtivos > 0) {
    situacao = barrada ? 'OMITIDO_NO_PORTAL' : 'VISIVEL_NO_PORTAL';
  } else {
    situacao = 'FORA_DO_PORTAL';
  }

  return {
    quoteId: c.id,
    ref: formatQuoteRef(c.processNumber, c.revision),
    revisao: c.revision,
    status: c.status,
    statusSolicitacao: c.statusSolicitacao,
    enviada,
    tokensTotal: c.tokens.length,
    tokensAtivos,
    respondida,
    parceria: c.parceria,
    temCliente: c.cliente !== null,
    barrada,
    motivoBarra,
    situacao,
    tamanhoMotivo,
    emBranco,
    motivoTexto: texto,
  };
}

// ---------- executor (somente leitura) ----------

export interface ContagemMotivo {
  lidas: number;
  comMotivo: number;
  emBranco: number;
  enviadas: number;
  barradas: number;
  visiveisNoPortal: number;
  rascunhosQueLevamMotivo: number;
  naoEncontradas: number;
}

export interface RelatorioMotivo {
  linhas: LinhaMotivo[];
  contagem: ContagemMotivo;
}

// Nunca selecionar recipientEmail nem nome de fornecedor. O cliente (nome/CNPJ) so vira termo em memoria.
const SELECT_COTACAO = {
  id: true,
  status: true,
  revision: true,
  sentAt: true,
  respondedAt: true,
  revisionReason: true,
  request: { select: { processNumber: true, status: true, client: { select: { name: true, cnpj: true } } } },
  supplier: { select: { hasPartnership: true } },
  portalResponse: { select: { id: true } },
  portalTokens: { select: { revokedAt: true, expiresAt: true } },
} satisfies Prisma.IndentQuoteSelect;

type LinhaLida = Prisma.IndentQuoteGetPayload<{ select: typeof SELECT_COTACAO }>;

const paraCotacao = (r: LinhaLida): CotacaoDoMotivo => ({
  id: r.id,
  status: r.status,
  revision: r.revision,
  processNumber: r.request.processNumber,
  sentAt: r.sentAt,
  respondedAt: r.respondedAt,
  revisionReason: r.revisionReason,
  statusSolicitacao: r.request.status,
  cliente: r.request.client,
  parceria: r.supplier.hasPartnership,
  temResposta: r.portalResponse !== null,
  tokens: r.portalTokens,
});

/** Le dentro de `SET TRANSACTION READ ONLY`: o banco recusa qualquer escrita, mesmo que o codigo mude. */
export async function executarAuditoriaMotivo(
  db: PrismaClient,
  opcoes: { ids: number[]; agora: Date },
): Promise<RelatorioMotivo> {
  const lidas = await db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return tx.indentQuote.findMany({
        where: {
          revision: { gt: 1 },
          revisionReason: { not: null },
          ...(opcoes.ids.length > 0 ? { id: { in: opcoes.ids } } : {}),
        },
        orderBy: { id: 'asc' },
        select: SELECT_COTACAO,
      });
    },
    { timeout: 60_000, maxWait: 10_000 },
  );

  const classificadas = lidas.map((r) => classificarMotivo(paraCotacao(r), opcoes.agora));
  const linhas = classificadas.filter((l) => !l.emBranco);

  const lidos = new Set(lidas.map((r) => r.id));
  const faltando = opcoes.ids.filter((id) => !lidos.has(id));
  for (const id of faltando) {
    linhas.push({
      quoteId: id,
      ref: '',
      revisao: 0,
      status: '',
      statusSolicitacao: '',
      enviada: false,
      tokensTotal: 0,
      tokensAtivos: 0,
      respondida: false,
      parceria: false,
      temCliente: false,
      barrada: false,
      motivoBarra: '',
      situacao: 'NAO_ENCONTRADA',
      tamanhoMotivo: 0,
      emBranco: false,
      motivoTexto: '',
    });
  }
  linhas.sort((a, b) => a.quoteId - b.quoteId);

  const reais = linhas.filter((l) => l.situacao !== 'NAO_ENCONTRADA');
  const contagem: ContagemMotivo = {
    lidas: lidas.length,
    comMotivo: reais.length,
    emBranco: classificadas.length - reais.length,
    enviadas: reais.filter((l) => l.enviada).length,
    barradas: reais.filter((l) => l.barrada).length,
    visiveisNoPortal: reais.filter((l) => l.situacao === 'VISIVEL_NO_PORTAL').length,
    rascunhosQueLevamMotivo: reais.filter((l) => l.situacao === 'RASCUNHO_VAI_NO_ENVIO').length,
    naoEncontradas: faltando.length,
  };
  return { linhas, contagem };
}

// ---------- saida ----------

const COLUNAS = [
  'quoteId',
  'ref',
  'revisao',
  'status',
  'statusSolicitacao',
  'enviada',
  'tokensTotal',
  'tokensAtivos',
  'respondida',
  'parceria',
  'temCliente',
  'barrada',
  'motivoBarra',
  'situacao',
  'tamanhoMotivo',
  'motivoTexto',
] as const;

/** Texto que o Excel leria como formula (= + - @) ganha `'` na frente. */
const protegido = (v: string): string => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

const simNao = (v: boolean): string => (v ? 'sim' : 'nao');

function valoresDaLinha(l: LinhaMotivo): string[] {
  const vazia = l.situacao === 'NAO_ENCONTRADA';
  return [
    String(l.quoteId),
    l.ref,
    vazia ? '' : String(l.revisao),
    l.status,
    l.statusSolicitacao,
    vazia ? '' : simNao(l.enviada),
    vazia ? '' : String(l.tokensTotal),
    vazia ? '' : String(l.tokensAtivos),
    vazia ? '' : simNao(l.respondida),
    vazia ? '' : simNao(l.parceria),
    vazia ? '' : simNao(l.temCliente),
    vazia ? '' : simNao(l.barrada),
    l.motivoBarra,
    l.situacao,
    vazia ? '' : String(l.tamanhoMotivo),
    l.motivoTexto,
  ];
}

/**
 * CSV para o Excel pt-BR: BOM UTF-8, separador `;`, CRLF. `motivoTexto` e a UNICA coluna com o texto;
 * nenhuma coluna traz nome de cliente/fornecedor nem e-mail.
 */
export function paraCsvMotivo(linhas: readonly LinhaMotivo[]): string {
  const corpo = [COLUNAS.join(';'), ...linhas.map((l) => valoresDaLinha(l).map((v) => celula(protegido(v))).join(';'))];
  return `﻿${corpo.join('\r\n')}\r\n`;
}

/** Linhas do stdout (ASCII): so contagens. Sem id, ref, texto nem nome. */
export function resumoMotivo(rel: RelatorioMotivo, banco: string, temSaida = false): string[] {
  const c = rel.contagem;
  const linhas = [
    'SOMENTE LEITURA: nada foi gravado.',
    `Banco: ${banco}`,
    `R2+ com motivo: ${c.comMotivo} | em branco (ignoradas): ${c.emBranco}`,
    `Enviadas: ${c.enviadas} | Barradas pelo filtro de hoje: ${c.barradas}`,
    `Visiveis no portal apos o PR2: ${c.visiveisNoPortal} | Rascunhos que levariam o motivo no envio: ${c.rascunhosQueLevamMotivo} | Nao encontradas: ${c.naoEncontradas}`,
  ];
  if (c.comMotivo > 0 && !temSaida) {
    linhas.push('Detalhe e texto so no CSV: rode de novo com --saida C:\\auditoria-indent\\motivos-r2.csv');
  }
  return linhas;
}
