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
    supplier: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      delete: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    supplierPortalToken: {
      updateMany: vi.fn(),
    },
    supplierReview: {
      groupBy: vi.fn(),
    },
    itemFamily: {
      findMany: vi.fn(),
    },
    quoteResponse: {
      findFirst: vi.fn(),
    },
    quoteRequest: {},
    quoteComparison: {},
    $transaction: vi.fn(async (cb: (tx: unknown) => unknown) => cb({
      supplierPortalToken: prisma.supplierPortalToken,
      supplier: prisma.supplier,
    })),
  };

  return { prisma };
});

import { app } from '../src/app';
import { prisma } from '../src/lib/prisma';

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
  supplier: {
    findUnique: ReturnType<typeof vi.fn>;
    findFirst: ReturnType<typeof vi.fn>;
    findMany: ReturnType<typeof vi.fn>;
    count: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    updateMany: ReturnType<typeof vi.fn>;
  };
  supplierPortalToken: {
    updateMany: ReturnType<typeof vi.fn>;
  };
  supplierReview: {
    groupBy: ReturnType<typeof vi.fn>;
  };
  itemFamily: {
    findMany: ReturnType<typeof vi.fn>;
  };
  quoteResponse: {
    findFirst: ReturnType<typeof vi.fn>;
  };
};

