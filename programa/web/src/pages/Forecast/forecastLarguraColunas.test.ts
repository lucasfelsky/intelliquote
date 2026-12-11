import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ForecastLinha, ForecastMonths } from '@/services/forecast';
import { colunasDoPainel } from './forecastPainel';
import { colunasCompactas, colunasDaTelaCheia } from './forecastTelaCheia';
import { criarMedidorCanvas, divisasDasColunas, medirLarguras, type Medidor } from './forecastLarguraColunas';
import { useLarguraDasColunas } from './useLarguraDasColunas';

// Dados 100% sinteticos. Medidor fake: largura proporcional ao tamanho da fonte e ao numero de caracteres.
const medidor: Medidor = (texto, fonte) => (texto.length * 7 * fonte.px) / 12;

const MONTHS: ForecastMonths = {
  consumo: ['06', '07', '08', '09', '10', '11', '12 (ATUAL)'],
  chegada: ['12', '01', '02', '03', '04'],
  programacao: ['12', '01', '02', '03'],
};
const BASE = '2026-12-16';

function colunas() {
  return colunasDaTelaCheia(colunasCompactas(colunasDoPainel(MONTHS, { ocultas: false }), BASE, { largo: false }));
}

function linha(id: number, campos: Record<string, unknown> = {}): ForecastLinha {
  return {
    linha: id,
    n: id,
    item: `ITEM ${id}`,
    codigos: [`C${id}`],
    fonte: 'FONTE',
    O: 0,
    P: 0,
    Q: 0,
    R: 0,
    T: 0,
    U: 0,
    AA: 0,
    AN: 0,
    AP: null,
    chegadas: [0, 0, 0, 0, 0],
    programacoes: [0, 0, 0, 0],
    historico: [0, 0, 0, 0, 0, 0, 0],
    ...campos,
  } as unknown as ForecastLinha;
}

const base = (id: string) => colunas().find((c) => c.id === id)!.largura;

