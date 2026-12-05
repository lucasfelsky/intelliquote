// Funcoes puras da tela cheia do Forecast (sem React, sem Date local).
// Datas sao manipuladas so pelo texto AAAA-MM-DD: new Date(...) / toISOString() mostram o dia anterior em BRT.
// Larguras, rotulos curtos e tempos copiados do mock-up aprovado (mockups/forecast-tela-cheia/index.html).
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

/** Largura natural minima da grade: Nº + ITENS + soma das colunas (a OBS. conta `OBS_MIN_COMPACTA`). */
export function larguraMinimaDaGrade(colunas: readonly ColunaPainel[], opcoes: { largo: boolean }): number {
  return LARGURA_N_COMPACTA + larguraItemCompacta(opcoes.largo) + colunas.reduce((soma, c) => soma + c.largura, 0);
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
