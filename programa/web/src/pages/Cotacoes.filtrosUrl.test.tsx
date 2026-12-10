import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { act } from 'react';
import Cotacoes from './Cotacoes';

vi.mock('@/auth/AuthProvider', () => ({
  useAuth: () => ({ user: { id: 1, name: 'Comprador', email: 'c@b.c', role: 'comprador' } }),
}));
vi.mock('@/components/useConfirm', () => ({ useConfirm: () => async () => true }));
vi.mock('@/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), del: vi.fn() },
  ApiError: class ApiError extends Error {},
}));

import { api } from '@/api/client';

function quote(n: number) {
  return {
    id: n,
    requestCode: `QR-${n}`,
    description: null,
    desiredIncoterm: ['FOB'],
    currency: 'USD',
    deadlineAt: null,
    status: 'open',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    closedAt: null,
    createdById: 1,
    _count: { items: 1, quoteResponses: 0 },
  };
}

function resposta(totalItems = 120) {
  return {
    data: [quote(1), quote(2)],
    pagination: { page: 1, pageSize: 50, totalItems, totalPages: Math.ceil(totalItems / 50) },
  };
}

function Sonda() {
  const loc = useLocation();
  return (
    <>
      <output data-testid="search">{loc.search}</output>
      <output data-testid="state">{JSON.stringify(loc.state)}</output>
    </>
  );
}

// Simula a navegação externa (ex.: clique em "Cotações" na barra lateral).
function IrParaCotacoes() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate('/cotacoes')}>
      ir-cotacoes-limpo
    </button>
  );
}

