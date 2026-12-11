import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import Forecast from '../Forecast';
import { chaveDoFiltro } from '@/test/forecastFiltros';

// Filtro "Só com análise forecast" no Painel: interruptor do menu "Filtros", estado na URL (`analise=1`), AND com chip e busca. Dados 100% sintéticos.

vi.mock('@/auth/AuthProvider', () => ({
  useAuth: () => ({ user: { id: 1, name: 'U', email: 'u@exemplo.invalid', role: 'admin' } }),
}));

vi.mock('@/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() },
  ApiError: class ApiError extends Error {
    status: number;
    body: unknown;
    constructor(status: number, body: unknown, message?: string) {
      super(message ?? `HTTP ${status}`);
      this.status = status;
      this.body = body;
    }
  },
}));

import { api } from '@/api/client';

const get = vi.mocked(api.get);

const MONTHS = {
  consumo: ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7 (ATUAL)'],
  chegada: ['B1', 'B2', 'B3', 'B4', 'B5'],
  programacao: ['C1', 'C2', 'C3', 'C4'],
};

function linha(over: Record<string, unknown> = {}) {
  return {
    linha: 3,
    O: 100, P: 50, Q: 100, R: 90, S: 80, T: 10, U: 500,
    chegadas: [0, 0, 0, 0, 0],
    AA: 5,
    programacoes: [0, 0, 0, 0],
    AG: 100,
    projecao: [400, 300, 200, 100, 50, 20],
    AN: 200, AQ: 30, AP: '2026-11-20', AR: 0, AS: 0,
    item: 'PRODUTO A',
    codigos: ['C0001'],
    fonte: 'FONTE 1',
    status: 'nao',
    analiseForecast: null,
    productId: 42,
    n: 1,
    historico: [11, 22, 33, 44, 55],
    obs: '',
    precoFixo: false,
    sobDemanda: false,
    sobDemandaMotivo: null,
    ...over,
  };
}

// A e B têm quantidade decidida; C não tem productId (nunca casa); D tem decisão mas é "sem venda há 6 meses" (some quando o comprador oculta).
const A = linha();
const B = linha({ linha: 4, n: 2, item: 'PRODUTO B', codigos: ['C0002'], fonte: 'FONTE 2', productId: 43, AN: -40 });
const C = linha({ linha: 5, n: 3, item: 'PRODUTO C', codigos: ['C0003'], fonte: 'FONTE 1', productId: null, AN: -10 });
const D = linha({
  linha: 6, n: 4, item: 'PRODUTO D', codigos: ['C0004'], fonte: 'FONTE 3', productId: 44, O: 0, P: 0, Q: 0, historico: [0, 0, 0, 0, 0], AN: null, AP: null,
});
const LINHAS = [A, B, C];

const resumo = {
  id: 7, label: '11-1', baseDate: '2026-11-15T00:00:00.000Z', half: 1, origin: 'dbcorp', months: MONTHS, files: [], createdById: 1, createdAt: '2026-11-16T12:00:00.000Z',
};
function detalhe(linhas: unknown[]) {
  return {
    id: 7, label: '11-1', baseDate: '2026-11-15', half: 1, origin: 'dbcorp', hoje: '2026-11-16', months: MONTHS, files: [], createdAt: '2026-11-16T12:00:00.000Z',
    linhas,
    conferencia: { celulas: 84, batem: 84, porColuna: {}, totalDivergencias: 0, divergencias: [] },
  };
}
const PENDENTES = {
  aplicavel: true, snapshotId: 7, label: '11-1', itens: [], totalItens: 0, omitidos: 0, soSaldo: { codigos: 0, kg: 0 },
  semVendaRecente: { codigos: 0, vendasAnual: 0 }, regra: { mesesVenda: ['2026-08', '2026-09', '2026-10'], historicoAusente: [], compras: 'fup_em_aberto' },
};

function decisao(productId: number) {
  return {
    productId, quantidadeKg: 1000, status: 'nao', observacao: null, sugeridaKg: 900, demandaKg: 100, decididaPorId: 1,
    criadaEm: '2026-11-16T12:00:00.000Z', atualizadaEm: '2026-11-16T12:00:00.000Z',
  };
}

interface Cenario {
  linhas?: unknown[];
  decisoes?: unknown[];
  decisoesFalha?: boolean;
}

