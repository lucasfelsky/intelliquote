import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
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

import { api, ApiError } from '@/api/client';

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
const C = item({ linha: 5, item: 'PRODUTO 003', productId: 43, posicaoUrgencia: 2 });

function relatorio() {
  return {
    quinzena: { id: 7, label: '10-2', baseDate: '2026-10-15', half: 2, origin: 'planilha', hoje: '2026-10-20' },
    totais: {
      itens: 3,
      fontes: 2,
      vencidas: 0,
      semEmbalagem: 3,
      multiplasEmbalagens: 0,
      porUrgencia: { 'sem-estoque': 0, critico: 0, atrasado: 0, 'no-prazo': 3 },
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
        vencidas: 0,
        urgenciaMaisAlta: 'no-prazo',
        porUrgencia: { 'sem-estoque': 0, critico: 0, atrasado: 0, 'no-prazo': 1 },
        itens: [C],
      },
    ],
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

// 46: candidato fora da lista de compra (sem demanda) que tem analise preenchida
const CANDIDATOS = {
  snapshotId: 7,
  label: '10-2',
  fonte: null,
  fontes: [
    {
      fonte: 'FONTE 009',
      itens: [
        {
          productId: 46,
          item: 'PRODUTO SEM DEMANDA',
          codigos: ['SD-001'],
          fonte: 'FONTE 009',
          demandaKg: 0,
          quantidadeSugeridaKg: null,
          motivoForaDaLista: 'sem-demanda-com-analise',
          coberturaAteMes: '2027-03',
          coberturaAteOFimDaJanela: true,
          urgencia: null,
          grupoNome: null,
        },
      ],
    },
  ],
  analiseSemCotacao: [],
};

function mockApi(decisoes: unknown[], candidatos?: unknown) {
  get.mockImplementation(async (path: string) => {
    if (path.endsWith('/decisoes')) return { data: { decisoes } };
    if (candidatos && path.endsWith('/candidatos-cotacao')) return { data: candidatos };
    return { data: relatorio() };
  });
}

function Local() {
  const l = useLocation();
  return <span data-testid="local">{l.pathname + l.search}</span>;
}

// Com `url` o relatorio roda dentro de um Router (a escolha da analise vai para a URL); sem ela, fora dele (estado local).
function renderRelatorio(url?: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      {url ? (
        <MemoryRouter initialEntries={[url]}>
          <ForecastRelatorioCompras snapshotId={7} />
          <Local />
        </MemoryRouter>
      ) : (
        <ForecastRelatorioCompras snapshotId={7} />
      )}
    </QueryClientProvider>,
  );
}

const local = () => screen.getByTestId('local').textContent ?? '';
const parametros = () => new URLSearchParams(local().split('?')[1] ?? '');

// A chave "Só com análise forecast" mora no balao do botao Filtros: abre o balao se estiver fechado.
function chaveAnalise(): HTMLElement {
  if (!screen.queryByRole('switch', { name: /^Só com análise forecast/ })) fireEvent.click(screen.getByTestId('fcr-filtros-botao'));
  return screen.getByRole('switch', { name: /^Só com análise forecast/ });
}

const nomesVisiveis = () =>
  Array.from(document.querySelectorAll('.fcr-item__nome')).map((n) => n.textContent);

