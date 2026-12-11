// Funcoes puras do painel do Forecast (sem React, sem Date local).
// Datas sao sempre manipuladas pelo texto AAAA-MM-DD: new Date(...) / toISOString()
// mostram o dia anterior em BRT.
import type { ReactNode } from 'react';
import type {
  ForecastConferencia,
  ForecastDivergencia,
  ForecastLinha,
  ForecastMonths,
  ForecastSnapshotDetail,
  ForecastStatus,
} from '@/services/forecast';

// ---------- formatos iguais aos da planilha ----------
const INT_BR = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const KG_BR = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });
const UMA_CASA_BR = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const QUATRO_CASAS_BR = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 4 });

const MES_ABREV = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'] as const;
const MES_NOME = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
] as const;

/** Inteiro com milhar pt-BR; nulo ou 0 viram "-" (formato contabil da planilha). */
export function contabil(v: number | null | undefined): string {
  if (v === null || v === undefined || Math.round(v) === 0) return '-';
  return INT_BR.format(Math.round(v));
}

/** 1 casa pt-BR; nulo ou 0 viram "-". */
export function contabil1(v: number | null | undefined): string {
  if (v === null || v === undefined || v === 0) return '-';
  return UMA_CASA_BR.format(v);
}

/** Total de grupo das medias (Q, R): 1 casa pt-BR COM separador de milhar ("13.666,7"); so a linha de total usa, a celula segue em `d1`. */
export function decimal1ComMilhar(n: number): string {
  const arredondado = Math.round(n * 10) / 10;
  return UMA_CASA_BR.format(arredondado === 0 ? 0 : arredondado);
}

/** 1 casa com virgula e sem milhar (como a planilha); nulo = #N/D. */
export function d1(v: number | null | undefined): string {
  if (v === null || v === undefined) return '#N/D';
  return v.toFixed(1).replace('.', ',');
}

/** Inteiro para a memoria de calculo (sinal "−" tipografico); nulo = "—". */
export function inteiroBr(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  const arredondado = Math.round(v);
  return (arredondado < 0 ? '−' : '') + INT_BR.format(Math.abs(arredondado));
}

/** kg de embalagem: ate 3 casas pt-BR (0,5 / 2,25 / 25), sem arredondar para inteiro; nulo = "—". */
export function kgBr(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return KG_BR.format(v);
}

/** AAAA-MM-DD (ou ISO completo) -> [ano, mes (1-12), dia]; nulo se o texto nao for uma data. */
function partesDaData(data: string): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(data);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** AAAA-MM-DD -> dd/mm/aaaa; nulo = #N/D. */
export function dataBr(data: string | null | undefined): string {
  const partes = data ? partesDaData(data) : null;
  if (!partes) return '#N/D';
  const [ano, mes, dia] = partes;
  return `${String(dia).padStart(2, '0')}/${String(mes).padStart(2, '0')}/${ano}`;
}

/** AAAA-MM-DD -> dd-mmm (19-jan); nulo = #N/D. */
export function dMmm(data: string | null | undefined): string {
  const partes = data ? partesDaData(data) : null;
  if (!partes) return '#N/D';
  const [, mes, dia] = partes;
  return `${String(dia).padStart(2, '0')}-${MES_ABREV[mes - 1] ?? '???'}`;
}

/** Coluna AA (meses de estoque): numero em 1 casa, texto como veio. */
export function textoAA(v: number | string): string {
  return typeof v === 'number' ? d1(v) : v;
}

function indiceDoMes(baseDate: string, deslocamento: number): { ano: number; mes: number } | null {
  const partes = partesDaData(baseDate);
  if (!partes) return null;
  const total = partes[0] * 12 + (partes[1] - 1) + deslocamento;
  return { ano: Math.floor(total / 12), mes: total % 12 };
}

/** 6 rotulos mmm/aaaa a partir do mes da data base (out/2026 ... mar/2027). */
export function mesesDaProjecao(baseDate: string): string[] {
  return [0, 1, 2, 3, 4, 5].map((i) => {
    const alvo = indiceDoMes(baseDate, i);
    return alvo ? `${MES_ABREV[alvo.mes]}/${alvo.ano}` : '—';
  });
}

/**
 * Os 7 meses da janela de vendas da quinzena ('AAAA-MM'), na ordem dos indices do motor: J..N (base-6 .. base-2), O
 * (base-1) e P (o proprio mes da data base). Copia de mesesDaJanelaDeVendas (src/utils/forecastMesesAtipicos.ts).
 */
export function mesesDaJanelaDeVendas(baseDate: string): string[] {
  return [-6, -5, -4, -3, -2, -1, 0].map((n) => {
    const alvo = indiceDoMes(baseDate, n);
    return alvo ? `${alvo.ano}-${String(alvo.mes + 1).padStart(2, '0')}` : '';
  });
}

/** 'AAAA-MM' -> 'mmm/aaaa' (out/2026); invalido = '—'. */
export function mesAbrevDoAnoMes(anoMes: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(anoMes);
  const abrev = m ? MES_ABREV[Number(m[2]) - 1] : undefined;
  return m && abrev ? `${abrev}/${m[1]}` : '—';
}

