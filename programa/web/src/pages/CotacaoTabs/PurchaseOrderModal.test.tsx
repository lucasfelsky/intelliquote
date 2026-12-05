import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ComparisonResult } from '@/services/quoteResponses';
import type { Forwarder } from '@/services/forwarders';

const controls = vi.hoisted(() => ({ confirm: vi.fn() }));

vi.mock('@/components/useConfirm', () => ({ useConfirm: () => controls.confirm }));
vi.mock('@/services/dispatch', () => ({
  sendPurchaseOrder: vi.fn(),
  sendPurchaseOrderToPartner: vi.fn(),
  getPurchaseOrderRecipients: vi.fn(),
  getPartnerPurchaseOrderRecipients: vi.fn(),
}));
vi.mock('@/services/forwarders', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/forwarders')>()),
  listForwarders: vi.fn(),
}));

// PO conjunta pelo caminho inverso: a consulta nasce sem bloco (null) e cada describe novo escolhe a resposta.
vi.mock('@/services/forecastPoDireta', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/forecastPoDireta')>()),
  getForecastPoConjuntaDaProposta: vi.fn().mockResolvedValue(null),
  postForecastPoPrecoFechado: vi.fn(),
}));

import { ApiError } from '@/api/client';
import {
  getForecastPoConjuntaDaProposta,
  postForecastPoPrecoFechado,
  type ForecastPoConjuntaDaProposta,
  type ForecastPoDiretaEnviada,
} from '@/services/forecastPoDireta';
import { sendPurchaseOrder } from '@/services/dispatch';
import { sendPurchaseOrderToPartner } from '@/services/dispatch';
import { getPartnerPurchaseOrderRecipients, getPurchaseOrderRecipients } from '@/services/dispatch';
import { listForwarders } from '@/services/forwarders';
import { PurchaseOrderModal } from './PurchaseOrderModal';

const target = {
  supplierId: 7,
  quoteResponseId: 42,
  supplier: { id: 7, name: 'ACME Ltda' },
  isWinner: true,
} as unknown as ComparisonResult;

function makeForwarder(overrides: Partial<Forwarder> & { id: number; companyName: string }): Forwarder {
  return {
    address: null,
    website: null,
    internalReference: 'REF-INTERNA-SENTINELA',
    notes: 'nota interna',
    isActive: true,
    isDefault: false,
    createdAt: '2026-10-08T12:00:00.000Z',
    updatedAt: '2026-10-08T12:00:00.000Z',
    contacts: [],
    ...overrides,
  };
}

const globalCargo = makeForwarder({
  id: 1,
  companyName: 'Global Cargo',
  address: 'Rua A, 10',
  isDefault: true,
  contacts: [{ id: 11, name: 'Maria', email: 'maria@global.com', phone: '+55 11 9999' }],
});
const seaLink = makeForwarder({
  id: 2,
  companyName: 'Sea Link',
  contacts: [{ id: 21, name: 'Beto', email: 'beto@sealink.com', phone: null }],
});

const GLOBAL_TEXT = 'Global Cargo\nRua A, 10\nMaria · maria@global.com · +55 11 9999';
const SEALINK_TEXT = 'Sea Link\nBeto · beto@sealink.com';

function renderModal() {
  const onSent = vi.fn();
  const onClose = vi.fn();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={qc}>
      <PurchaseOrderModal
        target={target}
        requestCode="RFQ-001"
        productName="Produto X"
        onClose={onClose}
        onSent={onSent}
      />
    </QueryClientProvider>,
  );
  const dialog = view.container.querySelector('dialog') as HTMLDialogElement;
  const scope = within(dialog);
  return { ...view, scope, onSent, onClose };
}

type Scope = ReturnType<typeof renderModal>['scope'];

const select = (scope: Scope) => scope.getByLabelText('Forwarder') as HTMLSelectElement;
const textarea = (scope: Scope) =>
  scope.getByLabelText('Contato do despachante (forwarder)') as HTMLTextAreaElement;

async function attachPdf(scope: Scope) {
  const file = new File(['%PDF-1.4 fake'], 'po.pdf', { type: 'application/pdf' });
  fireEvent.change(scope.getByLabelText('PDF da Ordem de Compra'), { target: { files: [file] } });
  await scope.findByText('po.pdf');
}

// Varios PDFs de uma vez (o 1o e o principal; os demais seguem em extraAttachments).
async function attachPdfs(scope: Scope, nomes: string[]) {
  const files = nomes.map((nome) => new File([`%PDF-1.4 ${nome}`], nome, { type: 'application/pdf' }));
  fireEvent.change(scope.getByLabelText('PDF da Ordem de Compra'), { target: { files } });
  await scope.findByText(nomes[nomes.length - 1] as string);
}

// Lista de destinatarios padrao pros describes que nao testam a lista em si.
function mockDefaultRecipients() {
  vi.mocked(getPurchaseOrderRecipients).mockReset().mockResolvedValue({
    to: { name: 'John Supplier', email: 'john@acme.com' },
    contactCc: [],
    comexCc: [],
    cc: [],
  });
  vi.mocked(getPartnerPurchaseOrderRecipients).mockReset().mockResolvedValue({
    to: { name: 'Ana Crédito', email: 'ana@alfa.example' },
    contactCc: [],
    comexCc: [],
    cc: [],
  });
}

