import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ForecastRelatorioCompras from './ForecastRelatorioCompras';

vi.mock('@/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() },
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

import { api } from '@/api/client';

const get = vi.mocked(api.get);

// Dados 100% sinteticos.
function item(over: Record<string, unknown> = {}) {
  return {
    linha: 3,
    n: 1,
    item: 'PRODUTO 001',
    codigos: ['C0001'],
    status: 'nao',
    demanda: -40,
    quantidadeSugerida: 40,
    embalagem: { usada: null, cadastradas: [], multiplas: false },
    quantidadeEmbalagens: null,
    quantidadeFinal: 40,
    naoFraciona: false,
    ruptura: null,
    dataLimite: null,
    vencida: false,
    leadTimeDias: 30,
    emAndamento: { chegadas: [], programacoes: [] },
    urgencia: 'no-prazo',
    diasAteRuptura: null,
    ...over,
  };
}

const A = item({ linha: 3, item: 'PRODUTO 001', productId: 41, posicaoUrgencia: 0 });
const B = item({ linha: 4, item: 'PRODUTO 002', productId: 42, posicaoUrgencia: 1 });

function relatorio() {
  return {
    quinzena: { id: 7, label: '10-2', baseDate: '2026-10-15', half: 2, origin: 'planilha', hoje: '2026-10-20' },
    totais: {
      itens: 2,
      fontes: 1,
      vencidas: 0,
      semEmbalagem: 2,
      multiplasEmbalagens: 0,
      porUrgencia: { 'sem-estoque': 0, critico: 0, atrasado: 0, 'no-prazo': 2 },
    },
    fora: { semLeadTime: 0, semConsumoSemFalta: 0 },
    urgencia: { diasCritico: 15 },
    grupos: [
      {
        fonte: 'FONTE 001',
        leadTimeDias: 30,
        dataLimiteMaisUrgente: null,
        vencidas: 0,
        urgenciaMaisAlta: 'no-prazo',
        porUrgencia: { 'sem-estoque': 0, critico: 0, atrasado: 0, 'no-prazo': 2 },
        itens: [A, B],
      },
    ],
  };
}

function decisao(productId: number, quantidadeKg = 500) {
  return {
    productId,
    quantidadeKg,
    status: 'nao',
    observacao: null,
    sugeridaKg: 0,
    demandaKg: 0,
    decididaPorId: 1,
    criadaEm: '2026-10-26T17:30:00.000Z',
    atualizadaEm: '2026-10-26T17:30:00.000Z',
  };
}

// 46: candidato sem demanda (FONTE 002) | 47: candidato com demanda, incluido a mao (FONTE 002) | 48: sem fonte |
// 49: sem codigo vinculado ao catalogo (FONTE 003) | 50: 0 kg
const CANDIDATOS = {
  snapshotId: 7,
  label: '10-2',
  fonte: null,
  fontes: [
    {
      fonte: 'FONTE 002',
      itens: [
        {
          productId: 46,
          item: 'PRODUTO SEM DEMANDA',
          codigos: ['SD-001'],
          fonte: 'FONTE 002',
          demandaKg: 0,
          quantidadeSugeridaKg: null,
          motivoForaDaLista: 'sem-demanda-com-analise',
          coberturaAteMes: '2027-03',
          coberturaAteOFimDaJanela: true,
          urgencia: null,
          grupoNome: null,
        },
        {
          productId: 47,
          item: 'PRODUTO SEM FALTA',
          codigos: ['SF-002'],
          fonte: 'FONTE 002',
          demandaKg: 360,
          quantidadeSugeridaKg: null,
          motivoForaDaLista: 'sem-falta',
          coberturaAteMes: '2027-03',
          coberturaAteOFimDaJanela: true,
          urgencia: null,
          grupoNome: null,
        },
      ],
    },
  ],
  analiseSemCotacao: [
    { productId: 48, item: 'PRODUTO SEM FONTE', codigos: ['NF-003'], fonte: '', motivo: 'sem-fonte' },
    { productId: 49, item: 'PRODUTO SEM VINCULO', codigos: ['NV-004'], fonte: 'FONTE 003', motivo: 'sem-vinculo-catalogo' },
    { productId: 50, item: 'PRODUTO ZERADO', codigos: ['ZE-005'], fonte: 'FONTE 003', motivo: 'quantidade-zero' },
  ],
};

function mockApi(decisoes: unknown[], candidatos: unknown = CANDIDATOS) {
  get.mockImplementation(async (path: string) => {
    if (path.endsWith('/decisoes')) return { data: { decisoes } };
    if (path.endsWith('/candidatos-cotacao')) return { data: candidatos };
    return { data: relatorio() };
  });
}

function renderRelatorio() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ForecastRelatorioCompras snapshotId={7} />
    </QueryClientProvider>,
  );
}

