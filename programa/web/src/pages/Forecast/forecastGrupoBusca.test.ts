import { describe, expect, it } from 'vitest';
import type { ForecastLinha } from '@/services/forecast';
import { casaBusca } from './forecastPainel';
import { casaBuscaOuGrupo, grupoDaBusca, MIN_CARACTERES_GRUPO, textoDaEtiqueta } from './forecastGrupoBusca';

// Dados 100% sinteticos.
function linha(item: string, grupo?: { id: number; nome: string } | null, extra: Partial<ForecastLinha> = {}): ForecastLinha {
  const base = {
    linha: 1,
    item,
    codigos: [`COD-${item.length}`],
    fonte: 'FONTE SINTETICA 1',
    ...(grupo === undefined ? {} : { grupo: grupo === null ? null : { ...grupo, principalProductId: null } }),
    ...extra,
  };
  return base as unknown as ForecastLinha;
}

const ALFA = { id: 1, nome: 'GRUPO SINTETICO ALFA' };
const BETA = { id: 2, nome: 'GRUPO SINTETICO BETA' };
const GAMA = { id: 3, nome: 'Ácido Sintético Gama' };

const LINHAS = [
  linha('ITEM A1', ALFA),
  linha('ITEM A2', ALFA),
  linha('ITEM B1', BETA),
  linha('ITEM G1', GAMA),
  linha('ITEM AVULSO'),
  linha('ITEM NULO', null),
  linha('GRUPO SINTETICO ALFA NO NOME DO ITEM'),
];

describe('grupoDaBusca', () => {
  it('termo que casa com um único grupo devolve o grupo', () => {
    expect(grupoDaBusca(LINHAS, 'alfa')).toEqual({ id: 1, nome: 'GRUPO SINTETICO ALFA' });
    expect(grupoDaBusca(LINHAS, 'beta')).toEqual({ id: 2, nome: 'GRUPO SINTETICO BETA' });
  });

  it('termo que casa com 2 grupos devolve nulo', () => {
    expect(grupoDaBusca(LINHAS, 'SINTETICO')).toBeNull();
  });

  it('nenhum grupo casa: nulo', () => {
    expect(grupoDaBusca(LINHAS, 'zeta')).toBeNull();
  });

  it('menos de 2 caracteres: nulo', () => {
    expect(MIN_CARACTERES_GRUPO).toBe(2);
    expect(grupoDaBusca(LINHAS, 'a')).toBeNull();
    expect(grupoDaBusca(LINHAS, ' a ')).toBeNull();
    expect(grupoDaBusca(LINHAS, '')).toBeNull();
  });

  it('ignora acento, caixa e espaços nas pontas', () => {
    expect(grupoDaBusca(LINHAS, 'acido sintetico')).toEqual({ id: 3, nome: 'Ácido Sintético Gama' });
    expect(grupoDaBusca(LINHAS, '  ÁCIDO sintético  ')).toEqual({ id: 3, nome: 'Ácido Sintético Gama' });
  });

  it('linhas sem grupo (campo ausente ou nulo) nunca viram grupo', () => {
    const semGrupo = [linha('ITEM X'), linha('ITEM Y', null)];
    expect(grupoDaBusca(semGrupo, 'item')).toBeNull();
    expect(grupoDaBusca([], 'alfa')).toBeNull();
  });

  it('o mesmo grupo.id em várias linhas conta como um grupo só', () => {
    expect(grupoDaBusca([linha('1', ALFA), linha('2', ALFA), linha('3', ALFA)], 'alfa')).toEqual({ id: 1, nome: ALFA.nome });
  });

  it('dois grupos distintos com o mesmo nome (ids diferentes) são ambíguos', () => {
    expect(grupoDaBusca([linha('1', { id: 7, nome: 'IGUAL' }), linha('2', { id: 8, nome: 'IGUAL' })], 'igual')).toBeNull();
  });
});

describe('casaBuscaOuGrupo', () => {
  it('com grupo ativo casa só os itens do grupo', () => {
    const grupo = { id: 1, nome: ALFA.nome };
    expect(casaBuscaOuGrupo(LINHAS[0]!, 'alfa', grupo)).toBe(true);
    expect(casaBuscaOuGrupo(LINHAS[1]!, 'alfa', grupo)).toBe(true);
    expect(casaBuscaOuGrupo(LINHAS[2]!, 'alfa', grupo)).toBe(false);
    expect(casaBuscaOuGrupo(LINHAS[4]!, 'alfa', grupo)).toBe(false);
  });

  it('item de fora do grupo cujo NOME contém o termo não casa quando o grupo está ativo', () => {
    const grupo = { id: 1, nome: ALFA.nome };
    const intruso = LINHAS[6]!;
    expect(casaBusca(intruso, 'alfa')).toBe(true);
    expect(casaBuscaOuGrupo(intruso, 'alfa', grupo)).toBe(false);
  });

  it('sem grupo é igual a casaBusca (inclui linhas sem o campo grupo)', () => {
    for (const l of LINHAS) {
      expect(casaBuscaOuGrupo(l, 'item', null)).toBe(casaBusca(l, 'item'));
      expect(casaBuscaOuGrupo(l, 'fonte sintetica', null)).toBe(casaBusca(l, 'fonte sintetica'));
    }
    expect(casaBuscaOuGrupo(LINHAS[5]!, 'zzz', null)).toBe(false);
  });
});

describe('textoDaEtiqueta', () => {
  it('singular e plural', () => {
    expect(textoDaEtiqueta('X', 1)).toBe('Grupo X · 1 item');
    expect(textoDaEtiqueta('X', 3)).toBe('Grupo X · 3 itens');
    expect(textoDaEtiqueta('X', 0)).toBe('Grupo X · 0 itens');
  });
});
