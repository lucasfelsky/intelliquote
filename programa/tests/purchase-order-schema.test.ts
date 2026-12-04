import { describe, expect, it } from 'vitest';
import {
  PO_FILE_NAME_MAX_LENGTH,
  PO_INVALID_FILE_NAME_MESSAGE,
  PO_TOO_MANY_FILES_MESSAGE,
} from '../src/constants/purchaseOrder';
import { quotePurchaseOrderSchema } from '../src/validators/domain';
import { forecastPoPrecoFechadoSchema } from '../src/validators/forecast';

// Dados SINTETICOS (repo publico).
const PDF_BASE64 = Buffer.from('%PDF-1.4 sintetico').toString('base64');

const principal = {
  fileName: 'po.pdf',
  contentBase64: PDF_BASE64,
  fileType: 'application/pdf',
  fileSize: 18,
};

function extra(n: number, over: Record<string, unknown> = {}) {
  return {
    fileName: `anexo-${n}.pdf`,
    contentBase64: PDF_BASE64,
    fileType: 'application/pdf',
    fileSize: 18,
    ...over,
  };
}

describe('quotePurchaseOrderSchema - extraAttachments', () => {
  it('corpo antigo, sem extraAttachments, continua aceito identico', () => {
    const parsed = quotePurchaseOrderSchema.safeParse(principal);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual(principal);
      expect(parsed.data).not.toHaveProperty('extraAttachments');
    }
  });

  it('extraAttachments vazio e aceito', () => {
    expect(quotePurchaseOrderSchema.safeParse({ ...principal, extraAttachments: [] }).success).toBe(true);
  });

  it('4 extras passam', () => {
    const parsed = quotePurchaseOrderSchema.safeParse({
      ...principal,
      extraAttachments: [extra(2), extra(3), extra(4), extra(5)],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.extraAttachments).toHaveLength(4);
  });

  it('5 extras (6 PDFs no total) recusa com a mensagem de quantidade', () => {
    const parsed = quotePurchaseOrderSchema.safeParse({
      ...principal,
      extraAttachments: [extra(2), extra(3), extra(4), extra(5), extra(6)],
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.map((i) => i.message)).toContain(PO_TOO_MANY_FILES_MESSAGE);
    }
  });

  it('extra que nao e PDF recusa', () => {
    const parsed = quotePurchaseOrderSchema.safeParse({
      ...principal,
      extraAttachments: [extra(2, { fileType: 'image/png' })],
    });
    expect(parsed.success).toBe(false);
  });

  it.each([
    ['nome vazio', ''],
    ['nome com barra', 'a/b.pdf'],
    ['nome com barra invertida', 'a\\b.pdf'],
    ['nome com caractere de controle', 'a\u0000b.pdf'],
    ['nome com mais de 255 caracteres', `${'a'.repeat(PO_FILE_NAME_MAX_LENGTH)}.pdf`],
  ])('extra com %s recusa', (_nome, fileName) => {
    const parsed = quotePurchaseOrderSchema.safeParse({
      ...principal,
      extraAttachments: [extra(2, { fileName })],
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success && fileName !== '') {
      expect(parsed.error.issues.map((i) => i.message)).toContain(PO_INVALID_FILE_NAME_MESSAGE);
    }
  });

  it('extra com contentBase64 vazio recusa', () => {
    const parsed = quotePurchaseOrderSchema.safeParse({
      ...principal,
      extraAttachments: [extra(2, { contentBase64: '' })],
    });
    expect(parsed.success).toBe(false);
  });
});

describe('forecastPoPrecoFechadoSchema - herda extraAttachments do schema compartilhado', () => {
  const corpoForecast = {
    ...principal,
    productId: 42,
    quantidadeKg: 25000,
    chaveEnvio: 'k-0123456789abcdef',
  };

  it('aceita extraAttachments', () => {
    const parsed = forecastPoPrecoFechadoSchema.safeParse({
      ...corpoForecast,
      extraAttachments: [extra(2), extra(3)],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.extraAttachments).toHaveLength(2);
  });

  it('continua recusando chave desconhecida (strict)', () => {
    expect(forecastPoPrecoFechadoSchema.safeParse({ ...corpoForecast, preco: 1.5 }).success).toBe(false);
    expect(
      forecastPoPrecoFechadoSchema.safeParse({ ...corpoForecast, extraAttachment: [extra(2)] }).success,
    ).toBe(false);
  });
});
