import { describe, expect, it } from 'vitest';
import {
  formatForwarderInfo,
  forwarderOptionLabel,
  forwarderOptionTitle,
  type Forwarder,
} from './forwarders';

function forwarder(overrides: Partial<Forwarder> = {}): Forwarder {
  return {
    id: 1,
    companyName: 'Global Cargo',
    address: null,
    website: null,
    internalReference: null,
    notes: null,
    isActive: true,
    isDefault: false,
    createdAt: '2026-10-08T12:00:00.000Z',
    updatedAt: '2026-10-08T12:00:00.000Z',
    contacts: [],
    ...overrides,
  };
}

describe('formatForwarderInfo', () => {
  it('so a empresa quando nao ha endereco nem contatos', () => {
    expect(formatForwarderInfo(forwarder())).toBe('Global Cargo');
  });

  it('empresa + endereco', () => {
    expect(formatForwarderInfo(forwarder({ address: 'Rua A, 10 - Santos/SP' }))).toBe(
      'Global Cargo\nRua A, 10 - Santos/SP',
    );
  });

  it('contato so com nome omite as partes vazias', () => {
    const text = formatForwarderInfo(
      forwarder({ contacts: [{ id: 1, name: 'Maria', email: null, phone: null }] }),
    );
    expect(text).toBe('Global Cargo\nMaria');
  });

  it('contato com nome, e-mail e telefone usa " · " e uma linha por contato', () => {
    const text = formatForwarderInfo(
      forwarder({
        address: 'Rua A',
        contacts: [
          { id: 1, name: 'Maria', email: 'maria@x.com', phone: '+55 11 9999' },
          { id: 2, name: 'Beto', email: 'beto@x.com', phone: null },
        ],
      }),
    );
    expect(text).toBe(
      'Global Cargo\nRua A\nMaria · maria@x.com · +55 11 9999\nBeto · beto@x.com',
    );
  });

  it('notes e website nao aparecem no texto', () => {
    const text = formatForwarderInfo(
      forwarder({ notes: 'Nota interna secreta', website: 'https://global.example.com' }),
    );
    expect(text).not.toContain('secreta');
    expect(text).not.toContain('global.example.com');
  });

  it('internalReference nao aparece no texto (vai no e-mail da PO)', () => {
    const text = formatForwarderInfo(
      forwarder({ address: 'Rua A', internalReference: 'REF-INTERNA-SENTINELA' }),
    );
    expect(text).not.toContain('REF-INTERNA-SENTINELA');
    expect(text).toBe('Global Cargo\nRua A');
  });
});

describe('forwarderOptionLabel / forwarderOptionTitle', () => {
  it('sem referência o rótulo fica como antes (nome; padrão com sufixo)', () => {
    expect(forwarderOptionLabel(forwarder())).toBe('Global Cargo');
    expect(forwarderOptionLabel(forwarder({ isDefault: true }))).toBe('Global Cargo (padrão)');
    expect(forwarderOptionTitle(forwarder())).toBeUndefined();
  });

  it('referência só com espaços equivale a sem referência', () => {
    expect(forwarderOptionLabel(forwarder({ internalReference: '  \n ' }))).toBe('Global Cargo');
  });

  it('referência curta vai ao final, depois de " — "', () => {
    const ref = 'Marítimo LCL';
    expect(forwarderOptionLabel(forwarder({ internalReference: ref }))).toBe('Global Cargo — Marítimo LCL');
    expect(forwarderOptionLabel(forwarder({ internalReference: ref, isDefault: true }))).toBe(
      'Global Cargo (padrão) — Marítimo LCL',
    );
    expect(forwarderOptionTitle(forwarder({ internalReference: ref }))).toBeUndefined();
  });

  it('quebra de linha na referência vira espaço', () => {
    expect(forwarderOptionLabel(forwarder({ internalReference: 'Aéreo\nurgente' }))).toBe(
      'Global Cargo — Aéreo urgente',
    );
  });

  it('referência longa é truncada em 60 caracteres com reticências e o title traz a completa', () => {
    const longa = 'x'.repeat(500);
    const label = forwarderOptionLabel(forwarder({ internalReference: longa }));
    const shown = label.slice('Global Cargo — '.length);
    expect(shown).toHaveLength(60);
    expect(shown.endsWith('…')).toBe(true);
    expect(forwarderOptionTitle(forwarder({ internalReference: longa }))).toBe(longa);
  });

  it('referência de exatamente 60 caracteres não é truncada', () => {
    const exata = 'y'.repeat(60);
    expect(forwarderOptionLabel(forwarder({ internalReference: exata }))).toBe(`Global Cargo — ${exata}`);
    expect(forwarderOptionTitle(forwarder({ internalReference: exata }))).toBeUndefined();
  });

  it('formatForwarderInfo dos mesmos objetos continua sem a referência', () => {
    const f = forwarder({ internalReference: 'REF-INTERNA-SENTINELA', isDefault: true });
    expect(forwarderOptionLabel(f)).toContain('REF-INTERNA-SENTINELA');
    expect(formatForwarderInfo(f)).toBe('Global Cargo');
  });
});