describe('PurchaseOrderModal - seletor de forwarder', () => {
  beforeEach(() => {
    controls.confirm.mockReset();
    mockDefaultRecipients();
    vi.mocked(listForwarders).mockReset().mockResolvedValue([globalCargo, seaLink]);
    vi.mocked(sendPurchaseOrder)
      .mockReset()
      .mockResolvedValue({ status: 'sent', to: 'x@acme.com', cc: [] });
  });

  it('forwarder padrao ativo: select ja no padrao e textarea com o texto formatado', async () => {
    const { scope } = renderModal();

    await waitFor(() => expect(select(scope).value).toBe('1'));
    expect(textarea(scope).value).toBe(GLOBAL_TEXT);
    expect(scope.getByRole('option', { name: 'Global Cargo (padrão) — REF-INTERNA-SENTINELA' })).toBeTruthy();
    expect(scope.getByRole('option', { name: 'Sea Link — REF-INTERNA-SENTINELA' })).toBeTruthy();
    expect(scope.getByRole('option', { name: 'Digitar manualmente' })).toBeTruthy();
    expect(listForwarders).toHaveBeenCalledWith({ active: true });
    // notes e uso interno: nao vai para o texto.
    expect(textarea(scope).value).not.toContain('nota interna');
    // internalReference tambem e uso interno: nunca entra no texto do e-mail.
    expect(textarea(scope).value).not.toContain('REF-INTERNA-SENTINELA');
  });

  it('sem padrao: "Digitar manualmente" e textarea vazio', async () => {
    vi.mocked(listForwarders).mockResolvedValue([seaLink]);
    const { scope } = renderModal();

    await scope.findByRole('option', { name: 'Sea Link — REF-INTERNA-SENTINELA' });
    expect(select(scope).value).toBe('');
    expect(textarea(scope).value).toBe('');
  });

  it('a referência interna aparece só no rótulo da opção: trocar de forwarder não a leva ao textarea', async () => {
    const { scope } = renderModal();
    await waitFor(() => expect(select(scope).value).toBe('1'));
    const option = scope.getByRole('option', { name: 'Sea Link — REF-INTERNA-SENTINELA' });
    expect(option.textContent).toContain('REF-INTERNA-SENTINELA');

    fireEvent.change(select(scope), { target: { value: '2' } });

    await waitFor(() => expect(textarea(scope).value).toBe(SEALINK_TEXT));
    expect(textarea(scope).value).not.toContain('REF-INTERNA-SENTINELA');
  });

  it('forwarder sem referência interna: a opção fica só com o nome', async () => {
    vi.mocked(listForwarders).mockResolvedValue([{ ...seaLink, internalReference: null }]);
    const { scope } = renderModal();

    expect(await scope.findByRole('option', { name: 'Sea Link' })).toBeTruthy();
  });

  it('trocar de forwarder com o texto nao editado substitui sem confirmar', async () => {
    const { scope } = renderModal();
    await waitFor(() => expect(select(scope).value).toBe('1'));

    fireEvent.change(select(scope), { target: { value: '2' } });

    await waitFor(() => expect(textarea(scope).value).toBe(SEALINK_TEXT));
    expect(select(scope).value).toBe('2');
    expect(controls.confirm).not.toHaveBeenCalled();
  });

  it('texto editado + trocar: pede confirmacao; cancelar mantem texto e select', async () => {
    controls.confirm.mockResolvedValue(false);
    const { scope } = renderModal();
    await waitFor(() => expect(select(scope).value).toBe('1'));
    fireEvent.change(textarea(scope), { target: { value: `${GLOBAL_TEXT}\nPlantao 24h` } });

    fireEvent.change(select(scope), { target: { value: '2' } });

    await waitFor(() => expect(controls.confirm).toHaveBeenCalledTimes(1));
    expect(controls.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Substituir contato do forwarder?',
        confirmText: 'Substituir',
        message: 'O texto editado será substituído pelo cadastro de Sea Link.',
      }),
    );
    expect(textarea(scope).value).toBe(`${GLOBAL_TEXT}\nPlantao 24h`);
    expect(select(scope).value).toBe('1');
  });

  it('texto editado + trocar: confirmar substitui o texto e o select', async () => {
    controls.confirm.mockResolvedValue(true);
    const { scope } = renderModal();
    await waitFor(() => expect(select(scope).value).toBe('1'));
    fireEvent.change(textarea(scope), { target: { value: 'texto livre' } });

    fireEvent.change(select(scope), { target: { value: '2' } });

    await waitFor(() => expect(textarea(scope).value).toBe(SEALINK_TEXT));
    expect(select(scope).value).toBe('2');
  });

  it('"Digitar manualmente" mantem o texto e o envio vai SEM forwarderId', async () => {
    const { scope, onSent } = renderModal();
    await waitFor(() => expect(select(scope).value).toBe('1'));

    fireEvent.change(select(scope), { target: { value: '' } });

    await waitFor(() => expect(select(scope).value).toBe(''));
    expect(textarea(scope).value).toBe(GLOBAL_TEXT);

    await attachPdf(scope);
    fireEvent.click(scope.getByRole('button', { name: 'Enviar Ordem de Compra' }));

    await waitFor(() => expect(sendPurchaseOrder).toHaveBeenCalledTimes(1));
    const [quoteResponseId, payload] = vi.mocked(sendPurchaseOrder).mock.calls[0] ?? [];
    expect(quoteResponseId).toBe(42);
    expect(payload).toBeDefined();
    expect(payload).not.toHaveProperty('forwarderId');
    expect(payload?.forwarderInfo).toBe(GLOBAL_TEXT);
    await waitFor(() => expect(onSent).toHaveBeenCalledWith(target));
  });

  it('envio com forwarder selecionado e texto editado leva forwarderId e o texto EDITADO', async () => {
    const { scope } = renderModal();
    await waitFor(() => expect(select(scope).value).toBe('1'));
    const edited = `${GLOBAL_TEXT}\nPlantao 24h`;
    fireEvent.change(textarea(scope), { target: { value: edited } });
    await attachPdf(scope);

    fireEvent.click(scope.getByRole('button', { name: 'Enviar Ordem de Compra' }));

    await waitFor(() => expect(sendPurchaseOrder).toHaveBeenCalledTimes(1));
    const [, payload] = vi.mocked(sendPurchaseOrder).mock.calls[0] ?? [];
    expect(payload?.forwarderId).toBe(1);
    expect(payload?.forwarderInfo).toBe(edited);
    expect(payload?.forwarderInfo).not.toContain('REF-INTERNA-SENTINELA');
    expect(JSON.stringify(payload)).not.toContain('REF-INTERNA-SENTINELA');
    expect(payload?.subject).toBe('Purchase Order - Produto X');
  });

  it('o que o usuario digitou antes da lista chegar nao e sobrescrito pela pre-selecao', async () => {
    let resolveList: (rows: Forwarder[]) => void = () => undefined;
    vi.mocked(listForwarders).mockReturnValue(
      new Promise<Forwarder[]>((resolve) => {
        resolveList = resolve;
      }),
    );
    const { scope } = renderModal();
    fireEvent.change(textarea(scope), { target: { value: 'Despachante digitado na mao' } });

    resolveList([globalCargo, seaLink]);

    await scope.findByRole('option', { name: 'Sea Link — REF-INTERNA-SENTINELA' });
    expect(textarea(scope).value).toBe('Despachante digitado na mao');
    expect(select(scope).value).toBe('');
  });

  it('listForwarders rejeitado: mostra o erro, desabilita o select e o textarea continua utilizavel', async () => {
    vi.mocked(listForwarders).mockRejectedValue(new Error('boom'));
    const { scope } = renderModal();

    await scope.findByText('Não foi possível carregar os forwarders; digite o contato abaixo.');
    expect(select(scope).disabled).toBe(true);
    fireEvent.change(textarea(scope), { target: { value: 'Digitado' } });
    expect(textarea(scope).value).toBe('Digitado');
  });

  it('lista vazia: avisa para cadastrar em Forwarders com link', async () => {
    vi.mocked(listForwarders).mockResolvedValue([]);
    const { scope } = renderModal();

    await scope.findByText(/Nenhum forwarder cadastrado/);
    const link = scope.getByRole('link', { name: 'Forwarders' }) as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/forwarders');
    expect(link.target).toBe('_blank');
  });

  it('texto com 2001 caracteres desabilita o envio e mostra o contador', async () => {
    vi.mocked(listForwarders).mockResolvedValue([]);
    const { scope } = renderModal();
    await scope.findByText(/Nenhum forwarder cadastrado/);
    await attachPdf(scope);
    const sendButton = scope.getByRole('button', { name: 'Enviar Ordem de Compra' }) as HTMLButtonElement;

    fireEvent.change(textarea(scope), { target: { value: 'x'.repeat(2000) } });
    expect(scope.getByText('2000/2000')).toBeTruthy();
    expect(sendButton.disabled).toBe(false);

    fireEvent.change(textarea(scope), { target: { value: 'x'.repeat(2001) } });
    expect(scope.getByText('2001/2000')).toBeTruthy();
    expect(sendButton.disabled).toBe(true);
  });
});

