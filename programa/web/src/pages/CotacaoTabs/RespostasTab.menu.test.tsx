import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { RespostasTab } from './RespostasTab';

// Menu "Ações" da linha da tabela: integração aba + menu (condições por papel/estado, PO enviada, Apagar com confirmação).
// Mocks no padrão do RespostasTab.test.tsx; dados fictícios.

let mockRole = 'admin';
const confirmMock = vi.hoisted(() => vi.fn());
vi.mock('@/auth/AuthProvider', () => ({
  useAuth: () => ({ user: { id: 1, name: 'Admin', email: 'a@b.c', role: mockRole } }),
}));
vi.mock('@/services/creditSupport', () => ({
  listCreditSupport: vi.fn(async () => []),
  previewCreditSupport: vi.fn(),
  forwardCreditSupport: vi.fn(),
  revokeCreditSupport: vi.fn(),
  resendCreditSupport: vi.fn(),
  creditSupportQueryKey: (id: number) => ['credit-support', id],
  STATUS_LABELS: { sent: 'Enviado', responded: 'Respondido', expired: 'Expirado', revoked: 'Revogado' },
}));
vi.mock('@/services/creditPartners', () => ({
  listCreditPartners: vi.fn(async () => []),
}));
vi.mock('@/components/useConfirm', () => ({ useConfirm: () => confirmMock }));
vi.mock('@/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
  ApiError: class ApiError extends Error {},
}));
vi.mock('@/services/quoteResponses', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/quoteResponses')>();
  return {
    effectiveOriginPort: actual.effectiveOriginPort,
    isOriginOverride: actual.isOriginOverride,
    listQuoteResponses: vi.fn(),
    createQuoteResponse: vi.fn(),
    deleteQuoteResponse: vi.fn(),
    updateQuoteResponse: vi.fn(),
    INCOTERMS: ['EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP'],
    messageOf: (e: unknown) => String(e),
  };
});
vi.mock('@/services/dispatch', () => ({
  previewQuoteResponseReply: vi.fn(),
  replyToQuoteResponse: vi.fn(),
  getTargetPriceHistory: vi.fn(),
}));

import { api } from '@/api/client';
import { listQuoteResponses, deleteQuoteResponse } from '@/services/quoteResponses';
import { previewQuoteResponseReply, getTargetPriceHistory } from '@/services/dispatch';

const PO_SENT = 'Ordem de Compra já enviada: a proposta não pode mais ser alterada.';

const response = {
  id: 42, quoteRequestId: 99, supplierId: 7,
  offeredPrice: 100, currency: 'USD', exchangeRate: 5,
  freightCost: 10, insuranceCost: 5, otherFees: 2,
  importDuty: 0, ipi: 0, pis: 0, cofins: 0,
  offeredIncoterm: 'FOB' as const, paymentTermsDays: 30, leadTimeDays: 20,
  notes: null, isWinner: false, totalLandedCost: 600,
  submittedAt: '2026-01-01T12:00:00.000Z', version: 1,
  createdAt: '2026-01-01T12:00:00.000Z', updatedAt: '2026-01-01T12:00:00.000Z',
  targetPrice: 90, source: 'manual' as const,
  supplier: { id: 7, name: 'ACME Ltda', country: 'BR', status: 'active' as const },
};
const segunda = {
  ...response,
  id: 43,
  supplierId: 8,
  supplier: { id: 8, name: 'Beta Ltda', country: 'BR', status: 'active' as const },
};

