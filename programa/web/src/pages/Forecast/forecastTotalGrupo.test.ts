import { describe, expect, it } from 'vitest';
import type { ForecastLinha, ForecastMonths } from '@/services/forecast';
import { colunasDoPainel, contabil, contabil1, d1 } from './forecastPainel';
import { colunasCompactas, colunasDaTelaCheia } from './forecastTelaCheia';
import { celulasDoTotal, limiteDoTotal, somaDaColuna, textoItensDoGrupo } from './forecastTotalGrupo';

// Dados 100% sinteticos.
const MONTHS: ForecastMonths = {
  consumo: ['06', '07', '08', '09', '10', '11', '12 (ATUAL)'],
  chegada: ['12', '01', '02', '03', '04'],
  programacao: ['12', '01', '02', '03'],
};

function linha(id: number, grupoId: number | null, campos: Record<string, unknown> = {}): ForecastLinha {
  return {
    linha: id,
    item: `ITEM ${id}`,
    codigos: [`C${id}`],
    fonte: 'FONTE SINTETICA',
    O: 0,
    P: 0,
    Q: 0,
    R: 0,
    T: 5,
    U: 0,
    AA: 3,
    AN: 0,
    AP: null,
    chegadas: [0, 0, 0, 0, 0],
    programacoes: [0, 0, 0, 0],
    historico: [0, 0, 0, 0, 0, 0, 0],
    grupo: grupoId === null ? null : { id: grupoId, nome: `G${grupoId}`, principalProductId: null },
    ...campos,
  } as unknown as ForecastLinha;
}

const LINHAS = [
  linha(1, 1, { O: 1000, P: 716, Q: 13000.04, R: 6666.7, U: 50, AN: 10.25, chegadas: [100, 200, 300, 400, 500], programacoes: [1, 2, 3, 4], historico: [1, 2, 3, 4, 5, 6, 7] }),
  linha(2, 1, { O: 0, P: 0, Q: 666.66, R: 0, U: 10, AN: -5.5, chegadas: [1, 0, 0, 0, 9], programacoes: [0, 0, 0, 6], historico: [10, 20, 30, 40, 50, 60, 70] }),
];

const idsDe = (colunas: ReadonlyArray<{ id: string }>) => colunas.map((c) => c.id);

describe('celulasDoTotal', () => {
  it('colunas padrão: só as aditivas têm texto; T/AA/analiseForecast/AP/precoFixo/fonte/obs ficam vazias', () => {
    const colunas = colunasDoPainel(MONTHS, { ocultas: false });
    const celulas = celulasDoTotal(colunas, LINHAS);
    const porId = Object.fromEntries(colunas.map((c, i) => [c.id, celulas[i]]));
    for (const id of ['T', 'AA', 'analiseForecast', 'AP', 'precoFixo', 'fonte', 'obs']) expect(porId[id]).toBe('');
    for (const id of ['h3', 'h4', 'O', 'P', 'Q', 'R', 'U', 'V', 'W', 'X', 'Y', 'Z', 'AC', 'AD', 'AE', 'AF', 'AN']) {
      expect(porId[id], id).not.toBe('');
    }
    expect(celulas).toHaveLength(colunas.length);
  });

  it('com ocultas: h0..h2 somam e a coluna EMB.1-7 (cod) fica vazia', () => {
    const colunas = colunasDoPainel(MONTHS, { ocultas: true });
    const celulas = celulasDoTotal(colunas, LINHAS);
    const porId = Object.fromEntries(colunas.map((c, i) => [c.id, celulas[i]]));
    expect(porId.cod).toBe('');
    expect(porId.h0).toBe('11');
    expect(porId.h1).toBe('22');
    expect(porId.h2).toBe('33');
  });

  it('tela cheia: só as 4 chegadas V..Y', () => {
    const colunas = colunasCompactas(colunasDaTelaCheia(colunasDoPainel(MONTHS, { ocultas: false })), '2026-12-16', { largo: false });
    const celulas = celulasDoTotal(colunas, LINHAS);
    const porId = Object.fromEntries(colunas.map((c, i) => [c.id, celulas[i]]));
    expect(idsDe(colunas)).not.toContain('Z');
    expect(porId.V).toBe('101');
    expect(porId.W).toBe('200');
    expect(porId.X).toBe('300');
    expect(porId.Y).toBe('400');
  });

  it('formatadores iguais aos das células: contabil, d1 (sem milhar) e contabil1', () => {
    const colunas = colunasDoPainel(MONTHS, { ocultas: false });
    const celulas = celulasDoTotal(colunas, LINHAS);
    const porId = Object.fromEntries(colunas.map((c, i) => [c.id, celulas[i]]));
    expect(porId.P).toBe(contabil(716));
    expect(porId.P).toBe('716');
    expect(porId.O).toBe('1.000');
    // total de media: 1 casa COM milhar; a celula individual segue em d1 (sem milhar)
    expect(porId.Q).toBe('13.666,7');
    expect(porId.R).toBe('6.666,7');
    expect(colunas.find((c) => c.id === 'Q')?.texto(LINHAS[0]!)).toBe(d1(13000.04));
    expect(colunas.find((c) => c.id === 'Q')?.texto(LINHAS[0]!)).toBe('13000,0');
    expect(porId.AN).toBe(contabil1(4.75));
    expect(porId.AN).toBe('4,8');
    expect(contabil(1716)).toBe('1.716');
  });

  it('soma zero vira "-" no contábil', () => {
    const colunas = colunasDoPainel(MONTHS, { ocultas: false });
    const celulas = celulasDoTotal(colunas, [linha(9, 1)]);
    const porId = Object.fromEntries(colunas.map((c, i) => [c.id, celulas[i]]));
    expect(porId.O).toBe('-');
    expect(porId.V).toBe('-');
    expect(porId.AN).toBe('-');
  });

  it('null, NaN e Infinity valem 0', () => {
    const colunas = colunasDoPainel(MONTHS, { ocultas: false });
    const sujas = [
      linha(1, 1, { O: Number.NaN, P: 10, AN: null, chegadas: [Number.POSITIVE_INFINITY, 5, 0, 0, 0] }),
      linha(2, 1, { O: null, P: Number.NEGATIVE_INFINITY, AN: 2, chegadas: [] }),
    ];
    const celulas = celulasDoTotal(colunas, sujas);
    const porId = Object.fromEntries(colunas.map((c, i) => [c.id, celulas[i]]));
    expect(porId.O).toBe('-');
    expect(porId.P).toBe('10');
    expect(porId.AN).toBe('2,0');
    expect(porId.V).toBe('-');
    expect(porId.W).toBe('5');
  });

  it('lista vazia: tudo zerado nas aditivas, vazio nas demais', () => {
    const colunas = colunasDoPainel(MONTHS, { ocultas: false });
    const celulas = celulasDoTotal(colunas, []);
    expect(celulas[idsDe(colunas).indexOf('O')]).toBe('-');
    expect(celulas[idsDe(colunas).indexOf('fonte')]).toBe('');
  });
});

