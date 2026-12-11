import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import IndentCotacaoGaveta from './IndentCotacaoGaveta';

vi.mock('@/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn(), blob: vi.fn() },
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

// Editor de itens da revisao (R2+ em RASCUNHO) dentro da gaveta: situacao por linha, Remover/Desfazer/Restaurar, motivo, PUT atomico,
// erro 400 por linha, 409, "Enviar revisao ao fornecedor" salvando antes e a tabela de leitura nos demais casos.

type Obj = Record<string, unknown>;

const URL_COTACAO = '/api/v1/indent/quotes/100';
const URL_PUT = `${URL_COTACAO}/items`;
const URL_CONTEXTO = `${URL_COTACAO}/send-context`;
const URL_PRODUTOS = '/api/v1/indent/products/options';

function item(id: number, requestItemId: number, extra: Obj = {}) {
  return {
    id,
    requestItemId,
    name: requestItemId === 21 ? 'Dióxido de titânio rutilo' : 'Ureia técnica',
    cas: requestItemId === 21 ? '13463-67-7' : null,
    productOrigin: 'CADASTRADO',
    isFree: false,
    quantityKg: requestItemId === 21 ? '40000.000' : '1500.000',
    packaging: null,
    fobPricePerKg: null,
    cfrPricePerKg: null,
    change: requestItemId === 21 ? 'kept' : 'changed',
    previousQuantityKg: requestItemId === 21 ? '40000.000' : '2000.000',
    previousFobPricePerKg: '0.7000',
    previousCfrPricePerKg: '0.7950',
    ...extra,
  };
}

function revisao(extra: Obj = {}) {
  return {
    id: 100,
    ref: 'R2 - 270/26',
    revision: 2,
    status: 'RASCUNHO',
    requestId: 11,
    processNumber: '270/26',
    requestStatus: 'COTACAO',
    client: { id: 3, name: 'Cliente Alfa Indústria Ltda', city: 'Itajaí', supplierRuleMode: 'LIVRE' },
    supplier: { id: 5, name: 'Shandong Haohua Chemical Co.', country: 'China', contactName: null, hasPartnership: true, type: 'FABRICANTE' },
    itemsSummary: { firstName: 'Dióxido de titânio rutilo', count: 2 },
    currency: 'USD',
    total: null,
    validUntil: null,
    exception: null,
    createdAt: '2026-11-10T12:00:00.000Z',
    destination: 'Paranaguá',
    incoterm: 'CFR',
    sentAt: null,
    respondedAt: null,
    decidedAt: null,
    productionLeadTimeDays: null,
    paymentTerms: null,
    manufacturer: null,
    notes: null,
    base: { id: 90, ref: '270/26' },
    acceptedQuote: null,
    items: [item(211, 21), item(212, 22)],
    allowedActions: ['mark-sent', 'items', 'send'],
    portal: { hasTokens: false },
    revisionReason: null,
    revisionDiff: {
      previousQuoteId: 90,
      previousRef: '270/26',
      counts: { kept: 1, changed: 1, new: 0, removed: 1 },
      removed: [{ requestItemId: 23, name: 'Zinco', cas: '7440-66-6', quantityKg: '300.000', fobPricePerKg: '2.0000', cfrPricePerKg: '2.5000' }],
    },
    ...extra,
  };
}

const PRODUTOS = [
  { id: 9, name: 'Cloreto de sódio', cas: '7647-14-5', isActive: true },
  { id: 10, name: 'Ureia técnica', cas: null, isActive: true },
];

const CONTEXTO = {
  processRef: 'R2 - 270/26',
  kind: 'REVISION',
  subject: 'R2 - 270/26 || NEW INQUIRY | SQ QUÍMICA x customer',
  subjectWithClient: null,
  fromDisplay: 'SQ Quimica | Indent <indent-envio@sqquimica.test>',
  replyTo: 'indent@sqquimica.com',
  supplier: { id: 5, name: 'Shandong Haohua Chemical Co.', hasPartnership: true, contactEmails: ['wei@supplier.example'] },
  clientName: 'Cliente Alfa Indústria Ltda',
  destinationPort: 'Paranaguá',
  firstItemName: 'Dióxido de titânio rutilo',
};

// O GET devolve sempre o corpo "atual": um PUT bem-sucedido o troca, como o backend faria.
let corpoAtual: unknown;

function mockApi(cot: unknown) {
  corpoAtual = cot;
  vi.mocked(api.get).mockImplementation((async (url: string) => {
    if (url === URL_COTACAO) return corpoAtual;
    if (url === URL_PRODUTOS) return PRODUTOS;
    if (url === URL_CONTEXTO) return CONTEXTO;
    return {};
  }) as typeof api.get);
}

function resolvePut(novo: unknown) {
  vi.mocked(api.put).mockImplementation((async () => {
    corpoAtual = novo;
    return novo;
  }) as typeof api.put);
}

function renderGaveta(onClose = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tela = render(
    <QueryClientProvider client={qc}>
      <IndentCotacaoGaveta quoteId={100} onClose={onClose} />
    </QueryClientProvider>,
  );
  return { ...tela, qc, onClose };
}

const qtd = (nome: string) => screen.getByLabelText(`Quantidade (kg) de ${nome}`) as HTMLInputElement;
const resumo = () => screen.getByTestId('rev-resumo').textContent;
const linha = (nome: string) => screen.getByText(nome).closest('tr') as HTMLElement;
const chips = () => Array.from(document.querySelectorAll('.indent-tabela tbody .indent-tag')).map((c) => c.textContent);

async function abrir(cot: unknown = revisao()) {
  mockApi(cot);
  const tela = renderGaveta();
  await screen.findByRole('heading', { name: 'Itens da revisão' });
  return tela;
}

beforeEach(() => {
  vi.mocked(api.get).mockReset();
  vi.mocked(api.post).mockReset();
  vi.mocked(api.put).mockReset();
});

describe('editor de itens da revisao - leitura e situacao', () => {
  it('colunas com o numero real da revisao, linhas com quantidade anterior/atual, preco anterior e situacao; retirado da anterior vem como Removido', async () => {
    await abrir();

    const cabecalhos = Array.from(document.querySelectorAll('.indent-tabela thead th')).map((th) => th.textContent);
    expect(cabecalhos).toEqual(['Produto', 'Qtd. R1', 'Qtd. R2', 'Preço R1 (FOB/CFR)', 'Situação', 'Ação']);
    expect(qtd('Dióxido de titânio rutilo').value).toBe('40.000');
    expect(qtd('Ureia técnica').value).toBe('1.500');
    expect(within(linha('Ureia técnica')).getByText('2.000 kg')).toBeTruthy();
    expect(within(linha('Ureia técnica')).getByText('0,700 / 0,795')).toBeTruthy();
    expect(chips()).toEqual(['Mantido', 'Alterado: qtd.', 'Removido']);
    expect(document.querySelector('.indent-tabela del')?.textContent).toBe('Zinco');
    expect(resumo()).toBe('1 alterado · 1 removido · 0 novo · 1 mantido');
    expect(screen.getByRole('button', { name: 'Restaurar Zinco' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remover Ureia técnica' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Salvar alterações' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Enviar revisão ao fornecedor' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Adicionar item livre' })).toBeNull();
  });

  it('digitar a quantidade da anterior volta a Mantido; outra quantidade vira Alterado e o resumo acompanha', async () => {
    await abrir();

    fireEvent.change(qtd('Ureia técnica'), { target: { value: '2.000' } });
    expect(chips()).toEqual(['Mantido', 'Mantido', 'Removido']);
    expect(resumo()).toBe('0 alterado · 1 removido · 0 novo · 2 mantido');

    fireEvent.change(qtd('Dióxido de titânio rutilo'), { target: { value: '35.000' } });
    expect(chips()).toEqual(['Alterado: qtd.', 'Mantido', 'Removido']);
    expect(resumo()).toBe('1 alterado · 1 removido · 0 novo · 1 mantido');
  });

  it('Remover risca a linha e vira Desfazer; Restaurar traz o retirado da anterior; "Salvar alterações" aparece so com mudanca', async () => {
    await abrir();

    fireEvent.click(screen.getByRole('button', { name: 'Remover Ureia técnica' }));
    expect(chips()).toEqual(['Mantido', 'Removido', 'Removido']);
    expect(within(linha('Ureia técnica')).queryByLabelText('Quantidade (kg) de Ureia técnica')).toBeNull();
    expect(screen.getByRole('button', { name: 'Salvar alterações' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Desfazer Ureia técnica' }));
    expect(chips()).toEqual(['Mantido', 'Alterado: qtd.', 'Removido']);
    expect(screen.queryByRole('button', { name: 'Salvar alterações' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Restaurar Zinco' }));
    expect(qtd('Zinco').value).toBe('300');
    expect(chips()).toEqual(['Mantido', 'Alterado: qtd.', 'Mantido']);
    expect(screen.getByRole('button', { name: 'Salvar alterações' })).toBeTruthy();
  });

  it('item novo: aparece como Novo, a linha nova removida antes de salvar some e o resumo volta', async () => {
    await abrir();

    fireEvent.click(screen.getByRole('button', { name: 'Adicionar item' }));
    expect(chips()).toEqual(['Mantido', 'Alterado: qtd.', 'Removido', 'Novo']);
    expect(resumo()).toBe('1 alterado · 1 removido · 1 novo · 1 mantido');

    fireEvent.change(screen.getByLabelText('Produto do item novo'), { target: { value: 'Item ficticio X' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remover Item ficticio X' }));

    expect(screen.queryByLabelText('Produto do item novo')).toBeNull();
    expect(chips()).toEqual(['Mantido', 'Alterado: qtd.', 'Removido']);
    expect(screen.queryByRole('button', { name: 'Salvar alterações' })).toBeNull();
  });

  it('todo campo editavel tem nome acessivel (rotulo) e o catalogo ativo alimenta a lista de sugestoes', async () => {
    await abrir();
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar item' }));

    const campos = Array.from(document.querySelectorAll('.indent-gaveta input')) as HTMLInputElement[];
    expect(campos.length).toBeGreaterThanOrEqual(4);
    for (const campo of campos) {
      expect(campo.labels?.length ?? 0, campo.outerHTML).toBeGreaterThan(0);
    }
    expect(screen.getByLabelText('Motivo da alteração (opcional)')).toBeTruthy();
    await waitFor(() =>
      expect(Array.from(document.querySelectorAll('datalist option')).map((o) => o.getAttribute('value'))).toEqual(['Cloreto de sódio', 'Ureia técnica']),
    );
  });
});

describe('editor de itens da revisao - salvar', () => {
  it('payload exato do PUT: lista desejada (ativas, na ordem), existente por requestItemId, novo do catalogo com productId, motivo com trim', async () => {
    await abrir();
    const salvo = revisao({ revisionReason: 'Cliente reduziu o volume', items: [item(211, 21, { quantityKg: '35000.000', change: 'changed' }), item(212, 22), item(214, 24, { name: 'Cloreto de sódio', quantityKg: '500.000', change: 'new', previousQuantityKg: null })] });
    resolvePut(salvo);

    fireEvent.change(qtd('Dióxido de titânio rutilo'), { target: { value: '35.000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar item' }));
    fireEvent.change(screen.getByLabelText('Produto do item novo'), { target: { value: 'cloreto de sodio' } });
    fireEvent.change(screen.getByLabelText('Quantidade (kg) de cloreto de sodio'), { target: { value: '500' } });
    fireEvent.change(screen.getByLabelText('Motivo da alteração (opcional)'), { target: { value: '  Cliente reduziu o volume ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(api.put).toHaveBeenCalledWith(URL_PUT, {
      reason: 'Cliente reduziu o volume',
      items: [
        { requestItemId: 21, quantityKg: 35000 },
        { requestItemId: 22, quantityKg: 1500 },
        { productId: 9, description: 'cloreto de sodio', quantityKg: 500 },
      ],
    });
    expect(await screen.findByText('Itens de R2 - 270/26 atualizados')).toBeTruthy();
    // o rascunho foi refeito a partir do detalhe salvo: nada pendente
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Salvar alterações' })).toBeNull());
    expect((screen.getByLabelText('Motivo da alteração (opcional)') as HTMLInputElement).value).toBe('Cliente reduziu o volume');
  });

  it('motivo vazio vai como null e item livre (fora do catalogo) vai so com description', async () => {
    await abrir();
    resolvePut(revisao());

    fireEvent.click(screen.getByRole('button', { name: 'Remover Ureia técnica' }));
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar item' }));
    fireEvent.change(screen.getByLabelText('Produto do item novo'), { target: { value: 'Item ficticio X' } });
    fireEvent.change(screen.getByLabelText('Quantidade (kg) de Item ficticio X'), { target: { value: '12,5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(api.put).toHaveBeenCalledWith(URL_PUT, {
      reason: null,
      items: [
        { requestItemId: 21, quantityKg: 40000 },
        { description: 'Item ficticio X', quantityKg: 12.5 },
      ],
    });
  });

  it('validacao local: quantidade invalida marca a linha (aria-invalid + aria-describedby) e nada e enviado', async () => {
    await abrir();

    fireEvent.change(qtd('Ureia técnica'), { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    const campo = qtd('Ureia técnica');
    expect(campo.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(campo.getAttribute('aria-describedby') as string)?.textContent).toBe('Informe a quantidade em kg.');
    expect(qtd('Dióxido de titânio rutilo').getAttribute('aria-invalid')).toBeNull();
    expect(api.put).not.toHaveBeenCalled();
  });

  it('erro 400 com path items.<i>.quantityKg marca a linha certa (a i-esima ATIVA)', async () => {
    await abrir();
    vi.mocked(api.put).mockRejectedValue(new ApiError(400, { message: 'A quantidade aceita no máximo 3 casas decimais.', path: 'items.1.quantityKg' }));

    fireEvent.change(qtd('Ureia técnica'), { target: { value: '1.500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remover Ureia técnica' }));
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer Ureia técnica' }));
    fireEvent.change(qtd('Dióxido de titânio rutilo'), { target: { value: '30.000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    await waitFor(() => expect(qtd('Ureia técnica').getAttribute('aria-invalid')).toBe('true'));
    const campo = qtd('Ureia técnica');
    expect(document.getElementById(campo.getAttribute('aria-describedby') as string)?.textContent).toBe('A quantidade aceita no máximo 3 casas decimais.');
    expect(qtd('Dióxido de titânio rutilo').getAttribute('aria-invalid')).toBeNull();
    expect(document.activeElement).toBe(campo);
  });

  it('erro 409: mostra o alerta do topo e refaz a consulta da cotacao', async () => {
    await abrir();
    vi.mocked(api.put).mockRejectedValue(new ApiError(409, { message: 'Esta cotação está Enviada e não permite incluir itens.' }));
    const antes = vi.mocked(api.get).mock.calls.filter(([url]) => url === URL_COTACAO).length;

    fireEvent.change(qtd('Dióxido de titânio rutilo'), { target: { value: '30.000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    expect((await screen.findByRole('alert')).textContent).toBe('Esta cotação está Enviada e não permite incluir itens.');
    await waitFor(() => expect(vi.mocked(api.get).mock.calls.filter(([url]) => url === URL_COTACAO).length).toBeGreaterThan(antes));
  });
});

describe('editor de itens da revisao - enviar a revisao', () => {
  it('com rascunho sujo, "Enviar revisão ao fornecedor" salva (PUT) e SO ENTAO abre a janela de envio', async () => {
    await abrir();
    resolvePut(revisao({ items: [item(211, 21, { quantityKg: '30000.000', change: 'changed' }), item(212, 22)] }));

    fireEvent.change(qtd('Dióxido de titânio rutilo'), { target: { value: '30.000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar revisão ao fornecedor' }));

    await screen.findByRole('button', { name: 'Enviar' });
    expect(api.put).toHaveBeenCalledTimes(1);
    const ordemPut = vi.mocked(api.put).mock.invocationCallOrder[0] as number;
    const ordemContexto = vi.mocked(api.get).mock.calls.findIndex(([url]) => url === URL_CONTEXTO);
    expect(ordemContexto).toBeGreaterThan(-1);
    expect((vi.mocked(api.get).mock.invocationCallOrder[ordemContexto] as number) > ordemPut).toBe(true);
    expect(document.querySelector('dialog.indent-envio')).not.toBeNull();
  });

  it('com o PUT falhando a janela NAO abre', async () => {
    await abrir();
    vi.mocked(api.put).mockRejectedValue(new ApiError(409, { message: 'Esta cotação está Enviada e não permite incluir itens.' }));

    fireEvent.change(qtd('Dióxido de titânio rutilo'), { target: { value: '30.000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar revisão ao fornecedor' }));

    await screen.findByText('Esta cotação está Enviada e não permite incluir itens.');
    expect(document.querySelector('dialog.indent-envio')).toBeNull();
  });

  it('sem mudanca, abre a janela direto, sem PUT', async () => {
    await abrir();

    fireEvent.click(screen.getByRole('button', { name: 'Enviar revisão ao fornecedor' }));

    await screen.findByRole('button', { name: 'Enviar' });
    expect(api.put).not.toHaveBeenCalled();
  });

  it('"Marcar como enviada (sem e-mail)" com rascunho sujo mostra o aviso e nao envia', async () => {
    await abrir();

    fireEvent.change(qtd('Dióxido de titânio rutilo'), { target: { value: '30.000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Marcar como enviada (sem e-mail)' }));

    expect((await screen.findByRole('alert')).textContent).toBe('Salve as alterações dos itens antes.');
    expect(api.post).not.toHaveBeenCalled();
    expect(api.put).not.toHaveBeenCalled();
  });

  it('Enter num campo do editor nao envia o formulario da gaveta', async () => {
    await abrir();

    fireEvent.keyDown(qtd('Ureia técnica'), { key: 'Enter' });
    fireEvent.submit(document.querySelector('form.indent-gaveta__form') as HTMLFormElement);

    expect(api.post).not.toHaveBeenCalled();
  });

  it('rodape da revisao tem Fechar', async () => {
    await abrir();

    const rodape = document.querySelector('.modal-actions') as HTMLElement;
    expect(within(rodape).getByRole('button', { name: 'Fechar' })).toBeTruthy();
  });
});

describe('quando o editor NAO aparece', () => {
  it('R1 em RASCUNHO segue com "Adicionar item livre" e o botao "Enviar ao fornecedor" (sem editor)', async () => {
    mockApi(revisao({ ref: '270/26', revision: 1, base: null, revisionDiff: null, items: [item(211, 21, { change: null, previousQuantityKg: null })] }));
    renderGaveta();

    await screen.findByRole('button', { name: 'Adicionar item livre' });
    expect(screen.queryByRole('heading', { name: 'Itens da revisão' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Enviar ao fornecedor' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Enviar revisão ao fornecedor' })).toBeNull();
    expect(vi.mocked(api.get).mock.calls.some(([url]) => url === URL_PRODUTOS)).toBe(false);
  });

  it('R2 ENVIADA mostra a tabela de leitura de sempre (sem editor)', async () => {
    mockApi(revisao({ status: 'ENVIADA', allowedActions: ['response'], sentAt: '2026-11-12T15:00:00.000Z' }));
    renderGaveta();

    await screen.findByRole('heading', { name: 'Itens e preços (por kg)' });
    expect(screen.queryByRole('heading', { name: 'Itens da revisão' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Adicionar item' })).toBeNull();
  });
});

describe('editor de itens da revisao - motivo e sugestao de Restaurar', () => {
  it('a dica do motivo diz que vai ao fornecedor, esta ligada por aria-describedby e o placeholder e em ingles', async () => {
    await abrir();

    const motivo = screen.getByLabelText('Motivo da alteração (opcional)') as HTMLInputElement;
    const dica = screen.getByText('Vai para o fornecedor no e-mail e no portal. Escreva em inglês e sem citar o cliente.');

    expect(dica.id).not.toBe('');
    expect(motivo.getAttribute('aria-describedby')).toBe(dica.id);
    expect(motivo.placeholder).toBe('E.g.: volume reduced to 8,000 kg');
  });

  it('digitar o nome de um item removido mostra a dica; "Restaurar" tira a linha nova e o removido volta com a quantidade dele', async () => {
    await abrir();

    fireEvent.click(screen.getByRole('button', { name: 'Adicionar item' }));
    expect(screen.queryByText(/foi removido desta revisão/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Produto do item novo'), { target: { value: 'zinco' } });

    expect(screen.getByText(/"Zinco" foi removido desta revisão\./)).toBeTruthy();
    expect(chips()).toEqual(['Mantido', 'Alterado: qtd.', 'Removido', 'Novo']);

    const dica = screen.getByText(/foi removido desta revisão/).closest('p') as HTMLElement;
    fireEvent.click(within(dica).getByRole('button', { name: 'Restaurar' }));

    expect(screen.queryByLabelText('Produto do item novo')).toBeNull();
    expect(screen.queryByText(/foi removido desta revisão/)).toBeNull();
    expect(chips()).toEqual(['Mantido', 'Alterado: qtd.', 'Mantido']);
    expect(qtd('Zinco').value).toBe('300');
  });
});