/** Nome do mes (minusculo, por extenso) `deslocamento` meses depois da data base. */
export function nomeDoMes(baseDate: string, deslocamento: number): string {
  const alvo = indiceDoMes(baseDate, deslocamento);
  return alvo ? (MES_NOME[alvo.mes] ?? '') : '';
}

// ---------- colunas (mesma ordem e grupos da aba FORECAST (MACRO)) ----------
export type GrupoId = 'cod' | 'cons' | 'trim' | 'sem' | 'anual' | 'est' | 'cheg' | 'mx' | 'prog' | 'comp';

export const GRUPOS: Record<GrupoId, string> = {
  cod: 'CÓD.',
  cons: 'CONSUMO',
  trim: 'TRIM.',
  sem: 'SEM.',
  anual: 'ANUAL',
  est: 'ESTOQUE',
  cheg: 'CHEGADAS',
  mx: 'MESES X',
  prog: 'PROGRAMAÇÕES',
  comp: 'COMPRAS',
};

export interface ColunaPainel {
  id: string;
  grupo: GrupoId;
  rotulo: string;
  /** Letra da coluna na planilha quando o motor a calcula (liga a celula as divergencias). */
  colunaPlanilha?: string;
  largura: number;
  esquerda?: boolean;
  texto: (linha: ForecastLinha) => string;
  /** Classes extras da celula. */
  classe?: (linha: ForecastLinha) => string;
  /** Classe do destaque (pilula/selo) que envolve o texto da celula. */
  destaque?: (linha: ForecastLinha) => string;
  /** `title` da celula (PR 6c: mes atipico e media sem meses excluidos); a divergencia e a observacao tem prioridade. */
  titulo?: (linha: ForecastLinha) => string | undefined;
  /** Texto so para leitor de tela (`sr-only` dentro da celula); `title` em `<td>` nao e anunciado de forma confiavel. */
  textoAcessivel?: (linha: ForecastLinha) => string | undefined;
  /** Extra ao lado do rotulo no cabecalho (ex.: icone "i" com a dica da coluna); o `rotulo` segue sendo o texto da coluna. */
  rotuloExtra?: ReactNode;
  /** Conteudo proprio da celula (ex.: campo editavel); nulo = o texto/destaque padrao. `texto`/`destaque` ja vem calculados. */
  celula?: (linha: ForecastLinha, base: { texto: string; destaque: string | undefined }) => ReactNode | null;
  /** Tela cheia: rotulo curto do cabecalho (visivel); o `rotuloLongo` vai para leitor de tela e `title`. */
  rotuloCurto?: string;
  rotuloLongo?: string;
  /** Tela cheia: a coluna absorve a largura que sobra (`<col>` sem width). */
  larguraFlexivel?: boolean;
  /** Linha de TOTAL do grupo: coluna somavel; `valor` le o mesmo campo da celula e `formato` e o da celula. Ausente = nao soma. */
  aditiva?: {
    valor: (linha: ForecastLinha) => number | null | undefined;
    formato: (n: number) => string;
  };
}

type ColunaDefinida = ColunaPainel & { oculta?: boolean };

const LETRAS_CHEGADA = ['V', 'W', 'X', 'Y', 'Z'] as const;
const LETRAS_PROGRAMACAO = ['AC', 'AD', 'AE', 'AF'] as const;

/** Texto do selo da grade (nunca so cor). */
export function seloPendenteTexto(pendente: NonNullable<ForecastLinha['pendenteCadastro']>): string {
  return pendente === 'produto_inativo' ? 'Produto inativo' : 'Sem cadastro';
}

/** Dica (title) do selo e motivo acessivel das celulas sem sugestao. */
export function motivoSemSugestao(pendente: NonNullable<ForecastLinha['pendenteCadastro']>): string {
  return pendente === 'produto_inativo'
    ? 'Produto inativo no cadastro: sem fonte, sem lead time e sem sugestão de compra.'
    : 'Código sem cadastro: sem fonte, sem lead time e sem sugestão de compra.';
}

/** P (venda do mes atual) acima da media trimestral Q: mesmo destaque da planilha (P > Q). */
export function vendaAcimaDaMedia(linha: Pick<ForecastLinha, 'P' | 'Q'>): boolean {
  return linha.P > linha.Q;
}

// ---------- meses atipicos (PR 6c) ----------
/** O mes de indice `i` (0..5 = J..O, 6 = P) esta marcado como venda atipica nesta linha. */
export function mesForaDaMedia(linha: Pick<ForecastLinha, 'mediaAjustada'>, i: number): boolean {
  return linha.mediaAjustada?.meses.includes(i) ?? false;
}

/** Todos os meses da media trimestral (M, N, O) estao marcados: sem mes valido, Q e o da planilha. */
export function trimestralSemMesValido(linha: Pick<ForecastLinha, 'mediaAjustada'>): boolean {
  return [3, 4, 5].every((i) => mesForaDaMedia(linha, i));
}

