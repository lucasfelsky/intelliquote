import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/prisma', () => ({
  prisma: {
    forwarder: { findFirst: vi.fn().mockResolvedValue(null) },
    userEmailSignature: { findUnique: vi.fn().mockResolvedValue(null) },
    quoteRequest: { update: vi.fn() },
  },
}));
vi.mock('../src/mailer/MailerService', () => ({ sendAndLog: vi.fn() }));
vi.mock('../src/services/AuditLogService', () => ({ AuditLogService: { log: vi.fn() } }));
vi.mock('../src/mailer/renderQuotePo', () => ({ renderPoFromTemplate: vi.fn() }));
vi.mock('../src/services/ForecastCotacaoVinculoService', () => ({
  ForecastCotacaoVinculoService: { registrarPoEnviada: vi.fn() },
}));

import {
  PO_MAX_ATTACHMENTS,
  PO_MAX_TOTAL_ATTACHMENT_BYTES,
  PO_SINGLE_FILE_TOO_LARGE_MESSAGE,
  PO_TOO_MANY_FILES_MESSAGE,
  PO_TOTAL_TOO_LARGE_MESSAGE,
} from '../src/constants/purchaseOrder';
import { EMAIL_LOGO_CID } from '../src/mailer/emailLogo';
import { sendAndLog } from '../src/mailer/MailerService';
import { renderPoFromTemplate } from '../src/mailer/renderQuotePo';
import { prisma } from '../src/lib/prisma';
import { AuditLogService } from '../src/services/AuditLogService';
import { ForecastCotacaoVinculoService } from '../src/services/ForecastCotacaoVinculoService';
import {
  prepararAnexosDaPo,
  registrarPoDaCotacao,
  sendPurchaseOrderEmail,
  type QuotePurchaseOrderPayload,
} from '../src/services/PurchaseOrderEmailService';
import { HttpError } from '../src/utils/http';

type Mock = ReturnType<typeof vi.fn>;
const sendMock = sendAndLog as unknown as Mock;
const renderMock = renderPoFromTemplate as unknown as Mock;
const auditMock = AuditLogService.log as unknown as Mock;

// PDF SINTETICO (repo publico): cabecalho + zeros.
function pdf(bytes: number): string {
  const buf = Buffer.alloc(bytes);
  buf.write('%PDF-1.4');
  return buf.toString('base64');
}

function arquivo(nome: string, bytes: number, over: Record<string, unknown> = {}) {
  return {
    fileName: nome,
    contentBase64: pdf(bytes),
    fileType: 'application/pdf' as const,
    fileSize: bytes,
    ...over,
  };
}

function payload(
  extras: ReturnType<typeof arquivo>[] | undefined,
  principalOver: Record<string, unknown> = {},
): QuotePurchaseOrderPayload {
  return {
    ...arquivo('po.pdf', 100),
    ...principalOver,
    ...(extras ? { extraAttachments: extras } : {}),
  } as QuotePurchaseOrderPayload;
}

function entrada(p: QuotePurchaseOrderPayload) {
  return {
    payload: p,
    quoteRequest: null,
    produtoSemCotacao: 'PRODUTO A',
    recipient: { name: 'Mei', email: 'mei@fornecedor.example' },
    cc: [],
    user: { id: 1, name: 'Comprador', email: 'comprador@sq.example' },
    templateVars: { origem: 'teste' },
    related: { type: 'quote_response', id: '1' },
    audit: { entityType: 'quote_response', entityId: 1 },
  };
}

const MB = 1024 * 1024;

beforeEach(() => {
  vi.clearAllMocks();
  renderMock.mockResolvedValue({
    subject: 'Purchase Order - PRODUTO A',
    html: `<p>Dear all</p><img src="cid:${EMAIL_LOGO_CID}">`,
    text: 'Dear all',
  });
  sendMock.mockResolvedValue({ status: 'sent', providerMessageId: 'msg-1' });
  auditMock.mockResolvedValue(undefined);
});

