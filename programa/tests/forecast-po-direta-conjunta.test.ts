import { beforeEach, describe, expect, it, vi } from 'vitest';

// PO conjunta do Forecast (item de preco fechado + itens cotados do mesmo fornecedor num e-mail so). Prisma e os servicos vizinhos
// mockados: roda no `npm test` e no CI sem Postgres. Dados SINTETICOS (repo publico).

vi.mock('../src/lib/prisma', () => ({
  prisma: {
    forecastSnapshot: { findFirst: vi.fn() },
    forecastProduct: { findMany: vi.fn() },
    supplier: { findMany: vi.fn() },
    forecastPurchaseOrder: { findFirst: vi.fn(), findMany: vi.fn() },
    forecastPurchaseDecision: { findMany: vi.fn() },
    quoteRequestItem: { findMany: vi.fn() },
    quoteResponse: { findMany: vi.fn() },
    creditSupportRequest: { findMany: vi.fn() },
  },
}));
vi.mock('../src/services/PurchaseOrderEmailService', () => ({
  loadSupplierEmailRecipients: vi.fn(),
  sendPurchaseOrderEmail: vi.fn(),
  registrarPoDaCotacao: vi.fn(),
}));
vi.mock('../src/services/ForecastPurchaseOrderService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/ForecastPurchaseOrderService')>()),
  ForecastPurchaseOrderService: { reservarLote: vi.fn(), concluir: vi.fn(), falhar: vi.fn() },
}));
vi.mock('../src/services/AuditLogService', () => ({ AuditLogService: { log: vi.fn() } }));
vi.mock('../src/services/ForecastSnapshotService', () => ({ ForecastSnapshotService: { getRelatorioCompras: vi.fn() } }));
vi.mock('../src/utils/forecastDecisaoCompra', () => ({ itemDaListaDeCompra: vi.fn() }));

import { prisma } from '../src/lib/prisma';
import { AuditLogService } from '../src/services/AuditLogService';
import { ForecastPoDiretaService } from '../src/services/ForecastPoDiretaService';
import { ForecastPurchaseOrderService, MENSAGEM_PO_JA_ENVIADA } from '../src/services/ForecastPurchaseOrderService';
import { loadSupplierEmailRecipients, registrarPoDaCotacao, sendPurchaseOrderEmail } from '../src/services/PurchaseOrderEmailService';
import { itemDaListaDeCompra } from '../src/utils/forecastDecisaoCompra';
import { HttpError } from '../src/utils/http';
import type { ForecastPoPrecoFechadoInput } from '../src/validators/forecast';

type Mock = ReturnType<typeof vi.fn>;
const db = prisma as unknown as Record<string, Record<string, Mock>>;
const reservarLote = ForecastPurchaseOrderService.reservarLote as unknown as Mock;
const concluir = ForecastPurchaseOrderService.concluir as unknown as Mock;
const falhar = ForecastPurchaseOrderService.falhar as unknown as Mock;
const enviarEmail = sendPurchaseOrderEmail as unknown as Mock;
const registrarCotacao = registrarPoDaCotacao as unknown as Mock;
const auditoria = AuditLogService.log as unknown as Mock;
const itemDaLista = itemDaListaDeCompra as unknown as Mock;

const SNAPSHOT = 7;
const FORNECEDOR = 10;

const produto = (id: number, name: string, over: Record<string, unknown> = {}) => ({
  id,
  name,
  isActive: true,
  fixedPriceFlag: true,
  fixedPrice: '2.5',
  fixedPriceCurrency: 'USD',
  fixedPriceIncoterm: 'FOB',
  fixedPriceValidUntil: new Date('2099-12-31T00:00:00.000Z'),
  source: { name: 'FONTE TESTE', supplierId: FORNECEDOR },
  ...over,
});
const PRODUTOS = [produto(1, 'PRODUTO FIXO'), produto(2, 'PRODUTO COTADO', { fixedPriceFlag: false, fixedPrice: null }), produto(3, 'OUTRO PRODUTO COTADO', { fixedPriceFlag: false, fixedPrice: null })];

