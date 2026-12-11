import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hashPassword } from '../src/utils/password';

vi.mock('../src/lib/prisma', () => {
  const prisma = {
    user: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
    },
    session: {
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    quoteResponse: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
    quoteResponseItem: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    supplierPortalToken: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    supplier: {
      findUnique: vi.fn(),
    },
    quoteRequest: {
      findUnique: vi.fn(),
    },
    exchangeRate: {
      findFirst: vi.fn(),
    },
    quoteComparison: {},
    creditSupportRequest: {
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      findMany: vi.fn().mockResolvedValue([]),
    },
    // Historico de preco: create/update rodam em transacao e gravam o snapshot.
    quoteResponsePriceSnapshot: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({}),
    },
    $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma)),
  };

  return { prisma };
});

import { Prisma } from '@prisma/client';
import { app } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { AuditLogService } from '../src/services/AuditLogService';

const prismaMock = prisma as unknown as {
  user: {
    findUnique: ReturnType<typeof vi.fn>;
    findFirst: ReturnType<typeof vi.fn>;
  };
  session: {
    create: ReturnType<typeof vi.fn>;
    findUnique: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    updateMany: ReturnType<typeof vi.fn>;
  };
  quoteResponse: {
      create: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
  };
  quoteResponseItem: { findMany: ReturnType<typeof vi.fn> };
  supplierPortalToken: { findMany: ReturnType<typeof vi.fn> };
  creditSupportRequest: { updateMany: ReturnType<typeof vi.fn> };
  exchangeRate: { findFirst: ReturnType<typeof vi.fn> };
};

