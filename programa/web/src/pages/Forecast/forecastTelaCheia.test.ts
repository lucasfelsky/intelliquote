import { describe, expect, it } from 'vitest';
import type { ForecastMonths } from '@/services/forecast';
import { colunasDoPainel } from './forecastPainel';
import {
  aplicarLarguras,
  colunasCompactas,
  colunasDaTelaCheia,
  escalaDaGrade,
  larguraItemCompacta,
  larguraMinimaDaGrade,
  mostraEscala,
  numeroDoResumo,
  proximaSelecao,
  resumoDaLinha,
  rotulosCompactos,
  rotulosDoResumo,
  selecaoValida,
  textoDaEscala,
  textoDoAnuncio,
  tituloPorMes,
} from './forecastTelaCheia';

// Dados 100% sinteticos. Rotulos reais do app: so o numero do mes ('MM'; o atual com ' (ATUAL)').
const MONTHS: ForecastMonths = {
  consumo: ['06', '07', '08', '09', '10', '11', '12 (ATUAL)'],
  chegada: ['12', '01', '02', '03', '04'],
  programacao: ['12', '01', '02', '03'],
};
const BASE = '2026-12-16';

function compactas(opcoes: { ocultas?: boolean; largo?: boolean } = {}) {
  return colunasCompactas(colunasDoPainel(MONTHS, { ocultas: opcoes.ocultas ?? false }), BASE, { largo: opcoes.largo ?? false });
}

describe('colunasCompactas', () => {
  it('larguras exatas da grade compacta, por id', () => {
    const largura = Object.fromEntries(compactas({ ocultas: true }).map((c) => [c.id, c.largura]));
    expect(largura).toEqual({
      cod: 120,
      h0: 46,
      h1: 46,
      h2: 46,
      h3: 46,
      h4: 46,
      O: 46,
      P: 52,
      Q: 50,
      R: 50,
      T: 54,
      U: 52,
      V: 46,
      W: 46,
      X: 46,
      Y: 46,
      Z: 46,
      AA: 48,
      AC: 46,
      AD: 46,
      AE: 46,
      AF: 46,
      AN: 60,
      analiseForecast: 104,
      AP: 52,
      precoFixo: 56,
      fonte: 84,
      obs: 120,
    });
  });

  it('obs vira a coluna flexivel; fonte ganha 116 px em tela larga', () => {
    const normal = compactas();
    expect(normal.find((c) => c.id === 'obs')).toMatchObject({ largura: 120, larguraFlexivel: true });
    expect(normal.filter((c) => c.larguraFlexivel).map((c) => c.id)).toEqual(['obs']);
    expect(normal.find((c) => c.id === 'fonte')?.largura).toBe(84);
    expect(compactas({ largo: true }).find((c) => c.id === 'fonte')?.largura).toBe(116);
  });

  it('devolve copias e preserva celula, rotuloExtra e classe; id desconhecido mantem a largura', () => {
    const celula = () => 'x';
    const classe = () => 'c';
    const extra = 'i';
    const original = [
      { id: 'analiseForecast', grupo: 'comp', rotulo: 'ANÁLISE FORECAST', largura: 156, texto: () => '', celula, classe, rotuloExtra: extra },
      { id: 'desconhecida', grupo: 'comp', rotulo: 'X', largura: 77, texto: () => '' },
    ] as const;
    const saida = colunasCompactas([...original], BASE, { largo: false });
    expect(saida[0]).not.toBe(original[0]);
    expect(saida[0]?.celula).toBe(celula);
    expect(saida[0]?.classe).toBe(classe);
    expect(saida[0]?.rotuloExtra).toBe(extra);
    expect(saida[0]?.largura).toBe(104);
    expect(saida[1]?.largura).toBe(77);
    expect(original[0].largura).toBe(156);
  });
});

