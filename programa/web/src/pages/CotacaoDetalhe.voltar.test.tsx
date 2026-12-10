import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfirmProvider } from '@/components/useConfirm';
import CotacaoDetalhe from './CotacaoDetalhe';

vi.mock('@/auth/AuthProvider', () => ({
  useAuth: () => ({ user: { id: 1, name: 'Admin', email: 'a@b.c', role: 'admin' } }),
}));

vi.mock('@/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() },
  ApiError: class ApiError extends Error {},
}));

vi.mock('@/services/dispatch', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/dispatch')>();
  return {
    ...actual,
    previewDispatch: vi.fn(),
    sendDispatch: vi.fn(),
    listPortalTokens: vi.fn().mockResolvedValue([]),
    generatePortalTokens: vi.fn(),
    revokePortalToken: vi.fn(),
    regeneratePortalToken: vi.fn(),
  };
});

import { api } from '@/api/client';

const quoteFixture = {
  id: 1,
  requestCode: 'RFQ-001',
  productName: 'Produto X',
  quantity: 100,
  description: 'Descrição fictícia',
  desiredIncoterm: ['FOB'],
  destinationPort: 'Porto Fictício',
  originPort: 'Origem Fictícia',
  currency: 'USD',
  deadlineAt: null,
  status: 'open',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  closedAt: null,
  createdById: 1,
  items: [],
  quoteResponses: [],
};

const getOk = async (path: string): Promise<unknown> => {
  if (path.startsWith('/v1/quote-requests/')) return quoteFixture;
  if (path === '/api/v1/company-profile') return { dispatchCc: [] };
  if (path === '/v1/item-families') return { data: [] };
  return [];
};

// O botão mora numa <div> sem classe (o guard telaF6 exige regra de CSS para toda classe literal); é o 1º filho da página.
const VOLTAR_SELETOR = '.cotacao-detalhe-page > div:first-child';

function Sonda() {
  const loc = useLocation();
  return <output data-testid="destino">{`${loc.pathname}${loc.search}`}</output>;
}

function renderPage(entrada: string | { pathname: string; state?: unknown }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entrada]}>
        <ConfirmProvider>
          <Routes>
            <Route path="/cotacoes/:id" element={<CotacaoDetalhe />} />
            <Route path="*" element={<Sonda />} />
          </Routes>
        </ConfirmProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function clicarVoltar(container: HTMLElement) {
  const caixa = await waitFor(() => {
    const el = container.querySelector<HTMLElement>(VOLTAR_SELETOR);
    if (!el) throw new Error('botão Voltar ainda não renderizou');
    return el;
  });
  fireEvent.click(within(caixa).getByRole('button', { name: 'Voltar' }));
}

describe('CotacaoDetalhe - botão Voltar', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.get).mockImplementation(getOk as unknown as typeof api.get);
  });

  it('volta para o from informado, com filtros', async () => {
    const { container } = renderPage({ pathname: '/cotacoes/1', state: { from: '/cotacoes?status=fechadas' } });
    await screen.findByRole('heading', { name: 'RFQ-001' });
    await clicarVoltar(container);
    expect((await screen.findByTestId('destino')).textContent).toBe('/cotacoes?status=fechadas');
  });

  it('sem state volta para /cotacoes', async () => {
    const { container } = renderPage('/cotacoes/1');
    await screen.findByRole('heading', { name: 'RFQ-001' });
    await clicarVoltar(container);
    expect((await screen.findByTestId('destino')).textContent).toBe('/cotacoes');
  });

  it.each(['//evil.example', 'https://evil.example'])('from externo (%s) cai em /cotacoes', async (from) => {
    const { container } = renderPage({ pathname: '/cotacoes/1', state: { from } });
    await screen.findByRole('heading', { name: 'RFQ-001' });
    await clicarVoltar(container);
    expect((await screen.findByTestId('destino')).textContent).toBe('/cotacoes');
  });

  it('state com edit e from (Forecast) volta para o Forecast', async () => {
    const { container } = renderPage({
      pathname: '/cotacoes/1',
      state: { edit: true, from: '/forecast?visao=compras' },
    });
    await screen.findByRole('heading', { name: 'RFQ-001' });
    await clicarVoltar(container);
    expect((await screen.findByTestId('destino')).textContent).toBe('/forecast?visao=compras');
  });

  it('o botão é type="button" e o ícone é decorativo', async () => {
    const { container } = renderPage('/cotacoes/1');
    await screen.findByRole('heading', { name: 'RFQ-001' });
    const botao = within(container.querySelector<HTMLElement>(VOLTAR_SELETOR)!).getByRole('button', {
      name: 'Voltar',
    });
    expect(botao.getAttribute('type')).toBe('button');
    expect(botao.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  });

  it('no estado de erro, "Voltar para a lista" respeita o from', async () => {
    vi.mocked(api.get).mockImplementation((() => Promise.reject(new Error('falha'))) as unknown as typeof api.get);
    renderPage({ pathname: '/cotacoes/1', state: { from: '/cotacoes?status=todas&pagina=2' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Voltar para a lista' }));
    expect((await screen.findByTestId('destino')).textContent).toBe('/cotacoes?status=todas&pagina=2');
  });
});