describe('medirLarguras', () => {
  it('coluna numérica cresce quando o texto excede a base', () => {
    const { porId } = medirLarguras({ colunas: colunas(), linhas: [linha(1, { O: 1234567 })], medir: medidor });
    // "1.234.567" = 9 caracteres: 63 px; 63 * 1.04 + 12 + 4 = 81,52 -> 82
    expect(porId.O).toBe(82);
    expect(porId.O).toBeGreaterThan(base('O'));
  });

  it('nunca fica menor que a largura base', () => {
    const { porId } = medirLarguras({ colunas: colunas(), linhas: [linha(1)], medir: medidor });
    for (const c of colunas()) {
      if (porId[c.id] !== undefined) expect(porId[c.id], c.id).toBeGreaterThanOrEqual(c.largura);
    }
  });

  it('+3 em coluna que abre divisa de grupo', () => {
    const cols = colunas();
    const idx = cols.findIndex((c) => c.id === 'O');
    const divisas = divisasDasColunas(cols);
    const sem = divisas.map(() => false);
    const comDivisa = [...sem];
    comDivisa[idx] = true;
    const linhas = [linha(1, { O: 1234567 })];
    const a = medirLarguras({ colunas: cols, linhas, divisas: sem, medir: medidor }).porId.O!;
    const b = medirLarguras({ colunas: cols, linhas, divisas: comDivisa, medir: medidor }).porId.O!;
    expect(b - a).toBe(3);
  });

  it('o cabeçalho conta (rótulo curto mais 0,3 px por caractere)', () => {
    const cols = colunas().map((c) => (c.id === 'W' ? { ...c, rotuloCurto: 'ROTULO MUITO LONGO AQUI' } : c));
    const { porId } = medirLarguras({ colunas: cols, linhas: [linha(1)], medir: medidor });
    const texto = 'ROTULO MUITO LONGO AQUI';
    const esperado = Math.ceil(((texto.length * 7 * 10.5) / 12 + 0.3 * texto.length) * 1.04 + 16);
    expect(porId.W).toBe(esperado);
    expect(porId.W).toBeGreaterThan(base('W'));
  });

  it('o total de cada grupo conta: soma grande alarga a coluna mesmo sem as linhas visíveis ou filtro', () => {
    const grupo = { id: 1, nome: 'G', principalProductId: null };
    const linhas = [linha(1, { V: 0, chegadas: [900000, 0, 0, 0, 0], grupo }), linha(2, { chegadas: [900000, 0, 0, 0, 0], grupo })];
    const { porId } = medirLarguras({ colunas: colunas(), linhas, medir: medidor });
    // limite = "1.800.000" (9 caracteres, sem sinal: so ha positivos; nao ha texto de celula acima de "900.000")
    const semGrupo = medirLarguras({
      colunas: colunas(),
      linhas: linhas.map((l) => ({ ...l, grupo: null }) as ForecastLinha),
      medir: medidor,
    }).porId;
    expect(porId.V).toBeGreaterThan(semGrupo.V!);
    // V abre o grupo CHEGADAS: +3 de divisa
    expect(porId.V).toBe(Math.ceil(((9 * 7 * 12) / 12) * 1.04 + 16 + 3));
  });

  it('OBS. e colunas de texto (esquerda) mantêm a largura: ficam fora do resultado', () => {
    const todas = colunasCompactas(colunasDoPainel(MONTHS, { ocultas: true }), BASE, { largo: false });
    const { porId } = medirLarguras({ colunas: todas, linhas: [linha(1, { obs: 'X'.repeat(200), fonte: 'F'.repeat(80) })], medir: medidor });
    expect(porId.obs).toBeUndefined();
    expect(porId.fonte).toBeUndefined();
    expect(porId.cod).toBeUndefined();
    expect(porId.O).toBeDefined();
  });

  it('pílula de falta (AN) e botão editável (ANÁLISE) somam 14 px a mais', () => {
    const grande = linha(1, { AN: 1234567.5, analiseForecast: 1234567.5 });
    const { porId } = medirLarguras({ colunas: colunas(), linhas: [grande], medir: medidor });
    // "1.234.567,5" = 11 caracteres: 77 px
    // AN abre o grupo COMPRAS (+3 de divisa); ANÁLISE não
    expect(porId.AN).toBe(Math.ceil(77 * 1.04 + 16 + 14 + 3));
    expect(porId.analiseForecast).toBe(Math.max(base('analiseForecast'), Math.ceil(77 * 1.04 + 16 + 14)));
  });

  it('Nº: cresce com n = 1000 (acima dos 30 px) e nunca fica abaixo de 30', () => {
    expect(medirLarguras({ colunas: colunas(), linhas: [linha(7)], medir: medidor }).larguraN).toBe(30);
    // "1000" = 4 caracteres a 11 px: 25,67 + 16 = 41,67 -> 42
    expect(medirLarguras({ colunas: colunas(), linhas: [linha(1000)], medir: medidor }).larguraN).toBe(42);
    // linha sem n não conta
    expect(medirLarguras({ colunas: colunas(), linhas: [linha(1, { n: null })], medir: medidor }).larguraN).toBe(30);
  });
});

describe('medirLarguras: fonte real da celula', () => {
  it('pesoCelula chega ao medidor da celula e medirCabecalho mede só o cabeçalho', () => {
    const pesos: number[] = [];
    const comPeso: Medidor = (texto, fonte) => {
      if (fonte.px === 12) pesos.push(fonte.peso);
      return medidor(texto, fonte);
    };
    medirLarguras({ colunas: colunas(), linhas: [linha(1, { O: 5 })], medir: comPeso, pesoCelula: 500 });
    expect(pesos.length).toBeGreaterThan(0);
    expect(pesos.filter((p) => p === 500).length).toBeGreaterThan(0);
    expect(pesos.every((p) => p === 500 || p === 800)).toBe(true);

    const cabecalhos: string[] = [];
    const soCabecalho: Medidor = (texto, fonte) => {
      cabecalhos.push(`${fonte.px}:${texto}`);
      return 1;
    };
    medirLarguras({ colunas: colunas(), linhas: [linha(1)], medir: medidor, medirCabecalho: soCabecalho });
    expect(cabecalhos).toContain('10.5:Nº');
    expect(cabecalhos.every((c) => c.startsWith('10.5:'))).toBe(true);
  });
});

