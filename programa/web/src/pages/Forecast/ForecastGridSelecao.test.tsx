import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ForecastLinha, ForecastMonths } from '@/services/forecast';
import ForecastGrid, { type SelecaoDaGrade } from './ForecastGrid';
import { colunasDoPainel, type ColunaPainel } from './forecastPainel';
import { rotulosDoResumo } from './forecastTelaCheia';

// Dados 100% sinteticos. O jsdom nao faz layout: as medidas (altura do scroller, retangulos, scrollTop, offsetHeight) sao injetadas onde o teste precisa.
const MONTHS: ForecastMonths = {
  consumo: ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7 (ATUAL)'],
  chegada: ['B1', 'B2', 'B3', 'B4', 'B5'],
  programacao: ['C1', 'C2', 'C3', 'C4'],
};
const ROTULOS = rotulosDoResumo('2026-10-15');
const COLUNAS = colunasDoPainel(MONTHS, { ocultas: false });
const DIVERGENCIAS = new Map();

function linha(i: number, extra: Partial<ForecastLinha> = {}): ForecastLinha {
  return {
    linha: 3 + i, O: 1, P: 1, Q: 1, R: 1, S: 1, T: 1, U: 1000, chegadas: [100, 0, 200, 0, 300], AA: 1, programacoes: [10, 20, 0, 5], AG: 1,
    projecao: [1, 1, 1, 1, 1, 1], AN: 1, AQ: 1, AP: '2026-11-20', AR: 0, AS: 0, item: `PRODUTO ${i + 1}`, codigos: [`C${i}`],
    fonte: 'FONTE SINTETICA', status: 'nao', analiseForecast: null, productId: null, n: i + 1, historico: [1, 2, 3, 4, 5], obs: '', precoFixo: false,
    ...extra,
  } as unknown as ForecastLinha;
}
const lista = (n: number) => Array.from({ length: n }, (_, i) => linha(i));

function selecao(extra: Partial<SelecaoDaGrade> = {}): SelecaoDaGrade {
  return { linha: 3, seq: 0, rolar: false, animar: false, rotulos: ROTULOS, onSelecionar: () => {}, ...extra };
}

type Props = Partial<Parameters<typeof ForecastGrid>[0]>;

function grade(linhas: ForecastLinha[], extra: Props = {}) {
  return (
    <MemoryRouter>
      <ForecastGrid colunas={COLUNAS} linhas={linhas} divergencias={DIVERGENCIAS} buscaDoItem="" legenda="legenda" {...extra} />
    </MemoryRouter>
  );
}

const trLinha = (c: HTMLElement, n: number) => c.querySelector<HTMLElement>(`tbody tr.fc-row[data-linha="${n}"]`)!;
const protoElemento = HTMLElement.prototype as unknown as Record<string, unknown>;
const protoBase = Element.prototype as unknown as Record<string, unknown>;

afterEach(() => {
  vi.restoreAllMocks();
  delete protoElemento.animate;
  delete protoBase.scrollIntoView;
  Reflect.deleteProperty(Element.prototype, 'scrollTop');
});

