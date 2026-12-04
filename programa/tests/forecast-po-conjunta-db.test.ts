import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { MENSAGEM_PO_JA_ENVIADA } from '../src/services/ForecastPurchaseOrderService';
import { rotulosDaQuinzena } from '../src/utils/forecastMonths';
import { dateKeyToDbDate } from '../src/utils/supplierDocumentDates';
import { normalizeProductName } from '../src/utils/forecastWorkbook';
import { hashPassword } from '../src/utils/password';

const testDbSkip = process.env.RUN_DB_TESTS !== 'true' ? it.skip : it;
const runId = `pc${Date.now()}`;

// PO CONJUNTA do Forecast de ponta a ponta (HTTP + banco + e-mail em modo console): item de preco fechado + item cotado do mesmo
// fornecedor num e-mail so. Complemento dos testes com prisma mockado (tests/forecast-po-direta-conjunta.test.ts), que rodam no
// CI; ESTE arquivo so roda com RUN_DB_TESTS=true e Postgres local. Tudo SINTETICO (repo publico).
const BASE_DATE = '2037-05-15';
const rotulos = rotulosDaQuinzena(BASE_DATE);
const U = runId.toUpperCase();
const FONTE = `FONTE ${U}`;
const codigo = (letra: string) => `${U}${letra}1`;
const nome = (letra: string) => `PRODUTO ${U} ${letra}`;
const EMAIL_PRINCIPAL = `${runId}-principal@fornecedor.example`;
const PDF = Buffer.from('%PDF-1.4 sintetico').toString('base64');

const produtoCongelado = (linha: number, letra: string, id: number) => ({
  linha,
  n: linha - 2,
  item: nome(letra),
  codigos: [codigo(letra), '', '', '', '', '', ''],
  historico: [10, 20, 30, 40, 50],
  analiseForecast: null,
  obs: '',
  fonte: FONTE,
  precoFechado: ['S', 'B', 'C'].includes(letra) ? '' : 'X',
  embalagem: '',
  naoFraciona: '',
  qtdAmostra: '',
  solicitarAmostra: '',
  status: 'nao',
  productId: id,
});