/** Todos os meses da media semestral (J..O) estao marcados: sem mes valido, R e o da planilha. */
export function semestralSemMesValido(linha: Pick<ForecastLinha, 'mediaAjustada'>): boolean {
  return [0, 1, 2, 3, 4, 5].every((i) => mesForaDaMedia(linha, i));
}

/** A media trimestral (Q) mudou por meses excluidos (algum de M, N, O marcado, mas nao todos). */
export function trimestralSemMeses(linha: Pick<ForecastLinha, 'mediaAjustada'>): boolean {
  return [3, 4, 5].some((i) => mesForaDaMedia(linha, i)) && !trimestralSemMesValido(linha);
}

/** A media semestral (R) mudou por meses excluidos (algum de J..O marcado, mas nao todos). */
export function semestralSemMeses(linha: Pick<ForecastLinha, 'mediaAjustada'>): boolean {
  return [0, 1, 2, 3, 4, 5].some((i) => mesForaDaMedia(linha, i)) && !semestralSemMesValido(linha);
}

const CLASSE_FORA_DA_MEDIA = 'fc-cell--fora-media';

function classeDoMes(i: number): (l: ForecastLinha) => string {
  return (l) => (mesForaDaMedia(l, i) ? CLASSE_FORA_DA_MEDIA : '');
}

function tituloDoMes(i: number): (l: ForecastLinha) => string | undefined {
  return (l) => {
    const marca = l.mesesForaDaMedia?.find((m) => m.indice === i);
    return marca ? `Venda atípica, fora da média: ${marca.motivo}` : undefined;
  };
}

// Sem mes valido a media e igual a da planilha: so o aviso (sem asterisco e sem "pela planilha seria X").
const TITULO_SEM_MES_VALIDO = 'Sem mês válido: todos os meses da média estão marcados como atípicos, a média usa todos eles, como a planilha';

function tituloDaMedia(
  usa: (l: ForecastLinha) => boolean,
  semMesValido: (l: ForecastLinha) => boolean,
  planilha: (l: ForecastLinha) => number | undefined,
) {
  return (l: ForecastLinha): string | undefined => {
    if (semMesValido(l)) return TITULO_SEM_MES_VALIDO;
    if (!usa(l)) return undefined;
    const meses = (l.mesesForaDaMedia ?? []).map((m) => mesAbrevDoAnoMes(m.anoMes)).join(', ');
    const antes = planilha(l);
    return `Média sem meses atípicos (${meses})${antes === undefined ? '' : ` · pela planilha seria ${d1(antes)}`}`;
  };
}

