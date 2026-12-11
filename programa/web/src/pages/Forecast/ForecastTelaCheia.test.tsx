import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ForecastDecisao } from '@/services/forecastDecisoes';
import Forecast from '../Forecast';
import { LINHAS_INICIAIS, LINHAS_INICIAIS_PAGINA } from './forecastTelaCheia';

let mockRole = 'comprador';
vi.mock('@/auth/AuthProvider', () => ({
  useAuth: () => ({ user: { id: 1, name: 'U', email: 'u@exemplo.invalid', role: mockRole } }),
}));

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

import { api } from '@/api/client';

const get = vi.mocked(api.get);
const put = vi.mocked(api.put);

// Dados 100% sinteticos.
const MONTHS = {
  consumo: ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7 (ATUAL)'],
  chegada: ['B1', 'B2', 'B3', 'B4', 'B5'],
  programacao: ['C1', 'C2', 'C3', 'C4'],
};

function linha(over: Record<string, unknown> = {}) {
  return {
    linha: 3,
    O: 100,
    P: 50,
    Q: 100,
    R: 90,
    S: 80,
    T: 10,
    U: 500,
    chegadas: [0, 0, 0, 0, 0],
    AA: 5,
    programacoes: [0, 0, 0, 0],
    AG: 100,
    projecao: [400, 300, 200, 100, 50, 20],
    AN: -40,
    AQ: 30,
    AP: '2026-11-20',
    AR: 0,
    AS: 0,
    item: 'PRODUTO A',
    codigos: ['C0001'],
    fonte: 'FONTE SINTETICA 1',
    status: 'nao',
    analiseForecast: 50,
    productId: 42,
    n: 1,
    historico: [11, 22, 33, 44, 55],
    obs: '',
    precoFixo: false,
    ...over,
  };
}

// A: com decisao | B: sem cadastro | C: fora da lista (sem falta) | D: com cotacao aberta | E: na lista, sem decisao
const LINHAS = [
  linha(),
  linha({ linha: 4, n: 2, item: 'PRODUTO B', codigos: ['C0002'], analiseForecast: 70, productId: null, AN: -5 }),
  linha({ linha: 5, n: 3, item: 'PRODUTO C', codigos: ['C0003'], analiseForecast: null, productId: 43, AN: 120 }),
  linha({ linha: 6, n: 4, item: 'PRODUTO D', codigos: ['C0004'], analiseForecast: 10, productId: 44, AN: -10 }),
  linha({ linha: 7, n: 5, item: 'PRODUTO E', codigos: ['C0005'], analiseForecast: 20, productId: 45, AN: -10, status: 'cotando' }),
];

const resumo = {
  id: 7,
  label: '10-2',
  baseDate: '2026-10-15T00:00:00.000Z',
  half: 2,
  origin: 'planilha',
  months: MONTHS,
  files: [],
  createdById: 1,
  createdAt: '2026-10-20T12:00:00.000Z',
};

const detalhe = {
  id: 7,
  label: '10-2',
  baseDate: '2026-10-15',
  half: 2,
  origin: 'planilha',
  hoje: '2026-10-20',
  months: MONTHS,
  files: [],
  createdAt: '2026-10-20T12:00:00.000Z',
  linhas: LINHAS,
  conferencia: { celulas: 84, batem: 84, porColuna: {}, totalDivergencias: 0, divergencias: [] },
};

function decisao(over: Partial<ForecastDecisao> = {}): ForecastDecisao {
  return {
    productId: 42,
    quantidadeKg: 1600,
    status: 'cotando',
    observacao: 'OBS SINTETICA',
    sugeridaKg: 40,
    demandaKg: -40,
    decididaPorId: 1,
    criadaEm: '2026-10-26T17:30:00.000Z',
    atualizadaEm: '2026-10-26T17:30:00.000Z',
    ...over,
  };
}

let decisoes: ForecastDecisao[] = [];

function mockApi() {
  get.mockImplementation(async (path: string) => {
    if (path === '/v1/forecast/snapshots') return { data: [resumo] };
    if (path === '/v1/forecast/products') return { data: [] };
    if (path.endsWith('/decisoes')) return { data: { decisoes } };
    if (path.endsWith('/pendentes')) return { data: { aplicavel: false } };
    return { data: detalhe };
  });
}

function renderPage(rota = '/forecast') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[rota]}>
        <Forecast />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const botaoTelaCheia = () => screen.findByRole('button', { name: 'Tela cheia' });
