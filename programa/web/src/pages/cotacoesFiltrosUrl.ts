// Filtros da lista de Cotações na URL (nomes em português, igual a `?aba=`).
// Valor inválido é lido como padrão; padrões ficam omitidos da URL.

export const INCOTERMS = ['EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP'] as const;
export type Incoterm = (typeof INCOTERMS)[number];

export type StatusFilter = 'todas' | 'abertas' | 'fechadas';
export type PoFilter = 'todas' | 'enviada' | 'nao-enviada';

// Padrão da lista: só cotações abertas. Não conta como "filtro ativo" (vazio padrão continua o de sempre).
export const DEFAULT_STATUS_FILTER: StatusFilter = 'abertas';

const PAGINA_MAXIMA = 10000;

export interface FiltrosCotacoes {
  search: string;
  status: StatusFilter;
  incoterm: Incoterm | 'todos';
  po: PoFilter;
  month: string;
  page: number;
}

export const FILTROS_PADRAO: FiltrosCotacoes = {
  search: '',
  status: DEFAULT_STATUS_FILTER,
  incoterm: 'todos',
  po: 'todas',
  month: 'todos',
  page: 1,
};

export function lerFiltros(params: URLSearchParams, mesesValidos: readonly string[]): FiltrosCotacoes {
  const statusRaw = params.get('status');
  const status: StatusFilter = statusRaw === 'todas' || statusRaw === 'fechadas' ? statusRaw : DEFAULT_STATUS_FILTER;

  const incotermRaw = params.get('incoterm') ?? '';
  const incoterm: Incoterm | 'todos' = (INCOTERMS as readonly string[]).includes(incotermRaw)
    ? (incotermRaw as Incoterm)
    : 'todos';

  const poRaw = params.get('po');
  const po: PoFilter = poRaw === 'enviada' || poRaw === 'nao-enviada' ? poRaw : 'todas';

  const monthRaw = params.get('mes') ?? '';
  const month = mesesValidos.includes(monthRaw) ? monthRaw : 'todos';

  const paginaRaw = params.get('pagina') ?? '';
  const paginaNum = /^\d+$/.test(paginaRaw) ? Number(paginaRaw) : 1;
  // Teto de página: acima disso o skip do backend estoura; valor fora do intervalo cai na página padrão.
  const page = Number.isSafeInteger(paginaNum) && paginaNum >= 1 && paginaNum <= PAGINA_MAXIMA ? paginaNum : 1;

  return { search: params.get('busca') ?? '', status, incoterm, po, month, page };
}

export function escreverFiltros(filtros: FiltrosCotacoes): URLSearchParams {
  const params = new URLSearchParams();
  if (filtros.search !== '') params.set('busca', filtros.search);
  if (filtros.status !== DEFAULT_STATUS_FILTER) params.set('status', filtros.status);
  if (filtros.incoterm !== 'todos') params.set('incoterm', filtros.incoterm);
  if (filtros.po !== 'todas') params.set('po', filtros.po);
  if (filtros.month !== 'todos') params.set('mes', filtros.month);
  if (filtros.page >= 2) params.set('pagina', String(filtros.page));
  return params;
}
