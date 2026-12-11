// Helpers para a página de Respostas e Comparações.
// - Prisma Decimal chega como string (ou number) e precisa ser normalizado
//   para número antes de qualquer cálculo ou formatação.
// - Mantemos aqui tipos compartilhados para evitar divergência entre
//   as páginas que consomem esses endpoints.

import { api, ApiError } from '@/api/client';

export type Incoterm =
  | 'EXW' | 'FCA' | 'FAS' | 'FOB' | 'CFR' | 'CIF'
  | 'CPT' | 'CIP' | 'DAP' | 'DPU' | 'DDP';

export const INCOTERMS: Incoterm[] = [
  'EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF',
  'CPT', 'CIP', 'DAP', 'DPU', 'DDP',
];

export interface QuoteResponseItem {
  id: number;
  quoteResponseId: number;
  quoteRequestItemId: number;
  unitPrice: number;
  quantity: number;
  totalPrice: number;
  leadTimeDays: number | null;
  notes: string | null;
  productName?: string | null;
  targetPrice?: number | null;
  incotermPrices?:
    | { incoterm: Incoterm; unitPrice: string | number; totalPrice: string | number }[]
    | null;
  // Porto de origem informado pelo fornecedor so quando difere da geral; null = herda a geral.
  originPort?: string | null;
  // Fornecedor marcou "Temporarily unavailable": preco/quantidade chegam como 0 e nao valem nada.
  isUnavailable?: boolean;
  // Fornecedor marcou o item como Dangerous Goods (checkbox simples; ausente/false = nao DG).
  isDangerousGood?: boolean;
}

export interface QuoteResponse {
  id: number;
  quoteRequestId: number;
  supplierId: number;
  offeredPrice: number;
  currency: string;
  exchangeRate: number | null;
  freightCost: number;
  insuranceCost: number;
  otherFees: number;
  importDuty: number;
  ipi: number;
  pis: number;
  cofins: number;
  offeredIncoterm: Incoterm;
  paymentTermsDays: number;
  leadTimeDays: number | null;
  notes: string | null;
  isWinner: boolean;
  totalLandedCost: number;
  submittedAt: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  targetPrice?: number | null;
  // Porto de origem geral declarado pelo fornecedor (informativo); null = nao informado.
  originPort?: string | null;
  items?: QuoteResponseItem[];
  source?: 'manual' | 'portal';
  supplier?: {
    id: number;
    name: string;
    country?: string | null;
    status?: 'active' | 'inactive' | 'blocked';
  };
  quoteRequest?: {
    id: number;
    requestCode: string;
    productName: string;
    status: 'open' | 'closed';
    currency: string;
  };
}

export interface QuoteResponsePayload {
  quoteRequestId: number;
  supplierId: number;
  offeredPrice: number;
  currency: string;
  exchangeRate?: number | null;
  freightCost: number;
  insuranceCost: number;
  otherFees: number;
  importDuty: number;
  ipi: number;
  pis: number;
  cofins: number;
  offeredIncoterm: Incoterm;
  paymentTermsDays: number;
  notes?: string | null;
  targetPrice?: number | null;
  items?: {
    quoteRequestItemId: number;
    unitPrice: number;
    quantity: number;
    leadTimeDays?: number | null;
    notes?: string | null;
  }[];
}

// Item no PUT /quote-responses/:id. Origem e DG nao vao no payload (o backend preserva);
// item indisponivel segue `isUnavailable: true` sem preco/quantidade.
export interface QuoteResponseUpdateItemPayload {
  quoteRequestItemId: number;
  isUnavailable?: boolean;
  unitPrice?: number;
  quantity?: number;
  leadTimeDays?: number | null;
  notes?: string | null;
}

// Edicao de proposta existente: nunca envia fornecedor, cotacao, vencedora nem preco-alvo.
export type QuoteResponseUpdatePayload = Partial<
  Omit<QuoteResponsePayload, 'quoteRequestId' | 'supplierId' | 'items' | 'targetPrice'>
> & {
  leadTimeDays?: number | null;
  items?: QuoteResponseUpdateItemPayload[];
};

// Origem efetiva por item (informativa; nao entra em score nem landed cost).
export interface ItemOrigin {
  quoteRequestItemId: number;
  productName: string | null;
  originPort: string | null;
  overridden: boolean;
}

