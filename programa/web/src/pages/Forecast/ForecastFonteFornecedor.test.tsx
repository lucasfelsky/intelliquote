import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ForecastFontesModal from './ForecastFontesModal';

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

import { api, ApiError } from '@/api/client';
import type { ForecastPrazoReal } from '@/services/forecastFontes';

const get = vi.mocked(api.get);
const patch = vi.mocked(api.patch);

const URL_PRAZO = '/v1/forecast/sources/prazo-real';
const URL_FONTES = '/v1/forecast/sources';
const URL_FORNECEDORES = '/v1/suppliers';
const URL_EVENTOS = '/v1/forecast/lead-time-events';

const est = (media: number) => ({ chegadas: 12, media, mediana: media, min: media - 10, max: media + 10, poucasChegadas: false });

// Dados 100% sinteticos.
const PRAZO: ForecastPrazoReal = {
  quinzena: { id: 9, label: '11-1', baseDate: '2033-11-05' },
  disponivel: true,
  motivo: null,
  janelaDias: 365,
  minChegadas: 3,
  padraoEtdDias: 35,
  fontes: [
    { sourceId: 1, nome: 'FONTE A', leadTimeDays: 90, clearanceDays: 7, etdDiasUsado: 28, real: { po: est(92), etd: est(40) } },
    { sourceId: 2, nome: 'FONTE B', leadTimeDays: 60, clearanceDays: 5, etdDiasUsado: 35, real: { po: est(102), etd: est(55) } },
    { sourceId: 3, nome: 'FONTE C', leadTimeDays: 45, clearanceDays: 5, etdDiasUsado: 35, real: { po: est(70), etd: est(30) } },
  ],
  semFonte: { chegadas: 0 },
};

const ATIVOS = [
  { id: 102, name: 'FORNECEDOR SINTETICO B' },
  { id: 101, name: 'FORNECEDOR SINTETICO A' },
];

type Vinculo = { id: number; name: string } | null;

let vinculos: Record<number, Vinculo>;
let listaDeFontesFalha: boolean;
let fornecedoresFalham: boolean;
let client: QueryClient;

function fonteDaLista(id: number, name: string) {
  const supplier = vinculos[id] ?? null;
  return { id, name, leadTimeDays: 30, clearanceDays: null, isActive: true, countryCode: 'CN', supplierId: supplier?.id ?? null, supplier };
}

function renderModal(podeEditar: boolean) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ForecastFontesModal podeEditar={podeEditar} onFechar={vi.fn()} />
    </QueryClientProvider>,
  );
}

const linhaDe = (nome: string) => screen.getByRole('rowheader', { name: nome }).closest('tr') as HTMLElement;
const chamadasDeFornecedores = () => get.mock.calls.filter(([path]) => path === URL_FORNECEDORES);
const botaoEditar = (nome: string) => screen.getByRole('button', { name: `Editar fornecedor de ${nome}` });

async function abrirEdicao(nome: string) {
  await screen.findByRole('rowheader', { name: nome });
  await waitFor(() => expect(screen.queryByRole('button', { name: `Editar fornecedor de ${nome}` })).not.toBeNull());
  fireEvent.click(botaoEditar(nome));
  return (await screen.findByLabelText(`Fornecedor de ${nome}`)) as HTMLSelectElement;
}

beforeEach(() => {
  vi.clearAllMocks();
  vinculos = { 1: { id: 101, name: 'FORNECEDOR SINTETICO A' }, 2: null, 3: { id: 103, name: 'FORNECEDOR INATIVO SINTETICO' } };
  listaDeFontesFalha = false;
  fornecedoresFalham = false;
  get.mockImplementation(async (path: string) => {
    if (path === URL_PRAZO) return { data: PRAZO };
    if (path === URL_FONTES) {
      if (listaDeFontesFalha) throw new ApiError(500, null);
      return { data: [fonteDaLista(1, 'FONTE A'), fonteDaLista(2, 'FONTE B'), fonteDaLista(3, 'FONTE C')] };
    }
    if (path === URL_FORNECEDORES) {
      if (fornecedoresFalham) throw new ApiError(500, null);
      return { data: ATIVOS, pagination: { totalPages: 1 } };
    }
    if (path === URL_EVENTOS) return { data: [] };
    throw new Error(`GET inesperado: ${path}`);
  });
  patch.mockResolvedValue({ data: { id: 2, name: 'FONTE B' } });
});