const itemCotado = (over: Record<string, unknown> = {}) => ({
  id: 100,
  forecastProductId: 2,
  quantity: 5000,
  unit: 'KG',
  quoteRequestId: 50,
  quoteRequest: { id: 50, requestCode: 'COT-TESTE-50', purchaseOrderSentAt: null },
  ...over,
});
const resposta = (over: Record<string, unknown> = {}) => ({
  id: 500,
  quoteRequestId: 50,
  supplierId: FORNECEDOR,
  isWinner: true,
  offeredPrice: '1.5',
  currency: 'USD',
  offeredIncoterm: 'FOB',
  supplier: { name: 'FORNECEDOR TESTE' },
  items: [{ quoteRequestItemId: 100, quantity: 5000, isUnavailable: false }],
  ...over,
});

const corpo = (over: Record<string, unknown> = {}) =>
  ({
    subject: 'Purchase Order - PRODUTO FIXO',
    message: 'Please confirm.',
    fileName: 'PO-0001.pdf',
    contentBase64: Buffer.from('%PDF-1.4 sintetico').toString('base64'),
    fileType: 'application/pdf',
    fileSize: 18,
    chaveEnvio: 'k-0123456789abcdef',
    itens: [{ productId: 1, quantidadeKg: 20000 }],
    cotados: [{ productId: 2, quoteResponseId: 500 }],
    ...over,
  }) as unknown as ForecastPoPrecoFechadoInput;

const USUARIO = { id: 9, name: 'Comprador Teste', email: 'comprador@sq.example' };

beforeEach(() => {
  vi.resetAllMocks();
  db.forecastSnapshot!.findFirst!.mockResolvedValue({ id: SNAPSHOT, products: [{ productId: 1 }, { productId: 2 }, { productId: 3 }] });
  db.forecastProduct!.findMany!.mockImplementation(async (args: { where: { id: { in: number[] } } }) =>
    PRODUTOS.filter((p) => args.where.id.in.includes(p.id)),
  );
  db.supplier!.findMany!.mockResolvedValue([{ id: FORNECEDOR, name: 'FORNECEDOR TESTE' }]);
  db.forecastPurchaseOrder!.findFirst!.mockResolvedValue(null);
  db.forecastPurchaseOrder!.findMany!.mockResolvedValue([]);
  db.forecastPurchaseDecision!.findMany!.mockResolvedValue([]);
  db.quoteRequestItem!.findMany!.mockResolvedValue([itemCotado()]);
  db.quoteResponse!.findMany!.mockResolvedValue([resposta()]);
  db.creditSupportRequest!.findMany!.mockResolvedValue([]);
  (loadSupplierEmailRecipients as unknown as Mock).mockResolvedValue({
    to: { id: 1, name: 'Contato Teste', email: 'contato@fornecedor.example' },
    contactCc: [],
    comexCc: [{ email: 'comex@sq.example', name: '' }],
    cc: [{ email: 'comex@sq.example', name: '' }],
  });
  itemDaLista.mockReturnValue({ status: 'nao', quantidadeFinal: 20000, demanda: 20000 });
  reservarLote.mockResolvedValue({ pos: [{ id: 900, productId: 1, status: 'enviando' }], jaExistia: false });
  concluir.mockResolvedValue({ jaConcluida: false, decisao: 'atualizada', finalKg: 20000, status: 'po' });
  falhar.mockResolvedValue(true);
  enviarEmail.mockResolvedValue({ status: 'sent', to: 'contato@fornecedor.example', cc: ['comex@sq.example'] });
  registrarCotacao.mockResolvedValue(true);
  auditoria.mockResolvedValue(undefined);
});

