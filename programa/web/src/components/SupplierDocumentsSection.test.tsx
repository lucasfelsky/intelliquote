import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SupplierDocumentsSection } from './SupplierDocumentsSection';

let mockRole = 'comprador';
vi.mock('@/auth/AuthProvider', () => ({
  useAuth: () => ({ user: { id: 1, name: 'U', email: 'u@b.c', role: mockRole } }),
}));

const { confirmMock } = vi.hoisted(() => ({ confirmMock: vi.fn(async () => true) }));
vi.mock('@/components/useConfirm', () => ({ useConfirm: () => confirmMock }));

vi.mock('@/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() },
  ApiError: class ApiError extends Error {},
}));

import { api } from '@/api/client';

type Status = 'ok' | 'expiring' | 'due_today' | 'expired' | 'no_expiry';

function doc(
  id: number,
  name: string,
  status: Status,
  daysLeft: number | null,
  expiresOn: string | null = '2026-12-01',
) {
  return {
    id,
    supplierId: 10,
    name,
    expiresOn,
    notes: null,
    fileName: `${name}.pdf`,
    mimeType: 'application/pdf',
    fileSize: 2048,
    daysLeft,
    status,
    createdAt: '2026-10-19T12:00:00.000Z',
    updatedAt: '2026-10-19T12:00:00.000Z',
    createdBy: { id: 1, name: 'U' },
  };
}

function mockList(rows: ReturnType<typeof doc>[]) {
  vi.mocked(api.get).mockImplementation((async () => rows) as typeof api.get);
}

function renderSection(documentsNotes: string | null = null) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <SupplierDocumentsSection supplierId={10} supplierName="ACME Ltda" documentsNotes={documentsNotes} />
    </QueryClientProvider>,
  );
}

function pickFile(file: File) {
  const input = document.querySelector('#sd-file') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
}

