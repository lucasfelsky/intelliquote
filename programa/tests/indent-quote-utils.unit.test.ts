import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  ACTIONS_BLOCKED_AFTER_ACCEPT,
  QUOTE_TRANSITIONS,
  allowedQuoteActions,
  computeQuoteTotal,
  computeRevisionDiff,
  effectiveQuantityKg,
  formatQuoteRef,
  isOpenQuote,
  parsePricePerKg,
  storedQuantityKg,
  type RevisionPreviousItem,
} from '../src/utils/indentQuote';

// Regras puras das cotacoes do IQ Indent (PR 3).

describe('formatQuoteRef', () => {
  it('R1 = numero da solicitacao; R2 e R3 ganham o prefixo', () => {
    expect(formatQuoteRef('270/26', 1)).toBe('270/26');
    expect(formatQuoteRef('270/26', 2)).toBe('R2 - 270/26');
    expect(formatQuoteRef('270/26', 3)).toBe('R3 - 270/26');
  });
});

describe('QUOTE_TRANSITIONS', () => {
  it('tabela completa da maquina de estados', () => {
    expect(QUOTE_TRANSITIONS).toEqual({
      'mark-sent': ['RASCUNHO'],
      items: ['RASCUNHO'],
      response: ['ENVIADA'],
      accept: ['RESPONDIDA'],
      refuse: ['RESPONDIDA'],
      revision: ['RESPONDIDA'],
      send: ['RASCUNHO'],
      resend: ['ENVIADA'],
    });
    expect(ACTIONS_BLOCKED_AFTER_ACCEPT).toEqual(['mark-sent', 'items', 'accept', 'revision', 'send', 'resend']);
  });

  it('isOpenQuote: so RASCUNHO e ENVIADA', () => {
    expect(['RASCUNHO', 'ENVIADA'].every(isOpenQuote)).toBe(true);
    expect(['RESPONDIDA', 'ACEITA', 'RECUSADA', 'REVISADA'].some(isOpenQuote)).toBe(false);
  });
});

describe('allowedQuoteActions', () => {
  it('por status, com escrita e sem aceite na solicitacao', () => {
    expect(allowedQuoteActions('RASCUNHO', true, 'COTACAO', false)).toEqual(['mark-sent', 'items', 'send']);
    expect(allowedQuoteActions('ENVIADA', true, 'COTACAO', false)).toEqual(['response']);
    expect(allowedQuoteActions('ENVIADA', true, 'COTACAO', false, true)).toEqual(['response', 'resend']);
    expect(allowedQuoteActions('RESPONDIDA', true, 'RESPONDIDA', false)).toEqual(['accept', 'refuse', 'revision']);
    expect(allowedQuoteActions('ACEITA', true, 'CONVERTIDA', true)).toEqual([]);
    expect(allowedQuoteActions('RECUSADA', true, 'COTACAO', false)).toEqual([]);
    expect(allowedQuoteActions('REVISADA', true, 'COTACAO', false)).toEqual([]);
  });

  it('viewer (sem escrita) e solicitacao PERDIDA: nenhuma acao', () => {
    expect(allowedQuoteActions('RESPONDIDA', false, 'COTACAO', false)).toEqual([]);
    expect(allowedQuoteActions('RESPONDIDA', true, 'PERDIDA', false)).toEqual([]);
    expect(allowedQuoteActions('RASCUNHO', true, 'PERDIDA', false)).toEqual([]);
    expect(allowedQuoteActions('ENVIADA', false, 'COTACAO', false, true)).toEqual([]);
    expect(allowedQuoteActions('ENVIADA', true, 'PERDIDA', false, true)).toEqual([]);
  });

  it('com ACEITA na solicitacao: RESPONDIDA so recusa, ENVIADA so registra a resposta, RASCUNHO nada', () => {
    expect(allowedQuoteActions('RESPONDIDA', true, 'CONVERTIDA', true)).toEqual(['refuse']);
    expect(allowedQuoteActions('ENVIADA', true, 'CONVERTIDA', true)).toEqual(['response']);
    expect(allowedQuoteActions('ENVIADA', true, 'CONVERTIDA', true, true)).toEqual(['response']);
    expect(allowedQuoteActions('RASCUNHO', true, 'CONVERTIDA', true)).toEqual([]);
    expect(allowedQuoteActions('ACEITA', true, 'CONVERTIDA', true)).toEqual([]);
  });
});

describe('computeQuoteTotal', () => {
  it('soma quantidade x CFR em Decimal (25000 kg x 0,795 = 19875.00)', () => {
    expect(computeQuoteTotal([{ quantityKg: '25000', cfrPricePerKg: '0.7950' }])).toBe('19875.00');
    expect(
      computeQuoteTotal([
        { quantityKg: new Prisma.Decimal('25000'), cfrPricePerKg: new Prisma.Decimal('0.795') },
        { quantityKg: 500.5, cfrPricePerKg: '1.1234' },
      ]),
    ).toBe('20437.26');
  });

  it('parcial: ignora item sem CFR; nenhum CFR = null', () => {
    expect(
      computeQuoteTotal([
        { quantityKg: '1000', cfrPricePerKg: '2.5' },
        { quantityKg: '300', cfrPricePerKg: null },
      ]),
    ).toBe('2500.00');
    expect(computeQuoteTotal([{ quantityKg: '1000', cfrPricePerKg: null }])).toBeNull();
    expect(computeQuoteTotal([])).toBeNull();
  });
});

