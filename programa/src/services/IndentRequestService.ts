import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { cleanProposedName, normalizeItemNameKey } from '../utils/commercialItemName';
import { buildPaginatedResponse, HttpError } from '../utils/http';
import { formatProcessNumber } from '../utils/indentProcessNumber';
import { businessDaysSince } from '../utils/indentQueue';
import { computeQuoteTotal, effectiveQuantityKg, formatQuoteRef } from '../utils/indentQuote';
import { todayKeyInSaoPaulo } from '../utils/supplierDocumentDates';
import type { NoteItemsInput } from '../validators/indentPipedrive';
import type {
  IndentConfirmItemsInput,
  IndentRequestCreateInput,
  IndentRequestListQuery,
} from '../validators/indentRequest';
import { AuditLogService } from './AuditLogService';
import { IndentIntegrationConfigService } from './IndentIntegrationConfigService';
import { lockDeal } from './IndentPipedriveSyncService';

const ENTITY_TYPE = 'indent_request';

// Ate 3 repeticoes depois da 1a tentativa (4 no total) quando o numero ou o nome do produto colidem.
const MAX_CREATE_ATTEMPTS = 4;

export interface IndentActor {
  id: number;
  name: string;
}

const detailInclude = {
  client: {
    select: {
      id: true,
      name: true,
      cnpj: true,
      city: true,
      pipedriveOrgId: true,
      supplierRuleMode: true,
      ruleReason: true,
      supplierRules: {
        select: { supplierId: true, supplier: { select: { name: true } } },
        orderBy: { supplier: { name: 'asc' as const } },
      },
    },
  },
  items: {
    orderBy: { position: 'asc' as const },
    include: { product: { select: { id: true, name: true, cas: true, origin: true } } },
  },
  // PR 5 (Pipedrive): revisao do negocio e fila de vinculo (uma pendencia ABERTA por solicitacao).
  pipedriveDeals: { select: { currentRevision: true }, orderBy: { id: 'asc' as const }, take: 1 },
  pendingOrgs: {
    where: { status: 'OPEN' as const },
    select: { id: true, candidates: true },
    orderBy: { id: 'asc' as const },
    take: 1,
  },
  quotes: {
    orderBy: { id: 'asc' as const },
    select: {
      id: true,
      status: true,
      revision: true,
      exceptionReason: true,
      exceptionByName: true,
      exceptionAt: true,
      currency: true,
      supplier: { select: { id: true, name: true } },
      items: { select: { cfrPricePerKg: true, quantityKg: true, requestItem: { select: { quantityKg: true } } } },
    },
  },
} satisfies Prisma.IndentRequestInclude;

type DetailRow = Prisma.IndentRequestGetPayload<{ include: typeof detailInclude }>;

const listInclude = {
  client: { select: { id: true, name: true, city: true, supplierRuleMode: true } },
  items: {
    orderBy: { position: 'asc' as const },
    select: { description: true, quantityKg: true, product: { select: { name: true } } },
  },
  quotes: { select: { status: true } },
} satisfies Prisma.IndentRequestInclude;

type ListRow = Prisma.IndentRequestGetPayload<{ include: typeof listInclude }>;

const ANSWERED_QUOTE_STATUSES = ['RESPONDIDA', 'ACEITA', 'RECUSADA'];

// "Na fila ha": so NOVA (inclui cliente pendente) e COTACAO; demais status nao contam.
function queueDaysFor(row: { status: string; stageEnteredAt: Date }, now: Date): number | null {
  if (row.status !== 'NOVA' && row.status !== 'COTACAO') {
    return null;
  }
  return businessDaysSince(row.stageEnteredAt, now);
}

function toNumber(value: unknown): number {
  return Number(String(value));
}