describe('Quote response routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('bloqueia a definicao manual de proposta vencedora fora da comparacao', async () => {
    const cookies = await loginAs('comprador');

    const response = await request(app)
      .put('/api/v1/quote-responses/55')
      .set('Cookie', cookies)
      .send({
        isWinner: true,
      });

    expect(response.status).toBe(400);
    expect(response.body.message).toContain('endpoint de comparacao');
    expect(prismaMock.quoteResponse.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.quoteResponse.update).not.toHaveBeenCalled();
  });

  it('marca respostas vindas do portal com source=portal na listagem', async () => {
    const cookies = await loginAs('comprador');

    prismaMock.quoteResponse.findMany.mockResolvedValue([
      {
        id: 10,
        quoteRequestId: 1,
        supplierId: 2,
        offeredPrice: '100.00',
        currency: 'USD',
        exchangeRate: '5.00',
        freightCost: '0',
        insuranceCost: '0',
        otherFees: '0',
        importDuty: '0',
        ipi: '0',
        pis: '0',
        cofins: '0',
        totalLandedCost: '500.00',
        offeredIncoterm: 'FOB',
        paymentTermsDays: 30,
        leadTimeDays: 15,
        notes: null,
        submittedAt: new Date(),
        version: 1,
        isWinner: false,
        createdById: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        supplier: { id: 2, name: 'Acme', country: 'BR', status: 'active' },
        quoteRequest: { id: 1, requestCode: 'QR-1', productName: 'X', status: 'open', currency: 'USD' },
      },
    ]);
    prismaMock.supplierPortalToken.findMany.mockResolvedValue([{ responseId: 10 }]);

    const response = await request(app)
      .get('/api/v1/quote-responses')
      .set('Cookie', cookies);

    expect(response.status).toBe(200);
    expect(Array.isArray(response.body)).toBe(true);
    expect(response.body[0].source).toBe('portal');
  });

  // Teste E - criação com itens: offeredPrice = soma dos totalPrice
  it('cria proposta com itens e calcula o offeredPrice como a soma dos totais', async () => {
    const cookies = await loginAs('comprador');
    prismaMock.quoteResponse.create.mockResolvedValue({ id: 101 });
    prismaMock.quoteRequest.findUnique = vi.fn().mockResolvedValue({ id: 1, currency: 'USD', status: 'open' });
    prismaMock.supplier.findUnique = vi.fn().mockResolvedValue({ id: 2, status: 'active', acceptedIncoterms: ['FOB'] });

    const response = await request(app)
      .post('/api/v1/quote-responses')
      .set('Cookie', cookies)
      .send({
        quoteRequestId: 1,
        supplierId: 2,
        currency: 'USD',
        exchangeRate: 5.0,
        offeredIncoterm: 'FOB',
        paymentTermsDays: 30,
        items: [
          { quoteRequestItemId: 11, unitPrice: 2, quantity: 50, totalPrice: 100 },
          { quoteRequestItemId: 12, unitPrice: 5, quantity: 50, totalPrice: 250 }
        ]
      });

    expect(response.status).toBe(201);
    expect(prismaMock.quoteResponse.create).toHaveBeenCalledTimes(1);
    const createData = prismaMock.quoteResponse.create.mock.calls[0][0].data;
    
    // offeredPrice agregado deve ser a soma (100 + 250 = 350)
    expect(Number(createData.offeredPrice)).toBe(350);
    expect(createData.items.create).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ quoteRequestItemId: 11, unitPrice: 2, quantity: 50, totalPrice: 100 }),
        expect.objectContaining({ quoteRequestItemId: 12, unitPrice: 5, quantity: 50, totalPrice: 250 })
      ])
    );
  });

  // Teste F - targetPrice opcional persiste
  it('salva o targetPrice quando preenchido no POST e PUT', async () => {
    const cookies = await loginAs('comprador');
    prismaMock.quoteResponse.create.mockResolvedValue({ id: 102 });
    prismaMock.quoteRequest.findUnique = vi.fn().mockResolvedValue({ id: 1, currency: 'USD', status: 'open' });
    prismaMock.supplier.findUnique = vi.fn().mockResolvedValue({ id: 2, status: 'active', acceptedIncoterms: ['FOB'] });

    // Teste no CREATE
    const resCreate = await request(app)
      .post('/api/v1/quote-responses')
      .set('Cookie', cookies)
      .send({
        quoteRequestId: 1,
        supplierId: 2,
        currency: 'USD',
        exchangeRate: 5.0,
        offeredPrice: 100,
        offeredIncoterm: 'FOB',
        paymentTermsDays: 30,
        targetPrice: 12.50
      });

    expect(resCreate.status).toBe(201);
    const createData = prismaMock.quoteResponse.create.mock.calls[0][0].data;
    expect(Number(createData.targetPrice)).toBe(12.50);

    // Teste sem targetPrice não força valor
    await request(app)
      .post('/api/v1/quote-responses')
      .set('Cookie', cookies)
      .send({
        quoteRequestId: 1,
        supplierId: 2,
        currency: 'USD',
        exchangeRate: 5.0,
        offeredPrice: 100,
        offeredIncoterm: 'FOB',
        paymentTermsDays: 30
      });
    const createDataSemTarget = prismaMock.quoteResponse.create.mock.calls[1][0].data;
    expect(createDataSemTarget.targetPrice).toBeNull();
  });

  // Teste G - resposta sem itens continua funcionando (compatibilidade retroativa)
  it('usa o offeredPrice recebido no body caso não haja itens', async () => {
    const cookies = await loginAs('comprador');
    prismaMock.quoteResponse.create.mockResolvedValue({ id: 103 });
    prismaMock.quoteRequest.findUnique = vi.fn().mockResolvedValue({ id: 1, currency: 'USD', status: 'open' });
    prismaMock.supplier.findUnique = vi.fn().mockResolvedValue({ id: 2, status: 'active', acceptedIncoterms: ['FOB'] });

    const response = await request(app)
      .post('/api/v1/quote-responses')
      .set('Cookie', cookies)
      .send({
        quoteRequestId: 1,
        supplierId: 2,
        currency: 'USD',
        exchangeRate: 5.0,
        offeredPrice: 999.99,
        offeredIncoterm: 'FOB',
        paymentTermsDays: 30
      });

    expect(response.status).toBe(201);
    const createData = prismaMock.quoteResponse.create.mock.calls[0][0].data;
    expect(Number(createData.offeredPrice)).toBe(999.99);
    expect(createData.items).toEqual({ create: [] });
  });

  // R5 - edicao manual preserva/ajusta incotermPrices ao recriar itens
  describe('PUT com items preserva incotermPrices (R5)', () => {
    const previousPrices = [
      { incoterm: 'FOB', unitPrice: '10.00', totalPrice: '100.00' },
      { incoterm: 'CIF', unitPrice: '12.50', totalPrice: '125.00' },
    ];

    function mockExistingResponse() {
      prismaMock.quoteResponse.findUnique.mockResolvedValue({
        id: 55,
        quoteRequestId: 1,
        supplierId: 2,
        offeredPrice: '100.00',
        currency: 'USD',
        exchangeRate: '5.00',
        freightCost: '0',
        insuranceCost: '0',
        otherFees: '0',
        importDuty: '0',
        ipi: '0',
        pis: '0',
        cofins: '0',
        offeredIncoterm: 'FOB',
        quoteRequest: { status: 'open' },
        supplier: { status: 'active', acceptedIncoterms: ['FOB', 'CIF', 'DDP'] },
      });
      prismaMock.quoteResponse.update.mockResolvedValue({ id: 55 });
    }

    async function putItems(
      items: Array<Record<string, unknown>>,
      extra: Record<string, unknown> = {},
    ) {
      const cookies = await loginAs('comprador');
      const response = await request(app)
        .put('/api/v1/quote-responses/55')
        .set('Cookie', cookies)
        .send({ items, ...extra });
      expect(response.status).toBe(200);
      return prismaMock.quoteResponse.update.mock.calls[0][0].data;
    }

    beforeEach(() => {
      mockExistingResponse();
      prismaMock.quoteResponseItem.findMany.mockResolvedValue([
        { quoteRequestItemId: 11, incotermPrices: previousPrices },
      ]);
    });

    it('mantem o array identico quando preco, quantidade e incoterm nao mudam', async () => {
      const data = await putItems([{ quoteRequestItemId: 11, unitPrice: 10, quantity: 10 }]);
      expect(prismaMock.quoteResponseItem.findMany).toHaveBeenCalledWith({
        where: { quoteResponseId: 55, deletedAt: null },
        select: {
          quoteRequestItemId: true,
          unitPrice: true,
          quantity: true,
          isUnavailable: true,
          incotermPrices: true,
          originPort: true,
          isDangerousGood: true,
          targetPrice: true,
        },
      });
      expect(data.items.create[0].incotermPrices).toEqual(previousPrices);
    });

    it('PUT sem isDangerousGood preserva o DG anterior do item; com valor sobrescreve', async () => {
      prismaMock.quoteResponseItem.findMany.mockResolvedValue([
        { quoteRequestItemId: 11, incotermPrices: previousPrices, isDangerousGood: true },
      ]);
      const preserved = await putItems([{ quoteRequestItemId: 11, unitPrice: 10, quantity: 10 }]);
      expect(preserved.items.create[0].isDangerousGood).toBe(true);

      prismaMock.quoteResponse.update.mockClear();
      const cleared = await putItems([
        { quoteRequestItemId: 11, unitPrice: 10, quantity: 10, isDangerousGood: false },
      ]);
      expect(cleared.items.create[0].isDangerousGood).toBe(false);
    });

    it('atualiza o incoterm principal quando o unitPrice muda', async () => {
      const data = await putItems([{ quoteRequestItemId: 11, unitPrice: 11, quantity: 10 }]);
      expect(data.items.create[0].incotermPrices).toEqual([
        { incoterm: 'FOB', unitPrice: '11.00', totalPrice: '110.00' },
        { incoterm: 'CIF', unitPrice: '12.50', totalPrice: '125.00' },
      ]);
    });

    it('recalcula o totalPrice de todas as entradas quando a quantidade muda', async () => {
      const data = await putItems([{ quoteRequestItemId: 11, unitPrice: 10, quantity: 20 }]);
      expect(data.items.create[0].incotermPrices).toEqual([
        { incoterm: 'FOB', unitPrice: '10.00', totalPrice: '200.00' },
        { incoterm: 'CIF', unitPrice: '12.50', totalPrice: '250.00' },
      ]);
    });

    it('ajusta a entrada CIF quando o incoterm principal muda para CIF', async () => {
      const data = await putItems([{ quoteRequestItemId: 11, unitPrice: 13, quantity: 10 }], {
        offeredIncoterm: 'CIF',
      });
      expect(data.items.create[0].incotermPrices).toEqual([
        { incoterm: 'FOB', unitPrice: '10.00', totalPrice: '100.00' },
        { incoterm: 'CIF', unitPrice: '13.00', totalPrice: '130.00' },
      ]);
    });

    it('acrescenta a entrada quando o novo incoterm principal nao estava na lista', async () => {
      const data = await putItems([{ quoteRequestItemId: 11, unitPrice: 15, quantity: 10 }], {
        offeredIncoterm: 'DDP',
      });
      expect(data.items.create[0].incotermPrices).toEqual([
        { incoterm: 'FOB', unitPrice: '10.00', totalPrice: '100.00' },
        { incoterm: 'CIF', unitPrice: '12.50', totalPrice: '125.00' },
        { incoterm: 'DDP', unitPrice: '15.00', totalPrice: '150.00' },
      ]);
    });

    it('nao inventa incotermPrices quando o item anterior era legado (null)', async () => {
      prismaMock.quoteResponseItem.findMany.mockResolvedValue([
        { quoteRequestItemId: 11, incotermPrices: null },
      ]);
      const data = await putItems([{ quoteRequestItemId: 11, unitPrice: 10, quantity: 10 }]);
      expect(Array.isArray(data.items.create[0].incotermPrices)).toBe(false);
    });

    it('nao inventa incotermPrices para item sem historico', async () => {
      const data = await putItems([{ quoteRequestItemId: 12, unitPrice: 10, quantity: 10 }]);
      expect(Array.isArray(data.items.create[0].incotermPrices)).toBe(false);
    });

    it('grava DbNull em todos os itens quando a currency muda (USD -> BRL)', async () => {
      const data = await putItems(
        [
          { quoteRequestItemId: 11, unitPrice: 10, quantity: 10 },
          { quoteRequestItemId: 12, unitPrice: 5, quantity: 2 },
        ],
        { currency: 'BRL' },
      );
      expect(data.items.create).toHaveLength(2);
      for (const created of data.items.create) {
        expect(created.incotermPrices).toBe(Prisma.DbNull);
      }
      expect(data.currency).toBe('BRL');
    });

    it('preserva incotermPrices quando a currency enviada e igual a atual', async () => {
      const data = await putItems([{ quoteRequestItemId: 11, unitPrice: 10, quantity: 10 }], {
        currency: 'USD',
      });
      expect(data.items.create[0].incotermPrices).toEqual(previousPrices);
    });

    it('preserva incotermPrices quando o PUT nao envia currency', async () => {
      const data = await putItems([{ quoteRequestItemId: 11, unitPrice: 10, quantity: 10 }]);
      expect(data.items.create[0].incotermPrices).toEqual(previousPrices);
    });

    describe('porto de origem por item (informativo)', () => {
      beforeEach(() => {
        prismaMock.quoteResponse.update.mockResolvedValue({ id: 55 });
        prismaMock.quoteResponse.findUnique.mockResolvedValue({
          id: 55,
          quoteRequestId: 1,
          supplierId: 2,
          offeredPrice: '100.00',
          currency: 'USD',
          exchangeRate: '5.00',
          freightCost: '0',
          insuranceCost: '0',
          otherFees: '0',
          importDuty: '0',
          ipi: '0',
          pis: '0',
          cofins: '0',
          offeredIncoterm: 'FOB',
          originPort: 'Shanghai',
          quoteRequest: { status: 'open' },
          supplier: { status: 'active', acceptedIncoterms: ['FOB', 'CIF', 'DDP'] },
        });
        prismaMock.quoteResponseItem.findMany.mockResolvedValue([
          { quoteRequestItemId: 11, incotermPrices: previousPrices, originPort: 'Ningbo' },
        ]);
      });

      it('PUT com item sem originPort preserva a origem anterior (Ningbo)', async () => {
        const data = await putItems([{ quoteRequestItemId: 11, unitPrice: 10, quantity: 10 }]);
        expect(data.items.create[0].originPort).toBe('Ningbo');
        expect(data.originPort).toBeUndefined();
      });

      it('PUT com originPort null no item limpa (herda a geral)', async () => {
        const data = await putItems([
          { quoteRequestItemId: 11, unitPrice: 10, quantity: 10, originPort: null },
        ]);
        expect(data.items.create[0].originPort).toBeNull();
      });

      it('PUT com originPort igual a geral grava null no item', async () => {
        const data = await putItems([
          { quoteRequestItemId: 11, unitPrice: 10, quantity: 10, originPort: ' shanghai ' },
        ]);
        expect(data.items.create[0].originPort).toBeNull();
      });

      it('PUT mudando a geral para Ningbo normaliza o item Ningbo preservado para null', async () => {
        const data = await putItems([{ quoteRequestItemId: 11, unitPrice: 10, quantity: 10 }], {
          originPort: 'Ningbo',
        });
        expect(data.originPort).toBe('Ningbo');
        expect(data.items.create[0].originPort).toBeNull();
      });

      it('PUT com currency BRL mantem originPort do item e continua DbNull em incotermPrices', async () => {
        const data = await putItems([{ quoteRequestItemId: 11, unitPrice: 10, quantity: 10 }], {
          currency: 'BRL',
        });
        expect(data.items.create[0].originPort).toBe('Ningbo');
        expect(data.items.create[0].incotermPrices).toBe(Prisma.DbNull);
      });

      it('PUT so com originPort geral incrementa a versao', async () => {
        const cookies = await loginAs('comprador');
        const response = await request(app)
          .put('/api/v1/quote-responses/55')
          .set('Cookie', cookies)
          .send({ originPort: 'Busan' });
        expect(response.status).toBe(200);
        const data = prismaMock.quoteResponse.update.mock.calls[0][0].data;
        expect(data.originPort).toBe('Busan');
        expect(data.version).toEqual({ increment: 1 });
        expect(data.items).toBeUndefined();
      });

      it('PUT com originPort de 121 caracteres retorna 400', async () => {
        const cookies = await loginAs('comprador');
        const response = await request(app)
          .put('/api/v1/quote-responses/55')
          .set('Cookie', cookies)
          .send({ originPort: 'x'.repeat(121) });
        expect(response.status).toBe(400);
      });

      it('POST create normaliza a origem dos itens contra a geral', async () => {
        const cookies = await loginAs('comprador');
        prismaMock.quoteResponse.create.mockResolvedValue({ id: 105 });
        prismaMock.quoteResponse.findUnique.mockResolvedValue(null);
        prismaMock.quoteRequest.findUnique = vi.fn().mockResolvedValue({ id: 1, currency: 'USD', status: 'open' });
        prismaMock.supplier.findUnique = vi.fn().mockResolvedValue({ id: 2, status: 'active', acceptedIncoterms: ['FOB'] });

        const response = await request(app)
          .post('/api/v1/quote-responses')
          .set('Cookie', cookies)
          .send({
            quoteRequestId: 1,
            supplierId: 2,
            currency: 'USD',
            exchangeRate: 5.0,
            offeredIncoterm: 'FOB',
            paymentTermsDays: 30,
            originPort: 'Shanghai',
            items: [
              { quoteRequestItemId: 11, unitPrice: 2, quantity: 50 },
              { quoteRequestItemId: 12, unitPrice: 2, quantity: 50, originPort: 'shanghai' },
              { quoteRequestItemId: 13, unitPrice: 2, quantity: 50, originPort: 'Ningbo' },
            ],
          });

        expect(response.status).toBe(201);
        const createData = prismaMock.quoteResponse.create.mock.calls[0][0].data;
        expect(createData.originPort).toBe('Shanghai');
        expect(
          createData.items.create.map((item: { originPort: string | null }) => item.originPort),
        ).toEqual([null, null, 'Ningbo']);
      });
    });

    it('PUT sem items nao consulta itens anteriores nem recria itens', async () => {
      const cookies = await loginAs('comprador');
      const response = await request(app)
        .put('/api/v1/quote-responses/55')
        .set('Cookie', cookies)
        .send({ notes: 'ajuste' });
      expect(response.status).toBe(200);
      expect(prismaMock.quoteResponseItem.findMany).not.toHaveBeenCalled();
      expect(prismaMock.quoteResponse.update.mock.calls[0][0].data.items).toBeUndefined();
    });

    it('POST create com itens continua sem incotermPrices (NULL)', async () => {
      const cookies = await loginAs('comprador');
      prismaMock.quoteResponse.create.mockResolvedValue({ id: 104 });
      prismaMock.quoteResponse.findUnique.mockResolvedValue(null);
      prismaMock.quoteRequest.findUnique = vi.fn().mockResolvedValue({ id: 1, currency: 'USD', status: 'open' });
      prismaMock.supplier.findUnique = vi.fn().mockResolvedValue({ id: 2, status: 'active', acceptedIncoterms: ['FOB'] });

      const response = await request(app)
        .post('/api/v1/quote-responses')
        .set('Cookie', cookies)
        .send({
          quoteRequestId: 1,
          supplierId: 2,
          currency: 'USD',
          exchangeRate: 5.0,
          offeredIncoterm: 'FOB',
          paymentTermsDays: 30,
          items: [{ quoteRequestItemId: 11, unitPrice: 2, quantity: 50, totalPrice: 100 }],
        });

      expect(response.status).toBe(201);
      const createData = prismaMock.quoteResponse.create.mock.calls[0][0].data;
      expect(Array.isArray(createData.items.create[0].incotermPrices)).toBe(false);
    });
  });
});

