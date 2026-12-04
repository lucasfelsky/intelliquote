import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';
import { AuditLogService } from './AuditLogService';
import { ForecastCotacaoVinculoService } from './ForecastCotacaoVinculoService';
import { sendAndLog } from '../mailer/MailerService';
import { renderPoFromTemplate } from '../mailer/renderQuotePo';
import {
  EMAIL_LOGO_CID,
  EMAIL_SIGNATURE_CID,
  emailLogoDisplaySize,
  getEmailLogoAttachment,
  isEmailLogoPlaceholder,
} from '../mailer/emailLogo';
import type { MailAttachment } from '../mailer/Mailer';
import {
  PO_MAX_ATTACHMENTS,
  PO_MAX_TOTAL_ATTACHMENT_BYTES,
  PO_SINGLE_FILE_TOO_LARGE_MESSAGE,
  PO_TOO_MANY_FILES_MESSAGE,
  PO_TOTAL_TOO_LARGE_MESSAGE,
} from '../constants/purchaseOrder';
import { quotePurchaseOrderSchema } from '../validators/domain';
import { HttpError } from '../utils/http';
import { mergeCc, resolveContactRecipients } from '../utils/contactRecipients';
import {
  CompanyProfileService,
  loadComercialEmails,
  readDispatchCc,
} from './CompanyProfileService';

// Envio do e-mail de "Ordem de Compra" (SMTP real, com o PDF do usuario anexado).
// Trecho comum da PO ao fornecedor vencedor (QuoteResponseController.sendPurchaseOrder)
// e da PO ao parceiro de Credit Support (CreditSupportController.sendPurchaseOrder, PR4b).
// Extraido SEM mudar o comportamento do caminho do fornecedor: mesmas queries, mesma
// ordem, mesmas mensagens e status.

// Limite TOTAL dos PDFs anexados (1 a 5 arquivos, base64 em JSON) -- ver override de body-parser
// em app.ts (PO_JSON_BODY_LIMIT_BYTES) e a TRAP do limite global de 1mb.
export const PO_MAX_FILE_SIZE_BYTES = PO_MAX_TOTAL_ATTACHMENT_BYTES;

export function decodePoAttachment(content: string): Buffer {
  const normalized = content.includes(',') ? content.split(',').pop() ?? '' : content;
  try {
    return Buffer.from(normalized, 'base64');
  } catch (_error) {
    throw new HttpError(400, 'Conteudo base64 do PDF invalido.');
  }
}

export type QuotePurchaseOrderPayload = z.infer<typeof quotePurchaseOrderSchema>;

export interface PoAnexoPreparado {
  fileName: string;
  content: Buffer;
}

// Valida e decodifica os PDFs da PO: o principal (campos atuais) primeiro, depois `extraAttachments`.
// Mesmas checagens do PDF unico de antes (tamanho declarado, vazio, tamanho real), agora sobre a SOMA.
// Com 1 arquivo as mensagens continuam as antigas.
export function prepararAnexosDaPo(
  payload: Pick<
    QuotePurchaseOrderPayload,
    'fileName' | 'contentBase64' | 'fileSize' | 'extraAttachments'
  >,
): PoAnexoPreparado[] {
  const arquivos = [
    {
      fileName: payload.fileName,
      contentBase64: payload.contentBase64,
      fileSize: payload.fileSize,
      principal: true,
    },
    ...(payload.extraAttachments ?? []).map((extra) => ({
      fileName: extra.fileName,
      contentBase64: extra.contentBase64,
      fileSize: extra.fileSize,
      principal: false,
    })),
  ];
  if (arquivos.length > PO_MAX_ATTACHMENTS) {
    throw new HttpError(400, PO_TOO_MANY_FILES_MESSAGE);
  }
  const mensagemDeExcesso =
    arquivos.length === 1 ? PO_SINGLE_FILE_TOO_LARGE_MESSAGE : PO_TOTAL_TOO_LARGE_MESSAGE;

  const somaDeclarada = arquivos.reduce((acc, arquivo) => acc + arquivo.fileSize, 0);
  if (somaDeclarada > PO_MAX_TOTAL_ATTACHMENT_BYTES) {
    throw new HttpError(400, mensagemDeExcesso);
  }

  const preparados: PoAnexoPreparado[] = [];
  let somaReal = 0;
  for (const arquivo of arquivos) {
    const content = decodePoAttachment(arquivo.contentBase64);
    if (content.length === 0) {
      throw new HttpError(
        400,
        arquivo.principal ? 'Conteudo do PDF vazio.' : `O PDF "${arquivo.fileName}" está vazio.`,
      );
    }
    somaReal += content.length;
    preparados.push({ fileName: arquivo.fileName, content });
  }
  if (somaReal > PO_MAX_TOTAL_ATTACHMENT_BYTES) {
    throw new HttpError(400, mensagemDeExcesso);
  }
  return preparados;
}