// Item que o fornecedor marcou como DG (informativo; nao entra em score nem landed cost).
export interface DangerousGoodItem {
  quoteRequestItemId: number;
  productName: string;
}

export interface ComparisonResult {
  currency?: string;
  id?: number;
  quoteResponseId?: number;
  supplierId: number;
  supplier?: { id: number; name: string };
  contact?: { id?: number; name: string; email: string } | null;
  offeredPrice: number;
  offeredIncoterm: Incoterm;
  paymentTermsDays: number;
  exchangeRate: number | null;
  freightCost: number;
  insuranceCost: number;
  otherFees: number;
  importDutyRate: number;
  ipiRate: number;
  pisRate: number;
  cofinsRate: number;
  cifValue: number;
  importDutyAmount: number;
  ipiAmount: number;
  pisCofinsAmount: number;
  totalLandedCost: number;
  priceScore: number;
  paymentTermsScore: number;
  incotermScore: number;
  qualityScore: number;
  totalScore: number;
  isWinner: boolean;
  leadTimeDays: number | null;
  originPort?: string | null;
  itemOrigins?: ItemOrigin[];
  dgItems?: DangerousGoodItem[];
  // Informativo: observacoes da resposta (portal ou manual). Ausente (historico) -> null.
  notes?: string | null;
  // Quantidade divergente (todos os itens presentes): o preco do ranking ja e o unitario
  // cotado x quantidade PEDIDA. Ausente (historico persistido) -> undefined.
  quantityAdjusted?: boolean;
  quantityMismatches?: QuantityMismatchInfo[];
  // PR4a (Credit Support): linha = alternativa via parceiro. `quoteResponseId`/`supplierId`
  // continuam os da resposta de ORIGEM; a identidade do candidato e `candidateKey`.
  creditSupportRequestId?: number | null;
  creditPartner?: { id: number; name: string } | null;
  partnerContact?: { id: number; name: string; email: string } | null;
  partnerValidityDays?: number | null;
  validityExpired?: boolean;
}

// Chave composta do candidato na Comparacao (resposta direta x alternativa via parceiro).
export function candidateKey(r: {
  quoteResponseId?: number;
  supplierId: number;
  creditSupportRequestId?: number | null;
}): string {
  return `${r.quoteResponseId ?? 's' + r.supplierId}:${r.creditSupportRequestId ?? 0}`;
}

export interface QuantityMismatchInfo {
  quoteRequestItemId: number;
  productName: string;
  requested: number;
  offered: number;
}

function normalizeQuantityMismatches(raw: unknown): QuantityMismatchInfo[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((entry: any) => ({
    quoteRequestItemId: asNumber(entry?.quoteRequestItemId),
    productName: String(entry?.productName ?? ''),
    requested: asNumber(entry?.requested),
    offered: asNumber(entry?.offered),
  }));
}

export interface ComparisonRecord {
  id: number;
  quoteRequestId: number;
  executedById: number | null;
  executedBy?: { id: number; name: string; email: string } | null;
  priceWeight: number;
  paymentTermsWeight: number;
  incotermWeight: number;
  winnerQuoteResponseId: number | null;
  createdAt: string;
  approvalStatus?: string;
  results: ComparisonResult[];
}

export interface ComparisonHistoryResponse {
  quoteRequestId: number;
  comparisons: ComparisonRecord[];
}

export interface ComparisonWeights {
  priceWeight: number;
  paymentTermsWeight: number;
  incotermWeight: number;
  qualityWeight: number;
}

function asNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }
  if (value && typeof value === 'object' && 'toString' in value) {
    const n = Number(String(value));
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function asOriginPort(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

// Regra de heranca da origem (espelha src/utils/originPort.ts do backend).
export function sameOrigin(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = asOriginPort(a);
  const right = asOriginPort(b);
  return left !== null && right !== null && left.toLowerCase() === right.toLowerCase();
}

/** Origem efetiva do item: a propria, ou a geral quando herda. */
export function effectiveOriginPort(
  item: string | null | undefined,
  general: string | null | undefined,
): string | null {
  return asOriginPort(item) ?? asOriginPort(general);
}

/** Item com origem propria diferente da geral (ou geral nao informada). */
export function isOriginOverride(
  item: string | null | undefined,
  general: string | null | undefined,
): boolean {
  const own = asOriginPort(item);
  return own !== null && !sameOrigin(own, general);
}

function asIncoterm(value: unknown): Incoterm {
  const v = String(value ?? '').toUpperCase();
  return (INCOTERMS as readonly string[]).includes(v) ? (v as Incoterm) : 'EXW';
}

export function normalizeResponse(raw: unknown): QuoteResponse {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Resposta inesperada do servidor.');
  }
  const obj = raw as Record<string, unknown>;
  const supplierRaw = obj.supplier as Record<string, unknown> | undefined;
  const qrRaw = obj.quoteRequest as Record<string, unknown> | undefined;
  const source =
    typeof obj.source === 'string' && obj.source === 'portal' ? 'portal' : 'manual';
  return {
    id: asNumber(obj.id),
    quoteRequestId: asNumber(obj.quoteRequestId),
    supplierId: asNumber(obj.supplierId),
    offeredPrice: asNumber(obj.offeredPrice),
    currency: String(obj.currency ?? 'USD').toUpperCase(),
    exchangeRate: obj.exchangeRate === null || obj.exchangeRate === undefined
      ? null
      : asNumber(obj.exchangeRate),
    freightCost: asNumber(obj.freightCost),
    insuranceCost: asNumber(obj.insuranceCost),
    otherFees: asNumber(obj.otherFees),
    importDuty: asNumber(obj.importDuty),
    ipi: asNumber(obj.ipi),
    pis: asNumber(obj.pis),
    cofins: asNumber(obj.cofins),
    offeredIncoterm: asIncoterm(obj.offeredIncoterm),
    paymentTermsDays: asNumber(obj.paymentTermsDays),
    leadTimeDays: obj.leadTimeDays === null || obj.leadTimeDays === undefined
      ? null
      : asNumber(obj.leadTimeDays),
    notes: (obj.notes as string | null) ?? null,
    isWinner: Boolean(obj.isWinner),
    totalLandedCost: asNumber(obj.totalLandedCost),
    submittedAt: String(obj.submittedAt ?? obj.createdAt ?? ''),
    version: asNumber(obj.version ?? 1) || 1,
    createdAt: String(obj.createdAt ?? ''),
    updatedAt: String(obj.updatedAt ?? ''),
    targetPrice: obj.targetPrice === null || obj.targetPrice === undefined ? null : asNumber(obj.targetPrice),
    originPort: asOriginPort(obj.originPort),
    items: Array.isArray(obj.items)
      ? obj.items.map((i: any) => ({
          id: asNumber(i.id),
          quoteResponseId: asNumber(i.quoteResponseId),
          quoteRequestItemId: asNumber(i.quoteRequestItemId),
          unitPrice: asNumber(i.unitPrice),
          quantity: asNumber(i.quantity),
          totalPrice: asNumber(i.totalPrice),
          leadTimeDays: i.leadTimeDays === null || i.leadTimeDays === undefined ? null : asNumber(i.leadTimeDays),
          notes: (i.notes as string | null) ?? null,
          productName: i.quoteRequestItem?.productName ?? null,
          targetPrice: i.targetPrice === null || i.targetPrice === undefined ? null : asNumber(i.targetPrice),
          incotermPrices: Array.isArray(i.incotermPrices) ? i.incotermPrices : null,
          originPort: asOriginPort(i.originPort),
          isUnavailable: Boolean(i.isUnavailable),
          isDangerousGood: Boolean(i.isDangerousGood) && !i.isUnavailable,
        }))
      : undefined,
    source,
    supplier: supplierRaw
      ? {
          id: asNumber(supplierRaw.id),
          name: String(supplierRaw.name ?? ''),
          country: (supplierRaw.country as string | null) ?? undefined,
          status: supplierRaw.status as 'active' | 'inactive' | 'blocked' | undefined,
        }
      : undefined,
    quoteRequest: qrRaw
      ? {
          id: asNumber(qrRaw.id),
          requestCode: String(qrRaw.requestCode ?? ''),
          productName: String(qrRaw.productName ?? ''),
          status: (qrRaw.status as 'open' | 'closed') ?? 'open',
          currency: String(qrRaw.currency ?? 'USD').toUpperCase(),
        }
      : undefined,
  };
}

export function normalizeComparisonResult(raw: unknown): ComparisonResult {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Resposta inesperada do servidor.');
  }
  const obj = raw as Record<string, unknown>;
  // O endpoint /compare devolve `supplier`/`contact` no nivel topo; o de
  // historico aninha o fornecedor em `quoteResponse.supplier` (com o contato
  // principal em `contacts[0]`). Lemos ambos os formatos.
  const quoteResponseRaw = obj.quoteResponse as Record<string, unknown> | undefined;
  const supplierRaw =
    (obj.supplier as Record<string, unknown> | undefined) ??
    (quoteResponseRaw?.supplier as Record<string, unknown> | undefined);
  const contactRaw =
    (obj.contact as Record<string, unknown> | null | undefined) ??
    (Array.isArray((supplierRaw as { contacts?: unknown })?.contacts)
      ? ((supplierRaw as { contacts?: Record<string, unknown>[] }).contacts?.[0] ?? null)
      : null);
  return {
    id: obj.id !== undefined && obj.id !== null ? asNumber(obj.id) : undefined,
    quoteResponseId: (() => {
      const fallback = obj.quoteResponseId ?? obj.id;
      return fallback !== undefined && fallback !== null ? asNumber(fallback) : undefined;
    })(),
    supplierId: asNumber(obj.supplierId),
    supplier: supplierRaw
      ? {
          id: asNumber(supplierRaw.id),
          name: String(supplierRaw.name ?? ''),
        }
      : undefined,
    contact: contactRaw
      ? {
          id: contactRaw.id !== undefined && contactRaw.id !== null ? asNumber(contactRaw.id) : undefined,
          name: String(contactRaw.name ?? ''),
          email: String(contactRaw.email ?? ''),
        }
      : null,
    offeredPrice: asNumber(obj.offeredPrice),
    offeredIncoterm: asIncoterm(obj.offeredIncoterm),
    paymentTermsDays: asNumber(obj.paymentTermsDays),
    exchangeRate: obj.exchangeRate === null || obj.exchangeRate === undefined
      ? null
      : asNumber(obj.exchangeRate),
    freightCost: asNumber(obj.freightCost),
    insuranceCost: asNumber(obj.insuranceCost),
    otherFees: asNumber(obj.otherFees),
    currency: typeof obj.currency === 'string' ? obj.currency.trim().toUpperCase() : undefined,
    importDutyRate: asNumber(obj.importDutyRate),
    ipiRate: asNumber(obj.ipiRate),
    pisRate: asNumber(obj.pisRate),
    cofinsRate: asNumber(obj.cofinsRate),
    cifValue: asNumber(obj.cifValue),
    importDutyAmount: asNumber(obj.importDutyAmount),
    ipiAmount: asNumber(obj.ipiAmount),
    pisCofinsAmount: asNumber(obj.pisCofinsAmount),
    totalLandedCost: asNumber(obj.totalLandedCost),
    priceScore: asNumber(obj.priceScore),
    paymentTermsScore: asNumber(obj.paymentTermsScore),
    incotermScore: asNumber(obj.incotermScore),
    qualityScore: asNumber(obj.qualityScore),
    totalScore: asNumber(obj.totalScore),
    isWinner: Boolean(obj.isWinner),
    leadTimeDays: obj.leadTimeDays === null || obj.leadTimeDays === undefined
      ? null
      : asNumber(obj.leadTimeDays),
    originPort: asOriginPort(obj.originPort),
    // Ausente (historico persistido) -> undefined: a UI simplesmente nao mostra overrides.
    itemOrigins: Array.isArray(obj.itemOrigins)
      ? obj.itemOrigins.map((entry: any) => ({
          quoteRequestItemId: asNumber(entry?.quoteRequestItemId),
          productName: typeof entry?.productName === 'string' ? entry.productName : null,
          originPort: asOriginPort(entry?.originPort),
          overridden: Boolean(entry?.overridden),
        }))
      : undefined,
    // Ausente (historico persistido) -> undefined: a UI nao mostra selo DG.
    dgItems: Array.isArray(obj.dgItems)
      ? obj.dgItems.map((entry: any) => ({
          quoteRequestItemId: asNumber(entry?.quoteRequestItemId),
          productName: typeof entry?.productName === 'string' ? entry.productName : '',
        }))
      : undefined,
    notes: typeof obj.notes === 'string' && obj.notes.trim() ? obj.notes : null,
    quantityAdjusted: obj.quantityAdjusted === undefined ? undefined : Boolean(obj.quantityAdjusted),
    quantityMismatches: obj.quantityMismatches === undefined
      ? undefined
      : normalizeQuantityMismatches(obj.quantityMismatches),
    // PR4a: ausente (backend antigo/historico) -> null/false, nunca undefined.
    creditSupportRequestId:
      obj.creditSupportRequestId === undefined || obj.creditSupportRequestId === null
        ? null
        : asNumber(obj.creditSupportRequestId),
    creditPartner: normalizePartnerRef(obj.creditPartner),
    partnerContact: normalizePartnerContact(obj.partnerContact),
    partnerValidityDays:
      obj.partnerValidityDays === undefined || obj.partnerValidityDays === null
        ? null
        : asNumber(obj.partnerValidityDays),
    validityExpired: Boolean(obj.validityExpired),
  };
}

