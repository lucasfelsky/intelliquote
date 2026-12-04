import { api, ApiError } from '@/api/client';
import { messageOf } from '@/services/quoteResponses';

// PO direta de item de PRECO FECHADO (sem cotacao), pelo Relatorio de compras do Forecast. Espelha
// src/routes/ForecastRoutes.ts (`POST .../po-preco-fechado` e `GET .../po-preco-fechado/destinatarios`) e
// src/services/ForecastPoDiretaService.ts. O backend revalida tudo; o preco nunca viaja daqui (sai do cadastro).

export const forecastPoDiretaKeys = {
  destinatarios: (snapshotId: number, productIds: readonly number[]) =>
    ['forecast', 'po-destinatarios', snapshotId, [...productIds].sort((a, b) => a - b).join(',')] as const,
  /** Itens cotados que podem ir junto na PO (PO conjunta) dos itens de preco fechado `productIds`. */
  cotados: (snapshotId: number, productIds: readonly number[]) =>
    ['forecast', 'po-cotados', snapshotId, [...productIds].sort((a, b) => a - b).join(',')] as const,
  /** Prefixo de todas as consultas de cotados (para invalidar depois de um envio). */
  cotadosTodos: ['forecast', 'po-cotados'] as const,
  /** PO conjunta pelo caminho inverso: o que mais pode ir junto na PO da proposta vencedora da Comparacao. */
  daProposta: (quoteResponseId: number) => ['forecast', 'po-proposta', quoteResponseId] as const,
};

/** Maximo de itens num envio (espelha FORECAST_PO_ITENS_MAX do backend). */
export const PO_ITENS_MAX = 50;

/** Quem recebe a PO (a mesma lista que o envio usa; todos os itens do envio sao do mesmo fornecedor). */
export interface ForecastPoDestinatarios {
  fornecedor: string;
  to: { name: string; email: string };
  contactCc: Array<{ name: string; email: string }>;
  /** Equipe COMEX em copia (so os e-mails). */
  comexCc: string[];
  /** Cc final (contatos + COMEX, sem o To). */
  cc: string[];
}

export async function getForecastPoDestinatarios(snapshotId: number, productIds: readonly number[]): Promise<ForecastPoDestinatarios> {
  const r = await api.get<{ data: ForecastPoDestinatarios }>(
    `/v1/forecast/snapshots/${snapshotId}/po-preco-fechado/destinatarios?productIds=${productIds.join(',')}`,
  );
  return r.data;
}

/**
 * Item COTADO da quinzena avaliado para ir na mesma PO dos itens de preco fechado do fornecedor (PO conjunta). Quantidade e
 * preco vem da proposta VENCEDORA e so aparecem para conferencia: nada disso viaja no envio (so `productId` e `quoteResponseId`).
 */
export interface ForecastPoCotado {
  productId: number;
  productName: string;
  quoteRequestId: number;
  requestCode: string;
  /** Proposta vencedora viva (nula quando nao ha). */
  quoteResponseId: number | null;
  elegivel: boolean;
  /** Por que nao pode entrar na PO (nulo quando elegivel). */
  motivo: string | null;
  quantidade: number | null;
  unidade: string | null;
  preco: number | null;
  moeda: string | null;
  incoterm: string | null;
  /**
   * Outros itens que a proposta vencedora desta cotacao cobre e que tambem ficam como "PO enviada" (a PO e da proposta inteira).
   * `mesmaQuinzena`: precisam ir no mesmo envio (grupo); os de outra quinzena so sao avisados. Ausente em backend antigo.
   */
  tambemCobre?: ForecastPoCotadoJunto[];
}

export interface ForecastPoCotadoJunto {
  productId: number;
  nome: string;
  snapshotId: number;
  mesmaQuinzena: boolean;
}

export interface ForecastPoCotadosElegiveis {
  fornecedor: string;
  cotados: ForecastPoCotado[];
}

