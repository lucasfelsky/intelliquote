import { describe, expect, it } from 'vitest';
import {
  ALTURA_ESTIMADA,
  calcularJanela,
  CONSULTA_SEM_JANELA,
  JANELA_VIRTUAL_LIGADA,
  LINHAS_PRIMEIRO_RENDER,
  SOBRA_LINHAS,
  trechosDaJanela,
  type EntradaJanela,
  type Trecho,
} from './forecastJanela';

const BASE: EntradaJanela = { scrollTop: 0, alturaVisivel: 600, alturaCabecalho: 64, passo: 49, total: 408, sobra: SOBRA_LINHAS, fixada: null };

/** Reconstroi o `tbody`: cada item e uma `<tr>` com o indice absoluto da linha (ou `null` para espacadora). */
function irmaos(trechos: Trecho[]): Array<number | null> {
  const lista: Array<number | null> = [];
  for (const t of trechos) {
    if (t.tipo === 'espaco') for (let i = 0; i < t.qtd; i += 1) lista.push(null);
    else for (let k = t.de; k < t.ate; k += 1) lista.push(k);
  }
  return lista;
}

function somaDeLinhas(trechos: Trecho[]): number {
  return trechos.reduce((s, t) => s + (t.tipo === 'espaco' ? t.linhas : t.ate - t.de), 0);
}

function paridadeOk(trechos: Trecho[]): boolean {
  return irmaos(trechos).every((k, pos) => k === null || (pos + 1) % 2 === (k + 1) % 2);
}

describe('constantes', () => {
  it('janela ligada por padrao, estimativas e faixa estreita conforme o plano', () => {
    expect(JANELA_VIRTUAL_LIGADA).toBe(true);
    expect(SOBRA_LINHAS).toBe(8);
    expect(LINHAS_PRIMEIRO_RENDER).toBe(40);
    expect(ALTURA_ESTIMADA).toEqual({ normal: 49, compacta: 35 });
    expect(CONSULTA_SEM_JANELA).toBe('(max-width: 480px)');
  });
});

describe('calcularJanela', () => {
  it('no topo monta so as linhas visiveis mais a sobra de baixo', () => {
    const j = calcularJanela(BASE);
    expect(j.inicio).toBe(0);
    expect(j.fim).toBe(Math.ceil((600 - 64) / 49) + SOBRA_LINHAS);
    expect(j.trechos).toEqual([
      { tipo: 'linhas', de: 0, ate: j.fim },
      { tipo: 'espaco', linhas: 408 - j.fim, qtd: 1 },
    ]);
  });

  it('no meio monta sobra dos dois lados e espaco antes e depois', () => {
    const j = calcularJanela({ ...BASE, scrollTop: 10000 });
    expect(j.inicio).toBe(Math.floor((10000 - 64) / 49) - SOBRA_LINHAS);
    expect(j.fim).toBe(Math.ceil((10000 + 600 - 64) / 49) + SOBRA_LINHAS);
    expect(j.trechos[0]).toMatchObject({ tipo: 'espaco', linhas: j.inicio });
    expect(j.trechos[1]).toEqual({ tipo: 'linhas', de: j.inicio, ate: j.fim });
    expect(j.trechos[2]).toEqual({ tipo: 'espaco', linhas: 408 - j.fim, qtd: 1 });
  });

  it('no fim da lista nao ha espaco depois', () => {
    const j = calcularJanela({ ...BASE, scrollTop: 64 + 408 * 49 - 600 });
    expect(j.fim).toBe(408);
    expect(j.trechos[j.trechos.length - 1]).toMatchObject({ tipo: 'linhas', ate: 408 });
  });

  it('sem medida (passo ou altura visivel <= 0) devolve a lista inteira', () => {
    for (const parcial of [{ passo: 0 }, { alturaVisivel: 0 }, { passo: -1 }]) {
      const j = calcularJanela({ ...BASE, scrollTop: 10000, ...parcial });
      expect(j).toEqual({ inicio: 0, fim: 408, trechos: [{ tipo: 'linhas', de: 0, ate: 408 }] });
    }
  });

  it('lista vazia nao gera trechos', () => {
    expect(calcularJanela({ ...BASE, total: 0 })).toEqual({ inicio: 0, fim: 0, trechos: [] });
    expect(trechosDaJanela(0, 0, 0, null)).toEqual([]);
  });

  it('scrollTop maior que o conteudo (lista encolheu) cai na janela do fim, sem espaco invalido', () => {
    const j = calcularJanela({ ...BASE, total: 10, scrollTop: 20000 });
    expect(j).toEqual({ inicio: 0, fim: 10, trechos: [{ tipo: 'linhas', de: 0, ate: 10 }] });
    const k = calcularJanela({ ...BASE, total: 300, scrollTop: 90000 });
    expect(k.fim).toBe(300);
    expect(k.inicio).toBeGreaterThan(0);
    expect(somaDeLinhas(k.trechos)).toBe(300);
    expect(paridadeOk(k.trechos)).toBe(true);
  });

  it('soma de espacos e linhas montadas e sempre o total, em qualquer posicao e com linha fixada', () => {
    for (let scrollTop = 0; scrollTop <= 21000; scrollTop += 137) {
      for (const fixada of [null, 0, 5, 200, 407]) {
        const j = calcularJanela({ ...BASE, scrollTop, fixada });
        expect(somaDeLinhas(j.trechos)).toBe(408);
        if (fixada !== null) expect(irmaos(j.trechos)).toContain(fixada);
      }
    }
  });
});

describe('paridade da zebra', () => {
  it('inicio par, inicio impar e linha fixada mantem a posicao k+1 entre os irmaos', () => {
    for (const inicio of [0, 1, 2, 3, 10, 11, 200, 201]) {
      for (const fixada of [null, 0, 1, 2, 5, 150, 399, 407]) {
        const trechos = trechosDaJanela(inicio, Math.min(408, inicio + 20), 408, fixada);
        expect(paridadeOk(trechos), `inicio ${inicio} fixada ${fixada}`).toBe(true);
        expect(somaDeLinhas(trechos)).toBe(408);
      }
    }
  });

  it('inicio impar usa 1 espacadora e inicio par usa 2 (a 1a leva a altura)', () => {
    expect(trechosDaJanela(3, 10, 20, null)[0]).toEqual({ tipo: 'espaco', linhas: 3, qtd: 1 });
    expect(trechosDaJanela(4, 10, 20, null)[0]).toEqual({ tipo: 'espaco', linhas: 4, qtd: 2 });
  });

  it('linha fixada fora da janela vira um bloco proprio; encostada na janela, se une a ela', () => {
    const longe = trechosDaJanela(100, 120, 408, 5);
    expect(longe.filter((t) => t.tipo === 'linhas')).toEqual([
      { tipo: 'linhas', de: 5, ate: 6 },
      { tipo: 'linhas', de: 100, ate: 120 },
    ]);
    const colada = trechosDaJanela(100, 120, 408, 99);
    expect(colada.filter((t) => t.tipo === 'linhas')).toEqual([{ tipo: 'linhas', de: 99, ate: 120 }]);
    const abaixo = trechosDaJanela(100, 120, 408, 300);
    expect(abaixo.filter((t) => t.tipo === 'linhas')).toEqual([
      { tipo: 'linhas', de: 100, ate: 120 },
      { tipo: 'linhas', de: 300, ate: 301 },
    ]);
  });

  it('linha fixada dentro da janela nao muda nada', () => {
    expect(trechosDaJanela(100, 120, 408, 110)).toEqual(trechosDaJanela(100, 120, 408, null));
  });
});
