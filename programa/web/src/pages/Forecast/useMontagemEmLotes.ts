import { useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { LINHAS_INICIAIS, LINHAS_POR_LOTE } from './forecastTelaCheia';

/**
 * Monta uma lista grande aos poucos: com `contido` ligado so as primeiras linhas existem; o resto entra em lotes, um por quadro
 * (`requestAnimationFrame`), enquanto `pausado` estiver desligado. Montar as ~400 linhas da grade de uma vez (style + layout de ~10 mil
 * celulas) travava a abertura e a saida da tela cheia. Desligado (`contido` falso desde o inicio), devolve a lista inteira.
 * Ligar `contido` de novo volta ao lote inicial na mesma renderizacao (sem um quadro com tudo montado); desligar com a lista incompleta
 * completa na hora (nao depende de `pausado`). Antes de imprimir (`beforeprint`) a lista completa de forma sincrona: o papel nunca sai com a
 * grade cortada, e o limite nao volta no `afterprint`. Nunca altera a ordem nem a contagem final.
 */
export function useMontagemEmLotes<T>(itens: T[], contido: boolean, pausado = false, inicial = LINHAS_INICIAIS): T[] {
  const [limite, setLimite] = useState(contido ? inicial : Infinity);
  const [contidoAntes, setContidoAntes] = useState(contido);
  if (contidoAntes !== contido) {
    // derivado na renderizacao: sem isso o 1o quadro depois de ligar `contido` montaria tudo
    setContidoAntes(contido);
    setLimite(contido ? inicial : Infinity);
  }
  useEffect(() => {
    const completar = () => flushSync(() => setLimite(Infinity));
    window.addEventListener('beforeprint', completar);
    return () => window.removeEventListener('beforeprint', completar);
  }, []);
  useEffect(() => {
    if (limite === Infinity || pausado) return undefined;
    if (limite >= itens.length) {
      setLimite(Infinity);
      return undefined;
    }
    const quadro = window.requestAnimationFrame(() => setLimite((atual) => atual + LINHAS_POR_LOTE));
    return () => window.cancelAnimationFrame(quadro);
  }, [limite, pausado, itens.length]);
  return useMemo(() => (limite >= itens.length ? itens : itens.slice(0, limite)), [itens, limite]);
}
