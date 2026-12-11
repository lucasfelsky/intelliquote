import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  didResponseTermsChange,
  type ResponseTerms,
} from '../src/services/ComparisonCandidateService';

const base: ResponseTerms = {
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
};

const itemA = { quoteRequestItemId: 11, unitPrice: 10, quantity: 10, isUnavailable: false };
const itemB = { quoteRequestItemId: 12, unitPrice: 20, quantity: 5, isUnavailable: false };

describe('didResponseTermsChange', () => {
  it('representacoes diferentes do mesmo valor nao contam como mudanca', () => {
    const before: ResponseTerms = {
      ...base,
      offeredPrice: '100.00',
      exchangeRate: new Prisma.Decimal('5.000000'),
      freightCost: new Prisma.Decimal('10.00'),
      importDuty: '12.0000',
      currency: 'usd',
      paymentTermsDays: '30',
    };
    expect(didResponseTermsChange(before, base)).toBe(false);
  });

  it('null/undefined em campos numericos equivalem a zero', () => {
    expect(
      didResponseTermsChange({ ...base, otherFees: null }, { ...base, otherFees: 0 }),
    ).toBe(false);
  });

  it.each<[string, Partial<ResponseTerms>]>([
    ['offeredPrice', { offeredPrice: 100.01 }],
    ['currency', { currency: 'EUR' }],
    ['exchangeRate', { exchangeRate: 5.000001 }],
    ['freightCost', { freightCost: 10.01 }],
    ['insuranceCost', { insuranceCost: 3 }],
    ['otherFees', { otherFees: 0 }],
    ['importDuty', { importDuty: 12.0001 }],
    ['ipi', { ipi: 6 }],
    ['pis', { pis: 1.66 }],
    ['cofins', { cofins: 7.61 }],
    ['offeredIncoterm', { offeredIncoterm: 'CIF' }],
    ['paymentTermsDays', { paymentTermsDays: 45 }],
  ])('%s alterado isoladamente conta como mudanca', (_campo, override) => {
    expect(didResponseTermsChange(base, { ...base, ...override })).toBe(true);
  });

  it('campos fora da assinatura (notes, leadTimeDays, originPort) nao influenciam', () => {
    const before = { ...base, notes: 'a', leadTimeDays: 10, originPort: 'Santos' } as ResponseTerms;
    const after = { ...base, notes: 'b', leadTimeDays: 99, originPort: 'Shanghai' } as ResponseTerms;
    expect(didResponseTermsChange(before, after)).toBe(false);
  });

  it('after.items indefinido ignora os itens', () => {
    expect(didResponseTermsChange({ ...base, items: [itemA] }, { ...base })).toBe(false);
  });

  it('mesmos itens (ordem e representacao diferentes) nao contam', () => {
    const before = { ...base, items: [itemA, { ...itemB, unitPrice: '20.00' }] };
    const after = { ...base, items: [itemB, itemA] };
    expect(didResponseTermsChange(before, after)).toBe(false);
  });

  it('unitPrice ou quantity de item alterado conta como mudanca', () => {
    expect(
      didResponseTermsChange({ ...base, items: [itemA] }, { ...base, items: [{ ...itemA, unitPrice: 11 }] }),
    ).toBe(true);
    expect(
      didResponseTermsChange({ ...base, items: [itemA] }, { ...base, items: [{ ...itemA, quantity: 11 }] }),
    ).toBe(true);
  });

  it('item que passa a indisponivel conta como mudanca', () => {
    expect(
      didResponseTermsChange({ ...base, items: [itemA] }, { ...base, items: [{ ...itemA, isUnavailable: true }] }),
    ).toBe(true);
  });

  it('item a mais ou a menos conta como mudanca', () => {
    expect(
      didResponseTermsChange({ ...base, items: [itemA] }, { ...base, items: [itemA, itemB] }),
    ).toBe(true);
    expect(
      didResponseTermsChange({ ...base, items: [itemA, itemB] }, { ...base, items: [itemA] }),
    ).toBe(true);
    expect(didResponseTermsChange({ ...base, items: [itemA] }, { ...base, items: [] })).toBe(true);
  });

  it('itens indisponiveis nos dois lados ignoram preco/quantidade zerados', () => {
    const un = { quoteRequestItemId: 12, unitPrice: 0, quantity: 0, isUnavailable: true };
    expect(
      didResponseTermsChange({ ...base, items: [itemA, un] }, { ...base, items: [itemA, { ...un, unitPrice: '0.00' }] }),
    ).toBe(false);
  });
});