// PR4b: alvo = alternativa via parceiro (Credit Support).
describe('PurchaseOrderModal - PO ao parceiro (PR4b)', () => {
  const partnerTarget = {
    supplierId: 7,
    quoteResponseId: 42,
    supplier: { id: 7, name: 'ACME Ltda' },
    isWinner: true,
    creditSupportRequestId: 7,
    creditPartner: { id: 5, name: 'Banco Alfa' },
    partnerContact: { id: 50, name: 'Ana Crédito', email: 'ana@alfa.example' },
  } as unknown as ComparisonResult;

  function renderPartnerModal(overrides: Partial<ComparisonResult> = {}) {
    const onSent = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
      <QueryClientProvider client={qc}>
        <PurchaseOrderModal
          target={{ ...partnerTarget, ...overrides } as ComparisonResult}
          requestCode="RFQ-001"
          productName="Produto X"
          onClose={vi.fn()}
          onSent={onSent}
        />
      </QueryClientProvider>,
    );
    const dialog = view.container.querySelector('dialog') as HTMLDialogElement;
    return { ...view, dialog, scope: within(dialog), onSent };
  }

  beforeEach(() => {
    controls.confirm.mockReset();
    mockDefaultRecipients();
    vi.mocked(listForwarders).mockReset().mockResolvedValue([globalCargo]);
    vi.mocked(sendPurchaseOrder).mockReset().mockResolvedValue({ status: 'sent', to: 'x@acme.com', cc: [] });
    vi.mocked(sendPurchaseOrderToPartner)
      .mockReset()
      .mockResolvedValue({ status: 'sent', to: 'ana@alfa.example', cc: [] });
  });

  it('titulo cita parceiro e fornecedor de origem; aviso so cita o fornecedor de origem', async () => {
    const { dialog, scope } = renderPartnerModal();
    expect(dialog.querySelector('.modal-header h2')?.textContent).toBe(
      'Enviar Ordem de Compra ao parceiro Banco Alfa — fornecedor ACME Ltda',
    );
    const notice = scope.getByTestId('po-partner-notice');
    expect(notice.textContent).toBe('O fornecedor de origem não é copiado.');
    await waitFor(() => expect(listForwarders).toHaveBeenCalled());
  });

  it('sem contato no encaminhamento: o Para vem da lista do backend (contato principal do parceiro)', async () => {
    vi.mocked(getPartnerPurchaseOrderRecipients).mockResolvedValue({
      to: { name: 'Principal Parceiro', email: 'principal@alfa.example' },
      contactCc: [],
      comexCc: [],
      cc: [],
    });
    const { scope } = renderPartnerModal({ partnerContact: null });
    const box = await scope.findByTestId('po-recipients');
    await waitFor(() =>
      expect(box.textContent).toContain('Para: Principal Parceiro <principal@alfa.example>'),
    );
    expect(scope.getByTestId('po-partner-notice').textContent).toBe(
      'O fornecedor de origem não é copiado.',
    );
    await waitFor(() => expect(listForwarders).toHaveBeenCalled());
  });

  it('envio chama sendPurchaseOrderToPartner(7, ...) e NAO sendPurchaseOrder', async () => {
    const { scope, onSent } = renderPartnerModal();
    await waitFor(() => expect(select(scope).value).toBe('1'));
    await attachPdf(scope);

    fireEvent.click(scope.getByRole('button', { name: 'Enviar Ordem de Compra' }));

    await waitFor(() => expect(sendPurchaseOrderToPartner).toHaveBeenCalledTimes(1));
    const [creditSupportRequestId, payload] = vi.mocked(sendPurchaseOrderToPartner).mock.calls[0] ?? [];
    expect(creditSupportRequestId).toBe(7);
    expect(payload?.forwarderId).toBe(1);
    expect(payload?.forwarderInfo).toBe(GLOBAL_TEXT);
    expect(payload?.fileType).toBe('application/pdf');
    expect(sendPurchaseOrder).not.toHaveBeenCalled();
    await waitFor(() => expect(onSent).toHaveBeenCalled());
  });

  it('alvo fornecedor (sem creditSupportRequestId) continua chamando sendPurchaseOrder, sem aviso de parceiro', async () => {
    const { scope, container } = renderModal();
    const dialog = container.querySelector('dialog') as HTMLDialogElement;
    await waitFor(() => expect(select(scope).value).toBe('1'));
    expect(dialog.querySelector('.modal-header h2')?.textContent).toBe('Enviar Ordem de Compra — ACME Ltda');
    expect(scope.queryByTestId('po-partner-notice')).toBeNull();
    await attachPdf(scope);

    fireEvent.click(scope.getByRole('button', { name: 'Enviar Ordem de Compra' }));

    await waitFor(() => expect(sendPurchaseOrder).toHaveBeenCalledTimes(1));
    expect(sendPurchaseOrderToPartner).not.toHaveBeenCalled();
  });
});