describe('sendPurchaseOrderEmail - anexos da PO', () => {
  it('so o principal: PDF + logo; audit e MailLog trazem a lista com 1 arquivo', async () => {
    await sendPurchaseOrderEmail(entrada(payload(undefined)));

    const call = sendMock.mock.calls[0][0];
    expect(call.attachments).toHaveLength(2);
    expect(call.attachments[0]).toMatchObject({ filename: 'po.pdf', contentType: 'application/pdf' });
    expect(call.attachments[1].cid).toBe(EMAIL_LOGO_CID);
    expect(call.templateVars.attachments).toEqual([{ fileName: 'po.pdf', fileSize: 100 }]);

    const meta = auditMock.mock.calls[0][0].metadata;
    expect(meta.fileName).toBe('po.pdf');
    expect(meta.fileSize).toBe(100);
    expect(meta.attachments).toEqual([{ fileName: 'po.pdf', fileSize: 100 }]);
    expect(meta.attachmentCount).toBe(1);
  });

  it('principal + 2 extras: 3 PDFs na ordem, todos application/pdf, antes do logo', async () => {
    await sendPurchaseOrderEmail(
      entrada(payload([arquivo('anexo-2.pdf', 200), arquivo('anexo-3.pdf', 300)])),
    );

    const call = sendMock.mock.calls[0][0];
    expect(call.attachments).toHaveLength(4);
    expect(call.attachments.slice(0, 3).map((a: { filename: string }) => a.filename)).toEqual([
      'po.pdf',
      'anexo-2.pdf',
      'anexo-3.pdf',
    ]);
    for (const a of call.attachments.slice(0, 3)) {
      expect(a.contentType).toBe('application/pdf');
      expect(Buffer.isBuffer(a.content)).toBe(true);
    }
    expect(call.attachments[3].cid).toBe(EMAIL_LOGO_CID);

    const meta = auditMock.mock.calls[0][0].metadata;
    expect(meta.fileName).toBe('po.pdf');
    expect(meta.attachmentCount).toBe(3);
    expect(meta.attachments).toEqual([
      { fileName: 'po.pdf', fileSize: 100 },
      { fileName: 'anexo-2.pdf', fileSize: 200 },
      { fileName: 'anexo-3.pdf', fileSize: 300 },
    ]);
    expect(call.templateVars.attachments).toEqual(meta.attachments);
  });

  it('soma declarada acima de 10 MB com 2 arquivos: 400 do total, sem enviar nem auditar', async () => {
    const p = payload([arquivo('anexo-2.pdf', 100, { fileSize: 6 * MB })], { fileSize: 5 * MB });
    await expect(sendPurchaseOrderEmail(entrada(p))).rejects.toMatchObject({
      status: 400,
      message: PO_TOTAL_TOO_LARGE_MESSAGE,
    });
    expect(sendMock).not.toHaveBeenCalled();
    expect(auditMock).not.toHaveBeenCalled();
  });

  it('soma decodificada acima de 10 MB com fileSize declarado pequeno: mesmo 400', async () => {
    const p = payload([arquivo('anexo-2.pdf', 6 * MB, { fileSize: 10 })], {
      contentBase64: pdf(5 * MB),
      fileSize: 10,
    });
    await expect(sendPurchaseOrderEmail(entrada(p))).rejects.toMatchObject({
      status: 400,
      message: PO_TOTAL_TOO_LARGE_MESSAGE,
    });
    expect(sendMock).not.toHaveBeenCalled();
    expect(auditMock).not.toHaveBeenCalled();
  });

  it('principal sozinho acima de 10 MB: mensagem antiga (declarado e decodificado)', async () => {
    await expect(
      sendPurchaseOrderEmail(entrada(payload(undefined, { fileSize: 11 * MB }))),
    ).rejects.toMatchObject({ status: 400, message: 'O PDF excede o limite de 10MB.' });
    expect(PO_SINGLE_FILE_TOO_LARGE_MESSAGE).toBe('O PDF excede o limite de 10MB.');

    await expect(
      sendPurchaseOrderEmail(entrada(payload(undefined, { contentBase64: pdf(11 * MB), fileSize: 10 }))),
    ).rejects.toMatchObject({ status: 400, message: 'O PDF excede o limite de 10MB.' });
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('extra vazio: 400 com o nome do arquivo', async () => {
    const p = payload([arquivo('x.pdf', 100, { contentBase64: 'data:application/pdf;base64,' })]);
    await expect(sendPurchaseOrderEmail(entrada(p))).rejects.toMatchObject({
      status: 400,
      message: 'O PDF "x.pdf" está vazio.',
    });
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('principal vazio mantem a mensagem antiga', async () => {
    const p = payload(undefined, { contentBase64: '' });
    await expect(sendPurchaseOrderEmail(entrada(p))).rejects.toMatchObject({
      status: 400,
      message: 'Conteudo do PDF vazio.',
    });
  });

  it('o conteudo base64 nunca vai ao audit nem ao templateVars do MailLog', async () => {
    const extras = [arquivo('anexo-2.pdf', 300), arquivo('anexo-3.pdf', 400)];
    const p = payload(extras);
    await sendPurchaseOrderEmail(entrada(p));

    const call = sendMock.mock.calls[0][0];
    const auditJson = JSON.stringify(auditMock.mock.calls[0][0].metadata);
    const varsJson = JSON.stringify(call.templateVars);
    for (const base64 of [p.contentBase64, ...extras.map((e) => e.contentBase64)]) {
      expect(auditJson).not.toContain(base64);
      expect(varsJson).not.toContain(base64);
    }
  });

  it('falha do envio (failed) ainda audita e vira 502', async () => {
    sendMock.mockResolvedValue({ status: 'failed', error: 'smtp fora' });
    await expect(sendPurchaseOrderEmail(entrada(payload([arquivo('anexo-2.pdf', 50)])))).rejects.toBeInstanceOf(
      HttpError,
    );
    expect(auditMock).toHaveBeenCalledTimes(1);
  });
});

describe('prepararAnexosDaPo', () => {
  it('6 arquivos: 400 de quantidade', () => {
    const extras = Array.from({ length: PO_MAX_ATTACHMENTS }, (_v, i) => arquivo(`anexo-${i + 2}.pdf`, 10));
    expect(() => prepararAnexosDaPo(payload(extras))).toThrowError(PO_TOO_MANY_FILES_MESSAGE);
  });

  it('5 arquivos somando exatamente 10 MB passam, principal primeiro', () => {
    const cada = PO_MAX_TOTAL_ATTACHMENT_BYTES / 5;
    const extras = Array.from({ length: 4 }, (_v, i) => arquivo(`anexo-${i + 2}.pdf`, cada));
    const preparados = prepararAnexosDaPo(payload(extras, { contentBase64: pdf(cada), fileSize: cada }));
    expect(preparados.map((a) => a.fileName)).toEqual([
      'po.pdf',
      'anexo-2.pdf',
      'anexo-3.pdf',
      'anexo-4.pdf',
      'anexo-5.pdf',
    ]);
    expect(preparados.reduce((acc, a) => acc + a.content.length, 0)).toBe(PO_MAX_TOTAL_ATTACHMENT_BYTES);
  });
});

// Trecho "marcar a cotacao + levar a decisao a 'po'" extraido de sendPurchaseOrderEmail; a PO conjunta do Forecast o reutiliza.
describe('registrarPoDaCotacao', () => {
  const updateMock = prisma.quoteRequest.update as unknown as Mock;
  const registrarMock = ForecastCotacaoVinculoService.registrarPoEnviada as unknown as Mock;

  it('marca purchaseOrderSentAt e registra a PO no Forecast com a proposta e o usuario; devolve true', async () => {
    updateMock.mockResolvedValue({});
    registrarMock.mockResolvedValue({ atualizadas: 1 });
    await expect(registrarPoDaCotacao(50, 500, 9)).resolves.toBe(true);
    expect(updateMock).toHaveBeenCalledWith({ where: { id: 50 }, data: { purchaseOrderSentAt: expect.any(Date) } });
    expect(registrarMock).toHaveBeenCalledWith(50, 9, 500);
  });

  it('falha ao marcar a cotacao: nao lanca, ainda registra no Forecast e devolve false', async () => {
    updateMock.mockRejectedValue(new Error('banco fora'));
    registrarMock.mockResolvedValue({ atualizadas: 0 });
    await expect(registrarPoDaCotacao(50, null, null)).resolves.toBe(false);
    expect(registrarMock).toHaveBeenCalledWith(50, null, null);
  });

  it('falha ao registrar no Forecast: nao lanca e devolve false', async () => {
    updateMock.mockResolvedValue({});
    registrarMock.mockRejectedValue(new Error('banco fora'));
    await expect(registrarPoDaCotacao(50, 500, 9)).resolves.toBe(false);
  });
});
