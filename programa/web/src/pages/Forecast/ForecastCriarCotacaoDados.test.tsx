import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ForecastRelatorioCompras from './ForecastRelatorioCompras';
import { ProvedorGerarCotacao } from './ForecastGerarCotacao';

// Porto de destino e prazo (opcionais) do pop-up "Criar cotacao": valem para todas as cotacoes do lote. Dados 100% sinteticos.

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
import { abrirCotar } from '@/test/forecastDetalhes';
import { prazoDaCotacaoParaIso } from '@/services/forecastCotacaoLote';
import { portalLinkExpiryFromDeadline } from '@/services/dispatch';

const get = vi.mocked(api.get);
const put = vi.mocked(api.put);
const post = vi.mocked(api.post);
const del = vi.mocked(api.del);

function item(over: Record<string, unknown> = {}) {
  return {
    linha: 3,
    n: 1,
    productId: 41,
    item: 'PRODUTO 001',
    codigos: ['C0041'],
    status: 'nao',
    demanda: -40,
    quantidadeSugerida: 40,
    embalagem: { usada: null, cadastradas: [], multiplas: false },
    quantidadeEmbalagens: null,
    quantidadeFinal: 125,
    naoFraciona: false,
    ruptura: { indiceMes: 1, anoMes: '2026-11', data: '2026-11-21', jaNaDataBase: false },
    dataLimite: '2026-10-22',
    vencida: false,
    leadTimeDias: 30,
    emAndamento: { chegadas: [], programacoes: [] },
    ...over,
  };
}

const grupos = [
  { fonte: 'FONTE 001', itens: [item({ linha: 3, productId: 41, item: 'PRODUTO 001', codigos: ['C0041'], quantidadeFinal: 125 })] },
  { fonte: 'FONTE 002', itens: [item({ linha: 4, productId: 43, item: 'PRODUTO 003', codigos: ['C0043'], quantidadeFinal: 300 })] },
];

function instalarApi() {
  get.mockImplementation((async (path: string) => {
    if (path === '/v1/forecast/products') {
      return {
        data: [41, 43].map((id) => ({
          id,
          name: `PRODUTO ${id}`,
          isActive: true,
          source: { id: 1, name: 'FONTE 001' },
          codes: [
            {
              id: id * 10,
              position: 1,
              code: `C${String(id).padStart(4, '0')}`,
              catalogItemId: id + 100,
              catalogItem: { id: id + 100, commercialName: `ITEM ${id}`, marketName: `M${id}` },
            },
          ],
        })),
      };
    }
    if (path.endsWith('/decisoes')) return { data: { snapshotId: 7, label: '10-2', decisoes: [] } };
    if (path.endsWith('/rascunho-cotacao')) return { data: null };
    if (path.endsWith('/candidatos-cotacao')) return { data: { snapshotId: 7, label: '10-2', fonte: null, fontes: [], excluidos: [] } };
    if (path.endsWith('/relatorio-compras')) {
      return {
        data: {
          quinzena: { id: 7, label: '10-2', baseDate: '2026-10-15', half: 2, origin: 'planilha', hoje: '2026-10-20' },
          totais: { itens: 2, fontes: 2, vencidas: 0, semEmbalagem: 2, multiplasEmbalagens: 0 },
          fora: { semLeadTime: 0, semConsumoSemFalta: 0 },
          grupos: grupos.map((g) => ({ fonte: g.fonte, leadTimeDias: 30, dataLimiteMaisUrgente: '2026-10-22', vencidas: 0, itens: g.itens })),
        },
      };
    }
    return { data: {} };
  }) as never);
  put.mockResolvedValue({ data: { acao: 'create', rascunho: null } } as never);
  del.mockResolvedValue({ data: { acao: 'delete', rascunho: null } } as never);
  post.mockImplementation((async (_path: string, body: { itens: Array<{ productId: number; quantidadeKg: number }> }) => ({
    data: {
      snapshotId: 7,
      label: '10-2',
      cotacoes: body.itens.map((i, n) => ({
        id: 501 + n,
        requestCode: `COT-000${n + 1}`,
        fonte: i.productId === 41 ? 'FONTE 001' : 'FONTE 002',
        itens: [{ productId: i.productId, item: `PRODUTO ${i.productId}`, quantidadeKg: i.quantidadeKg }],
      })),
    },
  })) as never);
}