// Lista informativa de destinatarios (Para/Cc): vem do backend (a MESMA lista que o envio usa).
describe('PurchaseOrderModal - destinatarios (Para/Cc)', () => {
  const partnerTarget = {
    supplierId: 7,
    quoteResponseId: 42,
    supplier: { id: 7, name: 'ACME Ltda' },
    isWinner: true,
    creditSupportRequestId: 7,
    creditPartner: { id: 5, name: 'Banco Alfa' },
    partnerContact: { id: 50, name: 'Ana Crédito', email: 'ana@alfa.example' },
  } as unknown as ComparisonResult;

  function renderWith(modalTarget: ComparisonResult) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
      <QueryClientProvider client={qc}>
        <PurchaseOrderModal
          target={modalTarget}
          requestCode="RFQ-001"
          productName="Produto X"
          onClose={vi.fn()}
          onSent={vi.fn()}
        />
      </QueryClientProvider>,
    );
    const dialog = view.container.querySelector('dialog') as HTMLDialogElement;
    return { ...view, scope: within(dialog) };
  }

  beforeEach(() => {
    controls.confirm.mockReset();
    vi.mocked(listForwarders).mockReset().mockResolvedValue([globalCargo]);
    vi.mocked(sendPurchaseOrder).mockReset().mockResolvedValue({ status: 'sent', to: 'x@acme.com', cc: [] });
    vi.mocked(getPurchaseOrderRecipients).mockReset().mockResolvedValue({
      to: { name: 'John Supplier', email: 'john@acme.com' },
      contactCc: [
        { name: 'Jane Supplier', email: 'jane@acme.com' },
        { name: '', email: 'jack@acme.com' },
      ],
      comexCc: [],
      cc: ['jane@acme.com', 'jack@acme.com'],
    });
    vi.mocked(getPartnerPurchaseOrderRecipients).mockReset().mockResolvedValue({
      to: { name: 'Ana Crédito', email: 'ana@alfa.example' },
      contactCc: [{ name: 'Beto Crédito', email: 'beto@alfa.example' }],
      comexCc: ['cc1@sqquimica.com', 'cc2@sqquimica.com'],
      cc: ['beto@alfa.example', 'cc1@sqquimica.com', 'cc2@sqquimica.com'],
    });
  });

  it('fornecedor com 3 contatos: Para com o principal e Cc com os outros 2', async () => {
    const { scope } = renderWith(target);

    const box = await scope.findByTestId('po-recipients');
    await waitFor(() => expect(box.textContent).toContain('Para: John Supplier <john@acme.com>'));
    expect(box.textContent).toContain('Cc: Jane Supplier <jane@acme.com>, jack@acme.com');
    expect(getPurchaseOrderRecipients).toHaveBeenCalledWith(42);
    expect(getPartnerPurchaseOrderRecipients).not.toHaveBeenCalled();
  });

  it('1 contato: sem linha Cc', async () => {
    vi.mocked(getPurchaseOrderRecipients).mockResolvedValue({
      to: { name: 'John Supplier', email: 'john@acme.com' },
      contactCc: [],
      comexCc: [],
      cc: [],
    });
    const { scope } = renderWith(target);

    const box = await scope.findByTestId('po-recipients');
    await waitFor(() => expect(box.textContent).toContain('Para: John Supplier <john@acme.com>'));
    expect(box.textContent).not.toContain('Cc:');
    expect(box.textContent).not.toContain('Equipe COMEX');
  });

  it('comexCc nao vazio: mostra a contagem da Equipe COMEX em copia', async () => {
    vi.mocked(getPurchaseOrderRecipients).mockResolvedValue({
      to: { name: 'John Supplier', email: 'john@acme.com' },
      contactCc: [],
      comexCc: ['cc1@sqquimica.com', 'cc2@sqquimica.com'],
      cc: ['cc1@sqquimica.com', 'cc2@sqquimica.com'],
    });
    const { scope } = renderWith(target);

    await scope.findByText('Equipe COMEX em cópia (2).');
  });

  it('parceiro chama a lista do parceiro (7) e nao a do fornecedor; aviso so cita o fornecedor de origem', async () => {
    const { scope } = renderWith(partnerTarget);

    const box = await scope.findByTestId('po-recipients');
    await waitFor(() => expect(box.textContent).toContain('Para: Ana Crédito <ana@alfa.example>'));
    expect(box.textContent).toContain('Cc: Beto Crédito <beto@alfa.example>');
    expect(box.textContent).toContain('Equipe COMEX em cópia (2).');
    expect(getPartnerPurchaseOrderRecipients).toHaveBeenCalledWith(7);
    expect(getPurchaseOrderRecipients).not.toHaveBeenCalled();
    expect(scope.getByTestId('po-partner-notice').textContent).toBe(
      'O fornecedor de origem não é copiado.',
    );
  });

  it('carregando: mostra "Carregando destinatários…"', async () => {
    vi.mocked(getPurchaseOrderRecipients).mockReturnValue(new Promise(() => {}));
    const { scope } = renderWith(target);

    await scope.findByText('Carregando destinatários…');
  });

  it('erro na lista: avisa e o botao de envio continua habilitado', async () => {
    vi.mocked(getPurchaseOrderRecipients).mockRejectedValue(new Error('falha de rede'));
    const { scope } = renderWith(target);

    await scope.findByText(/Não foi possível carregar os destinatários/);
    await waitFor(() => expect(select(scope).value).toBe('1'));
    await attachPdf(scope);
    const sendButton = scope.getByRole('button', { name: 'Enviar Ordem de Compra' }) as HTMLButtonElement;
    expect(sendButton.disabled).toBe(false);
  });
});