describe('Quote response manual - item temporariamente indisponivel', () => {
  const previousPrices = [
    { incoterm: 'FOB', unitPrice: '10.00', totalPrice: '100.00' },
    { incoterm: 'CIF', unitPrice: '12.50', totalPrice: '125.00' },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('POST: item indisponivel grava zeros/DbNull e o total soma so os disponiveis', async () => {
    const cookies = await loginAs('comprador');
    prismaMock.quoteResponse.create.mockResolvedValue({ id: 101 });
    prismaMock.quoteRequest.findUnique = vi.fn().mockResolvedValue({ id: 1, currency: 'USD', status: 'open' });
    prismaMock.supplier.findUnique = vi.fn().mockResolvedValue({ id: 2, status: 'active', acceptedIncoterms: ['FOB'] });

    const response = await request(app)
      .post('/api/v1/quote-responses')
      .set('Cookie', cookies)
      .send({
        quoteRequestId: 1,
        supplierId: 2,
        currency: 'USD',
        exchangeRate: 5,
        offeredIncoterm: 'FOB',
        paymentTermsDays: 30,
        items: [
          { quoteRequestItemId: 11, unitPrice: 2, quantity: 50 },
          // preco/quantidade/lead/origem enviados para item indisponivel sao ignorados
          {
            quoteRequestItemId: 12,
            isUnavailable: true,
            unitPrice: 99,
            quantity: 7,
            leadTimeDays: 9,
            originPort: 'Ningbo',
            notes: 'Sem estoque',
            isDangerousGood: true,
          },
        ],
      });

    expect(response.status).toBe(201);
    const createData = prismaMock.quoteResponse.create.mock.calls[0][0].data;
    expect(Number(createData.offeredPrice)).toBe(100);
    const [available, unavailable] = createData.items.create;
    expect(available).toMatchObject({ quoteRequestItemId: 11, unitPrice: 2, quantity: 50, totalPrice: 100 });
    expect(available.isUnavailable).toBeUndefined();
    expect(unavailable).toEqual({
      quoteRequestItemId: 12,
      unitPrice: 0,
      quantity: 0,
      totalPrice: 0,
      leadTimeDays: null,
      notes: 'Sem estoque',
      originPort: null,
      incotermPrices: Prisma.DbNull,
      isUnavailable: true,
      // DG enviado para item indisponivel e ignorado
      isDangerousGood: false,
    });
    expect(available.isDangerousGood).toBe(false);
  });

  it('POST: item disponivel com isDangerousGood true grava DG', async () => {
    const cookies = await loginAs('comprador');
    prismaMock.quoteResponse.create.mockResolvedValue({ id: 102 });
    prismaMock.quoteRequest.findUnique = vi.fn().mockResolvedValue({ id: 1, currency: 'USD', status: 'open' });
    prismaMock.supplier.findUnique = vi.fn().mockResolvedValue({ id: 2, status: 'active', acceptedIncoterms: ['FOB'] });

    const response = await request(app)
      .post('/api/v1/quote-responses')
      .set('Cookie', cookies)
      .send({
        quoteRequestId: 1,
        supplierId: 2,
        currency: 'USD',
        exchangeRate: 5,
        offeredIncoterm: 'FOB',
        paymentTermsDays: 30,
        items: [{ quoteRequestItemId: 11, unitPrice: 2, quantity: 50, isDangerousGood: true }],
      });

    expect(response.status).toBe(201);
    const [item] = prismaMock.quoteResponse.create.mock.calls[0][0].data.items.create;
    expect(item.isDangerousGood).toBe(true);
  });

  it('POST: item disponivel sem isDangerousGood grava false', async () => {
    const cookies = await loginAs('comprador');
    prismaMock.quoteResponse.create.mockResolvedValue({ id: 103 });
    prismaMock.quoteRequest.findUnique = vi.fn().mockResolvedValue({ id: 1, currency: 'USD', status: 'open' });
    prismaMock.supplier.findUnique = vi.fn().mockResolvedValue({ id: 2, status: 'active', acceptedIncoterms: ['FOB'] });

    const response = await request(app)
      .post('/api/v1/quote-responses')
      .set('Cookie', cookies)
      .send({
        quoteRequestId: 1,
        supplierId: 2,
        currency: 'USD',
        exchangeRate: 5,
        offeredIncoterm: 'FOB',
        paymentTermsDays: 30,
        items: [{ quoteRequestItemId: 11, unitPrice: 2, quantity: 50 }],
      });

    expect(response.status).toBe(201);
    const [item] = prismaMock.quoteResponse.create.mock.calls[0][0].data.items.create;
    expect(item.isDangerousGood).toBe(false);
  });

  it('POST: item disponivel sem unitPrice -> 400', async () => {
    const cookies = await loginAs('comprador');
    prismaMock.quoteRequest.findUnique = vi.fn().mockResolvedValue({ id: 1, currency: 'USD', status: 'open' });
    prismaMock.supplier.findUnique = vi.fn().mockResolvedValue({ id: 2, status: 'active', acceptedIncoterms: ['FOB'] });

    const response = await request(app)
      .post('/api/v1/quote-responses')
      .set('Cookie', cookies)
      .send({
        quoteRequestId: 1,
        supplierId: 2,
        currency: 'USD',
        exchangeRate: 5,
        offeredIncoterm: 'FOB',
        paymentTermsDays: 30,
        items: [{ quoteRequestItemId: 11, quantity: 50 }],
      });

    expect(response.status).toBe(400);
    expect(prismaMock.quoteResponse.create).not.toHaveBeenCalled();
  });

  it('PUT: item indisponivel nao herda incotermPrices/origem e o total soma so os disponiveis', async () => {
    const cookies = await loginAs('comprador');
    prismaMock.quoteResponse.findUnique.mockResolvedValue({
      id: 55,
      quoteRequestId: 1,
      supplierId: 2,
      offeredPrice: '100.00',
      currency: 'USD',
      exchangeRate: '5.00',
      freightCost: '0',
      insuranceCost: '0',
      otherFees: '0',
      importDuty: '0',
      ipi: '0',
      pis: '0',
      cofins: '0',
      offeredIncoterm: 'FOB',
      originPort: 'Shanghai',
      quoteRequest: { status: 'open' },
      supplier: { status: 'active', acceptedIncoterms: ['FOB', 'CIF'] },
    });
    prismaMock.quoteResponse.update.mockResolvedValue({ id: 55 });
    prismaMock.quoteResponseItem.findMany.mockResolvedValue([
      { quoteRequestItemId: 11, incotermPrices: previousPrices, originPort: 'Ningbo' },
      { quoteRequestItemId: 12, incotermPrices: previousPrices, originPort: 'Ningbo' },
    ]);

    const response = await request(app)
      .put('/api/v1/quote-responses/55')
      .set('Cookie', cookies)
      .send({
        items: [
          { quoteRequestItemId: 11, unitPrice: 10, quantity: 10 },
          { quoteRequestItemId: 12, isUnavailable: true },
        ],
      });

    expect(response.status).toBe(200);
    const data = prismaMock.quoteResponse.update.mock.calls[0][0].data;
    expect(Number(data.offeredPrice)).toBe(100);
    expect(data.items.create[0].incotermPrices).toEqual(previousPrices);
    expect(data.items.create[1]).toMatchObject({
      quoteRequestItemId: 12,
      unitPrice: 0,
      quantity: 0,
      totalPrice: 0,
      leadTimeDays: null,
      originPort: null,
      isUnavailable: true,
    });
    expect(data.items.create[1].incotermPrices).toBe(Prisma.DbNull);
  });

  describe('PUT em proposta vencedora (isWinner)', () => {
    const previousItem = {
      quoteRequestItemId: 11,
      unitPrice: '10.00',
      quantity: 10,
      isUnavailable: false,
      incotermPrices: null,
      originPort: null,
      isDangerousGood: false,
      targetPrice: null,
    };

    async function putWinnerRaw(
      body: Record<string, unknown>,
      options: { isWinner?: boolean; previousItems?: Array<Record<string, unknown>>; updateResult?: Record<string, unknown> } = {},
    ) {
      const cookies = await loginAs('comprador');
      prismaMock.quoteResponse.findUnique.mockResolvedValue({
        id: 55,
        quoteRequestId: 1,
        supplierId: 2,
        offeredPrice: '100.00',
        currency: 'USD',
        exchangeRate: '5.00',
        freightCost: '0',
        insuranceCost: '0',
        otherFees: '0',
        importDuty: '0',
        ipi: '0',
        pis: '0',
        cofins: '0',
        offeredIncoterm: 'FOB',
        paymentTermsDays: 30,
        isWinner: options.isWinner ?? true,
        quoteRequest: { status: 'open' },
        supplier: { status: 'active', acceptedIncoterms: ['FOB'] },
      });
      prismaMock.quoteResponse.update.mockResolvedValue(options.updateResult ?? { id: 55 });
      prismaMock.quoteResponseItem.findMany.mockResolvedValue(options.previousItems ?? []);
      const response = await request(app)
        .put('/api/v1/quote-responses/55')
        .set('Cookie', cookies)
        .send(body);
      expect(response.status).toBe(200);
      return { response, data: prismaMock.quoteResponse.update.mock.calls[0][0].data };
    }

    async function putOnWinner(items: Array<Record<string, unknown>>, previousItems: Array<Record<string, unknown>> = []) {
      const { data } = await putWinnerRaw({ items }, { previousItems });
      return data;
    }

    it('item indisponivel no payload zera isWinner (nao pode mais vencer)', async () => {
      const data = await putOnWinner([
        { quoteRequestItemId: 11, unitPrice: 10, quantity: 10 },
        { quoteRequestItemId: 12, isUnavailable: true },
      ]);
      expect(data.isWinner).toBe(false);
      // PR4a: reset simetrico da alternativa via parceiro (Credit Support) desta proposta.
      expect(prismaMock.creditSupportRequest.updateMany).toHaveBeenCalledTimes(1);
      expect(prismaMock.creditSupportRequest.updateMany).toHaveBeenCalledWith({
        where: { quoteResponseId: 55, isWinner: true },
        data: { isWinner: false },
      });
    });

    it('salvar sem mudanca de condicao (mesmo item e preco) nao mexe em isWinner (chave ausente)', async () => {
      const data = await putOnWinner([{ quoteRequestItemId: 11, unitPrice: 10, quantity: 10 }], [previousItem]);
      expect(data.isWinner).toBeUndefined();
      expect(prismaMock.creditSupportRequest.updateMany).not.toHaveBeenCalled();
    });

    describe('editar vencedora desmarca a vencedora quando muda condicao comercial', () => {
      it('unitPrice alterado: grava isWinner=false e AuditLog com winnerCleared', async () => {
        const auditSpy = vi.spyOn(AuditLogService, 'log').mockResolvedValue(undefined);
        const { data } = await putWinnerRaw(
          { items: [{ quoteRequestItemId: 11, unitPrice: 12, quantity: 10 }] },
          { previousItems: [previousItem] },
        );
        expect(data.isWinner).toBe(false);
        const updateAudit = auditSpy.mock.calls.find(([input]) => input.action === 'update');
        expect(updateAudit?.[0].metadata).toMatchObject({ winnerCleared: true });
        auditSpy.mockRestore();
      });

      it('so notes alterado (sem items): isWinner ausente e sem winnerCleared', async () => {
        const auditSpy = vi.spyOn(AuditLogService, 'log').mockResolvedValue(undefined);
        const { data } = await putWinnerRaw({ notes: 'obs nova' });
        expect(data.isWinner).toBeUndefined();
        const updateAudit = auditSpy.mock.calls.find(([input]) => input.action === 'update');
        expect(updateAudit?.[0].metadata).not.toHaveProperty('winnerCleared');
        auditSpy.mockRestore();
      });

      it('resposta NAO vencedora com preco alterado: isWinner ausente', async () => {
        const auditSpy = vi.spyOn(AuditLogService, 'log').mockResolvedValue(undefined);
        const { data } = await putWinnerRaw(
          { items: [{ quoteRequestItemId: 11, unitPrice: 12, quantity: 10 }] },
          { isWinner: false, previousItems: [previousItem] },
        );
        expect(data.isWinner).toBeUndefined();
        const updateAudit = auditSpy.mock.calls.find(([input]) => input.action === 'update');
        expect(updateAudit?.[0].metadata).not.toHaveProperty('winnerCleared');
        auditSpy.mockRestore();
      });

      it('paymentTermsDays alterado sem items: grava isWinner=false', async () => {
        const { data } = await putWinnerRaw({ paymentTermsDays: 60 });
        expect(data.isWinner).toBe(false);
      });

      it('paymentTermsDays igual ao atual nao desmarca', async () => {
        const { data } = await putWinnerRaw({ paymentTermsDays: 30 });
        expect(data.isWinner).toBeUndefined();
      });

      it('items: [] em vencedora com itens anteriores desmarca (consulta os itens anteriores)', async () => {
        const { data } = await putWinnerRaw({ items: [] }, { previousItems: [previousItem] });
        expect(data.isWinner).toBe(false);
        expect(prismaMock.quoteResponseItem.findMany).toHaveBeenCalledTimes(1);
      });

      it('a resposta 200 devolve isWinner:false (contrato usado pelo web)', async () => {
        const { response } = await putWinnerRaw(
          { items: [{ quoteRequestItemId: 11, unitPrice: 12, quantity: 10 }] },
          { previousItems: [previousItem], updateResult: { id: 55, isWinner: false } },
        );
        expect(response.body.isWinner).toBe(false);
      });
    });

    // PR4b (follow-up do review do PR4a): mudar preco/quantidade da origem deixa o encaminhamento
    // vencedor stale -> deixa de ser vencedor; re-salvar igual nao derruba.
    const creditFindMany = (
      prisma as unknown as { creditSupportRequest: { findMany: ReturnType<typeof vi.fn> } }
    ).creditSupportRequest.findMany;

    function creditWinnerRow() {
      return {
        id: 9,
        quoteRequestId: 1,
        quoteResponseId: 55,
        currency: 'USD',
        offeredIncoterm: 'FOB',
        items: [
          {
            quoteRequestItemId: 11,
            quantity: 10,
            originalUnitPrice: new Prisma.Decimal('10'),
            isUnavailable: false,
          },
        ],
      };
    }

    function currentOrigin(unitPrice: number) {
      return {
        id: 55,
        version: 1,
        currency: 'USD',
        offeredIncoterm: 'FOB',
        paymentTermsDays: 30,
        deletedAt: null,
        items: [
          {
            quoteRequestItemId: 11,
            quantity: 10,
            unitPrice: new Prisma.Decimal(unitPrice),
            totalPrice: new Prisma.Decimal(unitPrice * 10),
            deletedAt: null,
            isDangerousGood: false,
            isUnavailable: false,
            quoteRequestItem: {
              productName: 'PI-TPO',
              unit: 'KG',
              quantity: 10,
              itemCode: null,
              deletedAt: null,
              catalogItem: null,
            },
          },
        ],
      };
    }

    it('PR4b: preco do item mudou com parceiro vencedor -> updateMany isWinner:false + clearedCreditWinnerIds no audit', async () => {
      const auditSpy = vi.spyOn(AuditLogService, 'log').mockResolvedValue(undefined);
      creditFindMany.mockResolvedValueOnce([creditWinnerRow()]);
      prismaMock.quoteResponse.findFirst.mockResolvedValueOnce(currentOrigin(12));

      await putOnWinner([{ quoteRequestItemId: 11, unitPrice: 12, quantity: 10 }]);

      expect(prismaMock.creditSupportRequest.updateMany).toHaveBeenCalledTimes(1);
      expect(prismaMock.creditSupportRequest.updateMany).toHaveBeenCalledWith({
        where: { id: { in: [9] }, isWinner: true },
        data: { isWinner: false },
      });
      const updateAudit = auditSpy.mock.calls.find(([input]) => input.action === 'update');
      expect(updateAudit?.[0].metadata).toMatchObject({ clearedCreditWinnerIds: [9] });
      auditSpy.mockRestore();
    });

    it('PR4b: PUT com os mesmos valores nao derruba o vencedor-parceiro (sem updateMany, sem chave no audit)', async () => {
      const auditSpy = vi.spyOn(AuditLogService, 'log').mockResolvedValue(undefined);
      creditFindMany.mockResolvedValueOnce([creditWinnerRow()]);
      prismaMock.quoteResponse.findFirst.mockResolvedValueOnce(currentOrigin(10));

      await putOnWinner([{ quoteRequestItemId: 11, unitPrice: 10, quantity: 10 }]);

      expect(prismaMock.creditSupportRequest.updateMany).not.toHaveBeenCalled();
      const updateAudit = auditSpy.mock.calls.find(([input]) => input.action === 'update');
      expect(updateAudit?.[0].metadata).not.toHaveProperty('clearedCreditWinnerIds');
      auditSpy.mockRestore();
    });

    it('PR4b: sem vencedor-parceiro faz so 1 findMany e nao consulta a origem', async () => {
      creditFindMany.mockResolvedValueOnce([]);

      await putOnWinner([{ quoteRequestItemId: 11, unitPrice: 12, quantity: 10 }]);

      expect(creditFindMany).toHaveBeenCalledTimes(1);
      expect(creditFindMany.mock.calls[0][0].where).toEqual({ quoteResponseId: 55, isWinner: true });
      expect(prismaMock.quoteResponse.findFirst).not.toHaveBeenCalled();
      expect(prismaMock.creditSupportRequest.updateMany).not.toHaveBeenCalled();
    });
  });

  it('PUT: todos os itens indisponiveis -> offeredPrice 0; item disponivel sem unitPrice -> 400', async () => {
    const cookies = await loginAs('comprador');
    prismaMock.quoteResponse.findUnique.mockResolvedValue({
      id: 55,
      quoteRequestId: 1,
      supplierId: 2,
      offeredPrice: '100.00',
      currency: 'USD',
      exchangeRate: '5.00',
      freightCost: '0',
      insuranceCost: '0',
      otherFees: '0',
      importDuty: '0',
      ipi: '0',
      pis: '0',
      cofins: '0',
      offeredIncoterm: 'FOB',
      quoteRequest: { status: 'open' },
      supplier: { status: 'active', acceptedIncoterms: ['FOB'] },
    });
    prismaMock.quoteResponse.update.mockResolvedValue({ id: 55 });
    prismaMock.quoteResponseItem.findMany.mockResolvedValue([]);

    const allUnavailable = await request(app)
      .put('/api/v1/quote-responses/55')
      .set('Cookie', cookies)
      .send({ items: [{ quoteRequestItemId: 11, isUnavailable: true }] });
    expect(allUnavailable.status).toBe(200);
    expect(Number(prismaMock.quoteResponse.update.mock.calls[0][0].data.offeredPrice)).toBe(0);

    prismaMock.quoteResponse.update.mockClear();
    const missingPrice = await request(app)
      .put('/api/v1/quote-responses/55')
      .set('Cookie', cookies)
      .send({ items: [{ quoteRequestItemId: 11, quantity: 5 }] });
    expect(missingPrice.status).toBe(400);
    expect(prismaMock.quoteResponse.update).not.toHaveBeenCalled();
  });
});

describe('câmbio opcional na resposta manual', () => {
  const ptaxRow = {
    currency: 'USD',
    rateToBrl: 5.4,
    referenceDate: new Date(),
    fetchedAt: new Date(),
    source: 'PTAX',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.quoteResponse.findFirst.mockReset();
    prismaMock.quoteResponse.findFirst.mockResolvedValue(null);
    prismaMock.quoteResponse.findUnique.mockReset();
    prismaMock.quoteResponse.create.mockReset();
    prismaMock.quoteResponse.create.mockResolvedValue({ id: 201 });
    prismaMock.quoteResponse.update.mockReset();
    prismaMock.quoteResponse.update.mockResolvedValue({ id: 55 });
    prismaMock.quoteResponseItem.findMany.mockResolvedValue([]);
    prismaMock.exchangeRate.findFirst.mockReset();
    prismaMock.exchangeRate.findFirst.mockResolvedValue(null);
    prismaMock.quoteRequest.findUnique = vi
      .fn()
      .mockResolvedValue({ id: 1, currency: 'USD', status: 'open' });
    prismaMock.supplier.findUnique = vi
      .fn()
      .mockResolvedValue({ id: 2, status: 'active', acceptedIncoterms: ['FOB'] });
  });

  async function postManual(extra: Record<string, unknown>) {
    const cookies = await loginAs('comprador');
    return request(app)
      .post('/api/v1/quote-responses')
      .set('Cookie', cookies)
      .send({
        quoteRequestId: 1,
        supplierId: 2,
        offeredPrice: 100,
        offeredIncoterm: 'FOB',
        paymentTermsDays: 30,
        ...extra,
      });
  }

  async function putManual(body: Record<string, unknown>, existingCurrency: string, existingRate: string) {
    const cookies = await loginAs('comprador');
    prismaMock.quoteResponse.findUnique.mockResolvedValue({
      id: 55,
      quoteRequestId: 1,
      supplierId: 2,
      offeredPrice: '100.00',
      currency: existingCurrency,
      exchangeRate: existingRate,
      freightCost: '0',
      insuranceCost: '0',
      otherFees: '0',
      importDuty: '0',
      ipi: '0',
      pis: '0',
      cofins: '0',
      offeredIncoterm: 'FOB',
      quoteRequest: { status: 'open' },
      supplier: { status: 'active', acceptedIncoterms: ['FOB'] },
    });
    return request(app).put('/api/v1/quote-responses/55').set('Cookie', cookies).send(body);
  }

  it('POST USD sem câmbio usa a PTAX em cache', async () => {
    prismaMock.exchangeRate.findFirst.mockResolvedValue(ptaxRow);

    const response = await postManual({ currency: 'USD' });

    expect(response.status).toBe(201);
    expect(Number(prismaMock.quoteResponse.create.mock.calls[0][0].data.exchangeRate)).toBe(5.4);
  });

  it('POST USD sem câmbio prefere a taxa de outra resposta da cotação à PTAX', async () => {
    prismaMock.quoteResponse.findFirst.mockResolvedValueOnce({ exchangeRate: '5.10' });
    prismaMock.exchangeRate.findFirst.mockResolvedValue(ptaxRow);

    const response = await postManual({ currency: 'USD' });

    expect(response.status).toBe(201);
    expect(Number(prismaMock.quoteResponse.create.mock.calls[0][0].data.exchangeRate)).toBe(5.1);
    expect(prismaMock.exchangeRate.findFirst).not.toHaveBeenCalled();
  });

  it('POST USD com câmbio informado tem prioridade e não consulta PTAX', async () => {
    prismaMock.exchangeRate.findFirst.mockResolvedValue(ptaxRow);

    const response = await postManual({ currency: 'USD', exchangeRate: 6 });

    expect(response.status).toBe(201);
    expect(Number(prismaMock.quoteResponse.create.mock.calls[0][0].data.exchangeRate)).toBe(6);
    expect(prismaMock.exchangeRate.findFirst).not.toHaveBeenCalled();
    expect(prismaMock.quoteResponse.findFirst).not.toHaveBeenCalled();
  });

  it('POST USD sem câmbio e sem fallback -> 400 orientando informar manualmente', async () => {
    const response = await postManual({ currency: 'USD' });

    expect(response.status).toBe(400);
    expect(response.body.message).toContain('Informe o câmbio manualmente');
    expect(prismaMock.quoteResponse.create).not.toHaveBeenCalled();
  });

  it('POST BRL sem câmbio grava 1 sem consultar PTAX', async () => {
    const response = await postManual({ currency: 'BRL' });

    expect(response.status).toBe(201);
    expect(Number(prismaMock.quoteResponse.create.mock.calls[0][0].data.exchangeRate)).toBe(1);
    expect(prismaMock.exchangeRate.findFirst).not.toHaveBeenCalled();
    expect(prismaMock.quoteResponse.findFirst).not.toHaveBeenCalled();
  });

  it('PUT trocando a moeda BRL->USD sem câmbio usa a PTAX (não reaproveita 1)', async () => {
    prismaMock.exchangeRate.findFirst.mockResolvedValue(ptaxRow);

    const response = await putManual({ currency: 'USD' }, 'BRL', '1.00');

    expect(response.status).toBe(200);
    expect(Number(prismaMock.quoteResponse.update.mock.calls[0][0].data.exchangeRate)).toBe(5.4);
  });

  it('PUT sem trocar a moeda e sem câmbio mantém a taxa existente sem consultar PTAX', async () => {
    prismaMock.exchangeRate.findFirst.mockResolvedValue(ptaxRow);

    const response = await putManual({ notes: 'ajuste' }, 'USD', '5.00');

    expect(response.status).toBe(200);
    expect(Number(prismaMock.quoteResponse.update.mock.calls[0][0].data.exchangeRate)).toBe(5);
    expect(prismaMock.exchangeRate.findFirst).not.toHaveBeenCalled();
  });
});

// O login e' limitado por rate limit (por IP): reaproveita o cookie ja obtido por papel.
const cookieCache = new Map<string, string[]>();

async function loginAs(role: 'admin' | 'comprador' | 'gestor' | 'viewer') {
  const passwordHash = await hashPassword('ChangeMe123!');

  prismaMock.user.findUnique.mockResolvedValue({
    id: 1,
    name: `${role} user`,
    email: `${role}@intelliquote.local`,
    passwordHash,
    isActive: true,
    role: {
      name: role,
    },
  });

  prismaMock.user.findFirst.mockResolvedValue({
    id: 1,
    name: `${role} user`,
    email: `${role}@intelliquote.local`,
    isActive: true,
    role: {
      name: role,
    },
  });

  prismaMock.session.create.mockResolvedValue({
    id: 'session-1',
  });

  const cached = cookieCache.get(role);
  if (cached) {
    return cached;
  }

  const loginResponse = await request(app)
    .post('/api/v1/auth/login')
    .send({
      email: `${role}@intelliquote.local`,
      password: 'ChangeMe123!',
    });

  const cookies = loginResponse.headers['set-cookie'];
  if (cookies) {
    cookieCache.set(role, cookies as unknown as string[]);
  }
  return cookies;
}
