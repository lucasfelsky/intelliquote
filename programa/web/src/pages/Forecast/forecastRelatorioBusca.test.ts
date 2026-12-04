import { describe, expect, it } from 'vitest';
import { casaBuscaRelatorio, PARAM_BUSCA_COMPRAS, textoSemResultadoBusca } from './forecastRelatorioBusca';

// Dados 100% sintéticos.
const acido = { item: 'ÁCIDO SINTÉTICO', codigos: ['C0001', 'C0002'] };
const produto = { item: 'PRODUTO 001', codigos: ['C0003'] };

describe('casaBuscaRelatorio', () => {
  it('ignora acento e caixa no nome', () => {
    expect(casaBuscaRelatorio(acido, 'acido')).toBe(true);
    expect(casaBuscaRelatorio(acido, 'ÁcIdO')).toBe(true);
    expect(casaBuscaRelatorio(acido, 'sintetico')).toBe(true);
  });

  it('casa por código, inclusive o segundo, e por trecho no meio', () => {
    expect(casaBuscaRelatorio(acido, 'c0002')).toBe(true);
    expect(casaBuscaRelatorio(acido, '0002')).toBe(true);
    expect(casaBuscaRelatorio(produto, 'c0002')).toBe(false);
  });

  it('termo vazio ou só com espaços casa tudo', () => {
    expect(casaBuscaRelatorio(produto, '')).toBe(true);
    expect(casaBuscaRelatorio(produto, '   ')).toBe(true);
  });

  it('termo fora do nome e dos códigos não casa', () => {
    expect(casaBuscaRelatorio(acido, 'zzz')).toBe(false);
  });

  it('a fonte não é critério', () => {
    const comFonte = { ...produto, fonte: 'FONTE XPTO' };
    expect(casaBuscaRelatorio(comFonte, 'xpto')).toBe(false);
  });

  it('o parâmetro da URL não colide com o do Painel', () => {
    expect(PARAM_BUSCA_COMPRAS).toBe('buscaCompras');
  });
});

describe('textoSemResultadoBusca', () => {
  it('sem outros filtros', () => {
    expect(textoSemResultadoBusca('zzz', false)).toBe('Nenhum item casa com a busca “zzz”.');
  });

  it('com outros filtros, e sem espaços nas pontas', () => {
    expect(textoSemResultadoBusca(' zzz ', true)).toBe('Nenhum item casa com a busca “zzz” com os filtros atuais.');
  });
});