describe('PurchaseOrderModal - arrastar o PDF para o campo de anexo', () => {
  const arquivos = (files: File[]) => ({ dataTransfer: { files, types: ['Files'] } });
  const campo = (scope: Scope) => scope.getByText('Nenhum arquivo selecionado').closest('label') as HTMLLabelElement;
  const pdf = (nome = 'po.pdf', tipo = 'application/pdf') => new File(['%PDF-1.4 fake'], nome, { type: tipo });

  beforeEach(() => {
    controls.confirm.mockReset();
    mockDefaultRecipients();
    vi.mocked(listForwarders).mockReset().mockResolvedValue([globalCargo, seaLink]);
    vi.mocked(sendPurchaseOrder)
      .mockReset()
      .mockResolvedValue({ status: 'sent', to: 'x@acme.com', cc: [] });
  });

  it('soltar um PDF no campo anexa como pelo seletor e o envio leva o arquivo', async () => {
    const { scope, onSent } = renderModal();
    await waitFor(() => expect(select(scope).value).toBe('1'));
    expect(campo(scope).textContent).toContain('Arraste os PDFs para cá ou clique. Até 5 PDFs, 10 MB no total');

    const label = campo(scope);
    fireEvent.dragEnter(label, arquivos([pdf()]));
    expect(label.className).toContain('cmp-po__arquivo--arrastando');
    fireEvent.drop(label, arquivos([pdf('PO-0042.pdf')]));
    await scope.findByText('PO-0042.pdf');

    fireEvent.click(scope.getByRole('button', { name: 'Enviar Ordem de Compra' }));
    await waitFor(() => expect(onSent).toHaveBeenCalled());
    const payload = vi.mocked(sendPurchaseOrder).mock.calls[0]![1];
    expect(payload).toMatchObject({ fileName: 'PO-0042.pdf', fileType: 'application/pdf' });
    // com 1 PDF o corpo e o de sempre
    expect('extraAttachments' in payload).toBe(false);
  });

  it('PDF sem tipo informado pelo sistema (so a extensao) anexa; texto ou queda fora do campo sao recusados', async () => {
    const { scope } = renderModal();
    await waitFor(() => expect(select(scope).value).toBe('1'));
    fireEvent.drop(campo(scope), arquivos([new File(['x'], 'a.txt', { type: 'text/plain' })]));
    await scope.findByText('Selecione um arquivo PDF.');
    // queda fora do campo: o navegador nao pode abrir o PDF e nada e anexado
    expect(fireEvent.drop(scope.getByLabelText('Assunto'), arquivos([pdf()]))).toBe(false);
    expect(scope.queryByRole('list', { name: 'PDFs anexados' })).toBeNull();

    fireEvent.drop(campo(scope), arquivos([pdf('PO-0043.pdf', '')]));
    await scope.findByText('PO-0043.pdf');
  });

  it('soltar 2 PDFs de uma vez anexa os dois (nao ha mais "um por vez")', async () => {
    const { scope } = renderModal();
    await waitFor(() => expect(select(scope).value).toBe('1'));

    fireEvent.drop(campo(scope), arquivos([pdf('um.pdf'), pdf('dois.pdf')]));

    await scope.findByText('dois.pdf');
    expect(scope.getByText('um.pdf')).toBeTruthy();
    expect(scope.queryByText('Solte um arquivo PDF por vez.')).toBeNull();
  });
});

