import type { ForecastLinha, ForecastStatus } from '@/services/forecast';
import type { ForecastCotacaoVinculada, ForecastDecisao } from '@/services/forecastDecisoes';
import { dataHoraSp } from './forecastDecisaoCampos';
import { kgBr, STATUS_ROTULO } from './forecastPainel';

// Regras PURAS da Qtd. final fixa, do status automatico e do tracking por linha do relatorio de compras (E7 do relatorio
// enxuto). Sem React e sem HTTP. O status derivado vem do backend (`statusDerivado`, vocabulario T6); aqui so se escolhe
// o que mostrar: rascunho local > status derivado da cotacao vinculada > status da decisao adiante do congelado (PO
// direta) > status congelado da quinzena (itens antigos).

export type StatusDaLinha = ForecastStatus | 'cotacao_criada' | 'rascunho';
export type TomDoStatus = 'muted' | 'info' | 'warning' | 'success';

export const ROTULO_COTACAO_CRIADA = 'Cotação criada';
export const ROTULO_RASCUNHO = 'Rascunho';

/** Mesmos rotulos do STATUS_ROTULO (paridade com o XLSX) + os dois estados novos da tela. */
export function rotuloDoStatus(status: StatusDaLinha): string {
  if (status === 'cotacao_criada') return ROTULO_COTACAO_CRIADA;
  if (status === 'rascunho') return ROTULO_RASCUNHO;
  return STATUS_ROTULO[status] ?? status;
}

const TOM_DO_STATUS: Record<StatusDaLinha, TomDoStatus> = {
  rascunho: 'muted',
  nao: 'muted',
  cotacao_criada: 'info',
  cotando: 'warning',
  confirmado: 'info',
  po: 'success',
  preco: 'muted',
};

/** Status que a cotacao vinculada implica (usado quando o backend antigo nao manda `statusDerivado`). */
export function statusDaCotacaoVinculada(cotacao: ForecastCotacaoVinculada): StatusDaLinha {
  switch (cotacao.statusCotacao) {
    case 'criada':
      return 'cotacao_criada';
    case 'enviada':
      return 'cotando';
    case 'fechada':
      return 'confirmado';
    case 'po_enviada':
      return 'po';
  }
}

export interface StatusExibido {
  origem: 'rascunho' | 'cotacao' | 'decisao' | 'congelado';
  status: StatusDaLinha;
  rotulo: string;
  /** `null` = status congelado de sempre (texto simples, como antes da E7); os demais (rascunho, cotacao, PO direta) viram selo. */
  tom: TomDoStatus | null;
}

// Espelha ORDEM_STATUS de src/utils/forecastCotacaoVinculo.ts (backend). Status desconhecido = -1, como no backend.
const ORDEM_DO_STATUS: Record<ForecastStatus, number> = { nao: 0, cotando: 1, confirmado: 2, po: 3, preco: 4 };
const ordemDoStatus = (status: string): number => ORDEM_DO_STATUS[status as ForecastStatus] ?? -1;

// Status da decisao que vale SEM cotacao vinculada: so a PO direta ('po'). 'cotando'/'confirmado' sem cotacao so sobram
// de cotacao excluida, e nao devem aparecer como andamento real.
const STATUS_DA_DECISAO_SEM_COTACAO: ReadonlySet<ForecastStatus> = new Set<ForecastStatus>(['po']);

export function statusDaLinha(
  statusCongelado: ForecastStatus,
  decisao: ForecastDecisao | undefined,
  noRascunho: boolean,
): StatusExibido {
  if (noRascunho) return { origem: 'rascunho', status: 'rascunho', rotulo: ROTULO_RASCUNHO, tom: TOM_DO_STATUS.rascunho };
  const cotacao = decisao?.cotacao ?? null;
  if (cotacao) {
    const status: StatusDaLinha = decisao?.statusDerivado ?? statusDaCotacaoVinculada(cotacao);
    return { origem: 'cotacao', status, rotulo: rotuloDoStatus(status), tom: TOM_DO_STATUS[status] ?? 'muted' };
  }
  if (decisao) {
    const salvo = (decisao.statusDerivado ?? decisao.status) as StatusDaLinha;
    if (
      STATUS_DA_DECISAO_SEM_COTACAO.has(salvo as ForecastStatus) &&
      ordemDoStatus(salvo) > ordemDoStatus(statusCongelado)
    ) {
      return { origem: 'decisao', status: salvo, rotulo: rotuloDoStatus(salvo), tom: TOM_DO_STATUS[salvo] };
    }
  }
  return { origem: 'congelado', status: statusCongelado, rotulo: rotuloDoStatus(statusCongelado), tom: null };
}

export const MOTIVO_PO_ENVIADA =
  'Este item já tem PO enviada nesta quinzena. Para não duplicar o pedido, o envio de outra PO está bloqueado.';

