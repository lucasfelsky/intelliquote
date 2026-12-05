import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Forecast from '../Forecast';

vi.mock('@/auth/AuthProvider', () => ({
  useAuth: () => ({ user: { id: 1, name: 'U', email: 'u@exemplo.invalid', role: 'comprador' } }),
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

// A origem do item (retorno da pagina do item) vale uma vez: a grade da pagina remonta ao abrir/fechar a tela cheia e nao pode
// rolar/focar o item antigo de novo, roubando o foco do botao "Tela cheia". Dados 100% sinteticos.
const MONTHS = {
  consumo: ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7 (ATUAL)'],
  chegada: ['B1', 'B2', 'B3', 'B4', 'B5'],
  programacao: ['C1', 'C2', 'C3', 'C4'],
};

function linha(over: Record<string, unknown> = {}) {
  return {
    linha: 3, O: 100, P: 50, Q: 100, R: 90, S: 80, T: 10, U: 500, chegadas: [0, 0, 0, 0, 0], AA: 5, programacoes: [0, 0, 0, 0], AG: 100,
    projecao: [400, 300, 200, 100, 50, 20], AN: 200, AQ: 30, AP: '2026-11-20', AR: 0, AS: 0, item: 'PRODUTO A', codigos: ['C0001'],
    fonte: 'FONTE 1', status: 'nao', analiseForecast: null, productId: 42, n: 1, historico: [11, 22, 33, 44, 55], obs: '', precoFixo: false,
    sobDemanda: false, sobDemandaMotivo: null, ...over,
  };
}

const LINHAS = [
  linha(),
  linha({ linha: 4, n: 2, item: 'PRODUTO B', codigos: ['C0003'], fonte: 'FONTE 2', status: 'cotando' }),
  linha({ linha: 5, n: 3, item: 'PRODUTO C', codigos: ['C0004'], fonte: 'FONTE 1', Q: 0, AN: null, AP: null }),
];

const detalhe = (id: number) => ({
  id, label: '10-2', baseDate: '2026-10-15', half: 2, origin: 'planilha', hoje: '2026-10-20', months: MONTHS, files: [],
  createdAt: '2026-10-20T12:00:00.000Z', linhas: LINHAS, conferencia: { celulas: 84, batem: 84, porColuna: {}, totalDivergencias: 0, divergencias: [] },
});

const RESUMOS = [
  { id: 7, label: '10-2', baseDate: '2026-10-15T00:00:00.000Z', half: 2, origin: 'planilha', months: MONTHS, files: [], createdById: 1, createdAt: '2026-10-20T12:00:00.000Z' },
];

function renderRota(url: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/forecast" element={<Forecast />} />
          <Route path="/forecast/item/:linha" element={<Forecast />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  get.mockImplementation(async (path: string) => {
    if (path === '/v1/forecast/snapshots') return { data: RESUMOS };
    if (path.endsWith('/pendentes')) return { data: { aplicavel: false } };
    if (path.endsWith('/decisoes')) return { data: [] };
    return { data: detalhe(Number(path.split('/').pop())) };
  });
});

afterEach(() => {
  cleanup();
});

describe('Forecast - origem do item e tela cheia', () => {
  it('item -> aba Painel -> Tela cheia -> Sair: o foco volta ao botao "Tela cheia" (a grade nao rouba o foco com o item antigo)', async () => {
    renderRota('/forecast?quinzena=7');
    fireEvent.click(await screen.findByRole('link', { name: /PRODUTO C/ }));
    await screen.findByRole('heading', { name: 'PRODUTO C' });
    fireEvent.click(screen.getByRole('button', { name: 'Painel' }));
    const link = await screen.findByRole('link', { name: /PRODUTO C/ });
    expect(document.activeElement).toBe(link);

    fireEvent.click(screen.getByRole('button', { name: 'Tela cheia' }));
    const sair = await screen.findByRole('button', { name: 'Sair da tela cheia' });
    fireEvent.click(sair);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Forecast em tela cheia' })).toBeNull());
    const botao = await screen.findByRole('button', { name: 'Tela cheia' });
    await waitFor(() => expect(document.activeElement).toBe(botao));
    expect(document.activeElement?.closest('.fc-grid')).toBeNull();
  });
});