describe('Forecast - PO conjunta: preco fechado + item cotado (DB)', () => {
  let cookies: string[] = [];
  let adminId = 0;
  let snapshotId = 0;
  let supplierId = 0;
  let quoteRequestId = 0;
  let quoteResponseId = 0;
  // 2a quinzena (caminho inverso, a partir da Comparacao): cotacao com 2 itens (B e C) + fixo A do mesmo fornecedor
  let snapshot2Id = 0;
  let quote2RequestId = 0;
  let quote2ResponseId = 0;
  const ids: Record<string, number> = {};
  let seq = 0;
  const chave = () => `${runId}-c${(seq += 1)}-abcdefgh`;
  const base = { subject: `Purchase Order - ${U}`, fileName: 'PO-0001.pdf', contentBase64: PDF, fileType: 'application/pdf', fileSize: 18 };
  const url = (rota: string) => `/api/v1/forecast/snapshots/${snapshotId}/po-preco-fechado${rota}`;
  const decisao = (productId: number) => prisma.forecastPurchaseDecision.findUnique({ where: { snapshotId_productId: { snapshotId, productId } } });

  beforeAll(async () => {
    if (process.env.RUN_DB_TESTS !== 'true') return;

    const adminRole = await prisma.role.upsert({ where: { name: 'admin' }, update: {}, create: { name: 'admin' } });
    const user = await prisma.user.create({
      data: { name: `Admin PO ${runId}`, email: `${runId}@intelliquote.local`, passwordHash: await hashPassword('Test1234!'), roleId: adminRole.id },
    });
    adminId = user.id;
    const login = await request(app).post('/api/v1/auth/login').send({ email: user.email, password: 'Test1234!' });
    cookies = login.headers['set-cookie'];

    supplierId = (await prisma.supplier.create({ data: { name: `FORNECEDOR ${U}` } })).id;
    await prisma.supplierContact.create({ data: { supplierId, name: 'Contato Principal', email: EMAIL_PRINCIPAL, isPrimary: true } });
    const fonteId = (await prisma.forecastSource.create({ data: { name: FONTE, normalizedName: FONTE, leadTimeDays: 30, supplierId } })).id;

    const criar = async (letra: string, fixo: boolean) =>
      (
        await prisma.forecastProduct.create({
          data: {
            name: nome(letra),
            normalizedName: normalizeProductName(nome(letra)),
            sourceId: fonteId,
            fixedPriceFlag: fixo,
            fixedPrice: fixo ? 1.8425 : null,
            fixedPriceCurrency: fixo ? 'USD' : null,
            fixedPriceIncoterm: fixo ? 'CFR' : null,
            fixedPriceValidUntil: fixo ? dateKeyToDbDate('2099-12-31') : null,
            codes: { create: [{ position: 1, code: codigo(letra) }] },
          },
        })
      ).id;
    ids.V = await criar('V', true); // preco fechado: vai na PO conjunta
    ids.W = await criar('W', true); // preco fechado que nunca recebe PO (consulta dos elegiveis)
    ids.S = await criar('S', false); // cotado: proposta vencedora do mesmo fornecedor

    const letras = ['V', 'W', 'S'];
    snapshotId = (
      await prisma.forecastSnapshot.create({
        data: {
          label: '05-1',
          baseDate: dateKeyToDbDate(BASE_DATE),
          half: 1,
          origin: 'planilha',
          months: { consumo: rotulos.consumo, chegada: rotulos.chegada, programacao: rotulos.programacao },
          products: letras.map((l, i) => produtoCongelado(3 + i, l, ids[l]!)),
          inputs: {
            estoque: [],
            vendasMes: letras.map((l) => ({ codigo: codigo(l), qtd: 400 })),
            vendasAtual: letras.map((l) => ({ codigo: codigo(l), qtd: 200 })),
            vendasAnual: letras.map((l) => ({ codigo: codigo(l), qtd: 4800 })),
            programacoes: [],
            chegadas: [],
            leadtime: [{ fonte: FONTE, total: 30 }],
            margem: [],
            clientesAtivos: [],
          },
          files: [],
          createdById: adminId,
        },
      })
    ).id;

    // Cotacao ligada ao item S, ja respondida e com vencedora do MESMO fornecedor; a decisao do item ja tem a Qtd. final da cotacao.
    const quoteRequest = await prisma.quoteRequest.create({
      data: {
        requestCode: `${U}-QR1`,
        productName: nome('S'),
        quantity: 5000,
        items: { create: [{ productName: nome('S'), quantity: 5000, unit: 'KG', forecastSnapshotId: snapshotId, forecastProductId: ids.S }] },
      },
      include: { items: true },
    });
    quoteRequestId = quoteRequest.id;
    const resposta = await prisma.quoteResponse.create({
      data: {
        quoteRequestId,
        supplierId,
        offeredPrice: 1.5,
        offeredIncoterm: 'FOB',
        paymentTermsDays: 30,
        isWinner: true,
        items: { create: [{ quoteRequestItemId: quoteRequest.items[0]!.id, unitPrice: 1.5, quantity: 5000, totalPrice: 7500 }] },
      },
    });
    quoteResponseId = resposta.id;
    await prisma.forecastPurchaseDecision.create({
      data: { snapshotId, productId: ids.S!, quantityKg: 5000, status: 'cotando', suggestedKg: 5000, demandKg: 5000, finalKg: 5000, finalAt: new Date(), finalQuoteRequestId: quoteRequestId },
    });

    // Caminho inverso: outra quinzena, fixo A + cotacao de 2 itens (B e C) com a vencedora do MESMO fornecedor.
    ids.A = await criar('A', true);
    ids.B = await criar('B', false);
    ids.C = await criar('C', false);
    const letras2 = ['A', 'B', 'C'];
    const base2 = '2037-06-01';
    const rotulos2 = rotulosDaQuinzena(base2);
    snapshot2Id = (
      await prisma.forecastSnapshot.create({
        data: {
          label: '06-1',
          baseDate: dateKeyToDbDate(base2),
          half: 1,
          origin: 'planilha',
          months: { consumo: rotulos2.consumo, chegada: rotulos2.chegada, programacao: rotulos2.programacao },
          products: letras2.map((l, i) => produtoCongelado(3 + i, l, ids[l]!)),
          inputs: {
            estoque: [],
            vendasMes: letras2.map((l) => ({ codigo: codigo(l), qtd: 400 })),
            vendasAtual: letras2.map((l) => ({ codigo: codigo(l), qtd: 200 })),
            vendasAnual: letras2.map((l) => ({ codigo: codigo(l), qtd: 4800 })),
            programacoes: [],
            chegadas: [],
            leadtime: [{ fonte: FONTE, total: 30 }],
            margem: [],
            clientesAtivos: [],
          },
          files: [],
          createdById: adminId,
        },
      })
    ).id;
    const quote2 = await prisma.quoteRequest.create({
      data: {
        requestCode: `${U}-QR2`,
        productName: nome('B'),
        quantity: 3000,
        items: {
          create: [
            { productName: nome('B'), quantity: 3000, unit: 'KG', forecastSnapshotId: snapshot2Id, forecastProductId: ids.B },
            { productName: nome('C'), quantity: 2000, unit: 'KG', forecastSnapshotId: snapshot2Id, forecastProductId: ids.C },
          ],
        },
      },
      include: { items: { orderBy: { id: 'asc' } } },
    });
    quote2RequestId = quote2.id;
    quote2ResponseId = (
      await prisma.quoteResponse.create({
        data: {
          quoteRequestId: quote2RequestId,
          supplierId,
          offeredPrice: 1.7,
          offeredIncoterm: 'FOB',
          paymentTermsDays: 30,
          isWinner: true,
          items: {
            create: [
              { quoteRequestItemId: quote2.items[0]!.id, unitPrice: 1.7, quantity: 3000, totalPrice: 5100 },
              { quoteRequestItemId: quote2.items[1]!.id, unitPrice: 1.7, quantity: 2000, totalPrice: 3400 },
            ],
          },
        },
      })
    ).id;
    for (const [letra, kg] of [['B', 3000], ['C', 2000]] as const) {
      await prisma.forecastPurchaseDecision.create({
        data: { snapshotId: snapshot2Id, productId: ids[letra]!, quantityKg: kg, status: 'cotando', suggestedKg: kg, demandKg: kg, finalKg: kg, finalAt: new Date(), finalQuoteRequestId: quote2RequestId },
      });
    }
  });

  afterAll(async () => {
    if (process.env.RUN_DB_TESTS !== 'true') return;
    const snapshotsDoTeste = { in: [snapshotId, snapshot2Id] };
    const poIds = (await prisma.forecastPurchaseOrder.findMany({ where: { snapshotId: snapshotsDoTeste }, select: { id: true } })).map((p) => p.id);
    await prisma.mailLog.deleteMany({ where: { relatedEntityType: 'forecast_purchase_order', relatedEntityId: { in: poIds.map(String) } } });
    await prisma.forecastPurchaseOrder.deleteMany({ where: { snapshotId: snapshotsDoTeste } });
    await prisma.forecastPurchaseDecision.deleteMany({ where: { snapshotId: snapshotsDoTeste } });
    await prisma.quoteRequest.deleteMany({ where: { requestCode: { contains: U } } });
    await prisma.forecastSnapshot.deleteMany({ where: { createdById: adminId } });
    await prisma.forecastProduct.deleteMany({ where: { name: { contains: U } } });
    await prisma.forecastSource.deleteMany({ where: { name: { contains: U } } });
    await prisma.supplierContact.deleteMany({ where: { supplierId } });
    await prisma.supplier.deleteMany({ where: { id: supplierId } });
    await prisma.auditLog.deleteMany({ where: { performedById: adminId } });
    if (adminId) {
      await prisma.session.deleteMany({ where: { userId: adminId } });
      await prisma.user.delete({ where: { id: adminId } });
    }
    await prisma.$disconnect();
  });

  testDbSkip('cotados-elegiveis lista o item cotado com a vencedora do mesmo fornecedor, quantidade e preco so para exibir', async () => {
    const res = await request(app).get(`${url('/cotados-elegiveis')}?productIds=${ids.W}`).set('Cookie', cookies);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.cotados).toEqual([
      expect.objectContaining({ productId: ids.S, quoteRequestId, quoteResponseId, elegivel: true, quantidade: 5000, preco: 1.5, moeda: 'USD', incoterm: 'FOB' }),
    ]);
  });

  testDbSkip('envia fixo + cotado: UM e-mail, o fixo soma, o cotado NAO soma e a cotacao fica em PO enviada', async () => {
    const k = chave();
    const res = await request(app)
      .post(url(''))
      .set('Cookie', cookies)
      .send({ ...base, chaveEnvio: k, itens: [{ productId: ids.V, quantidadeKg: 20000 }], cotados: [{ productId: ids.S, quoteResponseId }] });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data).toMatchObject({ jaEnviada: false, registro: 'ok', cotados: [{ productId: ids.S, quoteRequestId, registro: 'ok' }] });

    // fixo: uma ForecastPurchaseOrder, soma na Qtd. final; cotado: nenhuma PO propria e Qtd. final intacta
    expect(await prisma.forecastPurchaseOrder.count({ where: { snapshotId, productId: ids.V } })).toBe(1);
    expect(await prisma.forecastPurchaseOrder.count({ where: { snapshotId, productId: ids.S } })).toBe(0);
    expect(Number((await decisao(ids.V!))!.finalKg)).toBe(20000);
    const dCotado = await decisao(ids.S!);
    expect(dCotado!.status).toBe('po');
    expect(Number(dCotado!.finalKg)).toBe(5000);
    expect((await prisma.quoteRequest.findUniqueOrThrow({ where: { id: quoteRequestId } })).purchaseOrderSentAt).not.toBeNull();

    // um e-mail so, com o rastro do vinculo; AuditLog da proposta sem preco
    const [po] = await prisma.forecastPurchaseOrder.findMany({ where: { snapshotId, productId: ids.V } });
    const logs = await prisma.mailLog.findMany({ where: { relatedEntityType: 'forecast_purchase_order', relatedEntityId: String(po!.id) } });
    expect(logs).toHaveLength(1);
    expect(JSON.stringify(logs[0]!.templateVars)).toContain('po-conjunta');
    expect(JSON.stringify(logs[0]!.templateVars)).not.toContain('1.8425');
    const auditoria = await prisma.auditLog.findMany({ where: { entityType: 'quote_response', entityId: String(quoteResponseId), action: 'purchase_order' } });
    expect(auditoria).toHaveLength(1);
    expect(JSON.stringify(auditoria)).toContain('po-conjunta');
    // sem preco: o metadata so tem ids (chaves exatas; nada de regex numerica, que casaria com timestamp)
    expect(Object.keys(auditoria[0]!.metadata as object).sort()).toEqual(['forecastPurchaseOrderIds', 'productIds', 'quoteRequestId', 'via']);
    expect(JSON.stringify(auditoria[0]!.metadata)).not.toContain('1.8425');

    // repetir a mesma chave: 200, nada reenviado nem remarcado
    const repetida = await request(app)
      .post(url(''))
      .set('Cookie', cookies)
      .send({ ...base, chaveEnvio: k, itens: [{ productId: ids.V, quantidadeKg: 20000 }], cotados: [{ productId: ids.S, quoteResponseId }] });
    expect(repetida.status).toBe(200);
    expect(repetida.body.data).toMatchObject({ jaEnviada: true, cotados: [] });
    expect(await prisma.mailLog.count({ where: { relatedEntityType: 'forecast_purchase_order', relatedEntityId: String(po!.id) } })).toBe(1);
    expect(Number((await decisao(ids.V!))!.finalKg)).toBe(20000);
  });

  testDbSkip('depois do envio, o cotado deixa de ser elegivel (cotacao com PO enviada) e uma nova PO conjunta com ele e recusada', async () => {
    const lista = await request(app).get(`${url('/cotados-elegiveis')}?productIds=${ids.W}`).set('Cookie', cookies);
    expect(lista.body.data.cotados).toEqual([expect.objectContaining({ productId: ids.S, elegivel: false, motivo: MENSAGEM_PO_JA_ENVIADA })]);

    const res = await request(app)
      .post(url(''))
      .set('Cookie', cookies)
      .send({ ...base, chaveEnvio: chave(), itens: [{ productId: ids.W, quantidadeKg: 1000 }], cotados: [{ productId: ids.S, quoteResponseId }] });
    expect(res.status).toBe(409);
    expect(await prisma.forecastPurchaseOrder.count({ where: { snapshotId, productId: ids.W } })).toBe(0);
  });

  // Caminho inverso (Comparacao): a proposta vencedora abre a PO e oferece o fixo do mesmo fornecedor; o envio e o MESMO POST.
  const urlProposta = () => `/api/v1/forecast/po-preco-fechado/proposta/${quote2ResponseId}`;
  const urlEnvio2 = () => `/api/v1/forecast/snapshots/${snapshot2Id}/po-preco-fechado`;
  const decisao2 = (productId: number) => prisma.forecastPurchaseDecision.findUnique({ where: { snapshotId_productId: { snapshotId: snapshot2Id, productId } } });

  testDbSkip('proposta vencedora com 2 itens: a consulta devolve o grupo inteiro em cotados e o fixo elegivel do mesmo fornecedor', async () => {
    const res = await request(app).get(urlProposta()).set('Cookie', cookies);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data).toMatchObject({ disponivel: true, motivo: null, snapshotId: snapshot2Id, quinzena: '06-1', outraQuinzena: [] });
    expect(res.body.data.cotados).toEqual([
      { productId: ids.B, productName: nome('B'), quoteResponseId: quote2ResponseId },
      { productId: ids.C, productName: nome('C'), quoteResponseId: quote2ResponseId },
    ]);
    expect(res.body.data.fixos).toEqual([expect.objectContaining({ productId: ids.A, elegivel: true, motivo: null, preco: 1.8425, moeda: 'USD', incoterm: 'CFR' })]);
  });

  testDbSkip('PO conjunta com so 1 dos 2 itens da cotacao: 409 com o nome do outro e nada reservado', async () => {
    const res = await request(app)
      .post(urlEnvio2())
      .set('Cookie', cookies)
      .send({ ...base, chaveEnvio: chave(), itens: [{ productId: ids.A, quantidadeKg: 1000 }], cotados: [{ productId: ids.B, quoteResponseId: quote2ResponseId }] });
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body.message).toContain(nome('C'));
    expect(await prisma.forecastPurchaseOrder.count({ where: { snapshotId: snapshot2Id } })).toBe(0);
    expect((await prisma.quoteRequest.findUniqueOrThrow({ where: { id: quote2RequestId } })).purchaseOrderSentAt).toBeNull();
  });

  testDbSkip('PO conjunta com o grupo inteiro: 201, cotacao em PO enviada, cotados em "po" sem somar Qtd. final e fixo somado', async () => {
    const res = await request(app)
      .post(urlEnvio2())
      .set('Cookie', cookies)
      .send({
        ...base,
        chaveEnvio: chave(),
        itens: [{ productId: ids.A, quantidadeKg: 20000 }],
        cotados: [
          { productId: ids.B, quoteResponseId: quote2ResponseId },
          { productId: ids.C, quoteResponseId: quote2ResponseId },
        ],
      });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data.registro).toBe('ok');
    expect((await prisma.quoteRequest.findUniqueOrThrow({ where: { id: quote2RequestId } })).purchaseOrderSentAt).not.toBeNull();
    for (const [letra, kg] of [['B', 3000], ['C', 2000]] as const) {
      const d = await decisao2(ids[letra]!);
      expect(d!.status).toBe('po');
      expect(Number(d!.finalKg)).toBe(kg);
      expect(await prisma.forecastPurchaseOrder.count({ where: { snapshotId: snapshot2Id, productId: ids[letra]! } })).toBe(0);
    }
    const po = await prisma.forecastPurchaseOrder.findMany({ where: { snapshotId: snapshot2Id, productId: ids.A } });
    expect(po).toHaveLength(1);
    expect(po[0]!.status).toBe('enviada');
    expect(Number((await decisao2(ids.A!))!.finalKg)).toBe(20000);

    // depois do envio a consulta da proposta so mostra o motivo
    const depois = await request(app).get(urlProposta()).set('Cookie', cookies);
    expect(depois.body.data).toMatchObject({ disponivel: false, motivo: MENSAGEM_PO_JA_ENVIADA, cotados: [], fixos: [] });
  });
});