function serializeDetail(row: DetailRow, now: Date, slaBusinessDays: number) {
  const pendingOrg = row.pendingOrgs[0];

  return {
    id: row.id,
    processNumber: row.processNumber,
    origin: row.origin,
    pipedriveDealId: row.pipedriveDealId,
    dealTitle: row.dealTitle,
    dealType: row.dealType,
    rawNote: row.rawNote,
    ownerName: row.ownerName,
    createdByName: row.createdByName,
    status: row.status,
    clientPending: row.clientId === null,
    createdAt: row.createdAt,
    stageEnteredAt: row.stageEnteredAt,
    queueBusinessDays: queueDaysFor(row, now),
    slaBusinessDays,
    referenceAlert: row.referenceAlert,
    currentRevision: row.pipedriveDeals[0]?.currentRevision ?? null,
    revisionAlertAt: row.revisionAlertAt,
    noteChangedAt: row.noteChangedAt,
    noteIncoterm: row.noteIncoterm,
    noteDestination: row.noteDestination,
    noteSupplierHint: row.noteSupplierHint,
    pendingOrg: pendingOrg ? { id: pendingOrg.id, candidates: pendingOrg.candidates } : null,
    client: row.client
      ? {
          id: row.client.id,
          name: row.client.name,
          cnpj: row.client.cnpj,
          city: row.client.city,
          pipedriveOrgId: row.client.pipedriveOrgId,
          supplierRuleMode: row.client.supplierRuleMode,
          ruleReason: row.client.ruleReason,
          supplierRules: row.client.supplierRules.map((rule) => ({
            supplierId: rule.supplierId,
            name: rule.supplier.name,
          })),
        }
      : null,
    items: row.items.map((item) => ({
      id: item.id,
      position: item.position,
      description: item.description,
      name: item.product?.name ?? item.description,
      quantityKg: toNumber(item.quantityKg),
      confirmed: item.confirmed,
      source: item.source,
      noteLine: item.noteLine,
      productId: item.productId,
      product: item.product
        ? { id: item.product.id, name: item.product.name, cas: item.product.cas, origin: item.product.origin }
        : null,
      isFree: item.productId === null || item.product?.origin === 'LIVRE',
    })),
    quotes: row.quotes.map((quote) => ({
      id: quote.id,
      ref: formatQuoteRef(row.processNumber, quote.revision),
      status: quote.status,
      revision: quote.revision,
      currency: quote.currency,
      total: computeQuoteTotal(
        quote.items.map((item) => ({ quantityKg: effectiveQuantityKg(item), cfrPricePerKg: item.cfrPricePerKg })),
      ),
      supplier: { id: quote.supplier.id, name: quote.supplier.name },
      exception: quote.exceptionReason
        ? { reason: quote.exceptionReason, byName: quote.exceptionByName, at: quote.exceptionAt }
        : null,
    })),
  };
}

function serializeListRow(row: ListRow, now: Date) {
  const first = row.items[0];
  // Cotacao REVISADA foi substituida pela revisao: nao conta no total nem nas respondidas.
  const current = row.quotes.filter((quote) => quote.status !== 'REVISADA');
  const answered = current.filter((quote) => ANSWERED_QUOTE_STATUSES.includes(quote.status)).length;

  return {
    id: row.id,
    processNumber: row.processNumber,
    referencePending: row.processNumber === null,
    createdAt: row.createdAt,
    origin: row.origin,
    pipedriveDealId: row.pipedriveDealId,
    ownerName: row.ownerName,
    status: row.status,
    clientPending: row.clientId === null,
    client: row.client
      ? {
          id: row.client.id,
          name: row.client.name,
          city: row.client.city,
          supplierRuleMode: row.client.supplierRuleMode,
        }
      : null,
    itemsSummary: {
      firstName: first ? (first.product?.name ?? first.description) : null,
      count: row.items.length,
      totalKg: row.items.reduce((sum, item) => sum + toNumber(item.quantityKg), 0),
    },
    quotes: { total: current.length, answered },
    queueBusinessDays: queueDaysFor(row, now),
  };
}

function uniqueTargetText(error: unknown): string | null {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
    return null;
  }

  const target = (error.meta as { target?: unknown } | undefined)?.target;
  if (Array.isArray(target)) {
    return target.join(',');
  }
  return typeof target === 'string' ? target : '';
}

// Colisao de numero (concorrencia ou numero gravado por fora) ou de nameKey de item livre criado em paralelo:
// refazer a transacao inteira resolve os dois (o Postgres aborta a transacao no erro).
function isRetryableCreateConflict(error: unknown): boolean {
  const target = uniqueTargetText(error);
  return target !== null && /processNumber|processSeq|processYear|nameKey/.test(target);
}

function monthStartInSaoPaulo(now: Date): Date {
  // O Brasil nao tem horario de verao desde 2019: BRT = UTC-3 o ano todo.
  return new Date(`${todayKeyInSaoPaulo(now).slice(0, 7)}-01T00:00:00-03:00`);
}

const FILTER_WHERE: Record<IndentRequestListQuery['filter'], Prisma.IndentRequestWhereInput> = {
  todas: {},
  pipedrive: { origin: 'PIPEDRIVE' },
  iq: { origin: 'IQ_INDENT' },
  nova: { status: 'NOVA', clientId: { not: null } },
  pendente: { clientId: null },
};