function normalizePartnerRef(raw: unknown): { id: number; name: string } | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  return { id: asNumber(obj.id), name: String(obj.name ?? '') };
}

function normalizePartnerContact(raw: unknown): { id: number; name: string; email: string } | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  return { id: asNumber(obj.id), name: String(obj.name ?? ''), email: String(obj.email ?? '') };
}

export function normalizeComparisonRecord(raw: unknown): ComparisonRecord {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Resposta inesperada do servidor.');
  }
  const obj = raw as Record<string, unknown>;
  const results = Array.isArray(obj.results) ? obj.results.map(normalizeComparisonResult) : [];
  const executedByRaw = obj.executedBy as Record<string, unknown> | null | undefined;
  return {
    id: asNumber(obj.id),
    quoteRequestId: asNumber(obj.quoteRequestId),
    executedById: obj.executedById === null || obj.executedById === undefined
      ? null
      : asNumber(obj.executedById),
    executedBy: executedByRaw
      ? {
          id: asNumber(executedByRaw.id),
          name: String(executedByRaw.name ?? ''),
          email: String(executedByRaw.email ?? ''),
        }
      : null,
    priceWeight: asNumber(obj.priceWeight),
    paymentTermsWeight: asNumber(obj.paymentTermsWeight),
    incotermWeight: asNumber(obj.incotermWeight),
    winnerQuoteResponseId: obj.winnerQuoteResponseId === null || obj.winnerQuoteResponseId === undefined
      ? null
      : asNumber(obj.winnerQuoteResponseId),
    approvalStatus: String(obj.approvalStatus ?? 'not_required'),
    createdAt: String(obj.createdAt ?? ''),
    results,
  };
}