const dialogo = () => screen.getByRole('dialog', { name: 'Forecast em tela cheia' });
const regiaoCheia = () => within(dialogo()).getByRole('region', { name: 'Grade do Forecast em tela cheia' });
/** A chave "Só com análise forecast" do topo da tela cheia (o nome acessivel inclui a conta). */
const chaveAnalise = () => within(dialogo()).getByRole('switch', { name: /^Só com análise forecast/ });
const linksCheia = () => within(regiaoCheia()).getAllByRole('link').map((a) => a.textContent);

async function abrirTelaCheia(): Promise<HTMLElement> {
  fireEvent.click(await botaoTelaCheia());
  return dialogo();
}

/** `td` da coluna (pelo nome acessivel do cabecalho) da linha do item, dentro da grade em tela cheia. */
function celulaCheia(coluna: string, item: string): HTMLTableCellElement {
  const regiao = regiaoCheia();
  const rotulos = within(regiao).getAllByRole('columnheader').filter((th) => th.closest('tr')?.classList.contains('fc-rotulos'));
  const i = rotulos.findIndex((th) => th.textContent?.includes(coluna));
  const link = Array.from(regiao.querySelectorAll('a.fc-item')).find((a) => a.textContent?.includes(item));
  return link!.closest('tr')!.querySelectorAll('td')[i + 2] as HTMLTableCellElement;
}

const FOCAVEIS =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

const prototipoElemento = HTMLElement.prototype as unknown as Record<string, unknown>;
const docElemento = document.documentElement as unknown as Record<string, unknown>;
const janela = window as unknown as Record<string, unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  mockRole = 'comprador';
  decisoes = [decisao(), decisao({ productId: 44, quantidadeKg: 300, cotacao: { id: 9, requestCode: 'COT-0099', statusCotacao: 'enviada' } })];
  mockApi();
});

afterEach(() => {
  delete prototipoElemento.animate;
  delete docElemento.requestFullscreen;
  delete janela.matchMedia;
  // `clientWidth` stubado nos testes de escala
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth;
  document.body.style.overflow = '';
  vi.useRealTimers();
});

function stubarLarguraUtil(largura: number) {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => largura });
}

function stubarMatchMedia(reduzirMovimento: boolean) {
  janela.matchMedia = (consulta: string) => ({
    matches: reduzirMovimento && consulta.includes('prefers-reduced-motion'),
    media: consulta,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  });
}

