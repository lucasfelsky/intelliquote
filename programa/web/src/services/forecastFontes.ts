import { api, ApiError } from '@/api/client';
import { messageOf } from '@/services/quoteResponses';

/**
 * Espelha `ForecastSourceService.list` (src/services/ForecastSourceService.ts): `GET /forecast/sources`.
 * Fonte = origem/fornecedor do produto no Forecast; o lead time pertence a ela (nao ao produto).
 */
export interface ForecastFonte {
  id: number;
  name: string;
  /** Dias de lead time; `null` = fonte sem lead time cadastrado (nao serve para cadastrar produto). */
  leadTimeDays: number | null;
  clearanceDays: number | null;
  isActive: boolean;
  /** Pais ISO-2 informado na tela (PR 2); opcional: backend antigo nao manda. */
  countryCode?: string | null;
  /** Fornecedor do IntelliQuote ligado a fonte (Enviar PO); opcional: backend antigo pode nao mandar. */
  supplierId?: number | null;
  supplier?: { id: number; name: string } | null;
  _count?: { products: number };
}

/** Espelha `ForecastSourceService.prazoReal`: estatistica de dias de UMA fonte (media por chegada do FUP). */
export interface ForecastPrazoRealEstatistica {
  chegadas: number;
  media: number;
  mediana: number;
  min: number;
  max: number;
  /** Menos chegadas que `minChegadas`: a media nao e confiavel. */
  poucasChegadas: boolean;
}

export type ForecastPrazoRealMotivo = 'sem_quinzena_dbcorp' | 'quinzena_sem_historico';

export interface ForecastPrazoRealFonte {
  sourceId: number;
  nome: string;
  leadTimeDays: number | null;
  clearanceDays: number | null;
  /** Dias ETD -> chegada que o FUP usa hoje para esta fonte (`arrivalFromEtdDays ?? padrao`). */
  etdDiasUsado: number;
  /** `null` = sem quinzena utilizavel; `po`/`etd`/`prontidao` `null` = fonte sem amostra. `prontidao` ausente = backend antigo. */
  real: {
    po: ForecastPrazoRealEstatistica | null;
    etd: ForecastPrazoRealEstatistica | null;
    prontidao?: ForecastPrazoRealEstatistica | null;
  } | null;
}

/** `GET /forecast/sources/prazo-real` (todos os papeis COMEX; so leitura). */
export interface ForecastPrazoReal {
  quinzena: { id: number; label: string; baseDate: string } | null;
  disponivel: boolean;
  motivo: ForecastPrazoRealMotivo | null;
  janelaDias: number;
  minChegadas: number;
  padraoEtdDias: number;
  fontes: ForecastPrazoRealFonte[];
  semFonte: { chegadas: number };
}

export const forecastFontesKeys = {
  todas: ['forecast', 'fontes'] as const,
  prazoReal: ['forecast', 'fontes', 'prazo-real'] as const,
};

export async function listForecastSources(): Promise<ForecastFonte[]> {
  const response = await api.get<{ data: ForecastFonte[] }>('/v1/forecast/sources');
  return response.data;
}

export async function getForecastPrazoReal(): Promise<ForecastPrazoReal> {
  const response = await api.get<{ data: ForecastPrazoReal }>('/v1/forecast/sources/prazo-real');
  return response.data;
}

/** `PATCH /forecast/sources/:id` (admin e comprador; AuditLog no backend). So o lead time. */
export async function patchForecastSourceLeadTime(id: number, leadTimeDays: number): Promise<ForecastFonte> {
  const response = await api.patch<{ data: ForecastFonte }>(`/v1/forecast/sources/${id}`, { leadTimeDays });
  return response.data;
}

/** Fornecedor ativo do IntelliQuote (opcao do seletor de fornecedor da fonte). */
export interface FornecedorAtivo {
  id: number;
  name: string;
}

/**
 * Prefixo `['suppliers']` de proposito: a tela Fornecedores usa `['suppliers', ...]`. NAO usar o prefixo das fontes
 * (`['forecast', 'fontes']`): cada PATCH de fonte invalida esse prefixo e recarregaria a lista de fornecedores.
 */
export const forecastFornecedoresAtivosKey = ['suppliers', 'ativos', 'forecast-fontes'] as const;

const FORNECEDORES_POR_PAGINA = 100;
const FORNECEDORES_MAX_PAGINAS = 50;

function lerFornecedores(linhas: unknown): FornecedorAtivo[] {
  if (!Array.isArray(linhas)) return [];
  const saida: FornecedorAtivo[] = [];
  for (const linha of linhas as Array<{ id?: unknown; name?: unknown }>) {
    if (linha && typeof linha.id === 'number' && typeof linha.name === 'string' && linha.name.trim() !== '') {
      saida.push({ id: linha.id, name: linha.name });
    }
  }
  return saida;
}

/**
 * `GET /v1/suppliers?status=active` paginado (pageSize maximo 100). Aceita a resposta legada (array puro: uma chamada)
 * ou `{ data, pagination: { totalPages } }`. Qualquer outro formato = lista vazia.
 */
export async function listarFornecedoresAtivos(): Promise<FornecedorAtivo[]> {
  const porId = new Map<number, FornecedorAtivo>();
  for (let pagina = 1; pagina <= FORNECEDORES_MAX_PAGINAS; pagina += 1) {
    const resposta = await api.get<unknown>('/v1/suppliers', {
      status: 'active',
      page: String(pagina),
      pageSize: String(FORNECEDORES_POR_PAGINA),
    });
    if (Array.isArray(resposta)) {
      for (const f of lerFornecedores(resposta)) porId.set(f.id, f);
      break;
    }
    const corpo = resposta as { data?: unknown; pagination?: { totalPages?: unknown } } | null;
    if (!corpo || !Array.isArray(corpo.data)) break;
    for (const f of lerFornecedores(corpo.data)) porId.set(f.id, f);
    const totalPages = corpo.pagination?.totalPages;
    if (typeof totalPages === 'number') {
      if (pagina >= totalPages) break;
    } else if (corpo.data.length < FORNECEDORES_POR_PAGINA) {
      break;
    }
  }
  return [...porId.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

/** `PATCH /forecast/sources/:id` so com o fornecedor (admin e comprador): numero liga, `null` desliga. */
export async function patchForecastSourceSupplier(id: number, supplierId: number | null): Promise<ForecastFonte> {
  const response = await api.patch<{ data: ForecastFonte }>(`/v1/forecast/sources/${id}`, { supplierId });
  return response.data;
}

/** Mensagem em portugues para o usuario (o backend responde 400 sem acento: aqui vira texto acentuado). */
export function forecastFornecedorFonteErrorMessage(err: unknown): string {
  if (!(err instanceof ApiError)) return 'Sem conexão com o servidor. Tente de novo.';
  switch (err.status) {
    case 401:
      return 'Sua sessão expirou. Entre de novo.';
    case 403:
      return 'Seu perfil não pode alterar o fornecedor das fontes.';
    case 404:
      return 'Fonte não encontrada (pode ter sido removida).';
    case 400: {
      const message = messageOf(err);
      if (message === 'Fornecedor nao encontrado.') return 'Fornecedor não encontrado (pode ter sido excluído). Escolha outro.';
      if (message === 'Fornecedor invalido.') return 'Fornecedor inválido.';
      if (!message || message === `HTTP ${err.status}`) return `Pedido recusado pelo servidor (HTTP ${err.status}).`;
      return message;
    }
    default:
      return `Não foi possível salvar o fornecedor da fonte (HTTP ${err.status}).`;
  }
}