export async function listQuoteResponses(): Promise<QuoteResponse[]> {
  const data = await api.get<unknown[]>('/v1/quote-responses');
  return Array.isArray(data) ? data.map(normalizeResponse) : [];
}

export async function createQuoteResponse(payload: QuoteResponsePayload): Promise<QuoteResponse> {
  const created = await api.post<unknown>('/v1/quote-responses', { ...payload });
  return normalizeResponse(created);
}

export async function updateQuoteResponse(
  id: number,
  payload: QuoteResponseUpdatePayload,
): Promise<QuoteResponse> {
  const updated = await api.put<unknown>(`/v1/quote-responses/${id}`, { ...payload });
  return normalizeResponse(updated);
}

export async function deleteQuoteResponse(id: number): Promise<void> {
  await api.del<void>(`/v1/quote-responses/${id}`);
}

// Proposta que ficou FORA do ranking: item(ns) temporariamente indisponivel(is)
// ('unavailable') ou proposta parcial ('partial': item faltando, item que nao pertence
// mais a cotacao ou duplicado). Backend antigo sem `reason` -> 'unavailable'.
export interface ExcludedItemRef {
  quoteRequestItemId: number;
  productName: string;
}

export interface ExcludedComparisonResponse {
  quoteResponseId: number;
  supplierId: number;
  supplier: { id: number; name: string };
  // PR4a: alternativa via parceiro fora do ranking (null na resposta direta). Opcionais no
  // tipo (fixtures antigas); o normalizador sempre preenche.
  creditSupportRequestId?: number | null;
  creditPartner?: { id: number; name: string } | null;
  // 'stale' = so alternativas: a proposta do fornecedor mudou depois do encaminhamento.
  reason: 'unavailable' | 'partial' | 'stale';
  unavailableItems: ExcludedItemRef[];
  partial?: {
    missingItems: ExcludedItemRef[];
    quantityMismatches: QuantityMismatchInfo[];
    extraItems: ExcludedItemRef[];
    duplicateItems: ExcludedItemRef[];
  };
}