describe('cotadosElegiveis - quem pode ir junto na PO do fornecedor dos itens de preco fechado', () => {
  const avaliar = async () => (await ForecastPoDiretaService.cotadosElegiveis(SNAPSHOT, [1])).cotados;

  it('elegivel: vencedora viva do mesmo fornecedor, cotacao sem PO; devolve quantidade, preco, moeda e incoterm so para exibir', async () => {
    const r = await ForecastPoDiretaService.cotadosElegiveis(SNAPSHOT, [1]);
    expect(r.fornecedor).toBe('FORNECEDOR TESTE');
    expect(r.cotados).toEqual([
      {
        productId: 2,
        productName: 'PRODUTO COTADO',
        quoteRequestId: 50,
        requestCode: 'COT-TESTE-50',
        quoteResponseId: 500,
        elegivel: true,
        motivo: null,
        quantidade: 5000,
        unidade: 'KG',
        preco: 1.5,
        moeda: 'USD',
        incoterm: 'FOB',
        tambemCobre: [],
      },
    ]);
  });

  it('nao lista o proprio item de preco fechado como cotado', async () => {
    db.quoteRequestItem!.findMany!.mockResolvedValue([itemCotado({ forecastProductId: 1 })]);
    expect(await avaliar()).toEqual([]);
  });

  it('sem resposta de fornecedor: nao elegivel, com o motivo', async () => {
    db.quoteResponse!.findMany!.mockResolvedValue([]);
    const [c] = await avaliar();
    expect(c).toMatchObject({ elegivel: false, quoteResponseId: null, quantidade: null });
    expect(c!.motivo).toBe('A cotação ainda não recebeu resposta de fornecedor.');
  });

  it('sem vencedora: nao elegivel', async () => {
    db.quoteResponse!.findMany!.mockResolvedValue([resposta({ isWinner: false })]);
    const [c] = await avaliar();
    expect(c).toMatchObject({ elegivel: false, quoteResponseId: null });
    expect(c!.motivo).toMatch(/ainda não tem proposta vencedora/);
  });

  it('vencedora de OUTRO fornecedor: nao elegivel, cita o fornecedor', async () => {
    db.quoteResponse!.findMany!.mockResolvedValue([resposta({ supplierId: 11, supplier: { name: 'OUTRO FORNECEDOR' } })]);
    const [c] = await avaliar();
    expect(c!.elegivel).toBe(false);
    expect(c!.motivo).toMatch(/outro fornecedor \(OUTRO FORNECEDOR\)/);
  });

  it('cotacao decidida via parceiro (Credit Support): nao elegivel', async () => {
    db.quoteResponse!.findMany!.mockResolvedValue([resposta({ isWinner: false })]);
    db.creditSupportRequest!.findMany!.mockResolvedValue([{ quoteRequestId: 50 }]);
    const [c] = await avaliar();
    expect(c!.elegivel).toBe(false);
    expect(c!.motivo).toMatch(/via parceiro/);
  });

  it('cotacao que ja teve PO enviada: nao elegivel, com a mesma mensagem do bloqueio de PO enviada', async () => {
    db.quoteRequestItem!.findMany!.mockResolvedValue([itemCotado({ quoteRequest: { id: 50, requestCode: 'COT-TESTE-50', purchaseOrderSentAt: new Date() } })]);
    const [c] = await avaliar();
    expect(c!.elegivel).toBe(false);
    expect(c!.motivo).toBe(MENSAGEM_PO_JA_ENVIADA);
  });

  it('item com decisao em "po" (PO ja registrada por outro caminho): nao elegivel', async () => {
    db.forecastPurchaseDecision!.findMany!.mockResolvedValueOnce([]).mockResolvedValueOnce([{ productId: 2 }]);
    const [c] = await avaliar();
    expect(c!.motivo).toBe(MENSAGEM_PO_JA_ENVIADA);
  });

  it('item marcado como indisponivel na vencedora: nao elegivel', async () => {
    db.quoteResponse!.findMany!.mockResolvedValue([resposta({ items: [{ quoteRequestItemId: 100, quantity: 0, isUnavailable: true }] })]);
    const [c] = await avaliar();
    expect(c!.elegivel).toBe(false);
    expect(c!.motivo).toMatch(/indisponível/);
  });

  it('vencedora que nao cobre o item: nao elegivel', async () => {
    db.quoteResponse!.findMany!.mockResolvedValue([resposta({ items: [] })]);
    const [c] = await avaliar();
    expect(c!.motivo).toBe('A proposta vencedora não cobre este item.');
  });

  it('com varias cotacoes ligadas ao item vale a mais recente (maior id), a mesma de decisao.cotacao', async () => {
    db.quoteRequestItem!.findMany!.mockResolvedValue([
      itemCotado({ id: 90, quoteRequestId: 49, quoteRequest: { id: 49, requestCode: 'COT-TESTE-49', purchaseOrderSentAt: null } }),
      itemCotado(),
    ]);
    const [c] = await avaliar();
    expect(c).toMatchObject({ quoteRequestId: 50, requestCode: 'COT-TESTE-50', elegivel: true });
  });

  it('cotacao excluida nao aparece: as consultas filtram deletedAt nos 4 modelos de cotacao e no fornecedor', async () => {
    await avaliar();
    const itens = db.quoteRequestItem!.findMany!.mock.calls[0]![0];
    expect(itens.where).toMatchObject({ forecastSnapshotId: SNAPSHOT, deletedAt: null, quoteRequest: { deletedAt: null } });
    const respostas = db.quoteResponse!.findMany!.mock.calls[0]![0];
    expect(respostas.where).toMatchObject({ deletedAt: null, supplier: { deletedAt: null } });
    expect(respostas.select.items.where).toEqual({ deletedAt: null });
    expect(db.supplier!.findMany!.mock.calls[0]![0].where).toMatchObject({ deletedAt: null });

    db.quoteRequestItem!.findMany!.mockResolvedValue([]);
    expect(await avaliar()).toEqual([]);
  });

  it('o item de preco fechado precisa passar na elegibilidade de sempre (fixo ja com PO enviada = 409 do bloqueio)', async () => {
    db.forecastPurchaseOrder!.findMany!.mockResolvedValue([{ productId: 1 }]);
    await expect(ForecastPoDiretaService.cotadosElegiveis(SNAPSHOT, [1])).rejects.toMatchObject({ status: 409, message: MENSAGEM_PO_JA_ENVIADA });
  });
});

