import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import Forecast from '../Forecast';
import ForecastRelatorioCompras from './ForecastRelatorioCompras';
import { CLASSE_ENTRADA, TEMPO_DA_ENTRADA_MS } from './forecastEntradaCascata';

// Liga a entrada em cascata ao markup: o cartao nasce com `fcab-entra`, a classe sai depois de TEMPO_DA_ENTRADA_MS e nao volta em re-render
// (filtrar/buscar). Sem isso, a grade do Painel remontada ao sair da tela cheia repetiria a cascata. O CSS esta em ForecastAbasAnimacaoCss.test.ts.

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

// Dados 100% sinteticos.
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
    AN: -40, AQ: 30, AP: '2026-11-20', AR: 0, AS: 0,
    item: 'PRODUTO A',
    codigos: ['C0001'],
    fonte: 'FONTE 1',
    status: 'nao',
    analiseForecast: 50,
    productId: 42,
    n: 1,
    historico: [11, 22, 33, 44, 55],
    obs: '',
    precoFixo: false,
    ...over,
  };
}

const resumo = {
  id: 7, label: '11-1', baseDate: '2026-11-15T00:00:00.000Z', half: 1, origin: 'dbcorp', months: MONTHS, files: [], createdById: 1, createdAt: '2026-11-16T12:00:00.000Z',
};
const detalhe = {
  id: 7, label: '11-1', baseDate: '2026-11-15', half: 1, origin: 'dbcorp', hoje: '2026-11-16', months: MONTHS, files: [], createdAt: '2026-11-16T12:00:00.000Z',
  linhas: [linha(), linha({ linha: 4, n: 2, item: 'PRODUTO B', codigos: ['C0002'], productId: 43 })],
  conferencia: { celulas: 84, batem: 84, porColuna: {}, totalDivergencias: 0, divergencias: [] },
};
const pendentes = {
  aplicavel: true, snapshotId: 7, label: '11-1', itens: [], totalItens: 0, omitidos: 0, soSaldo: { codigos: 0, kg: 0 },
  semVendaRecente: { codigos: 25, vendasAnual: 8230 }, amostrasIgnoradas: { codigos: 16, prefixos: ['AM'] },
  regra: { mesesVenda: ['2026-08', '2026-09', '2026-10'], historicoAusente: [] as string[], compras: 'fup_em_aberto' },
};

function itemRel(n: number) {
  return {
    linha: 2 + n, n, productId: 40 + n, item: `PRODUTO 00${n}`, codigos: [`C000${n}`], status: 'nao', demanda: -40, quantidadeSugerida: 40,
    embalagem: { usada: null, cadastradas: [], multiplas: false }, quantidadeEmbalagens: null, quantidadeFinal: 40, naoFraciona: false,
    ruptura: null, dataLimite: null, vencida: false, leadTimeDias: 30, emAndamento: { chegadas: [], programacoes: [] },
    urgencia: 'no-prazo', diasAteRuptura: null, posicaoUrgencia: n,
  };
}
const relatorio = {
  quinzena: { id: 7, label: '10-2', baseDate: '2026-10-15', half: 2, origin: 'planilha', hoje: '2026-10-20' },
  totais: { itens: 2, fontes: 1, vencidas: 0, semEmbalagem: 2, multiplasEmbalagens: 0, porUrgencia: { 'sem-estoque': 0, critico: 0, atrasado: 0, 'no-prazo': 2 } },
  fora: { semLeadTime: 0, semConsumoSemFalta: 0 },
  urgencia: { diasCritico: 15 },
  grupos: [
    {
      fonte: 'FONTE 001', leadTimeDias: 30, dataLimiteMaisUrgente: null, vencidas: 0, urgenciaMaisAlta: 'no-prazo',
      porUrgencia: { 'sem-estoque': 0, critico: 0, atrasado: 0, 'no-prazo': 2 }, itens: [itemRel(1), itemRel(2)],
    },
  ],
};

// Intercepta SO o timer da entrada (delay = TEMPO_DA_ENTRADA_MS): o teste decide quando ele "dispara" e ve o cancelamento no desmonte.
// O resto (react-query, RTL) segue com os timers reais.
let agendados: Array<{ id: number; fim: () => void }>;
let cancelados: number[];