describe('ForecastGrid: linha selecionada e barrinha de somas', () => {
  it('so a linha selecionada tem .sel + aria-current; a barrinha vem logo depois dela, aria-hidden, com colSpan = colunas + 2', () => {
    const { container } = render(grade(lista(5), { densidade: 'compacta', selecao: selecao({ linha: 5 }) }));
    const marcadas = container.querySelectorAll('tbody tr.sel');
    expect(marcadas).toHaveLength(1);
    const tr = trLinha(container, 5);
    expect(tr.classList.contains('sel')).toBe(true);
    expect(tr.getAttribute('aria-current')).toBe('true');
    expect(container.querySelectorAll('[aria-current]')).toHaveLength(1);

    expect(container.querySelectorAll('tr.fc-resumo')).toHaveLength(1);
    const barra = tr.nextElementSibling as HTMLElement;
    expect(barra.classList.contains('fc-resumo')).toBe(true);
    expect(barra.getAttribute('aria-hidden')).toBe('true');
    expect(barra.querySelector('td')?.getAttribute('colspan')).toBe(String(COLUNAS.length + 2));
    const par = barra.nextElementSibling as HTMLElement;
    expect(par.classList.contains('fc-resumo-par')).toBe(true);
    expect(par.hasAttribute('hidden')).toBe(true);
    expect(par.getAttribute('aria-hidden')).toBe('true');
    expect(par.nextElementSibling).toBe(trLinha(container, 6));
  });

  it('chips: textos, numeros em pt-BR e title mes a mes', () => {
    const { container } = render(grade(lista(3), { selecao: selecao({ linha: 4 }) }));
    const barra = container.querySelector('tr.fc-resumo')!;
    const chips = Array.from(barra.querySelectorAll('.fc-resumo__chip'));
    expect(chips.map((c) => c.firstElementChild?.tagName)).toEqual(['svg', 'svg', 'svg', 'svg']);
    expect(chips.map((c) => (c.textContent ?? '').replace(/[\d.]+$/, ''))).toEqual(['Estoque', 'Chegadas', 'Estoque + chegadas', 'Programações']);
    const numeros = Array.from(barra.querySelectorAll('b'));
    expect(numeros.map((b) => b.textContent)).toEqual(['1.000', '600', '1.600', '35']);
    expect(numeros[0]?.getAttribute('title')).toBe('Estoque total (coluna TOTAL)');
    expect(numeros[1]?.getAttribute('title')).toBe('out/26: 100 · nov/26: 0 · dez/26: 200 · jan/27: 0 · fev/27: 300');
    expect(numeros[2]?.hasAttribute('title')).toBe(false);
    expect(numeros[3]?.getAttribute('title')).toBe('out/26: 10 · nov/26: 20 · dez/26: 0 · jan/27: 5');
    expect(barra.querySelector('.fc-resumo__chip--soma')).not.toBeNull();
    expect(barra.querySelector('.fc-resumo__chip--prog')).not.toBeNull();
    expect(barra.querySelectorAll('.fc-resumo__op')).toHaveLength(2);
  });

  it('com animar a contagem comeca em 0 e chega ao valor final', async () => {
    const { container } = render(grade(lista(2), { selecao: selecao({ linha: 3, animar: true }) }));
    const soma = () => container.querySelectorAll('tr.fc-resumo b')[2]?.textContent;
    expect(soma()).toBe('0');
    await act(() => new Promise<void>((r) => setTimeout(r, 700)));
    expect(soma()).toBe('1.600');
  });

  it('sem `selecao` (normal e compacta): nenhum .sel, aria-current, .fc-resumo nem .fc-resumo-par (tela normal inalterada)', () => {
    for (const densidade of ['normal', 'compacta'] as const) {
      const { container, unmount } = render(grade(lista(4), { densidade }));
      expect(container.querySelectorAll('tr.sel, [aria-current], .fc-resumo, .fc-resumo-par')).toHaveLength(0);
      expect(container.querySelectorAll('tbody tr.fc-row')).toHaveLength(4);
      unmount();
    }
  });

  it('selecao.linha nula (lista vazia ou sem escolha): sem marca e sem barrinha', () => {
    const { container } = render(grade(lista(3), { selecao: selecao({ linha: null }) }));
    expect(container.querySelectorAll('tr.sel, [aria-current], .fc-resumo, .fc-resumo-par')).toHaveLength(0);
  });

  it('clique numa celula de outra linha chama onSelecionar com o data-linha; clique no resumo e na linha ja selecionada nao chamam', () => {
    const onSelecionar = vi.fn();
    const { container } = render(grade(lista(4), { selecao: selecao({ linha: 3, onSelecionar }) }));
    fireEvent.click(trLinha(container, 5).querySelectorAll('td')[4]!);
    expect(onSelecionar).toHaveBeenCalledTimes(1);
    expect(onSelecionar).toHaveBeenCalledWith(5);
    fireEvent.click(container.querySelector('tr.fc-resumo td')!);
    fireEvent.click(container.querySelector('tr.fc-resumo b')!);
    fireEvent.click(trLinha(container, 3).querySelectorAll('td')[4]!);
    expect(onSelecionar).toHaveBeenCalledTimes(1);
    // clicar no link do ITENS tambem seleciona (o clique sobe ate o tbody; o handler nao o interrompe)
    fireEvent.click(trLinha(container, 6).querySelector('a.fc-item')!);
    expect(onSelecionar).toHaveBeenLastCalledWith(6);
  });

  it('sem `selecao`, clicar numa linha nao faz nada (tbody sem onClick)', () => {
    const { container } = render(grade(lista(3)));
    fireEvent.click(trLinha(container, 4).querySelectorAll('td')[4]!);
    expect(container.querySelectorAll('.sel')).toHaveLength(0);
  });

  it('trocar a selecao de A para B re-renderiza so as 2 linhas envolvidas (as demais sao os mesmos nos); a celula com estado proprio mantem o digitado', () => {
    const texto = vi.fn((l: ForecastLinha) => l.item);
    function Campo() {
      const [valor, setValor] = useState('');
      return <input aria-label="campo sintetico" value={valor} onChange={(e) => setValor(e.target.value)} />;
    }
    const colunas: ColunaPainel[] = [{ id: 'x', grupo: 'est', rotulo: 'X', largura: 46, texto, celula: () => <Campo /> }];
    const linhas = lista(8);
    const sel = (linhaSel: number, seq: number) => selecao({ linha: linhaSel, seq });
    const { container, rerender } = render(grade(linhas, { colunas, selecao: sel(3, 0) }));
    const antes = Array.from(container.querySelectorAll('tbody tr.fc-row'));
    const campoB = trLinha(container, 7).querySelector('input')!;
    fireEvent.change(campoB, { target: { value: 'digitado' } });
    texto.mockClear();

    rerender(grade(linhas, { colunas, selecao: sel(7, 1) }));
    expect(new Set(texto.mock.calls.map(([l]) => l.linha))).toEqual(new Set([3, 7]));
    const depois = Array.from(container.querySelectorAll('tbody tr.fc-row'));
    expect(depois).toHaveLength(antes.length);
    depois.forEach((tr, i) => expect(tr).toBe(antes[i]));
    expect(trLinha(container, 7).classList.contains('sel')).toBe(true);
    expect(trLinha(container, 3).classList.contains('sel')).toBe(false);
    expect(container.querySelectorAll('tr.fc-resumo')).toHaveLength(1);
    expect(trLinha(container, 7).nextElementSibling?.classList.contains('fc-resumo')).toBe(true);
    const campoDepois = trLinha(container, 7).querySelector('input')!;
    expect(campoDepois).toBe(campoB);
    expect(campoDepois.value).toBe('digitado');
  });

  it('paridade da zebra preservada com a barrinha: a linha de indice k fica na posicao k+1 entre os irmaos', () => {
    const { container } = render(grade(lista(9), { selecao: selecao({ linha: 3 + 4 }) }));
    for (const tr of Array.from(container.querySelectorAll('tbody tr.fc-row'))) {
      const indice = Number(tr.getAttribute('aria-rowindex')) - 3;
      const pos = Array.from(tr.parentElement!.children).indexOf(tr) + 1;
      expect(pos % 2).toBe((indice + 1) % 2);
    }
  });

  it('aria-rowcount e aria-rowindex nao mudam com a barrinha', () => {
    const { container } = render(grade(lista(5), { selecao: selecao({ linha: 4 }) }));
    expect(container.querySelector('table')?.getAttribute('aria-rowcount')).toBe('7');
    expect(Array.from(container.querySelectorAll('tbody tr.fc-row')).map((tr) => tr.getAttribute('aria-rowindex'))).toEqual(['3', '4', '5', '6', '7']);
    expect(container.querySelector('tr.fc-resumo')?.hasAttribute('aria-rowindex')).toBe(false);
  });
});

