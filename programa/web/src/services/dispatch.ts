import { api, ApiError } from '@/api/client';

export interface SupplierContact {
  id: number;
  supplierId: number;
  name: string;
  email: string;
  phone?: string | null;
  position?: string | null;
  isPrimary: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierContactForm {
  name: string;
  email: string;
  phone: string;
  position: string;
  isPrimary: boolean;
}

const emptyForm: SupplierContactForm = {
  name: '',
  email: '',
  phone: '',
  position: '',
  isPrimary: false,
};

export function getEmptyContactForm(): SupplierContactForm {
  return { ...emptyForm };
}

export function normalizeContact(raw: unknown): SupplierContact {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Resposta inesperada do servidor.');
  }
  const obj = raw as Record<string, unknown>;
  return {
    id: Number(obj.id),
    supplierId: Number(obj.supplierId),
    name: String(obj.name ?? ''),
    email: String(obj.email ?? ''),
    phone: (obj.phone as string | null) ?? null,
    position: (obj.position as string | null) ?? null,
    isPrimary: Boolean(obj.isPrimary),
    createdAt: String(obj.createdAt ?? ''),
    updatedAt: String(obj.updatedAt ?? ''),
  };
}

export async function listSupplierContacts(supplierId: number): Promise<SupplierContact[]> {
  const data = await api.get<unknown[]>(
    `/v1/suppliers/${supplierId}/contacts`,
  );
  return (Array.isArray(data) ? data : []).map(normalizeContact);
}

export async function listSupplierContactsBulk(supplierIds: number[]) {
  if (supplierIds.length === 0) return {} as Record<number, SupplierContact[]>;
  const data = await api.get<{ bySupplier?: Record<string, unknown[]> }>(
    `/v1/supplier-contacts`,
    { supplierIds: supplierIds.join(',') },
  );
  const map: Record<number, SupplierContact[]> = {};
  const bySupplier = data?.bySupplier ?? {};
  for (const [key, list] of Object.entries(bySupplier)) {
    map[Number(key)] = (Array.isArray(list) ? list : []).map(normalizeContact);
  }
  return map;
}

export async function createSupplierContact(
  supplierId: number,
  payload: SupplierContactForm,
): Promise<SupplierContact> {
  const data = await api.post<unknown>(`/v1/suppliers/${supplierId}/contacts`, {
    name: payload.name.trim(),
    email: payload.email.trim(),
    phone: payload.phone.trim() || null,
    position: payload.position.trim() || null,
    isPrimary: payload.isPrimary,
  });
  return normalizeContact(data);
}

export async function updateSupplierContact(
  supplierId: number,
  contactId: number,
  payload: SupplierContactForm,
): Promise<SupplierContact> {
  const data = await api.put<unknown>(
    `/v1/suppliers/${supplierId}/contacts/${contactId}`,
    {
      name: payload.name.trim(),
      email: payload.email.trim(),
      phone: payload.phone.trim() || null,
      position: payload.position.trim() || null,
      isPrimary: payload.isPrimary,
    },
  );
  return normalizeContact(data);
}

export async function deleteSupplierContact(supplierId: number, contactId: number): Promise<void> {
  await api.del<void>(`/v1/suppliers/${supplierId}/contacts/${contactId}`);
}

export interface DispatchRecipientPreview {
  supplierContactId: number;
  supplierId: number;
  supplierName: string;
  contactName: string;
  contactEmail: string;
  ccCount: number;
  cc: Array<{ contactId: number; email: string; name: string }>;
}

export interface DispatchPreviewResult {
  recipientCount: number;
  recipients: DispatchRecipientPreview[];
  preview: { subject: string; html: string; text: string } | null;
  cc: Array<{ email: string; name?: string }>;
  // E-mails fixos em copia automatica configurados no perfil da empresa
  // (CompanyProfile.dispatchCc). Serao adicionados como CC em todos os
  // envios desta empresa, independente dos recipients selecionados.
  companyCc: string[];
  // Validade real do link calculada pelo backend (fim do dia BRT do prazo da
  // cotacao quando ele governa; senao agora + expiresInDays).
  linkExpiresAt?: string;
  linkExpirySource?: 'deadline' | 'ttl';
}