function definirColunas(months: ForecastMonths): ColunaDefinida[] {
  const consumo = (i: number) => months.consumo[i] ?? '';
  const historico = (i: number): ColunaDefinida => ({
    id: `h${i}`,
    grupo: 'cons',
    rotulo: consumo(i),
    largura: 70,
    oculta: i < 3,
    texto: (l) => contabil(l.historico?.[i]),
    classe: classeDoMes(i),
    titulo: tituloDoMes(i),
    aditiva: { valor: (l) => l.historico?.[i], formato: contabil },
  });
  return [
    {
      id: 'cod',
      grupo: 'cod',
      rotulo: 'EMB.1–7',
      largura: 240,
      esquerda: true,
      oculta: true,
      texto: (l) => l.codigos.join(' · '),
    },
    historico(0),
    historico(1),
    historico(2),
    historico(3),
    historico(4),
    {
      id: 'O',
      grupo: 'cons',
      rotulo: consumo(5),
      colunaPlanilha: 'O',
      largura: 70,
      texto: (l) => contabil(l.O),
      classe: classeDoMes(5),
      titulo: tituloDoMes(5),
      aditiva: { valor: (l) => l.O, formato: contabil },
    },
    {
      id: 'P',
      grupo: 'cons',
      rotulo: consumo(6),
      colunaPlanilha: 'P',
      largura: 90,
      texto: (l) => contabil(l.P),
      classe: (l) =>
        [vendaAcimaDaMedia(l) ? 'fc-cell--acima-media' : '', mesForaDaMedia(l, 6) ? CLASSE_FORA_DA_MEDIA : '']
          .filter(Boolean)
          .join(' '),
      titulo: tituloDoMes(6),
      aditiva: { valor: (l) => l.P, formato: contabil },
    },
    {
      id: 'Q',
      grupo: 'trim',
      rotulo: 'MED.',
      colunaPlanilha: 'Q',
      largura: 76,
      texto: (l) => `${d1(l.Q)}${trimestralSemMeses(l) ? '*' : ''}`,
      titulo: tituloDaMedia(trimestralSemMeses, trimestralSemMesValido, (l) => l.mediaAjustada?.Q),
      aditiva: { valor: (l) => l.Q, formato: decimal1ComMilhar },
    },
    {
      id: 'R',
      grupo: 'sem',
      rotulo: 'MED.',
      colunaPlanilha: 'R',
      largura: 76,
      texto: (l) => `${d1(l.R)}${semestralSemMeses(l) ? '*' : ''}`,
      titulo: tituloDaMedia(semestralSemMeses, semestralSemMesValido, (l) => l.mediaAjustada?.R),
      aditiva: { valor: (l) => l.R, formato: decimal1ComMilhar },
    },
    {
      id: 'T',
      grupo: 'est',
      rotulo: 'SEGURANÇA',
      colunaPlanilha: 'T',
      largura: 92,
      // FZ4: sem lead time nao ha estoque de seguranca: "—" com o motivo (como a demanda).
      texto: (l) => (l.pendenteCadastro ? '—' : d1(l.T)),
      classe: (l) => (l.pendenteCadastro ? 'fc-cell--seg fc-cell--vazio' : 'fc-cell--seg'),
      titulo: (l) => (l.pendenteCadastro ? motivoSemSugestao(l.pendenteCadastro) : undefined),
      textoAcessivel: (l) => (l.pendenteCadastro ? motivoSemSugestao(l.pendenteCadastro) : undefined),
    },
    {
      id: 'U',
      grupo: 'est',
      rotulo: 'TOTAL',
      colunaPlanilha: 'U',
      largura: 84,
      texto: (l) => contabil(l.U),
      aditiva: { valor: (l) => l.U, formato: contabil },
    },
    ...LETRAS_CHEGADA.map(
      (letra, i): ColunaDefinida => ({
        id: letra,
        grupo: 'cheg',
        rotulo: months.chegada[i] ?? '',
        colunaPlanilha: letra,
        largura: 70,
        texto: (l) => contabil(l.chegadas[i]),
        aditiva: { valor: (l) => l.chegadas[i], formato: contabil },
      }),
    ),
    { id: 'AA', grupo: 'mx', rotulo: 'ESTOQUE', colunaPlanilha: 'AA', largura: 70, texto: (l) => textoAA(l.AA) },
    ...LETRAS_PROGRAMACAO.map(
      (letra, i): ColunaDefinida => ({
        id: letra,
        grupo: 'prog',
        rotulo: months.programacao[i] ?? '',
        colunaPlanilha: letra,
        largura: 70,
        texto: (l) => contabil(l.programacoes[i]),
        aditiva: { valor: (l) => l.programacoes[i], formato: contabil },
      }),
    ),
    {
      id: 'AN',
      grupo: 'comp',
      rotulo: 'DEMANDA',
      colunaPlanilha: 'AN',
      largura: 100,
      // FZ4: linha de codigo sem cadastro nao tem sugestao de compra: "—" com o motivo no title e para leitor de tela.
      texto: (l) => (l.pendenteCadastro ? '—' : l.AN === null ? '#N/D' : contabil1(l.AN)),
      classe: (l) => (l.pendenteCadastro ? 'fc-cell--vazio' : ''),
      destaque: (l) => (l.AN !== null && l.AN <= 0 ? 'fc-pill--falta' : ''),
      aditiva: { valor: (l) => l.AN, formato: contabil1 },
      titulo: (l) => (l.pendenteCadastro ? motivoSemSugestao(l.pendenteCadastro) : undefined),
      textoAcessivel: (l) => (l.pendenteCadastro ? motivoSemSugestao(l.pendenteCadastro) : undefined),
    },
    {
      id: 'analiseForecast',
      grupo: 'comp',
      rotulo: 'ANÁLISE FORECAST',
      largura: 156,
      texto: (l) => contabil1(l.analiseForecast),
      classe: (l) => (l.analiseForecast ? 'fc-cell--forte' : ''),
    },
    {
      id: 'AP',
      grupo: 'comp',
      rotulo: 'CHEG.',
      largura: 72,
      texto: (l) => (l.pendenteCadastro ? '—' : dMmm(l.AP)),
      classe: (l) => (l.pendenteCadastro ? 'fc-cell--vazio' : ''),
      titulo: (l) => (l.pendenteCadastro ? motivoSemSugestao(l.pendenteCadastro) : undefined),
      textoAcessivel: (l) => (l.pendenteCadastro ? motivoSemSugestao(l.pendenteCadastro) : undefined),
    },
    {
      id: 'precoFixo',
      grupo: 'comp',
      rotulo: 'PREÇO FIXO',
      largura: 96,
      texto: (l) => (l.precoFixo ? 'Fixo' : ''),
      destaque: (l) => (l.precoFixo ? 'fc-selo' : ''),
    },
    { id: 'fonte', grupo: 'comp', rotulo: 'FONTE', largura: 130, esquerda: true, texto: (l) => l.fonte },
    {
      id: 'obs',
      grupo: 'comp',
      rotulo: 'OBS.',
      largura: 300,
      esquerda: true,
      texto: (l) => l.obs ?? '',
      classe: () => 'fc-cell--obs',
    },
  ];
}

/** Colunas do painel na ordem da planilha; as ocultas (EMB.1-7 e 3 meses mais antigos) so com `ocultas`. */
export function colunasDoPainel(months: ForecastMonths, opcoes: { ocultas: boolean }): ColunaPainel[] {
  return definirColunas(months)
    .filter((c) => opcoes.ocultas || !c.oculta)
    .map(({ oculta: _oculta, ...coluna }) => coluna);
}

