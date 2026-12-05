/**
 * Janela virtual de linhas da grade do Forecast: so as linhas perto da area visivel existem no DOM; o resto vira `<tr>` espacadoras.
 * Funcoes puras (sem DOM). O hook `useJanelaDeLinhas` mede o scroller e o `ForecastGrid` desenha os trechos.
 * Limitacao aceita: o Ctrl+F do navegador so acha as linhas montadas (perto da area visivel). A busca do Painel e a da tela cheia
 * ("Produto, codigo ou fonte") filtram TODAS as linhas, e a contagem "N de M produtos" nao muda.
 */

/** Rollback: `false` volta a montar todas as linhas (exatamente o caminho de antes da janela). */
export const JANELA_VIRTUAL_LIGADA = true;

/** Linhas extras montadas acima e abaixo da area visivel. */
export const SOBRA_LINHAS = 8;

/** Linhas montadas no 1o render, antes de existir medida. */
export const LINHAS_PRIMEIRO_RENDER = 40;

/** Altura estimada de uma linha (px, com a borda): so vale no 1o render; depois a altura real e medida. */
export const ALTURA_ESTIMADA = { normal: 49, compacta: 35 } as const;

/** Abaixo disto a altura da linha varia (o item quebra em varias linhas): a janela fica desligada e tudo e montado. */
export const CONSULTA_SEM_JANELA = '(max-width: 480px)';

/** `espaco`: `qtd` `<tr>` espacadoras (a 1a leva a altura de `linhas` linhas; a 2a, quando houver, 0) | `linhas`: linhas [de, ate) montadas. */
export type Trecho = { tipo: 'espaco'; linhas: number; qtd: 1 | 2 } | { tipo: 'linhas'; de: number; ate: number };

export interface EntradaJanela {
  /** `scrollTop` do scroller (px visuais). */
  scrollTop: number;
  /** `clientHeight` do scroller. */
  alturaVisivel: number;
  /** Altura do `thead` (px visuais). */
  alturaCabecalho: number;
  /** Altura de uma linha (px visuais, ja com a borda). */
  passo: number;
  total: number;
  sobra: number;
  /** Indice absoluto da linha que precisa ficar montada mesmo fora da janela (foco em edicao); `null` = nenhuma. */
  fixada: number | null;
}

export interface Janela {
  inicio: number;
  fim: number;
  trechos: Trecho[];
}

const limitar = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/**
 * Sequencia de trechos para a janela [inicio, fim) (mais a linha fixada, se estiver fora). A soma `espacos + linhas montadas` e sempre `total`.
 * Paridade da zebra (`.fc-row:nth-child(even)` conta todos os irmaos): antes de cada bloco montado depois de um vao, 1 ou 2 espacadoras fazem
 * a linha de indice absoluto `k` ficar na posicao `k + 1` entre os irmaos (mesma paridade de quando todas estao montadas).
 */
export function trechosDaJanela(inicio: number, fim: number, total: number, fixada: number | null): Trecho[] {
  if (total <= 0) return [];
  const blocos: Array<[number, number]> = [];
  const ini = limitar(inicio, 0, total);
  const fi = limitar(fim, ini, total);
  const emJanela = fixada !== null && fixada >= ini && fixada < fi;
  if (fixada !== null && fixada >= 0 && fixada < total && !emJanela && fi > ini) {
    if (fixada < ini) blocos.push([fixada, fixada + 1], [ini, fi]);
    else blocos.push([ini, fi], [fixada, fixada + 1]);
  } else if (fi > ini) {
    blocos.push([ini, fi]);
  } else if (fixada !== null && fixada >= 0 && fixada < total) {
    blocos.push([fixada, fixada + 1]);
  }
  // Blocos que se tocam viram um so.
  const unidos: Array<[number, number]> = [];
  for (const b of blocos) {
    const ultimo = unidos[unidos.length - 1];
    if (ultimo && ultimo[1] >= b[0]) ultimo[1] = Math.max(ultimo[1], b[1]);
    else unidos.push([b[0], b[1]]);
  }
  const trechos: Trecho[] = [];
  let irmaos = 0; // <tr> ja emitidas no tbody (linhas montadas + espacadoras)
  let cursor = 0; // proximo indice absoluto ainda nao coberto
  for (const [de, ate] of unidos) {
    const vao = de - cursor;
    if (vao > 0) {
      const qtd: 1 | 2 = (de - irmaos) % 2 === 0 ? 2 : 1;
      trechos.push({ tipo: 'espaco', linhas: vao, qtd });
      irmaos += qtd;
    }
    trechos.push({ tipo: 'linhas', de, ate });
    irmaos += ate - de;
    cursor = ate;
  }
  if (cursor < total) trechos.push({ tipo: 'espaco', linhas: total - cursor, qtd: 1 });
  return trechos;
}

/**
 * Janela de linhas a montar para o `scrollTop` dado. Sem medida (`passo` ou `alturaVisivel` <= 0: jsdom, `display: none`) devolve a lista inteira.
 * Coordenadas do scroller: o cabecalho ocupa [0, alturaCabecalho) e a linha `k` ocupa [cab + k*passo, cab + (k+1)*passo).
 */
export function calcularJanela({ scrollTop, alturaVisivel, alturaCabecalho, passo, total, sobra, fixada }: EntradaJanela): Janela {
  if (total <= 0) return { inicio: 0, fim: 0, trechos: [] };
  if (!(passo > 0) || !(alturaVisivel > 0)) {
    return { inicio: 0, fim: total, trechos: [{ tipo: 'linhas', de: 0, ate: total }] };
  }
  let inicio = limitar(Math.floor((scrollTop - alturaCabecalho) / passo) - sobra, 0, total);
  let fim = limitar(Math.ceil((scrollTop + alturaVisivel - alturaCabecalho) / passo) + sobra, 0, total);
  if (fim <= inicio) {
    // scrollTop antigo maior que o conteudo (a lista encolheu): janela no fim da lista.
    const quantas = Math.ceil(alturaVisivel / passo) + 2 * sobra;
    inicio = Math.max(0, total - quantas);
    fim = total;
  }
  return { inicio, fim, trechos: trechosDaJanela(inicio, fim, total, fixada) };
}
