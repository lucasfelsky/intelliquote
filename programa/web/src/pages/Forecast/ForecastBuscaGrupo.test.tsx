import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import Forecast from '../Forecast';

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

// Dados 100% sinteticos.
const MONTHS = {
  consumo: ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7 (ATUAL)'],
  chegada: ['B1', 'B2', 'B3', 'B4', 'B5'],
  programacao: ['C1', 'C2', 'C3', 'C4'],
};
const ALFA = { id: 1, nome: 'GRUPO SINTETICO ALFA', principalProductId: null };
const BETA = { id: 2, nome: 'GRUPO SINTETICO BETA', principalProductId: null };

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
    chegadas: [10, 20, 30, 40, 50],
    AA: 5,
    programacoes: [1, 2, 3, 4],
    AG: 100,
    projecao: [400, 300, 200, 100, 50, 20],
    AN: -40,
    AQ: 30,
    AP: '2026-11-20',
    AR: 0,
    AS: 0,
    item: 'PRODUTO',
    codigos: ['C0001'],
    fonte: 'FONTE SINTETICA 1',
    status: 'nao',
    analiseForecast: null,
    productId: null,
    n: 1,
    historico: [1, 2, 3, 4, 5],
    obs: '',
    precoFixo: false,
    ...over,
  };
}

// ALFA: 3 itens (2 com demanda <= 0 e 1 sem) | BETA: 1 item | 1 avulso (outra fonte) | 1 avulso sem o campo `grupo` com "alfa" no nome
const LINHAS = [
  linha({ linha: 3, n: 1, item: 'ITEM ALFA UM', codigos: ['C0001'], P: 100, AN: -5, grupo: ALFA }),
  linha({ linha: 4, n: 2, item: 'ITEM ALFA DOIS', codigos: ['C0002'], P: 200, AN: -10, grupo: ALFA }),
  linha({ linha: 5, n: 3, item: 'ITEM ALFA TRES', codigos: ['C0003'], P: 300, AN: 120, grupo: ALFA }),
  linha({ linha: 6, n: 4, item: 'ITEM BETA UM', codigos: ['C0004'], P: 7, AN: -1, grupo: BETA }),
  linha({ linha: 7, n: 5, item: 'ITEM AVULSO', codigos: ['C0005'], fonte: 'FONTE SINTETICA 2', grupo: null }),
  linha({ linha: 8, n: 6, item: 'ITEM SEM GRUPO ALFA NO NOME', codigos: ['C0006'] }),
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

function Sonda() {
  return <output data-testid="url">{useLocation().search}</output>;
}

function renderPage(rota = '/forecast') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[rota]}>
        <Forecast />
        <Sonda />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const janela = window as unknown as Record<string, unknown>;

