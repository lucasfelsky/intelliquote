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
  precoFechado: letra === 'S' ? '' : 'X',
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
  });

  afterAll(async () => {
    if (process.env.RUN_DB_TESTS !== 'true') return;
    const poIds = (await prisma.forecastPurchaseOrder.findMany({ where: { snapshotId }, select: { id: true } })).map((p) => p.id);
    await prisma.mailLog.deleteMany({ where: { relatedEntityType: 'forecast_purchase_order', relatedEntityId: { in: poIds.map(String) } } });
    await prisma.forecastPurchaseOrder.deleteMany({ where: { snapshotId } });
    await prisma.forecastPurchaseDecision.deleteMany({ where: { snapshotId } });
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
});