describe('parsePricePerKg', () => {
  it('aceita ate 5 inteiros e 4 casas, maior que zero', () => {
    expect(parsePricePerKg('0.795')?.toFixed(4)).toBe('0.7950');
    expect(parsePricePerKg('0.7955')?.toFixed(4)).toBe('0.7955');
    expect(parsePricePerKg('99999.9999')?.toFixed(4)).toBe('99999.9999');
  });

  it('recusa 5 casas, zero, negativo, virgula, texto e acima de 99999', () => {
    for (const invalid of ['0.79555', '0', '0.0000', '-1', '0,795', 'abc', '', '100000', ' 1', 1, null, undefined]) {
      expect(parsePricePerKg(invalid), String(invalid)).toBeNull();
    }
  });
});

describe('effectiveQuantityKg', () => {
  it('sem quantidade na cotacao (null/undefined) usa a do item da solicitacao', () => {
    expect(effectiveQuantityKg({ quantityKg: null, requestItem: { quantityKg: '25000' } }).toFixed(3)).toBe('25000.000');
    expect(effectiveQuantityKg({ requestItem: { quantityKg: new Prisma.Decimal('1234.567') } }).toFixed(3)).toBe('1234.567');
  });

  it('com quantidade na cotacao usa ela, em Decimal exato (sem float)', () => {
    const value = effectiveQuantityKg({ quantityKg: new Prisma.Decimal('0.3'), requestItem: { quantityKg: '25000' } });

    expect(value).toBeInstanceOf(Prisma.Decimal);
    expect(value.toFixed(3)).toBe('0.300');
    expect(value.plus(new Prisma.Decimal('0.6')).toFixed(3)).toBe('0.900');
  });
});

describe('storedQuantityKg', () => {
  it('igual a da solicitacao grava null, inclusive 25000 x 25000.000', () => {
    expect(storedQuantityKg(25000, '25000.000')).toBeNull();
    expect(storedQuantityKg('25000.000', new Prisma.Decimal(25000))).toBeNull();
  });

  it('diferente grava o valor digitado como Decimal', () => {
    expect(storedQuantityKg(12.5, '25000')?.toFixed(3)).toBe('12.500');
    expect(storedQuantityKg(25000.001, '25000')?.toFixed(3)).toBe('25000.001');
  });
});

describe('computeRevisionDiff', () => {
  const D = (value: string | number) => new Prisma.Decimal(value);
  const before = (id: number, qty: string, extra: Partial<RevisionPreviousItem> = {}): RevisionPreviousItem => ({
    requestItemId: id,
    qty: D(qty),
    fob: D('1.5'),
    cfr: D('1.7'),
    packaging: '25 kg bag',
    name: `Item ${id}`,
    cas: null,
    ...extra,
  });

  it('classifica kept, changed, new e removed por requestItemId e quantidade efetiva', () => {
    const diff = computeRevisionDiff(
      [
        { requestItemId: 1, qty: D('100.000') },
        { requestItemId: 2, qty: D('50') },
        { requestItemId: 4, qty: D('10') },
      ],
      [before(1, '100'), before(2, '80'), before(3, '30', { name: 'Zinco', cas: '7440-66-6' })],
    );

    expect(diff.counts).toEqual({ kept: 1, changed: 1, new: 1, removed: 1 });
    expect(diff.byRequestItem.get(1)).toMatchObject({ change: 'kept' });
    expect(diff.byRequestItem.get(2)?.change).toBe('changed');
    expect(diff.byRequestItem.get(2)?.previousQty?.toFixed(3)).toBe('80.000');
    expect(diff.byRequestItem.get(2)?.previousFob?.toFixed(4)).toBe('1.5000');
    expect(diff.byRequestItem.get(4)).toEqual({ change: 'new', previousQty: null, previousFob: null, previousCfr: null });
    expect(diff.removed.map((item) => item.requestItemId)).toEqual([3]);
    expect(diff.removed[0]).toMatchObject({ name: 'Zinco', cas: '7440-66-6' });
  });

  it('preserva a ordem da revisao anterior nos removidos', () => {
    const diff = computeRevisionDiff([{ requestItemId: 9, qty: D(1) }], [before(7, '1'), before(5, '1'), before(6, '1')]);

    expect(diff.removed.map((item) => item.requestItemId)).toEqual([7, 5, 6]);
  });

  it('sem revisao anterior (null) nada e comparavel', () => {
    const diff = computeRevisionDiff([{ requestItemId: 1, qty: D(1) }], null);

    expect(diff.byRequestItem.size).toBe(0);
    expect(diff.removed).toEqual([]);
    expect(diff.counts).toEqual({ kept: 0, changed: 0, new: 0, removed: 0 });
  });
});
