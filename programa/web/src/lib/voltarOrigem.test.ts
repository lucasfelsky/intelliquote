import { describe, expect, it } from 'vitest';
import { destinoDeVolta, origemDe } from './voltarOrigem';

describe('destinoDeVolta', () => {
  it('aceita caminho interno com filtros', () => {
    expect(destinoDeVolta({ from: '/cotacoes?status=todas' })).toBe('/cotacoes?status=todas');
    expect(destinoDeVolta({ edit: true, from: '/forecast?visao=compras' })).toBe('/forecast?visao=compras');
  });

  it.each([
    ['//evil.example', '//evil.example'],
    ['https://evil.example', 'https://evil.example'],
    ['barra invertida', '/\\evil'],
    ['javascript:', 'javascript:x'],
    ['vazio', ''],
    ['login', '/login?x'],
    ['login puro', '/login'],
    ['caractere de controle', '/cotacoes\n?x=1'],
    ['longo demais', `/${'a'.repeat(2000)}`],
  ])('cai no fallback para from inválido (%s)', (_nome, from) => {
    expect(destinoDeVolta({ from })).toBe('/cotacoes');
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['número', 42],
    ['texto', '/cotacoes'],
    ['objeto sem from', {}],
    ['from numérico', { from: 3 }],
  ])('cai no fallback para state inválido (%s)', (_nome, state) => {
    expect(destinoDeVolta(state)).toBe('/cotacoes');
  });

  it('respeita fallback customizado', () => {
    expect(destinoDeVolta(undefined, '/home')).toBe('/home');
  });
});

describe('origemDe', () => {
  it('concatena pathname com search', () => {
    expect(origemDe({ pathname: '/cotacoes', search: '?status=todas&pagina=2' })).toEqual({
      from: '/cotacoes?status=todas&pagina=2',
    });
  });

  it('funciona sem search', () => {
    expect(origemDe({ pathname: '/forecast' })).toEqual({ from: '/forecast' });
  });
});