// ---------- filtros e busca ----------
export type FiltroId = 'todos' | 'demanda' | 'falta' | 'andamento';

export interface FiltroDef {
  id: FiltroId;
  rotulo: (baseDate: string) => string;
  /** `status` opcional: status efetivo da linha (derivado da cotacao); sem ele vale o status congelado `linha.status`. */
  teste: (linha: ForecastLinha, status?: ForecastStatus) => boolean;
}

export const FILTROS: readonly FiltroDef[] = [
  { id: 'todos', rotulo: () => 'Todos', teste: () => true },
  {
    // Mesma regra do relatorio de compras (backend): sem consumo e demanda = 0 fica fora; sem consumo
    // e demanda < 0 (programacao maior que o estoque) entra.
    id: 'demanda',
    rotulo: () => 'Demanda ≤ 0',
    teste: (l) => l.AN !== null && l.AN <= 0 && (l.Q > 0 || l.AN < 0),
  },
  {
    id: 'falta',
    rotulo: (baseDate) => `Falta até ${nomeDoMes(baseDate, 3)}`,
    teste: (l) => l.Q > 0 && l.projecao.slice(0, 4).some((v) => v < 0),
  },
  { id: 'andamento', rotulo: () => 'Em andamento', teste: (l, status = l.status) => status !== 'nao' },
];

export function contarPorFiltro(
  linhas: readonly ForecastLinha[],
  statusDe?: (linha: ForecastLinha) => ForecastStatus,
): Record<FiltroId, number> {
  const contagem: Record<FiltroId, number> = { todos: 0, demanda: 0, falta: 0, andamento: 0 };
  for (const filtro of FILTROS) {
    contagem[filtro.id] = linhas.filter((l) => filtro.teste(l, statusDe?.(l))).length;
  }
  return contagem;
}

/** Sem acento, sem caixa, sem espacos nas pontas. */
export function normalizarBusca(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .trim();
}

/** Busca por item, qualquer codigo ou fonte. Termo vazio casa tudo. */
export function casaBusca(linha: ForecastLinha, termo: string): boolean {
  const alvo = normalizarBusca(termo);
  if (alvo === '') return true;
  return (
    normalizarBusca(linha.item).includes(alvo) ||
    normalizarBusca(linha.fonte).includes(alvo) ||
    linha.codigos.some((codigo) => normalizarBusca(codigo).includes(alvo))
  );
}

// ---------- status da compra ----------
export const STATUS_ROTULO: Record<ForecastStatus, string> = {
  nao: 'Cotação não enviada',
  cotando: 'Cotando',
  confirmado: 'Confirmado, aguarda PO',
  po: 'PO enviada',
  preco: 'Só atualização de preço',
};

export const STATUS_ORDEM: readonly ForecastStatus[] = ['nao', 'cotando', 'confirmado', 'po', 'preco'];

// ---------- alertas ----------
/** Mes da projecao vs. media trimestral Q (regra exata da planilha, sem guarda de Q > 0). */
export function alertaProjecao(v: number, q: number): 'falta' | 'atencao' | null {
  if (v < q) return 'falta';
  if (v < 3 * q) return 'atencao';
  return null;
}

export interface Risco {
  tom: 'ok' | 'aviso' | 'erro';
  texto: string;
}

export function risco(linha: Pick<ForecastLinha, 'projecao' | 'AP'>, baseDate: string): Risco {
  const meses = mesesDaProjecao(baseDate);
  const rup = linha.projecao.findIndex((v) => v < 0);
  if (rup < 0) {
    return { tom: 'ok', texto: `Sem falta projetada até ${meses[5] ?? ''}.` };
  }
  const mesDaFalta = meses[rup] ?? '';
  const cheg = linha.AP ? partesDaData(linha.AP) : null;
  const base = partesDaData(baseDate);
  if (!cheg || !base) {
    return {
      tom: 'aviso',
      texto: `Falta em ${mesDaFalta}. Fonte sem lead time: não dá para saber se uma PO nova chega a tempo.`,
    };
  }
  const idxCheg = cheg[0] * 12 + cheg[1] - (base[0] * 12 + base[1]);
  if (rup < idxCheg) {
    return {
      tom: 'erro',
      texto: `Falta em ${mesDaFalta}, antes de uma compra nova chegar (${dataBr(linha.AP)}).`,
    };
  }
  return {
    tom: 'aviso',
    texto: `Falta em ${mesDaFalta}. Uma PO feita hoje chega em ${dataBr(linha.AP)}, a tempo.`,
  };
}