function mockApi({ linhas = LINHAS, decisoes = [decisao(42), decisao(43), decisao(99)], decisoesFalha = false }: Cenario = {}) {
  get.mockImplementation(async (path: string) => {
    if (path === '/v1/forecast/snapshots') return { data: [resumo] };
    if (path === '/v1/forecast/products') return { data: [] };
    if (path.endsWith('/decisoes')) {
      if (decisoesFalha) throw new Error('falha sintética');
      return { data: { decisoes } };
    }
    if (path.endsWith('/pendentes')) return { data: PENDENTES };
    return { data: detalhe(linhas) };
  });
}

function Local() {
  const l = useLocation();
  return <output data-testid="local">{`${l.pathname}${l.search}`}</output>;
}

function renderPainel(url: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Local />
        <Forecast />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const query = () => new URLSearchParams((screen.getByTestId('local').textContent ?? '').split('?')[1] ?? '');
const chaveAnalise = () => chaveDoFiltro(/^Só com análise forecast/);

// O status ("Mostrar itens") e um radio no balao do botao "Filtros": abre o balao se estiver fechado.
function statusDoFiltro(nome: string | RegExp): HTMLInputElement {
  if (!screen.queryByRole('radio', { name: nome })) fireEvent.click(screen.getByTestId('fc-filtros-botao'));
  return screen.getByRole<HTMLInputElement>('radio', { name: nome });
}
const TITULO_INDISPONIVEL = 'Quantidades decididas indisponíveis: o filtro volta quando elas carregarem';
// Abre o balão "Filtros" (se fechado) e espera o interruptor com a contagem esperada.
async function chaveAnaliseCom(nome: string) {
  await screen.findByTestId('fc-filtros-botao');
  if (!screen.queryByRole('group', { name: 'Filtros avançados' })) fireEvent.click(screen.getByTestId('fc-filtros-botao'));
  return screen.findByRole('switch', { name: nome });
}
const itensDaGrade = () =>
  screen.queryAllByRole('link', { name: /PRODUTO [A-D]/ }).map((b) => b.querySelector('.fc-item__nome')?.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mockApi();
});

afterEach(() => {
  cleanup();
});

