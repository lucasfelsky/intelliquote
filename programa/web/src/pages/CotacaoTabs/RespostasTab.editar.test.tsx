import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { RespostasTab } from './RespostasTab';
import { priceHistoryQueryKey } from '@/services/priceHistory';
import { FEEDBACK_VENCEDORA_DESMARCADA } from './respostaVencedoraEdicao';

let mockRole = 'admin';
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
const { confirmMock } = vi.hoisted(() => ({ confirmMock: vi.fn(async (_options?: unknown) => true) }));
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
    messageOf: (e: unknown) => (e instanceof Error ? e.message : String(e)),
  };
});
vi.mock('@/services/dispatch', () => ({
  previewQuoteResponseReply: vi.fn(),
  replyToQuoteResponse: vi.fn(),
  getTargetPriceHistory: vi.fn(),
}));

import { api } from '@/api/client';
import {
  listQuoteResponses,
  createQuoteResponse,
  updateQuoteResponse,
  type QuoteResponse,
} from '@/services/quoteResponses';

const PO_SENT_TITLE = 'Ordem de Compra já enviada: a proposta não pode mais ser alterada.';
const PO_SENT_ERROR =
  'A Ordem de Compra desta cotação já foi enviada; a proposta não pode mais ser alterada.';

// Resposta manual sem itens (legada).
const response: QuoteResponse = {
  id: 42, quoteRequestId: 99, supplierId: 7,
  offeredPrice: 100, currency: 'USD', exchangeRate: 5,
  freightCost: 10, insuranceCost: 5, otherFees: 2,
  importDuty: 0, ipi: 0, pis: 0, cofins: 0,
  offeredIncoterm: 'FOB', paymentTermsDays: 30, leadTimeDays: 20,
  notes: null, isWinner: false, totalLandedCost: 600,
  submittedAt: '2026-01-01T12:00:00.000Z', version: 1,
  createdAt: '2026-01-01T12:00:00.000Z', updatedAt: '2026-01-01T12:00:00.000Z',
  targetPrice: 90, source: 'manual',
  supplier: { id: 7, name: 'ACME Ltda', country: 'BR', status: 'active' },
};

// Resposta com 2 itens: o 2o esta temporariamente indisponivel.
const withItems: QuoteResponse = {
  ...response,
  items: [
    {
      id: 601, quoteResponseId: 42, quoteRequestItemId: 5,
      unitPrice: 10, quantity: 4, totalPrice: 40, leadTimeDays: 15,
      notes: 'obs item', productName: 'Resina Teste', targetPrice: 9,
    },
    {
      id: 602, quoteResponseId: 42, quoteRequestItemId: 6,
      unitPrice: 0, quantity: 0, totalPrice: 0, leadTimeDays: null,
      notes: null, productName: 'Catalisador Teste', targetPrice: null,
      isUnavailable: true,
    },
  ],
};

