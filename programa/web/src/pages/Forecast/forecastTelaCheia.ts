// Funcoes puras da tela cheia do Forecast (sem React, sem Date local).
// Datas sao manipuladas so pelo texto AAAA-MM-DD: new Date(...) / toISOString() mostram o dia anterior em BRT.
// Larguras, rotulos curtos e tempos copiados do mock-up aprovado (mockups/forecast-tela-cheia/index.html).
import type { ForecastLinha } from '@/services/forecast';
import type { ColunaPainel } from './forecastPainel';

/** Largura da coluna Nº na grade compacta (px). */
export const LARGURA_N_COMPACTA = 30;
/** Largura minima da coluna OBS. (a unica flexivel): conta na largura minima da grade. */
export const OBS_MIN_COMPACTA = 120;
/** A partir desta largura de janela o ITENS e a FONTE ganham espaco (mock: @media min-width 1700px). */
export const CONSULTA_TELA_LARGA = '(min-width: 1700px)';

/** Entrada/saida do circulo (mock: transition clip-path .62s). */
export const DURACAO_ENTRADA_MS = 620;
/** A pilula "Todas as N colunas na tela" aparece 900 ms depois de abrir e some depois de 3,4 s. */
export const ATRASO_PILULA_MS = 900;
export const DURACAO_PILULA_MS = 3400;
/** A classe de cascata das linhas sai depois de 2,2 s (mock: rodar()). */
export const DURACAO_CASCATA_MS = 2200;
/** Entrada animada: so as primeiras linhas montam com o circulo; o resto chega em lotes (por quadro) depois que o circulo termina. */
export const LINHAS_INICIAIS = 40;
/** Quantas linhas, do topo, entram em cascata (a cascata limita o atraso em 22 passos; as demais ficam fora da janela). */
export const LINHAS_ANIMADAS = 30;
/** Grade da pagina ao sair da tela cheia: so cabem ~12 linhas na area rolavel; o resto entra em lotes. */
export const LINHAS_INICIAIS_PAGINA = 24;
export const LINHAS_POR_LOTE = 40;

/** Largura do ITENS na grade compacta: 156 px; 240 px em tela larga. */
export function larguraItemCompacta(largo: boolean): number {
  return largo ? 240 : 156;
}

const LARGURA_POR_ID: Readonly<Record<string, number>> = {
  h0: 46,
  h1: 46,
  h2: 46,
  h3: 46,
  h4: 46,
  O: 46,
  P: 52,
  Q: 50,
  R: 50,
  T: 54,
  U: 52,
  V: 46,
  W: 46,
  X: 46,
  Y: 46,
  Z: 46,
  AA: 48,
  AC: 46,
  AD: 46,
  AE: 46,
  AF: 46,
  AN: 60,
  analiseForecast: 104,
  AP: 52,
  precoFixo: 56,
  // EMB.1-7 nao esta no mock (so aparece com "colunas ocultas").
  cod: 120,
};

/** Copias das colunas com a largura da grade compacta; `obs` vira a coluna flexivel. Id desconhecido mantem a largura. */
export function colunasCompactas(
  colunas: readonly ColunaPainel[],
  baseDate: string,
  opcoes: { largo: boolean },
): ColunaPainel[] {
  return colunas.map((coluna) => {
    const { curto, longo } = rotulosCompactos(coluna.id, coluna.rotulo, baseDate);
    const comRotulos = { ...coluna, rotuloCurto: curto, rotuloLongo: longo };
    if (coluna.id === 'obs') return { ...comRotulos, largura: OBS_MIN_COMPACTA, larguraFlexivel: true };
    if (coluna.id === 'fonte') return { ...comRotulos, largura: opcoes.largo ? 116 : 84 };
    const largura = LARGURA_POR_ID[coluna.id];
    return largura === undefined ? comRotulos : { ...comRotulos, largura };
  });
}

const MES_ABREV = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'] as const;

/** AAAA-MM-DD (ou ISO completo) -> [ano, mes 0-11]; nulo se o texto nao for uma data. */
function anoEMes(baseDate: string): [number, number] | null {
  const m = /^(\d{4})-(\d{2})-\d{2}/.exec(baseDate);
  if (!m) return null;
  const mes = Number(m[2]) - 1;
  return mes >= 0 && mes <= 11 ? [Number(m[1]), mes] : null;
}

/** Mes `deslocamento` meses depois da data base: `mmm/aa` (curto) e `mmm/aaaa` (longo). */
function mesDeslocado(baseDate: string, deslocamento: number): { curto: string; longo: string } | null {
  const base = anoEMes(baseDate);
  if (!base) return null;
  const total = base[0] * 12 + base[1] + deslocamento;
  const ano = Math.floor(total / 12);
  const abrev = MES_ABREV[total % 12];
  return { curto: `${abrev}/${String(ano).slice(-2)}`, longo: `${abrev}/${ano}` };
}

