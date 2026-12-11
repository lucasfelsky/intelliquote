import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { RespostasTab } from './RespostasTab';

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
vi.mock('@/components/useConfirm', () => ({ useConfirm: () => async () => true }));
vi.mock('@/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
  ApiError: class ApiError extends Error {},
}));
vi.mock('@/services/quoteResponses', async (importOriginal) => {
  // Helpers puros de origem vem do modulo real; o resto segue mockado.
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
import { listQuoteResponses, createQuoteResponse } from '@/services/quoteResponses';
import { previewQuoteResponseReply, replyToQuoteResponse, getTargetPriceHistory } from '@/services/dispatch';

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

// Resposta multi-item (2 QuoteResponseItem) -- usada nos testes de target
// price POR ITEM da modal "Responder".
const multiItemResponse = {
  ...response,
  id: 43,
  items: [
    {
      id: 501, quoteResponseId: 43, quoteRequestItemId: 5,
      unitPrice: 10, quantity: 4, totalPrice: 40, leadTimeDays: 15,
      notes: null, productName: 'Resina Epóxi', targetPrice: null,
    },
    {
      id: 502, quoteResponseId: 43, quoteRequestItemId: 6,
      unitPrice: 20, quantity: 2, totalPrice: 40, leadTimeDays: 10,
      notes: null, productName: 'Catalisador Y', targetPrice: null,
    },
  ],
};

function renderTab(quoteRequestStatus: 'open' | 'closed' = 'open') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={qc}>
        <RespostasTab
          quoteRequestId={99}
          quoteRequestStatus={quoteRequestStatus}
          quoteRequestCurrency="USD"
          productName="Produto X"
          requestCode="RFQ-001"
        />
      </QueryClientProvider>
    </MemoryRouter>
  );
}

function getDialogs(container: HTMLElement): [HTMLDialogElement, HTMLDialogElement, HTMLDialogElement] {
  const dialogs = Array.from(container.querySelectorAll('dialog')) as HTMLDialogElement[];
  if (dialogs.length !== 3) throw new Error(`esperado 3 dialogs, achei ${dialogs.length}`);
  return [dialogs[0]!, dialogs[1]!, dialogs[2]!]; // ordem do JSX: [0] = formulário, [1] = responder, [2] = itens
}