export class IndentRequestService {
  static async list(query: IndentRequestListQuery, now: Date = new Date()) {
    const where: Prisma.IndentRequestWhereInput = {
      ...FILTER_WHERE[query.filter],
      ...(query.q
        ? {
            OR: [
              { processNumber: { contains: query.q, mode: 'insensitive' } },
              { client: { name: { contains: query.q, mode: 'insensitive' } } },
              { items: { some: { description: { contains: query.q, mode: 'insensitive' } } } },
              { items: { some: { product: { name: { contains: query.q, mode: 'insensitive' } } } } },
            ],
          }
        : {}),
    };
    const pagination = {
      page: query.page,
      pageSize: query.pageSize,
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    };

    const [rows, total, todas, pipedrive, iq, nova, pendente, emCotacao, respondidas, convertidasNoMes, slaBusinessDays] =
      await Promise.all([
        prisma.indentRequest.findMany({
          where,
          include: listInclude,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: pagination.skip,
          take: pagination.take,
        }),
        prisma.indentRequest.count({ where }),
        prisma.indentRequest.count({ where: FILTER_WHERE.todas }),
        prisma.indentRequest.count({ where: FILTER_WHERE.pipedrive }),
        prisma.indentRequest.count({ where: FILTER_WHERE.iq }),
        prisma.indentRequest.count({ where: FILTER_WHERE.nova }),
        prisma.indentRequest.count({ where: FILTER_WHERE.pendente }),
        prisma.indentRequest.count({ where: { status: 'COTACAO' } }),
        prisma.indentRequest.count({ where: { status: 'RESPONDIDA' } }),
        prisma.indentRequest.count({
          where: { status: 'CONVERTIDA', statusChangedAt: { gte: monthStartInSaoPaulo(now) } },
        }),
        IndentIntegrationConfigService.getSlaBusinessDays(),
      ]);

    return {
      ...buildPaginatedResponse(
        rows.map((row) => serializeListRow(row, now)),
        total,
        pagination,
      ),
      counts: { todas, pipedrive, iq, nova, pendente },
      kpis: { novas: nova, emCotacao, respondidas, convertidasNoMes },
      slaBusinessDays,
    };
  }

  // Badge do menu: novas com cliente (cliente pendente nao entra).
  static async newCount() {
    return { count: await prisma.indentRequest.count({ where: FILTER_WHERE.nova }) };
  }

