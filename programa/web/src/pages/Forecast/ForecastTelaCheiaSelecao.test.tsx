import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ForecastLinha, ForecastSnapshotDetail } from '@/services/forecast';
import ForecastTelaCheia from './ForecastTelaCheiaOverlay';
import { colunasDoPainel } from './forecastPainel';
import { ATRASO_ANUNCIO_MS } from './forecastTelaCheia';

// Overlay renderizado direto (sem API nem Painel). Dados 100% sinteticos.
const MONTHS = {
  consumo: ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7 (ATUAL)'],
  chegada: ['B1', 'B2', 'B3', 'B4', 'B5'],
  programacao: ['C1', 'C2', 'C3', 'C4'],
};
const DETALHE = { id: 1, label: '10-2', baseDate: '2026-10-15', months: MONTHS } as unknown as ForecastSnapshotDetail;
const COLUNAS = colunasDoPainel(MONTHS, { ocultas: false });
const DIVERGENCIAS = new Map();
const CONTAGEM = { todos: 0, falta: 0, ok: 0, sobra: 0 } as unknown as Parameters<typeof ForecastTelaCheia>[0]['contagem'];

function linha(i: number, extra: Partial<ForecastLinha> = {}): ForecastLinha {
  return {
    linha: 3 + i, O: 1, P: 1, Q: 1, R: 1, S: 1, T: 1, U: 1000 + i, chegadas: [100, 0, 200, 0, 300], AA: 1, programacoes: [10, 20, 0, 5], AG: 1,
    projecao: [1, 1, 1, 1, 1, 1], AN: 1, AQ: 1, AP: '2026-11-20', AR: 0, AS: 0, item: `PRODUTO ${i + 1}`, codigos: [`C${i}`],
    fonte: 'FONTE SINTETICA', status: 'nao', analiseForecast: null, productId: null, n: i + 1, historico: [1, 2, 3, 4, 5], obs: '', precoFixo: false,
    ...extra,
  } as unknown as ForecastLinha;
}
const lista = (n: number) => Array.from({ length: n }, (_, i) => linha(i));

type Props = Parameters<typeof ForecastTelaCheia>[0];

function overlay(linhas: ForecastLinha[], extra: Partial<Props> = {}) {
  const props: Props = {
    detail: DETALHE,
    colunas: COLUNAS,
    linhas,
    divergencias: DIVERGENCIAS,
    buscaDoItem: '',
    legenda: 'legenda',
    filtro: 'todos' as Props['filtro'],
    contagem: CONTAGEM,
    onFiltro: () => {},
    soComAnalise: false,
    comAnalise: null,
    onAlternarAnalise: () => {},
    busca: '',
    onBusca: () => {},
    total: linhas.length,
    totalGeral: linhas.length,
    podeEditar: false,
    erro: '',
    origem: null,
    onEstado: () => {},
    onFechada: () => {},
    ...extra,
  };
  return (
    <MemoryRouter>
      <ForecastTelaCheia {...props} />
    </MemoryRouter>
  );
}

const janela = window as unknown as Record<string, unknown>;
const protoElemento = HTMLElement.prototype as unknown as Record<string, unknown>;
const protoBase = Element.prototype as unknown as Record<string, unknown>;

function stubarMatchMedia(reduzirMovimento: boolean) {
  janela.matchMedia = (consulta: string) => ({
    matches: reduzirMovimento && consulta.includes('prefers-reduced-motion'),
    media: consulta,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  });
}

const dialogo = () => screen.getByRole('dialog', { name: 'Forecast em tela cheia' });
const regiao = () => within(dialogo()).getByRole('region', { name: 'Grade do Forecast em tela cheia' });
const anuncio = () => dialogo().querySelector('[aria-live="polite"]') as HTMLElement;
const selecionadas = () => Array.from(dialogo().querySelectorAll<HTMLElement>('tbody tr.sel')).map((tr) => tr.getAttribute('data-linha'));
// U = 1000 + indice; chegadas (4 meses) somam 300: estoque + chegadas = 1300 + indice (n = indice + 1)
const textoAnuncio = (n: number) =>
  `Linha ${n} selecionada, PRODUTO ${n}: estoque + chegadas ${(1299 + n).toLocaleString('pt-BR')}, programações 35`;