export interface PurchaseOrderEmailInput {
  payload: QuotePurchaseOrderPayload;
  // `null` = PO DIRETA do Forecast (item de preco fechado, sem cotacao): nao marca `purchaseOrderSentAt` nem avanca decisao
  // por cotacao (quem registra e o chamador, `ForecastPurchaseOrderService`).
  quoteRequest: {
    id: number;
    requestCode: string;
    productName?: string | null;
    destinationPort?: string | null;
    items?: Array<{ destinationPort?: string | null }>;
  } | null;
  // Nome do produto no assunto padrao quando nao ha cotacao (`quoteRequest: null`).
  produtoSemCotacao?: string;
  // Proposta que recebe a PO (a do fornecedor, ou a de origem da alternativa via parceiro): delimita os itens do Forecast
  // que passam a 'po'. Opcional.
  quoteResponseId?: number | null;
  // Destinatario unico (To). `name` tambem alimenta "supplierContactName" do template.
  recipient: { name: string; email: string };
  // Lista final (contatos + COMEX), ja filtrada e sem o destinatario.
  cc: Array<{ email: string; name: string }>;
  user?: { id?: number; name?: string; email?: string } | null;
  // PO via parceiro: nomes citados no paragrafo condicional do template.
  extraVars?: { supplierName?: string; creditPartnerName?: string };
  // Parte especifica do `templateVars` do MailLog (o servico acrescenta forwarderInfo,
  // forwarderId, hasCustomMessage e hasSignatureImage).
  templateVars: Record<string, unknown>;
  related: { type: string; id: string };
  audit: { entityType: string; entityId: number; metadata?: Record<string, unknown> };
}

export interface PurchaseOrderEmailResult {
  status: 'sent' | 'queued';
  to: string;
  cc: string[];
}

// Destinatarios da PO: principal/preferido no To, demais contatos em Cc, Equipe COMEX
// (dispatchCc) em Cc. Comerciais saem ANTES de escolher o To.
export interface EmailRecipients {
  to: { id: number; name: string; email: string };
  contactCc: Array<{ id: number; name: string; email: string }>;
  comexCc: Array<{ email: string; name: string }>;
  cc: Array<{ email: string; name: string }>;
}

async function buildEmailRecipients(
  contacts: Array<{ id: number; name: string; email: string }>,
  preferredContactId: number | null,
): Promise<EmailRecipients | null> {
  const blocked = await loadComercialEmails();
  const resolved = resolveContactRecipients(contacts, {
    preferredContactId,
    blockedEmails: blocked,
  });
  if (!resolved) return null;

  const profile = await CompanyProfileService.get();
  const comexRaw = readDispatchCc(profile)
    .filter((email) => !blocked.has((email ?? '').trim().toLowerCase()))
    .map((email) => ({ email, name: '' }));

  const cc = mergeCc(resolved.to.email, resolved.contactCc, comexRaw);
  const contactEmails = new Set(resolved.contactCc.map((c) => c.email.toLowerCase()));
  const comexCc = cc.filter((item) => !contactEmails.has(item.email));
  return { to: resolved.to, contactCc: resolved.contactCc, comexCc, cc };
}