describe('criarMedidorCanvas', () => {
  it('sem OffscreenCanvas (jsdom) devolve nulo', () => {
    expect(typeof OffscreenCanvas).toBe('undefined');
    expect(criarMedidorCanvas('sans-serif')).toBeNull();
  });
});

describe('useLarguraDasColunas', () => {
  afterEach(() => {
    delete (document as unknown as { fonts?: unknown }).fonts;
  });

  const cols = colunas();
  const linhas = [linha(1, { O: 1234567 })];
  const comCelula = () => {
    const div = document.createElement('div');
    div.innerHTML = '<table class="fc-grid"><tbody><tr><td class="fc-cell">1</td></tr></tbody></table>';
    return div;
  };
  const ref = { current: comCelula() };

  it('sem medidor (jsdom, sem OffscreenCanvas) devolve nulo e não quebra sem document.fonts', () => {
    expect('fonts' in document).toBe(false);
    const { result } = renderHook(() => useLarguraDasColunas({ refRolagem: ref, colunas: cols, linhas }));
    expect(result.current).toBeNull();
  });

  it('sem celula numerica montada nao grava medida (larguras estaticas) e remede quando uma linha aparece', () => {
    const raiz = document.createElement('div');
    raiz.innerHTML = '<table class="fc-grid"><tbody></tbody></table>';
    let chamadas = 0;
    const criarMedidor = () => {
      chamadas += 1;
      return medidor;
    };
    // ref ESTAVEL (fora do callback): senao o efeito reexecuta a cada render e `temLinhaMontada` nunca e o que dispara a remedida
    const refRaiz = { current: raiz };
    const { result, rerender } = renderHook(
      ({ montada }: { montada: boolean }) => useLarguraDasColunas({ refRolagem: refRaiz, colunas: cols, linhas, criarMedidor, temLinhaMontada: montada }),
      { initialProps: { montada: false } },
    );
    expect(result.current).toBeNull();
    expect(chamadas).toBe(0);
    raiz.innerHTML = comCelula().innerHTML;
    rerender({ montada: true });
    expect(chamadas).toBeGreaterThan(0);
    expect(result.current?.porId.O).toBe(82);
  });

  it('mede com a fonte REAL da celula numérica (família e peso), não a da tabela', () => {
    const raiz = document.createElement('div');
    raiz.innerHTML =
      '<table class="fc-grid" style="font-family: BaseSans"><thead><tr class="fc-rotulos"><th style="font-family: MonoCab">X</th></tr></thead>' +
      '<tbody><tr><td class="fc-cell fc-fixa fc-fixa--n">1</td><td class="fc-cell" style="font-family: MonoCel; font-weight: 500">1</td></tr></tbody></table>';
    const familias: string[] = [];
    const criarMedidor = (familia: string) => {
      familias.push(familia);
      return medidor;
    };
    renderHook(() => useLarguraDasColunas({ refRolagem: { current: raiz }, colunas: cols, linhas, criarMedidor }));
    expect(familias).toContain('MonoCel');
    expect(familias).toContain('MonoCab');
    expect(familias).not.toContain('BaseSans');
  });

  it('com medidor injetado devolve as larguras e remede quando document.fonts.ready resolve', async () => {
    let remedidas = 0;
    (document as unknown as { fonts: { ready: Promise<void> } }).fonts = { ready: Promise.resolve() };
    const criarMedidor = () => {
      remedidas += 1;
      return medidor;
    };
    const { result } = renderHook(() => useLarguraDasColunas({ refRolagem: ref, colunas: cols, linhas, criarMedidor }));
    expect(result.current?.porId.O).toBe(82);
    expect(result.current?.larguraN).toBe(30);
    await waitFor(() => expect(remedidas).toBe(2));
  });
});