describe('ForecastGrid: janela virtual com a linha selecionada', () => {
  const TOTAL = 200;
  const ALTURA_VISIVEL = 600;
  const CABECALHO = 64;
  const PASSO = 49;
  const scrollTops = new WeakMap<Element, number>();

  function injetar(passoMedido: number) {
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
      return this.classList.contains('fc-scroll') ? ALTURA_VISIVEL : 0;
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
        return rect(CABECALHO + idx * passoMedido, passoMedido);
      }
      return rect(0, 0);
    });
  }

  const somaDaAltura = (c: HTMLElement, passoMedido: number) => {
    const espacos = Array.from(c.querySelectorAll<HTMLElement>('tbody tr.fc-espaco td')).reduce((s, td) => s + parseFloat(td.style.height || '0'), 0);
    return espacos + c.querySelectorAll('tbody tr.fc-row').length * passoMedido;
  };

  beforeEach(() => {
    scrollTops.delete(document.body);
  });

  it('compacta, selecao na 1a linha fora da cascata (a corrida de 1 linha nao mede): o passo medido (49) vale, nao a estimativa (35)', async () => {
    injetar(PASSO);
    // as 30 primeiras sao animadas (fctc-linha) e ficam fora da medida: a linha de indice 30 e a 1a medivel
    const { container } = render(grade(lista(TOTAL), { densidade: 'compacta', selecao: selecao({ linha: 3 + 30 }) }));
    const rolagem = container.querySelector<HTMLElement>('.fc-scroll')!;
    scrollTops.set(rolagem, CABECALHO + 22 * PASSO);
    act(() => {
      rolagem.dispatchEvent(new Event('scroll'));
    });
    await act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
    expect(container.querySelector('tr.fc-resumo')).not.toBeNull();
    expect(Math.abs(somaDaAltura(container, PASSO) - TOTAL * PASSO)).toBeLessThanOrEqual(1);
  });

  it('a selecao que volta ao limpar o filtro, longe do scroller no topo, e trazida para a janela (nunca fica fora dela)', async () => {
    injetar(PASSO);
    const todas = lista(TOTAL);
    const filtradas = todas.slice(100, 103);
    const alvo = todas[100]!.linha;
    // a abertura mede o passo na lista completa (as 30 primeiras sao da cascata e ficam fora da medida), depois o filtro encolhe a lista
    const { container, rerender } = render(grade(todas, { densidade: 'compacta', selecao: selecao({ linha: 3 }) }));
    const rolagem = container.querySelector<HTMLElement>('.fc-scroll')!;
    scrollTops.set(rolagem, CABECALHO + 40 * PASSO);
    act(() => {
      rolagem.dispatchEvent(new Event('scroll'));
    });
    await act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
    scrollTops.set(rolagem, 0);
    rerender(grade(filtradas, { densidade: 'compacta', selecao: selecao({ linha: alvo }) }));
    expect(trLinha(container, alvo).classList.contains('sel')).toBe(true);
    expect(rolagem.scrollTop).toBe(0);

    rerender(grade(todas, { densidade: 'compacta', selecao: selecao({ linha: alvo }) }));
    await act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
    expect(rolagem.scrollTop).toBeGreaterThan(0);
    expect(trLinha(container, alvo)).not.toBeNull();
    expect(trLinha(container, alvo).classList.contains('sel')).toBe(true);
    expect(container.querySelectorAll('tr.fc-resumo')).toHaveLength(1);
    expect(container.querySelectorAll('tbody tr.fc-row').length).toBeLessThan(TOTAL);
  });

  it('normal, selecao na 1a linha (pre-selecao): o passo medido (60) vale, nao a estimativa (49)', () => {
    injetar(60);
    const { container } = render(grade(lista(TOTAL), { selecao: selecao({ linha: 3 }) }));
    expect(container.querySelector('tr.fc-resumo')).not.toBeNull();
    expect(container.querySelectorAll('tbody tr.fc-row').length).toBeLessThan(TOTAL);
    expect(Math.abs(somaDaAltura(container, 60) - TOTAL * 60)).toBeLessThanOrEqual(1);
  });
});