describe('Painel - Tela cheia', () => {
  it('(a) o botao fica na barra e abre o dialogo modal com o foco em "Sair da tela cheia" e uma so grade', async () => {
    renderPage();
    const botao = await botaoTelaCheia();
    expect(botao.closest('.fc-barra--linha')).not.toBeNull();
    expect(screen.getAllByRole('region', { name: /^Grade do Forecast/ })).toHaveLength(1);

    fireEvent.click(botao);
    const dlg = dialogo();
    expect(dlg.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(within(dlg).getByRole('button', { name: 'Sair da tela cheia' }));
    const regioes = screen.getAllByRole('region', { name: /^Grade do Forecast/ });
    expect(regioes).toHaveLength(1);
    expect(regioes[0]?.getAttribute('aria-label')).toBe('Grade do Forecast em tela cheia');
    expect(within(dlg).getByText('Quinzena 10-2')).toBeTruthy();
  });

  it('(b) Esc fecha, devolve o foco ao botao e restaura a rolagem do body', async () => {
    document.body.style.overflow = 'auto';
    renderPage();
    const botao = await botaoTelaCheia();
    fireEvent.click(botao);
    expect(document.body.style.overflow).toBe('hidden');
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(botao);
    expect(document.body.style.overflow).toBe('auto');
    expect(screen.getByRole('region', { name: 'Grade do Forecast' })).toBeTruthy();
  });

  it('(c) "Sair da tela cheia" fecha igual', async () => {
    renderPage();
    const botao = await botaoTelaCheia();
    const dlg = await abrirTelaCheia();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Sair da tela cheia' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(botao);
  });

  it('(d) Esc dentro do campo de ANALISE FORECAST cancela a edicao e o dialogo segue aberto', async () => {
    renderPage();
    const dlg = await abrirTelaCheia();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Quantidade fechada de PRODUTO A' }));
    const campo = within(dlg).getByRole('textbox', { name: 'Quantidade fechada de PRODUTO A' });
    fireEvent.change(campo, { target: { value: '5' } });
    fireEvent.keyDown(campo, { key: 'Escape' });
    expect(within(dialogo()).queryByRole('textbox', { name: 'Quantidade fechada de PRODUTO A' })).toBeNull();
    expect(within(dialogo()).getByRole('button', { name: 'Quantidade fechada de PRODUTO A' })).toBeTruthy();
    expect(put).not.toHaveBeenCalled();
  });

  it('(e) Fullscreen API que rejeita nao impede abrir; sair do fullscreen do navegador fecha o dialogo', async () => {
    const pedido = vi.fn().mockRejectedValue(new Error('negado'));
    docElemento.requestFullscreen = pedido;
    renderPage();
    await abrirTelaCheia();
    expect(pedido).toHaveBeenCalledTimes(1);
    expect(dialogo()).toBeTruthy();
    act(() => {
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('(f) nenhuma faixa ANUAL na tela normal nem na cheia', async () => {
    renderPage();
    await botaoTelaCheia();
    expect(screen.queryByRole('columnheader', { name: 'ANUAL' })).toBeNull();
    expect(screen.getByRole('columnheader', { name: 'CONSUMO' })).toBeTruthy();
    const dlg = await abrirTelaCheia();
    expect(within(dlg).queryByRole('columnheader', { name: 'ANUAL' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'ANUAL' })).toBeNull();
    expect(within(dlg).getByRole('columnheader', { name: 'CONSUMO' })).toBeTruthy();
  });

  it('(g) grade compacta: rotulo curto com nome completo para leitor de tela, subtitulo so com o status, col do No 30 e OBS. flexivel', async () => {
    renderPage();
    // a grade NORMAL segue com PREÇO FIXO, FONTE e os 5 meses de chegada
    expect(await screen.findByRole('columnheader', { name: 'PREÇO FIXO' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'FONTE' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'B5' })).toBeTruthy();
    const dlg = await abrirTelaCheia();
    const th = within(dlg).getByRole('columnheader', { name: 'SEGURANÇA' });
    expect(th.querySelector('span[aria-hidden="true"]')?.textContent).toBe('SEGUR.');
    expect(th.getAttribute('title')).toBe('SEGURANÇA');
    expect(within(dlg).getByRole('columnheader', { name: 'ANÁLISE FORECAST' }).querySelector('span[aria-hidden="true"]')?.textContent).toBe('ANÁLISE');
    // a tela cheia nao mostra PREÇO FIXO nem FONTE e mostra 4 meses de chegada (out/26..jan/27; fev/27 e o 5º, so da tela normal)
    expect(within(dlg).queryByRole('columnheader', { name: 'PREÇO FIXO' })).toBeNull();
    expect(within(dlg).queryByRole('columnheader', { name: 'FONTE' })).toBeNull();
    // jan/2027 aparece 2x: 4º mes de CHEGADAS e 4º de PROGRAMAÇÕES
    expect(within(dlg).getAllByRole('columnheader', { name: 'jan/2027' })).toHaveLength(2);
    expect(within(dlg).queryByRole('columnheader', { name: 'fev/2027' })).toBeNull();
    // meses derivados da data base (2026-10-15): o atual e out/26; a tela normal segue com o rotulo do app
    expect(within(dlg).getByRole('columnheader', { name: 'out/2026 (atual)' }).querySelector('span[aria-hidden="true"]')?.textContent).toBe('out/26');
    expect(within(screen.getByRole('region', { name: 'Grade do Forecast em tela cheia' })).queryByText('M7 (ATUAL)')).toBeNull();

    const link = Array.from(regiaoCheia().querySelectorAll('a.fc-item')).find((a) => a.textContent?.includes('PRODUTO A'));
    const subtitulo = link?.querySelector('.fc-item__fonte')?.textContent ?? '';
    expect(subtitulo).toContain('Cotação não enviada');
    expect(subtitulo).not.toContain('FONTE SINTETICA 1');

    const cols = regiaoCheia().querySelectorAll('col');
    expect((cols[0] as HTMLElement).style.width).toBe('30px');
    expect((cols[1] as HTMLElement).style.width).toBe('156px');
    expect((cols[cols.length - 1] as HTMLElement).style.width).toBe('');
    // antes da OBS. vem a coluna CHEG. (52 px); a FONTE (84 px) nao existe na tela cheia
    expect((cols[cols.length - 2] as HTMLElement).style.width).toBe('52px');
  });

  it('(h) escala: com a janela menor que a grade ela reduz (zoom) e mostra o indicador; com espaco de sobra nao', async () => {
    // grade da tela cheia sem FONTE, PREÇO FIXO e o 5º mes: 1520 - 46 - 56 - 84 = 1334 px; metade = 667 px
    stubarLarguraUtil(667);
    renderPage();
    const dlg = await abrirTelaCheia();
    expect(within(dlg).getByText('Escala 50%')).toBeTruthy();
    const zoom = regiaoCheia().querySelector('.fctc-zoom') as HTMLElement;
    expect(zoom.style.zoom).toBe('0.5');
    expect((zoom.querySelector('table') as HTMLElement).style.width).toBe('1334px');
  });

  it('(h) com espaco de sobra nao ha indicador de escala', async () => {
    stubarLarguraUtil(2000);
    renderPage();
    const dlg = await abrirTelaCheia();
    expect(within(dlg).queryByText(/^Escala /)).toBeNull();
    expect((regiaoCheia().querySelector('table') as HTMLElement).style.width).toBe('100%');
  });

  it.each(['admin', 'comprador'])('(i) %s edita ANALISE FORECAST e OBS. na tela cheia, com o toast de sempre', async (papel) => {
    mockRole = papel;
    put.mockResolvedValue({ data: { acao: 'update', decisao: decisao({ quantidadeKg: 2000, atualizadaEm: '2026-10-27T15:00:00.000Z' }) } });
    renderPage();
    const dlg = await abrirTelaCheia();
    expect(within(dlg).getByRole('button', { name: 'Observação de PRODUTO A' })).toBeTruthy();
    expect(within(dlg).getByText(/Editáveis:/)).toBeTruthy();
    expect(celulaCheia('CHEG.', 'PRODUTO A').querySelector('button')).toBeNull();
    expect(celulaCheia('SEGUR', 'PRODUTO A').querySelector('button')).toBeNull();

    fireEvent.click(within(dlg).getByRole('button', { name: 'Quantidade fechada de PRODUTO A' }));
    const campo = within(dlg).getByRole('textbox', { name: 'Quantidade fechada de PRODUTO A' });
    fireEvent.change(campo, { target: { value: '2.000' } });
    fireEvent.keyDown(campo, { key: 'Enter' });
    await waitFor(() => expect(put).toHaveBeenCalledWith('/v1/forecast/snapshots/7/decisoes/42', { quantidadeKg: 2000, incluidoManualmente: true }));
    expect(await screen.findByText('Quantidade salva')).toBeTruthy();
    expect(dialogo()).toBeTruthy();
  });

  it('(i) editar a OBS. de uma linha nao selecionada: o clique seleciona a linha e o campo segue aberto, com foco e com o digitado', async () => {
    mockRole = 'comprador';
    renderPage();
    const dlg = await abrirTelaCheia();
    const trC = dlg.querySelector<HTMLElement>('tbody tr.fc-row[data-linha="5"]')!;
    expect(dlg.querySelector('tbody tr.sel')?.getAttribute('data-linha')).toBe('3');
    expect(trC.classList.contains('sel')).toBe(false);

    fireEvent.click(within(dlg).getByRole('button', { name: 'Observação de PRODUTO C' }));
    const campo = within(dlg).getByRole('textbox', { name: 'Observação de PRODUTO C' }) as HTMLInputElement;
    expect(dlg.querySelector('tbody tr.sel')).toBe(trC);
    expect(trC.getAttribute('aria-current')).toBe('true');
    expect(dlg.querySelectorAll('tr.fc-resumo')).toHaveLength(1);
    await waitFor(() => expect(document.activeElement).toBe(campo));

    fireEvent.change(campo, { target: { value: 'texto digitado' } });
    expect(within(dlg).getByRole('textbox', { name: 'Observação de PRODUTO C' })).toBe(campo);
    expect(campo.value).toBe('texto digitado');
    expect(put).not.toHaveBeenCalled();
  });

  it.each(['viewer', 'aprovador'])('(i) %s so le: sem botoes de edicao nem a nota de editaveis', async (papel) => {
    mockRole = papel;
    renderPage();
    const dlg = await abrirTelaCheia();
    expect(within(dlg).queryByRole('button', { name: /^Quantidade fechada de / })).toBeNull();
    expect(within(dlg).queryByRole('button', { name: /^Observação de / })).toBeNull();
    expect(within(dlg).queryByText(/Editáveis:/)).toBeNull();
    // so leitura: o valor decidido aparece como texto, sem botao
    expect(within(dlg).getAllByText('Cotando').length).toBeGreaterThan(0);
    expect(celulaCheia('ANÁLISE FORECAST', 'PRODUTO A').querySelector('button')).toBeNull();
  });

  it('(j) Tab no ultimo focavel volta ao primeiro; Shift+Tab no primeiro vai ao ultimo', async () => {
    renderPage();
    const dlg = await abrirTelaCheia();
    const lista = Array.from(dlg.querySelectorAll<HTMLElement>(FOCAVEIS));
    const primeiro = lista[0] as HTMLElement;
    const ultimo = lista[lista.length - 1] as HTMLElement;
    expect(lista.length).toBeGreaterThan(3);
    ultimo.focus();
    fireEvent.keyDown(ultimo, { key: 'Tab' });
    expect(document.activeElement).toBe(primeiro);
    fireEvent.keyDown(primeiro, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(ultimo);
  });

  it('(k) com movimento reduzido nao ha animacao do circulo, cascata nem pilula', async () => {
    stubarMatchMedia(true);
    const animar = vi.fn();
    prototipoElemento.animate = animar;
    renderPage();
    await abrirTelaCheia();
    expect(animar).not.toHaveBeenCalled();
    expect(regiaoCheia().querySelector('tbody')?.classList.contains('fctc-anim')).toBe(false);
    await new Promise((r) => setTimeout(r, 1500));
    expect(screen.queryByText(/Todas as \d+ colunas na tela/)).toBeNull();
  });

  it('(k) sem reduzir: circulo (animate), cascata ao abrir, pilula; a edicao nao religa a cascata, mas o filtro sim', async () => {
    const animar = vi.fn();
    prototipoElemento.animate = animar;
    put.mockResolvedValue({ data: { acao: 'update', decisao: decisao({ quantidadeKg: 2100 }) } });
    renderPage();
    const dlg = await abrirTelaCheia();
    expect(animar).toHaveBeenCalledTimes(1);
    const tbody = () => regiaoCheia().querySelector('tbody') as HTMLElement;
    expect(tbody().classList.contains('fctc-anim')).toBe(true);
    expect(await screen.findByText('Todas as 23 colunas na tela, sem rolar para o lado', {}, { timeout: 3000 })).toBeTruthy();

    // a cascata sai sozinha depois de 2,2 s
    await waitFor(() => expect(tbody().classList.contains('fctc-anim')).toBe(false), { timeout: 4000 });

    // gravar a ANALISE nao a religa
    fireEvent.click(within(dlg).getByRole('button', { name: 'Quantidade fechada de PRODUTO A' }));
    const campo = within(dlg).getByRole('textbox', { name: 'Quantidade fechada de PRODUTO A' });
    fireEvent.change(campo, { target: { value: '2100' } });
    fireEvent.keyDown(campo, { key: 'Enter' });
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Quantidade salva')).toBeTruthy();
    expect(tbody().classList.contains('fctc-anim')).toBe(false);

    // clicar num chip de filtro a religa
    fireEvent.click(within(dlg).getByRole('button', { name: /Demanda ≤ 0/ }));
    await waitFor(() => expect(tbody().classList.contains('fctc-anim')).toBe(true));

    // a cascata sai de novo; ligar a chave "Só com análise forecast" tambem a religa
    await waitFor(() => expect(tbody().classList.contains('fctc-anim')).toBe(false), { timeout: 4000 });
    fireEvent.click(chaveAnalise());
    await waitFor(() => expect(tbody().classList.contains('fctc-anim')).toBe(true));

    // sair com o circulo "stubado" (animate sem retorno) fecha na hora
    fireEvent.click(within(dlg).getByRole('button', { name: 'Sair da tela cheia' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  }, 30000);

  it('(k) com movimento reduzido ligar a chave "Só com análise forecast" nao religa a cascata', async () => {
    stubarMatchMedia(true);
    prototipoElemento.animate = vi.fn();
    renderPage();
    await abrirTelaCheia();
    fireEvent.click(chaveAnalise());
    expect(chaveAnalise().getAttribute('aria-checked')).toBe('true');
    expect(regiaoCheia().querySelector('tbody')?.classList.contains('fctc-anim')).toBe(false);
  });

  it('(l) imprimir (beforeprint) fecha o dialogo e a grade normal volta', async () => {
    renderPage();
    await abrirTelaCheia();
    expect(screen.queryByRole('region', { name: 'Grade do Forecast' })).toBeNull();
    act(() => {
      window.dispatchEvent(new Event('beforeprint'));
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('region', { name: 'Grade do Forecast' })).toBeTruthy();
  });

  it('(m) os chips e a busca do topo filtram a grade e o "N de M produtos"', async () => {
    renderPage();
    const dlg = await abrirTelaCheia();
    expect(within(dlg).getByText('5 de 5 produtos')).toBeTruthy();
    fireEvent.click(within(dlg).getByRole('button', { name: /Demanda ≤ 0/ }));
    expect(await within(dialogo()).findByText('4 de 5 produtos')).toBeTruthy();
    fireEvent.click(within(dialogo()).getByRole('button', { name: /Todos/ }));
    expect(await within(dialogo()).findByText('5 de 5 produtos')).toBeTruthy();
    fireEvent.change(within(dialogo()).getByRole('searchbox', { name: 'Buscar produto, código, fonte ou grupo' }), { target: { value: 'PRODUTO C' } });
    expect(await within(dialogo()).findByText('1 de 5 produtos')).toBeTruthy();
    expect(within(regiaoCheia()).getAllByRole('link')).toHaveLength(1);
  });

  it('(n) a chave "Só com análise forecast" fica no topo, liga o filtro do painel, mantém o foco e desliga', async () => {
    renderPage();
    await abrirTelaCheia();
    const chave = chaveAnalise();
    expect(chave.getAttribute('aria-checked')).toBe('false');
    expect(chave.querySelector('.fc-filtro__conta')?.textContent).toBe('2');
    expect(chave.closest('.fctc__topo')).not.toBeNull();

    chave.focus();
    fireEvent.click(chave);
    expect(await within(dialogo()).findByText('2 de 5 produtos')).toBeTruthy();
    expect(chaveAnalise().getAttribute('aria-checked')).toBe('true');
    expect(linksCheia()).toEqual(['PRODUTO A', 'PRODUTO D'].map((n) => expect.stringContaining(n)));
    expect(document.activeElement).toBe(chaveAnalise());

    fireEvent.click(chaveAnalise());
    expect(await within(dialogo()).findByText('5 de 5 produtos')).toBeTruthy();
    expect(chaveAnalise().getAttribute('aria-checked')).toBe('false');
  });

  it('(o) a chave faz AND com os chips e a busca; sem resultado mostra o estado vazio do painel', async () => {
    renderPage();
    await abrirTelaCheia();
    fireEvent.click(within(dialogo()).getByRole('button', { name: /Demanda ≤ 0/ }));
    fireEvent.change(within(dialogo()).getByRole('searchbox', { name: 'Buscar produto, código, fonte ou grupo' }), { target: { value: 'PRODUTO D' } });
    expect(await within(dialogo()).findByText('1 de 5 produtos')).toBeTruthy();
    fireEvent.click(chaveAnalise());
    expect(await within(dialogo()).findByText('1 de 5 produtos')).toBeTruthy();
    expect(within(regiaoCheia()).getAllByRole('link')).toHaveLength(1);

    fireEvent.click(within(dialogo()).getByRole('button', { name: /Todos/ }));
    fireEvent.change(within(dialogo()).getByRole('searchbox', { name: 'Buscar produto, código, fonte ou grupo' }), { target: { value: 'PRODUTO C' } });
    expect(await within(regiaoCheia()).findByText('Nenhum produto com análise forecast preenchida com esses filtros.')).toBeTruthy();
    expect(within(dialogo()).getByText('0 de 5 produtos')).toBeTruthy();
  });

  it('(p) o estado é o mesmo do painel: abre ligada com ?analise=1; desligar na tela cheia vale ao fechar', async () => {
    renderPage('/forecast?analise=1');
    // "Mostrar produtos sem venda" vem ligado por padrao: com a analise sao 2 ligados
    expect((await screen.findByTestId('fc-filtros-botao')).getAttribute('aria-label')).toBe('Filtros avançados: 2 ligados');
    await abrirTelaCheia();
    expect(chaveAnalise().getAttribute('aria-checked')).toBe('true');
    expect(await within(dialogo()).findByText('2 de 5 produtos')).toBeTruthy();

    fireEvent.click(chaveAnalise());
    expect(await within(dialogo()).findByText('5 de 5 produtos')).toBeTruthy();
    fireEvent.click(within(dialogo()).getByRole('button', { name: 'Sair da tela cheia' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('fc-filtros-botao').getAttribute('aria-label')).toBe('Filtros avançados: 1 ligado');
    expect(screen.getByText('5 de 5 produtos')).toBeTruthy();
  });

  it('(q) com as decisões indisponíveis a chave fica aria-disabled, com "–", e clicar não filtra', async () => {
    get.mockImplementation(async (path: string) => {
      if (path === '/v1/forecast/snapshots') return { data: [resumo] };
      if (path === '/v1/forecast/products') return { data: [] };
      if (path.endsWith('/decisoes')) throw new Error('indisponivel');
      if (path.endsWith('/pendentes')) return { data: { aplicavel: false } };
      return { data: detalhe };
    });
    renderPage();
    await abrirTelaCheia();
    await waitFor(() => expect(get).toHaveBeenCalledWith(expect.stringMatching(/\/decisoes$/)));
    const chave = chaveAnalise();
    expect(chave.getAttribute('aria-disabled')).toBe('true');
    expect(chave.hasAttribute('disabled')).toBe(false);
    expect(chave.querySelector('.fc-filtro__conta')?.textContent).toBe('–');
    fireEvent.click(chave);
    expect(within(dialogo()).getByText('5 de 5 produtos')).toBeTruthy();
  });

  it('(r) escala estável: ligar a chave não muda o "Escala NN%"', async () => {
    stubarLarguraUtil(1000);
    renderPage();
    const dlg = await abrirTelaCheia();
    const antes = within(dlg).getByText(/^Escala \d+%$/).textContent;
    fireEvent.click(chaveAnalise());
    expect(await within(dialogo()).findByText('2 de 5 produtos')).toBeTruthy();
    expect(within(dialogo()).getByText(/^Escala \d+%$/).textContent).toBe(antes);
  });

  it('rodape com a legenda do status (so cor nunca: cada marca tem o rotulo)', async () => {
    renderPage();
    const dlg = await abrirTelaCheia();
    for (const r of ['Cotação não enviada', 'Cotando', 'Confirmado, aguarda PO', 'PO enviada', 'Só atualização de preço']) {
      expect(within(dlg).getAllByText(r).length).toBeGreaterThan(0);
    }
  });
});

describe('Painel - Tela cheia: topo numa linha e previa da celula', () => {
  it('o Sair vem logo depois da busca, o foco inicial fica nele e o "N de M produtos" fecha o topo', async () => {
    renderPage();
    const dlg = await abrirTelaCheia();
    const sair = within(dlg).getByRole('button', { name: 'Sair da tela cheia' });
    expect(sair.previousElementSibling?.classList.contains('fc-busca')).toBe(true);
    expect(document.activeElement).toBe(sair);
    const topo = dlg.querySelector('.fctc__topo') as HTMLElement;
    expect(topo.lastElementChild?.classList.contains('fc-legenda__total')).toBe(true);
    expect(topo.lastElementChild?.textContent).toBe('5 de 5 produtos');
    // ordem: titulo, chips, chave, busca, Sair, (escala), N de M
    const filhos = Array.from(topo.children).map((c) => c.className.split(' ')[0]);
    expect(filhos.slice(0, 5)).toEqual(['fctc__titulo', 'fc-filtros', 'fc-chave', 'fc-busca', 'fctc__sair']);
  });

  it('o texto do Sair mora num span proprio (some por CSS ate 1440 px) e o nome acessivel e o icone + Esc seguem', async () => {
    renderPage();
    const dlg = await abrirTelaCheia();
    const sair = within(dlg).getByRole('button', { name: 'Sair da tela cheia' });
    expect(sair.querySelector('.fctc__sair-txt')?.textContent).toBe('Sair da tela cheia');
    expect(sair.getAttribute('aria-keyshortcuts')).toBe('Escape');
    expect(sair.querySelector('kbd')?.textContent).toBe('Esc');
    expect(sair.querySelector('svg')).not.toBeNull();
  });

  it('a grade compacta poe o conteudo de cada celula (e do N) num span.fctc-cel, com o texto do leitor de tela fora dele; a normal nao', async () => {
    renderPage();
    await botaoTelaCheia();
    await screen.findByRole('link', { name: /PRODUTO A/ });
    expect(document.querySelectorAll('.fctc-cel')).toHaveLength(0);
    await abrirTelaCheia();
    const regiao = regiaoCheia();
    const linhas = Array.from(regiao.querySelectorAll('tbody tr.fc-row'));
    expect(linhas).toHaveLength(5);
    for (const tr of linhas) {
      for (const td of Array.from(tr.querySelectorAll('td'))) {
        if (td.classList.contains('fc-fixa--item')) {
          // ITENS usa o proprio link como previa: sem span extra
          expect(td.querySelector(':scope > a.fc-item')).not.toBeNull();
          expect(td.querySelector('.fctc-cel')).toBeNull();
        } else {
          expect(td.querySelector(':scope > .fctc-cel')).not.toBeNull();
        }
      }
    }
    for (const leitor of Array.from(regiao.querySelectorAll('td .sr-only'))) {
      expect(leitor.closest('.fctc-cel')).toBeNull();
    }
    expect(regiao.querySelectorAll('td > .sr-only').length).toBeGreaterThan(0);
  });
});

describe('Painel - Tela cheia: montagem das linhas em lotes (entrada, saida e impressao)', () => {
  const TOTAL = 120;
  const original = detalhe.linhas;
  let circulos: Array<{ onfinish: (() => void) | null; cancel: () => void }> = [];

  beforeEach(() => {
    circulos = [];
    prototipoElemento.animate = vi.fn(() => {
      const c = { onfinish: null as (() => void) | null, cancel: vi.fn() };
      circulos.push(c);
      return c;
    });
    (detalhe as { linhas: unknown[] }).linhas = Array.from({ length: TOTAL }, (_, i) =>
      linha({ linha: 100 + i, n: i + 1, item: `PRODUTO SINT ${i + 1}`, codigos: [`S${i}`], productId: 500 + i, analiseForecast: null }),
    );
  });
  afterEach(() => {
    (detalhe as { linhas: unknown[] }).linhas = original;
  });

  const linhasCheia = () => regiaoCheia().querySelectorAll('tbody tr.fc-row').length;
  const linhasPagina = () => screen.getByRole('region', { name: 'Grade do Forecast' }).querySelectorAll('tbody tr.fc-row').length;
  const terminar = (i: number) => act(() => circulos[i]?.onfinish?.());
  const esperar = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

  it('entrada: so LINHAS_INICIAIS linhas enquanto o circulo anima; todas depois do onfinish; o "N de M" nao muda', async () => {
    renderPage();
    await abrirTelaCheia();
    expect(linhasCheia()).toBe(LINHAS_INICIAIS);
    expect(within(dialogo()).getByText(`${TOTAL} de ${TOTAL} produtos`)).toBeTruthy();
    await esperar(150);
    expect(linhasCheia()).toBe(LINHAS_INICIAIS);
    terminar(0);
    await waitFor(() => expect(linhasCheia()).toBe(TOTAL));
    expect(within(dialogo()).getByText(`${TOTAL} de ${TOTAL} produtos`)).toBeTruthy();
  });

  it('saida: a grade da pagina volta com LINHAS_INICIAIS_PAGINA linhas, fica assim durante o circulo e completa depois dele', async () => {
    renderPage();
    await abrirTelaCheia();
    terminar(0);
    await waitFor(() => expect(linhasCheia()).toBe(TOTAL));
    fireEvent.click(within(dialogo()).getByRole('button', { name: 'Sair da tela cheia' }));
    expect(linhasPagina()).toBe(LINHAS_INICIAIS_PAGINA);
    await esperar(150);
    expect(linhasPagina()).toBe(LINHAS_INICIAIS_PAGINA);
    terminar(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(linhasPagina()).toBe(TOTAL));
  });

  it('imprimir durante o circulo de saida: a grade da pagina entra no papel inteira', async () => {
    renderPage();
    await abrirTelaCheia();
    terminar(0);
    await waitFor(() => expect(linhasCheia()).toBe(TOTAL));
    fireEvent.click(within(dialogo()).getByRole('button', { name: 'Sair da tela cheia' }));
    expect(linhasPagina()).toBe(LINHAS_INICIAIS_PAGINA);
    act(() => {
      window.dispatchEvent(new Event('beforeprint'));
    });
    expect(linhasPagina()).toBe(TOTAL);
    terminar(1);
    await esperar(150);
    expect(linhasPagina()).toBe(TOTAL);
  });

  it('imprimir logo depois do circulo de saida, antes dos lotes: a grade da pagina entra no papel inteira', async () => {
    renderPage();
    await abrirTelaCheia();
    terminar(0);
    await waitFor(() => expect(linhasCheia()).toBe(TOTAL));
    fireEvent.click(within(dialogo()).getByRole('button', { name: 'Sair da tela cheia' }));
    terminar(1);
    expect(linhasPagina()).toBeLessThan(TOTAL);
    act(() => {
      window.dispatchEvent(new Event('beforeprint'));
    });
    expect(linhasPagina()).toBe(TOTAL);
  });

  it('imprimir durante a entrada (circulo ainda animando): a grade da tela cheia sai inteira e a da pagina tambem', async () => {
    renderPage();
    await abrirTelaCheia();
    expect(linhasCheia()).toBe(LINHAS_INICIAIS);
    act(() => {
      window.dispatchEvent(new Event('beforeprint'));
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(linhasPagina()).toBe(TOTAL);
  });
});