describe('rotulosCompactos', () => {
  it('meses derivados da data base (curto mmm/aa, longo mmm/aaaa)', () => {
    expect(rotulosCompactos('h0', '06', BASE)).toEqual({ curto: 'jun/26', longo: 'jun/2026' });
    expect(rotulosCompactos('h3', '09', BASE)).toEqual({ curto: 'set/26', longo: 'set/2026' });
    expect(rotulosCompactos('O', '11', BASE)).toEqual({ curto: 'nov/26', longo: 'nov/2026' });
    expect(rotulosCompactos('P', '12 (ATUAL)', BASE)).toEqual({ curto: 'dez/26', longo: 'dez/2026 (atual)' });
    expect(rotulosCompactos('V', '12', BASE)).toEqual({ curto: 'dez/26', longo: 'dez/2026' });
    expect(rotulosCompactos('Z', '04', BASE)).toEqual({ curto: 'abr/27', longo: 'abr/2027' });
    expect(rotulosCompactos('AC', '12', BASE)).toEqual({ curto: 'dez/26', longo: 'dez/2026' });
    expect(rotulosCompactos('AF', '03', BASE)).toEqual({ curto: 'mar/27', longo: 'mar/2027' });
  });

  it('rotulos curtos fixos e demais colunas sem mudanca', () => {
    expect(rotulosCompactos('T', 'SEGURANÇA', BASE)).toEqual({ curto: 'SEGUR.', longo: 'SEGURANÇA' });
    expect(rotulosCompactos('analiseForecast', 'ANÁLISE FORECAST', BASE)).toEqual({ curto: 'ANÁLISE', longo: 'ANÁLISE FORECAST' });
    expect(rotulosCompactos('precoFixo', 'PREÇO FIXO', BASE)).toEqual({ curto: 'P. FIXO', longo: 'PREÇO FIXO' });
    expect(rotulosCompactos('Q', 'MED.', BASE)).toEqual({ curto: 'MED.', longo: 'MED.' });
    expect(rotulosCompactos('obs', 'OBS.', BASE)).toEqual({ curto: 'OBS.', longo: 'OBS.' });
  });

  it('data base invalida: o rotulo original, sem " (ATUAL)"', () => {
    expect(rotulosCompactos('P', '12 (ATUAL)', 'lixo')).toEqual({ curto: '12', longo: '12' });
    expect(rotulosCompactos('O', '11', '')).toEqual({ curto: '11', longo: '11' });
  });

  it('virada de ano pelo texto da data (janeiro)', () => {
    expect(rotulosCompactos('h4', '11', '2027-01-05')).toEqual({ curto: 'nov/26', longo: 'nov/2026' });
    expect(rotulosCompactos('Z', '05', '2026-12-31').curto).toBe('abr/27');
  });
});

describe('larguraMinimaDaGrade', () => {
  it('colunas padrao (sem ocultas, sem S): 1520; 1636 em tela larga', () => {
    expect(larguraMinimaDaGrade(compactas(), { largo: false })).toBe(1520);
    expect(larguraMinimaDaGrade(compactas({ largo: true }), { largo: true })).toBe(1636);
    expect(larguraItemCompacta(false)).toBe(156);
    expect(larguraItemCompacta(true)).toBe(240);
  });

  it('com ocultas: 1520 + 120 + 3 x 46', () => {
    expect(larguraMinimaDaGrade(compactas({ ocultas: true }), { largo: false })).toBe(1778);
  });
});

describe('larguraMinimaDaGrade com Nº medido', () => {
  it('larguraN substitui os 30 px do Nº: 36 = valor anterior + 6', () => {
    const colunas = compactas();
    const base = larguraMinimaDaGrade(colunas, { largo: false });
    expect(larguraMinimaDaGrade(colunas, { largo: false, larguraN: 36 })).toBe(base + 6);
    expect(larguraMinimaDaGrade(colunas, { largo: false, larguraN: 30 })).toBe(base);
  });
});

