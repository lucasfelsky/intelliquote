import { beforeEach, describe, expect, it, vi } from 'vitest';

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
import {
  forecastFontesKeys,
  forecastFornecedorFonteErrorMessage,
  forecastFornecedoresAtivosKey,
  getForecastPrazoReal,
  listarFornecedoresAtivos,
  patchForecastSourceSupplier,
  type ForecastPrazoReal,
} from './forecastFontes';

const get = vi.mocked(api.get);
const patch = vi.mocked(api.patch);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('servico de prazo real por fonte (3C)', () => {
  it('le /v1/forecast/sources/prazo-real e desembrulha { data }', async () => {
    const dados: ForecastPrazoReal = {
      quinzena: { id: 3, label: '11-1', baseDate: '2033-11-05' },
      disponivel: true,
      motivo: null,
      janelaDias: 365,
      minChegadas: 3,
      padraoEtdDias: 35,
      fontes: [],
      semFonte: { chegadas: 0 },
    };
    get.mockResolvedValue({ data: dados });
    await expect(getForecastPrazoReal()).resolves.toEqual(dados);
    expect(get).toHaveBeenCalledWith('/v1/forecast/sources/prazo-real');
  });

  it('a chave do prazo real esta sob a chave das fontes (a invalidacao das fontes a atinge)', () => {
    expect(forecastFontesKeys.prazoReal).toEqual(['forecast', 'fontes', 'prazo-real']);
    expect(forecastFontesKeys.prazoReal.slice(0, forecastFontesKeys.todas.length)).toEqual([...forecastFontesKeys.todas]);
  });
});

describe('servico de fornecedor da fonte', () => {
  it('patchForecastSourceSupplier liga com o id e desliga com null, desembrulhando { data }', async () => {
    patch.mockResolvedValue({ data: { id: 7, name: 'FONTE SINTETICA', supplierId: 12 } });
    await expect(patchForecastSourceSupplier(7, 12)).resolves.toEqual({ id: 7, name: 'FONTE SINTETICA', supplierId: 12 });
    expect(patch).toHaveBeenCalledWith('/v1/forecast/sources/7', { supplierId: 12 });
    await patchForecastSourceSupplier(7, null);
    expect(patch).toHaveBeenLastCalledWith('/v1/forecast/sources/7', { supplierId: null });
  });

  it('listarFornecedoresAtivos junta as paginas, deduplica e ordena por nome', async () => {
    get.mockImplementation(async (_path: string, query?: Record<string, unknown>) => {
      if (query?.page === '1') {
        return { data: [{ id: 2, name: 'FORNECEDOR SINTETICO B' }, { id: 1, name: 'FORNECEDOR SINTETICO C' }], pagination: { totalPages: 2 } };
      }
      return { data: [{ id: 1, name: 'FORNECEDOR SINTETICO C' }, { id: 3, name: 'FORNECEDOR SINTETICO A' }], pagination: { totalPages: 2 } };
    });
    await expect(listarFornecedoresAtivos()).resolves.toEqual([
      { id: 3, name: 'FORNECEDOR SINTETICO A' },
      { id: 2, name: 'FORNECEDOR SINTETICO B' },
      { id: 1, name: 'FORNECEDOR SINTETICO C' },
    ]);
    expect(get).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenNthCalledWith(1, '/v1/suppliers', { status: 'active', page: '1', pageSize: '100' });
    expect(get).toHaveBeenNthCalledWith(2, '/v1/suppliers', { status: 'active', page: '2', pageSize: '100' });
  });

  it('resposta array legada: uma chamada so', async () => {
    get.mockResolvedValue([{ id: 5, name: 'FORNECEDOR SINTETICO A' }]);
    await expect(listarFornecedoresAtivos()).resolves.toEqual([{ id: 5, name: 'FORNECEDOR SINTETICO A' }]);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('sem totalPages, para quando a pagina vem com menos de 100 linhas', async () => {
    get.mockResolvedValue({ data: [{ id: 5, name: 'FORNECEDOR SINTETICO A' }] });
    await expect(listarFornecedoresAtivos()).resolves.toHaveLength(1);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('formato inesperado = lista vazia; linhas sem nome ou sem id sao descartadas', async () => {
    get.mockResolvedValue({ foo: 'bar' });
    await expect(listarFornecedoresAtivos()).resolves.toEqual([]);
    get.mockResolvedValue({
      data: [{ id: 1, name: '' }, { id: 2 }, { name: 'SEM ID' }, { id: 3, name: 'FORNECEDOR SINTETICO A' }],
      pagination: { totalPages: 1 },
    });
    await expect(listarFornecedoresAtivos()).resolves.toEqual([{ id: 3, name: 'FORNECEDOR SINTETICO A' }]);
  });

  it('mensagens de erro em portugues acentuado', () => {
    expect(forecastFornecedorFonteErrorMessage(new ApiError(400, { message: 'Fornecedor nao encontrado.' }))).toBe(
      'Fornecedor não encontrado (pode ter sido excluído). Escolha outro.',
    );
    expect(forecastFornecedorFonteErrorMessage(new ApiError(400, { message: 'Fornecedor invalido.' }))).toBe('Fornecedor inválido.');
    expect(forecastFornecedorFonteErrorMessage(new ApiError(403, null))).toBe('Seu perfil não pode alterar o fornecedor das fontes.');
    expect(forecastFornecedorFonteErrorMessage(new ApiError(500, null))).toBe(
      'Não foi possível salvar o fornecedor da fonte (HTTP 500).',
    );
    expect(forecastFornecedorFonteErrorMessage(new Error('rede'))).toBe('Sem conexão com o servidor. Tente de novo.');
  });

  it('a chave dos fornecedores ativos nao esta sob a chave das fontes (o PATCH nao a recarrega)', () => {
    expect(forecastFornecedoresAtivosKey[0]).toBe('suppliers');
    expect(forecastFornecedoresAtivosKey.slice(0, forecastFontesKeys.todas.length)).not.toEqual([...forecastFontesKeys.todas]);
  });
});