describe('ForecastGrid: deslize (FLIP) e rolagem da selecao', () => {
  function altura(px: number) {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(px);
  }

  it('selecao para baixo (seq+1, animar): anima a linha e a barrinha com translateY(<altura>px) -> none; para cima nao anima', () => {
    altura(37);
    const animate = vi.fn();
    protoElemento.animate = animate;
    const linhas = lista(6);
    const { container, rerender } = render(grade(linhas, { selecao: selecao({ linha: 3, seq: 0, animar: true }) }));
    expect(animate).not.toHaveBeenCalled();

    rerender(grade(linhas, { selecao: selecao({ linha: 6, seq: 1, animar: true }) }));
    expect(animate).toHaveBeenCalledTimes(2);
    const alvos = animate.mock.contexts as HTMLElement[];
    expect(alvos).toContain(trLinha(container, 6));
    expect(alvos).toContain(container.querySelector('tr.fc-resumo'));
    for (const chamada of animate.mock.calls) {
      expect(chamada[0]).toEqual([{ transform: 'translateY(37px)' }, { transform: 'none' }]);
      expect(chamada[1]).toMatchObject({ duration: 280 });
    }

    animate.mockClear();
    rerender(grade(linhas, { selecao: selecao({ linha: 4, seq: 2, animar: true }) }));
    expect(animate).not.toHaveBeenCalled();
  });

  it('animar falso, seq igual (filtro/abertura) ou barrinha alta demais: nao anima', () => {
    altura(37);
    const animate = vi.fn();
    protoElemento.animate = animate;
    const linhas = lista(6);
    const { rerender } = render(grade(linhas, { selecao: selecao({ linha: 3, seq: 0, animar: false }) }));
    rerender(grade(linhas, { selecao: selecao({ linha: 6, seq: 1, animar: false }) }));
    expect(animate).not.toHaveBeenCalled();
    // a selecao mudou sem acao do usuario (seq igual): nada
    rerender(grade(linhas, { selecao: selecao({ linha: 4, seq: 1, animar: true }) }));
    expect(animate).not.toHaveBeenCalled();
  });

  it('barrinha com mais de 160 px de altura: nao anima', () => {
    altura(161);
    const animate = vi.fn();
    protoElemento.animate = animate;
    const linhas = lista(6);
    const { rerender } = render(grade(linhas, { selecao: selecao({ linha: 3, seq: 0, animar: true }) }));
    rerender(grade(linhas, { selecao: selecao({ linha: 6, seq: 1, animar: true }) }));
    expect(animate).not.toHaveBeenCalled();
  });

  describe('clique (rolar falso) com a barrinha no fim da lista', () => {
    const scrollTops = new WeakMap<Element, number>();
    // scroller com 500 px visiveis a partir de y = 0; a barrinha termina em `fimDaBarra`
    function medidas(fimDaBarra: number) {
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
        return this.classList.contains('fc-scroll') ? 500 : 0;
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
        const bottom = this.matches('tr.fc-resumo') ? fimDaBarra : 0;
        return { top: 0, bottom, left: 0, right: 0, width: 0, height: bottom, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      });
    }

    it('barrinha cortada: rola so o que falta (36 px), sem scrollIntoView e sem rolar a linha', () => {
      medidas(536);
      const rolar = vi.fn();
      protoBase.scrollIntoView = rolar;
      const linhas = lista(6);
      const { container, rerender } = render(grade(linhas, { selecao: selecao({ linha: 3, seq: 0 }) }));
      const rolagem = container.querySelector<HTMLElement>('.fc-scroll')!;
      rolagem.scrollTop = 100;
      rerender(grade(linhas, { selecao: selecao({ linha: 8, seq: 1, rolar: false }) }));
      expect(rolagem.scrollTop).toBe(136);
      expect(rolar).not.toHaveBeenCalled();
    });

    it('barrinha que cabe, ou troca sem clique (seq igual): nao rola', () => {
      medidas(480);
      const linhas = lista(6);
      const { container, rerender } = render(grade(linhas, { selecao: selecao({ linha: 3, seq: 0 }) }));
      const rolagem = container.querySelector<HTMLElement>('.fc-scroll')!;
      rolagem.scrollTop = 100;
      rerender(grade(linhas, { selecao: selecao({ linha: 8, seq: 1, rolar: false }) }));
      expect(rolagem.scrollTop).toBe(100);
      vi.restoreAllMocks();
      medidas(536);
      rerender(grade(linhas, { selecao: selecao({ linha: 6, seq: 1, rolar: false }) }));
      expect(rolagem.scrollTop).toBe(100);
    });
  });

  it('desmontar no meio da contagem cancela o quadro pendente de cada numero', () => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 77);
    const cancelar = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    const { unmount } = render(grade(lista(2), { selecao: selecao({ linha: 3, animar: true }) }));
    expect(cancelar).not.toHaveBeenCalled();
    unmount();
    expect(cancelar.mock.calls.filter(([id]) => id === 77).length).toBeGreaterThanOrEqual(4);
  });

  it('rolagem: rolar + seq+1 chama scrollIntoView({ block: "nearest" }) na linha; rolar falso nao chama', () => {
    const rolar = vi.fn();
    protoBase.scrollIntoView = rolar;
    const linhas = lista(6);
    const { container, rerender } = render(grade(linhas, { selecao: selecao({ linha: 3, seq: 0, rolar: true }) }));
    expect(rolar).not.toHaveBeenCalled();

    rerender(grade(linhas, { selecao: selecao({ linha: 5, seq: 1, rolar: true }) }));
    expect(rolar).toHaveBeenCalledTimes(1);
    expect(rolar).toHaveBeenCalledWith({ block: 'nearest' });
    expect((rolar.mock.contexts as HTMLElement[])[0]).toBe(trLinha(container, 5));

    rolar.mockClear();
    rerender(grade(linhas, { selecao: selecao({ linha: 6, seq: 2, rolar: false }) }));
    expect(rolar).not.toHaveBeenCalled();
  });
});