const SECAO = 'Fora da lista de compra com análise forecast';
const nomesDaLista = () =>
  Array.from(document.querySelectorAll('.fcr-grupo:not(.fcr-fora-analise) .fcr-item__nome')).map((n) => n.textContent);
const candidatosChamados = () => get.mock.calls.map((c) => String(c[0])).filter((p) => p.endsWith('/candidatos-cotacao'));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ForecastRelatorioCompras - secao "Fora da lista de compra com analise forecast"', () => {
  it('mostra o item fora da lista com a quantidade, o motivo e o selo de candidato, so leitura', async () => {
    mockApi([decisao(46, 25)]);
    renderRelatorio();
    const bloco = within(await screen.findByLabelText(SECAO));
    expect(bloco.getByText('PRODUTO SEM DEMANDA')).toBeTruthy();
    expect(bloco.getByText('SD-001')).toBeTruthy();
    expect(bloco.getByText('Sem demanda: incluído pela análise forecast')).toBeTruthy();
    expect(bloco.getByText('25')).toBeTruthy();
    expect(bloco.getByText('Candidato a cotação')).toBeTruthy();
    expect(bloco.getByText('A quantidade se edita no Painel.')).toBeTruthy();
    expect(bloco.getByText(/FONTE 002 · 1 item/)).toBeTruthy();
    expect(bloco.queryByRole('textbox')).toBeNull();
    expect(bloco.queryByRole('button')).toBeNull();
  });

  it('agrupa por fonte, com o motivo de cada item que nao da para cotar e "Sem fonte" por ultimo', async () => {
    mockApi([decisao(46, 25), decisao(47, 80), decisao(48, 10), decisao(49, 10), decisao(50, 0)]);
    renderRelatorio();
    const bloco = within(await screen.findByLabelText(SECAO));
    expect(bloco.getByText('Não dá para cotar: sem fonte')).toBeTruthy();
    expect(bloco.getByText('Não dá para cotar: sem código vinculado ao catálogo')).toBeTruthy();
    expect(bloco.getByText('Quantidade 0: não entra na cotação')).toBeTruthy();
    const legendas = within(document.querySelector('.fcr-fora-analise') as HTMLElement)
      .getAllByRole('region')
      .map((r) => r.getAttribute('aria-label'));
    expect(legendas).toEqual([
      'Fora da lista de compra: FONTE 002',
      'Fora da lista de compra: FONTE 003',
      'Fora da lista de compra: Sem fonte',
    ]);
    // o incluido a mao com demanda (P2) entra uma vez so
    expect(bloco.getAllByText('PRODUTO SEM FALTA')).toHaveLength(1);
    expect(bloco.getAllByText('Candidato a cotação')).toHaveLength(2);
  });

  it('o selo "Só com análise forecast" conta a lista e a secao; com o filtro ligado a secao continua visivel', async () => {
    mockApi([decisao(42), decisao(46, 25)]);
    renderRelatorio();
    await screen.findByLabelText(SECAO);
    // a chave mora no balao Filtros; com analise preenchida o padrao abre ligado
    fireEvent.click(await screen.findByTestId('fcr-filtros-botao'));
    const chave = await screen.findByRole('switch', { name: 'Só com análise forecast 2' });
    expect(chave.getAttribute('aria-checked')).toBe('true');
    expect(nomesDaLista()).toEqual(['PRODUTO 002']);
    expect(within(screen.getByLabelText(SECAO)).getByText('PRODUTO SEM DEMANDA')).toBeTruthy();

    fireEvent.click(chave);
    expect(chave.getAttribute('aria-checked')).toBe('false');
    expect(nomesDaLista()).toHaveLength(2);
    expect(within(screen.getByLabelText(SECAO)).getByText('PRODUTO SEM DEMANDA')).toBeTruthy();
  });

  it('nao muda o resumo do topo nem o "Mostrando N de M"', async () => {
    mockApi([decisao(46, 25), decisao(48, 10)]);
    renderRelatorio();
    await screen.findByLabelText(SECAO);
    expect(screen.getByText('2 itens em 1 fonte')).toBeTruthy();
    // as 2 decisoes sao de itens de fora da lista: o padrao so olha a lista, entao a analise abre DESLIGADA e o relatorio e o de sempre
    expect(await screen.findByText('Mostrando 2 de 2 itens · todas as faixas · por urgência')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Ver todos os/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Filtros do relatório' })).toBeTruthy();
    expect(nomesDaLista()).toEqual(expect.arrayContaining(['PRODUTO 001', 'PRODUTO 002']));
    expect(nomesDaLista()).toHaveLength(2);
  });

  it('segue a busca do relatorio (nome ou codigo) e avisa quando nada da secao casa', async () => {
    mockApi([decisao(46, 25), decisao(48, 10)]);
    renderRelatorio();
    await screen.findByLabelText(SECAO);
    const campo = screen.getByRole('searchbox', { name: 'Buscar item por nome ou código DBCorp' });

    fireEvent.change(campo, { target: { value: 'nf-003' } });
    await waitFor(() => {
      const bloco = within(screen.getByLabelText(SECAO));
      expect(bloco.queryByText('PRODUTO SEM DEMANDA')).toBeNull();
      expect(bloco.getByText('PRODUTO SEM FONTE')).toBeTruthy();
      expect(bloco.getByText(/1 de 2 itens/)).toBeTruthy();
    });

    fireEvent.change(campo, { target: { value: 'nada-casa' } });
    await waitFor(() =>
      expect(within(screen.getByLabelText(SECAO)).getByText('Nenhum item desta seção casa com a busca.')).toBeTruthy(),
    );
  });

  it('decisao apagada some da secao', async () => {
    mockApi([decisao(46, 25)]);
    const { unmount } = renderRelatorio();
    await screen.findByLabelText(SECAO);
    unmount();
    mockApi([]);
    renderRelatorio();
    await screen.findByText('2 itens em 1 fonte');
    expect(screen.queryByLabelText(SECAO)).toBeNull();
  });

  it('sem decisao de item fora da lista: nao renderiza a secao e nem consulta os candidatos', async () => {
    mockApi([decisao(42)]);
    renderRelatorio();
    await screen.findByText('2 itens em 1 fonte');
    expect(screen.queryByLabelText(SECAO)).toBeNull();
    expect(candidatosChamados()).toHaveLength(0);
  });

  it('candidatos indisponiveis (erro): a secao nao aparece e o resto do relatorio segue', async () => {
    get.mockImplementation(async (path: string) => {
      if (path.endsWith('/decisoes')) return { data: { decisoes: [decisao(46, 25)] } };
      if (path.endsWith('/candidatos-cotacao')) throw new Error('rede');
      return { data: relatorio() };
    });
    renderRelatorio();
    await screen.findByText('2 itens em 1 fonte');
    await waitFor(() => expect(candidatosChamados().length).toBeGreaterThan(0));
    expect(screen.queryByLabelText(SECAO)).toBeNull();
  });

  it('na impressao a secao sai (beforeprint) e volta (afterprint)', async () => {
    mockApi([decisao(46, 25)]);
    renderRelatorio();
    const bloco = await screen.findByLabelText(SECAO);
    expect(bloco.hidden).toBe(false);
    window.dispatchEvent(new Event('beforeprint'));
    expect(bloco.hidden).toBe(true);
    window.dispatchEvent(new Event('afterprint'));
    expect(bloco.hidden).toBe(false);
  });
});