describe('somaDaColuna', () => {
  it('soma o valor da coluna; não aditiva = null', () => {
    const colunas = colunasDoPainel(MONTHS, { ocultas: false });
    const col = (id: string) => colunas.find((c) => c.id === id)!;
    expect(somaDaColuna(col('O'), LINHAS)).toBe(1000);
    expect(somaDaColuna(col('U'), LINHAS)).toBe(60);
    expect(somaDaColuna(col('fonte'), LINHAS)).toBeNull();
    expect(somaDaColuna(col('T'), LINHAS)).toBeNull();
  });
});

describe('limiteDoTotal', () => {
  const colunas = colunasDoPainel(MONTHS, { ocultas: false });
  const col = (id: string) => colunas.find((c) => c.id === id)!;

  it('so positivos: sem sinal (nao infla a largura com um "-" que nunca aparece)', () => {
    const grupo = [linha(1, 1, { O: 1000000 }), linha(2, 1, { O: 5 })];
    expect(limiteDoTotal(col('O'), grupo)).toEqual(['1.000.005']);
  });

  it('com negativos: inclui o texto com sinal; qualquer subconjunto cabe no maior limite', () => {
    const grupo = [linha(1, 1, { O: 1000000 }), linha(2, 1, { O: -999999 }), linha(3, 1, { O: 1234 })];
    const limites = limiteDoTotal(col('O'), grupo);
    expect(limites).toEqual([contabil(1001234), contabil(-999999)]);
    const maior = Math.max(...limites.map((t) => t.length));
    for (let mascara = 1; mascara < 8; mascara += 1) {
      const sub = grupo.filter((_, i) => (mascara >> i) & 1);
      const texto = celulasDoTotal([col('O')], sub)[0]!;
      expect(texto.length).toBeLessThanOrEqual(maior);
    }
  });

  it('so negativos: usa o texto com sinal (e o positivo zero)', () => {
    const grupo = [linha(1, 1, { O: -10 }), linha(2, 1, { O: -5 })];
    expect(limiteDoTotal(col('O'), grupo)).toEqual(['-', '-15']);
  });

  it('o limite de Q usa o mesmo formatador do total (com milhar)', () => {
    expect(limiteDoTotal(col('Q'), [linha(1, 1, { Q: 13000.04 }), linha(2, 1, { Q: 666.66 })])).toEqual(['13.666,7']);
  });

  it('um limite por grupo; linhas sem grupo ficam de fora; coluna não aditiva = []', () => {
    const todas = [linha(1, 1, { O: 5 }), linha(2, 2, { O: 7 }), linha(3, null, { O: 999999999 })];
    expect(limiteDoTotal(col('O'), todas)).toEqual([contabil(5), contabil(7)]);
    expect(limiteDoTotal(col('fonte'), todas)).toEqual([]);
  });
});

describe('textoItensDoGrupo', () => {
  it('singular e plural', () => {
    expect(textoItensDoGrupo(1)).toBe('1 item do grupo');
    expect(textoItensDoGrupo(3)).toBe('3 itens do grupo');
  });
});