// O anuncio aria-live e atrasado depois de trocas em sequencia (tecla segurada): `assentar` deixa passar o atraso.
const assentar = () =>
  act(() => {
    vi.advanceTimersByTime(ATRASO_ANUNCIO_MS);
  });

beforeEach(() => {
  vi.useFakeTimers();
  stubarMatchMedia(true);
});

afterEach(() => {
  vi.useRealTimers();
  delete janela.matchMedia;
  delete protoElemento.animate;
  delete protoBase.scrollIntoView;
  document.body.style.overflow = '';
});

describe('Tela cheia: linha selecionada e barrinha de somas', () => {
  it('abre com a 1a linha visivel selecionada, a barrinha dela e o anuncio na regiao aria-live', () => {
    render(overlay(lista(4)));
    expect(selecionadas()).toEqual(['3']);
    const tr = dialogo().querySelector<HTMLElement>('tbody tr.sel')!;
    expect(tr.getAttribute('aria-current')).toBe('true');
    expect(tr.nextElementSibling?.classList.contains('fc-resumo')).toBe(true);
    expect(dialogo().querySelectorAll('tr.fc-resumo')).toHaveLength(1);
    const numeros = Array.from(dialogo().querySelectorAll('tr.fc-resumo b')).map((b) => b.textContent);
    expect(numeros).toEqual(['1.000', '300', '1.300', '35']);
    expect(anuncio().textContent).toBe(textoAnuncio(1));
    expect(anuncio().classList.contains('sr-only')).toBe(true);
    expect(dialogo().querySelector('.fctc__corpo')?.nextElementSibling).toBe(anuncio());
  });

  it('ArrowDown/ArrowUp no dialogo e na regiao da grade movem a selecao e o anuncio; nas pontas nao passa do limite', () => {
    render(overlay(lista(3)));
    fireEvent.keyDown(dialogo(), { key: 'ArrowDown' });
    expect(selecionadas()).toEqual(['4']);
    assentar();
    expect(anuncio().textContent).toBe(textoAnuncio(2));
    fireEvent.keyDown(regiao(), { key: 'ArrowDown' });
    expect(selecionadas()).toEqual(['5']);
    assentar();
    expect(anuncio().textContent).toBe(textoAnuncio(3));
    fireEvent.keyDown(regiao(), { key: 'ArrowDown' });
    expect(selecionadas()).toEqual(['5']);
    fireEvent.keyDown(regiao(), { key: 'ArrowUp' });
    expect(selecionadas()).toEqual(['4']);
    fireEvent.keyDown(dialogo(), { key: 'ArrowUp' });
    fireEvent.keyDown(dialogo(), { key: 'ArrowUp' });
    expect(selecionadas()).toEqual(['3']);
    expect(dialogo().querySelectorAll('tr.fc-resumo')).toHaveLength(1);
  });

  it('a seta e consumida (preventDefault) na grade, mas nao com Alt/Ctrl/Meta', () => {
    render(overlay(lista(3)));
    expect(fireEvent.keyDown(regiao(), { key: 'ArrowDown' })).toBe(false);
    for (const modificador of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }]) {
      expect(fireEvent.keyDown(regiao(), { key: 'ArrowDown', ...modificador })).toBe(true);
    }
    expect(selecionadas()).toEqual(['4']);
  });

  it('ArrowDown dentro da busca (input), de um textarea e de um select nao muda a selecao', () => {
    render(overlay(lista(3)));
    const busca = within(dialogo()).getByRole('searchbox', { name: 'Buscar produto, código, fonte ou grupo' });
    expect(fireEvent.keyDown(busca, { key: 'ArrowDown' })).toBe(true);
    const textarea = document.createElement('textarea');
    const lista2 = document.createElement('select');
    const editavel = document.createElement('div');
    editavel.setAttribute('contenteditable', 'true');
    dialogo().append(textarea, lista2, editavel);
    for (const alvo of [textarea, lista2, editavel]) expect(fireEvent.keyDown(alvo, { key: 'ArrowDown' })).toBe(true);
    expect(selecionadas()).toEqual(['3']);
    expect(anuncio().textContent).toBe(textoAnuncio(1));
  });

  it('com balao/menu aberto (aria-expanded) a seta nao move a selecao', () => {
    render(overlay(lista(3)));
    const menu = document.createElement('button');
    menu.setAttribute('aria-expanded', 'true');
    dialogo().append(menu);
    fireEvent.keyDown(regiao(), { key: 'ArrowDown' });
    expect(selecionadas()).toEqual(['3']);
  });

  it('filtro/busca que tira a selecionada: volta para a 1a visivel; lista vazia: sem .sel, sem barrinha, anuncio vazio e sem erro', () => {
    const todas = lista(5);
    const { rerender } = render(overlay(todas));
    fireEvent.keyDown(regiao(), { key: 'ArrowDown' });
    fireEvent.keyDown(regiao(), { key: 'ArrowDown' });
    expect(selecionadas()).toEqual(['5']);

    rerender(overlay([todas[3]!, todas[4]!]));
    expect(selecionadas()).toEqual(['6']);
    expect(dialogo().querySelectorAll('tr.fc-resumo')).toHaveLength(1);
    assentar();
    expect(anuncio().textContent).toBe(textoAnuncio(4));

    // a selecionada continua na lista: nao muda
    rerender(overlay([todas[3]!, todas[4]!]));
    fireEvent.keyDown(regiao(), { key: 'ArrowDown' });
    expect(selecionadas()).toEqual(['7']);
    rerender(overlay([todas[2]!, todas[4]!, todas[0]!]));
    expect(selecionadas()).toEqual(['7']);

    rerender(overlay([]));
    expect(dialogo().querySelectorAll('tr.sel, [aria-current], tr.fc-resumo, tr.fc-resumo-par')).toHaveLength(0);
    assentar();
    expect(anuncio().textContent).toBe('');
    fireEvent.keyDown(regiao(), { key: 'ArrowDown' });
    fireEvent.keyDown(dialogo(), { key: 'ArrowUp' });
    expect(selecionadas()).toEqual([]);

    // a lista completa volta: sempre exatamente 1 linha selecionada e 1 barrinha
    rerender(overlay(todas));
    expect(selecionadas()).toHaveLength(1);
    expect(dialogo().querySelectorAll('tr.fc-resumo')).toHaveLength(1);
  });

  it('a selecao que assumiu no filtro FICA nela ao tirar o filtro (nao volta para a escolhida antes)', () => {
    const todas = lista(6);
    const { rerender } = render(overlay(todas));
    fireEvent.keyDown(regiao(), { key: 'ArrowDown' });
    fireEvent.keyDown(regiao(), { key: 'ArrowDown' });
    expect(selecionadas()).toEqual(['5']);

    // filtro sem a 3a linha: a 1a visivel (4a) assume
    rerender(overlay([todas[3]!, todas[4]!, todas[5]!]));
    expect(selecionadas()).toEqual(['6']);

    // filtro sai: continua na que assumiu, uma so selecao e uma so barrinha
    rerender(overlay(todas));
    expect(selecionadas()).toEqual(['6']);
    expect(dialogo().querySelectorAll('tr.fc-resumo')).toHaveLength(1);
    assentar();
    expect(anuncio().textContent).toBe(textoAnuncio(4));

    // a seta parte da que assumiu
    fireEvent.keyDown(regiao(), { key: 'ArrowUp' });
    expect(selecionadas()).toEqual(['5']);
  });

  it('seta consumida por um filho (defaultPrevented) nao move a selecao', () => {
    render(overlay(lista(3)));
    const filho = document.createElement('div');
    filho.addEventListener('keydown', (e) => e.preventDefault());
    dialogo().append(filho);
    expect(fireEvent.keyDown(filho, { key: 'ArrowDown' })).toBe(false);
    expect(selecionadas()).toEqual(['3']);
    fireEvent.keyDown(regiao(), { key: 'ArrowDown' });
    expect(selecionadas()).toEqual(['4']);
  });

  it('a seta pede rolagem ate a linha nova (scrollIntoView nearest); o clique nao rola a linha', () => {
    const rolar = vi.fn();
    protoBase.scrollIntoView = rolar;
    render(overlay(lista(5)));
    expect(rolar).not.toHaveBeenCalled();
    fireEvent.keyDown(regiao(), { key: 'ArrowDown' });
    expect(rolar).toHaveBeenCalledTimes(1);
    expect(rolar).toHaveBeenCalledWith({ block: 'nearest' });
    expect((rolar.mock.contexts as HTMLElement[])[0]).toBe(dialogo().querySelector('tbody tr.fc-row[data-linha="4"]'));
    rolar.mockClear();
    fireEvent.click(dialogo().querySelector<HTMLElement>('tbody tr.fc-row[data-linha="6"]')!.querySelectorAll('td')[4]!);
    expect(selecionadas()).toEqual(['6']);
    expect(rolar).not.toHaveBeenCalled();
  });

  it('aria-live: troca isolada e anunciada na hora; tecla segurada anuncia so o ultimo texto ATRASO_ANUNCIO_MS depois da ultima troca', () => {
    render(overlay(lista(8)));
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    fireEvent.keyDown(regiao(), { key: 'ArrowDown' });
    expect(anuncio().textContent).toBe(textoAnuncio(2));

    for (let i = 0; i < 3; i += 1) {
      act(() => {
        vi.advanceTimersByTime(50);
      });
      fireEvent.keyDown(regiao(), { key: 'ArrowDown' });
    }
    expect(selecionadas()).toEqual(['7']);
    expect(anuncio().textContent).toBe(textoAnuncio(2));
    act(() => {
      vi.advanceTimersByTime(ATRASO_ANUNCIO_MS - 1);
    });
    expect(anuncio().textContent).toBe(textoAnuncio(2));
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(anuncio().textContent).toBe(textoAnuncio(5));

    // passado o atraso, a troca seguinte volta a ser imediata
    fireEvent.keyDown(regiao(), { key: 'ArrowDown' });
    expect(anuncio().textContent).toBe(textoAnuncio(6));
  });

  it('aria-live: o timer pendente do anuncio e limpo ao desmontar', () => {
    const { unmount } = render(overlay(lista(4)));
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    fireEvent.keyDown(regiao(), { key: 'ArrowDown' });
    fireEvent.keyDown(regiao(), { key: 'ArrowDown' });
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clique numa celula seleciona a linha e atualiza o anuncio', () => {
    render(overlay(lista(4)));
    const celula = dialogo().querySelector<HTMLElement>('tbody tr.fc-row[data-linha="5"]')!.querySelectorAll('td')[4]!;
    fireEvent.click(celula);
    expect(selecionadas()).toEqual(['5']);
    assentar();
    expect(anuncio().textContent).toBe(textoAnuncio(3));
    // clicar na barrinha nao seleciona nada novo
    fireEvent.click(dialogo().querySelector('tr.fc-resumo td')!);
    expect(selecionadas()).toEqual(['5']);
  });

  it('Esc continua fechando (com movimento reduzido fecha na hora)', () => {
    const onFechada = vi.fn();
    render(overlay(lista(3), { onFechada }));
    fireEvent.keyDown(regiao(), { key: 'ArrowDown' });
    expect(onFechada).not.toHaveBeenCalled();
    fireEvent.keyDown(dialogo(), { key: 'Escape' });
    expect(onFechada).toHaveBeenCalledTimes(1);
  });

  it('movimento reduzido: nenhum animate ao trocar a selecao e os numeros ja aparecem com o valor final', async () => {
    const animate = vi.fn();
    protoElemento.animate = animate;
    render(overlay(lista(4)));
    expect(Array.from(dialogo().querySelectorAll('tr.fc-resumo b')).map((b) => b.textContent)).toEqual(['1.000', '300', '1.300', '35']);
    fireEvent.keyDown(regiao(), { key: 'ArrowDown' });
    fireEvent.click(dialogo().querySelector<HTMLElement>('tbody tr.fc-row[data-linha="6"]')!.querySelectorAll('td')[4]!);
    await act(async () => {});
    expect(selecionadas()).toEqual(['6']);
    expect(Array.from(dialogo().querySelectorAll('tr.fc-resumo b')).map((b) => b.textContent)).toEqual(['1.003', '300', '1.303', '35']);
    expect(animate).not.toHaveBeenCalled();
  });
});