describe('colunasDaTelaCheia', () => {
  it('tira FONTE, PREÇO FIXO e o 5º mês de chegada (Z); mantém V..Y e o resto', () => {
    const ids = colunasDaTelaCheia(compactas()).map((c) => c.id);
    expect(ids).not.toContain('fonte');
    expect(ids).not.toContain('precoFixo');
    expect(ids).not.toContain('Z');
    expect(ids).toEqual(expect.arrayContaining(['V', 'W', 'X', 'Y', 'AC', 'AF', 'AN', 'analiseForecast', 'AP', 'obs']));
    expect(ids).toHaveLength(compactas().length - 3);
  });

  it('a tela normal (colunasDoPainel) segue com Z, fonte e precoFixo', () => {
    const ids = colunasDoPainel(MONTHS, { ocultas: false }).map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(['Z', 'fonte', 'precoFixo']));
  });

  it('largura mínima da tela cheia sem as 3 colunas: 1520 - 46 - 56 - 84', () => {
    expect(larguraMinimaDaGrade(colunasDaTelaCheia(compactas()), { largo: false })).toBe(1520 - 46 - 56 - 84);
  });
});

describe('aplicarLarguras', () => {
  it('troca só a largura dos ids presentes e nunca abaixo da atual; sem medida devolve cópia', () => {
    const colunas = compactas();
    const saida = aplicarLarguras(colunas, { V: 70, W: 40, inexistente: 99 });
    expect(saida.find((c) => c.id === 'V')?.largura).toBe(70);
    expect(saida.find((c) => c.id === 'W')?.largura).toBe(46);
    expect(saida.find((c) => c.id === 'X')?.largura).toBe(46);
    expect(saida).toHaveLength(colunas.length);
    expect(colunas.find((c) => c.id === 'V')?.largura).toBe(46);
    const sem = aplicarLarguras(colunas, null);
    expect(sem).toEqual(colunas);
    expect(sem).not.toBe(colunas);
  });
});

describe('escala', () => {
  it('escalaDaGrade: 1 quando cabe ou sem medida; proporcao quando nao cabe', () => {
    expect(escalaDaGrade(1520, 1520)).toBe(1);
    expect(escalaDaGrade(1520, 2000)).toBe(1);
    expect(escalaDaGrade(1520, 0)).toBe(1);
    expect(escalaDaGrade(1520, 1216)).toBe(0.8);
    expect(escalaDaGrade(1520, 380)).toBe(0.25);
  });

  it('textoDaEscala e mostraEscala', () => {
    expect(textoDaEscala(0.8)).toBe('Escala 80%');
    expect(textoDaEscala(1)).toBe('Escala 100%');
    expect(mostraEscala(0.996)).toBe(false);
    expect(mostraEscala(0.99)).toBe(true);
    expect(mostraEscala(1)).toBe(false);
  });
});