const SAO_PAULO_DAY_KEY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Espelho de computeTokenExpiry (backend: src/utils/portalTokenExpiry.ts):
 * se o prazo da cotacao ainda nao venceu (fim do dia BRT > agora), o link do
 * portal vale ate esse instante e a validade em dias deixa de ser editavel.
 * Retorna null quando nao ha prazo governando (sem prazo ou prazo vencido).
 * Usado so para decidir o rotulo/modo da UI; a data do e-mail vem do backend.
 */
export function portalLinkExpiryFromDeadline(
  deadlineAt: string | null | undefined,
  now: Date = new Date(),
): Date | null {
  if (!deadlineAt) return null;
  const deadline = new Date(deadlineAt);
  if (Number.isNaN(deadline.getTime())) return null;
  const endOfDay = new Date(`${SAO_PAULO_DAY_KEY.format(deadline)}T23:59:59.999-03:00`);
  return endOfDay.getTime() > now.getTime() ? endOfDay : null;
}

export async function previewDispatch(
  quoteRequestId: number,
  recipientContactIds: number[],
  options: { subject?: string; message?: string; expiresInDays?: number } = {},
): Promise<DispatchPreviewResult> {
  return api.post<DispatchPreviewResult>(
    `/v1/quote-requests/${quoteRequestId}/dispatch/preview`,
    {
      recipientContactIds,
      subject: options.subject?.trim() || undefined,
      message: options.message?.trim() || undefined,
      expiresInDays: options.expiresInDays,
    },
  );
}

export interface DispatchTokenResult {
  supplierContactId: number;
  status: 'sent' | 'failed';
  error?: string;
  tokenId?: number;
  dispatchEventId: number;
  ccCount?: number;
  comexCc?: boolean;
}

export interface DispatchSendResult {
  dispatchEventId: number;
  status: 'completed' | 'partial' | 'failed';
  recipientsCount: number;
  sentCount: number;
  failedCount: number;
  results: DispatchTokenResult[];
}

export async function sendDispatch(
  quoteRequestId: number,
  recipientContactIds: number[],
  options: {
    subject?: string;
    message?: string;
    expiresInDays?: number;
    comexCcFirstOnly?: boolean;
  } = {},
): Promise<DispatchSendResult> {
  return api.post<DispatchSendResult>(
    `/v1/quote-requests/${quoteRequestId}/dispatch`,
    {
      recipientContactIds,
      subject: options.subject?.trim() || undefined,
      message: options.message?.trim() || undefined,
      expiresInDays: options.expiresInDays ?? 7,
      comexCcFirstOnly: options.comexCcFirstOnly,
    },
  );
}

export interface DispatchEventListItem {
  id: number;
  recipientsCount: number;
  subject: string;
  ccList: string | null;
  status: 'in_progress' | 'completed' | 'partial' | 'failed';
  createdAt: string;
  tokens: Array<{
    id: number;
    supplier: { id: number; name: string };
    contact: { id: number; name: string; email: string };
    expiresAt: string;
    revokedAt: string | null;
    firstSeenAt: string | null;
    lastSeenAt: string | null;
    accessCount: number;
    respondedAt: string | null;
    response: {
      id: number;
      submittedAt: string;
      totalPrice: string;
      currency: string;
      totalPriceCurrency: string;
    } | null;
  }>;
}

export async function listDispatches(quoteRequestId: number): Promise<DispatchEventListItem[]> {
  const data = await api.get<unknown[]>(`/v1/quote-requests/${quoteRequestId}/dispatches`);
  if (!Array.isArray(data)) return [];
  return data.map((raw) => {
    const obj = raw as Record<string, unknown>;
    return {
      id: Number(obj.id),
      recipientsCount: Number(obj.recipientsCount ?? 0),
      subject: String(obj.subject ?? ''),
      ccList: (obj.ccList as string | null) ?? null,
      status: (obj.status as DispatchEventListItem['status']) ?? 'in_progress',
      createdAt: String(obj.createdAt ?? ''),
      tokens: Array.isArray(obj.tokens) ? (obj.tokens as DispatchEventListItem['tokens']) : [],
    };
  });
}

export interface PortalTokenListItem {
  id: number;
  supplier: { id: number; name: string };
  contact: { id: number; name: string; email: string };
  expiresAt: string;
  revokedAt: string | null;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  accessCount: number;
  respondedAt: string | null;
  createdAt: string;
}