describe('SupplierDocumentsSection', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.post).mockReset();
    vi.mocked(api.put).mockReset();
    vi.mocked(api.patch).mockReset();
    vi.mocked(api.del).mockReset();
    confirmMock.mockClear();
    confirmMock.mockResolvedValue(true);
    mockRole = 'comprador';
  });

  it('viewer so ve "Baixar": sem Novo documento, Editar, Substituir nem Excluir', async () => {
    mockRole = 'viewer';
    mockList([doc(1, 'Licenca', 'ok', 90)]);
    renderSection();

    expect(await screen.findByText('Licenca')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Baixar' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Novo documento' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Editar' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Substituir' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Excluir' })).toBeNull();
  });

  it('comprador ve todas as acoes', async () => {
    mockList([doc(1, 'Licenca', 'ok', 90)]);
    renderSection();

    expect(await screen.findByText('Licenca')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Novo documento' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Baixar' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Editar' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Substituir' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Excluir' })).toBeTruthy();
  });

  it('mostra o badge de situacao a partir de status/daysLeft do backend', async () => {
    mockList([
      doc(1, 'Doc A', 'expired', -3, '2026-10-16'),
      doc(2, 'Doc B', 'due_today', 0, '2026-10-19'),
      doc(3, 'Doc C', 'expiring', 5, '2026-10-24'),
      doc(4, 'Doc D', 'ok', 200, '2027-05-07'),
    ]);
    renderSection();

    expect((await screen.findByText('Vencido')).className).toContain('badge--danger');
    // "Vence hoje" e mais urgente (danger) que "Vence em N dias" (warning).
    expect(screen.getByText('Vence hoje').className).toContain('badge--danger');
    expect(screen.getByText('Vence em 5 dias').className).toContain('badge--warning');
    expect(screen.getByText('Em dia').className).not.toContain('badge--');
    // Data formatada por split, sem deslocamento de fuso.
    expect(screen.getByText('16/10/2026')).toBeTruthy();
  });

  it('abaixo de 720px renderiza cards empilhados (sem tabela) com as mesmas acoes', async () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })) as unknown as typeof window.matchMedia;

    try {
      mockList([doc(1, 'Licenca', 'expiring', 5, '2026-10-24')]);
      const { container } = renderSection();

      expect(await screen.findByText('Vence em 5 dias')).toBeTruthy();
      expect(container.querySelector('table')).toBeNull();
      expect(screen.getByRole('article', { name: 'Licenca' })).toBeTruthy();
      expect(screen.getByText('Vencimento: 24/10/2026')).toBeTruthy();
      for (const label of ['Baixar', 'Editar', 'Substituir', 'Excluir']) {
        expect(screen.getByRole('button', { name: label })).toBeTruthy();
      }
    } finally {
      window.matchMedia = original;
    }
  });

  it('modo tabela nao alarga a tabela externa: raiz width 0/min 100%, layout fixo, sem min-width nem nowrap', async () => {
    mockList([doc(1, 'Licenca', 'ok', 90)]);
    const { container } = renderSection();
    await screen.findByText('Licenca');

    const root = screen.getByText('Documentos').closest('.page-header')!.parentElement as HTMLElement;
    expect(root.style.width).toBe('0px');
    expect(root.style.minWidth).toBe('100%');
    expect(root.style.position).toBe('');

    const table = container.querySelector('table') as HTMLTableElement;
    expect(table.style.tableLayout).toBe('fixed');
    expect(table.style.width).toBe('100%');
    for (const th of Array.from(table.querySelectorAll('th'))) {
      expect(th.style.minWidth).toBe('');
      expect(th.style.width).toMatch(/%$/);
    }
    expect(container.querySelector('.row-actions--nowrap')).toBeNull();
    expect(container.querySelector('.cell-nowrap')?.textContent).toBe('01/12/2026');
  });

  it('modo cards: secao inteira sticky com a largura do ancestral rolavel (re-medida no resize)', async () => {
    const originalMatchMedia = window.matchMedia;
    const originalRO = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    let notify: () => void = () => {};
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })) as unknown as typeof window.matchMedia;
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
      constructor(cb: () => void) {
        notify = cb;
      }
      observe() {}
      disconnect() {}
    };

    try {
      mockList([doc(1, 'Licenca', 'ok', 90)]);
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const { container } = render(
        <QueryClientProvider client={qc}>
          <div className="table-wrapper" style={{ overflowX: 'auto' }} data-testid="scroller">
            <table>
              <tbody>
                <tr>
                  <td style={{ padding: '12px' }}>
                    <SupplierDocumentsSection supplierId={10} supplierName="ACME Ltda" />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </QueryClientProvider>,
      );
      const scroller = container.querySelector('[data-testid="scroller"]') as HTMLElement;
      let clientWidth = 342;
      Object.defineProperty(scroller, 'clientWidth', { configurable: true, get: () => clientWidth });

      await screen.findByRole('article', { name: 'Licenca' });
      notify();

      const root = screen.getByText('Documentos').closest('.page-header')!.parentElement as HTMLElement;
      await waitFor(() => expect(root.style.width).toBe('318px'));
      expect(root.style.position).toBe('sticky');
      expect(root.style.left).toBe('12px');
      expect(root.style.boxSizing).toBe('border-box');
      // Titulo, botao e cards ficam todos dentro da raiz sticky.
      expect(root.contains(screen.getByRole('button', { name: 'Novo documento' }))).toBe(true);
      expect(root.contains(screen.getByRole('article', { name: 'Licenca' }))).toBe(true);

      clientWidth = 500;
      notify();
      await waitFor(() => expect(root.style.width).toBe('476px'));
    } finally {
      window.matchMedia = originalMatchMedia;
      (globalThis as { ResizeObserver?: unknown }).ResizeObserver = originalRO;
    }
  });

  it('modal Substituir mostra o nome do documento e o arquivo atual', async () => {
    mockList([doc(1, 'Licenca', 'ok', 90)]);
    renderSection();

    fireEvent.click(await screen.findByRole('button', { name: 'Substituir' }));

    expect(await screen.findByText('Arquivo atual: Licenca.pdf · 2,0 KB')).toBeTruthy();
    expect(screen.getAllByText('Licenca').length).toBeGreaterThan(1);
    expect(document.querySelector('#sd-name')).toBeNull();
  });

  it('rotulo do arquivo e curto e a ajuda fica abaixo do input', async () => {
    mockList([]);
    renderSection();

    fireEvent.click(await screen.findByRole('button', { name: 'Novo documento' }));

    expect(document.querySelector('label[for="sd-file"]')?.textContent).toBe('Arquivo *');
    expect(screen.getByText('PDF, PNG ou JPEG, até 10 MB.')).toBeTruthy();
  });

  it('arquivo de 11 MB mostra erro e nao chama api.post', async () => {
    mockList([]);
    renderSection();

    fireEvent.click(await screen.findByRole('button', { name: 'Novo documento' }));
    const big = new File(['x'], 'grande.pdf', { type: 'application/pdf' });
    Object.defineProperty(big, 'size', { value: 11 * 1024 * 1024 });
    pickFile(big);

    expect((await screen.findByRole('alert')).textContent).toContain('10 MB');

    fireEvent.change(document.querySelector('#sd-name') as HTMLInputElement, {
      target: { value: 'Grande' },
    });
    fireEvent.change(document.querySelector('#sd-expires') as HTMLInputElement, {
      target: { value: '2027-01-31' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(api.post).not.toHaveBeenCalled();
  });

  it('arquivo .exe mostra erro de tipo e nao chama api.post', async () => {
    mockList([]);
    renderSection();

    fireEvent.click(await screen.findByRole('button', { name: 'Novo documento' }));
    pickFile(new File(['MZ'], 'setup.exe', { type: 'application/x-msdownload' }));

    expect((await screen.findByRole('alert')).textContent).toContain('PDF, PNG ou JPEG');

    fireEvent.change(document.querySelector('#sd-name') as HTMLInputElement, {
      target: { value: 'Setup' },
    });
    fireEvent.change(document.querySelector('#sd-expires') as HTMLInputElement, {
      target: { value: '2027-01-31' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(api.post).not.toHaveBeenCalled();
  });

  it('novo documento valido envia o arquivo em base64 e pre-preenche o nome', async () => {
    mockList([]);
    vi.mocked(api.post).mockResolvedValue(doc(9, 'Certificado', 'ok', 100));
    renderSection();

    fireEvent.click(await screen.findByRole('button', { name: 'Novo documento' }));
    pickFile(new File(['%PDF-1.7 conteudo'], 'Certificado.pdf', { type: 'application/pdf' }));

    await waitFor(() =>
      expect((document.querySelector('#sd-name') as HTMLInputElement).value).toBe('Certificado'),
    );
    fireEvent.change(document.querySelector('#sd-expires') as HTMLInputElement, {
      target: { value: '2027-01-31' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    const [url, body] = vi.mocked(api.post).mock.calls[0] as [string, Record<string, unknown>];
    expect(url).toBe('/api/v1/supplier-documents');
    expect(body).toMatchObject({
      supplierId: 10,
      name: 'Certificado',
      expiresOn: '2027-01-31',
      fileName: 'Certificado.pdf',
      mimeType: 'application/pdf',
    });
    expect(atob(body.contentBase64 as string)).toBe('%PDF-1.7 conteudo');
  });

  it('novo documento sem vencimento envia expiresOn null e nao bloqueia o formulario', async () => {
    mockList([]);
    vi.mocked(api.post).mockResolvedValue(doc(9, 'ISO 9001', 'no_expiry', null, null));
    renderSection();

    fireEvent.click(await screen.findByRole('button', { name: 'Novo documento' }));
    // Vencimento deixou de ser obrigatorio: o rotulo nao tem asterisco.
    expect(screen.getByText('Vencimento')).toBeTruthy();
    pickFile(new File(['%PDF-1.7 conteudo'], 'ISO 9001.pdf', { type: 'application/pdf' }));
    await waitFor(() =>
      expect((document.querySelector('#sd-name') as HTMLInputElement).value).toBe('ISO 9001'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    const [, body] = vi.mocked(api.post).mock.calls[0] as [string, Record<string, unknown>];
    expect(body).toMatchObject({ supplierId: 10, name: 'ISO 9001', expiresOn: null });
  });

  it('documento sem vencimento mostra "Sem vencimento" e editar so o nome nao manda a data', async () => {
    mockList([doc(1, 'ISO 9001', 'no_expiry', null, null)]);
    vi.mocked(api.patch).mockResolvedValue(doc(1, 'ISO 14001', 'no_expiry', null, null));
    renderSection();

    expect((await screen.findAllByText('Sem vencimento')).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
    expect((document.querySelector('#sd-expires') as HTMLInputElement).value).toBe('');
    fireEvent.change(document.querySelector('#sd-name') as HTMLInputElement, {
      target: { value: 'ISO 14001' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    expect(api.patch).toHaveBeenCalledWith('/api/v1/supplier-documents/1', { name: 'ISO 14001' });
  });

  it('limpar a data de um documento com vencimento envia expiresOn null', async () => {
    mockList([doc(1, 'Licenca', 'ok', 90)]);
    vi.mocked(api.patch).mockResolvedValue(doc(1, 'Licenca', 'no_expiry', null, null));
    renderSection();

    fireEvent.click(await screen.findByRole('button', { name: 'Editar' }));
    fireEvent.change(document.querySelector('#sd-expires') as HTMLInputElement, {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    expect(api.patch).toHaveBeenCalledWith('/api/v1/supplier-documents/1', { expiresOn: null });
  });

  it('renomear chama api.patch so com { name }', async () => {
    mockList([doc(1, 'Licenca', 'ok', 90)]);
    vi.mocked(api.patch).mockResolvedValue(doc(1, 'Licenca nova', 'ok', 90));
    renderSection();

    fireEvent.click(await screen.findByRole('button', { name: 'Editar' }));
    fireEvent.change(document.querySelector('#sd-name') as HTMLInputElement, {
      target: { value: 'Licenca nova' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    expect(api.patch).toHaveBeenCalledWith('/api/v1/supplier-documents/1', { name: 'Licenca nova' });
  });

  it('excluir passa pelo confirm e chama api.del', async () => {
    mockList([doc(1, 'Licenca', 'ok', 90)]);
    vi.mocked(api.del).mockResolvedValue({ ok: true });
    renderSection();

    fireEvent.click(await screen.findByRole('button', { name: 'Excluir' }));

    await waitFor(() => expect(api.del).toHaveBeenCalledWith('/api/v1/supplier-documents/1'));
    expect(confirmMock).toHaveBeenCalledTimes(1);
  });

  it('excluir cancelado no confirm nao chama api.del', async () => {
    mockList([doc(1, 'Licenca', 'ok', 90)]);
    confirmMock.mockResolvedValue(false);
    renderSection();

    fireEvent.click(await screen.findByRole('button', { name: 'Excluir' }));

    await waitFor(() => expect(confirmMock).toHaveBeenCalledTimes(1));
    expect(api.del).not.toHaveBeenCalled();
  });

  describe('Observações da documentação', () => {
    const EDIT_NAME = 'Editar observações da documentação';

    function textarea(): HTMLTextAreaElement {
      return screen.getByRole('textbox', { name: 'Observações da documentação' }) as HTMLTextAreaElement;
    }

    it('sem observação mostra o estado vazio e o botão "Adicionar"', async () => {
      mockList([]);
      renderSection();

      expect(await screen.findByText('Nenhuma observação sobre a documentação.')).toBeTruthy();
      expect(screen.getByRole('button', { name: EDIT_NAME }).textContent).toBe('Adicionar');
    });

    it('viewer e gestor leem o texto e não veem o botão de editar', async () => {
      mockList([]);
      for (const role of ['viewer', 'gestor']) {
        mockRole = role;
        const { unmount } = renderSection('Pedido COA em 10/12');
        expect(await screen.findByText('Pedido COA em 10/12')).toBeTruthy();
        expect(screen.queryByRole('button', { name: EDIT_NAME })).toBeNull();
        unmount();
      }
    });

    it('viewer sem observação vê o vazio e nenhum botão', async () => {
      mockRole = 'viewer';
      mockList([]);
      renderSection();

      expect(await screen.findByText('Nenhuma observação sobre a documentação.')).toBeTruthy();
      expect(screen.queryByRole('button', { name: EDIT_NAME })).toBeNull();
    });

    it('comprador vê o botão e o "Editar" do documento continua único', async () => {
      mockList([doc(1, 'Licenca', 'ok', 90)]);
      renderSection('Pedido COA em 10/12');

      expect(await screen.findByText('Licenca')).toBeTruthy();
      expect(screen.getByRole('button', { name: EDIT_NAME }).textContent).toBe('Editar');
      expect(screen.getAllByRole('button', { name: 'Editar' })).toHaveLength(1);
    });

    it('editar, digitar e salvar chama api.put só com { documentsNotes } e mostra o texto salvo', async () => {
      mockList([]);
      vi.mocked(api.put).mockResolvedValue({ id: 10, documentsNotes: 'Pedido COA em 10/12' });
      renderSection();

      fireEvent.click(await screen.findByRole('button', { name: EDIT_NAME }));
      expect(screen.getByText('0/2000')).toBeTruthy();
      expect(
        screen.getByText('Uso interno: o que já foi pedido, a quem e quando. Não aparece para o fornecedor.'),
      ).toBeTruthy();
      fireEvent.change(textarea(), { target: { value: 'Pedido COA em 10/12' } });
      expect(screen.getByText('19/2000')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));

      await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
      expect(api.put).toHaveBeenCalledWith('/api/v1/suppliers/10', {
        documentsNotes: 'Pedido COA em 10/12',
      });
      expect(await screen.findByText('Pedido COA em 10/12')).toBeTruthy();
      expect(screen.queryByRole('textbox', { name: 'Observações da documentação' })).toBeNull();
      expect(screen.getByRole('button', { name: EDIT_NAME }).textContent).toBe('Editar');
    });

    it('Cancelar descarta o rascunho, não chama api.put e volta ao texto original', async () => {
      mockList([]);
      renderSection('Texto original');

      fireEvent.click(await screen.findByRole('button', { name: EDIT_NAME }));
      fireEvent.change(textarea(), { target: { value: 'Rascunho descartado' } });
      fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

      expect(api.put).not.toHaveBeenCalled();
      expect(screen.getByText('Texto original')).toBeTruthy();
      expect(screen.queryByText('Rascunho descartado')).toBeNull();
    });

    it('texto só com espaços envia { documentsNotes: null } e volta ao estado vazio', async () => {
      mockList([]);
      vi.mocked(api.put).mockResolvedValue({ id: 10, documentsNotes: null });
      renderSection('Texto antigo');

      fireEvent.click(await screen.findByRole('button', { name: EDIT_NAME }));
      fireEvent.change(textarea(), { target: { value: '   ' } });
      fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));

      await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
      expect(api.put).toHaveBeenCalledWith('/api/v1/suppliers/10', { documentsNotes: null });
      expect(await screen.findByText('Nenhuma observação sobre a documentação.')).toBeTruthy();
    });

    it('sem mudança, Salvar não chama api.put e sai da edição', async () => {
      mockList([]);
      renderSection('Texto igual');

      fireEvent.click(await screen.findByRole('button', { name: EDIT_NAME }));
      fireEvent.change(textarea(), { target: { value: '  Texto igual  ' } });
      fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));

      expect(api.put).not.toHaveBeenCalled();
      expect(screen.queryByRole('textbox', { name: 'Observações da documentação' })).toBeNull();
      expect(screen.getByText('Texto igual')).toBeTruthy();
    });

    it('erro no PUT mostra o alerta e mantém o rascunho no textarea', async () => {
      mockList([]);
      vi.mocked(api.put).mockRejectedValue(new Error('falha de rede'));
      renderSection('Texto antigo');

      fireEvent.click(await screen.findByRole('button', { name: EDIT_NAME }));
      fireEvent.change(textarea(), { target: { value: 'Rascunho novo' } });
      fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));

      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain('Não foi possível salvar as observações');
      expect(alert.textContent).toContain('falha de rede');
      expect(textarea().value).toBe('Rascunho novo');
    });

    it('preserva as quebras de linha na leitura e o textarea limita a 2000', async () => {
      mockList([]);
      const { container } = renderSection('Linha 1\nLinha 2');

      await screen.findByRole('button', { name: EDIT_NAME });
      const text = container.querySelector('p.documentos-observacoes__texto');
      expect(text?.textContent).toBe('Linha 1\nLinha 2');

      fireEvent.click(screen.getByRole('button', { name: EDIT_NAME }));
      expect(textarea().maxLength).toBe(2000);
    });

    it('texto de 2000 caracteres sem espaço renderiza inteiro', async () => {
      mockList([]);
      const long = 'a'.repeat(2000);
      const { container } = renderSection(long);

      await screen.findByRole('button', { name: EDIT_NAME });
      expect(container.querySelector('p.documentos-observacoes__texto')?.textContent).toHaveLength(2000);
    });

    it('texto com HTML renderiza como texto literal (sem elementos img/b)', async () => {
      mockList([]);
      const html = '<img src=x onerror=alert(1)><b>x</b>';
      const { container } = renderSection(html);

      await screen.findByRole('button', { name: EDIT_NAME });
      const text = container.querySelector('p.documentos-observacoes__texto');
      expect(text?.textContent).toBe(html);
      expect(text?.querySelector('img, b')).toBeNull();
      expect(container.querySelector('.documentos-observacoes img, .documentos-observacoes b')).toBeNull();
    });

    it('o textarea aponta aria-describedby para o contador e a dica', async () => {
      mockList([]);
      renderSection();

      fireEvent.click(await screen.findByRole('button', { name: EDIT_NAME }));
      const ids = (textarea().getAttribute('aria-describedby') ?? '').split(' ');
      expect(ids).toEqual(['sd-documents-notes-10-counter', 'sd-documents-notes-10-hint']);
      expect(document.getElementById(ids[0] ?? '')?.textContent).toBe('0/2000');
      expect(document.getElementById(ids[1] ?? '')?.textContent).toContain('Uso interno');
    });

    it('enquanto salva, o textarea e o Cancelar ficam desabilitados e o Salvar mostra "Salvando…"', async () => {
      mockList([]);
      vi.mocked(api.put).mockImplementation((() => new Promise(() => {})) as typeof api.put);
      renderSection('Texto antigo');

      fireEvent.click(await screen.findByRole('button', { name: EDIT_NAME }));
      fireEvent.change(textarea(), { target: { value: 'Texto novo' } });
      fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));

      const saving = await screen.findByRole('button', { name: 'Salvando…' });
      expect((saving as HTMLButtonElement).disabled).toBe(true);
      expect((screen.getByRole('button', { name: 'Cancelar' }) as HTMLButtonElement).disabled).toBe(true);
      expect(textarea().disabled).toBe(true);
    });

    describe('foco e teclado', () => {
      it('ao abrir a edição o foco vai para o textarea, com o cursor no fim', async () => {
        mockList([]);
        renderSection('Texto original');

        fireEvent.click(await screen.findByRole('button', { name: EDIT_NAME }));

        expect(document.activeElement).toBe(textarea());
        expect(textarea().selectionStart).toBe('Texto original'.length);
        expect(textarea().selectionEnd).toBe('Texto original'.length);
      });

      it('Esc no textarea cancela a edição, descarta o rascunho e devolve o foco ao botão', async () => {
        mockList([]);
        renderSection('Texto original');

        fireEvent.click(await screen.findByRole('button', { name: EDIT_NAME }));
        fireEvent.change(textarea(), { target: { value: 'Rascunho descartado' } });
        fireEvent.keyDown(textarea(), { key: 'Escape' });

        expect(api.put).not.toHaveBeenCalled();
        expect(screen.queryByRole('textbox', { name: 'Observações da documentação' })).toBeNull();
        expect(screen.getByText('Texto original')).toBeTruthy();
        expect(screen.queryByText('Rascunho descartado')).toBeNull();
        expect(document.activeElement).toBe(screen.getByRole('button', { name: EDIT_NAME }));
      });

      it('Cancelar devolve o foco ao botão Editar', async () => {
        mockList([]);
        renderSection('Texto original');

        fireEvent.click(await screen.findByRole('button', { name: EDIT_NAME }));
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

        expect(document.activeElement).toBe(screen.getByRole('button', { name: EDIT_NAME }));
      });

      it('depois de Salvar com sucesso o foco volta ao botão Editar', async () => {
        mockList([]);
        vi.mocked(api.put).mockResolvedValue({ id: 10, documentsNotes: 'Novo texto' });
        renderSection();

        fireEvent.click(await screen.findByRole('button', { name: EDIT_NAME }));
        fireEvent.change(textarea(), { target: { value: 'Novo texto' } });
        fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));

        await screen.findByText('Novo texto');
        await waitFor(() =>
          expect(document.activeElement).toBe(screen.getByRole('button', { name: EDIT_NAME })),
        );
        expect(screen.getByRole('button', { name: EDIT_NAME }).textContent).toBe('Editar');
      });

      it('erro ao salvar mantém a edição e devolve o foco ao textarea', async () => {
        mockList([]);
        vi.mocked(api.put).mockRejectedValue(new Error('falha de rede'));
        renderSection('Texto antigo');

        fireEvent.click(await screen.findByRole('button', { name: EDIT_NAME }));
        fireEvent.change(textarea(), { target: { value: 'Rascunho novo' } });
        fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));

        await screen.findByRole('alert');
        await waitFor(() => expect(document.activeElement).toBe(textarea()));
        expect(textarea().value).toBe('Rascunho novo');
      });
    });
  });
});