describe('Painel - filtro "Só com análise forecast"', () => {
  it('a) o interruptor está no menu Filtros (primeiro switch), com a contagem das linhas com decisão (productId nulo não entra), desligado; nada na barra', async () => {
    const { container } = renderPainel('/forecast?quinzena=7');
    await screen.findByText('3 de 3 produtos');
    const chave = await chaveAnaliseCom('Só com análise forecast 2');
    expect(chave.getAttribute('aria-checked')).toBe('false');
    const grupo = screen.getByRole('group', { name: 'Filtros avançados' });
    expect(grupo.contains(chave)).toBe(true);
    expect(within(grupo).getAllByRole('switch')[0]).toBe(chave);
    expect(screen.queryByRole('button', { name: /^Só com análise forecast/ })).toBeNull();
    expect(container.querySelector('.fc-filtros--analise')).toBeNull();
    expect(itensDaGrade()).toEqual(['PRODUTO A', 'PRODUTO B', 'PRODUTO C']);
  });

  it('b) clicar liga (analise=1 na URL, grade só com os 2 itens, "2 de 3 produtos", selo do botão) e clicar de novo remove o parâmetro', async () => {
    renderPainel('/forecast?quinzena=7');
    await chaveAnaliseCom('Só com análise forecast 2');
    // Por padrão "Mostrar produtos sem venda" já vem ligado (1 chave); a de análise soma uma.
    const aria = () => screen.getByTestId('fc-filtros-botao').getAttribute('aria-label');
    expect(aria()).toBe('Filtros avançados: 1 ligado');
    fireEvent.click(chaveAnalise());
    await screen.findByText('2 de 3 produtos');
    expect(chaveAnalise().getAttribute('aria-checked')).toBe('true');
    expect(aria()).toBe('Filtros avançados: 2 ligados');
    expect(query().get('analise')).toBe('1');
    expect(itensDaGrade()).toEqual(['PRODUTO A', 'PRODUTO B']);
    fireEvent.click(chaveAnalise());
    await screen.findByText('3 de 3 produtos');
    expect(chaveAnalise().getAttribute('aria-checked')).toBe('false');
    expect(aria()).toBe('Filtros avançados: 1 ligado');
    expect(query().get('analise')).toBeNull();
    expect(itensDaGrade()).toEqual(['PRODUTO A', 'PRODUTO B', 'PRODUTO C']);
  });

  it('c) combina por AND com o status e com a busca; a contagem dos status não considera o novo filtro', async () => {
    renderPainel('/forecast?quinzena=7&analise=1');
    await screen.findByText('2 de 3 produtos');
    // status "Demanda ≤ 0" casa B e C; só B tem análise
    fireEvent.click(statusDoFiltro('Demanda ≤ 0 2'));
    await waitFor(() => expect(itensDaGrade()).toEqual(['PRODUTO B']));
    expect(screen.getByText('1 de 3 produtos')).toBeTruthy();
    fireEvent.click(statusDoFiltro('Todos 3'));
    // busca "FONTE 1" casa A e C; só A tem análise
    fireEvent.change(screen.getByLabelText('Buscar produto, código, fonte ou grupo'), { target: { value: 'FONTE 1' } });
    await waitFor(() => expect(itensDaGrade()).toEqual(['PRODUTO A']));
    expect(screen.getByText('1 de 3 produtos')).toBeTruthy();
    expect(chaveDoFiltro('Só com análise forecast 2')).toBeTruthy();
  });

  it('d) abrir com analise=1 na URL já filtra e marca o interruptor', async () => {
    renderPainel('/forecast?quinzena=7&analise=1');
    await screen.findByText('2 de 3 produtos');
    expect((await chaveAnaliseCom('Só com análise forecast 2')).getAttribute('aria-checked')).toBe('true');
    expect(itensDaGrade()).toEqual(['PRODUTO A', 'PRODUTO B']);
  });

  it('e) o filtro zera a grade: mensagem própria do estado vazio', async () => {
    renderPainel(`/forecast?quinzena=7&analise=1&busca=${encodeURIComponent('PRODUTO C')}`);
    expect(await screen.findByText('Nenhum produto com análise forecast preenchida com esses filtros.')).toBeTruthy();
    expect(itensDaGrade()).toEqual([]);
    expect(screen.getByText('0 de 3 produtos')).toBeTruthy();
  });

  it('f) sem decisões (erro): o filtro fica suspenso, o interruptor com aria-disabled (não disabled) e contagem "–", clicar não altera a URL e a grade mostra todas as linhas', async () => {
    mockApi({ decisoesFalha: true });
    renderPainel('/forecast?quinzena=7&analise=1');
    const chave = await chaveAnaliseCom('Só com análise forecast –');
    expect(chave.getAttribute('aria-disabled')).toBe('true');
    expect(chave.getAttribute('aria-checked')).toBe('true');
    expect((chave as HTMLButtonElement).disabled).toBe(false);
    expect(chave.getAttribute('title')).toBe(TITULO_INDISPONIVEL);
    fireEvent.click(chave);
    expect(query().get('analise')).toBe('1');
    expect(screen.getByRole('switch', { name: 'Só com análise forecast –' })).toBeTruthy();
    expect(itensDaGrade()).toEqual(['PRODUTO A', 'PRODUTO B', 'PRODUTO C']);
    expect(screen.getByText('3 de 3 produtos')).toBeTruthy();
  });

  it('g) linha oculta pelo filtro de sem venda não entra na contagem (a contagem usa a base visível)', async () => {
    mockApi({ linhas: [A, B, C, D], decisoes: [decisao(42), decisao(43), decisao(44)] });
    // sem ocultar: D (sem venda, com decisão) conta
    const { unmount } = renderPainel('/forecast?quinzena=7');
    await chaveAnaliseCom('Só com análise forecast 3');
    unmount();
    // com "ocultar sem venda" ligado para o usuário 1: D sai da base e da contagem
    localStorage.setItem('iq-forecast-sem-venda:1', 'ocultar');
    renderPainel('/forecast?quinzena=7');
    const chave = await chaveAnaliseCom('Só com análise forecast 2');
    expect(chave.textContent).toBe('Só com análise forecast 2');
    expect(itensDaGrade()).toEqual(['PRODUTO A', 'PRODUTO B', 'PRODUTO C']);
  });
});