export interface PortalTokenGenerateResult {
  tokens: Array<{
    supplierContactId: number;
    supplierName: string;
    contactName: string;
    contactEmail: string;
    // O POST de geração devolve o raw token (uma única vez) em `token`.
    token: PortalTokenListItem & { token: string };
  }>;
  alreadyActiveCount: number;
  generatedCount: number;
}

export async function listPortalTokens(
  quoteRequestId: number,
): Promise<PortalTokenListItem[]> {
  const data = await api.get<unknown[]>(
    `/v1/quote-requests/${quoteRequestId}/portal-tokens`,
  );
  if (!Array.isArray(data)) return [];
  return data.map((raw) => {
    const obj = raw as Record<string, unknown>;
    const supplier = (obj.supplier as Record<string, unknown> | null) ?? null;
    const contact = (obj.contact as Record<string, unknown> | null) ?? null;
    return {
      id: Number(obj.id),
      supplier: {
        id: Number(supplier?.id ?? 0),
        name: String(supplier?.name ?? ''),
      },
      contact: {
        id: Number(contact?.id ?? 0),
        name: String(contact?.name ?? ''),
        email: String(contact?.email ?? ''),
      },
      expiresAt: String(obj.expiresAt ?? ''),
      revokedAt: (obj.revokedAt as string | null) ?? null,
      firstSeenAt: (obj.firstSeenAt as string | null) ?? null,
      lastSeenAt: (obj.lastSeenAt as string | null) ?? null,
      accessCount: Number(obj.accessCount ?? 0),
      respondedAt: (obj.respondedAt as string | null) ?? null,
      createdAt: String(obj.createdAt ?? ''),
    };
  });
}

export async function generatePortalTokens(
  quoteRequestId: number,
  supplierContactIds: number[],
  expiresInDays: number,
): Promise<PortalTokenGenerateResult> {
  return api.post<PortalTokenGenerateResult>(
    `/v1/quote-requests/${quoteRequestId}/portal-tokens`,
    { supplierContactIds, expiresInDays },
  );
}

export interface RegeneratePortalTokenResult {
  id: number;
  portalUrl: string;
  expiresAt: string;
  supplier: { id: number; name: string } | null;
  contact: { id: number; name: string; email: string } | null;
}

export async function regeneratePortalToken(
  tokenId: number,
  expiresInDays?: number,
): Promise<RegeneratePortalTokenResult> {
  return api.post<RegeneratePortalTokenResult>(
    `/v1/portal-tokens/${tokenId}/regenerate`,
    expiresInDays ? { expiresInDays } : {},
  );
}

export async function revokePortalToken(tokenId: number): Promise<{ ok: boolean }> {
  return api.post<{ ok: boolean }>(`/v1/portal-tokens/${tokenId}/revoke`, {});
}

export interface QuoteResponseReplyInput {
  // Editaveis na hora, na modal de "Responder" (ex.: preco alvo, fechamento
  // do pedido). Sem eles, o backend usa o assunto padrao e nenhuma mensagem
  // extra.
  subject?: string;
  message?: string;
  targetPrice?: number | null;
  // Target price POR ITEM (cotacoes multi-item) -- caminho independente do
  // `targetPrice` agregado acima, usado so' quando `items.length > 1`.
  itemTargets?: { quoteResponseItemId: number; targetPrice: number | null }[];
}

export interface QuoteResponseReplyResult {
  status: 'sent' | 'failed';
  to: string;
  cc: string[];
}

export interface QuoteResponseReplyPreview {
  to: string;
  cc: string[];
  subject: string;
  html: string;
  text: string;
}

export async function previewQuoteResponseReply(
  quoteResponseId: number,
  input: QuoteResponseReplyInput,
): Promise<QuoteResponseReplyPreview> {
  return api.post<QuoteResponseReplyPreview>(`/v1/quote-responses/${quoteResponseId}/reply/preview`, {
    subject: input.subject,
    message: input.message,
    targetPrice: input.targetPrice,
    itemTargets: input.itemTargets,
  });
}

export async function replyToQuoteResponse(
  quoteResponseId: number,
  input: QuoteResponseReplyInput = {},
): Promise<QuoteResponseReplyResult> {
  return api.post<QuoteResponseReplyResult>(`/v1/quote-responses/${quoteResponseId}/reply`, {
    subject: input.subject,
    message: input.message,
    targetPrice: input.targetPrice,
    itemTargets: input.itemTargets,
  });
}