function renderPage(entrada: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entrada]}>
        <Routes>
          <Route
            path="/cotacoes"
            element={
              <>
                <Cotacoes />
                <Sonda />
                <IrParaCotacoes />
              </>
            }
          />
          <Route path="/cotacoes/:id" element={<Sonda />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function ultimosParams() {
  const calls = vi.mocked(api.get).mock.calls;
  return calls[calls.length - 1]?.[1] as Record<string, string>;
}

describe('Cotações - filtros na URL', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.get).mockImplementation(() => Promise.resolve(resposta()));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('lê os filtros da URL, manda para a API e mostra nos controles', async () => {
    renderPage('/cotacoes?status=todas&incoterm=FOB&po=enviada&busca=soda&pagina=2');
    await screen.findByText('QR-1');
    const params = ultimosParams();
    expect(params).toMatchObject({ incoterm: 'FOB', poSent: 'true', search: 'soda', page: '2' });
    expect(params).not.toHaveProperty('status');
    expect((screen.getByLabelText('Status') as HTMLSelectElement).value).toBe('todas');
    expect((screen.getByLabelText('Incoterm') as HTMLSelectElement).value).toBe('FOB');
    expect((screen.getByLabelText('Filtro de PO enviada') as HTMLSelectElement).value).toBe('enviada');
    expect((screen.getByLabelText('Buscar') as HTMLInputElement).value).toBe('soda');
  });

  it('trocar o status na página 2 remove a página e grava o status na URL', async () => {
    renderPage('/cotacoes?pagina=2');
    await screen.findByText('QR-1');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'fechadas' } });
    await waitFor(() => {
      const search = new URLSearchParams(screen.getByTestId('search').textContent ?? '');
      expect(search.get('status')).toBe('fechadas');
      expect(search.has('pagina')).toBe(false);
    });
  });

  it('valores inválidos na URL viram os padrões e a URL não é reescrita sozinha', async () => {
    renderPage('/cotacoes?status=xyz&incoterm=ABC&po=talvez&pagina=0');
    await screen.findByText('QR-1');
    const params = ultimosParams();
    expect(params).toMatchObject({ status: 'open', page: '1' });
    expect(params).not.toHaveProperty('incoterm');
    expect(params).not.toHaveProperty('poSent');
    expect(screen.getByTestId('search').textContent).toBe('?status=xyz&incoterm=ABC&po=talvez&pagina=0');
  });

  it('"Ver" leva a URL de filtros atual em state.from; "Editar" também, com edit', async () => {
    renderPage('/cotacoes?status=todas&incoterm=FOB');
    await screen.findByText('QR-1');
    fireEvent.click(screen.getAllByRole('button', { name: 'Ver' })[0]!);
    await waitFor(() =>
      expect(JSON.parse(screen.getByTestId('state').textContent ?? 'null')).toEqual({
        from: '/cotacoes?status=todas&incoterm=FOB',
      }),
    );
    cleanup();

    renderPage('/cotacoes?status=todas&incoterm=FOB');
    await screen.findByText('QR-1');
    fireEvent.click(screen.getAllByRole('button', { name: 'Editar' })[0]!);
    await waitFor(() =>
      expect(JSON.parse(screen.getByTestId('state').textContent ?? 'null')).toEqual({
        edit: true,
        from: '/cotacoes?status=todas&incoterm=FOB',
      }),
    );
  });

  it('"Ver" antes do debounce da busca não perde o texto digitado', async () => {
    renderPage('/cotacoes');
    await screen.findByText('QR-1');
    fireEvent.change(screen.getByLabelText('Buscar'), { target: { value: ' soda ' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Ver' })[0]!);
    await waitFor(() =>
      expect(JSON.parse(screen.getByTestId('state').textContent ?? 'null')).toEqual({
        from: `/cotacoes?${new URLSearchParams({ busca: ' soda ' }).toString()}`,
      }),
    );
  });

  it('a busca vai para a URL só depois de 300 ms (299 ms ainda não, 300 ms sim)', async () => {
    renderPage('/cotacoes?pagina=2');
    await screen.findByText('QR-1');
    // Timers falsos só depois do carregamento inicial, antes de digitar.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.change(screen.getByLabelText('Buscar'), { target: { value: 'soda' } });
    // A página sai na hora; a busca ainda não está na URL.
    expect(screen.getByTestId('search').textContent).toBe('');
    act(() => {
      vi.advanceTimersByTime(299);
    });
    expect(screen.getByTestId('search').textContent).toBe('');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(new URLSearchParams(screen.getByTestId('search').textContent ?? '').get('busca')).toBe('soda');
    vi.useRealTimers();
  });

  it('digitar continua funcionando: campo e consulta seguem o texto na hora, sem ser sobrescritos pelo debounce', async () => {
    renderPage('/cotacoes');
    await screen.findByText('QR-1');
    const campo = screen.getByLabelText('Buscar') as HTMLInputElement;
    fireEvent.change(campo, { target: { value: 'so' } });
    await waitFor(() => expect(ultimosParams()).toMatchObject({ search: 'so' }));
    fireEvent.change(campo, { target: { value: 'soda' } });
    expect(campo.value).toBe('soda');
    await waitFor(
      () => expect(new URLSearchParams(screen.getByTestId('search').textContent ?? '').get('busca')).toBe('soda'),
      { timeout: 2000 },
    );
    expect(campo.value).toBe('soda');
    expect(ultimosParams()).toMatchObject({ search: 'soda' });
  });

  it('navegação externa para /cotacoes sem params zera filtros, campo de busca e consulta', async () => {
    renderPage('/cotacoes?busca=soda&status=fechadas');
    await screen.findByText('QR-1');
    expect((screen.getByLabelText('Buscar') as HTMLInputElement).value).toBe('soda');
    expect(ultimosParams()).toMatchObject({ search: 'soda', status: 'closed' });

    vi.mocked(api.get).mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'ir-cotacoes-limpo' }));

    await waitFor(() => expect((screen.getByLabelText('Buscar') as HTMLInputElement).value).toBe(''));
    expect((screen.getByLabelText('Status') as HTMLSelectElement).value).toBe('abertas');
    await waitFor(() => {
      const params = ultimosParams();
      expect(params).toMatchObject({ status: 'open', page: '1' });
      expect(params).not.toHaveProperty('search');
    });
    // A tela não reescreve a URL sozinha.
    expect(screen.getByTestId('search').textContent).toBe('');
  });

  it('mês válido da URL vai para a API; mês fora das opções vira "todos"', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-15T12:00:00.000Z'));
    renderPage('/cotacoes?mes=2026-09');
    await screen.findByText('QR-1');
    expect(ultimosParams()).toMatchObject({ month: '2026-09' });
    cleanup();

    vi.mocked(api.get).mockClear();
    renderPage('/cotacoes?mes=2020-01');
    await screen.findByText('QR-1');
    expect(ultimosParams()).not.toHaveProperty('month');
    expect((screen.getByLabelText('Filtro de mês') as HTMLSelectElement).value).toBe('todos');
  });
});
