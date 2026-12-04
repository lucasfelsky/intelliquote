// Relatorio de compras: secao "Fora da lista de compra com analise forecast". Puro (sem React, sem HTTP).
// Une as decisoes da quinzena (quantidade fechada no Painel) com os candidatos a cotacao e, para os itens que o backend
// nao aceita como candidato, com `analiseSemCotacao`. So entra decisao de item que NAO esta na lista de compra do relatorio
// (`grupos[].itens`); o item da lista tem a decisao na propria linha. Uma linha por `productId`.
import type { ForecastGrupoRelatorio, ForecastItemRelatorio } from '@/services/forecast';
import type { ForecastCandidatos, ForecastMotivoAnaliseSemCotacao } from '@/services/forecastCotacaoLote';
import type { ForecastDecisao } from '@/services/forecastDecisoes';
import { etiquetaDoCandidato } from './forecastCriarCotacaoRegras';
import { casaBuscaRelatorio } from './forecastRelatorioBusca';

export interface LinhaAnaliseForaDaLista {
  productId: number;
  item: string;
  codigos: string[];
  /** Vazio = item sem fonte (bloco "Sem fonte"). */
  fonte: string;
  /** Quantidade fechada (analise forecast), em kg. */
  kg: number;
  /** true = candidato a cotacao (entra na fila de cotar). */
  cotavel: boolean;
  /** Motivo exibido: a etiqueta do candidato ou o porque de nao entrar na cotacao. */
  rotulo: string;
}

export interface FonteAnaliseForaDaLista {
  /** Nome exibido; "Sem fonte" para o bloco dos itens sem fonte. */
  titulo: string;
  semFonte: boolean;
  linhas: LinhaAnaliseForaDaLista[];
}

export const TITULO_SEM_FONTE = 'Sem fonte';

export const ROTULO_SEM_COTACAO: Record<ForecastMotivoAnaliseSemCotacao, string> = {
  'sem-fonte': 'Não dá para cotar: sem fonte',
  'sem-vinculo-catalogo': 'Não dá para cotar: sem código vinculado ao catálogo',
  'membro-de-grupo': 'Comprado pela linha do grupo',
  'quantidade-zero': 'Quantidade 0: não entra na cotação',
};

const compararTexto = (a: string, b: string) => a.localeCompare(b, 'pt-BR');
const chaveDaFonte = (fonte: string) => fonte.trim().toUpperCase();

/**
 * Linhas da secao: uma por decisao cujo `productId` nao esta na lista de compra. Sem `candidatos` (ainda nao carregou ou
 * falhou) nao ha como nomear nem classificar o item: devolve vazio. Decisao apagada nao entra (o mapa e a fonte de verdade).
 */
export function linhasAnaliseForaDaLista(
  grupos: ReadonlyArray<Pick<ForecastGrupoRelatorio, 'itens'>>,
  mapaDecisoes: ReadonlyMap<number, ForecastDecisao>,
  candidatos: ForecastCandidatos | undefined,
): LinhaAnaliseForaDaLista[] {
  if (!candidatos) return [];
  const naLista = new Set(
    grupos.flatMap((g) => g.itens.flatMap((i: ForecastItemRelatorio) => (i.productId != null ? [i.productId] : []))),
  );
  const candidatoPorProduto = new Map(
    candidatos.fontes.flatMap((f) => f.itens.map((c) => [c.productId, c] as const)),
  );
  const semCotacaoPorProduto = new Map((candidatos.analiseSemCotacao ?? []).map((a) => [a.productId, a] as const));

  const linhas: LinhaAnaliseForaDaLista[] = [];
  for (const [productId, decisao] of mapaDecisoes) {
    if (naLista.has(productId)) continue;
    const candidato = candidatoPorProduto.get(productId);
    if (candidato) {
      linhas.push({
        productId,
        item: candidato.item,
        codigos: candidato.codigos,
        fonte: candidato.fonte.trim(),
        kg: decisao.quantidadeKg,
        cotavel: true,
        rotulo: etiquetaDoCandidato(candidato),
      });
      continue;
    }
    const semCotacao = semCotacaoPorProduto.get(productId);
    linhas.push({
      productId,
      item: semCotacao?.item ?? `Produto #${productId}`,
      codigos: semCotacao?.codigos ?? [],
      fonte: semCotacao?.fonte.trim() ?? '',
      kg: decisao.quantidadeKg,
      cotavel: false,
      // Sem dado do backend (item fora da resposta): sem fonte e sem como cotar.
      rotulo: ROTULO_SEM_COTACAO[semCotacao?.motivo ?? 'sem-fonte'],
    });
  }
  return linhas;
}

/** Agrupa por fonte (ordem pt-BR, "Sem fonte" por ultimo), itens por nome; `termo` filtra por nome ou codigo (busca do relatorio). */
export function agruparAnaliseForaDaLista(linhas: LinhaAnaliseForaDaLista[], termo = ''): FonteAnaliseForaDaLista[] {
  const porFonte = new Map<string, FonteAnaliseForaDaLista>();
  for (const l of linhas) {
    if (!casaBuscaRelatorio(l, termo)) continue;
    const semFonte = l.fonte === '';
    const chave = semFonte ? '' : chaveDaFonte(l.fonte);
    const atual = porFonte.get(chave);
    if (atual) atual.linhas.push(l);
    else porFonte.set(chave, { titulo: semFonte ? TITULO_SEM_FONTE : l.fonte, semFonte, linhas: [l] });
  }
  return [...porFonte.values()]
    .map((f) => ({ ...f, linhas: [...f.linhas].sort((a, b) => compararTexto(a.item, b.item) || a.productId - b.productId) }))
    .sort((a, b) => Number(a.semFonte) - Number(b.semFonte) || compararTexto(a.titulo, b.titulo));
}