describe('resumo da linha selecionada (barrinha de somas)', () => {
  // Fixture 100% sintetica.
  const sintetica = { U: 1000, chegadas: [100, 0, 200, 300, 999], programacoes: [10, 20, 0, 5] };

  it('resumoDaLinha: estoque, chegadas (V..Y, 4 meses), estoque + chegadas e programacoes (AC..AF)', () => {
    const r = resumoDaLinha(sintetica);
    expect(r.estoque).toBe(1000);
    expect(r.chegadasPorMes).toEqual([100, 0, 200, 300]);
    expect(r.chegadas).toBe(600);
    expect(r.estoqueMaisChegadas).toBe(1600);
    expect(r.programacoesPorMes).toEqual([10, 20, 0, 5]);
    expect(r.programacoes).toBe(35);
    expect(numeroDoResumo(r.estoqueMaisChegadas)).toBe('1.600');
    expect(numeroDoResumo(r.programacoes)).toBe('35');
  });

  it('resumoDaLinha: arrays curtos, NaN e posicoes alem das 4 e 4 primeiras', () => {
    const curta = resumoDaLinha({ U: 10, chegadas: [1, 2], programacoes: [] });
    expect(curta.chegadasPorMes).toEqual([1, 2, 0, 0]);
    expect(curta.chegadas).toBe(3);
    expect(curta.programacoesPorMes).toEqual([0, 0, 0, 0]);
    expect(curta.programacoes).toBe(0);
    const ruim = resumoDaLinha({ U: Number.NaN, chegadas: [Number.NaN, 5, Infinity, 1, 1], programacoes: [Number.NaN, 2, 2, 2] });
    expect(ruim.estoque).toBe(0);
    expect(ruim.chegadas).toBe(6);
    expect(ruim.programacoes).toBe(6);
    const longa = resumoDaLinha({ U: 0, chegadas: [1, 1, 1, 1, 1, 99, 99], programacoes: [1, 1, 1, 1, 99] });
    expect(longa.chegadas).toBe(4);
    expect(longa.programacoes).toBe(4);
  });

  it('numeroDoResumo: pt-BR sem casas, 0 vira "0", negativo arredonda', () => {
    expect(numeroDoResumo(0)).toBe('0');
    expect(numeroDoResumo(-0.2)).toBe('0');
    expect(numeroDoResumo(1234567)).toBe('1.234.567');
    expect(numeroDoResumo(-1234.6)).toBe('-1.235');
    expect(numeroDoResumo(999.5)).toBe('1.000');
  });

  it('rotulosDoResumo: chegadas out/26..jan/27 e programacoes out/26..jan/27 para 2026-10-15; data invalida devolve a letra', () => {
    const r = rotulosDoResumo('2026-10-15');
    expect(r.chegadas).toEqual(['out/26', 'nov/26', 'dez/26', 'jan/27']);
    expect(r.programacoes).toEqual(['out/26', 'nov/26', 'dez/26', 'jan/27']);
    const invalida = rotulosDoResumo('nao-e-data');
    expect(invalida.chegadas).toEqual(['V', 'W', 'X', 'Y']);
    expect(invalida.programacoes).toEqual(['AC', 'AD', 'AE', 'AF']);
  });

  it('tituloPorMes: "mes: valor" separados por " · "', () => {
    const r = rotulosDoResumo('2026-10-15');
    expect(tituloPorMes([1600, 0, 5, 0], r.chegadas)).toBe('out/26: 1.600 · nov/26: 0 · dez/26: 5 · jan/27: 0');
    expect(tituloPorMes([35], ['ago/26'])).toBe('ago/26: 35');
  });

  it('selecaoValida: a atual se existe; senao a 1a; lista vazia = null', () => {
    const lista = [{ linha: 7 }, { linha: 9 }, { linha: 11 }];
    expect(selecaoValida(lista, 9)).toBe(9);
    expect(selecaoValida(lista, null)).toBe(7);
    expect(selecaoValida(lista, 99)).toBe(7);
    expect(selecaoValida([], 9)).toBeNull();
    expect(selecaoValida([], null)).toBeNull();
  });

  it('proximaSelecao: desce e sobe, limita nas pontas, atual fora da lista vai a 1a, lista vazia = null', () => {
    const lista = [{ linha: 7 }, { linha: 9 }, { linha: 11 }];
    expect(proximaSelecao(lista, 7, 1)).toBe(9);
    expect(proximaSelecao(lista, 9, 1)).toBe(11);
    expect(proximaSelecao(lista, 11, 1)).toBe(11);
    expect(proximaSelecao(lista, 11, -1)).toBe(9);
    expect(proximaSelecao(lista, 7, -1)).toBe(7);
    expect(proximaSelecao(lista, 99, 1)).toBe(7);
    expect(proximaSelecao(lista, null, -1)).toBe(7);
    expect(proximaSelecao([], 7, 1)).toBeNull();
  });

  it('textoDoAnuncio: usa o Nº da linha; sem Nº usa a posicao', () => {
    const r = resumoDaLinha(sintetica);
    expect(textoDoAnuncio({ n: 3, item: 'PRODUTO SINTETICO' }, 1, r)).toBe(
      'Linha 3 selecionada, PRODUTO SINTETICO: estoque + chegadas 1.600, programações 35',
    );
    expect(textoDoAnuncio({ n: null, item: 'PRODUTO SINTETICO' }, 4, r)).toBe(
      'Linha 4 selecionada, PRODUTO SINTETICO: estoque + chegadas 1.600, programações 35',
    );
    expect(textoDoAnuncio({ item: 'PRODUTO SINTETICO' }, 2, r)).toContain('Linha 2 selecionada');
  });
});