describe('coluna Fornecedor da tabela de fontes', () => {
  it('leitura: cabecalho, nome do fornecedor, selo "Sem fornecedor" e aviso agregado', async () => {
    renderModal(true);
    await screen.findByRole('rowheader', { name: 'FONTE A' });
    expect(screen.getByRole('columnheader', { name: 'Fornecedor' })).toBeTruthy();
    expect(await screen.findByText('1 fonte sem fornecedor do IntelliQuote: o Enviar PO não funciona para os itens dela.')).toBeTruthy();
    expect(within(linhaDe('FONTE A')).getByText('FORNECEDOR SINTETICO A')).toBeTruthy();
    expect(within(linhaDe('FONTE B')).getByText('Sem fornecedor')).toBeTruthy();
    expect(within(linhaDe('FONTE B')).queryByRole('alert')).toBeNull();
  });

  it('viewer: sem botao de editar fornecedor e sem GET /v1/suppliers', async () => {
    renderModal(false);
    await screen.findByRole('rowheader', { name: 'FONTE A' });
    await screen.findByText('FORNECEDOR SINTETICO A');
    expect(screen.queryByRole('button', { name: /Editar fornecedor de/ })).toBeNull();
    expect(chamadasDeFornecedores()).toHaveLength(0);
  });

  it('lista de fontes com erro: celula "—", sem editar fornecedor; o lead time continua editavel', async () => {
    listaDeFontesFalha = true;
    renderModal(true);
    await screen.findByRole('rowheader', { name: 'FONTE A' });
    await screen.findByText('Não foi possível carregar o país das fontes.');
    const celulas = within(linhaDe('FONTE A')).getAllByRole('cell');
    // "Fonte" e rowheader (fora de 'cell'), entao a celula da coluna = indice do columnheader - 1
    const colunaFornecedor = screen.getAllByRole('columnheader').findIndex((h) => h.textContent === 'Fornecedor') - 1;
    expect(colunaFornecedor).toBeGreaterThanOrEqual(0);
    expect(celulas[colunaFornecedor]?.textContent).toBe('—');
    expect(screen.queryByRole('button', { name: /Editar fornecedor de/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Editar lead time de FONTE A' })).toBeTruthy();
  });

  it('comprador liga o fornecedor: PATCH, invalidacao, aviso e foco no botao Editar', async () => {
    renderModal(true);
    const invalidar = vi.spyOn(client, 'invalidateQueries');
    const select = await abrirEdicao('FONTE B');
    expect(select.value).toBe('');
    fireEvent.change(select, { target: { value: '102' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar fornecedor de FONTE B' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/v1/forecast/sources/2', { supplierId: 102 }));
    expect(await screen.findByText('Fornecedor de FONTE B salvo: FORNECEDOR SINTETICO B.')).toBeTruthy();
    expect(invalidar).toHaveBeenCalledWith({ queryKey: ['forecast', 'fontes'] });
    await waitFor(() => expect(document.activeElement).toBe(botaoEditar('FONTE B')));
  });

  it('remover: a opcao "Sem fornecedor" envia supplierId null', async () => {
    renderModal(true);
    const select = await abrirEdicao('FONTE A');
    expect(select.value).toBe('101');
    fireEvent.change(select, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar fornecedor de FONTE A' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/v1/forecast/sources/1', { supplierId: null }));
    expect(
      await screen.findByText('Fornecedor de FONTE A removido. O Enviar PO fica bloqueado para os itens desta fonte.'),
    ).toBeTruthy();
  });

  it('salvar sem mudar nada nao chama o PATCH e fecha a edicao', async () => {
    renderModal(true);
    await abrirEdicao('FONTE A');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar fornecedor de FONTE A' }));
    await waitFor(() => expect(screen.queryByLabelText('Fornecedor de FONTE A')).toBeNull());
    expect(patch).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(botaoEditar('FONTE A')));
  });

  it('fornecedor atual fora dos ativos aparece como opcao extra, selecionada', async () => {
    renderModal(true);
    const select = await abrirEdicao('FONTE C');
    const opcao = within(select).getByRole('option', { name: 'FORNECEDOR INATIVO SINTETICO (não está entre os ativos)' }) as HTMLOptionElement;
    expect(opcao.selected).toBe(true);
    expect(select.value).toBe('103');
  });

  it('erro 400 e 403 do servidor viram alerta em portugues', async () => {
    renderModal(true);
    const select = await abrirEdicao('FONTE B');
    patch.mockRejectedValueOnce(new ApiError(400, { message: 'Fornecedor nao encontrado.' }));
    fireEvent.change(select, { target: { value: '102' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar fornecedor de FONTE B' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Fornecedor não encontrado (pode ter sido excluído). Escolha outro.');

    patch.mockRejectedValueOnce(new ApiError(403, null));
    fireEvent.click(screen.getByRole('button', { name: 'Salvar fornecedor de FONTE B' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('Seu perfil não pode alterar o fornecedor das fontes.'),
    );
  });

  it('falha ao carregar os fornecedores: alerta e o Cancelar devolve o foco', async () => {
    fornecedoresFalham = true;
    renderModal(true);
    await screen.findByRole('rowheader', { name: 'FONTE B' });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Editar fornecedor de FONTE B' })).not.toBeNull());
    fireEvent.click(botaoEditar('FONTE B'));
    expect((await screen.findByRole('alert')).textContent).toBe('Não foi possível carregar os fornecedores do IntelliQuote.');
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar fornecedor de FONTE B' }));
    await waitFor(() => expect(document.activeElement).toBe(botaoEditar('FONTE B')));
  });

  it('cancelar sem salvar devolve o foco e nao chama o PATCH', async () => {
    renderModal(true);
    const select = await abrirEdicao('FONTE B');
    fireEvent.change(select, { target: { value: '101' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar fornecedor de FONTE B' }));
    await waitFor(() => expect(screen.queryByLabelText('Fornecedor de FONTE B')).toBeNull());
    expect(patch).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(botaoEditar('FONTE B')));
  });
});
