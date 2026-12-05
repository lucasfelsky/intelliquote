import { useCallback, useRef } from 'react';
// Entrada em cascata dos blocos de topo ao trocar entre "Painel" e "Relatório de compras" (CSS: `.fcab-entra` em globals.css).
// A classe vem no markup do cartão novo e sai pouco depois do fim da animação (80 ms de base + 5 x 70 ms + 420 ms = 850 ms). Sem ela, nada do
// que for inserido no cartão (filtrar, buscar, editar, remontar a grade ao sair da tela cheia) dispara a entrada de novo.
export const CLASSE_ENTRADA = 'fcab-entra';
export const TEMPO_DA_ENTRADA_MS = 1200;

/** Retira a classe de entrada depois do tempo da cascata; devolve o cancelamento. */
export function agendarFimDaEntrada(el: HTMLElement | null): () => void {
  if (!el) return () => undefined;
  const timer = window.setTimeout(() => el.classList.remove(CLASSE_ENTRADA), TEMPO_DA_ENTRADA_MS);
  return () => window.clearTimeout(timer);
}

/** Ref de callback com identidade fixa: agenda o fim da entrada quando o elemento entra no DOM e cancela o timer ao receber null (desmonte). */
export function useRefDaEntradaEmCascata(): (el: HTMLElement | null) => void {
  const cancelar = useRef<() => void>(() => undefined);
  return useCallback((el: HTMLElement | null) => {
    cancelar.current();
    cancelar.current = agendarFimDaEntrada(el);
  }, []);
}
