import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ForecastLinha, ForecastMonths } from '@/services/forecast';
import ForecastGrid from './ForecastGrid';
import { colunasDoPainel } from './forecastPainel';
import { LINHAS_ANIMADAS } from './forecastTelaCheia';
import { SOBRA_LINHAS } from './forecastJanela';

// `JANELA_VIRTUAL_LIGADA` por um objeto hoisted: o caso f) desliga a janela sem trocar de arquivo.
const chave = vi.hoisted(() => ({ ligada: true }));
vi.mock('./forecastJanela', async (importOriginal) => {
  const real = await importOriginal<typeof import('./forecastJanela')>();
  return {
    ...real,
    get JANELA_VIRTUAL_LIGADA() {
      return chave.ligada;
    },
  };
});

// Dados 100% sinteticos. O jsdom nao faz layout: as medidas (clientHeight do scroller, retangulos das linhas e do cabecalho, scrollTop) sao injetadas.
const MONTHS: ForecastMonths = {
  consumo: ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7 (ATUAL)'],
  chegada: ['B1', 'B2', 'B3', 'B4', 'B5'],
  programacao: ['C1', 'C2', 'C3', 'C4'],
};
const TOTAL = 408;
const ALTURA_VISIVEL = 600;
const CABECALHO = 64;

function linha(i: number): ForecastLinha {
  return {
    linha: 3 + i, O: 1, P: 1, Q: 1, R: 1, S: 1, T: 1, U: 1, chegadas: [0, 0, 0, 0, 0], AA: 1, programacoes: [0, 0, 0, 0], AG: 1,
    projecao: [1, 1, 1, 1, 1, 1], AN: 1, AQ: 1, AP: '2026-11-20', AR: 0, AS: 0, item: `PRODUTO ${i + 1}`, codigos: [`C${i}`],
    fonte: 'FONTE SINTETICA', status: 'nao', analiseForecast: null, productId: null, n: i + 1, historico: [1, 2, 3, 4, 5], obs: '', precoFixo: false,
  } as unknown as ForecastLinha;
}

const lista = (n: number) => Array.from({ length: n }, (_, i) => linha(i));

type Props = Partial<Parameters<typeof ForecastGrid>[0]>;

function grade(linhas: ForecastLinha[], extra: Props = {}) {
  return (
    <MemoryRouter>
      <ForecastGrid
        colunas={colunasDoPainel(MONTHS, { ocultas: false })}
        linhas={linhas}
        divergencias={new Map()}
        buscaDoItem=""
        legenda="legenda"
        {...extra}
      />
    </MemoryRouter>
  );
}

// ---- medidas injetadas ----
let passo = 49;
let medirLayout = true;
const scrollTops = new WeakMap<Element, number>();
const rafs = () => act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));

const scrollTopOriginal = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');

function injetar() {
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
    return medirLayout && this.classList.contains('fc-scroll') ? ALTURA_VISIVEL : 0;
  });
  Object.defineProperty(Element.prototype, 'scrollTop', {
    configurable: true,
    get(this: Element) {
      return scrollTops.get(this) ?? 0;
    },
    set(this: Element, v: number) {
      scrollTops.set(this, v);
    },
  });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const rect = (top: number, height: number) => ({ top, bottom: top + height, left: 0, right: 0, width: 0, height, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    if (this.matches('thead')) return rect(0, CABECALHO);
    if (this.matches('tr.fc-row')) {
      const idx = Number(this.getAttribute('aria-rowindex')) - 3;
      const rolagem = this.closest('.fc-scroll');
      return rect(CABECALHO + idx * passo - (rolagem ? (scrollTops.get(rolagem) ?? 0) : 0), passo);
    }
    return rect(0, 0);
  });
}

function rolarPara(el: Element, valor: number) {
  scrollTops.set(el, valor);
  act(() => {
    el.dispatchEvent(new Event('scroll'));
  });
  return rafs();
}

const scroller = (c: HTMLElement) => c.querySelector<HTMLElement>('.fc-scroll')!;
const linhasMontadas = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>('tbody tr.fc-row'));
const indiceAbsoluto = (tr: Element) => Number(tr.getAttribute('aria-rowindex')) - 3;
const espacadoras = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>('tbody tr.fc-espaco'));
const alturaEspacadora = (tr: HTMLElement) => parseFloat((tr.querySelector('td') as HTMLElement).style.height || '0');
const LIMITE = Math.ceil(ALTURA_VISIVEL / 49) + 2 * SOBRA_LINHAS + 1;

beforeEach(() => {
  passo = 49;
  medirLayout = true;
  chave.ligada = true;
  injetar();
});

afterEach(() => {
  vi.restoreAllMocks();
  if (scrollTopOriginal) Object.defineProperty(Element.prototype, 'scrollTop', scrollTopOriginal);
  else Reflect.deleteProperty(Element.prototype, 'scrollTop');
  Reflect.deleteProperty(window, 'matchMedia');
});