function consultaEstreita(estreita: boolean) {
  janela.matchMedia = ((q: string) => ({
    matches: estreita && q.includes('max-width: 980px'),
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockRole = 'comprador';
  get.mockImplementation(async (path: string) => {
    if (path === '/v1/forecast/snapshots') return { data: [resumo] };
    if (path === '/v1/forecast/products') return { data: [] };
    if (path.endsWith('/decisoes')) return { data: { decisoes: [] } };
    if (path.endsWith('/pendentes')) return { data: { aplicavel: false } };
    return { data: detalhe };
  });
});

afterEach(() => {
  delete janela.matchMedia;
  document.body.style.overflow = '';
});

const CAMPO = 'Buscar produto, código, fonte ou grupo';
const regiaoNormal = () => screen.getByRole('region', { name: 'Grade do Forecast' });
const dialogo = () => screen.getByRole('dialog', { name: 'Forecast em tela cheia' });
const regiaoCheia = () => within(dialogo()).getByRole('region', { name: 'Grade do Forecast em tela cheia' });
const etiqueta = (raiz: ParentNode = document) => raiz.querySelector('.fc-etiqueta-grupo');
const contador = (raiz: ParentNode = document) => raiz.querySelector('.fc-legenda__total');
const digitar = (campo: HTMLElement, valor: string) => fireEvent.change(campo, { target: { value: valor } });

/** `td` da linha de total na coluna de nome acessivel `coluna` (dentro da regiao dada). */
function celulaDoTotal(regiao: HTMLElement, coluna: string): string {
  const rotulos = within(regiao).getAllByRole('columnheader').filter((th) => th.closest('tr')?.classList.contains('fc-rotulos'));
  const i = rotulos.findIndex((th) => th.textContent?.includes(coluna));
  return regiao.querySelector('tfoot tr')!.querySelectorAll('td')[i + 2]!.textContent ?? '';
}

describe('Busca por grupo: tela normal', () => {
  it('"alfa": etiqueta com N itens, sem "N de M", so os 3 itens do grupo e linha de total; "beta" = 1 item', async () => {
    renderPage();
    const campo = await screen.findByRole('searchbox', { name: CAMPO });
    expect(contador()?.textContent).toBe('6 de 6 produtos');
    expect(etiqueta()).toBeNull();

    digitar(campo, 'alfa');
    await waitFor(() => expect(etiqueta()?.textContent).toBe('Grupo GRUPO SINTETICO ALFA · 3 itens'));
    expect(etiqueta()?.getAttribute('title')).toBe('Grupo GRUPO SINTETICO ALFA · 3 itens');
    expect(contador()).toBeNull();
    expect(within(regiaoNormal()).getAllByRole('link').map((a) => a.textContent)).toHaveLength(3);
    const rodape = regiaoNormal().querySelector('tfoot');
    expect(rodape?.textContent).toContain('TOTAL · GRUPO SINTETICO ALFA');
    expect(rodape?.textContent).toContain('3 itens do grupo');
    expect(celulaDoTotal(regiaoNormal(), 'M7 (ATUAL)')).toBe('600');
    // o item avulso que traz "alfa" no nome NAO entra (o grupo prevalece)
    expect(within(regiaoNormal()).queryByText(/SEM GRUPO ALFA/)).toBeNull();

    digitar(campo, 'beta');
    await waitFor(() => expect(etiqueta()?.textContent).toBe('Grupo GRUPO SINTETICO BETA · 1 item'));
    expect(regiaoNormal().querySelector('tfoot')?.textContent).toContain('1 item do grupo');
  });

  it('termo que casa 2 grupos ou so 1 caractere: busca normal, sem etiqueta nem total; limpar volta o "N de M"', async () => {
    renderPage();
    const campo = await screen.findByRole('searchbox', { name: CAMPO });
    digitar(campo, 'sintetico');
    await waitFor(() => expect(within(regiaoNormal()).queryAllByRole('link')).toHaveLength(0));
    expect(etiqueta()).toBeNull();
    expect(regiaoNormal().querySelector('tfoot')).toBeNull();
    expect(contador()?.textContent).toBe('0 de 6 produtos');

    digitar(campo, 'a');
    await waitFor(() => expect(contador()?.textContent).toBe('6 de 6 produtos'));
    expect(etiqueta()).toBeNull();
    expect(regiaoNormal().querySelector('tfoot')).toBeNull();

    digitar(campo, 'alfa');
    await waitFor(() => expect(etiqueta()).not.toBeNull());
    digitar(campo, '');
    await waitFor(() => expect(etiqueta()).toBeNull());
    expect(contador()?.textContent).toBe('6 de 6 produtos');
    expect(regiaoNormal().querySelector('tfoot')).toBeNull();
  });

  it('a URL grava o termo digitado (busca=alfa), nao o id do grupo', async () => {
    renderPage();
    digitar(await screen.findByRole('searchbox', { name: CAMPO }), 'alfa');
    await waitFor(() => expect(screen.getByTestId('url').textContent).toBe('?busca=alfa'));
  });

  it('chip que zera o grupo: etiqueta "0 itens", mensagem vazia e sem linha de total', async () => {
    renderPage('/forecast?filtro=andamento&busca=alfa');
    await waitFor(() => expect(etiqueta()?.textContent).toBe('Grupo GRUPO SINTETICO ALFA · 0 itens'));
    expect(screen.getByText('Nenhum produto com esses filtros.')).toBeTruthy();
    expect(regiaoNormal().querySelector('tfoot')).toBeNull();
    expect(contador()).toBeNull();
  });

  it('anuncio aria-live do grupo; sem grupo a regiao fica vazia', async () => {
    renderPage();
    const campo = await screen.findByRole('searchbox', { name: CAMPO });
    const anuncio = () =>
      Array.from(document.querySelectorAll<HTMLElement>('section[aria-label="Produtos da quinzena"] p.sr-only[aria-live="polite"]')).map((p) => p.textContent);
    expect(anuncio()).toEqual(['']);
    digitar(campo, 'alfa');
    await waitFor(() => expect(anuncio()).toEqual(['Grupo GRUPO SINTETICO ALFA · 3 itens']));
    digitar(campo, '');
    await waitFor(() => expect(anuncio()).toEqual(['']));
  });

  it('busca compacta (<= 980 px): com o campo fechado a etiqueta continua no DOM', async () => {
    consultaEstreita(true);
    renderPage('/forecast?busca=alfa');
    await screen.findByTestId('fc-busca-lupa');
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(etiqueta()?.textContent).toBe('Grupo GRUPO SINTETICO ALFA · 3 itens');
  });

  it('placeholder da busca na tela normal', async () => {
    renderPage();
    expect(await screen.findByPlaceholderText('Produto, código, fonte ou grupo')).toBeTruthy();
  });
});

describe('Busca por grupo: tela cheia', () => {
  async function abrir(rota = '/forecast') {
    renderPage(rota);
    fireEvent.click(await screen.findByRole('button', { name: 'Tela cheia' }));
    return dialogo();
  }

  it('com grupo: etiqueta logo depois da busca, sem "N de M", total no tfoot com 4 chegadas e ↓ nunca seleciona o total', async () => {
    const dlg = await abrir('/forecast?busca=alfa');
    const busca = dlg.querySelector('.fc-busca')!;
    expect(busca.nextElementSibling?.classList.contains('fc-etiqueta-grupo')).toBe(true);
    expect(etiqueta(dlg)?.textContent).toBe('Grupo GRUPO SINTETICO ALFA · 3 itens');
    expect(contador(dlg)).toBeNull();

    const regiao = regiaoCheia();
    const rodape = regiao.querySelector('tfoot tr')!;
    expect(rodape.textContent).toContain('TOTAL · GRUPO SINTETICO ALFA');
    const rotulos = regiao.querySelectorAll('tr.fc-rotulos th');
    expect(rodape.querySelectorAll('td')).toHaveLength(rotulos.length + 2);
    expect(within(regiao).queryByRole('columnheader', { name: 'fev/2027' })).toBeNull();
    // 4 chegadas (+ 4 programacoes): jan/2027 aparece 2x (4º mes de cada grupo); o total da coluna P (mes atual) soma os 3 itens
    expect(within(regiao).getAllByRole('columnheader', { name: 'jan/2027' })).toHaveLength(2);
    expect(celulaDoTotal(regiao, 'out/2026 (atual)')).toBe('600');

    for (let i = 0; i < 5; i += 1) fireEvent.keyDown(dlg, { key: 'ArrowDown' });
    const selecionadas = Array.from(regiao.querySelectorAll('tr.sel')).map((tr) => tr.getAttribute('data-linha'));
    expect(selecionadas).toEqual(['5']);
    expect(regiao.querySelector('tfoot [aria-current], tfoot .sel')).toBeNull();
    expect(rodape.hasAttribute('data-linha')).toBe(false);
    fireEvent.click(rodape.querySelectorAll('td')[4]!);
    expect(Array.from(regiao.querySelectorAll('tr.sel')).map((tr) => tr.getAttribute('data-linha'))).toEqual(['5']);
    expect(within(dlg).getByText('Grupo GRUPO SINTETICO ALFA · 3 itens', { selector: 'p.sr-only' })).toBeTruthy();
    // sem anuncio duplicado: com a tela cheia aberta a regiao aria-live do Painel fica vazia (guard `gradeNormalVisivel &&`)
    const doPainel = document.querySelectorAll<HTMLElement>('section[aria-label="Produtos da quinzena"] p.sr-only[aria-live="polite"]');
    expect(doPainel).toHaveLength(1);
    expect(doPainel[0]?.textContent).toBe('');
  });

  /** OffscreenCanvas falso (7 px por caractere) + snapshot em que a linha do grupo BETA traz o maior numero (O) e o maior Nº; clientWidth = 1334 (grade estatica). */
  function prepararMedicao() {
    class OffscreenFalso {
      getContext() {
        return { font: '', measureText: (t: string) => ({ width: t.length * 7 }) };
      }
    }
    (globalThis as unknown as Record<string, unknown>).OffscreenCanvas = OffscreenFalso;
    const escondida = { ...LINHAS[3]!, n: 1000, O: 1234567 };
    const detalheMedido = { ...detalhe, linhas: LINHAS.map((l) => (l.linha === 6 ? escondida : l)) };
    get.mockImplementation(async (path: string) => {
      if (path === '/v1/forecast/snapshots') return { data: [resumo] };
      if (path === '/v1/forecast/products') return { data: [] };
      if (path.endsWith('/decisoes')) return { data: { decisoes: [] } };
      if (path.endsWith('/pendentes')) return { data: { aplicavel: false } };
      return { data: detalheMedido };
    });
    // 1334 px = grade da tela cheia com as larguras ESTATICAS: sem medida nao haveria escala
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1334 });
  }
  function limparMedicao() {
    delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth;
    delete (globalThis as unknown as Record<string, unknown>).OffscreenCanvas;
  }
  const larguraDaColuna = (regiao: HTMLElement, trecho: string) => {
    const rotulos = Array.from(regiao.querySelectorAll('tr.fc-rotulos th'));
    const i = rotulos.findIndex((th) => th.textContent?.includes(trecho));
    expect(i).toBeGreaterThanOrEqual(0);
    return (regiao.querySelectorAll('col')[i + 2] as HTMLElement).style.width;
  };

  it('abre com 0 linhas visiveis (sem celula para medir) e, ao limpar a busca, a medida passa a ser aplicada', async () => {
    prepararMedicao();
    try {
      const dlg = await abrir('/forecast?busca=zzz');
      expect(within(regiaoCheia()).queryAllByRole('link')).toHaveLength(0);
      // sem medida: larguras estaticas (coluna O = 46 px) e sem escala
      expect(larguraDaColuna(regiaoCheia(), 'set/2026')).toBe('46px');
      expect(within(dlg).queryByText(/^Escala \d+%$/)).toBeNull();
      digitar(within(dlg).getByRole('searchbox', { name: CAMPO }), '');
      await waitFor(() => expect(within(regiaoCheia()).getAllByRole('link').length).toBeGreaterThan(0));
      await waitFor(() => expect(larguraDaColuna(regiaoCheia(), 'set/2026')).toBe('82px'));
      expect(within(dlg).getByText(/^Escala \d+%$/)).toBeTruthy();
    } finally {
      limparMedicao();
    }
  });

  it('larguras MEDIDAS (OffscreenCanvas stubado, 7 px por caractere) chegam ao <col>, ao Nº e a escala, medindo TODAS as linhas do snapshot (nao so as filtradas)', async () => {
    prepararMedicao();
    try {
      const dlg = await abrir('/forecast?busca=alfa');
      const regiao = regiaoCheia();
      expect(within(regiao).getAllByRole('link')).toHaveLength(3);
      const cols = regiao.querySelectorAll('col');
      // Nº: "1000" = 28 px + 16 = 44
      expect((cols[0] as HTMLElement).style.width).toBe('44px');
      // coluna O (set/2026): "1.234.567" = 63 px x 1,04 + 12 + 4 = 82 (a unica linha com esse valor esta fora do filtro)
      const rotulos = Array.from(regiao.querySelectorAll('tr.fc-rotulos th'));
      const i = rotulos.findIndex((th) => th.textContent?.includes('set/2026'));
      expect(i).toBeGreaterThanOrEqual(0);
      expect((cols[i + 2] as HTMLElement).style.width).toBe('82px');
      expect(within(dlg).getByText(/^Escala \d+%$/)).toBeTruthy();
      // escala = largura disponivel / largura minima, e a minima CONTA o Nº medido (44) e as colunas medidas: Nº + ITENS + colunas (a OBS. flexivel conta 120)
      const minima = Array.from(cols).reduce((soma, c) => soma + (c.style.width ? parseFloat(c.style.width) : 120), 0);
      expect(minima).toBeGreaterThan(1334);
      const zoom = regiao.querySelector('.fctc-zoom') as HTMLElement;
      expect((zoom.querySelector('table') as HTMLElement).style.width).toBe(`${minima}px`);
      expect(Number(zoom.style.zoom)).toBeCloseTo(1334 / minima, 5);
      expect(within(dlg).getByText(`Escala ${Math.round((1334 / minima) * 100)}%`)).toBeTruthy();
      // sem o Nº medido (30 px) a escala seria outra
      expect(Number(zoom.style.zoom)).not.toBeCloseTo(1334 / (minima - 14), 5);
    } finally {
      limparMedicao();
    }
  });

  it('chip "Demanda ≤ 0" com grupo ativo filtra os itens do grupo e o total muda', async () => {
    const dlg = await abrir('/forecast?busca=alfa');
    expect(celulaDoTotal(regiaoCheia(), 'out/2026 (atual)')).toBe('600');
    fireEvent.click(within(dlg).getByRole('button', { name: /^Demanda ≤ 0/ }));
    await waitFor(() => expect(etiqueta(dlg)?.textContent).toBe('Grupo GRUPO SINTETICO ALFA · 2 itens'));
    expect(celulaDoTotal(regiaoCheia(), 'out/2026 (atual)')).toBe('300');
    expect(regiaoCheia().querySelector('tfoot')?.textContent).toContain('2 itens do grupo');
  });

  it('placeholder e busca por fonte seguem funcionando na tela cheia (sem etiqueta)', async () => {
    const dlg = await abrir();
    const campo = within(dlg).getByPlaceholderText('Produto, código, fonte ou grupo');
    expect(within(dlg).getByRole('searchbox', { name: CAMPO })).toBe(campo);
    digitar(campo, 'FONTE SINTETICA 2');
    await waitFor(() => expect(within(regiaoCheia()).getAllByRole('link').map((a) => a.textContent)).toHaveLength(1));
    expect(within(regiaoCheia()).getByText('ITEM AVULSO')).toBeTruthy();
    expect(etiqueta(dlg)).toBeNull();
    expect(contador(dlg)?.textContent).toBe('1 de 6 produtos');
    expect(regiaoCheia().querySelector('tfoot')).toBeNull();
  });
});
