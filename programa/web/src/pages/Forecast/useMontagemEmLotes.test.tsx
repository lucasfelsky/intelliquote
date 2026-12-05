import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { LINHAS_INICIAIS, LINHAS_POR_LOTE } from './forecastTelaCheia';
import { useMontagemEmLotes } from './useMontagemEmLotes';

const lista = (n: number) => Array.from({ length: n }, (_, i) => i);

// requestAnimationFrame controlado: cada `quadro()` roda os pedidos pendentes de uma vez.
let pedidos: Array<{ id: number; cb: FrameRequestCallback }> = [];
let proximo = 1;
function quadro() {
  const atuais = pedidos;
  pedidos = [];
  act(() => {
    for (const p of atuais) p.cb(0);
  });
}

beforeEach(() => {
  pedidos = [];
  proximo = 1;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
    const id = proximo++;
    pedidos.push({ id, cb });
    return id;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    pedidos = pedidos.filter((p) => p.id !== id);
  });
});
afterEach(() => vi.restoreAllMocks());

describe('useMontagemEmLotes', () => {
  it('sem `contido` devolve a lista inteira, a mesma referencia, e nao agenda quadro nenhum', () => {
    const itens = lista(400);
    const { result } = renderHook(() => useMontagemEmLotes(itens, false));
    expect(result.current).toBe(itens);
    expect(pedidos).toHaveLength(0);
  });

  it('contido: monta so as primeiras linhas e completa em lotes por quadro, na ordem, ate a lista inteira', () => {
    const itens = lista(150);
    const { result } = renderHook(() => useMontagemEmLotes(itens, true));
    expect(result.current).toHaveLength(LINHAS_INICIAIS);
    expect(result.current[0]).toBe(0);
    quadro();
    expect(result.current).toHaveLength(LINHAS_INICIAIS + LINHAS_POR_LOTE);
    for (let i = 0; i < 10; i++) quadro();
    expect(result.current).toHaveLength(150);
    expect(result.current).toEqual(itens);
    // terminou: nada mais agendado e a lista volta a ser a original (filtros novos mostram tudo na hora)
    quadro();
    expect(pedidos).toHaveLength(0);
    expect(result.current).toBe(itens);
  });

  it('pausado nao avanca; ao despausar continua de onde parou', () => {
    const itens = lista(150);
    const { result, rerender } = renderHook(({ pausado }) => useMontagemEmLotes(itens, true, pausado), { initialProps: { pausado: true } });
    expect(pedidos).toHaveLength(0);
    expect(result.current).toHaveLength(LINHAS_INICIAIS);
    rerender({ pausado: false });
    quadro();
    expect(result.current).toHaveLength(LINHAS_INICIAIS + LINHAS_POR_LOTE);
  });

  it('lista menor que o lote inicial: devolve tudo e para', () => {
    const itens = lista(5);
    const { result } = renderHook(() => useMontagemEmLotes(itens, true));
    expect(result.current).toHaveLength(5);
    quadro();
    expect(pedidos).toHaveLength(0);
  });

  it('ligar `contido` de novo volta ao lote inicial na mesma renderizacao (nunca um quadro com tudo montado)', () => {
    const itens = lista(150);
    const { result, rerender } = renderHook(({ contido }) => useMontagemEmLotes(itens, contido, false, 10), { initialProps: { contido: false } });
    expect(result.current).toHaveLength(150);
    rerender({ contido: true });
    expect(result.current).toHaveLength(10);
    quadro();
    expect(result.current).toHaveLength(10 + LINHAS_POR_LOTE);
  });
  it('beforeprint completa a lista na hora, mesmo pausado, e o limite nao volta depois (afterprint)', () => {
    const itens = lista(150);
    const { result } = renderHook(() => useMontagemEmLotes(itens, true, true));
    expect(result.current).toHaveLength(LINHAS_INICIAIS);
    act(() => {
      window.dispatchEvent(new Event('beforeprint'));
    });
    expect(result.current).toBe(itens);
    act(() => {
      window.dispatchEvent(new Event('afterprint'));
    });
    expect(result.current).toBe(itens);
  });

  it('desmontar remove o ouvinte de beforeprint', () => {
    const remover = vi.spyOn(window, 'removeEventListener');
    const { unmount } = renderHook(() => useMontagemEmLotes(lista(150), true));
    unmount();
    expect(remover).toHaveBeenCalledWith('beforeprint', expect.any(Function));
  });

  it('desligar `contido` com a lista incompleta completa na hora, mesmo pausado', () => {
    const itens = lista(150);
    const { result, rerender } = renderHook(({ contido }) => useMontagemEmLotes(itens, contido, true), { initialProps: { contido: true } });
    expect(result.current).toHaveLength(LINHAS_INICIAIS);
    rerender({ contido: false });
    expect(result.current).toBe(itens);
  });
});