const decisoesChamadas = () => get.mock.calls.map((c) => String(c[0])).filter((p) => p.endsWith('/decisoes'));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ForecastRelatorioCompras - filtro "so com analise forecast"', () => {
  it('(i) com analise preenchida: abre ligado e Por fonte, "Mostrando 1 de 3", Filtros com "1 ligado"', async () => {
    mockApi([decisao(42)]);
    renderRelatorio();
    await screen.findByText('3 itens em 2 fontes');
    // o padrao vale depois que as decisoes carregam: o botao Filtros ganha o "1 ligado"
    expect(await screen.findByRole('button', { name: 'Filtros do relatório: 1 ligado' })).toBeTruthy();
    expect(nomesVisiveis()).toEqual(['PRODUTO 002']);
    expect(
      screen.getByText('Mostrando 1 de 3 itens · todas as faixas · só com análise forecast preenchida · por fonte'),
    ).toBeTruthy();
    const organizar = within(screen.getByRole('group', { name: 'Organizar relatório' }));
    expect(organizar.queryByRole('button', { name: 'Por urgência' })).toBeNull();
    expect(organizar.getByRole('button', { name: 'Por fonte' }).getAttribute('aria-pressed')).toBe('true');
    // os chips da barra sairam: filtros so no balao
    expect(document.querySelector('.fcr-controles .fc-filtros:not(.fcr-seg)')).toBeNull();
    const chave = chaveAnalise();
    expect(chave.getAttribute('aria-checked')).toBe('true');
    expect(chave.textContent).toContain('1');
  });

  it('o balao Filtros tem "Análise forecast" (chave) e "Faixa de urgência" (rádios com a conta de cada faixa)', async () => {
    mockApi([decisao(42)]);
    renderRelatorio();
    await screen.findByText('3 itens em 2 fontes');
    await screen.findByRole('button', { name: 'Filtros do relatório: 1 ligado' });
    fireEvent.click(screen.getByTestId('fcr-filtros-botao'));
    const analise = screen.getByRole('group', { name: 'Análise forecast' });
    expect(within(analise).getByRole('switch', { name: 'Só com análise forecast 1' })).toBeTruthy();
    const faixas = screen.getByRole('radiogroup', { name: 'Faixa de urgência' });
    expect(within(faixas).getAllByRole('radio').map((r) => r.closest('label')?.textContent)).toEqual([
      'Todas 3',
      'Sem estoque agora 0',
      'Ruptura em até 15 dias 0',
      'Atrasado 0',
      'No prazo 3',
    ]);
    expect((within(faixas).getByRole('radio', { name: 'Todas 3' }) as HTMLInputElement).checked).toBe(true);
  });

  it('desligar pela chave: volta a lista inteira e a escolha anterior (Por urgência); ligar de novo volta ao padrão', async () => {
    mockApi([decisao(42)]);
    renderRelatorio();
    await screen.findByText('3 itens em 2 fontes');
    await screen.findByRole('button', { name: 'Filtros do relatório: 1 ligado' });
    const organizar = within(screen.getByRole('group', { name: 'Organizar relatório' }));

    fireEvent.click(chaveAnalise());
    expect(chaveAnalise().getAttribute('aria-checked')).toBe('false');
    expect(nomesVisiveis()).toEqual(expect.arrayContaining(['PRODUTO 001', 'PRODUTO 002', 'PRODUTO 003']));
    expect(nomesVisiveis()).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Filtros do relatório' })).toBeTruthy();
    expect(organizar.getByRole('button', { name: 'Por urgência' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('button', { name: /^Ver todos os/ })).toBeNull();

    fireEvent.click(chaveAnalise());
    expect(nomesVisiveis()).toEqual(['PRODUTO 002']);
    expect(screen.getByRole('button', { name: 'Filtros do relatório: 1 ligado' })).toBeTruthy();
  });

  it('funciona tambem na visao por fonte: grupo sem item preenchido some', async () => {
    mockApi([decisao(43)]);
    renderRelatorio();
    await screen.findByText('3 itens em 2 fontes');
    await screen.findByRole('button', { name: 'Filtros do relatório: 1 ligado' });
    expect(nomesVisiveis()).toEqual(['PRODUTO 003']);
    expect(screen.queryByText(/FONTE 001/)).toBeNull();
  });

  it('com o filtro ligado some o agrupamento "Por urgencia" e a lista fica por fonte; ao desligar volta a escolha anterior', async () => {
    mockApi([decisao(42)]);
    renderRelatorio();
    await screen.findByText('3 itens em 2 fontes');
    await screen.findByRole('button', { name: 'Filtros do relatório: 1 ligado' });
    const organizar = within(screen.getByRole('group', { name: 'Organizar relatório' }));
    expect(organizar.queryByRole('button', { name: 'Por urgência' })).toBeNull();
    expect(organizar.getByRole('button', { name: 'Por fonte' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText(/só com análise forecast preenchida · por fonte/)).toBeTruthy();
    expect(screen.getByRole('region', { name: /Itens da fonte/ })).toBeTruthy();
    expect(screen.queryByRole('region', { name: /Itens: / })).toBeNull();

    fireEvent.click(chaveAnalise());
    expect(organizar.getByRole('button', { name: 'Por urgência' }).getAttribute('aria-pressed')).toBe('true');
    expect(organizar.getByRole('button', { name: 'Por fonte' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByRole('region', { name: /Itens da fonte/ })).toBeNull();
    expect(document.querySelectorAll('.fcr-grupo .fcr-caption').length).toBeGreaterThan(0);
  });

  it('(ii) desligar grava analiseCompras=0 na URL; abrir de novo com ele abre desligado e Por urgência; ligar de volta limpa o parametro', async () => {
    mockApi([decisao(42)]);
    const primeira = renderRelatorio('/forecast?visao=compras&quinzena=7');
    await screen.findByText('3 itens em 2 fontes');
    await screen.findByRole('button', { name: 'Filtros do relatório: 1 ligado' });
    expect(local()).toBe('/forecast?visao=compras&quinzena=7');
    fireEvent.click(chaveAnalise());
    expect(parametros().get('analiseCompras')).toBe('0');
    expect(parametros().get('quinzena')).toBe('7');
    fireEvent.click(chaveAnalise());
    expect(local()).toBe('/forecast?visao=compras&quinzena=7');
    primeira.unmount();

    mockApi([decisao(42)]);
    renderRelatorio('/forecast?visao=compras&quinzena=7&analiseCompras=0');
    await screen.findByText('3 itens em 2 fontes');
    await screen.findByText('Mostrando 3 de 3 itens · todas as faixas · por urgência');
    expect(nomesVisiveis()).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Filtros do relatório' })).toBeTruthy();
    const organizar = within(screen.getByRole('group', { name: 'Organizar relatório' }));
    expect(organizar.getByRole('button', { name: 'Por urgência' }).getAttribute('aria-pressed')).toBe('true');
    expect(chaveAnalise().getAttribute('aria-checked')).toBe('false');
  });

  it('(iii) sem nenhuma analise: abre em Todas, desligado, com a chave ativa (conta 0) e sem parametro na URL', async () => {
    mockApi([]);
    renderRelatorio('/forecast?visao=compras');
    await screen.findByText('3 itens em 2 fontes');
    await waitFor(() => expect(decisoesChamadas()).toHaveLength(1));
    await act(async () => {});
    chaveAnalise();
    await screen.findByRole('switch', { name: 'Só com análise forecast 0' });
    expect(local()).toBe('/forecast?visao=compras');
    expect(screen.getByRole('button', { name: 'Filtros do relatório' })).toBeTruthy();
    expect(nomesVisiveis()).toHaveLength(3);
    expect(screen.getByText('Mostrando 3 de 3 itens · todas as faixas · por urgência')).toBeTruthy();
    expect(chaveAnalise().hasAttribute('aria-disabled')).toBe(false);
    expect(chaveAnalise().getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByRole('button', { name: /^Ver todos os/ })).toBeNull();
  });

  it('(viii) analise so de itens FORA da lista: abre em Todas, desligado, por urgencia, sem parametro na URL, e a chave ainda conta o item de fora', async () => {
    mockApi([decisao(46)], CANDIDATOS);
    renderRelatorio('/forecast?visao=compras');
    await screen.findByText('3 itens em 2 fontes');
    // espera os candidatos: antes da correcao o padrao virava ligado so DEPOIS dessa query e a tela piscava para vazia
    await waitFor(() => expect(get.mock.calls.some((c) => String(c[0]).endsWith('/candidatos-cotacao'))).toBe(true));
    await screen.findByLabelText('Fora da lista de compra com análise forecast');
    // so a lista de compra (a secao "Fora da lista" tem a propria marcacao)
    expect(document.querySelectorAll('.fcr-grupo:not(.fcr-fora-analise) .fcr-item__nome')).toHaveLength(3);
    expect(screen.getByText('Mostrando 3 de 3 itens · todas as faixas · por urgência')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Filtros do relatório' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Ver todos os/ })).toBeNull();
    expect(local()).toBe('/forecast?visao=compras');
    const chave = chaveAnalise();
    expect(chave.getAttribute('aria-checked')).toBe('false');
    expect(chave.hasAttribute('aria-disabled')).toBe(false);
    expect(chave.textContent).toContain('1');
    const organizar = within(screen.getByRole('group', { name: 'Organizar relatório' }));
    expect(organizar.getByRole('button', { name: 'Por urgência' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('(iv) erro nas decisoes: chave suspensa com "–", nada escondido e o relatorio inteiro por urgencia', async () => {
    get.mockImplementation(async (path: string) => {
      if (path.endsWith('/decisoes')) throw new ApiError(500, null);
      return { data: relatorio() };
    });
    renderRelatorio('/forecast?visao=compras');
    await screen.findByText('3 itens em 2 fontes');
    await waitFor(() => expect(decisoesChamadas()).toHaveLength(1));
    await act(async () => {});
    const chave = chaveAnalise();
    expect(chave.getAttribute('aria-disabled')).toBe('true');
    expect(chave.textContent).toContain('–');
    expect(chave.getAttribute('aria-checked')).toBe('false');
    expect(nomesVisiveis()).toHaveLength(3);
    expect(screen.getByText('Mostrando 3 de 3 itens · todas as faixas · por urgência')).toBeTruthy();
    fireEvent.click(chave);
    expect(local()).toBe('/forecast?visao=compras');
    expect(nomesVisiveis()).toHaveLength(3);
  });

  it('(v) "Ver todos os 3 itens" desliga a analise e o link some', async () => {
    mockApi([decisao(42)]);
    renderRelatorio('/forecast?visao=compras');
    await screen.findByText('3 itens em 2 fontes');
    const link = await screen.findByRole('button', { name: 'Ver todos os 3 itens' });
    expect(link.className).toContain('fcr-mostrando__todos');
    expect(nomesVisiveis()).toEqual(['PRODUTO 002']);
    fireEvent.click(link);
    expect(nomesVisiveis()).toHaveLength(3);
    expect(screen.queryByRole('button', { name: /^Ver todos os/ })).toBeNull();
    expect(parametros().get('analiseCompras')).toBe('0');
    expect(screen.getByRole('button', { name: 'Filtros do relatório' })).toBeTruthy();
  });

  it('(vi) estado vazio com a analise ligada ganha o botao "Desligar" (liga a chave a mao com 0 analises)', async () => {
    mockApi([]);
    renderRelatorio();
    await screen.findByText('3 itens em 2 fontes');
    await waitFor(() => expect(decisoesChamadas()).toHaveLength(1));
    await act(async () => {});
    chaveAnalise();
    await screen.findByRole('switch', { name: 'Só com análise forecast 0' });
    fireEvent.click(chaveAnalise());
    expect(screen.getByText(/Nenhum item com análise forecast preenchida nesta faixa\./)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Desligar “Só com análise forecast”' }));
    expect(nomesVisiveis()).toHaveLength(3);
    expect(screen.queryByRole('button', { name: /^Desligar “Só com análise forecast”/ })).toBeNull();
  });

  it('(vii) os cartoes do topo e as contas das faixas nao mudam com a analise ligada ou desligada', async () => {
    mockApi([decisao(42)]);
    renderRelatorio();
    await screen.findByText('3 itens em 2 fontes');
    await screen.findByRole('button', { name: 'Filtros do relatório: 1 ligado' });
    const instantaneo = () => {
      if (!screen.queryByRole('radiogroup', { name: 'Faixa de urgência' })) fireEvent.click(screen.getByTestId('fcr-filtros-botao'));
      return {
        resumo: document.querySelector('.fcr-ind-grade')?.textContent,
        barra: document.querySelectorAll('.fcr-urg__seg').length,
        faixas: within(screen.getByRole('radiogroup', { name: 'Faixa de urgência' }))
          .getAllByRole('radio')
          .map((r) => r.closest('label')?.textContent),
      };
    };
    const ligada = instantaneo();
    fireEvent.click(chaveAnalise());
    const desligada = instantaneo();
    expect(desligada).toEqual(ligada);
    expect(screen.getByText('3 itens em 2 fontes')).toBeTruthy();
  });

  it('sem nenhuma analise preenchida: ligar a chave avisa em vez de tela vazia', async () => {
    mockApi([]);
    renderRelatorio();
    await screen.findByText('3 itens em 2 fontes');
    await waitFor(() => expect(decisoesChamadas()).toHaveLength(1));
    await act(async () => {});
    chaveAnalise();
    await screen.findByRole('switch', { name: 'Só com análise forecast 0' });
    fireEvent.click(chaveAnalise());
    expect(screen.getByText(/Nenhum item com análise forecast preenchida nesta faixa\./)).toBeTruthy();
  });

  it('as decisoes vem num unico GET (o provedor da tela toda)', async () => {
    mockApi([decisao(42)]);
    renderRelatorio();
    await screen.findByText('3 itens em 2 fontes');
    expect(decisoesChamadas()).toHaveLength(1);
  });
});
