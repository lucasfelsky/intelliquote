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
    quoteResponsePriceSnapshot: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({}),
    },
    $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma)),
  };

  return { prisma };
});

import { app } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { AuditLogService } from '../src/services/AuditLogService';

const prismaMock = prisma as unknown as {
  user: {
    findUnique: ReturnType<typeof vi.fn>;
    findFirst: ReturnType<typeof vi.fn>;
  };
  session: { create: ReturnType<typeof vi.fn> };
  quoteResponse: {
    findUnique: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  quoteResponseItem: { findMany: ReturnType<typeof vi.fn> };
  $transaction: ReturnType<typeof vi.fn>;
};

const PO_SENT_MESSAGE =
  'A Ordem de Compra desta cotação já foi enviada; a proposta não pode mais ser alterada.';

function existingResponse(quoteRequest: Record<string, unknown>, currency = 'USD') {
  return {
    id: 55,
    quoteRequestId: 1,
    supplierId: 2,
    offeredPrice: '100.00',
    currency,
    exchangeRate: '5.00',
    freightCost: '0',
    insuranceCost: '0',
    otherFees: '0',
    importDuty: '0',
    ipi: '0',
    pis: '0',
    cofins: '0',
    offeredIncoterm: 'FOB',
    quoteRequest,
    supplier: { status: 'active', acceptedIncoterms: ['FOB'] },
  };
}

describe('PUT /quote-responses/:id - bloqueio por Ordem de Compra enviada', () => {
  let auditSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.quoteResponse.findUnique.mockReset();
    prismaMock.quoteResponse.update.mockReset();
    prismaMock.quoteResponse.update.mockResolvedValue({ id: 55 });
    prismaMock.quoteResponseItem.findMany.mockReset();
    prismaMock.quoteResponseItem.findMany.mockResolvedValue([]);
    auditSpy = vi.spyOn(AuditLogService, 'log').mockResolvedValue(undefined);
  });

  async function put(body: Record<string, unknown>) {
    const cookies = await loginAs('comprador');
    return request(app).put('/api/v1/quote-responses/55').set('Cookie', cookies).send(body);
  }

  it('recusa com 400 quando a cotação tem PO enviada', async () => {
    prismaMock.quoteResponse.findUnique.mockResolvedValue(
      existingResponse({ status: 'open', purchaseOrderSentAt: new Date('2026-01-10T12:00:00Z') }),
    );

    const response = await put({ notes: 'ajuste' });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe(PO_SENT_MESSAGE);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(prismaMock.quoteResponse.update).not.toHaveBeenCalled();
    expect(auditSpy).not.toHaveBeenCalled();
  });

  it('vencedora com PO enviada: 400 com a mensagem da PO e sem update (nada é desmarcado)', async () => {
    prismaMock.quoteResponse.findUnique.mockResolvedValue({
      ...existingResponse({ status: 'open', purchaseOrderSentAt: new Date('2026-01-10T12:00:00Z') }),
      isWinner: true,
    });

    const response = await put({ offeredPrice: 150 });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe(PO_SENT_MESSAGE);
    expect(prismaMock.quoteResponse.update).not.toHaveBeenCalled();
    expect(auditSpy).not.toHaveBeenCalled();
  });

  it('permite editar quando a PO não foi enviada (purchaseOrderSentAt null)', async () => {
    prismaMock.quoteResponse.findUnique.mockResolvedValue(
      existingResponse({ status: 'open', purchaseOrderSentAt: null }),
    );

    const response = await put({ notes: 'ajuste' });

    expect(response.status).toBe(200);
    expect(prismaMock.quoteResponse.update).toHaveBeenCalledTimes(1);
  });

  it('cotação fechada com PO enviada mantém a mensagem de cotação fechada', async () => {
    prismaMock.quoteResponse.findUnique.mockResolvedValue(
      existingResponse({ status: 'closed', purchaseOrderSentAt: new Date('2026-01-10T12:00:00Z') }),
    );

    const response = await put({ notes: 'ajuste' });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Reabra a cotacao antes de alterar propostas.');
    expect(prismaMock.quoteResponse.update).not.toHaveBeenCalled();
  });

  describe('preservação do targetPrice por item', () => {
    beforeEach(() => {
      prismaMock.quoteResponseItem.findMany.mockResolvedValue([
        {
          quoteRequestItemId: 11,
          incotermPrices: null,
          originPort: null,
          isDangerousGood: false,
          targetPrice: '9.50',
        },
      ]);
    });

    it('item recriado na mesma moeda mantém o targetPrice anterior', async () => {
      prismaMock.quoteResponse.findUnique.mockResolvedValue(
        existingResponse({ status: 'open', purchaseOrderSentAt: null }),
      );

      const response = await put({
        items: [{ quoteRequestItemId: 11, unitPrice: 10, quantity: 10 }],
      });

      expect(response.status).toBe(200);
      const data = prismaMock.quoteResponse.update.mock.calls[0][0].data;
      expect(data.items.create[0].targetPrice).toBe('9.50');
    });

    it('item recriado com moeda trocada (USD para BRL) zera o targetPrice', async () => {
      prismaMock.quoteResponse.findUnique.mockResolvedValue(
        existingResponse({ status: 'open', purchaseOrderSentAt: null }, 'USD'),
      );

      const response = await put({
        currency: 'BRL',
        items: [{ quoteRequestItemId: 11, unitPrice: 10, quantity: 10 }],
      });

      expect(response.status).toBe(200);
      const data = prismaMock.quoteResponse.update.mock.calls[0][0].data;
      expect(data.items.create[0].targetPrice).toBeNull();
    });
  });
});

const cookieCache = new Map<string, string[]>();

async function loginAs(role: 'admin' | 'comprador' | 'gestor' | 'viewer') {
  const passwordHash = await hashPassword('ChangeMe123!');

  prismaMock.user.findUnique.mockResolvedValue({
    id: 1,
    name: `${role} user`,
    email: `${role}@intelliquote.local`,
    passwordHash,
    isActive: true,
    role: { name: role },
  });

  prismaMock.user.findFirst.mockResolvedValue({
    id: 1,
    name: `${role} user`,
    email: `${role}@intelliquote.local`,
    isActive: true,
    role: { name: role },
  });

  prismaMock.session.create.mockResolvedValue({ id: 'session-1' });

  const cached = cookieCache.get(role);
  if (cached) {
    return cached;
  }

  const loginResponse = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: `${role}@intelliquote.local`, password: 'ChangeMe123!' });

  const cookies = loginResponse.headers['set-cookie'];
  if (cookies) {
    cookieCache.set(role, cookies as unknown as string[]);
  }
  return cookies;
}