describe('Supplier routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('bloqueia exclusao de fornecedor com propostas registadas', async () => {
    const cookies = await loginAs('admin');

    prismaMock.supplier.findFirst.mockResolvedValue({
      id: 9,
      name: 'Fornecedor Critico',
      email: 'fornecedor@teste.local',
    });
    prismaMock.quoteResponse.findFirst.mockResolvedValue({
      id: 44,
    });

    const response = await request(app)
      .delete('/api/v1/suppliers/9')
      .set('Cookie', cookies);

    expect(response.status).toBe(400);
    expect(response.body.message).toContain('Inative ou bloqueie');
    expect(prismaMock.supplier.delete).not.toHaveBeenCalled();
  });

  it('permite que comprador tambem delete fornecedores sem propostas', async () => {
    const cookies = await loginAs('comprador');

    prismaMock.supplier.findFirst.mockResolvedValue({
      id: 11,
      name: 'Fornecedor Limpo',
    });
    prismaMock.quoteResponse.findFirst.mockResolvedValue(null);

    const response = await request(app)
      .delete('/api/v1/suppliers/11')
      .set('Cookie', cookies);

    expect(response.status).toBe(200);
    expect(response.body.ok).toBe(true);
  });

  it('bloqueia delete de fornecedor para gestor e viewer', async () => {
    for (const role of ['gestor', 'viewer'] as const) {
      const cookies = await loginAs(role);
      const response = await request(app)
        .delete('/api/v1/suppliers/12')
        .set('Cookie', cookies);
      expect(response.status).toBe(403);
    }
  });

  it('create com familyIds conecta as familias e retorna o vinculo', async () => {
    const cookies = await loginAs('admin');

    prismaMock.supplier.create.mockResolvedValue({
      id: 20,
      name: 'Fornecedor Novo',
      acceptedIncoterms: ['FOB'],
      tags: [],
      families: [
        { id: 1, name: 'Silano' },
        { id: 2, name: 'Resina' },
      ],
    });

    const response = await request(app)
      .post('/api/v1/suppliers')
      .set('Cookie', cookies)
      .send({
        name: 'Fornecedor Novo',
        acceptedIncoterms: ['FOB'],
        familyIds: [1, 2],
      });

    expect(response.status).toBe(201);
    expect(response.body.families).toEqual([
      { id: 1, name: 'Silano' },
      { id: 2, name: 'Resina' },
    ]);
    expect(prismaMock.supplier.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          families: { connect: [{ id: 1 }, { id: 2 }] },
        }),
        include: expect.objectContaining({
          families: expect.objectContaining({ select: { id: true, name: true } }),
        }),
      }),
    );
  });

  it('update com familyIds substitui (set) as familias vinculadas', async () => {
    const cookies = await loginAs('admin');

    prismaMock.supplier.findFirst.mockResolvedValue({
      id: 21,
      name: 'Fornecedor Existente',
    });
    prismaMock.supplier.update.mockResolvedValue({
      id: 21,
      name: 'Fornecedor Existente',
      acceptedIncoterms: ['FOB'],
      tags: [],
      families: [{ id: 3, name: 'Aditivo' }],
    });

    const response = await request(app)
      .put('/api/v1/suppliers/21')
      .set('Cookie', cookies)
      .send({
        familyIds: [3],
      });

    expect(response.status).toBe(200);
    expect(response.body.families).toEqual([{ id: 3, name: 'Aditivo' }]);
    expect(prismaMock.supplier.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 21 },
        data: expect.objectContaining({
          families: { set: [{ id: 3 }] },
        }),
        include: expect.objectContaining({
          families: expect.objectContaining({ select: { id: true, name: true } }),
        }),
      }),
    );
  });

  it('update sem familyIds nao toca no vinculo de familias', async () => {
    const cookies = await loginAs('admin');

    prismaMock.supplier.findFirst.mockResolvedValue({
      id: 22,
      name: 'Fornecedor Sem Mudanca',
    });
    prismaMock.supplier.update.mockResolvedValue({
      id: 22,
      name: 'Fornecedor Sem Mudanca',
      acceptedIncoterms: ['FOB'],
      tags: [],
      families: [{ id: 3, name: 'Aditivo' }],
    });

    const response = await request(app)
      .put('/api/v1/suppliers/22')
      .set('Cookie', cookies)
      .send({
        name: 'Fornecedor Sem Mudanca',
      });

    expect(response.status).toBe(200);
    expect(prismaMock.supplier.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ families: expect.anything() }),
      }),
    );
  });

  // Atencao: o rate limit de login e 20 por janela e este arquivo ja usa ~16 logins.
  // Por isso os casos abaixo compartilham o login (4 logins no bloco, 20 no total).
  describe('documentsNotes (observacoes da documentacao, uso interno)', () => {
    function mockUpdatedDocs(): void {
      prismaMock.supplier.update.mockClear();
      prismaMock.supplier.findFirst.mockResolvedValue({ id: 40, name: 'Fornecedor Docs' });
      prismaMock.supplier.update.mockResolvedValue({
        id: 40,
        name: 'Fornecedor Docs',
        acceptedIncoterms: ['FOB'],
        tags: [],
        families: [],
      });
    }

    it('PUT faz trim so nas pontas, preserva a quebra e grava null para vazio/null', async () => {
      const cookies = await loginAs('comprador');

      mockUpdatedDocs();
      const trimmed = await request(app)
        .put('/api/v1/suppliers/40')
        .set('Cookie', cookies)
        .send({ documentsNotes: '  Pedido COA em 10/12\nCobrar dia 15  ' });
      expect(trimmed.status).toBe(200);
      expect(prismaMock.supplier.update.mock.calls[0]![0].data.documentsNotes).toBe(
        'Pedido COA em 10/12\nCobrar dia 15',
      );

      for (const value of ['   ', null]) {
        mockUpdatedDocs();
        const cleared = await request(app)
          .put('/api/v1/suppliers/40')
          .set('Cookie', cookies)
          .send({ documentsNotes: value });
        expect(cleared.status).toBe(200);
        expect(prismaMock.supplier.update.mock.calls[0]![0].data.documentsNotes).toBeNull();
      }
    });

    it('PUT sem o campo nao apaga, valida o limite de 2000 e getById devolve o campo', async () => {
      const cookies = await loginAs('admin');

      // Modal Editar fornecedor: nao envia documentsNotes -> o campo nao entra no data.
      mockUpdatedDocs();
      const withoutField = await request(app)
        .put('/api/v1/suppliers/40')
        .set('Cookie', cookies)
        .send({ name: 'X' });
      expect(withoutField.status).toBe(200);
      expect(prismaMock.supplier.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.not.objectContaining({ documentsNotes: expect.anything() }),
        }),
      );
      expect(prismaMock.supplier.update.mock.calls[0]![0].data.documentsNotes).toBeUndefined();

      // 2001 caracteres: 400 e nao grava.
      mockUpdatedDocs();
      const tooLong = await request(app)
        .put('/api/v1/suppliers/40')
        .set('Cookie', cookies)
        .send({ documentsNotes: 'a'.repeat(2001) });
      expect(tooLong.status).toBe(400);
      expect(prismaMock.supplier.update).not.toHaveBeenCalled();

      // 2000 caracteres: aceito.
      mockUpdatedDocs();
      const atLimit = await request(app)
        .put('/api/v1/suppliers/40')
        .set('Cookie', cookies)
        .send({ documentsNotes: 'a'.repeat(2000) });
      expect(atLimit.status).toBe(200);
      expect(prismaMock.supplier.update.mock.calls[0]![0].data.documentsNotes).toHaveLength(2000);

      // getById devolve o campo.
      prismaMock.supplier.findFirst.mockResolvedValue({
        id: 40,
        name: 'Fornecedor Docs',
        documentsNotes: 'Pedido COA em 10/12',
        families: [],
      });
      prismaMock.supplierReview.groupBy.mockResolvedValue([]);
      const detail = await request(app)
        .get('/api/v1/suppliers/40')
        .set('Cookie', cookies);
      expect(detail.status).toBe(200);
      expect(detail.body.documentsNotes).toBe('Pedido COA em 10/12');
    });

    it('PUT bloqueia viewer e gestor com 403', async () => {
      for (const role of ['viewer', 'gestor'] as const) {
        const cookies = await loginAs(role);
        const response = await request(app)
          .put('/api/v1/suppliers/40')
          .set('Cookie', cookies)
          .send({ documentsNotes: 'texto' });
        expect(response.status).toBe(403);
      }
      expect(prismaMock.supplier.update).not.toHaveBeenCalled();
    });
  });

  describe('acceptedIncoterms (vazio = todos)', () => {
    const ALL = ['EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP'];

    function mockCreated(): void {
      prismaMock.supplier.create.mockResolvedValue({
        id: 30,
        name: 'Fornecedor Incoterms',
        acceptedIncoterms: ALL,
        tags: [],
        families: [],
      });
    }

    function mockUpdated(): void {
      prismaMock.supplier.findFirst.mockResolvedValue({
        id: 31,
        name: 'Fornecedor Incoterms',
      });
      prismaMock.supplier.update.mockResolvedValue({
        id: 31,
        name: 'Fornecedor Incoterms',
        acceptedIncoterms: ALL,
        tags: [],
        families: [],
      });
    }

    it('POST sem acceptedIncoterms grava os 11 na ordem do enum', async () => {
      const cookies = await loginAs('admin');
      mockCreated();

      const response = await request(app)
        .post('/api/v1/suppliers')
        .set('Cookie', cookies)
        .send({ name: 'Fornecedor Incoterms' });

      expect(response.status).toBe(201);
      const call = prismaMock.supplier.create.mock.calls[0]![0];
      expect(call.data.acceptedIncoterms).toEqual(ALL);
    });

    it('POST com [] grava os 11', async () => {
      const cookies = await loginAs('admin');
      mockCreated();

      const response = await request(app)
        .post('/api/v1/suppliers')
        .set('Cookie', cookies)
        .send({ name: 'Fornecedor Incoterms', acceptedIncoterms: [] });

      expect(response.status).toBe(201);
      const call = prismaMock.supplier.create.mock.calls[0]![0];
      expect(call.data.acceptedIncoterms).toEqual(ALL);
    });

    it('POST com duplicados normaliza (dedup + ordem do enum)', async () => {
      const cookies = await loginAs('admin');
      mockCreated();

      const response = await request(app)
        .post('/api/v1/suppliers')
        .set('Cookie', cookies)
        .send({ name: 'Fornecedor Incoterms', acceptedIncoterms: ['CIF', 'FOB', 'CIF'] });

      expect(response.status).toBe(201);
      const call = prismaMock.supplier.create.mock.calls[0]![0];
      expect(call.data.acceptedIncoterms).toEqual(['FOB', 'CIF']);
    });

    it('POST com incoterm invalido responde 400', async () => {
      const cookies = await loginAs('admin');

      const response = await request(app)
        .post('/api/v1/suppliers')
        .set('Cookie', cookies)
        .send({ name: 'Fornecedor Incoterms', acceptedIncoterms: ['XYZ'] });

      expect(response.status).toBe(400);
      expect(prismaMock.supplier.create).not.toHaveBeenCalled();
    });

    it('PUT com [] grava os 11', async () => {
      const cookies = await loginAs('admin');
      mockUpdated();

      const response = await request(app)
        .put('/api/v1/suppliers/31')
        .set('Cookie', cookies)
        .send({ acceptedIncoterms: [] });

      expect(response.status).toBe(200);
      const call = prismaMock.supplier.update.mock.calls[0]![0];
      expect(call.data.acceptedIncoterms).toEqual(ALL);
    });

    it('PUT sem acceptedIncoterms nao altera o campo', async () => {
      const cookies = await loginAs('admin');
      mockUpdated();

      const response = await request(app)
        .put('/api/v1/suppliers/31')
        .set('Cookie', cookies)
        .send({ name: 'Fornecedor Incoterms' });

      expect(response.status).toBe(200);
      const call = prismaMock.supplier.update.mock.calls[0]![0];
      expect(call.data.acceptedIncoterms).toBeUndefined();
    });

    it('PUT com incoterm invalido responde 400', async () => {
      const cookies = await loginAs('admin');
      mockUpdated();

      const response = await request(app)
        .put('/api/v1/suppliers/31')
        .set('Cookie', cookies)
        .send({ acceptedIncoterms: ['XYZ'] });

      expect(response.status).toBe(400);
      expect(prismaMock.supplier.update).not.toHaveBeenCalled();
    });
  });

  it('getById retorna families no shape enxuto', async () => {
    const cookies = await loginAs('admin');

    prismaMock.supplier.findFirst.mockResolvedValue({
      id: 23,
      name: 'Fornecedor Consultado',
      families: [{ id: 4, name: 'Monomero' }],
    });
    prismaMock.supplierReview.groupBy.mockResolvedValue([]);

    const response = await request(app)
      .get('/api/v1/suppliers/23')
      .set('Cookie', cookies);

    expect(response.status).toBe(200);
    expect(response.body.families).toEqual([{ id: 4, name: 'Monomero' }]);
    expect(prismaMock.supplier.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          families: expect.objectContaining({ select: { id: true, name: true } }),
        }),
      }),
    );
  });

  it('getAll (sem query de listagem) retorna families em cada fornecedor', async () => {
    const cookies = await loginAs('admin');

    prismaMock.supplier.findMany.mockResolvedValue([
      { id: 24, name: 'Fornecedor A', families: [{ id: 5, name: 'Fotoiniciador' }] },
    ]);
    prismaMock.supplierReview.groupBy.mockResolvedValue([]);

    const response = await request(app)
      .get('/api/v1/suppliers')
      .set('Cookie', cookies);

    expect(response.status).toBe(200);
    expect(response.body[0].families).toEqual([{ id: 5, name: 'Fotoiniciador' }]);
    expect(prismaMock.supplier.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          families: expect.objectContaining({ select: { id: true, name: true } }),
        }),
      }),
    );
  });
});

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

  const loginResponse = await request(app)
    .post('/api/v1/auth/login')
    .send({
      email: `${role}@intelliquote.local`,
      password: 'ChangeMe123!',
    });

  return loginResponse.headers['set-cookie'];
}