/**
 * O item ja tem PO enviada? Mesma regra do status mostrado (`statusDaLinha`), IGNORANDO o rascunho local: com o item no
 * rascunho a celula mostra "Rascunho", mas a PO enviada continua valendo e o envio de outra PO segue bloqueado.
 */
export function temPoEnviada(statusCongelado: ForecastStatus, decisao: ForecastDecisao | undefined): boolean {
  return statusDaLinha(statusCongelado, decisao, false).status === 'po';
}

export interface StatusDoPainel {
  classe: ForecastStatus;
  rotulo: string;
}

/**
 * Status da compra que o Painel mostra: a mesma regra do relatorio de compras (`statusDaLinha`), mapeada para os 5
 * ForecastStatus da grade. `cotacao_criada` (e `rascunho`, que o Painel nao tem) cai na classe/filtro `nao`: cotacao
 * criada e ainda nao enviada aos fornecedores (a cor cinza "Cotacao nao enviada" continua verdadeira e o backend nao
 * grava nada ate o envio), mas o rotulo e o do relatorio ("Cotação criada").
 */
export function statusDoPainel(statusCongelado: ForecastStatus, decisao: ForecastDecisao | undefined): StatusDoPainel {
  const e = statusDaLinha(statusCongelado, decisao, false);
  const classe: ForecastStatus = e.status === 'cotacao_criada' || e.status === 'rascunho' ? 'nao' : e.status;
  return { classe, rotulo: e.rotulo };
}

/** Status do Painel por `linha.linha`; `null` enquanto as decisoes nao chegaram (a grade usa o status congelado). */
export function statusDoPainelPorLinha(
  linhas: readonly ForecastLinha[],
  mapa: ReadonlyMap<number, ForecastDecisao> | null,
): ReadonlyMap<number, StatusDoPainel> | null {
  if (mapa === null) return null;
  const resultado = new Map<number, StatusDoPainel>();
  for (const l of linhas) {
    resultado.set(l.linha, statusDoPainel(l.status, l.productId !== null ? mapa.get(l.productId) : undefined));
  }
  return resultado;
}

export const LEGENDA_QTD_FINAL = 'Preenchida ao enviar a cotação; atualizada ao fechar com o fornecedor.';
export const TITULO_COLUNA_QTD_FINAL = 'Qtd. final (sistema)';

export interface QtdFinalExibida {
  /** `—` enquanto nao ha envio; depois a quantidade em kg (formato pt-BR). */
  texto: string;
  preenchida: boolean;
  /** Linha discreta sob o valor (so quando ja ha quantidade; a celula vazia explica no pop-up ao passar o mouse). */
  apoio: string | null;
  /** Tooltip: a regra + o momento da ultima atualizacao. */
  dica: string;
}

export function qtdFinalDaLinha(decisao: ForecastDecisao | undefined): QtdFinalExibida {
  const kg = decisao?.finalKg ?? null;
  const cotacao = decisao?.cotacao ?? null;
  const quando = decisao?.finalAt ? dataHoraSp(decisao.finalAt) : '';
  const atualizada = quando ? ` Atualizada em ${quando}.` : '';
  if (kg === null) {
    return {
      texto: '—',
      preenchida: false,
      apoio: null,
      dica: cotacao?.statusCotacao === 'criada'
        ? `${cotacao.requestCode} ainda não foi enviada aos fornecedores. ${LEGENDA_QTD_FINAL}`
        : `${TITULO_COLUNA_QTD_FINAL}: ${LEGENDA_QTD_FINAL}`,
    };
  }
  const fechada = cotacao?.statusCotacao === 'fechada' || cotacao?.statusCotacao === 'po_enviada';
  const dia = quando ? quando.slice(0, 5) : '';
  const base = fechada ? 'após o fechamento' : 'quantidade cotada';
  return {
    texto: kgBr(kg),
    preenchida: true,
    apoio: dia ? `${base} · ${dia}` : base,
    dica: `${TITULO_COLUNA_QTD_FINAL}: ${LEGENDA_QTD_FINAL}${atualizada}`,
  };
}

export const rotaDaCotacao = (id: number): string => `/cotacoes/${id}`;
/** A PO e enviada (e consultada) na aba "Comparações" do detalhe da cotacao: o destino mais direto. */
export const rotaDoPedido = (id: number): string => `/cotacoes/${id}?aba=comparacao`;

export const temPedido = (cotacao: ForecastCotacaoVinculada | null | undefined): boolean => cotacao?.statusCotacao === 'po_enviada';

/** Texto do status da cotacao vinculada (expansor Detalhes). */
export function textoStatusDaCotacao(cotacao: ForecastCotacaoVinculada): string {
  switch (cotacao.statusCotacao) {
    case 'criada':
      return 'criada, ainda não enviada aos fornecedores';
    case 'enviada':
      return 'enviada aos fornecedores';
    case 'fechada':
      return 'fechada com o fornecedor';
    case 'po_enviada':
      return 'fechada, PO enviada';
  }
}