// D11: a PO e da proposta inteira (registrarPoEnviada leva a "po" TODO item da cotacao que a proposta cobre). Item da MESMA quinzena
// que a cotacao tambem cobre precisa ir no mesmo envio; item de OUTRA quinzena e avisado e auditado.
describe('grupo da cotacao (D11)', () => {
  const OUTRA_QUINZENA = 99;
  // `mesma` = itens da quinzena; `outras` = itens da mesma cotacao ligados a outra quinzena (2a consulta, filtrada por `not`).
  const servirItens = (mesma: unknown[], outras: unknown[] = []) =>
    db.quoteRequestItem!.findMany!.mockImplementation(async (args: { where: { forecastSnapshotId: unknown } }) =>
      typeof args.where.forecastSnapshotId === 'object' ? outras : mesma,
    );
  const doisItens = () => {
    servirItens([itemCotado(), itemCotado({ id: 101, forecastProductId: 3 })]);
    db.quoteResponse!.findMany!.mockResolvedValue([
      resposta({
        items: [
          { quoteRequestItemId: 100, quantity: 5000, isUnavailable: false },
          { quoteRequestItemId: 101, quantity: 3000, isUnavailable: false },
        ],
      }),
    ]);
  };

  it('GET: cada item do grupo lista o outro em tambemCobre (mesmaQuinzena) com o nome', async () => {
    doisItens();
    const { cotados } = await ForecastPoDiretaService.cotadosElegiveis(SNAPSHOT, [1]);
    expect(cotados.map((c) => c.productId)).toEqual([2, 3]);
    expect(cotados[0]!.tambemCobre).toEqual([{ productId: 3, nome: 'OUTRO PRODUTO COTADO', snapshotId: SNAPSHOT, mesmaQuinzena: true }]);
    expect(cotados[1]!.tambemCobre).toEqual([{ productId: 2, nome: 'PRODUTO COTADO', snapshotId: SNAPSHOT, mesmaQuinzena: true }]);
  });

  it('1 de 2 itens marcado: 409 com o nome do nao marcado, antes de reservar ou enviar', async () => {
    doisItens();
    await expect(ForecastPoDiretaService.enviar(SNAPSHOT, corpo(), USUARIO)).rejects.toMatchObject({
      status: 409,
      message: 'A cotação COT-TESTE-50 também cobre OUTRO PRODUTO COTADO: inclua-o na mesma PO ou envie a PO pela Comparação.',
    });
    expect(reservarLote).not.toHaveBeenCalled();
    expect(enviarEmail).not.toHaveBeenCalled();
    expect(registrarCotacao).not.toHaveBeenCalled();
  });

  it('o mesmo 409 vale na consulta de destinatarios (avisa antes do formulario)', async () => {
    doisItens();
    await expect(ForecastPoDiretaService.destinatarios(SNAPSHOT, [1], [{ productId: 2, quoteResponseId: 500 }])).rejects.toMatchObject({ status: 409 });
  });

  it('os 2 itens marcados: envia, e a cotacao e registrada UMA vez', async () => {
    doisItens();
    const r = await ForecastPoDiretaService.enviar(
      SNAPSHOT,
      corpo({ cotados: [{ productId: 2, quoteResponseId: 500 }, { productId: 3, quoteResponseId: 500 }] }),
      USUARIO,
    );
    expect(enviarEmail).toHaveBeenCalledTimes(1);
    expect(registrarCotacao).toHaveBeenCalledTimes(1);
    expect(r.cotados.map((c) => c.productId)).toEqual([2, 3]);
  });

  it('item que a proposta NAO cobre (indisponivel) nao entra no grupo: marcar so o outro basta', async () => {
    servirItens([itemCotado(), itemCotado({ id: 101, forecastProductId: 3 })]);
    db.quoteResponse!.findMany!.mockResolvedValue([
      resposta({
        items: [
          { quoteRequestItemId: 100, quantity: 5000, isUnavailable: false },
          { quoteRequestItemId: 101, quantity: 0, isUnavailable: true },
        ],
      }),
    ]);
    const r = await ForecastPoDiretaService.enviar(SNAPSHOT, corpo(), USUARIO);
    expect(r.cotados.map((c) => c.productId)).toEqual([2]);
  });

  it('item de outra quinzena na mesma cotacao: envia, avisa em tambemCobre e audita os ids e a quinzena alem dos enviados', async () => {
    servirItens([itemCotado()], [{ id: 120, quoteRequestId: 50, forecastSnapshotId: OUTRA_QUINZENA, forecastProductId: 3 }]);
    db.quoteResponse!.findMany!.mockResolvedValue([
      resposta({
        items: [
          { quoteRequestItemId: 100, quantity: 5000, isUnavailable: false },
          { quoteRequestItemId: 120, quantity: 2000, isUnavailable: false },
        ],
      }),
    ]);
    const lista = await ForecastPoDiretaService.cotadosElegiveis(SNAPSHOT, [1]);
    expect(lista.cotados[0]!.tambemCobre).toEqual([{ productId: 3, nome: 'OUTRO PRODUTO COTADO', snapshotId: OUTRA_QUINZENA, mesmaQuinzena: false }]);

    await ForecastPoDiretaService.enviar(SNAPSHOT, corpo(), USUARIO);
    expect(registrarCotacao).toHaveBeenCalledTimes(1);
    const log = auditoria.mock.calls[0]![0];
    expect(log.metadata).toEqual({
      via: 'po-conjunta',
      quoteRequestId: 50,
      forecastPurchaseOrderIds: [900],
      productIds: [2],
      alemDosEnviados: [{ productId: 3, snapshotId: OUTRA_QUINZENA }],
    });
  });

  it('a consulta dos itens de outra quinzena filtra deletedAt e a quinzena atual', async () => {
    doisItens();
    await ForecastPoDiretaService.cotadosElegiveis(SNAPSHOT, [1]);
    const outras = db.quoteRequestItem!.findMany!.mock.calls[1]![0];
    expect(outras.where).toMatchObject({ deletedAt: null, forecastSnapshotId: { not: SNAPSHOT } });
  });

  it('item da mesma quinzena que cotacao mais nova ja e dona (nao pode ir neste envio): o grupo todo fica nao elegivel', async () => {
    servirItens([
      itemCotado(),
      itemCotado({ id: 101, forecastProductId: 3 }),
      itemCotado({ id: 150, forecastProductId: 3, quoteRequestId: 60, quoteRequest: { id: 60, requestCode: 'COT-TESTE-60', purchaseOrderSentAt: null } }),
    ]);
    db.quoteResponse!.findMany!.mockResolvedValue([
      resposta({
        items: [
          { quoteRequestItemId: 100, quantity: 5000, isUnavailable: false },
          { quoteRequestItemId: 101, quantity: 3000, isUnavailable: false },
        ],
      }),
    ]);
    const { cotados } = await ForecastPoDiretaService.cotadosElegiveis(SNAPSHOT, [1]);
    const c2 = cotados.find((c) => c.productId === 2)!;
    expect(c2.elegivel).toBe(false);
    expect(c2.motivo).toBe('A cotação COT-TESTE-50 também cobre OUTRO PRODUTO COTADO, que não pode entrar nesta PO. Envie a PO pela Comparação.');
    await expect(ForecastPoDiretaService.enviar(SNAPSHOT, corpo(), USUARIO)).rejects.toMatchObject({ status: 409 });
  });

  it('membro do grupo ja com PO enviada (decisao em "po"): o outro membro fica nao elegivel com o motivo', async () => {
    doisItens();
    db.forecastPurchaseDecision!.findMany!.mockResolvedValueOnce([]).mockResolvedValueOnce([{ productId: 3 }]);
    const { cotados } = await ForecastPoDiretaService.cotadosElegiveis(SNAPSHOT, [1]);
    expect(cotados.find((c) => c.productId === 3)!.motivo).toBe(MENSAGEM_PO_JA_ENVIADA);
    expect(cotados.find((c) => c.productId === 2)!.elegivel).toBe(false);
    expect(cotados.find((c) => c.productId === 2)!.motivo).toMatch(/também cobre OUTRO PRODUTO COTADO/);
  });
});

