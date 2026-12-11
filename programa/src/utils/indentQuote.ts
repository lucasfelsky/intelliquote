import { Prisma } from '@prisma/client';

// Regras puras das cotacoes do IQ Indent (PR 3): referencia, maquina de estados, total e parse de preco.
// A maquina de estados mora AQUI (fonte unica): o workflow valida com ela e a tela le `allowedActions` do backend.

export type IndentQuoteStatusName = 'RASCUNHO' | 'ENVIADA' | 'RESPONDIDA' | 'ACEITA' | 'RECUSADA' | 'REVISADA';
export type IndentQuoteAction = 'mark-sent' | 'items' | 'response' | 'accept' | 'refuse' | 'revision' | 'send' | 'resend';

export const QUOTE_STATUS_LABEL: Record<IndentQuoteStatusName, string> = {
  RASCUNHO: 'Rascunho',
  ENVIADA: 'Enviada',
  RESPONDIDA: 'Respondida',
  ACEITA: 'Aceita',
  RECUSADA: 'Recusada',
  REVISADA: 'Revisada',
};

export const QUOTE_ACTION_LABEL: Record<IndentQuoteAction, string> = {
  'mark-sent': 'marcar como enviada',
  items: 'incluir itens',
  response: 'registrar a resposta',
  accept: 'aceitar',
  refuse: 'recusar',
  revision: 'pedir revisão',
  send: 'enviar ao fornecedor',
  resend: 'reenviar o link',
};

/** Estados em que cada acao e permitida (coluna "De" da maquina de estados). */
export const QUOTE_TRANSITIONS: Record<IndentQuoteAction, readonly IndentQuoteStatusName[]> = {
  'mark-sent': ['RASCUNHO'],
  items: ['RASCUNHO'],
  response: ['ENVIADA'],
  accept: ['RESPONDIDA'],
  refuse: ['RESPONDIDA'],
  revision: ['RESPONDIDA'],
  send: ['RASCUNHO'],
  resend: ['ENVIADA'],
};

/** Depois que UMA cotacao da solicitacao foi aceita, estas acoes ficam bloqueadas nas demais (aceite unico). */
export const ACTIONS_BLOCKED_AFTER_ACCEPT: readonly IndentQuoteAction[] = [
  'mark-sent',
  'items',
  'accept',
  'revision',
  'send',
  'resend',
];

const ALL_ACTIONS: readonly IndentQuoteAction[] = ['mark-sent', 'items', 'response', 'accept', 'refuse', 'revision', 'send', 'resend'];

/** RASCUNHO e ENVIADA: cotacao ainda em aberto (sem resposta registrada). */
export function isOpenQuote(status: string): boolean {
  return status === 'RASCUNHO' || status === 'ENVIADA';
}

/** `revision = 1` -> `NNN/AA`; `revision = n > 1` -> `R<n> - NNN/AA`. */
export function formatQuoteRef(processNumber: string | null, revision: number): string {
  // Cotacao so existe com numero (a geracao barra "Referencia pendente"); o null so satisfaz o tipo anulavel.
  const number = processNumber ?? '';
  return revision > 1 ? `R${revision} - ${number}` : number;
}

/**
 * Acoes que a tela pode oferecer (e que o backend aceita) para a cotacao. Sem escrita (viewer) ou com a solicitacao perdida: nenhuma.
 * `hasAcceptedInRequest`: a solicitacao ja tem uma cotacao ACEITA (qualquer uma, inclusive esta).
 * `hasPortalTokens`: ha link do portal ativo (so entao `resend` e oferecido).
 */
export function allowedQuoteActions(
  status: string,
  canWrite: boolean,
  requestStatus: string,
  hasAcceptedInRequest: boolean,
  hasPortalTokens = false,
): IndentQuoteAction[] {
  if (!canWrite || requestStatus === 'PERDIDA') {
    return [];
  }

  return ALL_ACTIONS.filter((action) => {
    if (!(QUOTE_TRANSITIONS[action] as readonly string[]).includes(status)) {
      return false;
    }
    if (action === 'resend' && !hasPortalTokens) {
      return false;
    }
    return !(hasAcceptedInRequest && ACTIONS_BLOCKED_AFTER_ACCEPT.includes(action));
  });
}

type DecimalInput = Prisma.Decimal | string | number;

/**
 * Total estimado = soma de quantidade x CFR por kg dos itens com CFR (igual a `cotTotal` do mock). Sempre em Decimal; devolve
 * string com 2 casas, ou `null` quando nenhum item tem CFR.
 */
