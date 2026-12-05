import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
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

const NOME_CAMPO = 'Buscar item por nome ou código DBCorp';
const PATH_XLSX = '/v1/forecast/snapshots/7/relatorio-compras/xlsx';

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

// A e B no prazo (FONTE 001); C atrasado (FONTE 002). "acido" so casa A; "produto" casa B e C.
const A = item({ linha: 3, item: 'ÁCIDO SINTÉTICO', codigos: ['C0001'], productId: 41, posicaoUrgencia: 1 });
const B = item({ linha: 4, item: 'PRODUTO 002', codigos: ['C0002'], productId: 42, posicaoUrgencia: 2 });
const C = item({
  linha: 5,
  item: 'PRODUTO 003',
  codigos: ['C0003'],
  productId: 43,
  posicaoUrgencia: 0,
  urgencia: 'atrasado',
  vencida: true,
});

function relatorio(extra: Record<string, unknown> = {}) {
  return {
    quinzena: { id: 7, label: '10-2', baseDate: '2026-10-15', half: 2, origin: 'planilha', hoje: '2026-10-20' },
    totais: {
      itens: 3,
      fontes: 2,
      vencidas: 1,
      semEmbalagem: 3,
      multiplasEmbalagens: 0,
      porUrgencia: { 'sem-estoque': 0, critico: 0, atrasado: 1, 'no-prazo': 2 },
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
      {
        fonte: 'FONTE 002',
        leadTimeDias: 30,
        dataLimiteMaisUrgente: null,
        vencidas: 1,
        urgenciaMaisAlta: 'atrasado',
        porUrgencia: { 'sem-estoque': 0, critico: 0, atrasado: 1, 'no-prazo': 0 },
        itens: [C],
      },
    ],
    ...extra,
  };
}

function decisao(productId: number) {
  return {
    productId,
    quantidadeKg: 500,
    status: 'cotando',
    observacao: null,
    sugeridaKg: 40,
    demandaKg: -40,
    decididaPorId: 1,
    criadaEm: '2026-10-26T17:30:00.000Z',
    atualizadaEm: '2026-10-26T17:30:00.000Z',
  };
}

function mockApi(decisoes: unknown[] = [], extra: Record<string, unknown> = {}) {
  get.mockImplementation(async (path: string) => {
    if (path.endsWith('/decisoes')) return { data: { decisoes } };
    if (path === PATH_XLSX) return { data: { fileName: 'relatorio.xlsx', contentBase64: btoa('x') } };
    return { data: relatorio(extra) };
  });
}

function novoClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

// Montagem padrao: SEM router (como os demais testes do relatorio).
function renderRelatorio() {
  return render(
    <QueryClientProvider client={novoClient()}>
      <ForecastRelatorioCompras snapshotId={7} />
    </QueryClientProvider>,
  );
}

function EspiaoDaUrl() {
  const { search } = useLocation();
  return <output data-testid="url">{search}</output>;
}