// ---------- selo de conferencia ----------
/** Nome humano de cada coluna conferida da planilha (selo por coluna). Letra desconhecida: a propria letra. */
export const NOME_COLUNA_PLANILHA: Readonly<Record<string, string>> = {
  O: 'Venda do mês anterior',
  P: 'Venda do mês atual',
  Q: 'Média trimestral',
  R: 'Média semestral',
  S: 'Média anual',
  T: 'Segurança',
  U: 'Estoque',
  V: 'Chegadas',
  W: 'Chegadas',
  X: 'Chegadas',
  Y: 'Chegadas',
  Z: 'Chegadas',
  AA: 'Meses de estoque',
  AC: 'Programações',
  AD: 'Programações',
  AE: 'Programações',
  AF: 'Programações',
  AG: 'Consumo do mês atual',
  AH: 'Projeção de estoque',
  AI: 'Projeção de estoque',
  AJ: 'Projeção de estoque',
  AK: 'Projeção de estoque',
  AL: 'Projeção de estoque',
  AM: 'Projeção de estoque',
  AN: 'Demanda',
  AQ: 'Lead time',
  AR: 'Margem',
  AS: 'Clientes ativos 3m',
};

/**
 * Colunas conferidas que SO informam: nao alimentam a demanda (AN), a projecao (AH-AM) nem o relatorio de
 * compras. Provado em tests/forecast-colunas-informativas.test.ts (AA nao tem entrada propria e nao e lido
 * por AN nem pela projecao em `calcularLinha`).
 */
export const COLUNAS_INFORMATIVAS = ['R', 'S', 'AA', 'AR', 'AS'] as const;

/** Colunas conferidas que alimentam a demanda, a projecao ou o relatorio (`calcularLinha` em src/utils/forecastEngine.ts). */
export const COLUNAS_DO_CALCULO = [
  'O', 'P', 'Q', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', 'AC', 'AD', 'AE', 'AF', 'AG',
  'AH', 'AI', 'AJ', 'AK', 'AL', 'AM', 'AN', 'AQ',
] as const;

/** Letras das colunas que a grade do painel mostra e marca como divergentes. */
export function colunasDaGrade(): ReadonlySet<string> {
  return new Set(
    definirColunas({ consumo: [], chegada: [], programacao: [] })
      .map((c) => c.colunaPlanilha)
      .filter((c): c is string => c !== undefined),
  );
}

// 'A' = 1, 'Z' = 26, 'AA' = 27: ordem da planilha.
function numeroDaColuna(letra: string): number {
  return [...letra].reduce((n, c) => n * 26 + (c.charCodeAt(0) - 64), 0);
}

export interface SeloConferencia {
  tom: 'ok' | 'erro' | 'neutro' | 'aviso';
  titulo: string;
  detalhe: string;
  /** Uma linha por coluna que diverge: "N em <nome> (col. X)", com onde aparece quando `comGrade`. */
  colunas?: string[];
  /** So quando comprovado: a divergencia esta apenas em colunas informativas (nao afeta demanda nem relatorio). */
  informativa?: string;
  nota?: string;
  /** Regra AL do Comex: so quando ha produto com chegada no 5o mes e a conferencia existe. */
  notaRegra?: string;
  /** Meses atipicos (PR 6c): so quando ha produto com meses fora da media (tambem em quinzena DBCorp). */
  notaMedia?: string;
}

/** Meses atipicos: quantas linhas usam media sem meses excluidos (a conferencia continua pela regra da planilha). */
export function mediaAjustadaDoPainel(detail: Pick<ForecastSnapshotDetail, 'linhas'>): { linhas: number } {
  return { linhas: detail.linhas.filter((l) => l.mediaAjustada !== undefined).length };
}

/** Regra AL: quantas linhas tem chegada no 5o mes (a projecao desse mes soma essa chegada) e qual e o mes. */
export function regraALDoPainel(detail: Pick<ForecastSnapshotDetail, 'linhas' | 'baseDate'>): {
  linhas: number;
  mes: string;
} {
  return {
    linhas: detail.linhas.filter((l) => l.chegadas[4] !== 0).length,
    mes: mesesDaProjecao(detail.baseDate)[4] ?? '—',
  };
}

const NUMERO_BR = new Intl.NumberFormat('pt-BR');

const TEXTO_INFORMATIVA =
  'Só colunas informativas divergem: a demanda, a projeção e o relatório de compras não usam esses valores, e as colunas do cálculo batem com a planilha.';

function colunasDivergentes(
  porColuna: ForecastConferencia['porColuna'],
): Array<{ letra: string; divergentes: number }> {
  return Object.entries(porColuna)
    .map(([letra, c]) => ({ letra, divergentes: c.celulas - c.batem }))
    .filter((c) => c.divergentes > 0)
    .sort((a, b) => b.divergentes - a.divergentes || numeroDaColuna(a.letra) - numeroDaColuna(b.letra));
}

/** Divergencia so em colunas informativas E todas as colunas do calculo foram conferidas e batem. */
function soInformativas(conferencia: ForecastConferencia, divergentes: Array<{ letra: string }>): boolean {
  if (divergentes.length === 0) return false;
  const informativas: readonly string[] = COLUNAS_INFORMATIVAS;
  if (!divergentes.every((d) => informativas.includes(d.letra))) return false;
  return COLUNAS_DO_CALCULO.every((c) => (conferencia.porColuna[c]?.celulas ?? 0) > 0);
}