describe('RespostasTab', () => {
  beforeEach(() => {
    vi.mocked(listQuoteResponses).mockReset();
    vi.mocked(createQuoteResponse).mockReset();
    vi.mocked(previewQuoteResponseReply).mockReset();
    vi.mocked(replyToQuoteResponse).mockReset();
    vi.mocked(getTargetPriceHistory).mockReset();
    vi.mocked(api.get).mockReset();
    mockRole = 'admin';

    vi.mocked(listQuoteResponses).mockResolvedValue([response]);
    vi.mocked(api.get).mockResolvedValue([{ id: 7, name: 'ACME Ltda', status: 'active', country: 'BR' }]);
    vi.mocked(getTargetPriceHistory).mockResolvedValue([]);
    vi.mocked(previewQuoteResponseReply).mockResolvedValue({
      to: 'x@acme.com',
      cc: [],
      subject: 's',
      html: '<p>oi</p>',
      text: 'oi',
    });
  });

  it('1. todos fechados no load', async () => {
    const { container, findByText } = renderTab();
    await findByText('ACME Ltda');
    expect(container.querySelectorAll('dialog').length).toBe(3);
    const [dialogA, dialogB, dialogC] = getDialogs(container);
    expect(dialogA.open).toBe(false);
    expect(dialogB.open).toBe(false);
    expect(dialogC.open).toBe(false);
  });

  it('2. "+ Nova resposta" abre o modal A', async () => {
    const { container, findByText, getByRole } = renderTab();
    await findByText('ACME Ltda');
    fireEvent.click(getByRole('button', { name: 'Nova resposta' }));
    const [dialogA] = getDialogs(container);
    expect(dialogA.open).toBe(true);
    const heading = dialogA.querySelector('.modal-header h2');
    expect(heading?.textContent).toBe('Nova resposta');
  });

  describe('câmbio opcional no modal "Nova resposta"', () => {
    async function openFilledForm(exchange: string) {
      const view = renderTab();
      await view.findByText('ACME Ltda');
      fireEvent.click(view.getByRole('button', { name: 'Nova resposta' }));
      const [dialogA] = getDialogs(view.container);
      await waitFor(() => {
        expect(dialogA.querySelector('#rf-supplier option[value="7"]')).not.toBeNull();
      });
      const field = (id: string) => dialogA.querySelector(`#${id}`) as HTMLInputElement;
      fireEvent.change(field('rf-supplier'), { target: { value: '7' } });
      fireEvent.change(field('rf-price'), { target: { value: '100' } });
      fireEvent.change(field('rf-currency'), { target: { value: 'USD' } });
      fireEvent.change(field('rf-exchange'), { target: { value: exchange } });
      return { ...view, dialogA, field };
    }

    it('a. USD com câmbio vazio não bloqueia e envia exchangeRate undefined', async () => {
      vi.mocked(createQuoteResponse).mockResolvedValue({ ...response, id: 77 });
      const { dialogA, queryByText } = await openFilledForm('');
      fireEvent.submit(dialogA.querySelector('form') as HTMLFormElement);

      await waitFor(() => expect(createQuoteResponse).toHaveBeenCalledTimes(1));
      expect(queryByText(/Informe a taxa de câmbio/)).toBeNull();
      const payload = vi.mocked(createQuoteResponse).mock.calls[0]![0];
      expect(payload.exchangeRate).toBeUndefined();
      expect(payload.currency).toBe('USD');
    });

    it('b. câmbio 0 mostra erro e não chama create', async () => {
      const { dialogA, findByText } = await openFilledForm('0');
      fireEvent.submit(dialogA.querySelector('form') as HTMLFormElement);

      expect(await findByText('A taxa de câmbio informada deve ser maior que zero.')).toBeTruthy();
      expect(createQuoteResponse).not.toHaveBeenCalled();
    });

    it('c. o rótulo indica que o câmbio é opcional', async () => {
      const { dialogA } = await openFilledForm('');
      const label = dialogA.querySelector('label[for="rf-exchange"]');
      expect(label?.textContent).toContain('opcional');
    });
  });

  it('3. clicar no nome do fornecedor abre o pop-up de itens com fallback (resposta manual sem items)', async () => {
    const { container, findByText, getByRole } = renderTab();
    await findByText('ACME Ltda');
    fireEvent.click(getByRole('button', { name: 'ACME Ltda' }));
    const [, , dialogC] = getDialogs(container);
    expect(dialogC.open).toBe(true);
    const heading = dialogC.querySelector('.modal-header h2');
    expect(heading?.textContent).toBe('Itens — ACME Ltda');
    const rows = within(dialogC).getAllByRole('row');
    // 1 linha de cabeçalho + 1 linha de fallback (resposta sem QuoteResponseItem)
    expect(rows.length).toBe(2);
    expect(within(dialogC).getByText('Produto X')).toBeTruthy();
    expect(within(dialogC).getAllByText('100,00 USD').length).toBe(2);
  });

  it('3b. pop-up de itens usa response.items quando presentes', async () => {
    vi.mocked(listQuoteResponses).mockResolvedValue([{
      ...response,
      items: [{
        id: 1, quoteResponseId: 42, quoteRequestItemId: 5,
        unitPrice: 10, quantity: 4, totalPrice: 40, leadTimeDays: 15,
        notes: null, productName: 'Resina Epóxi',
      }],
    }]);
    const { container, findByText, getByRole } = renderTab();
    await findByText('ACME Ltda');
    fireEvent.click(getByRole('button', { name: 'ACME Ltda' }));
    const [, , dialogC] = getDialogs(container);
    expect(within(dialogC).getByText('Resina Epóxi')).toBeTruthy();
    expect(within(dialogC).getByText('40,00 USD')).toBeTruthy();
  });

  it('3c. normalizeResponse repassa incotermPrices e o pop-up mostra a coluna (2 incoterms)', async () => {
    const actual = await vi.importActual<typeof import('@/services/quoteResponses')>(
      '@/services/quoteResponses',
    );
    const normalized = actual.normalizeResponse({
      ...response,
      items: [{
        id: 1, quoteResponseId: 42, quoteRequestItemId: 5,
        unitPrice: '10.00', quantity: 4, totalPrice: '40.00', leadTimeDays: 15,
        notes: null, quoteRequestItem: { productName: 'Resina Epóxi' },
        incotermPrices: [
          { incoterm: 'FOB', unitPrice: '10.00', totalPrice: '40.00' },
          { incoterm: 'CIF', unitPrice: '12.50', totalPrice: '50.00' },
        ],
      }],
    });
    expect(normalized.items?.[0]?.incotermPrices).toHaveLength(2);

    vi.mocked(listQuoteResponses).mockResolvedValue([normalized]);
    const { container, findByText, getByRole } = renderTab();
    await findByText('ACME Ltda');
    fireEvent.click(getByRole('button', { name: 'ACME Ltda' }));
    const [, , dialogC] = getDialogs(container);
    expect(within(dialogC).getByText('Preços por incoterm')).toBeTruthy();
    expect(within(dialogC).getByText('FOB: 10,00 USD · CIF: 12,50 USD')).toBeTruthy();
  });

  it('3d. item legado (incotermPrices nulo) normaliza para null e o pop-up fica sem a coluna', async () => {
    const actual = await vi.importActual<typeof import('@/services/quoteResponses')>(
      '@/services/quoteResponses',
    );
    const normalized = actual.normalizeResponse({
      ...response,
      items: [{
        id: 1, quoteResponseId: 42, quoteRequestItemId: 5,
        unitPrice: '10.00', quantity: 4, totalPrice: '40.00', leadTimeDays: 15,
        notes: null, quoteRequestItem: { productName: 'Resina Epóxi' },
        incotermPrices: null,
      }],
    });
    expect(normalized.items?.[0]?.incotermPrices).toBeNull();

    vi.mocked(listQuoteResponses).mockResolvedValue([normalized]);
    const { container, findByText, getByRole } = renderTab();
    await findByText('ACME Ltda');
    fireEvent.click(getByRole('button', { name: 'ACME Ltda' }));
    const [, , dialogC] = getDialogs(container);
    expect(within(dialogC).getByText('Resina Epóxi')).toBeTruthy();
    expect(within(dialogC).queryByText('Preços por incoterm')).toBeNull();
  });

  it('4. modal A é wide', async () => {
    const { container, findByText, getByRole } = renderTab();
    await findByText('ACME Ltda');
    fireEvent.click(getByRole('button', { name: 'Nova resposta' }));
    const [dialogA] = getDialogs(container);
    expect(dialogA.className).toContain('modal-dialog--wide');
  });

  it('5. modal A sem título duplicado', async () => {
    const { container, findByText, getByRole } = renderTab();
    await findByText('ACME Ltda');
    fireEvent.click(getByRole('button', { name: 'Nova resposta' }));
    const [dialogA] = getDialogs(container);
    expect(dialogA.querySelectorAll('h2').length).toBe(1);
  });

  it('6. "Cancelar" do modal A fecha e não submete', async () => {
    const { container, findByText, getByRole } = renderTab();
    await findByText('ACME Ltda');
    fireEvent.click(getByRole('button', { name: 'Nova resposta' }));
    const [dialogA] = getDialogs(container);
    expect(dialogA.open).toBe(true);
    fireEvent.click(within(dialogA).getByRole('button', { name: 'Cancelar' }));
    expect(dialogA.open).toBe(false);
    expect(createQuoteResponse).not.toHaveBeenCalled();
  });

  it('7. "Responder" abre o modal B: título dinâmico + wide + dispara o preview', async () => {
    const { container, findByText, getByRole } = renderTab();
    await findByText('ACME Ltda');
    fireEvent.click(getByRole('button', { name: 'Responder' }));
    const [, dialogB] = getDialogs(container);
    expect(dialogB.open).toBe(true);
    const heading = dialogB.querySelector('.modal-header h2');
    expect(heading?.textContent).toBe('Responder ACME Ltda');
    expect(dialogB.className).toContain('modal-dialog--wide');
    await waitFor(() =>
      expect(previewQuoteResponseReply).toHaveBeenCalledWith(42, {
        subject: '',
        message: '',
        targetPrice: 90,
      })
    );
  });

  it('8. fallback do nome quando supplier é undefined', async () => {
    vi.mocked(listQuoteResponses).mockResolvedValue([{ ...response, supplier: undefined }]);
    const { container, findByText, getByRole } = renderTab();
    await findByText('Fornecedor #7');
    fireEvent.click(getByRole('button', { name: 'Responder' }));
    const [, dialogB] = getDialogs(container);
    const heading = dialogB.querySelector('.modal-header h2');
    expect(heading?.textContent).toBe('Responder Fornecedor #7');
  });

  it('9. guard de null do modal B: children só existem depois de abrir', async () => {
    const { container, findByText, getByRole } = renderTab();
    await findByText('ACME Ltda');
    const [, dialogBClosed] = getDialogs(container);
    expect(dialogBClosed.querySelector('#replySubject')).toBeNull();
    fireEvent.click(getByRole('button', { name: 'Responder' }));
    const [, dialogBOpen] = getDialogs(container);
    expect(dialogBOpen.querySelector('#replySubject')).not.toBeNull();
  });

  it('10. query gated + botão × do componente compartilhado', async () => {
    const { container, findByText, getByRole } = renderTab();
    await findByText('ACME Ltda');
    expect(getTargetPriceHistory).not.toHaveBeenCalled();
    fireEvent.click(getByRole('button', { name: 'Responder' }));
    await waitFor(() => expect(getTargetPriceHistory).toHaveBeenCalledWith(42));
    const [, dialogB] = getDialogs(container);
    fireEvent.click(within(dialogB).getByLabelText('Fechar'));
    expect(dialogB.open).toBe(false);
  });

  it('11. tabela dentro de .table-wrapper e acoes com --nowrap', async () => {
    const { container, findByText } = renderTab();
    await findByText('ACME Ltda');
    const table = container.querySelector('table.table');
    expect(table?.parentElement?.classList.contains('table-wrapper')).toBe(true);
    expect(container.querySelector('.row-actions')?.classList.contains('row-actions--nowrap')).toBe(true);
  });

  it('12. modal Responder com resposta multi-item usa campo por item (nao o campo unico) e dispara preview com itemTargets', async () => {
    vi.mocked(listQuoteResponses).mockResolvedValue([multiItemResponse]);
    const { container, findByText, getByRole } = renderTab();
    await findByText('ACME Ltda');
    fireEvent.click(getByRole('button', { name: 'Responder' }));
    const [, dialogB] = getDialogs(container);
    expect(dialogB.open).toBe(true);

    // Campo unico nao existe; um input por item existe.
    expect(dialogB.querySelector('#replyTargetPrice')).toBeNull();
    expect(dialogB.querySelector('#replyItemTarget-501')).not.toBeNull();
    expect(dialogB.querySelector('#replyItemTarget-502')).not.toBeNull();
    expect(within(dialogB).getByText('Resina Epóxi')).toBeTruthy();
    expect(within(dialogB).getByText('Catalisador Y')).toBeTruthy();

    await waitFor(() =>
      expect(previewQuoteResponseReply).toHaveBeenCalledWith(43, {
        subject: '',
        message: '',
        itemTargets: [
          { quoteResponseItemId: 501, targetPrice: null },
          { quoteResponseItemId: 502, targetPrice: null },
        ],
      })
    );
  });

  it('13. Enviar e-mail em resposta multi-item manda itemTargets preenchidos (nao targetPrice agregado)', async () => {
    vi.mocked(listQuoteResponses).mockResolvedValue([multiItemResponse]);
    vi.mocked(replyToQuoteResponse).mockResolvedValue({ status: 'sent', to: 'x@acme.com', cc: [] });
    const { container, findByText, getByRole } = renderTab();
    await findByText('ACME Ltda');
    fireEvent.click(getByRole('button', { name: 'Responder' }));
    const [, dialogB] = getDialogs(container);

    fireEvent.change(within(dialogB).getByLabelText('Resina Epóxi'), { target: { value: '8.5' } });
    fireEvent.change(within(dialogB).getByLabelText('Catalisador Y'), { target: { value: '18' } });

    // O assunto padrao chega do preview (backend); o botao so habilita depois.
    await waitFor(() => expect((dialogB.querySelector('#replySubject') as HTMLInputElement).value).toBe('s'));
    fireEvent.click(within(dialogB).getByRole('button', { name: 'Enviar e-mail' }));

    await waitFor(() =>
      expect(replyToQuoteResponse).toHaveBeenCalledWith(43, {
        subject: 's',
        message: '',
        itemTargets: [
          { quoteResponseItemId: 501, targetPrice: 8.5 },
          { quoteResponseItemId: 502, targetPrice: 18 },
        ],
      })
    );
  });
  describe('preco-alvo como campo de texto com virgula (ajuste pos-I-67)', () => {
    async function abrirResponder(r: typeof response) {
      vi.mocked(listQuoteResponses).mockResolvedValue([r]);
      vi.mocked(replyToQuoteResponse).mockResolvedValue({ status: 'sent', to: 'x@acme.com', cc: [] });
      const { container, findByText, getByRole } = renderTab();
      await findByText('ACME Ltda');
      fireEvent.click(getByRole('button', { name: 'Responder' }));
      const [, dialogB] = getDialogs(container);
      await waitFor(() => expect((dialogB.querySelector('#replySubject') as HTMLInputElement).value).toBe('s'));
      return dialogB;
    }

    it('campo unico e type=text com inputMode=decimal (sem step/min)', async () => {
      const unico = await abrirResponder(response);
      const campoUnico = unico.querySelector('#replyTargetPrice') as HTMLInputElement;
      expect(campoUnico.type).toBe('text');
      expect(campoUnico.getAttribute('inputmode')).toBe('decimal');
      expect(campoUnico.hasAttribute('step')).toBe(false);
      expect(campoUnico.hasAttribute('min')).toBe(false);
    });

    it('campo por item (multi-item) tambem e type=text com inputMode=decimal', async () => {
      const dialogB = await abrirResponder(multiItemResponse);
      for (const id of [501, 502]) {
        const campo = dialogB.querySelector(`#replyItemTarget-${id}`) as HTMLInputElement;
        expect(campo.type).toBe('text');
        expect(campo.getAttribute('inputmode')).toBe('decimal');
      }
    });

    it.each([
      ['2,10', 2.1],
      ['2.10', 2.1],
      ['  3,5 ', 3.5],
      ['', null],
      ['   ', null],
      ['abc', null],
      ['1,2,3', null],
    ])('campo unico: "%s" vai ao backend como %s', async (digitado, esperado) => {
      const dialogB = await abrirResponder(response);
      fireEvent.change(dialogB.querySelector('#replyTargetPrice') as HTMLInputElement, { target: { value: digitado } });
      fireEvent.click(within(dialogB).getByRole('button', { name: 'Enviar e-mail' }));
      await waitFor(() =>
        expect(replyToQuoteResponse).toHaveBeenCalledWith(42, { subject: 's', message: '', targetPrice: esperado })
      );
    });

    it('campo unico: "Atualizar preview" tambem normaliza a virgula', async () => {
      const dialogB = await abrirResponder(response);
      fireEvent.change(dialogB.querySelector('#replyTargetPrice') as HTMLInputElement, { target: { value: '2,10' } });
      fireEvent.click(within(dialogB).getByRole('button', { name: 'Atualizar preview' }));
      await waitFor(() => expect(previewQuoteResponseReply).toHaveBeenCalledTimes(2));
      expect(previewQuoteResponseReply).toHaveBeenLastCalledWith(42, { subject: 's', message: '', targetPrice: 2.1 });
    });

    it('campo unico pre-preenchido mostra virgula decimal (90 -> 90,00) e o envio sem editar manda o mesmo numero', async () => {
      const dialogB = await abrirResponder(response);
      expect((dialogB.querySelector('#replyTargetPrice') as HTMLInputElement).value).toBe('90,00');
      fireEvent.click(within(dialogB).getByRole('button', { name: 'Enviar e-mail' }));
      await waitFor(() =>
        expect(replyToQuoteResponse).toHaveBeenCalledWith(42, { subject: 's', message: '', targetPrice: 90 })
      );
    });

    it('campo por item pre-preenchido mostra virgula decimal (1.78 -> 1,78; 2.1 -> 2,10; 1234.5 sem milhar) e o round-trip preserva o numero', async () => {
      const comAlvos = {
        ...multiItemResponse,
        items: [
          { ...multiItemResponse.items[0]!, targetPrice: 1.78 },
          { ...multiItemResponse.items[1]!, targetPrice: 1234.5 },
        ],
      };
      const dialogB = await abrirResponder(comAlvos);
      expect((within(dialogB).getByLabelText('Resina Epóxi') as HTMLInputElement).value).toBe('1,78');
      expect((within(dialogB).getByLabelText('Catalisador Y') as HTMLInputElement).value).toBe('1234,50');
      fireEvent.click(within(dialogB).getByRole('button', { name: 'Enviar e-mail' }));
      await waitFor(() =>
        expect(replyToQuoteResponse).toHaveBeenCalledWith(43, {
          subject: 's',
          message: '',
          itemTargets: [
            { quoteResponseItemId: 501, targetPrice: 1.78 },
            { quoteResponseItemId: 502, targetPrice: 1234.5 },
          ],
        })
      );
    });

    it('por item: "2,10", "2.10", vazio e texto invalido (preview e envio)', async () => {
      const dialogB = await abrirResponder(multiItemResponse);
      fireEvent.change(within(dialogB).getByLabelText('Resina Epóxi'), { target: { value: '2.10' } });
      fireEvent.change(within(dialogB).getByLabelText('Catalisador Y'), { target: { value: '' } });
      fireEvent.click(within(dialogB).getByRole('button', { name: 'Atualizar preview' }));
      await waitFor(() =>
        expect(previewQuoteResponseReply).toHaveBeenLastCalledWith(43, {
          subject: 's',
          message: '',
          itemTargets: [
            { quoteResponseItemId: 501, targetPrice: 2.1 },
            { quoteResponseItemId: 502, targetPrice: null },
          ],
        })
      );

      fireEvent.change(within(dialogB).getByLabelText('Resina Epóxi'), { target: { value: '2,10' } });
      fireEvent.change(within(dialogB).getByLabelText('Catalisador Y'), { target: { value: 'abc' } });
      fireEvent.click(within(dialogB).getByRole('button', { name: 'Enviar e-mail' }));
      await waitFor(() =>
        expect(replyToQuoteResponse).toHaveBeenCalledWith(43, {
          subject: 's',
          message: '',
          itemTargets: [
            { quoteResponseItemId: 501, targetPrice: 2.1 },
            { quoteResponseItemId: 502, targetPrice: null },
          ],
        })
      );
    });
  });

  describe('assunto padrao do envio inicial e rotulo do alvo (1 item)', () => {
    const DISPATCH_SUBJECT = 'Sourcing request QR-1 - Produto X';

    it('abre com o assunto vazio, preenche com o assunto devolvido pelo preview e mostra "Assunto:" no preview', async () => {
      vi.mocked(previewQuoteResponseReply).mockResolvedValue({
        to: 'x@acme.com', cc: [], subject: DISPATCH_SUBJECT, html: '<p>oi</p>', text: 'oi',
      });
      const { container, findByText, getByRole } = renderTab();
      await findByText('ACME Ltda');
      fireEvent.click(getByRole('button', { name: 'Responder' }));
      const [, dialogB] = getDialogs(container);

      // Sem calculo local: o primeiro preview vai com assunto vazio.
      await waitFor(() =>
        expect(previewQuoteResponseReply).toHaveBeenCalledWith(42, {
          subject: '',
          message: '',
          targetPrice: 90,
        })
      );
      const subjectInput = dialogB.querySelector('#replySubject') as HTMLInputElement;
      await waitFor(() => expect(subjectInput.value).toBe(DISPATCH_SUBJECT));
      expect(await within(dialogB).findByText(DISPATCH_SUBJECT, { selector: 'strong' })).toBeTruthy();
      expect(within(dialogB).getByText(/Assunto:/)).toBeTruthy();
    });

    it('assunto editado vai no envio e nao e sobrescrito por novo preview', async () => {
      vi.mocked(previewQuoteResponseReply).mockResolvedValue({
        to: 'x@acme.com', cc: [], subject: DISPATCH_SUBJECT, html: '<p>oi</p>', text: 'oi',
      });
      vi.mocked(replyToQuoteResponse).mockResolvedValue({ status: 'sent', to: 'x@acme.com', cc: [] });
      const { container, findByText, getByRole } = renderTab();
      await findByText('ACME Ltda');
      fireEvent.click(getByRole('button', { name: 'Responder' }));
      const [, dialogB] = getDialogs(container);
      const subjectInput = dialogB.querySelector('#replySubject') as HTMLInputElement;
      await waitFor(() => expect(subjectInput.value).toBe(DISPATCH_SUBJECT));

      fireEvent.change(subjectInput, { target: { value: 'Contraproposta - Produto X' } });
      fireEvent.click(within(dialogB).getByRole('button', { name: 'Atualizar preview' }));
      await waitFor(() => expect(previewQuoteResponseReply).toHaveBeenCalledTimes(2));
      expect(previewQuoteResponseReply).toHaveBeenLastCalledWith(42, {
        subject: 'Contraproposta - Produto X',
        message: '',
        targetPrice: 90,
      });
      expect(subjectInput.value).toBe('Contraproposta - Produto X');

      fireEvent.click(within(dialogB).getByRole('button', { name: 'Enviar e-mail' }));
      await waitFor(() =>
        expect(replyToQuoteResponse).toHaveBeenCalledWith(42, {
          subject: 'Contraproposta - Produto X',
          message: '',
          targetPrice: 90,
        })
      );
    });

    it('proposta de 1 item: o campo unico leva o nome do item no rotulo (mesmo id e payload agregado)', async () => {
      vi.mocked(listQuoteResponses).mockResolvedValue([
        {
          ...response,
          id: 47,
          items: [
            {
              id: 801, quoteResponseId: 47, quoteRequestItemId: 5,
              unitPrice: 10, quantity: 4, totalPrice: 40, leadTimeDays: 15,
              notes: null, productName: 'Resina Epóxi', targetPrice: null,
            },
          ],
        },
      ]);
      const { container, findByText, getByRole } = renderTab();
      await findByText('ACME Ltda');
      fireEvent.click(getByRole('button', { name: 'Responder' }));
      const [, dialogB] = getDialogs(container);

      expect(dialogB.querySelector('#replyTargetPrice')).not.toBeNull();
      expect(dialogB.querySelector('#replyItemTarget-801')).toBeNull();
      expect(within(dialogB).getByText('Preço-alvo — Resina Epóxi (opcional)')).toBeTruthy();
    });

    it('proposta sem itens (legada) mantem o rotulo generico', async () => {
      const { container, findByText, getByRole } = renderTab();
      await findByText('ACME Ltda');
      fireEvent.click(getByRole('button', { name: 'Responder' }));
      const [, dialogB] = getDialogs(container);
      expect(within(dialogB).getByText('Preço-alvo (opcional)')).toBeTruthy();
    });
  });

  describe('origem do fornecedor (informativa)', () => {
    const originItems = [
      {
        id: 601, quoteResponseId: 44, quoteRequestItemId: 5,
        unitPrice: 10, quantity: 4, totalPrice: 40, leadTimeDays: 15,
        notes: null, productName: 'Resina Epóxi', originPort: null,
      },
      {
        id: 602, quoteResponseId: 44, quoteRequestItemId: 6,
        unitPrice: 20, quantity: 2, totalPrice: 40, leadTimeDays: 10,
        notes: null, productName: 'Catalisador Y', originPort: 'Ningbo',
      },
    ];

    it('14. mostra "Origem: Shanghai" e o badge "1 item de outra origem"', async () => {
      vi.mocked(listQuoteResponses).mockResolvedValue([
        { ...response, id: 44, originPort: 'Shanghai', items: originItems },
      ]);
      const { findByText } = renderTab();
      await findByText('Origem: Shanghai');
      await findByText('1 item de outra origem');
    });

    it('15. pop-up de itens: coluna Origem (herdado sem badge; override com "difere da geral")', async () => {
      vi.mocked(listQuoteResponses).mockResolvedValue([
        { ...response, id: 44, originPort: 'Shanghai', items: originItems },
      ]);
      const { container, findByText, getByRole } = renderTab();
      await findByText('ACME Ltda');
      fireEvent.click(getByRole('button', { name: 'ACME Ltda' }));
      const [, , dialogC] = getDialogs(container);
      expect(within(dialogC).getByRole('columnheader', { name: 'Origem' })).toBeTruthy();
      const rows = within(dialogC).getAllByRole('row');
      const inherited = rows.find((row) => row.textContent?.includes('Resina Epóxi'))!;
      const overridden = rows.find((row) => row.textContent?.includes('Catalisador Y'))!;
      expect(inherited.textContent).toContain('Shanghai');
      expect(inherited.textContent).not.toContain('difere da geral');
      expect(overridden.textContent).toContain('Ningbo');
      expect(overridden.textContent).toContain('difere da geral');
    });

    it('16. resposta legada (tudo null): "Origem: —", sem badge e sem coluna Origem', async () => {
      vi.mocked(listQuoteResponses).mockResolvedValue([
        {
          ...response, id: 45, originPort: null,
          items: originItems.map((item) => ({ ...item, originPort: null })),
        },
      ]);
      const { container, findByText, getByRole, queryByText } = renderTab();
      await findByText('Origem: —');
      expect(queryByText(/de outra origem/)).toBeNull();
      fireEvent.click(getByRole('button', { name: 'ACME Ltda' }));
      const [, , dialogC] = getDialogs(container);
      expect(within(dialogC).queryByRole('columnheader', { name: 'Origem' })).toBeNull();
    });

    it('17. normalizeResponse mapeia originPort geral e do item (ausente -> null)', async () => {
      const actual = await vi.importActual<typeof import('@/services/quoteResponses')>(
        '@/services/quoteResponses',
      );
      const normalized = actual.normalizeResponse({
        ...response,
        originPort: ' Shanghai ',
        items: [
          { id: 1, quoteResponseId: 42, quoteRequestItemId: 5, unitPrice: '1', quantity: 1, totalPrice: '1', originPort: 'Ningbo' },
          { id: 2, quoteResponseId: 42, quoteRequestItemId: 6, unitPrice: '1', quantity: 1, totalPrice: '1' },
        ],
      });
      expect(normalized.originPort).toBe('Shanghai');
      expect(normalized.items?.map((item) => item.originPort)).toEqual(['Ningbo', null]);
      expect(actual.normalizeResponse({ ...response }).originPort).toBeNull();
      expect(actual.isOriginOverride('shanghai', 'Shanghai ')).toBe(false);
      expect(actual.isOriginOverride('Ningbo', 'Shanghai')).toBe(true);
      expect(actual.isOriginOverride('Ningbo', null)).toBe(true);
      expect(actual.effectiveOriginPort(null, 'Shanghai')).toBe('Shanghai');
      expect(actual.effectiveOriginPort(' Ningbo ', 'Shanghai')).toBe('Ningbo');
    });
  });

  describe('Credit Support (botao + modal condicional)', () => {
    it('CS-a. admin + cotacao aberta: botao "Credit Support" na linha da resposta (habilitado com item disponivel)', async () => {
      vi.mocked(listQuoteResponses).mockResolvedValue([multiItemResponse]);
      const { findByText, getByRole, container } = renderTab();
      await findByText('ACME Ltda');
      const button = getByRole('button', { name: 'Credit Support' }) as HTMLButtonElement;
      expect(button.disabled).toBe(false);
      // Fechado: apenas os 3 dialogs de sempre (modal novo nao montado).
      expect(container.querySelectorAll('dialog').length).toBe(3);
    });

    it('CS-b. cotacao fechada: botao ausente', async () => {
      const { findByText, queryByRole } = renderTab('closed');
      await findByText('ACME Ltda');
      expect(queryByRole('button', { name: 'Credit Support' })).toBeNull();
    });

    it('CS-c. viewer: botao ausente', async () => {
      mockRole = 'viewer';
      const { findByText, queryByRole } = renderTab();
      await findByText('ACME Ltda');
      expect(queryByRole('button', { name: 'Credit Support' })).toBeNull();
    });

    it('CS-d. clicar abre o modal (4o dialog apenas enquanto aberto) com o titulo do fornecedor', async () => {
      vi.mocked(listQuoteResponses).mockResolvedValue([multiItemResponse]);
      const { findByText, findByRole, getByRole, container } = renderTab();
      await findByText('ACME Ltda');
      fireEvent.click(getByRole('button', { name: 'Credit Support' }));
      expect(await findByRole('heading', { name: 'Credit Support — ACME Ltda' })).toBeTruthy();
      const dialogs = container.querySelectorAll('dialog');
      expect(dialogs.length).toBe(4);
      fireEvent.click(within(dialogs[3] as HTMLElement).getByRole('button', { name: 'Cancelar' }));
      await waitFor(() => expect(container.querySelectorAll('dialog').length).toBe(3));
    });

    it('CS-e. resposta sem item disponivel (legada ou tudo indisponivel): botao desabilitado', async () => {
      vi.mocked(listQuoteResponses).mockResolvedValue([
        {
          ...response,
          id: 46,
          items: [
            {
              id: 701, quoteResponseId: 46, quoteRequestItemId: 5,
              unitPrice: 0, quantity: 0, totalPrice: 0, leadTimeDays: null,
              notes: null, productName: 'Resina Epóxi', targetPrice: null, isUnavailable: true,
            },
          ],
        },
      ]);
      const { findByText, getByRole } = renderTab();
      await findByText('ACME Ltda');
      const button = getByRole('button', { name: 'Credit Support' }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(button.title).toBe('Resposta sem itens disponíveis');
    });
  });
});

describe('RespostasTab - item temporariamente indisponivel', () => {
  const unavailableItems = (allUnavailable: boolean) => [
    {
      id: 701, quoteResponseId: 46, quoteRequestItemId: 5,
      unitPrice: allUnavailable ? 0 : 10, quantity: allUnavailable ? 0 : 4,
      totalPrice: allUnavailable ? 0 : 40, leadTimeDays: allUnavailable ? null : 15,
      notes: null, productName: 'Resina Epóxi', targetPrice: null,
      isUnavailable: allUnavailable,
    },
    {
      id: 702, quoteResponseId: 46, quoteRequestItemId: 6,
      unitPrice: 0, quantity: 0, totalPrice: 0, leadTimeDays: null,
      notes: null, productName: 'Catalisador Y', targetPrice: null,
      isUnavailable: true,
    },
  ];

  beforeEach(() => {
    vi.mocked(listQuoteResponses).mockReset();
    vi.mocked(previewQuoteResponseReply).mockReset();
    vi.mocked(replyToQuoteResponse).mockReset();
    vi.mocked(getTargetPriceHistory).mockReset();
    vi.mocked(api.get).mockReset();
    vi.mocked(api.get).mockResolvedValue([{ id: 7, name: 'ACME Ltda', status: 'active', country: 'BR' }]);
    vi.mocked(getTargetPriceHistory).mockResolvedValue([]);
    vi.mocked(previewQuoteResponseReply).mockResolvedValue({
      to: 'x@acme.com', cc: [], subject: 's', html: '<p>oi</p>', text: 'oi',
    });
  });

  it('18. badge na linha: "1 item indisponível" (parcial) e "Todos os itens indisponíveis"', async () => {
    vi.mocked(listQuoteResponses).mockResolvedValue([
      { ...response, id: 46, items: unavailableItems(false) },
    ]);
    const first = renderTab();
    await first.findByText('1 item indisponível');
    first.unmount();

    vi.mocked(listQuoteResponses).mockResolvedValue([
      { ...response, id: 46, items: unavailableItems(true) },
    ]);
    const second = renderTab();
    await second.findByText('Todos os itens indisponíveis');
  });

  it('19. resposta sem item indisponivel nao mostra badge de indisponibilidade', async () => {
    vi.mocked(listQuoteResponses).mockResolvedValue([multiItemResponse]);
    const { findByText, queryByText } = renderTab();
    await findByText('ACME Ltda');
    expect(queryByText(/indisponíve/)).toBeNull();
  });

  it('20. pop-up de itens: item indisponivel mostra "—" nos valores e o badge "Temporariamente indisponível"', async () => {
    vi.mocked(listQuoteResponses).mockResolvedValue([
      { ...response, id: 46, items: unavailableItems(false) },
    ]);
    const { container, findByText, getByRole } = renderTab();
    await findByText('ACME Ltda');
    fireEvent.click(getByRole('button', { name: 'ACME Ltda' }));
    const [, , dialogC] = getDialogs(container);
    const bodyRows = within(dialogC).getAllByRole('row').slice(1);
    expect(bodyRows).toHaveLength(2);
    // disponivel: valores normais
    expect(within(bodyRows[0]!).getByText('40,00 USD')).toBeTruthy();
    expect(within(bodyRows[0]!).queryByText('Temporariamente indisponível')).toBeNull();
    // indisponivel: sem 0,00 USD; "—" em qtd/preco/total/lead time e badge junto ao produto
    expect(within(bodyRows[1]!).getByText('Temporariamente indisponível')).toBeTruthy();
    expect(within(bodyRows[1]!).queryByText('0,00 USD')).toBeNull();
    const cells = Array.from(bodyRows[1]!.querySelectorAll('td')).map((td) => td.textContent);
    expect(cells.slice(1)).toEqual(['—', '—', '—', '—']);
  });

  it('21. modal Responder multi-item: alvo do item indisponivel desabilitado e fora do payload do preview/envio', async () => {
    vi.mocked(listQuoteResponses).mockResolvedValue([
      { ...response, id: 46, items: unavailableItems(false) },
    ]);
    vi.mocked(replyToQuoteResponse).mockResolvedValue({ status: 'sent', to: 'x@acme.com', cc: [] });
    const { container, findByText, getByRole } = renderTab();
    await findByText('ACME Ltda');
    fireEvent.click(getByRole('button', { name: 'Responder' }));
    const [, dialogB] = getDialogs(container);

    const unavailableInput = dialogB.querySelector('#replyItemTarget-702') as HTMLInputElement;
    expect(unavailableInput.disabled).toBe(true);
    expect((dialogB.querySelector('#replyItemTarget-701') as HTMLInputElement).disabled).toBe(false);
    expect(within(dialogB).getByText('Catalisador Y (temporariamente indisponível)')).toBeTruthy();

    await waitFor(() =>
      expect(previewQuoteResponseReply).toHaveBeenCalledWith(46, {
        subject: '',
        message: '',
        itemTargets: [{ quoteResponseItemId: 701, targetPrice: null }],
      })
    );

    fireEvent.change(dialogB.querySelector('#replyItemTarget-701') as HTMLInputElement, { target: { value: '8.5' } });
    await waitFor(() => expect((dialogB.querySelector('#replySubject') as HTMLInputElement).value).toBe('s'));
    fireEvent.click(within(dialogB).getByRole('button', { name: 'Enviar e-mail' }));
    await waitFor(() =>
      expect(replyToQuoteResponse).toHaveBeenCalledWith(46, {
        subject: 's',
        message: '',
        itemTargets: [{ quoteResponseItemId: 701, targetPrice: 8.5 }],
      })
    );
  });

  it('22. normalizeResponse mapeia isUnavailable por item (ausente -> false)', async () => {
    const actual = await vi.importActual<typeof import('@/services/quoteResponses')>(
      '@/services/quoteResponses',
    );
    const normalized = actual.normalizeResponse({
      ...response,
      items: [
        { id: 1, quoteResponseId: 42, quoteRequestItemId: 5, unitPrice: '0', quantity: 0, totalPrice: '0', isUnavailable: true },
        { id: 2, quoteResponseId: 42, quoteRequestItemId: 6, unitPrice: '1', quantity: 1, totalPrice: '1' },
      ],
    });
    expect(normalized.items?.map((item) => item.isUnavailable)).toEqual([true, false]);
  });
});

describe('RespostasTab - DG informado pelo fornecedor', () => {
  const dgItems = [
    {
      id: 801, quoteResponseId: 46, quoteRequestItemId: 5,
      unitPrice: 10, quantity: 4, totalPrice: 40, leadTimeDays: 15,
      notes: null, productName: 'Resina Epóxi', targetPrice: null,
      isUnavailable: false, isDangerousGood: true,
    },
    {
      id: 802, quoteResponseId: 46, quoteRequestItemId: 6,
      unitPrice: 5, quantity: 2, totalPrice: 10, leadTimeDays: 7,
      notes: null, productName: 'Catalisador Y', targetPrice: null,
      isUnavailable: false, isDangerousGood: false,
    },
    {
      id: 803, quoteResponseId: 46, quoteRequestItemId: 7,
      unitPrice: 0, quantity: 0, totalPrice: 0, leadTimeDays: null,
      notes: null, productName: 'Solvente Z', targetPrice: null,
      isUnavailable: true, isDangerousGood: true,
    },
  ];

  beforeEach(() => {
    vi.mocked(listQuoteResponses).mockReset();
    vi.mocked(api.get).mockReset();
    vi.mocked(api.get).mockResolvedValue([{ id: 7, name: 'ACME Ltda', status: 'active', country: 'BR' }]);
    vi.mocked(getTargetPriceHistory).mockReset();
    vi.mocked(getTargetPriceHistory).mockResolvedValue([]);
  });

  it('23. badge "1 item DG" na linha (item indisponivel nao conta como DG)', async () => {
    vi.mocked(listQuoteResponses).mockResolvedValue([{ ...response, id: 46, items: dgItems }]);
    const { findByText, getByTestId } = renderTab();
    await findByText('ACME Ltda');
    expect(getByTestId('dg-count-badge').textContent).toBe('1 item DG');
  });

  it('24. sem nenhum item DG nao mostra badge nem coluna DG', async () => {
    vi.mocked(listQuoteResponses).mockResolvedValue([multiItemResponse]);
    const { container, findByText, getByRole, queryByTestId } = renderTab();
    await findByText('ACME Ltda');
    expect(queryByTestId('dg-count-badge')).toBeNull();
    fireEvent.click(getByRole('button', { name: 'ACME Ltda' }));
    const [, , dialogC] = getDialogs(container);
    expect(within(dialogC).queryByRole('columnheader', { name: 'DG' })).toBeNull();
  });

  it('25. pop-up de itens: coluna DG com selo no DG, "Não" no não DG e "—" no indisponivel', async () => {
    vi.mocked(listQuoteResponses).mockResolvedValue([{ ...response, id: 46, items: dgItems }]);
    const { container, findByText, getByRole } = renderTab();
    await findByText('ACME Ltda');
    fireEvent.click(getByRole('button', { name: 'ACME Ltda' }));
    const [, , dialogC] = getDialogs(container);
    expect(within(dialogC).getByRole('columnheader', { name: 'DG' })).toBeTruthy();
    const bodyRows = within(dialogC).getAllByRole('row').slice(1);
    expect(bodyRows).toHaveLength(3);
    const dgCell = (rowEl: HTMLElement) => rowEl.querySelectorAll('td')[5]?.textContent;
    expect(dgCell(bodyRows[0]!)).toBe('DG');
    expect(dgCell(bodyRows[1]!)).toBe('Não');
    expect(dgCell(bodyRows[2]!)).toBe('—');
  });

  it('26. normalizeResponse mapeia isDangerousGood por item (ausente -> false; indisponivel -> false)', async () => {
    const actual = await vi.importActual<typeof import('@/services/quoteResponses')>(
      '@/services/quoteResponses',
    );
    const normalized = actual.normalizeResponse({
      ...response,
      items: [
        { id: 1, quoteResponseId: 42, quoteRequestItemId: 5, unitPrice: '1', quantity: 1, totalPrice: '1', isDangerousGood: true },
        { id: 2, quoteResponseId: 42, quoteRequestItemId: 6, unitPrice: '1', quantity: 1, totalPrice: '1' },
        { id: 3, quoteResponseId: 42, quoteRequestItemId: 7, unitPrice: '0', quantity: 0, totalPrice: '0', isUnavailable: true, isDangerousGood: true },
      ],
    });
    expect(normalized.items?.map((item) => item.isDangerousGood)).toEqual([true, false, false]);
  });
});

describe('RespostasTab - botao "Historico" (modal de historico de precos, montado so quando aberto)', () => {
  beforeEach(() => {
    vi.mocked(listQuoteResponses).mockReset();
    vi.mocked(getTargetPriceHistory).mockReset();
    vi.mocked(api.get).mockReset();
    mockRole = 'admin';
    vi.mocked(listQuoteResponses).mockResolvedValue([response]);
    // Fornecedores (GET /suppliers) e historico de preco (GET .../price-history) passam pelo mesmo api.get.
    vi.mocked(api.get).mockImplementation((async (path: string) =>
      path.includes('/price-history')
        ? { columns: [], rows: [] }
        : [{ id: 7, name: 'ACME Ltda', status: 'active', country: 'BR' }]) as typeof api.get);
    vi.mocked(getTargetPriceHistory).mockResolvedValue([]);
  });

  it('H-a. viewer + cotacao fechada: botao "Histórico" presente (leitura, todos os papeis)', async () => {
    mockRole = 'viewer';
    const { findByText, getByRole, queryByRole } = renderTab('closed');
    await findByText('ACME Ltda');
    const button = getByRole('button', { name: 'Histórico' }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(button.title).toBe('Histórico de preços desta resposta');
    expect(queryByRole('button', { name: 'Credit Support' })).toBeNull();
  });

  it('H-b. clicar monta o 4o dialog com o titulo do fornecedor; fechar volta a 3', async () => {
    const { findByText, findByRole, getByRole, container } = renderTab();
    await findByText('ACME Ltda');
    fireEvent.click(getByRole('button', { name: 'Histórico' }));
    expect(await findByRole('heading', { name: 'Histórico de preços — ACME Ltda' })).toBeTruthy();
    const dialogs = container.querySelectorAll('dialog');
    expect(dialogs.length).toBe(4);
    await within(dialogs[3] as HTMLElement).findByText('Histórico disponível a partir das próximas respostas ou edições.');
    expect(vi.mocked(api.get)).toHaveBeenCalledWith('/v1/quote-responses/42/price-history');
    const closeButtons = within(dialogs[3] as HTMLElement).getAllByRole('button', { name: 'Fechar' });
    fireEvent.click(closeButtons[closeButtons.length - 1]!);
    await waitFor(() => expect(container.querySelectorAll('dialog').length).toBe(3));
  });

  it('H-c. sem clique continuam 3 dialogs', async () => {
    const { findByText, container } = renderTab();
    await findByText('ACME Ltda');
    expect(container.querySelectorAll('dialog').length).toBe(3);
    expect(vi.mocked(api.get)).not.toHaveBeenCalledWith('/v1/quote-responses/42/price-history');
  });
});

describe('RespostasTab - observacoes do fornecedor', () => {
  const baseItem = {
    id: 1, quoteResponseId: 42, quoteRequestItemId: 5,
    unitPrice: 10, quantity: 4, totalPrice: 40, leadTimeDays: 15,
    notes: null as string | null, productName: 'Resina Epóxi',
  };
  const unavailableItem = {
    id: 2, quoteResponseId: 42, quoteRequestItemId: 6,
    unitPrice: 0, quantity: 0, totalPrice: 0, leadTimeDays: null,
    notes: 'Back in 30 days' as string | null, productName: 'Catalisador Y', isUnavailable: true,
  };

  beforeEach(() => {
    vi.mocked(listQuoteResponses).mockReset();
    vi.mocked(api.get).mockReset();
    mockRole = 'admin';
    vi.mocked(listQuoteResponses).mockResolvedValue([response]);
    vi.mocked(api.get).mockResolvedValue([{ id: 7, name: 'ACME Ltda', status: 'active', country: 'BR' }]);
    vi.mocked(getTargetPriceHistory).mockResolvedValue([]);
  });

  it('N-a. nota da resposta do portal aparece na linha do fornecedor', async () => {
    vi.mocked(listQuoteResponses).mockResolvedValue([{ ...response, notes: 'SM6104', source: 'portal' as const }]);
    const { findByText, getByTestId } = renderTab();
    await findByText('ACME Ltda');
    expect(getByTestId('supplier-notes').textContent).toContain('SM6104');
    expect(getByTestId('supplier-notes').textContent).toContain('Observações:');
  });

  it('N-b. observacao digitada no form manual tambem aparece', async () => {
    vi.mocked(listQuoteResponses).mockResolvedValue([{ ...response, notes: 'Obs manual', source: 'manual' as const }]);
    const { findByText, getByText } = renderTab();
    await findByText('ACME Ltda');
    expect(getByText('Obs manual')).toBeTruthy();
  });

  it('N-c. sem notes nao renderiza o bloco', async () => {
    const { findByText, queryByTestId } = renderTab();
    await findByText('ACME Ltda');
    expect(queryByTestId('supplier-notes')).toBeNull();
  });

  it('N-d. pop-up de itens: nota geral no topo e coluna Obs. com a nota do item indisponivel', async () => {
    vi.mocked(listQuoteResponses).mockResolvedValue([{
      ...response, id: 47, notes: 'SM6104', items: [baseItem, unavailableItem],
    }]);
    const { container, findByText, getByRole } = renderTab();
    await findByText('ACME Ltda');
    fireEvent.click(getByRole('button', { name: 'ACME Ltda' }));
    const [, , dialogC] = getDialogs(container);
    expect(within(dialogC).getByTestId('items-modal-notes').textContent).toContain('SM6104');
    expect(within(dialogC).getByRole('columnheader', { name: 'Obs.' })).toBeTruthy();
    expect(within(dialogC).getByTestId('item-notes').textContent).toBe('Back in 30 days');
  });

  it('N-e. nenhum item com nota: sem coluna Obs.', async () => {
    vi.mocked(listQuoteResponses).mockResolvedValue([{ ...response, id: 48, items: [baseItem] }]);
    const { container, findByText, getByRole } = renderTab();
    await findByText('ACME Ltda');
    fireEvent.click(getByRole('button', { name: 'ACME Ltda' }));
    const [, , dialogC] = getDialogs(container);
    expect(within(dialogC).queryByRole('columnheader', { name: 'Obs.' })).toBeNull();
    expect(within(dialogC).queryByTestId('items-modal-notes')).toBeNull();
  });

  it('N-f. normalizeResponse preserva notes da resposta e do item', async () => {
    const actual = await vi.importActual<typeof import('@/services/quoteResponses')>(
      '@/services/quoteResponses',
    );
    const normalized = actual.normalizeResponse({
      ...response,
      notes: 'SM6104',
      items: [{
        id: 1, quoteResponseId: 42, quoteRequestItemId: 5,
        unitPrice: '10.00', quantity: 4, totalPrice: '40.00', leadTimeDays: 15,
        notes: 'Lote X', quoteRequestItem: { productName: 'Resina Epóxi' },
      }],
    });
    expect(normalized.notes).toBe('SM6104');
    expect(normalized.items?.[0]?.notes).toBe('Lote X');
  });
});