function renderRelatorio() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/forecast']}>
        <Routes>
          <Route
            path="/forecast"
            element={
              <ProvedorGerarCotacao snapshotId={7} podeCriar>
                <ForecastRelatorioCompras snapshotId={7} podeEditar />
              </ProvedorGerarCotacao>
            }
          />
          <Route path="/cotacoes/:id" element={<div>detalhe</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const botaoGerar = (d: HTMLElement) => within(d).getByRole('button', { name: /^Gerar( \d+)? cotaç(ão|ões)$|^Gerando…$/ }) as HTMLButtonElement;
const campoPorto = (d: HTMLElement) => within(d).getByLabelText('Porto de destino') as HTMLInputElement;
const campoPrazo = (d: HTMLElement) => within(d).getByLabelText('Prazo') as HTMLInputElement;
const marcar = async (nome: string) => fireEvent.click(await screen.findByRole('checkbox', { name: `Selecionar ${nome}` }));

beforeEach(() => {
  vi.clearAllMocks();
  instalarApi();
});

describe('pop-up Criar cotacao: porto de destino e prazo', () => {
  it('mostra os dois campos opcionais, vazios, antes da secao de itens', async () => {
    renderRelatorio();
    const d = await abrirCotar('PRODUTO 001');
    const porto = campoPorto(d);
    const prazo = campoPrazo(d);
    expect(porto.value).toBe('');
    expect(porto.type).toBe('text');
    expect(porto.maxLength).toBe(120);
    expect(porto.placeholder).toBe('Ex.: Porto de Santos');
    expect(prazo.value).toBe('');
    expect(prazo.type).toBe('date');
    expect(within(d).getByText('Com prazo, o link do portal do fornecedor vale até o fim desse dia (horário de Brasília).')).toBeTruthy();
    const dados = within(d).getByRole('region', { name: 'Dados das cotações' });
    const itens = within(d).getByRole('region', { name: 'Itens das cotações' });
    expect(dados.compareDocumentPosition(itens) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('sem preencher: o corpo sai SEM destinationPort e SEM deadlineAt', async () => {
    renderRelatorio();
    const d = await abrirCotar('PRODUTO 001');
    fireEvent.click(botaoGerar(d));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    const corpo = post.mock.calls[0]![1] as Record<string, unknown>;
    expect(corpo).not.toHaveProperty('destinationPort');
    expect(corpo).not.toHaveProperty('deadlineAt');
    expect(Object.keys(corpo)).toEqual(['itens']);
  });

  it('porto so com espacos: o corpo sai SEM destinationPort', async () => {
    renderRelatorio();
    const d = await abrirCotar('PRODUTO 001');
    fireEvent.change(campoPorto(d), { target: { value: '   ' } });
    fireEvent.click(botaoGerar(d));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0]![1]).not.toHaveProperty('destinationPort');
  });

  it('porto (sem espacos nas pontas) e prazo vao no corpo', async () => {
    renderRelatorio();
    const d = await abrirCotar('PRODUTO 001');
    fireEvent.change(campoPorto(d), { target: { value: '  Porto de Santos  ' } });
    fireEvent.change(campoPrazo(d), { target: { value: '2026-12-20' } });
    fireEvent.click(botaoGerar(d));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0]![1]).toMatchObject({
      itens: [{ productId: 41, quantidadeKg: 125 }],
      destinationPort: 'Porto de Santos',
      deadlineAt: new Date('2026-12-20T00:00:00').toISOString(),
    });
  });

  it('lote com 2 fontes: UM POST, com porto e prazo uma unica vez e os itens das duas fontes', async () => {
    renderRelatorio();
    await marcar('PRODUTO 001');
    await marcar('PRODUTO 003');
    fireEvent.click(await screen.findByRole('button', { name: 'Criar cotação' }));
    const titulo = await screen.findByRole('heading', { name: 'Criar cotação' });
    const d = titulo.closest('dialog') as HTMLElement;
    await within(d).findByRole('button', { name: 'Cancelar' });
    fireEvent.change(campoPorto(d), { target: { value: 'Porto de Santos' } });
    fireEvent.change(campoPrazo(d), { target: { value: '2026-12-20' } });
    fireEvent.click(botaoGerar(d));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    const corpo = post.mock.calls[0]![1] as { itens: Array<{ productId: number }>; destinationPort?: string; deadlineAt?: string };
    expect(corpo.itens.map((i) => i.productId).sort()).toEqual([41, 43]);
    expect(corpo.destinationPort).toBe('Porto de Santos');
    expect(corpo.deadlineAt).toBe(new Date('2026-12-20T00:00:00').toISOString());
  });

  it('409 do backend: o pop-up segue aberto e porto e prazo digitados ficam nos campos', async () => {
    const mensagem = 'Já existe uma cotação com o código CMX-001 (inclusive excluída). Informe outro código ou deixe em branco.';
    post.mockRejectedValueOnce(new ApiError(409, { message: mensagem }));
    renderRelatorio();
    const d = await abrirCotar('PRODUTO 001');
    fireEvent.change(campoPorto(d), { target: { value: 'Porto de Santos' } });
    fireEvent.change(campoPrazo(d), { target: { value: '2026-12-20' } });
    fireEvent.click(botaoGerar(d));
    const alerta = await within(d).findByRole('alert');
    expect(alerta.textContent).toContain(mensagem);
    expect(screen.getByRole('heading', { name: 'Criar cotação' })).toBeTruthy();
    expect(campoPorto(d).value).toBe('Porto de Santos');
    expect(campoPrazo(d).value).toBe('2026-12-20');
    expect(campoPorto(d).disabled).toBe(false);
    expect(campoPrazo(d).disabled).toBe(false);
  });
});

describe('prazoDaCotacaoParaIso', () => {
  it('vazio vira null; data vira meia-noite local em ISO', () => {
    expect(prazoDaCotacaoParaIso('')).toBeNull();
    expect(prazoDaCotacaoParaIso('2026-12-20')).toBe(new Date('2026-12-20T00:00:00').toISOString());
  });

  it('prazo futuro governa o link do portal; prazo vencido cai no TTL', () => {
    const iso = prazoDaCotacaoParaIso('2026-12-20');
    expect(portalLinkExpiryFromDeadline(iso, new Date('2026-12-01T12:00:00-03:00'))).not.toBeNull();
    expect(portalLinkExpiryFromDeadline(iso, new Date('2026-12-21T12:00:00-03:00'))).toBeNull();
  });
});