export async function loadSupplierEmailRecipients(
  supplierId: number,
): Promise<EmailRecipients | null> {
  // SupplierContact nao tem deletedAt; o status do Supplier nao e filtrado (PO/Responder
  // nunca filtraram).
  const contacts = await prisma.supplierContact.findMany({
    where: { supplierId },
    orderBy: [{ isPrimary: 'desc' }, { id: 'asc' }],
    select: { id: true, name: true, email: true },
  });
  return buildEmailRecipients(contacts, null);
}

export async function loadCreditPartnerEmailRecipients(input: {
  creditPartnerId: number;
  preferredContactId?: number | null;
}): Promise<EmailRecipients | null> {
  // CreditPartnerContact nao tem deletedAt.
  const contacts = await prisma.creditPartnerContact.findMany({
    where: { creditPartnerId: input.creditPartnerId },
    orderBy: [{ isPrimary: 'desc' }, { id: 'asc' }],
    select: { id: true, name: true, email: true },
  });
  return buildEmailRecipients(contacts, input.preferredContactId ?? null);
}

export async function sendPurchaseOrderEmail(
  input: PurchaseOrderEmailInput,
): Promise<PurchaseOrderEmailResult> {
  const { payload, quoteRequest, recipient, cc: companyCc, user } = input;

  const anexosPdf = prepararAnexosDaPo(payload);
  // So nome e tamanho decodificado vao ao MailLog e ao audit; nunca o conteudo.
  const listaDeAnexos = anexosPdf.map((anexo) => ({
    fileName: anexo.fileName,
    fileSize: anexo.content.length,
  }));

  // forwarderId e' so' rastreio (o texto do e-mail continua sendo forwarderInfo);
  // inativo e' aceito, excluido nao.
  const forwarderId = payload.forwarderId ?? null;
  if (forwarderId !== null) {
    const forwarder = await prisma.forwarder.findFirst({
      where: { id: forwarderId, deletedAt: null },
      select: { id: true },
    });
    if (!forwarder) {
      throw new HttpError(400, 'Forwarder nao encontrado.');
    }
  }

  // Codigo interno da cotacao nunca vai ao fornecedor/parceiro.
  const defaultSubject = `Purchase Order - ${quoteRequest?.productName?.trim() || input.produtoSemCotacao?.trim() || 'SQ Quimica'}`;
  const message = payload.message?.trim() ?? '';
  const destinationPort =
    quoteRequest?.destinationPort?.trim() ||
    quoteRequest?.items?.[0]?.destinationPort?.trim() ||
    'as agreed';

  const subjectOverride = payload.subject?.trim() || undefined;

  if (isEmailLogoPlaceholder()) {
    logger.warn(
      { templateKey: 'quote_po' },
      'Logo da SQ no e-mail da PO ainda e o PLACEHOLDER (src/mailer/assets/sqLogoPng.ts).',
    );
  }

  // Assinatura do proprio usuario logado (Minha conta). Nome e e-mail vem
  // de req.user; texto e imagem, da tabela UserEmailSignature.
  const signature = user?.id
    ? await prisma.userEmailSignature.findUnique({ where: { userId: user.id } })
    : null;
  const signatureImage =
    signature?.imageData && signature.imageMimeType
      ? { data: Buffer.from(signature.imageData), mimeType: signature.imageMimeType }
      : null;

  const rendered = await renderPoFromTemplate(
    {
      subject: subjectOverride || defaultSubject,
      supplierContactName: recipient.name,
      forwarderInfo: payload.forwarderInfo?.trim() ?? '',
      destinationPort,
      message,
      senderName: user?.name,
      senderEmail: user?.email,
      signatureText: signature?.text ?? null,
      signatureImageSrc: signatureImage ? `cid:${EMAIL_SIGNATURE_CID}` : undefined,
      signatureImageWidth: signature?.imageWidth ?? undefined,
      signatureImageHeight: signature?.imageHeight ?? undefined,
      companyLogoSrc: `cid:${EMAIL_LOGO_CID}`,
      companyLogoWidth: emailLogoDisplaySize().width,
      ...(input.extraVars?.creditPartnerName
        ? {
            supplierName: input.extraVars.supplierName,
            creditPartnerName: input.extraVars.creditPartnerName,
          }
        : {}),
    },
    undefined,
    subjectOverride,
  );

  const { html, text } = rendered;

  const attachments: MailAttachment[] = anexosPdf.map((anexo) => ({
    filename: anexo.fileName,
    content: anexo.content,
    contentType: 'application/pdf',
  }));
  // Cada imagem inline so' e' anexada se o HTML final a referenciar
  // (template customizado pode ter removido o placeholder).
  if (html.includes(`cid:${EMAIL_LOGO_CID}`)) {
    attachments.push(getEmailLogoAttachment());
  }
  if (signatureImage && html.includes(`cid:${EMAIL_SIGNATURE_CID}`)) {
    attachments.push({
      filename: signatureImage.mimeType === 'image/png' ? 'signature.png' : 'signature.jpg',
      content: signatureImage.data,
      contentType: signatureImage.mimeType,
      cid: EMAIL_SIGNATURE_CID,
    });
  }

  const sendResult = await sendAndLog({
    to: { email: recipient.email, name: recipient.name },
    cc: companyCc,
    subject: rendered.subject,
    html,
    text,
    templateId: 'quote-po',
    templateVars: {
      ...input.templateVars,
      forwarderInfo: payload.forwarderInfo ?? null,
      forwarderId,
      hasCustomMessage: Boolean(message),
      hasSignatureImage: Boolean(signatureImage),
      attachments: listaDeAnexos,
    },
    relatedEntityType: input.related.type,
    relatedEntityId: input.related.id,
    attachments,
  });

  await AuditLogService.log({
    entityType: input.audit.entityType,
    entityId: input.audit.entityId,
    action: 'purchase_order',
    performedById: user?.id ?? null,
    metadata: {
      to: recipient.email,
      cc: companyCc.map((c) => c.email),
      status: sendResult.status,
      subject: rendered.subject,
      fileName: payload.fileName,
      fileSize: anexosPdf[0].content.length,
      attachments: listaDeAnexos,
      attachmentCount: listaDeAnexos.length,
      forwarderId,
      ...(input.audit.metadata ?? {}),
    },
  });

  if (sendResult.status === 'failed') {
    throw new HttpError(502, sendResult.error || 'Falha ao enviar a Ordem de Compra.');
  }

  // PO direta (sem cotacao): nada a marcar aqui; o chamador registra a PO e a decisao.
  if (quoteRequest) {
    await registrarPoDaCotacao(quoteRequest.id, input.quoteResponseId ?? null, user?.id ?? null);
  }

  return {
    status: sendResult.status,
    to: recipient.email,
    cc: companyCc.map((c) => c.email),
  };
}