function renderTab(
  opts: { status?: 'open' | 'closed'; purchaseOrderSentAt?: string | null } = {},
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
  const utils = render(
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
  return { ...utils, invalidateSpy };
}

function getDialogA(container: HTMLElement): HTMLDialogElement {
  const dialogs = Array.from(container.querySelectorAll('dialog')) as HTMLDialogElement[];
  if (dialogs.length !== 3) throw new Error(`esperado 3 dialogs, achei ${dialogs.length}`);
  return dialogs[0]!;
}

// As acoes da linha vivem no menu "Acoes" (portal no body): abre o menu da resposta e clica no item.
function abrirMenu(nome = 'ACME Ltda') {
  fireEvent.click(screen.getByRole('button', { name: `Ações da resposta de ${nome}` }));
}
function abrirAcao(item: string, nome = 'ACME Ltda') {
  abrirMenu(nome);
  fireEvent.click(screen.getByRole('menuitem', { name: item }));
}

describe('RespostasTab - editar resposta', () => {
  beforeEach(() => {
    vi.mocked(listQuoteResponses).mockReset();
    vi.mocked(createQuoteResponse).mockReset();
    vi.mocked(updateQuoteResponse).mockReset();
    vi.mocked(api.get).mockReset();
    confirmMock.mockReset();
    confirmMock.mockResolvedValue(true);
    mockRole = 'admin';
    vi.mocked(listQuoteResponses).mockResolvedValue([response]);
    vi.mocked(api.get).mockResolvedValue([{ id: 7, name: 'ACME Ltda', status: 'active', country: 'BR' }]);
  });

  it('admin com cotação aberta e sem PO: Editar habilitado abre o modal pré-preenchido', async () => {
    vi.mocked(listQuoteResponses).mockResolvedValue([withItems]);
    const { container, findByText } = renderTab();
    await findByText('ACME Ltda');

    abrirMenu();
    const button = screen.getByRole('menuitem', { name: 'Editar' });
    expect(button.getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(button);

    const dialogA = getDialogA(container);
    expect(dialogA.open).toBe(true);
    expect(dialogA.querySelector('.modal-header h2')?.textContent).toBe('Editar resposta — ACME Ltda');
    expect((dialogA.querySelector('#rf-currency') as HTMLInputElement).value).toBe('USD');
    expect((dialogA.querySelector('#rf-payment') as HTMLInputElement).value).toBe('30');
    expect((dialogA.querySelector('#rf-leadtime') as HTMLInputElement).value).toBe('20');
    expect((dialogA.querySelector('#rf-item-601') as HTMLInputElement).value).toBe('10');
    expect((dialogA.querySelector('#rf-item-602') as HTMLInputElement).disabled).toBe(true);
    expect((dialogA.querySelector('#rf-supplier') as HTMLSelectElement).disabled).toBe(true);
    const price = dialogA.querySelector('#rf-price') as HTMLInputElement;
    expect(price.readOnly).toBe(true);
    expect(price.title).toBe('Soma dos itens');
    expect(Number(price.value)).toBe(40);
    expect(dialogA.textContent).toContain('Salvar alterações');
  });

  it('PO enviada: Editar presente, desabilitado e com o motivo no title', async () => {
    const { findByText } = renderTab({ purchaseOrderSentAt: '2026-01-10T12:00:00.000Z' });
    await findByText('ACME Ltda');
    abrirMenu();
    const button = screen.getByRole('menuitem', { name: 'Editar' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.title).toBe(PO_SENT_TITLE);
    // Leitores de tela: o motivo também é exposto por aria-describedby.
    const describedBy = button.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy as string)?.textContent?.trim()).toBe(PO_SENT_TITLE);
  });

  it('sem PO enviada: Editar não tem aria-describedby', async () => {
    const { findByText } = renderTab();
    await findByText('ACME Ltda');
    abrirMenu();
    expect(screen.getByRole('menuitem', { name: 'Editar' }).hasAttribute('aria-describedby')).toBe(false);
  });

  it('cotação fechada: Editar ausente', async () => {
    const { findByText } = renderTab({ status: 'closed' });
    await findByText('ACME Ltda');
    abrirMenu();
    expect(screen.queryByRole('menuitem', { name: 'Editar' })).toBeNull();
  });

  it('viewer: Editar ausente', async () => {
    mockRole = 'viewer';
    const { findByText } = renderTab();
    await findByText('ACME Ltda');
    abrirMenu();
    expect(screen.queryByRole('menuitem', { name: 'Editar' })).toBeNull();
  });

  it('com itens: salva só os campos permitidos, sem supplierId, quoteRequestId nem offeredPrice', async () => {
    vi.mocked(listQuoteResponses).mockResolvedValue([withItems]);
    vi.mocked(updateQuoteResponse).mockResolvedValue(withItems);
    const { container, findByText } = renderTab();
    await findByText('ACME Ltda');
    abrirAcao('Editar');
    const dialogA = getDialogA(container);

    fireEvent.change(dialogA.querySelector('#rf-item-601') as HTMLInputElement, { target: { value: '12.5' } });
    fireEvent.submit(dialogA.querySelector('form') as HTMLFormElement);

    await waitFor(() => expect(updateQuoteResponse).toHaveBeenCalledTimes(1));
    const [id, payload] = vi.mocked(updateQuoteResponse).mock.calls[0]!;
    expect(id).toBe(42);
    expect(payload.items).toEqual([
      { quoteRequestItemId: 5, unitPrice: 12.5, quantity: 4, leadTimeDays: 15, notes: 'obs item' },
      { quoteRequestItemId: 6, isUnavailable: true, notes: null },
    ]);
    expect(payload).not.toHaveProperty('supplierId');
    expect(payload).not.toHaveProperty('quoteRequestId');
    expect(payload).not.toHaveProperty('offeredPrice');
    expect(payload).not.toHaveProperty('isWinner');
    expect(payload).not.toHaveProperty('targetPrice');
    expect(payload.currency).toBe('USD');
    expect(payload.leadTimeDays).toBe(20);
    expect(payload.notes).toBeNull();
  });

  it('com itens: preço unitário zerado bloqueia o envio', async () => {
    vi.mocked(listQuoteResponses).mockResolvedValue([withItems]);
    const { container, findByText } = renderTab();
    await findByText('ACME Ltda');
    abrirAcao('Editar');
    const dialogA = getDialogA(container);

    fireEvent.change(dialogA.querySelector('#rf-item-601') as HTMLInputElement, { target: { value: '0' } });
    fireEvent.submit(dialogA.querySelector('form') as HTMLFormElement);

    await findByText('Informe um preço unitário maior que zero para cada item disponível.');
    expect(updateQuoteResponse).not.toHaveBeenCalled();
  });

  it('sem itens: salva com o offeredPrice editado', async () => {
    vi.mocked(updateQuoteResponse).mockResolvedValue(response);
    const { container, findByText } = renderTab();
    await findByText('ACME Ltda');
    abrirAcao('Editar');
    const dialogA = getDialogA(container);

    const price = dialogA.querySelector('#rf-price') as HTMLInputElement;
    expect(price.readOnly).toBe(false);
    fireEvent.change(price, { target: { value: '123.45' } });
    fireEvent.submit(dialogA.querySelector('form') as HTMLFormElement);

    await waitFor(() => expect(updateQuoteResponse).toHaveBeenCalledTimes(1));
    const [id, payload] = vi.mocked(updateQuoteResponse).mock.calls[0]!;
    expect(id).toBe(42);
    expect(payload.offeredPrice).toBe(123.45);
    expect(payload.items).toBeUndefined();
    expect(payload).not.toHaveProperty('supplierId');
    expect(payload).not.toHaveProperty('quoteRequestId');
  });

  describe('editar a proposta vencedora', () => {
    const winner: QuoteResponse = { ...response, isWinner: true };

    async function abrirEdicaoDaVencedora(resposta: QuoteResponse = winner) {
      vi.mocked(listQuoteResponses).mockResolvedValue([resposta]);
      const utils = renderTab();
      await utils.findByText('ACME Ltda');
      abrirAcao('Editar');
      return { ...utils, dialogA: getDialogA(utils.container) };
    }

    it('preco alterado: pede confirmacao (1x, texto exato) e depois salva', async () => {
      vi.mocked(updateQuoteResponse).mockResolvedValue(winner);
      const { dialogA } = await abrirEdicaoDaVencedora();

      fireEvent.change(dialogA.querySelector('#rf-price') as HTMLInputElement, { target: { value: '123.45' } });
      fireEvent.submit(dialogA.querySelector('form') as HTMLFormElement);

      await waitFor(() => expect(updateQuoteResponse).toHaveBeenCalledTimes(1));
      expect(confirmMock).toHaveBeenCalledTimes(1);
      expect(confirmMock).toHaveBeenCalledWith({
        title: 'Editar a proposta vencedora',
        message:
          'Ao salvar, esta resposta deixa de ser a vencedora e você precisará decidir de novo na aba Comparação.',
        confirmText: 'Salvar mesmo assim',
        cancelText: 'Voltar',
      });
    });

    it('cancelar a confirmacao nao salva e o modal continua aberto', async () => {
      confirmMock.mockResolvedValue(false);
      const { dialogA } = await abrirEdicaoDaVencedora();

      const price = dialogA.querySelector('#rf-price') as HTMLInputElement;
      fireEvent.change(price, { target: { value: '123.45' } });
      fireEvent.submit(dialogA.querySelector('form') as HTMLFormElement);

      await waitFor(() => expect(confirmMock).toHaveBeenCalledTimes(1));
      expect(updateQuoteResponse).not.toHaveBeenCalled();
      expect(dialogA.open).toBe(true);
      expect(price.value).toBe('123.45');
    });

    it('sem mudanca de condicao: salva direto, sem confirmacao', async () => {
      vi.mocked(updateQuoteResponse).mockResolvedValue(winner);
      const { dialogA } = await abrirEdicaoDaVencedora();

      fireEvent.submit(dialogA.querySelector('form') as HTMLFormElement);

      await waitFor(() => expect(updateQuoteResponse).toHaveBeenCalledTimes(1));
      expect(confirmMock).not.toHaveBeenCalled();
    });

    it('so lead time e observacao alterados: salva direto, sem confirmacao', async () => {
      vi.mocked(updateQuoteResponse).mockResolvedValue(winner);
      const { dialogA } = await abrirEdicaoDaVencedora();

      fireEvent.change(dialogA.querySelector('#rf-leadtime') as HTMLInputElement, { target: { value: '45' } });
      fireEvent.submit(dialogA.querySelector('form') as HTMLFormElement);

      await waitFor(() => expect(updateQuoteResponse).toHaveBeenCalledTimes(1));
      expect(confirmMock).not.toHaveBeenCalled();
    });

    it('resposta nao vencedora com preco alterado: sem confirmacao', async () => {
      vi.mocked(updateQuoteResponse).mockResolvedValue(response);
      const { dialogA } = await abrirEdicaoDaVencedora(response);

      fireEvent.change(dialogA.querySelector('#rf-price') as HTMLInputElement, { target: { value: '123.45' } });
      fireEvent.submit(dialogA.querySelector('form') as HTMLFormElement);

      await waitFor(() => expect(updateQuoteResponse).toHaveBeenCalledTimes(1));
      expect(confirmMock).not.toHaveBeenCalled();
    });

    it('PUT devolve isWinner:false para vencedora: mostra o feedback de decidir de novo', async () => {
      vi.mocked(updateQuoteResponse).mockResolvedValue({ ...winner, isWinner: false });
      const { dialogA, findByText } = await abrirEdicaoDaVencedora();

      fireEvent.change(dialogA.querySelector('#rf-price') as HTMLInputElement, { target: { value: '123.45' } });
      fireEvent.submit(dialogA.querySelector('form') as HTMLFormElement);

      await findByText(FEEDBACK_VENCEDORA_DESMARCADA);
    });

    it('PUT mantem isWinner:true: feedback padrao', async () => {
      vi.mocked(updateQuoteResponse).mockResolvedValue(winner);
      const { dialogA, findByText } = await abrirEdicaoDaVencedora();

      fireEvent.submit(dialogA.querySelector('form') as HTMLFormElement);

      await findByText('Proposta atualizada com sucesso.');
    });
  });

  describe('avisos', () => {
    it('resposta do portal mostra o aviso do portal', async () => {
      vi.mocked(listQuoteResponses).mockResolvedValue([{ ...response, source: 'portal' }]);
      const { container, findByText } = renderTab();
      await findByText('ACME Ltda');
      abrirAcao('Editar');
      const dialogA = getDialogA(container);
      expect(dialogA.textContent).toContain('Resposta recebida pelo portal.');
      expect(dialogA.textContent).not.toContain('Esta é a proposta vencedora.');
    });

    it('proposta vencedora mostra o aviso de vencedora', async () => {
      vi.mocked(listQuoteResponses).mockResolvedValue([{ ...response, isWinner: true }]);
      const { container, findByText } = renderTab();
      await findByText('ACME Ltda');
      abrirAcao('Editar');
      const dialogA = getDialogA(container);
      expect(dialogA.textContent).toContain('Esta é a proposta vencedora.');
      expect(dialogA.textContent).toContain('ela deixa de ser a vencedora e será preciso decidir de novo na aba Comparação.');
      expect(dialogA.textContent).not.toContain('Resposta recebida pelo portal.');
    });

    it('resposta manual não vencedora não mostra aviso', async () => {
      const { container, findByText } = renderTab();
      await findByText('ACME Ltda');
      abrirAcao('Editar');
      const dialogA = getDialogA(container);
      expect(dialogA.querySelector('.alert--info')).toBeNull();
      expect(dialogA.querySelector('.alert--warning')).toBeNull();
    });
  });

  it('erro do backend aparece no formulário e o modal continua aberto', async () => {
    vi.mocked(updateQuoteResponse).mockRejectedValue(new Error(PO_SENT_ERROR));
    const { container, findByText } = renderTab();
    await findByText('ACME Ltda');
    abrirAcao('Editar');
    const dialogA = getDialogA(container);

    fireEvent.submit(dialogA.querySelector('form') as HTMLFormElement);

    await waitFor(() => {
      const alert = dialogA.querySelector('[role="alert"]');
      expect(alert?.textContent).toBe(PO_SENT_ERROR);
    });
    expect(dialogA.open).toBe(true);
  });

  it('"Nova resposta" continua no modo criação e chama createQuoteResponse', async () => {
    vi.mocked(createQuoteResponse).mockResolvedValue({ ...response, id: 77 });
    const { container, findByText, getByRole } = renderTab();
    await findByText('ACME Ltda');
    fireEvent.click(getByRole('button', { name: 'Nova resposta' }));
    const dialogA = getDialogA(container);

    expect(dialogA.querySelector('.modal-header h2')?.textContent).toBe('Nova resposta');
    expect(dialogA.querySelector('#rf-leadtime')).toBeNull();
    await waitFor(() => {
      expect(dialogA.querySelector('#rf-supplier option[value="7"]')).not.toBeNull();
    });
    fireEvent.change(dialogA.querySelector('#rf-supplier') as HTMLSelectElement, { target: { value: '7' } });
    fireEvent.change(dialogA.querySelector('#rf-price') as HTMLInputElement, { target: { value: '100' } });
    fireEvent.submit(dialogA.querySelector('form') as HTMLFormElement);

    await waitFor(() => expect(createQuoteResponse).toHaveBeenCalledTimes(1));
    expect(updateQuoteResponse).not.toHaveBeenCalled();
  });

  it('câmbio com 6 casas: edição usa step="any", o form é válido e o câmbio é preservado no envio', async () => {
    const cambio6 = { ...response, exchangeRate: 5.123456 };
    vi.mocked(listQuoteResponses).mockResolvedValue([cambio6]);
    vi.mocked(updateQuoteResponse).mockResolvedValue(cambio6);
    const { container, findByText } = renderTab();
    await findByText('ACME Ltda');
    abrirAcao('Editar');
    const dialogA = getDialogA(container);

    const exchange = dialogA.querySelector('#rf-exchange') as HTMLInputElement;
    expect(exchange.value).toBe('5.123456');
    expect(exchange.step).toBe('any');
    fireEvent.change(dialogA.querySelector('#rf-payment') as HTMLInputElement, { target: { value: '45' } });
    const form = dialogA.querySelector('form') as HTMLFormElement;
    expect(form.checkValidity()).toBe(true);
    fireEvent.submit(form);

    await waitFor(() => expect(updateQuoteResponse).toHaveBeenCalledTimes(1));
    const [id, payload] = vi.mocked(updateQuoteResponse).mock.calls[0]!;
    expect(id).toBe(42);
    expect(payload.exchangeRate).toBe(5.123456);
    expect(payload.paymentTermsDays).toBe(45);
  });

  it('câmbio no modo "Nova resposta" mantém step="0.0001"', async () => {
    const { container, findByText, getByRole } = renderTab();
    await findByText('ACME Ltda');
    fireEvent.click(getByRole('button', { name: 'Nova resposta' }));
    const exchange = getDialogA(container).querySelector('#rf-exchange') as HTMLInputElement;
    expect(exchange.step).toBe('0.0001');
    fireEvent.change(exchange, { target: { value: '5.123456' } });
    expect(exchange.validity.stepMismatch).toBe(true);
  });

  it('Editar, fechar sem salvar e abrir "Nova resposta": volta ao modo criação com formulário limpo', async () => {
    vi.mocked(listQuoteResponses).mockResolvedValue([withItems]);
    vi.mocked(createQuoteResponse).mockResolvedValue({ ...response, id: 78 });
    const { container, findByText, getByRole } = renderTab();
    await findByText('ACME Ltda');

    abrirAcao('Editar');
    let dialogA = getDialogA(container);
    expect(dialogA.querySelector('.modal-header h2')?.textContent).toBe('Editar resposta — ACME Ltda');
    expect(dialogA.querySelector('#rf-item-601')).not.toBeNull();

    const cancelar = Array.from(dialogA.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Cancelar');
    fireEvent.click(cancelar as HTMLButtonElement);
    dialogA = getDialogA(container);
    expect(dialogA.open).toBe(false);

    fireEvent.click(getByRole('button', { name: 'Nova resposta' }));
    dialogA = getDialogA(container);
    expect(dialogA.open).toBe(true);
    expect(dialogA.querySelector('.modal-header h2')?.textContent).toBe('Nova resposta');
    expect(dialogA.querySelector('#rf-leadtime')).toBeNull();
    expect(dialogA.querySelector('#rf-item-601')).toBeNull();
    const legendas = Array.from(dialogA.querySelectorAll('legend')).map((l) => l.textContent?.trim());
    expect(legendas).not.toContain('Itens');
    expect(dialogA.textContent).not.toContain('Salvar alterações');
    const supplier = dialogA.querySelector('#rf-supplier') as HTMLSelectElement;
    expect(supplier.disabled).toBe(false);
    expect(supplier.value).toBe('');
    const price = dialogA.querySelector('#rf-price') as HTMLInputElement;
    expect(price.readOnly).toBe(false);
    expect(price.value).toBe('');
    expect((dialogA.querySelector('#rf-freight') as HTMLInputElement).value).toBe('0');
    expect((dialogA.querySelector('#rf-exchange') as HTMLInputElement).value).toBe('');

    await waitFor(() => {
      expect(dialogA.querySelector('#rf-supplier option[value="7"]')).not.toBeNull();
    });
    fireEvent.change(supplier, { target: { value: '7' } });
    fireEvent.change(price, { target: { value: '100' } });
    fireEvent.submit(dialogA.querySelector('form') as HTMLFormElement);

    await waitFor(() => expect(createQuoteResponse).toHaveBeenCalledTimes(1));
    expect(updateQuoteResponse).not.toHaveBeenCalled();
  });

  it('salvar edição invalida respostas, comparação, cotação, credit support e histórico', async () => {
    vi.mocked(updateQuoteResponse).mockResolvedValue(response);
    const { container, findByText, invalidateSpy } = renderTab();
    await findByText('ACME Ltda');
    abrirAcao('Editar');
    const dialogA = getDialogA(container);
    invalidateSpy.mockClear();
    fireEvent.submit(dialogA.querySelector('form') as HTMLFormElement);

    await waitFor(() => expect(updateQuoteResponse).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(dialogA.open).toBe(false));
    const keys = invalidateSpy.mock.calls.map((call) => (call[0] as { queryKey: unknown[] }).queryKey);
    expect(keys).toEqual(
      expect.arrayContaining([
        ['quote-responses'],
        ['comparison-preview', 99],
        ['quote-request', 99],
        ['credit-support', 99],
        [...priceHistoryQueryKey(42)],
      ]),
    );
    expect(keys).toHaveLength(5);
  });
});