describe('destinatarios com cotados', () => {
  it('valida os cotados antes do formulario: vencedora mudou = 409', async () => {
    await expect(ForecastPoDiretaService.destinatarios(SNAPSHOT, [1], [{ productId: 2, quoteResponseId: 999 }])).rejects.toMatchObject({ status: 409 });
  });

  it('cotado elegivel: devolve os mesmos destinatarios de sempre', async () => {
    const r = await ForecastPoDiretaService.destinatarios(SNAPSHOT, [1], [{ productId: 2, quoteResponseId: 500 }]);
    expect(r).toMatchObject({ fornecedor: 'FORNECEDOR TESTE', to: { email: 'contato@fornecedor.example' } });
  });

  it('sem cotados nao consulta cotacao nenhuma (igual a hoje)', async () => {
    await ForecastPoDiretaService.destinatarios(SNAPSHOT, [1]);
    expect(db.quoteRequestItem!.findMany).not.toHaveBeenCalled();
  });
});

describe('enviar - PO conjunta (preco fechado + cotado)', () => {
  it('manda UM e-mail so, sem cotacao no envio, com o rastro do vinculo no MailLog e no AuditLog (sem preco)', async () => {
    const r = await ForecastPoDiretaService.enviar(SNAPSHOT, corpo(), USUARIO);

    expect(enviarEmail).toHaveBeenCalledTimes(1);
    const email = enviarEmail.mock.calls[0]![0];
    expect(email.quoteRequest).toBeNull();
    expect(email.produtoSemCotacao).toBe('PRODUTO FIXO, PRODUTO COTADO');
    expect(email.templateVars).toMatchObject({ via: 'po-conjunta', quoteRequestIds: [50], quoteResponseIds: [500], cotadoProductIds: [2], productIds: [1] });
    expect(email.audit.metadata).toMatchObject({ via: 'po-conjunta', quoteRequestIds: [50], quoteResponseIds: [500], purchaseOrderIds: [900] });
    expect(JSON.stringify(email.templateVars)).not.toMatch(/preco|price|unitPrice|1\.5|2\.5/i);
    expect(JSON.stringify(email.audit.metadata)).not.toMatch(/preco|price|unitPrice|1\.5|2\.5/i);
    expect(r).toMatchObject({ jaEnviada: false, registro: 'ok', cotados: [{ productId: 2, quoteRequestId: 50, requestCode: 'COT-TESTE-50', registro: 'ok' }] });
  });

  it('fixo soma, cotado NAO: so o item de preco fechado vira PO e e concluido (nunca ForecastPurchaseOrder do cotado)', async () => {
    await ForecastPoDiretaService.enviar(SNAPSHOT, corpo(), USUARIO);
    expect(reservarLote).toHaveBeenCalledTimes(1);
    const reservas = reservarLote.mock.calls[0]![0] as Array<{ productId: number; quantityKg: number; unitPrice: number | null }>;
    expect(reservas.map((x) => x.productId)).toEqual([1]);
    expect(reservas[0]).toMatchObject({ quantityKg: 20000, unitPrice: 2.5 });
    expect(concluir).toHaveBeenCalledTimes(1);
    expect(concluir.mock.calls[0]![0]).toBe(900);
  });

  it('cotado segue o caminho da cotacao: registrarPoDaCotacao com a cotacao, a proposta e o usuario; AuditLog na proposta', async () => {
    await ForecastPoDiretaService.enviar(SNAPSHOT, corpo(), USUARIO);
    expect(registrarCotacao).toHaveBeenCalledTimes(1);
    expect(registrarCotacao).toHaveBeenCalledWith(50, 500, 9);
    expect(auditoria).toHaveBeenCalledTimes(1);
    const log = auditoria.mock.calls[0]![0];
    expect(log).toMatchObject({ entityType: 'quote_response', entityId: 500, action: 'purchase_order', performedById: 9 });
    expect(log.metadata).toEqual({ via: 'po-conjunta', quoteRequestId: 50, forecastPurchaseOrderIds: [900], productIds: [2] });
  });

  it('o e-mail sai ANTES de a cotacao ser marcada', async () => {
    const ordem: string[] = [];
    enviarEmail.mockImplementation(async () => {
      ordem.push('email');
      return { status: 'sent', to: 'x', cc: [] };
    });
    registrarCotacao.mockImplementation(async () => {
      ordem.push('cotacao');
      return true;
    });
    await ForecastPoDiretaService.enviar(SNAPSHOT, corpo(), USUARIO);
    expect(ordem).toEqual(['email', 'cotacao']);
  });

  it('dois itens cotados da MESMA cotacao: a cotacao e registrada uma vez so', async () => {
    db.quoteRequestItem!.findMany!.mockResolvedValue([itemCotado(), itemCotado({ id: 101, forecastProductId: 3 })]);
    db.quoteResponse!.findMany!.mockResolvedValue([
      resposta({
        items: [
          { quoteRequestItemId: 100, quantity: 5000, isUnavailable: false },
          { quoteRequestItemId: 101, quantity: 3000, isUnavailable: false },
        ],
      }),
    ]);
    const r = await ForecastPoDiretaService.enviar(
      SNAPSHOT,
      corpo({ cotados: [{ productId: 2, quoteResponseId: 500 }, { productId: 3, quoteResponseId: 500 }] }),
      USUARIO,
    );
    expect(registrarCotacao).toHaveBeenCalledTimes(1);
    expect(r.cotados.map((c) => c.productId)).toEqual([2, 3]);
  });

  it('falha ao registrar o cotado (e-mail ja saiu): 200 com registro "pendente", sem 5xx', async () => {
    registrarCotacao.mockResolvedValue(false);
    const r = await ForecastPoDiretaService.enviar(SNAPSHOT, corpo(), USUARIO);
    expect(r.registro).toBe('pendente');
    expect(r.cotados[0]!.registro).toBe('pendente');
    expect(r.jaEnviada).toBe(false);
    expect(enviarEmail).toHaveBeenCalledTimes(1);
    expect(registrarCotacao).toHaveBeenCalledTimes(2);
  });

  it('excecao inesperada ao registrar o cotado tambem vira "pendente" (nunca derruba o envio)', async () => {
    registrarCotacao.mockRejectedValue(new Error('banco fora'));
    const r = await ForecastPoDiretaService.enviar(SNAPSHOT, corpo(), USUARIO);
    expect(r.cotados[0]!.registro).toBe('pendente');
  });

  it('HttpError antes de o e-mail sair: os fixos ficam "falhou" e a cotacao NAO e tocada', async () => {
    enviarEmail.mockRejectedValue(new HttpError(400, 'PDF invalido.'));
    await expect(ForecastPoDiretaService.enviar(SNAPSHOT, corpo(), USUARIO)).rejects.toMatchObject({ status: 400 });
    expect(falhar).toHaveBeenCalledWith(900, 9, 'http_400');
    expect(concluir).not.toHaveBeenCalled();
    expect(registrarCotacao).not.toHaveBeenCalled();
    expect(auditoria).not.toHaveBeenCalled();
  });

  it('erro inesperado no envio: 500 sem marcar falha e sem tocar a cotacao (o e-mail pode ter saido)', async () => {
    enviarEmail.mockRejectedValue(new Error('timeout'));
    await expect(ForecastPoDiretaService.enviar(SNAPSHOT, corpo(), USUARIO)).rejects.toMatchObject({ status: 500 });
    expect(falhar).not.toHaveBeenCalled();
    expect(registrarCotacao).not.toHaveBeenCalled();
  });

  it('repeticao da mesma chaveEnvio ja enviada: nao reenvia, nao revalida nem remarca a cotacao', async () => {
    db.forecastPurchaseOrder!.findFirst!.mockResolvedValue({ id: 900 });
    reservarLote.mockResolvedValue({ pos: [{ id: 900, productId: 1, status: 'enviada' }], jaExistia: true });
    db.forecastPurchaseDecision!.findMany!.mockResolvedValue([{ productId: 1, finalKg: '20000', status: 'po' }]);
    // a cotacao ja esta em "PO enviada": se fosse revalidada, a repeticao daria 409
    db.quoteRequestItem!.findMany!.mockResolvedValue([itemCotado({ quoteRequest: { id: 50, requestCode: 'COT-TESTE-50', purchaseOrderSentAt: new Date() } })]);

    const r = await ForecastPoDiretaService.enviar(SNAPSHOT, corpo(), USUARIO);
    expect(r).toMatchObject({ jaEnviada: true, registro: 'ok', cotados: [] });
    expect(enviarEmail).not.toHaveBeenCalled();
    expect(registrarCotacao).not.toHaveBeenCalled();
    expect(auditoria).not.toHaveBeenCalled();
    expect(db.quoteRequestItem!.findMany).not.toHaveBeenCalled();
  });

  it('cotado nao elegivel (vencedora de outro fornecedor): 409 com o nome do item, antes de reservar ou enviar', async () => {
    db.quoteResponse!.findMany!.mockResolvedValue([resposta({ supplierId: 11, supplier: { name: 'OUTRO FORNECEDOR' } })]);
    await expect(ForecastPoDiretaService.enviar(SNAPSHOT, corpo(), USUARIO)).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('PRODUTO COTADO: A proposta vencedora é de outro fornecedor'),
    });
    expect(reservarLote).not.toHaveBeenCalled();
    expect(enviarEmail).not.toHaveBeenCalled();
  });

  it('cotado com cotacao ja em "PO enviada": 409 com a mensagem do bloqueio', async () => {
    db.quoteRequestItem!.findMany!.mockResolvedValue([itemCotado({ quoteRequest: { id: 50, requestCode: 'COT-TESTE-50', purchaseOrderSentAt: new Date() } })]);
    await expect(ForecastPoDiretaService.enviar(SNAPSHOT, corpo(), USUARIO)).rejects.toMatchObject({
      status: 409,
      message: `PRODUTO COTADO: ${MENSAGEM_PO_JA_ENVIADA}`,
    });
    expect(enviarEmail).not.toHaveBeenCalled();
  });

  it('proposta escolhida deixou de ser a vencedora: 409 "mudou", sem enviar', async () => {
    await expect(ForecastPoDiretaService.enviar(SNAPSHOT, corpo({ cotados: [{ productId: 2, quoteResponseId: 777 }] }), USUARIO)).rejects.toMatchObject({
      status: 409,
      message: 'PRODUTO COTADO: a proposta vencedora mudou. Atualize a tela e confira.',
    });
    expect(enviarEmail).not.toHaveBeenCalled();
  });

  it('item sem cotacao vinculada na quinzena: 409 com o nome', async () => {
    db.quoteRequestItem!.findMany!.mockResolvedValue([]);
    await expect(ForecastPoDiretaService.enviar(SNAPSHOT, corpo(), USUARIO)).rejects.toMatchObject({
      status: 409,
      message: 'PRODUTO COTADO: o item não tem cotação vinculada nesta quinzena.',
    });
  });

  it('cotado fora da quinzena: 400', async () => {
    await expect(ForecastPoDiretaService.enviar(SNAPSHOT, corpo({ cotados: [{ productId: 99, quoteResponseId: 500 }] }), USUARIO)).rejects.toMatchObject({ status: 400 });
    expect(enviarEmail).not.toHaveBeenCalled();
  });

  it('o item de preco fechado continua obedecendo o bloqueio de PO enviada mesmo com cotados', async () => {
    db.forecastPurchaseOrder!.findMany!.mockResolvedValue([{ productId: 1 }]);
    await expect(ForecastPoDiretaService.enviar(SNAPSHOT, corpo(), USUARIO)).rejects.toMatchObject({ status: 409 });
    expect(reservarLote).not.toHaveBeenCalled();
    expect(registrarCotacao).not.toHaveBeenCalled();
  });

  it('sem cotados o envio e o de hoje: via po-direta, cotados vazio e nenhuma consulta de cotacao', async () => {
    const r = await ForecastPoDiretaService.enviar(SNAPSHOT, corpo({ cotados: undefined }), USUARIO);
    const email = enviarEmail.mock.calls[0]![0];
    expect(email.audit.metadata).toEqual({ via: 'po-direta', purchaseOrderIds: [900], itensNaPo: 1 });
    expect(email.templateVars).not.toHaveProperty('via');
    expect(email.produtoSemCotacao).toBe('PRODUTO FIXO');
    expect(r).toMatchObject({ registro: 'ok', cotados: [] });
    expect(db.quoteRequestItem!.findMany).not.toHaveBeenCalled();
    expect(registrarCotacao).not.toHaveBeenCalled();
    expect(auditoria).not.toHaveBeenCalled();
  });
});