describe('ForecastGrid: janela virtual de linhas', () => {
  it('a) 408 linhas: monta so as proximas da area visivel e as alturas somam o total', async () => {
    const { container } = render(grade(lista(TOTAL)));
    expect(linhasMontadas(container).length).toBeLessThanOrEqual(LIMITE);
    const soma = () => espacadoras(container).reduce((s, tr) => s + alturaEspacadora(tr), 0) + linhasMontadas(container).length * passo;
    expect(Math.abs(soma() - TOTAL * passo)).toBeLessThanOrEqual(1);
    await rolarPara(scroller(container), 10000);
    expect(linhasMontadas(container).length).toBeLessThanOrEqual(LIMITE);
    expect(Math.abs(soma() - TOTAL * passo)).toBeLessThanOrEqual(1);
    await rolarPara(scroller(container), 64 + TOTAL * passo);
    expect(linhasMontadas(container).length).toBeLessThanOrEqual(LIMITE);
    expect(indiceAbsoluto(linhasMontadas(container).at(-1)!)).toBe(TOTAL - 1);
    expect(Math.abs(soma() - TOTAL * passo)).toBeLessThanOrEqual(1);
  });

  it('b) aria-rowcount na tabela e aria-rowindex = indice + 3 nas linhas (o cabecalho ocupa 1 e 2)', async () => {
    const { container } = render(grade(lista(TOTAL)));
    expect(container.querySelector('table')?.getAttribute('aria-rowcount')).toBe('410');
    expect(Array.from(container.querySelectorAll('thead tr')).map((tr) => tr.getAttribute('aria-rowindex'))).toEqual(['1', '2']);
    await rolarPara(scroller(container), 64 + 200 * passo);
    const primeira = linhasMontadas(container)[0]!;
    const idx = indiceAbsoluto(primeira);
    expect(idx).toBeGreaterThan(150);
    expect(primeira.getAttribute('aria-rowindex')).toBe(String(idx + 3));
    expect(primeira.querySelector('td')?.textContent).toBe(String(idx + 1));
    expect(primeira.getAttribute('data-linha')).toBe(String(3 + idx));
    for (const tr of espacadoras(container)) expect(tr.getAttribute('aria-hidden')).toBe('true');
  });

  it('c) paridade da zebra: a linha de indice k fica na posicao k+1 entre os irmaos (topo, meio com inicio impar, linha fixada)', async () => {
    const { container } = render(grade(lista(TOTAL)));
    const conferir = () => {
      for (const tr of linhasMontadas(container)) {
        const pos = Array.from(tr.parentElement!.children).indexOf(tr) + 1;
        expect(pos % 2).toBe((indiceAbsoluto(tr) + 1) % 2);
      }
    };
    conferir();
    for (const topo of [64 + 100 * passo, 64 + 101 * passo, 64 + 205 * passo]) {
      await rolarPara(scroller(container), topo);
      conferir();
    }
    await rolarPara(scroller(container), 0);
    const link = container.querySelector<HTMLAnchorElement>('tr[data-linha="8"] a.fc-item')!;
    act(() => link.focus());
    await rolarPara(scroller(container), 64 + 301 * passo);
    expect(container.querySelector('tr[data-linha="8"]')).not.toBeNull();
    conferir();
  });

  it('d) linha com foco continua montada (mesmo elemento focado) depois de rolar para longe', async () => {
    const { container } = render(grade(lista(TOTAL)));
    const link = container.querySelector<HTMLAnchorElement>('tr[data-linha="8"] a.fc-item')!;
    act(() => link.focus());
    expect(document.activeElement).toBe(link);
    await rolarPara(scroller(container), 64 + 300 * passo);
    expect(linhasMontadas(container).some((tr) => indiceAbsoluto(tr) === 5)).toBe(true);
    expect(container.querySelector('tr[data-linha="8"] a.fc-item')).toBe(link);
    expect(document.activeElement).toBe(link);
    // Outra linha recebe o foco: a anterior pode sair.
    const outra = container.querySelector<HTMLAnchorElement>('tr[data-linha="303"] a.fc-item')!;
    act(() => outra.focus());
    await rolarPara(scroller(container), 64 + 301 * passo);
    expect(container.querySelector('tr[data-linha="8"]')).toBeNull();
    expect(linhasMontadas(container).length).toBeLessThanOrEqual(LIMITE + 1);
  });

  it('e) beforeprint monta todas as linhas; afterprint volta a janela', async () => {
    const { container } = render(grade(lista(TOTAL)));
    expect(linhasMontadas(container).length).toBeLessThanOrEqual(LIMITE);
    act(() => {
      window.dispatchEvent(new Event('beforeprint'));
    });
    expect(linhasMontadas(container)).toHaveLength(TOTAL);
    expect(espacadoras(container)).toHaveLength(0);
    act(() => {
      window.dispatchEvent(new Event('afterprint'));
    });
    await rafs();
    expect(linhasMontadas(container).length).toBeLessThanOrEqual(LIMITE);
  });

  it('f) JANELA_VIRTUAL_LIGADA = false: todas as linhas e nenhuma espacadora', () => {
    chave.ligada = false;
    const { container } = render(grade(lista(TOTAL)));
    expect(linhasMontadas(container)).toHaveLength(TOTAL);
    expect(container.querySelectorAll('.fc-espaco')).toHaveLength(0);
    expect(scroller(container).style.overflowAnchor).toBe('');
  });

  it('g) sem medida (clientHeight 0, como no jsdom): todas as linhas', () => {
    medirLayout = false;
    const { container } = render(grade(lista(TOTAL)));
    expect(linhasMontadas(container)).toHaveLength(TOTAL);
    expect(container.querySelectorAll('.fc-espaco')).toHaveLength(0);
  });

  it('h) a lista encolhe de 408 para 10 com scrollTop alto: renderiza as 10 sem espacadora', async () => {
    const { container, rerender } = render(grade(lista(TOTAL)));
    await rolarPara(scroller(container), 15000);
    rerender(grade(lista(10)));
    await rafs();
    expect(linhasMontadas(container)).toHaveLength(10);
    expect(espacadoras(container)).toHaveLength(0);
  });

  it('i) compacta com escala 0,5: espacadora em px CSS (passo / escala) e cascata so nas primeiras linhas por indice absoluto', async () => {
    passo = 18; // visual: a linha de 35 px CSS com zoom 0,5 (o `zoom` nao e aplicado pelo jsdom)
    const { container } = render(grade(lista(TOTAL), { densidade: 'compacta', escala: 0.5, animarLinhas: true }));
    const comAltura = () => espacadoras(container).filter((tr) => alturaEspacadora(tr) > 0);
    const depois = comAltura().at(-1)!;
    const montadas = linhasMontadas(container).length;
    expect(alturaEspacadora(depois)).toBeCloseTo(((TOTAL - montadas) * 18) / 0.5, 1);
    await rolarPara(scroller(container), CABECALHO + 20 * passo);
    const rows = linhasMontadas(container);
    expect(rows.some((tr) => indiceAbsoluto(tr) < LINHAS_ANIMADAS)).toBe(true);
    expect(rows.some((tr) => indiceAbsoluto(tr) >= LINHAS_ANIMADAS)).toBe(true);
    for (const tr of rows) {
      const k = indiceAbsoluto(tr);
      expect(tr.classList.contains('fctc-linha')).toBe(k < LINHAS_ANIMADAS);
      expect(tr.style.getPropertyValue('--k')).toBe(k < LINHAS_ANIMADAS ? String(Math.min(k, 22)) : '');
    }
    await rolarPara(scroller(container), CABECALHO + 200 * passo);
    expect(linhasMontadas(container).some((tr) => tr.classList.contains('fctc-linha'))).toBe(false);
    const topo = comAltura()[0]!;
    const inicio = indiceAbsoluto(linhasMontadas(container)[0]!);
    expect(alturaEspacadora(topo)).toBeCloseTo((inicio * 18) / 0.5, 1);
  });

  it('j) focarLinha: rola ate a linha e foca o link dela', () => {
    const { container } = render(grade(lista(TOTAL), { focarLinha: 3 + 300 }));
    expect(scroller(container).scrollTop).toBeGreaterThan(0);
    const ativo = document.activeElement as HTMLAnchorElement;
    expect(ativo.tagName).toBe('A');
    expect(ativo.classList.contains('fc-item')).toBe(true);
    expect(ativo.pathname).toBe('/forecast/item/303');
    expect(linhasMontadas(container).length).toBeLessThanOrEqual(LIMITE + 1);
  });

  it('j) focarLinha sem medida (jsdom): so foca o link', () => {
    medirLayout = false;
    const { container } = render(grade(lista(TOTAL), { focarLinha: 3 + 300 }));
    expect((document.activeElement as HTMLAnchorElement).pathname).toBe('/forecast/item/303');
    expect(linhasMontadas(container)).toHaveLength(TOTAL);
  });

  it('k) faixa estreita (max-width: 480px): todas as linhas, janela desligada', () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (consulta: string) => ({
        matches: consulta === '(max-width: 480px)',
        media: consulta,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
        onchange: null,
      }),
    });
    const { container } = render(grade(lista(TOTAL)));
    expect(linhasMontadas(container)).toHaveLength(TOTAL);
    expect(container.querySelectorAll('.fc-espaco')).toHaveLength(0);
  });
});