function normalizeItemRefs(raw: unknown): ExcludedItemRef[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item: any) => ({
    quoteRequestItemId: asNumber(item?.quoteRequestItemId),
    productName: String(item?.productName ?? ''),
  }));
}

function normalizeExcluded(raw: unknown): ExcludedComparisonResponse[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((entry: any) => ({
    quoteResponseId: asNumber(entry?.quoteResponseId),
    supplierId: asNumber(entry?.supplierId),
    supplier: {
      id: asNumber(entry?.supplier?.id ?? entry?.supplierId),
      name: String(entry?.supplier?.name ?? ''),
    },
    creditSupportRequestId:
      entry?.creditSupportRequestId === undefined || entry?.creditSupportRequestId === null
        ? null
        : asNumber(entry.creditSupportRequestId),
    creditPartner: normalizePartnerRef(entry?.creditPartner),
    reason: entry?.reason === 'partial' ? 'partial' : entry?.reason === 'stale' ? 'stale' : 'unavailable',
    unavailableItems: normalizeItemRefs(entry?.unavailableItems),
    partial: entry?.partial && typeof entry.partial === 'object'
      ? {
          missingItems: normalizeItemRefs(entry.partial.missingItems),
          quantityMismatches: normalizeQuantityMismatches(entry.partial.quantityMismatches),
          extraItems: normalizeItemRefs(entry.partial.extraItems),
          duplicateItems: normalizeItemRefs(entry.partial.duplicateItems),
        }
      : undefined,
  }));
}

export interface ExecuteComparisonResult {
  results: ComparisonResult[];
  pendingApproval: boolean;
  winnerQuoteResponseId: number | null;
  // PR4a: vencedor = alternativa via parceiro (null = direta ou sem vencedor). Opcional no
  // tipo (fixtures antigas); o normalizador sempre preenche.
  winnerCreditSupportRequestId?: number | null;
  thresholdValue: number | null;
  comparisonId: number;
  // PR4a: candidatos ranqueados (diretas + alternativas). Ausente no backend antigo.
  candidateCount?: number;
  excluded?: ExcludedComparisonResponse[];
}

function asOptionalCount(value: unknown): number | undefined {
  return value === undefined || value === null ? undefined : asNumber(value);
}

export async function executeComparison(
  quoteRequestId: number,
  weights?: ComparisonWeights,
): Promise<ExecuteComparisonResult> {
  const body = weights ? { ...weights } : {};
  const data = await api.post<unknown>(
    `/v1/quote-requests/${quoteRequestId}/compare`,
    body,
  );
  if (typeof data !== 'object' || data === null) {
    throw new Error('Resposta inesperada');
  }
  const obj = data as Record<string, unknown>;
  return {
    results: Array.isArray(obj.results) ? obj.results.map(normalizeComparisonResult) : [],
    pendingApproval: Boolean(obj.pendingApproval),
    winnerQuoteResponseId: obj.winnerQuoteResponseId ? asNumber(obj.winnerQuoteResponseId) : null,
    winnerCreditSupportRequestId: obj.winnerCreditSupportRequestId ? asNumber(obj.winnerCreditSupportRequestId) : null,
    thresholdValue: obj.thresholdValue ? asNumber(obj.thresholdValue) : null,
    comparisonId: asNumber(obj.comparisonId),
    candidateCount: asOptionalCount(obj.candidateCount),
    excluded: normalizeExcluded(obj.excluded),
  };
}

export interface PreviewComparisonResult {
  results: ComparisonResult[];
  winnerQuoteResponseId: number | null;
  // PR4a: vencedor = alternativa via parceiro (null = direta ou sem vencedor). Opcional no
  // tipo (fixtures antigas); o normalizador sempre preenche.
  winnerCreditSupportRequestId?: number | null;
  pendingApproval: boolean;
  thresholdValue: number | null;
  responseCount: number;
  // PR4a: candidatos ranqueados (diretas + alternativas). Ausente no backend antigo.
  candidateCount?: number;
  excluded?: ExcludedComparisonResponse[];
  // Vencedora GRAVADA (isWinner) e se foi uma ESCOLHA MANUAL vigente. Ausente/null = nenhuma
  // vencedora gravada (ou backend antigo): a tela segue a vencedora do score.
  persistedWinner?: PersistedWinnerInfo | null;
}

