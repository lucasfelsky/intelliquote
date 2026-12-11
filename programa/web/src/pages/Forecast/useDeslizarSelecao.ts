import { useLayoutEffect, useRef, type RefObject } from 'react';
import { DESLIZE_MAXIMO_PX, DURACAO_DESLIZE_MS } from './forecastTelaCheia';

// Linha selecionada da tela cheia: ao trocar a selecao por clique ou seta, a linha nova que SOBE (a barrinha de cima saiu do fluxo) desliza
// do lugar antigo ate o novo (FLIP com WAAPI: sem variavel CSS nova, sem `transition`) e, com as setas, a rolagem mantem a selecao a vista.
// So efeitos de layout, sem estado: nao causa render. Filtro e abertura nunca animam (`seq` so muda por acao do usuario).

const CURVA_DESLIZE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

interface Entrada {
  refRolagem: RefObject<HTMLDivElement>;
  /** `linha.linha` da selecionada; nulo = nenhuma. */
  linhaSelecionada: number | null;
  /** Indice dela na lista da grade (-1 = nao esta). */
  indice: number;
  /** Incrementa so por acao do usuario. */
  seq: number;
  /** Seta: rola ate a selecao ficar a vista (clique: nao rola). */
  rolar: boolean;
  /** Movimento permitido e `animate` disponivel. */
  animar: boolean;
  rolarAteIndice: (indice: number) => void;
}

export function useDeslizarSelecao({ refRolagem, linhaSelecionada, indice, seq, rolar, animar, rolarAteIndice }: Entrada): void {
  const anterior = useRef({ indice, seq, altura: 0, linha: linhaSelecionada });
  useLayoutEffect(() => {
    const el = refRolagem.current;
    const antes = anterior.current;
    if (el && seq !== antes.seq) {
      // Clique (sem rolagem de seta): a linha clicada ja esta a vista, mas a barrinha logo abaixo pode ficar cortada no fim da lista;
      // rola so o que falta para ela caber (antes do deslize, que desloca a `tr` com `transform` e falsearia a medida).
      if (!rolar && linhaSelecionada !== null) {
        const barra = el.querySelector<HTMLElement>('tbody > tr.fc-resumo');
        if (barra) {
          const falta = barra.getBoundingClientRect().bottom - (el.getBoundingClientRect().top + el.clientTop + el.clientHeight);
          if (falta > 0) el.scrollTop += falta;
        }
      }
      // Indice novo maior: a barra antiga (acima) saiu e a linha nova subiu a altura dela; indice menor: a linha nao se moveu.
      if (animar && linhaSelecionada !== null && indice > antes.indice && antes.indice >= 0 && antes.altura > 0 && antes.altura <= DESLIZE_MAXIMO_PX) {
        const alvos = [
          el.querySelector<HTMLElement>(`tbody > tr.fc-row[data-linha="${linhaSelecionada}"]`),
          el.querySelector<HTMLElement>('tbody > tr.fc-resumo'),
        ];
        for (const alvo of alvos) {
          if (alvo && typeof alvo.animate === 'function') {
            alvo.animate([{ transform: `translateY(${antes.altura}px)` }, { transform: 'none' }], { duration: DURACAO_DESLIZE_MS, easing: CURVA_DESLIZE });
          }
        }
      }
      if (rolar && indice >= 0) rolarAteIndice(indice);
    } else if (el && indice >= 0 && (linhaSelecionada !== antes.linha || indice !== antes.indice)) {
      // Filtro/busca mudou a lista (sem acao do usuario na selecao): a selecao que ficou (ou voltou, ao limpar o filtro) pode estar fora da janela
      // virtual com o scroller onde estava; rola o minimo para ela aparecer, sem deslize.
      rolarAteIndice(indice);
    }
    antes.linha = linhaSelecionada;
    antes.indice = indice;
    antes.seq = seq;
    antes.altura = el?.querySelector<HTMLElement>('tbody > tr.fc-resumo')?.offsetHeight ?? 0;
  });
}
