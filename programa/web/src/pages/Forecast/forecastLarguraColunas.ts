// Largura medida das colunas da tela cheia (funcoes puras; o medidor real usa canvas). Nenhum numero pode ficar cortado:
// cada coluna numerica ganha a largura do maior texto que ela pode mostrar (todas as linhas do snapshot + o total de cada grupo).
import type { ForecastLinha } from '@/services/forecast';
import type { ColunaPainel } from './forecastPainel';
import { limiteDoTotal } from './forecastTotalGrupo';
import { LARGURA_N_COMPACTA } from './forecastTelaCheia';

export interface FonteMedida {
  px: number;
  peso: number;
}

/** Largura em px do texto na fonte dada. */
export type Medidor = (texto: string, fonte: FonteMedida) => number;

/** Peso padrao da celula (o hook le o peso real da celula na pagina: no app, 500). */
const PESO_CELULA_PADRAO = 400;
/** A linha de TOTAL do grupo e escrita em negrito (800): a cota superior mede nesse peso. */
const FONTE_TOTAL: FonteMedida = { px: 12, peso: 800 };
const FONTE_CABECALHO: FonteMedida = { px: 10.5, peso: 700 };
/** Tamanho (px) do texto do Nº; o peso e o da celula (`pesoCelula`). */
const PX_N = 11;

/** `letter-spacing` do cabecalho (px por caractere). */
const ESPACO_ENTRE_LETRAS_CABECALHO = 0.3;
/** Folga multiplicativa (o canvas nao aplica `tabular-nums`/kerning exatamente como o navegador na tabela). */
const FOLGA_RELATIVA = 1.04;
/** Padding horizontal da celula (6 + 6) e folga fixa. */
const PADDING_CELULA = 12;
const FOLGA_FIXA = 4;
/** A borda esquerda da divisa de grupo. */
const BORDA_DIVISA = 3;
/** Padding horizontal do Nº (8 + 8). */
const PADDING_N = 16;
/** Pilula de falta (AN) e botao editavel (ANALISE): padding/borda internos que somam ao texto. */
const EXTRA_POR_ID: Readonly<Record<string, number>> = { AN: 14, analiseForecast: 14 };

/** Divisa de grupo: a coluna cujo grupo difere do da coluna anterior (igual ao `inicios` da grade). */
export function divisasDasColunas(colunas: readonly ColunaPainel[]): boolean[] {
  return colunas.map((c, i) => i > 0 && colunas[i - 1]?.grupo !== c.grupo);
}

export interface EntradaMedicao {
  colunas: readonly ColunaPainel[];
  /** TODAS as linhas do snapshot (nao so as visiveis): a largura nao muda ao trocar chip/filtro/busca. */
  linhas: readonly ForecastLinha[];
  /** Por coluna: abre divisa de grupo (3 px a mais). Ausente = calculado das proprias colunas. */
  divisas?: readonly boolean[];
  medir: Medidor;
  /** Medidor do cabecalho quando a familia de fonte dele difere da da celula (no app as duas sao mono). Ausente = `medir`. */
  medirCabecalho?: Medidor;
  /** Peso (font-weight) real da celula numerica. Padrao 400. */
  pesoCelula?: number;
}

export interface LargurasMedidas {
  /** Largura (px) por id de coluna medida; so as numericas (nao `esquerda`, nao flexivel). */
  porId: Record<string, number>;
  /** Largura (px) da coluna Nº. */
  larguraN: number;
}

/** Colunas que mantem a largura estatica: de texto (esquerda) e a flexivel (OBS.). */
function medivel(coluna: ColunaPainel): boolean {
  return !coluna.esquerda && !coluna.larguraFlexivel && coluna.id !== 'obs';
}

export function medirLarguras({ colunas, linhas, divisas, medir, medirCabecalho = medir, pesoCelula = PESO_CELULA_PADRAO }: EntradaMedicao): LargurasMedidas {
  const inicios = divisas ?? divisasDasColunas(colunas);
  const fonteCelula: FonteMedida = { px: 12, peso: pesoCelula };
  const porId: Record<string, number> = {};
  colunas.forEach((coluna, i) => {
    if (!medivel(coluna)) return;
    const cabecalho = coluna.rotuloCurto ?? coluna.rotulo;
    let maior = medirCabecalho(cabecalho, FONTE_CABECALHO) + ESPACO_ENTRE_LETRAS_CABECALHO * cabecalho.length;
    for (const linha of linhas) {
      const texto = coluna.texto(linha);
      if (texto !== '') maior = Math.max(maior, medir(texto, fonteCelula));
    }
    for (const texto of limiteDoTotal(coluna, linhas)) maior = Math.max(maior, medir(texto, FONTE_TOTAL));
    const extra = EXTRA_POR_ID[coluna.id] ?? 0;
    const largura = maior * FOLGA_RELATIVA + PADDING_CELULA + FOLGA_FIXA + (inicios[i] ? BORDA_DIVISA : 0) + extra;
    porId[coluna.id] = Math.ceil(Math.max(coluna.largura, largura));
  });

  let maiorN = medirCabecalho('Nº', FONTE_CABECALHO) + PADDING_N;
  const vistos = new Set<string>();
  for (const linha of linhas) {
    if (linha.n === null || linha.n === undefined) continue;
    const texto = String(linha.n);
    if (vistos.has(texto)) continue;
    vistos.add(texto);
    maiorN = Math.max(maiorN, medir(texto, { px: PX_N, peso: pesoCelula }) + PADDING_N);
  }
  return { porId, larguraN: Math.ceil(Math.max(LARGURA_N_COMPACTA, maiorN)) };
}

/**
 * Medidor por canvas (OffscreenCanvas) com cache por (fonte, texto). Sem `OffscreenCanvas` (jsdom) ou sem contexto 2D: nulo
 * (a grade segue com as larguras estaticas).
 */
export function criarMedidorCanvas(fontFamily: string): Medidor | null {
  if (typeof OffscreenCanvas === 'undefined') return null;
  let ctx: OffscreenCanvasRenderingContext2D | null = null;
  try {
    ctx = new OffscreenCanvas(1, 1).getContext('2d');
  } catch {
    return null;
  }
  if (!ctx) return null;
  const contexto = ctx;
  const cache = new Map<string, number>();
  let fonteAtual = '';
  return (texto, fonte) => {
    const chave = `${fonte.peso} ${fonte.px}|${texto}`;
    const guardado = cache.get(chave);
    if (guardado !== undefined) return guardado;
    const css = `${fonte.peso} ${fonte.px}px ${fontFamily}`;
    if (css !== fonteAtual) {
      contexto.font = css;
      fonteAtual = css;
    }
    const largura = contexto.measureText(texto).width;
    cache.set(chave, largura);
    return largura;
  };
}