function renderTab(opts: { status?: 'open' | 'closed'; purchaseOrderSentAt?: string | null } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={qc}>
        <RespostasTab
          quoteRequestId={99}
          quoteRequestStatus={opts.status ?? 'open'}
          quoteRequestCurrency="USD"
          productName="Produto X"
          requestCode="RFQ-001"
          purchaseOrderSentAt={opts.purchaseOrderSentAt ?? null}
        />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

const rotulo = (nome = 'ACME Ltda') => `Ações da resposta de ${nome}`;
const abrirMenu = (nome = 'ACME Ltda') => fireEvent.click(screen.getByRole('button', { name: rotulo(nome) }));
const nomesDosItens = () => screen.getAllByRole('menuitem').map((el) => el.textContent);

describe('RespostasTab: menu Ações da linha', () => {
  beforeEach(() => {
    vi.mocked(listQuoteResponses).mockReset();
    vi.mocked(deleteQuoteResponse).mockReset();
    vi.mocked(previewQuoteResponseReply).mockReset();
    vi.mocked(getTargetPriceHistory).mockReset();
    vi.mocked(api.get).mockReset();
    confirmMock.mockReset();
    confirmMock.mockResolvedValue(true);
    mockRole = 'admin';
    vi.mocked(listQuoteResponses).mockResolvedValue([response]);
    vi.mocked(api.get).mockResolvedValue([{ id: 7, name: 'ACME Ltda', status: 'active', country: 'BR' }]);
    vi.mocked(getTargetPriceHistory).mockResolvedValue([]);
    vi.mocked(previewQuoteResponseReply).mockResolvedValue({ to: 'x@acme.com', cc: [], subject: 's', html: '<p>oi</p>', text: 'oi' });
  });

  it('fechado: nenhuma ação avulsa na tabela; só o botão "Ações" dentro de row-actions--nowrap', async () => {
    const { container } = renderTab();
    await screen.findByText('ACME Ltda');
    const tabela = container.querySelector('table.table') as HTMLElement;
    for (const nome of ['Responder', 'Histórico', 'Editar', 'Credit Support', 'Apagar']) {
      expect(within(tabela).queryByRole('button', { name: nome })).toBeNull();
    }
    const acoes = tabela.querySelector('td > .row-actions.row-actions--nowrap') as HTMLElement;
    expect(within(acoes).getAllByRole('button')).toHaveLength(1);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it.each(['admin', 'comprador'])('%s com cotação aberta: Responder, Histórico, Editar, Credit Support e Apagar, com 1 divisor', async (papel) => {
    mockRole = papel;
    renderTab();
    await screen.findByText('ACME Ltda');
    abrirMenu();
    expect(nomesDosItens()).toEqual(['Responder', 'Histórico', 'Editar', 'Credit Support', 'Apagar']);
    expect(screen.getAllByRole('separator')).toHaveLength(1);
  });

  it('viewer: só Responder e Histórico', async () => {
    mockRole = 'viewer';
    renderTab();
    await screen.findByText('ACME Ltda');
    abrirMenu();
    expect(nomesDosItens()).toEqual(['Responder', 'Histórico']);
    expect(screen.queryAllByRole('separator')).toHaveLength(0);
  });

  it('cotação fechada (admin): só Responder e Histórico', async () => {
    renderTab({ status: 'closed' });
    await screen.findByText('ACME Ltda');
    abrirMenu();
    expect(nomesDosItens()).toEqual(['Responder', 'Histórico']);
  });

  it('PO enviada: Editar fica aria-disabled com o motivo no title e na descrição, e clicar não abre o modal de edição', async () => {
    const { container } = renderTab({ purchaseOrderSentAt: '2026-01-10T12:00:00.000Z' });
    await screen.findByText('ACME Ltda');
    abrirMenu();
    const editar = screen.getByRole('menuitem', { name: 'Editar' });
    expect(editar.getAttribute('aria-disabled')).toBe('true');
    expect(editar.title).toBe(PO_SENT);
    expect(document.getElementById(editar.getAttribute('aria-describedby') as string)?.textContent?.trim()).toBe(PO_SENT);
    fireEvent.click(editar);
    expect(screen.getByRole('menu')).toBeTruthy();
    const [dialogA] = Array.from(container.querySelectorAll('dialog'));
    expect(dialogA?.open).toBe(false);
    expect(container.querySelector('.modal-header h2')?.textContent).not.toContain('Editar resposta');
  });

  it('sem PO enviada: Editar abre o modal "Editar resposta — ACME Ltda"', async () => {
    const { container } = renderTab();
    await screen.findByText('ACME Ltda');
    abrirMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Editar' }));
    expect(container.querySelectorAll('dialog')[0]?.querySelector('.modal-header h2')?.textContent).toBe('Editar resposta — ACME Ltda');
  });

  it('Credit Support sem item disponível: aria-disabled com o motivo; clicar não abre o modal', async () => {
    vi.mocked(listQuoteResponses).mockResolvedValue([
      {
        ...response,
        items: [
          {
            id: 701, quoteResponseId: 42, quoteRequestItemId: 5,
            unitPrice: 0, quantity: 0, totalPrice: 0, leadTimeDays: null,
            notes: null, productName: 'Resina Epóxi', targetPrice: null, isUnavailable: true,
          },
        ],
      },
    ]);
    const { container } = renderTab();
    await screen.findByText('ACME Ltda');
    abrirMenu();
    const cs = screen.getByRole('menuitem', { name: 'Credit Support' });
    expect(cs.getAttribute('aria-disabled')).toBe('true');
    expect(cs.title).toBe('Resposta sem itens disponíveis');
    expect(document.getElementById(cs.getAttribute('aria-describedby') as string)?.textContent).toBe('Resposta sem itens disponíveis');
    fireEvent.click(cs);
    expect(screen.queryByRole('heading', { name: /Credit Support —/ })).toBeNull();
    expect(container.querySelectorAll('dialog')).toHaveLength(3);
  });

  it('Apagar com a confirmação negada: pede "Apagar esta resposta?" e não apaga', async () => {
    confirmMock.mockResolvedValue(false);
    renderTab();
    await screen.findByText('ACME Ltda');
    abrirMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Apagar' }));
    await waitFor(() => expect(confirmMock).toHaveBeenCalledWith('Apagar esta resposta?'));
    expect(deleteQuoteResponse).not.toHaveBeenCalled();
  });

  it('Apagar com a confirmação aceita: chama deleteQuoteResponse com o id da resposta', async () => {
    vi.mocked(deleteQuoteResponse).mockResolvedValue(undefined as never);
    renderTab();
    await screen.findByText('ACME Ltda');
    abrirMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Apagar' }));
    await waitFor(() => expect(deleteQuoteResponse).toHaveBeenCalledWith(42));
    expect(confirmMock).toHaveBeenCalledWith('Apagar esta resposta?');
  });

  it('2 respostas: 2 botões com nomes distintos e abrir o 2º (mouseDown fora + clique) deixa só 1 menu', async () => {
    vi.mocked(listQuoteResponses).mockResolvedValue([response, segunda]);
    renderTab();
    await screen.findByText('Beta Ltda');
    expect(screen.getByRole('button', { name: rotulo('ACME Ltda') })).toBeTruthy();
    expect(screen.getByRole('button', { name: rotulo('Beta Ltda') })).toBeTruthy();
    abrirMenu('ACME Ltda');
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    const segundo = screen.getByRole('button', { name: rotulo('Beta Ltda') });
    fireEvent.mouseDown(segundo);
    fireEvent.click(segundo);
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    expect(screen.getByRole('menu').getAttribute('aria-label')).toBe(rotulo('Beta Ltda'));
  });

  it('Responder escolhido pelo menu abre o modal "Responder ACME Ltda" e o menu fecha', async () => {
    const { container } = renderTab();
    await screen.findByText('ACME Ltda');
    abrirMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Responder' }));
    expect(screen.queryByRole('menu')).toBeNull();
    const dialogB = container.querySelectorAll('dialog')[1] as HTMLDialogElement;
    expect(dialogB.open).toBe(true);
    expect(dialogB.querySelector('.modal-header h2')?.textContent).toBe('Responder ACME Ltda');
  });

  it('Histórico escolhido pelo menu abre o modal de histórico de preços', async () => {
    vi.mocked(api.get).mockImplementation((async (path: string) =>
      path.includes('/price-history')
        ? { columns: [], rows: [] }
        : [{ id: 7, name: 'ACME Ltda', status: 'active', country: 'BR' }]) as typeof api.get);
    renderTab();
    await screen.findByText('ACME Ltda');
    abrirMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Histórico' }));
    expect(await screen.findByRole('heading', { name: 'Histórico de preços — ACME Ltda' })).toBeTruthy();
  });
});