describe('PurchaseOrderModal - varios PDFs no envio', () => {
  beforeEach(() => {
    controls.confirm.mockReset();
    mockDefaultRecipients();
    vi.mocked(listForwarders).mockReset().mockResolvedValue([globalCargo, seaLink]);
    vi.mocked(sendPurchaseOrder).mockReset().mockResolvedValue({ status: 'sent', to: 'x@acme.com', cc: [] });
    vi.mocked(sendPurchaseOrderToPartner).mockReset().mockResolvedValue({ status: 'sent', to: 'ana@alfa.example', cc: [] });
  });

  it('com 2 PDFs, sendPurchaseOrder recebe o 1o nos campos de sempre e o 2o em extraAttachments', async () => {
    const { scope, onSent } = renderModal();
    await waitFor(() => expect(select(scope).value).toBe('1'));

    await attachPdfs(scope, ['po.pdf', 'anexo-2.pdf']);
    fireEvent.click(scope.getByRole('button', { name: 'Enviar Ordem de Compra' }));

    await waitFor(() => expect(onSent).toHaveBeenCalled());
    const payload = vi.mocked(sendPurchaseOrder).mock.calls[0]![1];
    expect(payload.fileName).toBe('po.pdf');
    expect(payload.fileType).toBe('application/pdf');
    expect(payload.extraAttachments).toHaveLength(1);
    expect(payload.extraAttachments![0]).toMatchObject({ fileName: 'anexo-2.pdf', fileType: 'application/pdf' });
    expect(payload.extraAttachments![0]!.contentBase64).toContain('base64,');
  });

  it('com 1 PDF o payload NAO tem extraAttachments', async () => {
    const { scope, onSent } = renderModal();
    await waitFor(() => expect(select(scope).value).toBe('1'));

    await attachPdf(scope);
    fireEvent.click(scope.getByRole('button', { name: 'Enviar Ordem de Compra' }));

    await waitFor(() => expect(onSent).toHaveBeenCalled());
    expect('extraAttachments' in vi.mocked(sendPurchaseOrder).mock.calls[0]![1]).toBe(false);
  });

  it('remover o principal promove o 2o: o envio leva o 2o como principal e sem extras', async () => {
    const { scope, onSent } = renderModal();
    await waitFor(() => expect(select(scope).value).toBe('1'));
    await attachPdfs(scope, ['po.pdf', 'anexo-2.pdf']);

    fireEvent.click(scope.getByRole('button', { name: 'Remover po.pdf' }));
    fireEvent.click(scope.getByRole('button', { name: 'Enviar Ordem de Compra' }));

    await waitFor(() => expect(onSent).toHaveBeenCalled());
    const payload = vi.mocked(sendPurchaseOrder).mock.calls[0]![1];
    expect(payload.fileName).toBe('anexo-2.pdf');
    expect('extraAttachments' in payload).toBe(false);
  });

  it('sem nenhum PDF o botao de envio fica desabilitado', async () => {
    const { scope } = renderModal();
    await waitFor(() => expect(select(scope).value).toBe('1'));
    expect((scope.getByRole('button', { name: 'Enviar Ordem de Compra' }) as HTMLButtonElement).disabled).toBe(true);

    await attachPdfs(scope, ['po.pdf', 'anexo-2.pdf']);
    expect((scope.getByRole('button', { name: 'Enviar Ordem de Compra' }) as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(scope.getByRole('button', { name: 'Remover po.pdf' }));
    fireEvent.click(scope.getByRole('button', { name: 'Remover anexo-2.pdf' }));
    expect((scope.getByRole('button', { name: 'Enviar Ordem de Compra' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('via parceiro, sendPurchaseOrderToPartner recebe os extras', async () => {
    const onSent = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
      <QueryClientProvider client={qc}>
        <PurchaseOrderModal
          target={{ ...target, creditSupportRequestId: 9, creditPartner: { id: 3, name: 'Banco Alfa' } } as unknown as ComparisonResult}
          requestCode="RFQ-001"
          productName="Produto X"
          onClose={vi.fn()}
          onSent={onSent}
        />
      </QueryClientProvider>,
    );
    const scope = within(view.container.querySelector('dialog') as HTMLDialogElement);
    await waitFor(() => expect(select(scope).value).toBe('1'));

    await attachPdfs(scope, ['po.pdf', 'anexo-2.pdf', 'anexo-3.pdf']);
    fireEvent.click(scope.getByRole('button', { name: 'Enviar Ordem de Compra' }));

    await waitFor(() => expect(onSent).toHaveBeenCalled());
    expect(sendPurchaseOrder).not.toHaveBeenCalled();
    const [id, payload] = vi.mocked(sendPurchaseOrderToPartner).mock.calls[0]!;
    expect(id).toBe(9);
    expect(payload.fileName).toBe('po.pdf');
    expect(payload.extraAttachments?.map((e) => e.fileName)).toEqual(['anexo-2.pdf', 'anexo-3.pdf']);
  });
});

// PO conjunta pelo caminho inverso: itens de preco fechado do mesmo fornecedor no modal da vencedora (so dados sinteticos).
describe('PurchaseOrderModal - itens de preco fechado do mesmo fornecedor (PO conjunta)', () => {
  const fixo = (over: Partial<ForecastPoConjuntaDaProposta['fixos'][number]> = {}): ForecastPoConjuntaDaProposta['fixos'][number] => ({
    productId: 1,
    nome: 'PRODUTO FIXO',
    elegivel: true,
    motivo: null,
    referenciaKg: 20000,
    origem: 'sugerida',
    preco: 2.5,
    moeda: 'USD',
    incoterm: 'FOB',
    validoAte: '2099-12-31',
    ...over,
  });
  const dados = (over: Partial<ForecastPoConjuntaDaProposta> = {}): ForecastPoConjuntaDaProposta => ({
    disponivel: true,
    motivo: null,
    snapshotId: 7,
    quinzena: '12-1',
    fornecedor: 'ACME Ltda',
    cotados: [
      { productId: 2, productName: 'PRODUTO COTADO', quoteResponseId: 42 },
      { productId: 3, productName: 'OUTRO PRODUTO COTADO', quoteResponseId: 42 },
    ],
    outraQuinzena: [],
    fixos: [fixo(), fixo({ productId: 5, nome: 'FIXO VENCIDO', elegivel: false, motivo: 'O preço fechado venceu em 01/01/2000. Atualize o preço antes de enviar a PO.' })],
    ...over,
  });
  const enviada = (over: Partial<ForecastPoDiretaEnviada> = {}): ForecastPoDiretaEnviada => ({
    purchaseOrderId: 900,
    purchaseOrderIds: [900],
    itens: [{ productId: 1, purchaseOrderId: 900, qtdFinalKg: 20000, statusDaDecisao: 'po' }],
    cotados: [
      { productId: 2, quoteRequestId: 50, requestCode: 'COT-TESTE-50', registro: 'ok' },
      { productId: 3, quoteRequestId: 50, requestCode: 'COT-TESTE-50', registro: 'ok' },
    ],
    jaEnviada: false,
    registro: 'ok',
    qtdFinalKg: 20000,
    statusDaDecisao: 'po',
    fornecedor: 'ACME Ltda',
    para: 'john@acme.com',
    copia: [],
    ...over,
  });

  function renderConjunta(props: { target?: ComparisonResult; nonWinner?: boolean } = {}) {
    const onSent = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidar = vi.spyOn(qc, 'invalidateQueries');
    const view = render(
      <QueryClientProvider client={qc}>
        <PurchaseOrderModal target={props.target ?? target} requestCode="RFQ-001" productName="Produto X" onClose={vi.fn()} onSent={onSent} nonWinner={props.nonWinner} />
      </QueryClientProvider>,
    );
    const dialog = view.container.querySelector('dialog') as HTMLDialogElement;
    return { ...view, dialog, scope: within(dialog), onSent, invalidar };
  }
  const marcar = (scope: Scope, nome: string) => fireEvent.click(scope.getByLabelText(`Incluir ${nome} na PO`));
  const enviar = (scope: Scope) => fireEvent.click(scope.getByRole('button', { name: 'Enviar Ordem de Compra' }));

  beforeEach(() => {
    controls.confirm.mockReset();
    mockDefaultRecipients();
    vi.mocked(listForwarders).mockReset().mockResolvedValue([globalCargo]);
    vi.mocked(sendPurchaseOrder).mockReset().mockResolvedValue({ status: 'sent', to: 'x@acme.com', cc: [] });
    vi.mocked(sendPurchaseOrderToPartner).mockReset();
    vi.mocked(getForecastPoConjuntaDaProposta).mockReset().mockResolvedValue(dados());
    vi.mocked(postForecastPoPrecoFechado).mockReset().mockResolvedValue(enviada());
  });
  afterAll(() => {
    vi.mocked(getForecastPoConjuntaDaProposta).mockReset().mockResolvedValue(null);
  });

  it('vencedora direta: consulta a proposta e mostra o bloco entre os destinatarios e o assunto, com a nota da proposta inteira', async () => {
    const { scope, dialog } = renderConjunta();
    const bloco = await scope.findByTestId('po-fixos');
    expect(getForecastPoConjuntaDaProposta).toHaveBeenCalledWith(42);
    expect(bloco.textContent).toContain('Incluir itens de preço fechado do mesmo fornecedor');
    expect(scope.getByTestId('po-fixos-nota').textContent).toContain('Os itens desta cotação ligados à quinzena 12-1 vão juntos (a PO é da proposta inteira)');
    expect(scope.getByTestId('po-fixos-nota').textContent).toContain('PRODUTO COTADO, OUTRO PRODUTO COTADO');
    // posicao: depois dos destinatarios e antes do Assunto
    const ordem = Array.from(dialog.querySelectorAll('[data-testid="po-recipients"], [data-testid="po-fixos"], #poSubject'));
    expect(ordem.map((n) => n.getAttribute('data-testid') ?? n.id)).toEqual(['po-recipients', 'po-fixos', 'poSubject']);
    // o preco do cadastro aparece so para conferencia
    expect(bloco.textContent).toContain('US$');
    expect(Array.from(dialog.querySelectorAll('[style]'))).toEqual([]);
  });

  it('nao consulta nem mostra o bloco com proposta nao vencedora nem via parceiro', async () => {
    const nao = renderConjunta({ nonWinner: true });
    await waitFor(() => expect(listForwarders).toHaveBeenCalled());
    expect(nao.scope.queryByTestId('po-fixos')).toBeNull();
    nao.unmount();
    const parceiro = renderConjunta({ target: { ...target, creditSupportRequestId: 9, creditPartner: { id: 3, name: 'Banco Alfa' } } as unknown as ComparisonResult });
    await waitFor(() => expect(listForwarders).toHaveBeenCalledTimes(2));
    expect(parceiro.scope.queryByTestId('po-fixos')).toBeNull();
    expect(getForecastPoConjuntaDaProposta).not.toHaveBeenCalled();
  });

  it('consulta com 404 (backend antigo) ou sem formato esperado: sem bloco e o envio comum segue funcionando', async () => {
    vi.mocked(getForecastPoConjuntaDaProposta).mockRejectedValue(new ApiError(404, { message: 'Rota não encontrada.' }));
    const { scope, onSent } = renderConjunta();
    await waitFor(() => expect(getForecastPoConjuntaDaProposta).toHaveBeenCalled());
    expect(scope.queryByTestId('po-fixos')).toBeNull();
    await waitFor(() => expect(select(scope).value).toBe('1'));
    await attachPdf(scope);
    enviar(scope);
    await waitFor(() => expect(onSent).toHaveBeenCalledWith(target));
    expect(sendPurchaseOrder).toHaveBeenCalledTimes(1);
  });

  it('disponivel false sem motivo: nada aparece; com motivo: so o motivo, sem caixas de selecao', async () => {
    vi.mocked(getForecastPoConjuntaDaProposta).mockResolvedValue(dados({ disponivel: false, motivo: null, cotados: [], fixos: [] }));
    const sem = renderConjunta();
    await waitFor(() => expect(getForecastPoConjuntaDaProposta).toHaveBeenCalled());
    await waitFor(() => expect(listForwarders).toHaveBeenCalled());
    expect(sem.scope.queryByTestId('po-fixos')).toBeNull();
    expect(sem.scope.queryByTestId('po-fixos-motivo')).toBeNull();
    sem.unmount();

    vi.mocked(getForecastPoConjuntaDaProposta).mockResolvedValue(dados({ disponivel: false, motivo: 'PO já enviada para esta cotação.', cotados: [], fixos: [] }));
    const com = renderConjunta();
    expect((await com.scope.findByTestId('po-fixos-motivo')).textContent).toBe('PO já enviada para esta cotação.');
    expect(com.scope.queryByTestId('po-fixos')).toBeNull();
    expect(com.scope.queryAllByRole('checkbox')).toHaveLength(0);
  });

  it('fixo nao elegivel fica desabilitado e mostra o motivo; o elegivel nasce com a quantidade de referencia e e editavel', async () => {
    const { scope } = renderConjunta();
    await scope.findByTestId('po-fixos');
    const vencido = scope.getByLabelText('Incluir FIXO VENCIDO na PO') as HTMLInputElement;
    expect(vencido.disabled).toBe(true);
    expect(scope.getByText('O preço fechado venceu em 01/01/2000. Atualize o preço antes de enviar a PO.')).toBeTruthy();
    expect(scope.queryByLabelText('Quantidade da PO de FIXO VENCIDO (kg)')).toBeNull();

    const ok = scope.getByLabelText('Incluir PRODUTO FIXO na PO') as HTMLInputElement;
    expect(ok.disabled).toBe(false);
    expect(ok.checked).toBe(false);
    const quantidade = scope.getByLabelText('Quantidade da PO de PRODUTO FIXO (kg)') as HTMLInputElement;
    expect(quantidade.value).toBe('20000');
    fireEvent.change(quantidade, { target: { value: '18500,5' } });
    expect(quantidade.value).toBe('18500,5');
  });

  it('sem nada marcado o envio e o de hoje: rota da proposta, corpo sem itens/cotados/chaveEnvio, onSent(target) sem 2o argumento', async () => {
    const { scope, onSent } = renderConjunta();
    await scope.findByTestId('po-fixos');
    await waitFor(() => expect(select(scope).value).toBe('1'));
    await attachPdf(scope);
    enviar(scope);

    await waitFor(() => expect(sendPurchaseOrder).toHaveBeenCalledTimes(1));
    const [id, payload] = vi.mocked(sendPurchaseOrder).mock.calls[0]!;
    expect(id).toBe(42);
    for (const campo of ['itens', 'cotados', 'chaveEnvio', 'nonWinner']) expect(payload).not.toHaveProperty(campo);
    expect(payload).toMatchObject({ subject: 'Purchase Order - Produto X', forwarderId: 1, fileName: 'po.pdf' });
    expect(postForecastPoPrecoFechado).not.toHaveBeenCalled();
    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));
    expect(onSent.mock.calls[0]).toEqual([target]);
  });

  it('com fixo marcado o envio vai pela PO conjunta do Forecast: itens com a quantidade digitada, grupo inteiro em cotados, chaveEnvio e SEM preco', async () => {
    const { scope, onSent, invalidar } = renderConjunta();
    await scope.findByTestId('po-fixos');
    await waitFor(() => expect(select(scope).value).toBe('1'));
    fireEvent.change(scope.getByLabelText('Quantidade da PO de PRODUTO FIXO (kg)'), { target: { value: '18500,5' } });
    marcar(scope, 'PRODUTO FIXO');
    await attachPdf(scope);
    enviar(scope);

    await waitFor(() => expect(postForecastPoPrecoFechado).toHaveBeenCalledTimes(1));
    expect(sendPurchaseOrder).not.toHaveBeenCalled();
    const [snapshotId, corpo] = vi.mocked(postForecastPoPrecoFechado).mock.calls[0]!;
    expect(snapshotId).toBe(7);
    expect(corpo.itens).toEqual([{ productId: 1, quantidadeKg: 18500.5 }]);
    expect(corpo.cotados).toEqual([
      { productId: 2, quoteResponseId: 42 },
      { productId: 3, quoteResponseId: 42 },
    ]);
    expect(corpo.chaveEnvio).toMatch(/^[0-9a-f-]{8,}$/);
    expect(corpo).toMatchObject({ subject: 'Purchase Order - Produto X', forwarderId: 1, fileName: 'po.pdf', fileType: 'application/pdf' });
    // nenhum preco nem quantidade do cotado viaja
    for (const c of corpo.cotados ?? []) expect(Object.keys(c).sort()).toEqual(['productId', 'quoteResponseId']);
    expect(JSON.stringify(corpo)).not.toMatch(/unitPrice|preco|price/i);
    expect(Object.keys(corpo.itens[0]!).sort()).toEqual(['productId', 'quantidadeKg']);

    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));
    expect(onSent).toHaveBeenCalledWith(target, { precoFechado: 1, registro: 'ok' });
    const chaves = invalidar.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey));
    expect(chaves).toEqual(
      expect.arrayContaining([
        JSON.stringify(['quote-requests']),
        JSON.stringify(['quote-request', 50]),
        JSON.stringify(['forecast', 'decisoes']),
        JSON.stringify(['forecast', 'po-cotados']),
        JSON.stringify(['forecast', 'po-proposta', 42]),
      ]),
    );
  });

  it('registro pendente do envio conjunto chega a Comparacao', async () => {
    vi.mocked(postForecastPoPrecoFechado).mockResolvedValue(enviada({ registro: 'pendente' }));
    const { scope, onSent } = renderConjunta();
    await scope.findByTestId('po-fixos');
    await waitFor(() => expect(select(scope).value).toBe('1'));
    marcar(scope, 'PRODUTO FIXO');
    await attachPdf(scope);
    enviar(scope);
    await waitFor(() => expect(onSent).toHaveBeenCalledWith(target, { precoFechado: 1, registro: 'pendente' }));
  });

  it('409 mostra a mensagem do backend e a proxima tentativa usa chave NOVA; 500 mantem a chave', async () => {
    vi.mocked(postForecastPoPrecoFechado)
      .mockRejectedValueOnce(new ApiError(409, { message: 'PRODUTO FIXO: O item já tem uma PO enviada.' }))
      .mockRejectedValueOnce(new ApiError(500, { message: 'Não foi possível confirmar o envio da PO.' }))
      .mockResolvedValue(enviada());
    const { scope, onSent } = renderConjunta();
    await scope.findByTestId('po-fixos');
    await waitFor(() => expect(select(scope).value).toBe('1'));
    marcar(scope, 'PRODUTO FIXO');
    await attachPdf(scope);

    enviar(scope);
    expect((await scope.findByRole('alert')).textContent).toContain('PRODUTO FIXO: O item já tem uma PO enviada.');
    expect(onSent).not.toHaveBeenCalled();

    enviar(scope);
    await waitFor(() => expect(postForecastPoPrecoFechado).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(scope.getByRole('alert').textContent).toContain('Não foi possível confirmar o envio da PO.'));

    enviar(scope);
    await waitFor(() => expect(postForecastPoPrecoFechado).toHaveBeenCalledTimes(3));
    const [c1, c2, c3] = vi.mocked(postForecastPoPrecoFechado).mock.calls.map((c) => c[1].chaveEnvio);
    expect(c2).not.toBe(c1); // depois do 409 a PO nao ficou valendo: chave nova
    expect(c3).toBe(c2); // depois do 500 a PO pode ter saido: mesma chave
    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));
  });

  it('erro de rede (sem resposta do servidor) mantem a chave e mostra a mensagem de repeticao segura', async () => {
    vi.mocked(postForecastPoPrecoFechado).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(enviada());
    const { scope } = renderConjunta();
    await scope.findByTestId('po-fixos');
    await waitFor(() => expect(select(scope).value).toBe('1'));
    marcar(scope, 'PRODUTO FIXO');
    await attachPdf(scope);
    enviar(scope);
    expect((await scope.findByRole('alert')).textContent).toContain('o servidor reconhece a repetição');
    enviar(scope);
    await waitFor(() => expect(postForecastPoPrecoFechado).toHaveBeenCalledTimes(2));
    const [c1, c2] = vi.mocked(postForecastPoPrecoFechado).mock.calls.map((c) => c[1].chaveEnvio);
    expect(c2).toBe(c1);
  });

  it('quantidade invalida de item marcado desabilita o envio e mostra o erro; desmarcar libera', async () => {
    const { scope } = renderConjunta();
    await scope.findByTestId('po-fixos');
    await waitFor(() => expect(select(scope).value).toBe('1'));
    await attachPdf(scope);
    const botao = scope.getByRole('button', { name: 'Enviar Ordem de Compra' }) as HTMLButtonElement;
    marcar(scope, 'PRODUTO FIXO');
    fireEvent.change(scope.getByLabelText('Quantidade da PO de PRODUTO FIXO (kg)'), { target: { value: '0' } });
    expect(botao.disabled).toBe(true);
    expect(scope.getByText('A quantidade deve ser maior que zero.')).toBeTruthy();
    marcar(scope, 'PRODUTO FIXO');
    expect(botao.disabled).toBe(false);
  });

  // O grupo da cotacao conta no limite de 50 da PO (fixos marcados + grupo). Grupo grande mantem o teste barato: cada clique
  // renderiza o modal inteiro. A mesma conta (49 fixos + grupo de 2 => 48 cabem) e a do componente (`vagas`).
  it('limite de 50 itens: grupo de 48 + fixos => so cabem 2 fixos; o 3o fica desabilitado com o aviso e desmarcar libera', async () => {
    const grupo = Array.from({ length: 48 }, (_, i) => ({ productId: 200 + i, productName: `COTADO ${i + 1}`, quoteResponseId: 42 }));
    const fixos = Array.from({ length: 3 }, (_, i) => fixo({ productId: 100 + i, nome: `FIXO ${i + 1}` }));
    vi.mocked(getForecastPoConjuntaDaProposta).mockResolvedValue(dados({ cotados: grupo, fixos }));
    const { scope } = renderConjunta();
    await scope.findByTestId('po-fixos');
    marcar(scope, 'FIXO 1');
    marcar(scope, 'FIXO 2');
    expect((scope.getByLabelText('Incluir FIXO 3 na PO') as HTMLInputElement).disabled).toBe(true);
    expect(scope.getByText(/A PO aceita no máximo 50 itens \(esta cotação leva 48 itens juntos\)/)).toBeTruthy();
    marcar(scope, 'FIXO 1');
    expect((scope.getByLabelText('Incluir FIXO 3 na PO') as HTMLInputElement).disabled).toBe(false);
  });

  it('moeda ou incoterm do fixo diferente da proposta: so aviso (nao bloqueia)', async () => {
    const alvo = { ...target, currency: 'EUR', offeredIncoterm: 'CIF' } as unknown as ComparisonResult;
    const { scope } = renderConjunta({ target: alvo });
    await scope.findByTestId('po-fixos');
    expect(scope.queryByText(/Moedas diferentes/)).toBeNull();
    marcar(scope, 'PRODUTO FIXO');
    expect(scope.getByText('Moedas diferentes nesta PO (EUR e USD). O total estimado é mostrado por moeda.')).toBeTruthy();
    expect(scope.getByText('Incoterms diferentes nesta PO (CIF e FOB). Confira no PDF antes de enviar.')).toBeTruthy();
    await attachPdf(scope);
    expect((scope.getByRole('button', { name: 'Enviar Ordem de Compra' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('itens da cotacao em outra quinzena: aviso de que ficam como "PO enviada"', async () => {
    vi.mocked(getForecastPoConjuntaDaProposta).mockResolvedValue(dados({ outraQuinzena: [{ productId: 9, nome: 'PRODUTO DE OUTRA QUINZENA', snapshotId: 3 }] }));
    const { scope } = renderConjunta();
    const aviso = await scope.findByTestId('po-fixos-outra-quinzena');
    expect(aviso.textContent).toContain('PRODUTO DE OUTRA QUINZENA');
    expect(aviso.textContent).toContain('“PO enviada”');
  });
});