export interface TargetPriceHistoryItem {
  id: number;
  quoteResponseId: number;
  targetPrice: string;
  sentById: number | null;
  sentAt: string;
  sentBy: { id: number; name: string } | null;
}

export async function getTargetPriceHistory(quoteResponseId: number): Promise<TargetPriceHistoryItem[]> {
  return api.get<TargetPriceHistoryItem[]>(`/v1/quote-responses/${quoteResponseId}/target-price-history`);
}

// Botao "Enviar Ordem de Compra" na Comparacao -- so' habilitado sobre a
// proposta vencedora (r.isWinner). Anexo = upload de PDF em base64 (so'-
// envio, sem storage duravel -- ver PLAN.md do PR4).
export interface QuotePurchaseOrderInput {
  subject?: string;
  message?: string;
  forwarderInfo?: string;
  /** Rastreio do forwarder escolhido no cadastro; o texto do e-mail continua sendo forwarderInfo. */
  forwarderId?: number;
  fileName: string;
  contentBase64: string;
  fileType: 'application/pdf';
  fileSize: number;
  /** 2o ao 5o PDF da PO (o 1o fica nos campos acima). So' vai quando ha mais de um arquivo. */
  extraAttachments?: Array<{
    fileName: string;
    contentBase64: string;
    fileType: 'application/pdf';
    fileSize: number;
  }>;
  /** Proposta que nao e a vencedora: o usuario confirmou o envio (sem isso o backend recusa). */
  nonWinner?: boolean;
}

export interface QuotePurchaseOrderResult {
  status: 'sent' | 'failed';
  to: string;
  cc: string[];
}

export async function sendPurchaseOrder(
  quoteResponseId: number,
  input: QuotePurchaseOrderInput,
): Promise<QuotePurchaseOrderResult> {
  return api.post<QuotePurchaseOrderResult>(`/v1/quote-responses/${quoteResponseId}/purchase-order`, {
    subject: input.subject,
    message: input.message,
    forwarderInfo: input.forwarderInfo,
    forwarderId: input.forwarderId,
    fileName: input.fileName,
    contentBase64: input.contentBase64,
    fileType: input.fileType,
    fileSize: input.fileSize,
    ...(input.extraAttachments ? { extraAttachments: input.extraAttachments } : {}),
    ...(input.nonWinner ? { nonWinner: true } : {}),
  });
}

// PR4b: Ordem de Compra ao PARCEIRO de Credit Support vencedor (mesmo corpo da PO ao fornecedor).
export async function sendPurchaseOrderToPartner(
  creditSupportRequestId: number,
  input: QuotePurchaseOrderInput,
): Promise<QuotePurchaseOrderResult> {
  return api.post<QuotePurchaseOrderResult>(
    `/v1/credit-support-requests/${creditSupportRequestId}/purchase-order`,
    {
      subject: input.subject,
      message: input.message,
      forwarderInfo: input.forwarderInfo,
      forwarderId: input.forwarderId,
      fileName: input.fileName,
      contentBase64: input.contentBase64,
      fileType: input.fileType,
      fileSize: input.fileSize,
      ...(input.extraAttachments ? { extraAttachments: input.extraAttachments } : {}),
    },
  );
}

// Destinatarios da PO (so leitura): a MESMA lista que o envio usa. Informativo no modal.
export interface PurchaseOrderRecipients {
  to: { name: string; email: string };
  contactCc: Array<{ name: string; email: string }>;
  comexCc: string[];
  cc: string[];
}

export async function getPurchaseOrderRecipients(
  quoteResponseId: number,
): Promise<PurchaseOrderRecipients> {
  return api.get<PurchaseOrderRecipients>(
    `/v1/quote-responses/${quoteResponseId}/purchase-order/recipients`,
  );
}

export async function getPartnerPurchaseOrderRecipients(
  creditSupportRequestId: number,
): Promise<PurchaseOrderRecipients> {
  return api.get<PurchaseOrderRecipients>(
    `/v1/credit-support-requests/${creditSupportRequestId}/purchase-order/recipients`,
  );
}

export { ApiError };