  static async clientOptions() {
    return prisma.indentClient.findMany({
      where: { isActive: true },
      select: { id: true, name: true, city: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: 2000,
    });
  }

  static async getById(id: number, now: Date = new Date()) {
    const row = await prisma.indentRequest.findUnique({ where: { id }, include: detailInclude });

    if (!row) {
      throw new HttpError(404, 'Solicitação não encontrada.');
    }

    return serializeDetail(row, now, await IndentIntegrationConfigService.getSlaBusinessDays());
  }

  // Solicitacao lancada no IQ Indent: responsavel e autoria vem do usuario logado; itens nascem confirmados.
  static async create(input: IndentRequestCreateInput, user: IndentActor, now: Date = new Date()) {
    const slaBusinessDays = await IndentIntegrationConfigService.getSlaBusinessDays();

    for (let attempt = 1; ; attempt += 1) {
      try {
        return await prisma.$transaction((tx) => IndentRequestService.createOnce(tx, input, user, now, slaBusinessDays));
      } catch (error) {
        if (!isRetryableCreateConflict(error)) {
          throw error;
        }
        if (attempt >= MAX_CREATE_ATTEMPTS) {
          throw new HttpError(409, 'Não foi possível reservar o número da solicitação. Tente de novo.');
        }
      }
    }
  }

  private static async createOnce(
    tx: Prisma.TransactionClient,
    input: IndentRequestCreateInput,
    user: IndentActor,
    now: Date,
    slaBusinessDays: number,
  ) {
    const client = await tx.indentClient.findUnique({
      where: { id: input.clientId },
      select: { id: true, isActive: true },
    });

    if (!client || !client.isActive) {
      throw new HttpError(400, 'Cliente inexistente ou inativo.');
    }

    // Produtos informados pelo id: precisam existir e estar ativos.
    const explicitIds = Array.from(
      new Set(input.items.flatMap((item) => (item.productId !== undefined ? [item.productId] : []))),
    );

    if (explicitIds.length > 0) {
      const found = await tx.indentProduct.findMany({
        where: { id: { in: explicitIds } },
        select: { id: true, isActive: true },
      });
      const byId = new Map(found.map((product) => [product.id, product]));

      for (const id of explicitIds) {
        const product = byId.get(id);
        if (!product) {
          throw new HttpError(400, 'Produto inexistente.');
        }
        if (!product.isActive) {
          throw new HttpError(400, 'Produto inativo no catálogo do Indent.');
        }
      }
    }

    // Numero: trava a linha do ano (FOR UPDATE), parte do maior entre a sequencia e o maior numero ja gravado.
    const year = Number(todayKeyInSaoPaulo(now).slice(0, 4));
    await tx.$executeRaw`INSERT INTO "IndentSequence"("year", "lastNumber", "updatedAt") VALUES (${year}, 0, now()) ON CONFLICT ("year") DO NOTHING`;
    const sequenceRows = await tx.$queryRaw<Array<{ lastNumber: number }>>`SELECT "lastNumber" FROM "IndentSequence" WHERE "year" = ${year} FOR UPDATE`;
    const written = await tx.indentRequest.aggregate({
      where: { processYear: year },
      _max: { processSeq: true },
    });
    const seq = Math.max(Number(sequenceRows[0]?.lastNumber ?? 0), written._max.processSeq ?? 0) + 1;
    await tx.$executeRaw`UPDATE "IndentSequence" SET "lastNumber" = ${seq}, "updatedAt" = now() WHERE "year" = ${year}`;
    const processNumber = formatProcessNumber(year, seq);

    // Itens digitados a mao: reaproveita o produto de mesmo nameKey (qualquer origem/estado) ou cria LIVRE.
    const { productIdByKey: freeProductIdByKey, created: createdFree } = await IndentRequestService.resolveFreeProducts(
      tx,
      input.items.filter((item) => item.productId === undefined).map((item) => item.description),
      processNumber,
    );

    const created = await tx.indentRequest.create({
      data: {
        processNumber,
        processYear: year,
        processSeq: seq,
        origin: 'IQ_INDENT',
        clientId: input.clientId,
        ownerName: user.name,
        createdById: user.id,
        createdByName: user.name,
        items: {
          create: input.items.map((item, position) => ({
            productId: item.productId ?? freeProductIdByKey.get(normalizeItemNameKey(item.description)) ?? null,
            description: cleanProposedName(item.description),
            quantityKg: item.quantityKg,
            confirmed: true,
            position,
          })),
        },
      },
      include: detailInclude,
    });

    for (const product of createdFree) {
      await AuditLogService.log(
        {
          entityType: 'indent_product',
          entityId: product.id,
          action: 'indent_product.created_from_request',
          performedById: user.id,
          afterData: { name: product.name, origin: 'LIVRE', sourceRequestNumber: processNumber },
          metadata: { processNumber },
        },
        tx,
      );
    }

    await AuditLogService.log(
      {
        entityType: ENTITY_TYPE,
        entityId: created.id,
        action: 'indent_request.created',
        performedById: user.id,
        afterData: {
          processNumber,
          origin: 'IQ_INDENT',
          clientId: input.clientId,
          ownerName: user.name,
          items: created.items.map((item) => ({
            productId: item.productId,
            description: item.description,
            quantityKg: toNumber(item.quantityKg),
          })),
        },
      },
      tx,
    );

    return serializeDetail(created, now, slaBusinessDays);
  }

  // Produto de itens digitados a mao: reaproveita o de mesmo nameKey (qualquer origem/estado) ou cria LIVRE. Compartilhado com a
  // criacao da solicitacao (varios itens de uma vez) e com o item livre da cotacao (PR 3, um item).
  static async resolveFreeProducts(tx: Prisma.TransactionClient, descriptions: string[], processNumber: string | null) {
    const freeKeys = Array.from(new Set(descriptions.map((description) => normalizeItemNameKey(description))));
    const productIdByKey = new Map<string, number>();
    const created: Array<{ id: number; name: string }> = [];

    if (freeKeys.length > 0) {
      const existing = await tx.indentProduct.findMany({
        where: { nameKey: { in: freeKeys } },
        select: { id: true, nameKey: true },
      });
      for (const product of existing) {
        productIdByKey.set(product.nameKey, product.id);
      }

      for (const key of freeKeys) {
        if (productIdByKey.has(key)) {
          continue;
        }
        const source = descriptions.find((description) => normalizeItemNameKey(description) === key);
        const name = cleanProposedName(source ?? key);
        const createdProduct = await tx.indentProduct.create({
          data: { name, nameKey: key, unit: 'kg', origin: 'LIVRE', sourceRequestNumber: processNumber },
        });
        productIdByKey.set(key, createdProduct.id);
        created.push({ id: createdProduct.id, name });
      }
    }

    return { productIdByKey, created };
  }

  // Regra de produto do item livre (Decisao 6 do PR 2) para UM item: devolve o id do produto e grava o AuditLog quando cria o produto.
  static async resolveItemProduct(tx: Prisma.TransactionClient, description: string, processNumber: string, userId: number) {
    const { productIdByKey, created } = await IndentRequestService.resolveFreeProducts(tx, [description], processNumber);

    for (const product of created) {
      await AuditLogService.log(
        {
          entityType: 'indent_product',
          entityId: product.id,
          action: 'indent_product.created_from_request',
          performedById: userId,
          afterData: { name: product.name, origin: 'LIVRE', sourceRequestNumber: processNumber },
          metadata: { processNumber },
        },
        tx,
      );
    }

    return { productId: productIdByKey.get(normalizeItemNameKey(description)) ?? null, created: created.length > 0 };
  }

  // Confirmar itens: so no backend neste PR (sem UI). Nada mudou = sem escrita e sem log.
  static async confirmItems(id: number, input: IndentConfirmItemsInput, user: IndentActor, now: Date = new Date()) {
    const slaBusinessDays = await IndentIntegrationConfigService.getSlaBusinessDays();

    return prisma.$transaction(async (tx) => {
      const request = await tx.indentRequest.findUnique({
        where: { id },
        select: {
          id: true,
          processNumber: true,
          status: true,
          items: { select: { id: true, productId: true, confirmed: true } },
        },
      });

      if (!request) {
        throw new HttpError(404, 'Solicitação não encontrada.');
      }
      if (request.status !== 'NOVA') {
        throw new HttpError(409, 'Os itens desta solicitação já foram cotados.');
      }

      const byId = new Map(request.items.map((item) => [item.id, item]));
      const targets = input.itemIds.map((itemId) => byId.get(itemId));

      if (targets.some((item) => !item)) {
        throw new HttpError(400, 'Item inexistente nesta solicitação.');
      }

      const found = targets as Array<{ id: number; productId: number | null; confirmed: boolean }>;

      if (found.some((item) => item.productId === null)) {
        throw new HttpError(400, 'Escolha o produto do item antes de confirmar.');
      }

      const pending = found.filter((item) => !item.confirmed).map((item) => item.id);

      if (pending.length > 0) {
        await tx.indentRequestItem.updateMany({
          where: { id: { in: pending }, requestId: id },
          data: { confirmed: true },
        });

        await AuditLogService.log(
          {
            entityType: ENTITY_TYPE,
            entityId: id,
            action: 'indent_request.items_confirmed',
            performedById: user.id,
            metadata: { processNumber: request.processNumber, itemIds: pending },
          },
          tx,
        );
      }

      const row = await tx.indentRequest.findUnique({ where: { id }, include: detailInclude });

      if (!row) {
        throw new HttpError(404, 'Solicitação não encontrada.');
      }

      return serializeDetail(row, now, slaBusinessDays);
    });
  }

  // Revisao humana dos itens lidos da nota do Pipedrive (decisao 22): edita, remove e inclui; TODOS os itens ficam confirmados.
  // A lista precisa cobrir todos os itens atuais (por id): a sincronizacao pode ter trocado os itens da nota enquanto a tela estava
  // aberta, e confirmar item que a pessoa nao viu quebraria a regra de confirmacao humana. So NOVA e sem cotacao.
  static async updateNoteItems(id: number, input: NoteItemsInput, user: IndentActor, now: Date = new Date()) {
    const slaBusinessDays = await IndentIntegrationConfigService.getSlaBusinessDays();

    return prisma.$transaction(async (tx) => {
      const head = await tx.indentRequest.findUnique({ where: { id }, select: { id: true, pipedriveDealId: true } });

      if (!head) {
        throw new HttpError(404, 'Solicitação não encontrada.');
      }
      // Mesma ordem de travas da sincronizacao: advisory do negocio -> linha da solicitacao.
      if (head.pipedriveDealId !== null) {
        await lockDeal(tx, head.pipedriveDealId);
      }
      await tx.$queryRaw`SELECT id FROM "IndentRequest" WHERE id = ${id} FOR NO KEY UPDATE`;

      const request = await tx.indentRequest.findUnique({
        where: { id },
        select: {
          id: true,
          processNumber: true,
          status: true,
          items: { select: { id: true, position: true } },
          quotes: { select: { id: true } },
        },
      });

      if (!request) {
        throw new HttpError(404, 'Solicitação não encontrada.');
      }
      if (request.status !== 'NOVA' || request.quotes.length > 0) {
        throw new HttpError(409, 'Os itens desta solicitação já foram cotados.');
      }

      const currentIds = new Set(request.items.map((item) => item.id));
      const seenIds = new Set<number>();

      for (const entry of input.items) {
        if (entry.id === undefined) {
          continue;
        }
        if (!currentIds.has(entry.id)) {
          throw new HttpError(400, 'Item inexistente nesta solicitação.');
        }
        if (seenIds.has(entry.id)) {
          throw new HttpError(400, 'Item repetido na lista.');
        }
        seenIds.add(entry.id);
      }
      if (seenIds.size !== currentIds.size) {
        throw new HttpError(400, 'Os itens da solicitação mudaram. Recarregue e revise de novo.');
      }

      const kept = input.items.filter((entry) => entry.remove !== true);
      const removedIds = input.items.flatMap((entry) => (entry.remove === true && entry.id !== undefined ? [entry.id] : []));

      if (kept.length === 0) {
        throw new HttpError(400, 'Mantenha ao menos um item.');
      }

      // Produto pelo id: precisa existir e estar ativo; sem produto = item livre (reaproveita o de mesmo nameKey ou cria LIVRE).
      const explicitIds = Array.from(new Set(kept.flatMap((entry) => (entry.productId !== undefined ? [entry.productId] : []))));

      if (explicitIds.length > 0) {
        const found = await tx.indentProduct.findMany({
          where: { id: { in: explicitIds } },
          select: { id: true, isActive: true },
        });
        const byId = new Map(found.map((product) => [product.id, product]));

        for (const productId of explicitIds) {
          const product = byId.get(productId);
          if (!product) {
            throw new HttpError(400, 'Produto inexistente.');
          }
          if (!product.isActive) {
            throw new HttpError(400, 'Produto inativo no catálogo do Indent.');
          }
        }
      }

      const { productIdByKey, created } = await IndentRequestService.resolveFreeProducts(
        tx,
        kept.filter((entry) => entry.productId === undefined).map((entry) => entry.description as string),
        request.processNumber,
      );

      for (const product of created) {
        await AuditLogService.log(
          {
            entityType: 'indent_product',
            entityId: product.id,
            action: 'indent_product.created_from_request',
            performedById: user.id,
            afterData: { name: product.name, origin: 'LIVRE', sourceRequestNumber: request.processNumber },
            metadata: { processNumber: request.processNumber },
          },
          tx,
        );
      }

      if (removedIds.length > 0) {
        await tx.indentRequestItem.deleteMany({ where: { requestId: id, id: { in: removedIds } } });
      }

      let nextPosition = request.items.reduce((max, item) => Math.max(max, item.position), -1) + 1;
      const finalIds: number[] = [];
      let added = 0;

      for (const entry of kept) {
        const description = cleanProposedName(entry.description as string);
        const productId = entry.productId ?? productIdByKey.get(normalizeItemNameKey(description)) ?? null;

        if (entry.id !== undefined) {
          await tx.indentRequestItem.update({
            where: { id: entry.id },
            data: { productId, description, quantityKg: entry.quantityKg as number, confirmed: true },
          });
          finalIds.push(entry.id);
        } else {
          const createdItem = await tx.indentRequestItem.create({
            data: {
              requestId: id,
              productId,
              description,
              quantityKg: entry.quantityKg as number,
              confirmed: true,
              source: 'MANUAL',
              position: nextPosition,
            },
            select: { id: true },
          });
          nextPosition += 1;
          added += 1;
          finalIds.push(createdItem.id);
        }
      }

      await tx.indentRequest.update({ where: { id }, data: { noteChangedAt: null } });
      await AuditLogService.log(
        {
          entityType: ENTITY_TYPE,
          entityId: id,
          action: 'indent_request.note_items_confirmed',
          performedById: user.id,
          metadata: { processNumber: request.processNumber, itemIds: finalIds, added, removed: removedIds.length },
        },
        tx,
      );

      const row = await tx.indentRequest.findUnique({ where: { id }, include: detailInclude });

      if (!row) {
        throw new HttpError(404, 'Solicitação não encontrada.');
      }

      return serializeDetail(row, now, slaBusinessDays);
    });
  }
}
