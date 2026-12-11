// Editar a resposta VENCEDORA: quando a edicao muda alguma condicao comercial que entra na
// comparacao, a vencedora deixa de ser vencedora (decisao do Lucas, 2026-12-11). Espelha, no
// cliente, a regra do backend (`didResponseTermsChange`); a fonte da verdade e' o `isWinner`
// devolvido pelo PUT. Nao contam: notes, lead time, origem, DG e preco-alvo.

import type { QuoteResponse, QuoteResponseUpdatePayload } from '@/services/quoteResponses';

/** Opcoes do `useConfirm` para salvar a edicao de uma vencedora com mudanca de condicao. */
export const CONFIRMACAO_EDITAR_VENCEDORA = {
  title: 'Editar a proposta vencedora',
  message:
    'Ao salvar, esta resposta deixa de ser a vencedora e você precisará decidir de novo na aba Comparação.',
  confirmText: 'Salvar mesmo assim',
  cancelText: 'Voltar',
} as const;

export const FEEDBACK_VENCEDORA_DESMARCADA =
  'Proposta atualizada. Ela deixou de ser a vencedora: decida de novo na aba Comparação.';

const fixed = (value: number | null | undefined, digits: number): string =>
  Number(value ?? 0).toFixed(digits);

export function edicaoMudaCondicoes(
  target: QuoteResponse,
  payload: QuoteResponseUpdatePayload,
): boolean {
  if (
    payload.currency !== undefined &&
    payload.currency.toUpperCase() !== target.currency.toUpperCase()
  ) {
    return true;
  }
  // exchangeRate undefined = campo vazio no form = sem mudanca.
  if (
    payload.exchangeRate !== undefined &&
    payload.exchangeRate !== null &&
    (target.exchangeRate === null || fixed(payload.exchangeRate, 6) !== fixed(target.exchangeRate, 6))
  ) {
    return true;
  }

  const moneyFields = ['freightCost', 'insuranceCost', 'otherFees'] as const;
  for (const field of moneyFields) {
    const next = payload[field];
    if (next !== undefined && fixed(next, 2) !== fixed(target[field], 2)) return true;
  }
  const rateFields = ['importDuty', 'ipi', 'pis', 'cofins'] as const;
  for (const field of rateFields) {
    const next = payload[field];
    if (next !== undefined && fixed(next, 4) !== fixed(target[field], 4)) return true;
  }

  if (payload.offeredIncoterm !== undefined && payload.offeredIncoterm !== target.offeredIncoterm) {
    return true;
  }
  if (
    payload.paymentTermsDays !== undefined &&
    Number(payload.paymentTermsDays) !== Number(target.paymentTermsDays)
  ) {
    return true;
  }

  const targetItems = target.items ?? [];
  if (targetItems.length === 0) {
    // Sem itens, o preco proposto e' editado direto.
    return payload.offeredPrice !== undefined && fixed(payload.offeredPrice, 2) !== fixed(target.offeredPrice, 2);
  }

  if (payload.items === undefined) return false;
  if (payload.items.length !== targetItems.length) return true;
  const previous = new Map(targetItems.map((item) => [item.quoteRequestItemId, item]));
  for (const next of payload.items) {
    const before = previous.get(next.quoteRequestItemId);
    if (!before) return true;
    const nextUnavailable = next.isUnavailable === true;
    if (nextUnavailable !== (before.isUnavailable === true)) return true;
    if (nextUnavailable) continue;
    if (fixed(next.unitPrice, 2) !== fixed(before.unitPrice, 2)) return true;
    if (Number(next.quantity ?? 0) !== Number(before.quantity ?? 0)) return true;
  }
  return false;
}
