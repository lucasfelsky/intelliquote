// Busca de item no relatório de compras do Forecast: por nome do item ou código DBCorp.
// Puro. Fica fora de forecastRelatorioUrgencia.ts porque aquele arquivo só pode ter `import type`
// (o teste de backend o importa para provar a paridade de textos entre tela e XLSX).
import type { ForecastItemRelatorio } from '@/services/forecast';
import { normalizarBusca } from './forecastPainel';

/** Parâmetro da URL com o termo da busca do relatório (o `busca` é do Painel). */
export const PARAM_BUSCA_COMPRAS = 'buscaCompras';

/**
 * Parâmetro da URL com a escolha explícita do filtro "Só com análise forecast" do relatório: '1' = ligado à força,
 * '0' = desligado à força, ausente = padrão (ligado quando há item com análise). O `analise` é do Painel.
 */
export const PARAM_ANALISE_COMPRAS = 'analiseCompras';

/** Sem acento, sem caixa, trecho em qualquer posição do nome ou de um dos códigos. Termo vazio casa tudo. */
export function casaBuscaRelatorio(item: Pick<ForecastItemRelatorio, 'item' | 'codigos'>, termo: string): boolean {
  const alvo = normalizarBusca(termo);
  if (alvo === '') return true;
  return normalizarBusca(item.item).includes(alvo) || item.codigos.some((c) => normalizarBusca(c).includes(alvo));
}

/** Mensagem do estado vazio quando a busca é a causa de não haver item. */
export function textoSemResultadoBusca(termo: string, comOutrosFiltros: boolean): string {
  return `Nenhum item casa com a busca “${termo.trim()}”${comOutrosFiltros ? ' com os filtros atuais' : ''}.`;
}