export async function getForecastPoCotadosElegiveis(snapshotId: number, productIds: readonly number[]): Promise<ForecastPoCotadosElegiveis> {
  const r = await api.get<{ data?: Partial<ForecastPoCotadosElegiveis> }>(
    `/v1/forecast/snapshots/${snapshotId}/po-preco-fechado/cotados-elegiveis?productIds=${productIds.join(',')}`,
  );
  // Resposta sem `cotados` (backend antigo ou GET generico) vale lista vazia: o bloco simplesmente nao aparece.
  return { fornecedor: r?.data?.fornecedor ?? '', cotados: Array.isArray(r?.data?.cotados) ? r.data.cotados : [] };
}

/** Item de preco fechado oferecido na PO da proposta (preco do CADASTRO so para conferencia: nunca viaja no envio). */
export interface ForecastPoFixoDaProposta {
  productId: number;
  nome: string;
  elegivel: boolean;
  /** Por que nao pode entrar (nulo quando elegivel). */
  motivo: string | null;
  /** Quantidade que pre-preenche o campo (kg): analise do Forecast quando existe, senao a sugerida. */
  referenciaKg: number;
  origem: 'analise' | 'sugerida';
  preco: number | null;
  moeda: string | null;
  incoterm: string | null;
  validoAte: string | null;
}

/** Resposta de `GET /v1/forecast/po-preco-fechado/proposta/:quoteResponseId` (PO conjunta aberta pela Comparacao). */
export interface ForecastPoConjuntaDaProposta {
  /** `false` = o modal nao mostra o bloco (so o `motivo`, quando ha). */
  disponivel: boolean;
  motivo: string | null;
  snapshotId: number | null;
  /** Rotulo da quinzena (ex.: 12-1). */
  quinzena: string | null;
  fornecedor: string;
  /** Grupo da cotacao que viaja junto no envio (so `productId` e `quoteResponseId`). */
  cotados: Array<{ productId: number; productName: string; quoteResponseId: number }>;
  /** Itens da cotacao em OUTRA quinzena: ficam como "PO enviada" junto (so aviso). */
  outraQuinzena: Array<{ productId: number; nome: string; snapshotId: number }>;
  fixos: ForecastPoFixoDaProposta[];
}

/** Erro (404 de backend antigo, rede) = o chamador esconde o bloco e o envio segue pela Comparacao normal. */
export async function getForecastPoConjuntaDaProposta(quoteResponseId: number): Promise<ForecastPoConjuntaDaProposta | null> {
  const r = await api.get<{ data?: Partial<ForecastPoConjuntaDaProposta> }>(`/v1/forecast/po-preco-fechado/proposta/${quoteResponseId}`);
  const d = r?.data;
  // Resposta sem o formato esperado (GET generico/backend antigo) = sem bloco.
  if (!d || typeof d.disponivel !== 'boolean') return null;
  return {
    disponivel: d.disponivel,
    motivo: d.motivo ?? null,
    snapshotId: d.snapshotId ?? null,
    quinzena: d.quinzena ?? null,
    fornecedor: d.fornecedor ?? '',
    cotados: Array.isArray(d.cotados) ? d.cotados : [],
    outraQuinzena: Array.isArray(d.outraQuinzena) ? d.outraQuinzena : [],
    fixos: Array.isArray(d.fixos) ? d.fixos : [],
  };
}

/**
 * Corpo do envio: o mesmo da PO ao fornecedor + os itens (um e-mail e um PDF para todos; mesmo fornecedor) e a chave de
 * idempotencia (uma por tentativa). Com varios itens a chave fica em ate 50 caracteres (a de cada PO e derivada dela).
 * `cotados` (opcional): itens cotados do mesmo fornecedor que vao no mesmo e-mail; so e enviado quando ha item marcado.
 */