// Depois que o e-mail da PO saiu: marca `purchaseOrderSentAt` da cotacao e leva a decisao do Forecast dos itens vinculados a
// 'po' (E4b, sem somar a Qtd. final). Nunca derruba o envio: cada passo captura o proprio erro. Devolve `true` so quando os
// dois passos deram certo (o envio conjunto do Forecast usa para avisar `pendente`). Usada pela PO da cotacao e pela PO conjunta.
export async function registrarPoDaCotacao(
  quoteRequestId: number,
  quoteResponseId: number | null,
  userId: number | null,
): Promise<boolean> {
  let ok = true;
  // E-mail ja saiu: falha ao marcar "PO enviada" na cotacao nao vira 5xx.
  try {
    await prisma.quoteRequest.update({
      where: { id: quoteRequestId },
      data: { purchaseOrderSentAt: new Date() },
    });
  } catch (error) {
    ok = false;
    logger.error(
      {
        quoteRequestId,
        reason: error instanceof Error ? error.message : String(error),
      },
      'Falha ao marcar PO enviada; e-mail ja enviado.',
    );
  }

  // E4b (relatorio de compras enxuto): leva a decisao do Forecast dos itens vinculados a 'po'. Nunca derruba o envio.
  try {
    await ForecastCotacaoVinculoService.registrarPoEnviada(quoteRequestId, userId, quoteResponseId);
  } catch (error) {
    ok = false;
    logger.error(
      {
        quoteRequestId,
        reason: error instanceof Error ? error.message : String(error),
      },
      'Falha ao registrar a PO enviada no Forecast; e-mail ja enviado.',
    );
  }
  return ok;
}