/** Deslocamento (em meses, a partir da data base) da coluna de mes; nulo se a coluna nao e de mes. */
function deslocamentoDoMes(id: string): number | null {
  const historico = /^h([0-4])$/.exec(id);
  if (historico) return Number(historico[1]) - 6;
  const fixos: Readonly<Record<string, number>> = {
    O: -1,
    P: 0,
    V: 0,
    W: 1,
    X: 2,
    Y: 3,
    Z: 4,
    AC: 0,
    AD: 1,
    AE: 2,
    AF: 3,
  };
  return fixos[id] ?? null;
}

const ROTULOS_FIXOS: Readonly<Record<string, { curto: string; longo: string }>> = {
  T: { curto: 'SEGUR.', longo: 'SEGURANÇA' },
  analiseForecast: { curto: 'ANÁLISE', longo: 'ANÁLISE FORECAST' },
  precoFixo: { curto: 'P. FIXO', longo: 'PREÇO FIXO' },
};

/**
 * Rotulo curto (visivel) e longo (leitor de tela e `title`) do cabecalho na grade compacta. Os meses vem da data base
 * (no app o rotulo real e so `MM`); data base invalida: o proprio rotulo, sem o ` (ATUAL)`.
 */
export function rotulosCompactos(id: string, rotulo: string, baseDate: string): { curto: string; longo: string } {
  const fixo = ROTULOS_FIXOS[id];
  if (fixo) return fixo;
  const deslocamento = deslocamentoDoMes(id);
  if (deslocamento === null) return { curto: rotulo, longo: rotulo };
  const mes = mesDeslocado(baseDate, deslocamento);
  if (!mes) {
    const semAtual = rotulo.replace(' (ATUAL)', '');
    return { curto: semAtual, longo: semAtual };
  }
  return { curto: mes.curto, longo: id === 'P' ? `${mes.longo} (atual)` : mes.longo };
}

/** Colunas que a tela cheia NAO mostra: FONTE e PREÇO FIXO (a busca por fonte segue valendo) e o 5º mês de chegada (Z). */
const IDS_FORA_DA_TELA_CHEIA: ReadonlySet<string> = new Set(['fonte', 'precoFixo', 'Z']);

/** Colunas da tela cheia: sem FONTE, PREÇO FIXO e o 5º mês de chegada (a tela normal segue com todas). */
export function colunasDaTelaCheia(colunas: readonly ColunaPainel[]): ColunaPainel[] {
  return colunas.filter((c) => !IDS_FORA_DA_TELA_CHEIA.has(c.id));
}

/** Copias das colunas com a largura medida (`porId`); nunca abaixo da largura atual; id ausente mantem a coluna. */
export function aplicarLarguras(colunas: readonly ColunaPainel[], porId: Readonly<Record<string, number>> | null): ColunaPainel[] {
  if (!porId) return [...colunas];
  return colunas.map((coluna) => {
    const medida = porId[coluna.id];
    return medida === undefined || medida <= coluna.largura ? coluna : { ...coluna, largura: medida };
  });
}

/** Largura natural minima da grade: Nº + ITENS + soma das colunas (a OBS. conta `OBS_MIN_COMPACTA`). `larguraN` medida substitui os 30 px. */
export function larguraMinimaDaGrade(
  colunas: readonly ColunaPainel[],
  opcoes: { largo: boolean; larguraN?: number },
): number {
  return (
    (opcoes.larguraN ?? LARGURA_N_COMPACTA) + larguraItemCompacta(opcoes.largo) + colunas.reduce((soma, c) => soma + c.largura, 0)
  );
}

/** Escala (zoom) que faz a grade caber na largura disponivel; sem piso, como o mock. Sem medida ou sobrando espaco: 1. */
export function escalaDaGrade(larguraMinima: number, larguraDisponivel: number): number {
  if (larguraDisponivel <= 0 || larguraDisponivel >= larguraMinima) return 1;
  return larguraDisponivel / larguraMinima;
}

export function textoDaEscala(escala: number): string {
  return `Escala ${Math.round(escala * 100)}%`;
}

/** O indicador "Escala NN%" so aparece quando a grade foi de fato reduzida. */
export function mostraEscala(escala: number): boolean {
  return escala < 0.995;
}

// ---------- linha selecionada + barrinha de somas (Estoque + chegadas | Programacoes) ----------