export function textoDoSelo(
  detail: Pick<ForecastSnapshotDetail, 'conferencia' | 'half'>,
  opcoes: { regraAL?: { linhas: number; mes: string }; mediaAjustada?: { linhas: number }; comGrade?: boolean } = {},
): SeloConferencia {
  const { conferencia, half } = detail;
  const linhasAjustadas = opcoes.mediaAjustada?.linhas ?? 0;
  const prefixoMedia = `${linhasAjustadas} ${linhasAjustadas === 1 ? 'produto tem' : 'produtos têm'} meses fora da média: o painel e o relatório usam a média sem esses meses.`;
  const notaMedia =
    linhasAjustadas > 0
      ? { notaMedia: conferencia === null ? prefixoMedia : `${prefixoMedia} A conferência acima usa a regra da planilha.` }
      : {};
  if (conferencia === null) {
    return {
      tom: 'neutro',
      titulo: 'Quinzena gerada dos relatórios DBCorp — sem planilha para conferir.',
      detalhe: '',
      ...notaMedia,
    };
  }
  const ok = conferencia.batem === conferencia.celulas;
  const comGrade = opcoes.comGrade ?? true;
  let detalhe = `${NUMERO_BR.format(conferencia.batem)} de ${NUMERO_BR.format(conferencia.celulas)} células batem`;
  const porColuna: { colunas?: string[]; informativa?: string } = {};
  let informativa = false;
  if (!ok) {
    detalhe += ` · ${NUMERO_BR.format(conferencia.totalDivergencias)} divergem`;
    const divergentes = colunasDivergentes(conferencia.porColuna);
    if (divergentes.length > 0) {
      const grade = comGrade ? colunasDaGrade() : null;
      const colunas = divergentes.map((d) => {
        const nome = NOME_COLUNA_PLANILHA[d.letra] ?? d.letra;
        const onde = grade ? (grade.has(d.letra) ? ' — marcadas na grade' : ' — coluna fora da grade') : '';
        return `${NUMERO_BR.format(d.divergentes)} em ${nome} (col. ${d.letra})${onde}`;
      });
      const devolvidaNaGrade = grade && conferencia.divergencias.some((d) => grade.has(d.coluna));
      if (devolvidaNaGrade && conferencia.totalDivergencias > conferencia.divergencias.length) {
        colunas.push(`Na grade aparecem só as primeiras ${conferencia.divergencias.length} divergências.`);
      }
      porColuna.colunas = colunas;
      if (soInformativas(conferencia, divergentes)) {
        informativa = true;
        porColuna.informativa = TEXTO_INFORMATIVA;
      }
    }
  }
  const tom = ok ? 'ok' : informativa ? 'aviso' : 'erro';
  const regraAL = opcoes.regraAL;
  const notaRegra =
    regraAL && regraAL.linhas > 0
      ? {
          notaRegra: `${regraAL.linhas} ${regraAL.linhas === 1 ? 'produto tem' : 'produtos têm'} chegada em ${regraAL.mes}: o painel e o relatório somam essa chegada na projeção de ${regraAL.mes} (colunas AL e AM), regra confirmada pelo Comex. A conferência acima usa a regra da planilha, que não soma.`,
        }
      : {};
  if (half === 1) {
    return {
      tom,
      titulo: 'Conferência motor × planilha (regra da planilha, 2ª quinzena)',
      detalhe,
      ...porColuna,
      nota: 'Nesta 1ª quinzena o consumo do mês (AG) usa a média trimestral; a conferência usa a regra da planilha.',
      ...notaRegra,
      ...notaMedia,
    };
  }
  return {
    tom,
    titulo: ok
      ? 'Cálculo idêntico ao da planilha'
      : informativa
        ? 'Diferenças só em colunas informativas'
        : 'Há diferenças com a planilha',
    detalhe,
    ...porColuna,
    ...notaRegra,
    ...notaMedia,
  };
}

function valorDeDivergencia(v: number | string | null): string {
  if (v === null || v === '') return '(vazio)';
  return typeof v === 'number' ? QUATRO_CASAS_BR.format(v) : v;
}

export function descreverDivergencia(d: Pick<ForecastDivergencia, 'esperado' | 'calculado'>): string {
  return `Planilha: ${valorDeDivergencia(d.esperado)} · motor: ${valorDeDivergencia(d.calculado)}`;
}

// ---------- memoria de calculo ----------
export type TomValor = 'neg' | 'falta' | 'atencao' | null;

export interface PassoDaMemoria {
  titulo: string;
  coluna: string;
  conta: string;
  resultado: string;
  tom: TomValor;
  /** So no passo "Meses seguintes": cada mes da projecao com o alerta da planilha. */
  meses?: Array<{ rotulo: string; valor: string; tom: TomValor }>;
  /** PR 6c: linha extra quando a media usa meses excluidos (qual mes saiu e quanto seria pela planilha). */
  nota?: string;
}