export type ForecastPoDiretaCorpo = {
  itens: Array<{ productId: number; quantidadeKg: number }>;
  cotados?: Array<{ productId: number; quoteResponseId: number }>;
  chaveEnvio: string;
  subject?: string;
  message?: string;
  forwarderInfo?: string;
  forwarderId?: number;
  fileName: string;
  contentBase64: string;
  fileType: 'application/pdf';
  fileSize: number;
  /** 2o ao 5o PDF da PO (o 1o fica nos campos acima). So' vai quando ha mais de um arquivo. */
  extraAttachments?: Array<{
    fileName: string;
    contentBase64: string;
    fileType: 'application/pdf';
    fileSize: number;
  }>;
};

export interface ForecastPoDiretaItemEnviado {
  productId: number;
  purchaseOrderId: number;
  qtdFinalKg: number | null;
  statusDaDecisao: string | null;
}

export interface ForecastPoDiretaCotadoEnviado {
  productId: number;
  quoteRequestId: number;
  requestCode: string;
  /** `pendente` = o e-mail saiu, mas marcar a cotacao como "PO enviada" falhou (conferir). */
  registro: 'ok' | 'pendente';
}

export interface ForecastPoDiretaEnviada {
  purchaseOrderId: number;
  purchaseOrderIds: number[];
  /** Um item por PO do envio, na ordem pedida. */
  itens: ForecastPoDiretaItemEnviado[];
  /** Itens cotados que foram junto no e-mail (PO conjunta). Ausente em backend antigo; vazio na repeticao (`jaEnviada`). */
  cotados?: ForecastPoDiretaCotadoEnviado[];
  /** `true` quando a mesma chave ja estava enviada: nada foi enviado nem somado de novo. */
  jaEnviada: boolean;
  /** `pendente` = o e-mail saiu, mas o registro de algum item na quinzena falhou (conferir). */
  registro: 'ok' | 'pendente';
  qtdFinalKg: number | null;
  statusDaDecisao: string | null;
  fornecedor: string;
  para: string;
  copia: string[];
}

export async function postForecastPoPrecoFechado(
  snapshotId: number,
  corpo: ForecastPoDiretaCorpo,
): Promise<ForecastPoDiretaEnviada> {
  const r = await api.post<{ data: ForecastPoDiretaEnviada }>(`/v1/forecast/snapshots/${snapshotId}/po-preco-fechado`, corpo);
  return r.data;
}

/** Chave de idempotencia do envio: UUID (ou, sem `crypto.randomUUID`, 32 hex aleatorios). 8 a 64 caracteres seguros. */
export function novaChaveDeEnvio(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return uuid;
  return Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
}

/**
 * Depois de um erro, o proximo envio precisa de chave NOVA quando o servidor respondeu e a PO nao ficou valendo (400, 409 de
 * item/fonte/falha, 502). Sem resposta (rede) ou com 500 ("nao deu para confirmar o envio") a PO pode ter saido: mantem a
 * chave para o servidor reconhecer a repeticao em vez de enviar outra.
 */
export function precisaDeChaveNova(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  return err.status === 400 || err.status === 409 || err.status === 502;
}

function mensagemDoBackend(err: ApiError): string | null {
  const message = messageOf(err);
  return message && message !== `HTTP ${err.status}` ? message : null;
}

export function forecastPoDiretaErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.status) {
      case 401:
        return 'Sua sessão expirou. Entre de novo.';
      case 403:
        return 'Seu perfil não pode enviar Ordem de Compra.';
      case 404:
        return 'Quinzena não encontrada (pode ter sido excluída).';
      case 400:
      case 409:
      case 502:
      case 500:
        return mensagemDoBackend(err) ?? `Pedido recusado pelo servidor (HTTP ${err.status}).`;
      case 413:
        return 'O PDF é grande demais para o envio.';
      default:
        return `Não foi possível enviar a PO (HTTP ${err.status}).`;
    }
  }
  return 'Sem conexão com o servidor. Tente de novo: se a PO já tiver saído, o servidor reconhece a repetição e não envia outra.';
}