beforeEach(() => {
  vi.clearAllMocks();
  agendados = [];
  cancelados = [];
  const setReal = window.setTimeout.bind(window);
  const clearReal = window.clearTimeout.bind(window);
  vi.spyOn(window, 'setTimeout').mockImplementation(((fn: () => void, ms?: number, ...resto: unknown[]) => {
    if (ms === TEMPO_DA_ENTRADA_MS) {
      const id = 900_000 + agendados.length;
      agendados.push({ id, fim: fn });
      return id;
    }
    return setReal(fn, ms, ...resto);
  }) as unknown as typeof window.setTimeout);
  vi.spyOn(window, 'clearTimeout').mockImplementation(((id?: number) => {
    if (id !== undefined && id >= 900_000) cancelados.push(id);
    clearReal(id);
  }) as typeof window.clearTimeout);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
const fimDaEntrada = () => act(() => agendados.forEach((a) => a.fim()));

describe('Painel: cartao da grade entra em cascata so uma vez', () => {
  beforeEach(() => {
    get.mockImplementation(async (path: string) => {
      if (path === '/v1/forecast/snapshots') return { data: [resumo] };
      if (path === '/v1/forecast/products') return { data: [] };
      if (path.endsWith('/decisoes')) return { data: { decisoes: [] } };
      if (path.endsWith('/pendentes')) return { data: pendentes };
      return { data: detalhe };
    });
  });

  const cartao = () => document.querySelector('section[aria-label="Produtos da quinzena"]') as HTMLElement;
  const renderPainel = () =>
    render(
      <QueryClientProvider client={client()}>
        <MemoryRouter initialEntries={['/forecast']}>
          <Forecast />
        </MemoryRouter>
      </QueryClientProvider>,
    );

  it('nasce com fcab-entra, perde a classe depois de TEMPO_DA_ENTRADA_MS e ela nao volta ao filtrar/buscar', async () => {
    renderPainel();
    await screen.findByTestId('fc-notas-botao');
    expect(cartao().classList.contains(CLASSE_ENTRADA)).toBe(true);
    expect(agendados).toHaveLength(1);

    fimDaEntrada();
    expect(cartao().classList.contains(CLASSE_ENTRADA)).toBe(false);

    // re-render por busca e por filtro: a classe nao reaparece (a cascata nao repete)
    const busca = cartao().querySelector('input[type="search"]') as HTMLInputElement;
    fireEvent.change(busca, { target: { value: 'PRODUTO B' } });
    expect(screen.getByText('1 de 2 produtos')).toBeTruthy();
    expect(cartao().classList.contains(CLASSE_ENTRADA)).toBe(false);
    fireEvent.change(busca, { target: { value: '' } });
    expect(cartao().classList.contains(CLASSE_ENTRADA)).toBe(false);
    expect(agendados).toHaveLength(1);
  });

  it('cancela o timer da entrada ao desmontar', async () => {
    const { unmount } = renderPainel();
    await screen.findByTestId('fc-notas-botao');
    expect(agendados).toHaveLength(1);
    unmount();
    expect(cancelados).toContain(agendados[0]?.id);
  });
});

describe('Relatorio de compras: cartao do resumo entra em cascata so uma vez', () => {
  beforeEach(() => {
    get.mockImplementation(async (path: string) => {
      if (path.endsWith('/decisoes')) return { data: { decisoes: [] } };
      return { data: relatorio };
    });
  });

  const resumoCartao = () => document.querySelector('.fcr-resumo') as HTMLElement;
  const renderRelatorio = () =>
    render(
      <QueryClientProvider client={client()}>
        <MemoryRouter initialEntries={['/forecast?visao=compras']}>
          <ForecastRelatorioCompras snapshotId={7} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

  it('nasce com fcab-entra so quando o resumo existe (depois do carregamento), perde a classe no prazo e nao a recupera ao buscar', async () => {
    renderRelatorio();
    await screen.findByText(/2 itens em 1 fonte/);
    expect(resumoCartao().classList.contains(CLASSE_ENTRADA)).toBe(true);
    expect(agendados).toHaveLength(1);

    fimDaEntrada();
    expect(resumoCartao().classList.contains(CLASSE_ENTRADA)).toBe(false);

    const busca = resumoCartao().querySelector('input[type="search"]') as HTMLInputElement;
    fireEvent.change(busca, { target: { value: 'PRODUTO 002' } });
    expect(resumoCartao().classList.contains(CLASSE_ENTRADA)).toBe(false);
    fireEvent.change(busca, { target: { value: '' } });
    expect(resumoCartao().classList.contains(CLASSE_ENTRADA)).toBe(false);
    expect(agendados).toHaveLength(1);
  });

  it('cancela o timer da entrada ao desmontar (ref de callback com identidade fixa: um unico agendamento mesmo com re-renders)', async () => {
    const { unmount } = renderRelatorio();
    await screen.findByText(/2 itens em 1 fonte/);
    const busca = resumoCartao().querySelector('input[type="search"]') as HTMLInputElement;
    fireEvent.change(busca, { target: { value: 'x' } });
    fireEvent.change(busca, { target: { value: '' } });
    expect(agendados).toHaveLength(1);
    unmount();
    expect(cancelados).toContain(agendados[0]?.id);
  });
});
