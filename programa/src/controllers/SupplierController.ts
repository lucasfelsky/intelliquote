import { Request, Response } from 'express';
import { Incoterm, Prisma, SupplierStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { AuditLogService } from '../services/AuditLogService';
import { supplierCreateSchema, supplierUpdateSchema } from '../validators/domain';
import {
  buildPaginatedResponse,
  handleControllerError,
  hasListQuery,
  parseId,
  parseOptionalQueryString,
  parsePagination,
} from '../utils/http';

// Fornecedor <-> ItemFamily (m2m implicito): shape enxuto reutilizado em
// create/update/getAll/getById para nao perder `families` no JSON de resposta.
const supplierFamiliesInclude = {
  families: {
    select: { id: true, name: true },
    orderBy: { name: 'asc' as const },
  },
} satisfies Prisma.SupplierInclude;

export class SupplierController {
  static async create(req: Request, res: Response): Promise<Response> {
    try {
      const parsedBody = supplierCreateSchema.safeParse(req.body);

      if (!parsedBody.success) {
        return res.status(400).json({
          message: 'Informe name e dados operacionais validos para o fornecedor.',
        });
      }

      const payload = parsedBody.data;

      const supplier = await prisma.supplier.create({
        data: {
          name: payload.name,
          website: payload.website ?? null,
          status: payload.status ?? SupplierStatus.active,
          country: payload.country ?? null,
          notes: payload.notes ?? null,
          paymentTermsDays: payload.paymentTermsDays ?? 30,
          createdById: req.user?.id ?? null,
          acceptedIncoterms: payload.acceptedIncoterms as Incoterm[],
          tags: payload.tags ?? [],
          ...(payload.familyIds !== undefined
            ? { families: { connect: payload.familyIds.map((id) => ({ id })) } }
            : {}),
        },
        include: supplierFamiliesInclude,
      });

      await AuditLogService.log({
        entityType: 'supplier',
        entityId: supplier.id,
        action: 'create',
        performedById: req.user?.id ?? null,
        afterData: supplier,
      });

      return res.status(201).json(supplier);
    } catch (error) {
      const handled = handleControllerError(error);
      return res.status(handled.status).json({ message: handled.message });
    }
  }

  static async getAll(req: Request, res: Response): Promise<Response> {
    try {
      const where = buildSupplierWhere(req);
      const orderBy = { name: 'asc' } as const;

      if (!hasListQuery(req)) {
        const suppliers = await prisma.supplier.findMany({
          where,
          orderBy,
          include: supplierFamiliesInclude,
        });

        return res.status(200).json(await withReviewStats(suppliers));
      }

      const pagination = parsePagination(req);
      const [suppliers, totalItems] = await prisma.$transaction([
        prisma.supplier.findMany({
          where,
          orderBy,
          skip: pagination.skip,
          take: pagination.take,
          include: supplierFamiliesInclude,
        }),
        prisma.supplier.count({ where }),
      ]);

      return res
        .status(200)
        .json(buildPaginatedResponse(await withReviewStats(suppliers), totalItems, pagination));
    } catch (error) {
      const handled = handleControllerError(error);
      return res.status(handled.status).json({ message: handled.message });
    }
  }

  static async getById(req: Request, res: Response): Promise<Response> {
    try {
      const id = parseId(req.params.id);

      if (!id) {
        return res.status(400).json({
          message: 'ID do fornecedor invalido.',
        });
      }

      const supplier = await prisma.supplier.findFirst({
        where: { id, deletedAt: null },
        include: supplierFamiliesInclude,
      });

      if (!supplier) {
        return res.status(404).json({
          message: 'Fornecedor nao encontrado.',
        });
      }

      const [withStats] = await withReviewStats([supplier]);
      return res.status(200).json(withStats);
    } catch (error) {
      const handled = handleControllerError(error);
      return res.status(handled.status).json({ message: handled.message });
    }
  }

  static async update(req: Request, res: Response): Promise<Response> {
    try {
      const id = parseId(req.params.id);

      if (!id) {
        return res.status(400).json({
          message: 'ID do fornecedor invalido.',
        });
      }

      const parsedBody = supplierUpdateSchema.safeParse(req.body);

      if (!parsedBody.success) {
        return res.status(400).json({
          message: 'Os dados operacionais enviados para o fornecedor sao invalidos.',
        });
      }

      const payload = parsedBody.data;

      const existingSupplier = await prisma.supplier.findFirst({
        where: { id, deletedAt: null },
      });

      if (!existingSupplier) {
        return res.status(404).json({
          message: 'Fornecedor nao encontrado.',
        });
      }

      const supplier = await prisma.supplier.update({
        where: { id },
        data: {
          name: payload.name,
          website: payload.website,
          status: payload.status as SupplierStatus | undefined,
          country: payload.country,
          notes: payload.notes,
          documentsNotes: payload.documentsNotes,
          paymentTermsDays: payload.paymentTermsDays,
          acceptedIncoterms: payload.acceptedIncoterms as Incoterm[] | undefined,
          tags: payload.tags,
          ...(payload.familyIds !== undefined
            ? { families: { set: payload.familyIds.map((id) => ({ id })) } }
            : {}),
        },
        include: supplierFamiliesInclude,
      });

      await AuditLogService.log({
        entityType: 'supplier',
        entityId: supplier.id,
        action: 'update',
        performedById: req.user?.id ?? null,
        beforeData: existingSupplier,
        afterData: supplier,
      });

      return res.status(200).json(supplier);
    } catch (error) {
      const handled = handleControllerError(error);
      return res.status(handled.status).json({ message: handled.message });
    }
  }

  static async delete(req: Request, res: Response): Promise<Response> {
    try {
      const id = parseId(req.params.id);

      if (!id) {
        return res.status(400).json({
          message: 'ID do fornecedor invalido.',
        });
      }

      const existingSupplier = await prisma.supplier.findFirst({
        where: { id, deletedAt: null },
      });

      if (!existingSupplier) {
        return res.status(404).json({
          message: 'Fornecedor nao encontrado.',
        });
      }

      const linkedQuoteResponse = await prisma.quoteResponse.findFirst({
        where: { supplierId: id, deletedAt: null },
        select: {
          id: true,
        },
      });

      if (linkedQuoteResponse) {
        return res.status(400).json({
          message:
            'Nao e permitido apagar um fornecedor com propostas registadas ou historico operacional. Inative ou bloqueie o fornecedor em vez de o apagar.',
        });
      }

      const deletedAt = new Date();
      await prisma.$transaction(async (tx) => {
        // Marca respostas arquivadas (ja removidas via cascade de cotacao)
        // como tambem inativadas do lado do fornecedor para consistencia.
        await tx.supplierPortalToken.updateMany({
          where: { supplierId: id, revokedAt: null },
          data: { revokedAt: deletedAt },
        });

        await tx.supplier.update({
          where: { id },
          data: {
            deletedAt,
            status: SupplierStatus.inactive,
          },
        });
      });

      await AuditLogService.log({
        entityType: 'supplier',
        entityId: existingSupplier.id,
        action: 'soft_delete',
        performedById: req.user?.id ?? null,
        beforeData: existingSupplier,
        afterData: { deletedAt, status: SupplierStatus.inactive },
      });

      return res.status(200).json({ ok: true, id, deletedAt });
    } catch (error) {
      const handled = handleControllerError(error);
      return res.status(handled.status).json({ message: handled.message });
    }
  }
}

// F12 (backlog 2026-07-12): anexa estatisticas de avaliacao a cada fornecedor
// (media por dimensao + media geral + contagem), computadas na leitura via
// groupBy — nao persistidas. `avgRating` e' a media das 3 dimensoes; null
// quando o fornecedor ainda nao tem review.
type SupplierWithReviewStats<T> = T & {
  reviewStats: {
    count: number;
    avgPrice: number | null;
    avgLeadTime: number | null;
    avgQuality: number | null;
    avgRating: number | null;
  };
};

function round2(value: number): number {
  return Number(value.toFixed(2));
}

async function withReviewStats<T extends { id: number }>(
  suppliers: T[],
): Promise<SupplierWithReviewStats<T>[]> {
  const ids = suppliers.map((supplier) => supplier.id);

  const grouped = ids.length
    ? await prisma.supplierReview.groupBy({
        by: ['supplierId'],
        where: { supplierId: { in: ids } },
        _avg: { priceRating: true, leadTimeRating: true, qualityRating: true },
        _count: { _all: true },
      })
    : [];

  const bySupplier = new Map(grouped.map((entry) => [entry.supplierId, entry]));

  return suppliers.map((supplier) => {
    const entry = bySupplier.get(supplier.id);

    if (!entry || entry._count._all === 0) {
      return {
        ...supplier,
        reviewStats: {
          count: 0,
          avgPrice: null,
          avgLeadTime: null,
          avgQuality: null,
          avgRating: null,
        },
      } as SupplierWithReviewStats<T>;
    }

    const avgPrice = entry._avg.priceRating ?? 0;
    const avgLeadTime = entry._avg.leadTimeRating ?? 0;
    const avgQuality = entry._avg.qualityRating ?? 0;

    return {
      ...supplier,
      reviewStats: {
        count: entry._count._all,
        avgPrice: round2(avgPrice),
        avgLeadTime: round2(avgLeadTime),
        avgQuality: round2(avgQuality),
        avgRating: round2((avgPrice + avgLeadTime + avgQuality) / 3),
      },
    } as SupplierWithReviewStats<T>;
  });
}

function buildSupplierWhere(req: Request): Prisma.SupplierWhereInput {
  const search = parseOptionalQueryString(req.query.search);
  const status = parseOptionalQueryString(req.query.status);
  const includeDeleted = parseOptionalQueryString(req.query.includeDeleted) === 'true';
  const where: Prisma.SupplierWhereInput = {};

  if (!includeDeleted) {
    where.deletedAt = null;
  }

  if (search) {
    where.OR = [
      { name: { contains: search, mode: 'insensitive' } },
      { country: { contains: search, mode: 'insensitive' } },
    ];
  }

  if (status && status !== 'all') {
    where.status = status as SupplierStatus;
  }

  return where;
}