export function computeQuoteTotal(
  items: Array<{ quantityKg: DecimalInput; cfrPricePerKg: DecimalInput | null | undefined }>,
): string | null {
  let total = new Prisma.Decimal(0);
  let any = false;

  for (const item of items) {
    if (item.cfrPricePerKg === null || item.cfrPricePerKg === undefined) {
      continue;
    }
    total = total.plus(new Prisma.Decimal(item.quantityKg).times(new Prisma.Decimal(item.cfrPricePerKg)));
    any = true;
  }

  return any ? total.toFixed(2) : null;
}

const PRICE_PATTERN = /^\d{1,5}(\.\d{1,4})?$/;

/** Preco por kg digitado: string decimal com ponto, ate 5 inteiros e 4 casas, > 0. `null` quando invalido. */
export function parsePricePerKg(text: unknown): Prisma.Decimal | null {
  if (typeof text !== 'string' || !PRICE_PATTERN.test(text)) {
    return null;
  }
  const value = new Prisma.Decimal(text);
  return value.greaterThan(0) ? value : null;
}

/** Quantidade POR COTACAO (revisao R2+): a da linha da cotacao quando houver, senao a do item da solicitacao. Sempre Decimal. */
export function effectiveQuantityKg(item: {
  quantityKg?: Prisma.Decimal | string | number | null;
  requestItem: { quantityKg: Prisma.Decimal | string | number };
}): Prisma.Decimal {
  const own = item.quantityKg;
  return new Prisma.Decimal(own === null || own === undefined ? item.requestItem.quantityKg : own);
}

/** O que gravar em `IndentQuoteItem.quantityKg`: `null` quando igual a quantidade da solicitacao (compara em Decimal exato). */
export function storedQuantityKg(input: DecimalInput, requestQty: DecimalInput): Prisma.Decimal | null {
  const value = new Prisma.Decimal(input);
  return value.equals(new Prisma.Decimal(requestQty)) ? null : value;
}

export type RevisionChange = 'kept' | 'changed' | 'new';

export interface RevisionCurrentItem {
  requestItemId: number;
  qty: Prisma.Decimal;
}

export interface RevisionPreviousItem {
  requestItemId: number;
  qty: Prisma.Decimal;
  fob: Prisma.Decimal | null;
  cfr: Prisma.Decimal | null;
  packaging: string | null;
  name: string;
  cas: string | null;
}

export interface RevisionDiff {
  byRequestItem: Map<
    number,
    { change: RevisionChange; previousQty: Prisma.Decimal | null; previousFob: Prisma.Decimal | null; previousCfr: Prisma.Decimal | null }
  >;
  removed: RevisionPreviousItem[];
  counts: { kept: number; changed: number; new: number; removed: number };
}

/**
 * Diff R(n) x R(n-1) por `requestItemId` e quantidade efetiva: `kept` (na anterior, mesma qtd), `changed` (na anterior, qtd
 * diferente), `new` (fora da anterior) e `removed` (so na anterior). Ordem dos removidos = ordem da anterior.
 * Sem anterior (`previous` null): nada e comparavel (mapa vazio, contagens zeradas).
 */
export function computeRevisionDiff(
  current: RevisionCurrentItem[],
  previous: RevisionPreviousItem[] | null,
): RevisionDiff {
  const byRequestItem: RevisionDiff['byRequestItem'] = new Map();
  const counts = { kept: 0, changed: 0, new: 0, removed: 0 };

  if (!previous) {
    return { byRequestItem, removed: [], counts };
  }

  const previousById = new Map(previous.map((item) => [item.requestItemId, item]));
  const currentIds = new Set(current.map((item) => item.requestItemId));

  for (const item of current) {
    const before = previousById.get(item.requestItemId);

    if (!before) {
      byRequestItem.set(item.requestItemId, { change: 'new', previousQty: null, previousFob: null, previousCfr: null });
      counts.new += 1;
      continue;
    }

    const change: RevisionChange = before.qty.equals(item.qty) ? 'kept' : 'changed';
    byRequestItem.set(item.requestItemId, {
      change,
      previousQty: before.qty,
      previousFob: before.fob,
      previousCfr: before.cfr,
    });
    counts[change] += 1;
  }

  const removed = previous.filter((item) => !currentIds.has(item.requestItemId));
  counts.removed = removed.length;

  return { byRequestItem, removed, counts };
}