export interface PersistedWinnerInfo {
  quoteResponseId: number;
  creditSupportRequestId: number | null;
  manual: boolean;
}

function normalizePersistedWinner(raw: unknown): PersistedWinnerInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const quoteResponseId = asNumber(obj.quoteResponseId);
  if (!(quoteResponseId > 0)) return null;
  const creditSupportRequestId =
    obj.creditSupportRequestId === undefined || obj.creditSupportRequestId === null
      ? null
      : asNumber(obj.creditSupportRequestId);
  return { quoteResponseId, creditSupportRequestId, manual: obj.manual === true };
}

export async function previewComparison(
  quoteRequestId: number,
  weights?: ComparisonWeights,
): Promise<PreviewComparisonResult> {
  const body = weights ? { ...weights } : {};
  const data = await api.post<unknown>(
    `/v1/quote-requests/${quoteRequestId}/compare/preview`,
    body,
  );
  if (typeof data !== 'object' || data === null) {
    throw new Error('Resposta inesperada');
  }
  const obj = data as Record<string, unknown>;
  return {
    results: Array.isArray(obj.results) ? obj.results.map(normalizeComparisonResult) : [],
    winnerQuoteResponseId: obj.winnerQuoteResponseId ? asNumber(obj.winnerQuoteResponseId) : null,
    winnerCreditSupportRequestId: obj.winnerCreditSupportRequestId ? asNumber(obj.winnerCreditSupportRequestId) : null,
    pendingApproval: Boolean(obj.pendingApproval),
    thresholdValue: obj.thresholdValue ? asNumber(obj.thresholdValue) : null,
    responseCount: asNumber(obj.responseCount),
    candidateCount: asOptionalCount(obj.candidateCount),
    excluded: normalizeExcluded(obj.excluded),
    persistedWinner: normalizePersistedWinner(obj.persistedWinner),
  };
}

export async function approveAward(
  quoteRequestId: number,
  comparisonId: number,
): Promise<void> {
  await api.post<unknown>(`/v1/quote-requests/${quoteRequestId}/comparisons/${comparisonId}/approve`);
}

export interface SetManualWinnerPayload {
  quoteResponseId: number;
  // PR4a: escolher a alternativa via parceiro da resposta `quoteResponseId` (ausente = direta).
  creditSupportRequestId?: number;
  reason?: string | null;
}

export async function setManualWinner(
  quoteRequestId: number,
  payload: SetManualWinnerPayload,
): Promise<void> {
  await api.post<unknown>(`/v1/quote-requests/${quoteRequestId}/winner`, { ...payload });
}

// F12: avaliacao opcional do fornecedor vencedor enviada ao concluir.
export interface SupplierReviewInput {
  supplierId: number;
  priceRating: number;
  leadTimeRating: number;
  qualityRating: number;
  comment?: string | null;
}

export async function closeQuoteRequest(
  quoteRequestId: number,
  options?: { notifyLosers?: boolean; review?: SupplierReviewInput | null },
): Promise<void> {
  const body: Record<string, unknown> = {
    notifyLosers: options?.notifyLosers ?? false,
  };
  if (options?.review) {
    body.review = options.review;
  }
  await api.post<unknown>(`/v1/quote-requests/${quoteRequestId}/close`, body);
}

export async function listComparisons(quoteRequestId: number): Promise<ComparisonHistoryResponse> {
  const data = await api.get<unknown>(`/v1/quote-requests/${quoteRequestId}/comparisons`);
  if (typeof data !== 'object' || data === null) {
    return { quoteRequestId, comparisons: [] };
  }
  const obj = data as Record<string, unknown>;
  const list = Array.isArray(obj.comparisons) ? obj.comparisons.map(normalizeComparisonRecord) : [];
  return {
    quoteRequestId: asNumber(obj.quoteRequestId ?? quoteRequestId),
    comparisons: list,
  };
}

export function messageOf(err: unknown): string {
  if (err instanceof ApiError) {
    const body = err.body as { message?: unknown } | null;
    if (body && typeof body.message === 'string') return body.message;
    return err.message;
  }
  return err instanceof Error ? err.message : 'Erro desconhecido.';
}
