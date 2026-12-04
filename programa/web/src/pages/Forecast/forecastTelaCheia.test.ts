import { describe, expect, it } from 'vitest';
import type { ForecastMonths } from '@/services/forecast';
import { colunasDoPainel } from './forecastPainel';
import {
  colunasCompactas,
  escalaDaGrade,
  larguraItemCompacta,
  larguraMinimaDaGrade,
  mostraEscala,
  rotulosCompactos,
  textoDaEscala,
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
