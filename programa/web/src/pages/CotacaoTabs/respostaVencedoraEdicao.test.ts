import { describe, expect, it } from 'vitest';
import type { QuoteResponse, QuoteResponseUpdatePayload } from '@/services/quoteResponses';
import {
  CONFIRMACAO_EDITAR_VENCEDORA,
  edicaoMudaCondicoes,
  FEEDBACK_VENCEDORA_DESMARCADA,
} from './respostaVencedoraEdicao';

function resposta(overrides: Partial<QuoteResponse> = {}): QuoteResponse {
  return {
    id: 55,
    quoteRequestId: 1,
    supplierId: 2,
    offeredPrice: 100,
    currency: 'USD',
    exchangeRate: 5,
    freightCost: 10,
    insuranceCost: 2,
    otherFees: 1,
    importDuty: 12,
    ipi: 5,
    pis: 1.65,
    cofins: 7.6,
    offeredIncoterm: 'FOB',
    paymentTermsDays: 30,
    leadTimeDays: 20,
    notes: null,
    isWinner: true,
    totalLandedCost: 0,
    submittedAt: '2026-01-01T00:00:00.000Z',
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    items: [],
    ...overrides,
  };
}

const item = (over: Record<string, unknown> = {}) => ({
  id: 1,
  quoteResponseId: 55,
  quoteRequestItemId: 11,
  unitPrice: 10,
  quantity: 10,
  totalPrice: 100,
  leadTimeDays: null,
  notes: null,
  isUnavailable: false,
  ...over,
});

const mesmoPayload: QuoteResponseUpdatePayload = {
  currency: 'usd',
  exchangeRate: 5,
  offeredIncoterm: 'FOB',
  paymentTermsDays: 30,
  leadTimeDays: 99,
  notes: 'qualquer',
  freightCost: 10,
  insuranceCost: 2,
  otherFees: 1,
  importDuty: 12,
  ipi: 5,
  pis: 1.65,
  cofins: 7.6,
};

describe('edicaoMudaCondicoes', () => {
  it('payload igual ao atual (moeda em minuscula, lead time/notas diferentes) nao muda', () => {
    expect(edicaoMudaCondicoes(resposta(), { ...mesmoPayload, offeredPrice: 100.0 })).toBe(false);
  });

  it('exchangeRate vazio (undefined) nao conta', () => {
    expect(edicaoMudaCondicoes(resposta(), { ...mesmoPayload, exchangeRate: undefined })).toBe(false);
  });

  it.each<[string, QuoteResponseUpdatePayload]>([
    ['currency', { currency: 'EUR' }],
    ['exchangeRate', { exchangeRate: 5.1 }],
    ['freightCost', { freightCost: 11 }],
    ['insuranceCost', { insuranceCost: 3 }],
    ['otherFees', { otherFees: 2 }],
    ['importDuty', { importDuty: 13 }],
    ['ipi', { ipi: 6 }],
    ['pis', { pis: 2 }],
    ['cofins', { cofins: 8 }],
    ['offeredIncoterm', { offeredIncoterm: 'CIF' }],
    ['paymentTermsDays', { paymentTermsDays: 45 }],
    ['offeredPrice (sem itens)', { offeredPrice: 101 }],
  ])('%s alterado conta como mudanca', (_campo, mudanca) => {
    expect(edicaoMudaCondicoes(resposta(), { ...mesmoPayload, ...mudanca })).toBe(true);
  });

  it('exchangeRate informado quando a resposta nao tinha cambio conta como mudanca', () => {
    expect(
      edicaoMudaCondicoes(resposta({ exchangeRate: null }), { ...mesmoPayload, exchangeRate: 5 }),
    ).toBe(true);
  });

  describe('com itens', () => {
    const comItens = () => resposta({ items: [item()] });

    it('mesmo preco unitario nao muda e offeredPrice e ignorado', () => {
      expect(
        edicaoMudaCondicoes(comItens(), {
          ...mesmoPayload,
          offeredPrice: 999,
          items: [{ quoteRequestItemId: 11, unitPrice: 10, quantity: 10 }],
        }),
      ).toBe(false);
    });

    it('unitPrice alterado conta como mudanca', () => {
      expect(
        edicaoMudaCondicoes(comItens(), {
          ...mesmoPayload,
          items: [{ quoteRequestItemId: 11, unitPrice: 10.5, quantity: 10 }],
        }),
      ).toBe(true);
    });

    it('item indisponivel no payload (era disponivel) conta como mudanca', () => {
      expect(
        edicaoMudaCondicoes(comItens(), {
          ...mesmoPayload,
          items: [{ quoteRequestItemId: 11, isUnavailable: true }],
        }),
      ).toBe(true);
    });

    it('item indisponivel nos dois lados nao conta', () => {
      expect(
        edicaoMudaCondicoes(resposta({ items: [item({ isUnavailable: true, unitPrice: 0, quantity: 0 })] }), {
          ...mesmoPayload,
          items: [{ quoteRequestItemId: 11, isUnavailable: true }],
        }),
      ).toBe(false);
    });

    it('item fora da resposta ou lista de tamanho diferente conta como mudanca', () => {
      expect(
        edicaoMudaCondicoes(comItens(), {
          ...mesmoPayload,
          items: [{ quoteRequestItemId: 99, unitPrice: 10, quantity: 10 }],
        }),
      ).toBe(true);
      expect(edicaoMudaCondicoes(comItens(), { ...mesmoPayload, items: [] })).toBe(true);
    });
  });
});

describe('textos da confirmacao', () => {
  it('usa os textos definidos no plano', () => {
    expect(CONFIRMACAO_EDITAR_VENCEDORA.title).toBe('Editar a proposta vencedora');
    expect(CONFIRMACAO_EDITAR_VENCEDORA.confirmText).toBe('Salvar mesmo assim');
    expect(CONFIRMACAO_EDITAR_VENCEDORA.cancelText).toBe('Voltar');
    expect(FEEDBACK_VENCEDORA_DESMARCADA).toContain('decida de novo na aba Comparação');
  });
});