/** Colunas dos 4 meses de chegada (mes atual + 3) e dos 4 de programacao da tela cheia (mesmos ids de `deslocamentoDoMes`). */
export const MESES_CHEGADA = ['V', 'W', 'X', 'Y'] as const;
export const MESES_PROGRAMACAO = ['AC', 'AD', 'AE', 'AF'] as const;
/** A linha selecionada que sobe (a barra de cima saiu) desliza em 280 ms. */
export const DURACAO_DESLIZE_MS = 280;
/** Os numeros da barra sobem de 0 ao valor em 520 ms. */
export const DURACAO_CONTAGEM_MS = 520;
/** Acima desta altura (px CSS) da barra o deslize nao roda (layout fora do esperado). */
export const DESLIZE_MAXIMO_PX = 160;
/** Anuncio da linha selecionada (aria-live): so sai este tempo depois da ultima troca (tecla segurada nao vira enxurrada). */
export const ATRASO_ANUNCIO_MS = 250;

export interface ResumoDaLinha {
  estoque: number;
  chegadasPorMes: number[];
  chegadas: number;
  estoqueMaisChegadas: number;
  programacoesPorMes: number[];
  programacoes: number;
}

const valorFinito = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const somar = (valores: readonly number[]) => valores.reduce((soma, v) => soma + v, 0);

/** Somas da barrinha: estoque (U), chegadas (V..Y) e programacoes (AC..AF). Posicao ausente ou nao finita vale 0; so as 4 primeiras de cada entram. */
export function resumoDaLinha(l: Pick<ForecastLinha, 'U' | 'chegadas' | 'programacoes'>): ResumoDaLinha {
  const estoque = valorFinito(l.U);
  const chegadasPorMes = MESES_CHEGADA.map((_, i) => valorFinito(l.chegadas?.[i]));
  const programacoesPorMes = MESES_PROGRAMACAO.map((_, i) => valorFinito(l.programacoes?.[i]));
  const chegadas = somar(chegadasPorMes);
  return {
    estoque,
    chegadasPorMes,
    chegadas,
    estoqueMaisChegadas: estoque + chegadas,
    programacoesPorMes,
    programacoes: somar(programacoesPorMes),
  };
}

const FORMATO_RESUMO = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });

/** Inteiro em pt-BR com separador de milhar; 0 vira "0" (nao o "-" da celula contabil). */
export function numeroDoResumo(v: number): string {
  const arredondado = Math.round(valorFinito(v));
  return FORMATO_RESUMO.format(arredondado === 0 ? 0 : arredondado);
}

/** Rotulo curto (`mmm/aa`) de cada mes de chegada e de programacao, a partir da data base; data invalida devolve a propria letra da coluna. */
export function rotulosDoResumo(baseDate: string): { chegadas: string[]; programacoes: string[] } {
  const curto = (id: string) => rotulosCompactos(id, id, baseDate).curto;
  return { chegadas: MESES_CHEGADA.map(curto), programacoes: MESES_PROGRAMACAO.map(curto) };
}

/** Texto do `title` da soma: `out/26: 1.600 · nov/26: 0 · ...`. */
export function tituloPorMes(valores: readonly number[], rotulos: readonly string[]): string {
  return valores.map((v, i) => `${rotulos[i] ?? ''}: ${numeroDoResumo(v)}`).join(' · ');
}

/** Linha efetivamente selecionada: a atual, se ainda esta na lista; senao a 1a da lista; lista vazia = null. */
export function selecaoValida(linhas: ReadonlyArray<Pick<ForecastLinha, 'linha'>>, atual: number | null): number | null {
  if (linhas.length === 0) return null;
  if (atual !== null && linhas.some((l) => l.linha === atual)) return atual;
  return linhas[0]?.linha ?? null;
}

/** Vizinha da selecao (`delta` +1 desce, -1 sobe), limitada nas pontas; selecao fora da lista = 1a; lista vazia = null. */
export function proximaSelecao(linhas: ReadonlyArray<Pick<ForecastLinha, 'linha'>>, atual: number | null, delta: 1 | -1): number | null {
  if (linhas.length === 0) return null;
  const indice = atual === null ? -1 : linhas.findIndex((l) => l.linha === atual);
  if (indice < 0) return linhas[0]?.linha ?? null;
  const alvo = Math.min(linhas.length - 1, Math.max(0, indice + delta));
  return linhas[alvo]?.linha ?? null;
}

/** Anuncio da regiao aria-live: `posicao` e a posicao 1-based na lista (usada quando a linha nao tem Nº). */
export function textoDoAnuncio(linha: Pick<ForecastLinha, 'n' | 'item'>, posicao: number, resumo: ResumoDaLinha): string {
  return `Linha ${linha.n ?? posicao} selecionada, ${linha.item}: estoque + chegadas ${numeroDoResumo(resumo.estoqueMaisChegadas)}, programações ${numeroDoResumo(resumo.programacoes)}`;
}