// Passo "Media trimestral" com os meses atipicos fora: so os restantes entram na conta e na divisao. Todos os 3 marcados:
// a media fica a da planilha (nao ha mes valido) e a nota avisa.
function passoDaMediaTrimestral(linha: ForecastLinha, baseDate: string): PassoDaMemoria {
  const h = linha.historico ?? [];
  const meses = mesesDaJanelaDeVendas(baseDate);
  const trimestre = [
    { i: 3, valor: h[3] },
    { i: 4, valor: h[4] },
    { i: 5, valor: linha.O },
  ];
  const fora = trimestre.filter((m) => mesForaDaMedia(linha, m.i));
  const restantes = trimestre.filter((m) => !mesForaDaMedia(linha, m.i));
  const passo: PassoDaMemoria = {
    titulo: 'Média trimestral',
    coluna: 'col. Q',
    conta: `(${trimestre.map((m) => inteiroBr(m.valor)).join(' + ')}) ÷ 3`,
    resultado: d1(linha.Q),
    tom: null,
  };
  if (fora.length === 0) return passo;
  const rotulos = fora.map((m) => mesAbrevDoAnoMes(meses[m.i] ?? '')).join(', ');
  if (restantes.length === 0) {
    return {
      ...passo,
      nota: `os 3 meses estão marcados como atípicos (${rotulos}): sem mês válido, a média usa os 3 meses, como a planilha`,
    };
  }
  const planilha = linha.mediaAjustada ? ` · pela planilha seria ${d1(linha.mediaAjustada.Q)}` : '';
  return {
    ...passo,
    conta: `(${restantes.map((m) => inteiroBr(m.valor)).join(' + ')}) ÷ ${restantes.length}`,
    nota: `média usa ${restantes.length} de 3 meses (${fora.length === 1 ? 'excluído' : 'excluídos'}: ${rotulos})${planilha}`,
  };
}

export function passosDaMemoria(linha: ForecastLinha, half: number, baseDate: string): PassoDaMemoria[] {
  const rotulos = mesesDaProjecao(baseDate);
  const somaChegadas = linha.chegadas.reduce((a, b) => a + b, 0);
  const somaProgramacoes = linha.programacoes.reduce((a, b) => a + b, 0);
  const final0 = linha.projecao[0] ?? 0;
  const seguintes = linha.projecao.slice(1, 6);
  const ultimo = linha.projecao[5] ?? 0;
  return [
    passoDaMediaTrimestral(linha, baseDate),
    {
      titulo: 'Consumo do mês atual',
      coluna: 'col. AG',
      conta:
        half === 1
          ? `1ª quinzena: igual à média trimestral (${d1(linha.Q)})`
          : mesForaDaMedia(linha, 6)
            ? `mês atual marcado como atípico: igual à média trimestral (${d1(linha.Q)}), sem a venda até o dia 15 (${inteiroBr(linha.P)})`
            : `maior entre a média (${d1(linha.Q)}) e a venda até o dia 15 (${inteiroBr(linha.P)})`,
      resultado: d1(linha.AG),
      tom: null,
      ...(linha.mediaAjustada && linha.mediaAjustada.AG !== linha.AG
        ? { nota: `pela planilha seria ${d1(linha.mediaAjustada.AG)}` }
        : {}),
    },
    {
      titulo: `Final de ${nomeDoMes(baseDate, 0)}`,
      coluna: 'col. AH',
      conta: `${inteiroBr(linha.U)} estoque + ${inteiroBr(linha.chegadas[0])} chegadas − ${inteiroBr(linha.programacoes[0])} programações − ${d1(linha.AG)}`,
      resultado: inteiroBr(final0),
      tom: alertaProjecao(final0, linha.Q),
    },
    {
      titulo: 'Meses seguintes',
      coluna: 'col. AI–AM',
      conta: 'saldo + chegadas − média − programações',
      resultado: `${inteiroBr(ultimo)} ${rotulos[5] ?? ''}`.trim(),
      tom: alertaProjecao(ultimo, linha.Q),
      meses: seguintes.map((valor, i) => ({
        rotulo: rotulos[i + 1] ?? '',
        valor: inteiroBr(valor),
        tom: alertaProjecao(valor, linha.Q),
      })),
    },
    {
      titulo: 'Segurança',
      coluna: 'col. T',
      conta:
        linha.AQ === null
          ? 'fonte sem lead time cadastrado'
          : `${d1(linha.Q)} ÷ 30 × ${linha.AQ} dias de lead time`,
      resultado: d1(linha.T),
      tom: null,
    },
    {
      titulo: 'Demanda',
      coluna: 'col. AN',
      conta:
        linha.T === null
          ? 'fonte sem lead time: sem segurança, a demanda não é calculada'
          : `${inteiroBr(linha.U)} + ${inteiroBr(somaChegadas)} chegadas − ${d1(linha.T)} segurança − ${d1(linha.Q)} média − ${inteiroBr(somaProgramacoes)} programações`,
      resultado: linha.AN === null ? '#N/D' : contabil1(linha.AN),
      tom: linha.AN !== null && linha.AN < 0 ? 'neg' : null,
    },
  ];
}