// Montagem COM router, para o termo na URL.
function renderComRouter(entrada: string) {
  return render(
    <QueryClientProvider client={novoClient()}>
      <MemoryRouter initialEntries={[entrada]}>
        <Routes>
          <Route path="/forecast" element={<ForecastRelatorioCompras snapshotId={7} />} />
        </Routes>
        <EspiaoDaUrl />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

// A faixa de urgencia e um radio e a chave de analise um switch, ambos no balao do botao Filtros: abre o balao se estiver fechado.
function faixa(nome: string | RegExp): HTMLElement {
  if (!screen.queryByRole('radio', { name: nome })) fireEvent.click(screen.getByTestId('fcr-filtros-botao'));
  return screen.getByRole('radio', { name: nome });
}
function chaveAnalise(): HTMLElement {
  if (!screen.queryByRole('switch', { name: /^Só com análise forecast/ })) fireEvent.click(screen.getByTestId('fcr-filtros-botao'));
  return screen.getByRole('switch', { name: /^Só com análise forecast/ });
}

const nomesVisiveis = () => Array.from(document.querySelectorAll('.fcr-item__nome')).map((n) => n.textContent);
const campo = () => screen.getByRole('searchbox', { name: NOME_CAMPO }) as HTMLInputElement;
const digitar = (texto: string) => fireEvent.change(campo(), { target: { value: texto } });
const aguardarTela = () => screen.findByText('3 itens em 2 fontes');

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ForecastRelatorioCompras - busca de item', () => {
  it('o campo existe com nome acessível, dentro da barra de controles', async () => {
    mockApi();
    renderRelatorio();
    await aguardarTela();
    expect(campo().closest('.fcr-controles')).not.toBeNull();
    expect(campo().placeholder).toBe('Item ou código');
  });

  it('ignora acento e caixa no nome', async () => {
    mockApi();
    renderRelatorio();
    await aguardarTela();
    expect(nomesVisiveis()).toHaveLength(3);
    digitar('acido');
    expect(nomesVisiveis()).toEqual(['ÁCIDO SINTÉTICO']);
  });

  it('busca pelo código DBCorp', async () => {
    mockApi();
    renderRelatorio();
    await aguardarTela();
    digitar('c0003');
    expect(nomesVisiveis()).toEqual(['PRODUTO 003']);
  });

  it('em AND com a faixa de urgência', async () => {
    mockApi();
    renderRelatorio();
    await aguardarTela();
    digitar('produto');
    expect(nomesVisiveis().sort()).toEqual(['PRODUTO 002', 'PRODUTO 003']);
    fireEvent.click(faixa(/Atrasado/));
    expect(nomesVisiveis()).toEqual(['PRODUTO 003']);
  });

  it('em AND com "Só com análise forecast"', async () => {
    mockApi([decisao(42)]);
    renderRelatorio();
    await aguardarTela();
    // o padrao liga a analise quando as decisoes carregam
    await screen.findByRole('button', { name: 'Filtros do relatório: 1 ligado' });
    digitar('produto');
    expect(nomesVisiveis()).toEqual(['PRODUTO 002']);
    // sem o filtro de analise a mesma busca acha 2 itens: ele soma ao termo (AND)
    fireEvent.click(chaveAnalise());
    expect(nomesVisiveis().sort()).toEqual(['PRODUTO 002', 'PRODUTO 003']);
  });

  it('em AND com a visão: grupo e faixa sem item some', async () => {
    mockApi();
    renderRelatorio();
    await aguardarTela();
    digitar('c0003');
    expect(screen.getByRole('region', { name: 'Itens: Atrasado' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Itens: No prazo' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Por fonte' }));
    expect(screen.getByRole('region', { name: 'Itens da fonte FONTE 002' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Itens da fonte FONTE 001' })).toBeNull();
  });

  it('a contagem "Mostrando" traz o termo e segue com aria-live', async () => {
    mockApi();
    renderRelatorio();
    await aguardarTela();
    digitar('acido');
    const mostrando = document.querySelector('.fcr-mostrando');
    expect(mostrando?.textContent).toBe('Mostrando 1 de 3 itens · todas as faixas · busca “acido” · por urgência');
    expect(mostrando?.getAttribute('aria-live')).toBe('polite');
  });

  it('sem resultado por causa da busca: mensagem própria e "Limpar busca" restaura a lista e o foco', async () => {
    mockApi();
    renderRelatorio();
    await aguardarTela();
    digitar('zzz');
    const vazio = document.querySelector('.fcr-busca__vazio') as HTMLElement;
    expect(vazio.textContent).toContain('Nenhum item casa com a busca “zzz”.');
    expect(vazio.textContent).not.toContain('filtros atuais');
    expect(nomesVisiveis()).toHaveLength(0);

    fireEvent.click(within(vazio).getByRole('button', { name: 'Limpar busca' }));
    expect(nomesVisiveis()).toHaveLength(3);
    expect(campo().value).toBe('');
    expect(document.activeElement).toBe(campo());
  });

  it('o vazio de outro filtro não muda: sem decisões a mensagem de análise continua', async () => {
    mockApi([]);
    renderRelatorio();
    await aguardarTela();
    fireEvent.click(await screen.findByTestId('fcr-filtros-botao'));
    fireEvent.click(await screen.findByRole('switch', { name: 'Só com análise forecast 0' }));
    expect(screen.getByText('Nenhum item com análise forecast preenchida nesta faixa.')).toBeTruthy();

    digitar('produto');
    expect(screen.getByText('Nenhum item com análise forecast preenchida nesta faixa.')).toBeTruthy();
    expect(document.querySelector('.fcr-busca__vazio')).toBeNull();
  });

  it('busca com outro filtro e sem resultado por causa da busca: avisa "com os filtros atuais"', async () => {
    mockApi();
    renderRelatorio();
    await aguardarTela();
    fireEvent.click(faixa(/Atrasado/));
    digitar('acido');
    const vazio = document.querySelector('.fcr-busca__vazio') as HTMLElement;
    expect(vazio.textContent).toContain('Nenhum item casa com a busca “acido” com os filtros atuais.');
  });

  it('Esc limpa o campo e o botão de limpar só existe com texto', async () => {
    mockApi();
    renderRelatorio();
    await aguardarTela();
    expect(screen.queryByRole('button', { name: 'Limpar busca' })).toBeNull();

    digitar('acido');
    expect(nomesVisiveis()).toHaveLength(1);
    fireEvent.keyDown(campo(), { key: 'Escape' });
    expect(campo().value).toBe('');
    expect(nomesVisiveis()).toHaveLength(3);
    expect(screen.queryByRole('button', { name: 'Limpar busca' })).toBeNull();

    digitar('acido');
    fireEvent.click(screen.getByRole('button', { name: 'Limpar busca' }));
    expect(campo().value).toBe('');
    expect(nomesVisiveis()).toHaveLength(3);
    expect(document.activeElement).toBe(campo());
  });

  it('sem router a busca funciona sem erro', async () => {
    mockApi();
    renderRelatorio();
    await aguardarTela();
    digitar('c0002');
    expect(nomesVisiveis()).toEqual(['PRODUTO 002']);
  });
});

describe('ForecastRelatorioCompras - busca na URL', () => {
  it('lê buscaCompras ao montar, grava com debounce, remove ao limpar e preserva os outros parâmetros', async () => {
    mockApi();
    renderComRouter('/forecast?visao=compras&buscaCompras=acido&busca=painel');
    await aguardarTela();
    expect(campo().value).toBe('acido');
    expect(nomesVisiveis()).toEqual(['ÁCIDO SINTÉTICO']);
    const url = () => screen.getByTestId('url').textContent ?? '';

    digitar('produto');
    expect(url()).toContain('buscaCompras=acido');
    await waitFor(() => expect(url()).toContain('buscaCompras=produto'));
    expect(url()).toContain('visao=compras');
    expect(url()).toContain('busca=painel');
    expect(nomesVisiveis().sort()).toEqual(['PRODUTO 002', 'PRODUTO 003']);

    fireEvent.click(screen.getByRole('button', { name: 'Limpar busca' }));
    await waitFor(() => expect(url()).not.toContain('buscaCompras'));
    expect(url()).toContain('visao=compras');
    expect(url()).toContain('busca=painel');
    expect(nomesVisiveis()).toHaveLength(3);
  });

  it('sem termo na URL não grava nada ao montar', async () => {
    mockApi();
    renderComRouter('/forecast?visao=compras');
    await aguardarTela();
    await new Promise((r) => setTimeout(r, 400));
    expect(screen.getByTestId('url').textContent).toBe('?visao=compras');
  });
});

describe('ForecastRelatorioCompras - busca, exportação, impressão e seções complementares', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  it('XLSX e MACRO ignoram a busca (mesmos parâmetros de sempre)', async () => {
    mockApi();
    renderRelatorio();
    await aguardarTela();
    digitar('acido');

    fireEvent.click(screen.getByRole('button', { name: 'Baixar XLSX' }));
    await screen.findByText('XLSX gerado: relatorio.xlsx');
    expect(get).toHaveBeenCalledWith(PATH_XLSX, { hoje: '2026-10-20' });

    fireEvent.click(screen.getByRole('button', { name: 'Baixar planilha MACRO (XLSX)' }));
    await screen.findByText('Planilha MACRO gerada: relatorio.xlsx');
    expect(get).toHaveBeenCalledWith(PATH_XLSX, { hoje: '2026-10-20', layout: 'macro' });
  });

  it('impressão: imprime o recorte e o campo fica onde some no papel', async () => {
    mockApi();
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    renderRelatorio();
    await aguardarTela();
    digitar('acido');
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir / Salvar como PDF' }));
    expect(print).toHaveBeenCalledTimes(1);
    expect(campo().closest('.fcr-controles')).not.toBeNull();
    expect(nomesVisiveis()).toEqual(['ÁCIDO SINTÉTICO']);
  });

  it('seções complementares (sob demanda e sem consumo) não são filtradas pela busca', async () => {
    const sob = {
      linha: 9,
      n: 2,
      productId: 9,
      item: 'PRODUTO 009',
      codigos: ['C0009'],
      fonte: 'FONTE 001',
      status: 'nao',
      motivo: 'MOTIVO SINTETICO',
      demanda: -800,
      quantidadeSugerida: 800,
      estoque: 300,
      chegadas: [],
      programacoes: [{ anoMes: '2026-11', quantidade: 800 }],
      programado: 800,
      programacaoDescoberta: 500,
      obs: '',
    };
    const sem = {
      linha: 101,
      n: 101,
      productId: null,
      item: 'PRODUTO 101',
      codigos: ['C0101'],
      fonte: 'FONTE 001',
      status: 'nao',
      motivos: ['estoque'],
      estoque: 10,
      programado: 0,
      programacoes: [],
      chegadas: [],
      semLeadTime: false,
      obs: '',
    };
    mockApi([], {
      fora: { semLeadTime: 0, semConsumoSemFalta: 0, semConsumoSemMovimento: 0, sobDemanda: 1 },
      sobDemanda: { itens: [sob] },
      semConsumo: { itens: [sem] },
    });
    renderRelatorio();
    await aguardarTela();
    digitar('acido');
    // a lista de compra fica so com o item da busca; as seções complementares seguem completas
    expect(nomesVisiveis()).toEqual(expect.arrayContaining(['ÁCIDO SINTÉTICO', 'PRODUTO 009', 'PRODUTO 101']));
    expect(nomesVisiveis()).not.toContain('PRODUTO 002');
    expect(nomesVisiveis()).not.toContain('PRODUTO 003');
    expect(within(screen.getByRole('region', { name: 'Itens sob demanda' })).getByText('PRODUTO 009')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Itens sem consumo' })).getByText('PRODUTO 101')).toBeTruthy();
  });
});
