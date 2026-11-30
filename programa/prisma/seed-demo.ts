// Seed SINTETICO do ambiente de demonstracao (npm run seed:demo). Nunca roda contra banco que nao seja o database demo:
// o guard (prisma/demo/seedGuard.ts) valida DEMO_MODE, o nome do database ("demo") e DEMO_SEED_CONFIRM ANTES de criar o
// PrismaClient. Credencial do usuario demo so por env (DEMO_USER_EMAIL / DEMO_USER_PASSWORD). Sem reset: re-executar so
// redefine a credencial do usuario demo (os dados nao sao duplicados).
import 'dotenv/config';
import { Incoterm, IndentSupplierType, Prisma, PrismaClient } from '@prisma/client';
import { QuoteComparisonService, type QuoteComparisonInput } from '../src/services/QuoteComparisonService';
import { normalizeItemNameKey } from '../src/utils/commercialItemName';
import { rotulosDaQuinzena } from '../src/utils/forecastMonths';
import { normalizeProductCode, normalizeProductName, normalizeSourceName } from '../src/utils/forecastWorkbook';
import { formatProcessNumber } from '../src/utils/indentProcessNumber';
import { hashPassword } from '../src/utils/password';
import { addDaysToKey, dateKeyToDbDate, todayKeyInSaoPaulo } from '../src/utils/supplierDocumentDates';
import { DEMO_DATA, DEMO_QUOTE_CODE_PREFIX, type DemoQuote } from './demo/demoData';
import { assertAllDemoTargets, readDemoUserFromEnv, type DemoUser } from './demo/seedGuard';

type Db = Prisma.TransactionClient;

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const ROLE_NAMES = ['admin', 'comprador', 'gestor', 'viewer', 'comercial'] as const;

interface SeedContext {
  now: Date;
  todayKey: string;
  adminId: number;
}

const daysAgo = (ctx: SeedContext, days: number): Date => new Date(ctx.now.getTime() - days * MS_PER_DAY);
const daysFromNow = (ctx: SeedContext, days: number): Date => new Date(ctx.now.getTime() + days * MS_PER_DAY);

const pad2 = (value: number): string => String(value).padStart(2, '0');

// 'YYYY-MM' deslocado `offset` meses do mes de `dateKey` (aritmetica de calendario, sem Date local).
function yearMonthOffset(dateKey: string, offset: number): string {
  const year = Number(dateKey.slice(0, 4));
  const month = Number(dateKey.slice(5, 7));
  const absolute = year * 12 + (month - 1) + offset;
  return `${Math.floor(absolute / 12)}-${pad2((absolute % 12) + 1)}`;
}

// Ultimos `count` dias uteis (seg-sex) ate `todayKey` inclusive, do mais antigo ao mais recente.
function lastBusinessDays(todayKey: string, count: number): string[] {
  const days: string[] = [];
  let cursor = todayKey;
  while (days.length < count) {
    const weekday = new Date(`${cursor}T00:00:00.000Z`).getUTCDay();
    if (weekday !== 0 && weekday !== 6) days.unshift(cursor);
    cursor = addDaysToKey(cursor, -1);
  }
  return days;
}

async function seedRolesAndUser(db: Db, user: DemoUser): Promise<number> {
  for (const name of ROLE_NAMES) {
    await db.role.upsert({ where: { name }, update: {}, create: { name } });
  }
  const adminRole = await db.role.findUniqueOrThrow({ where: { name: 'admin' } });
  const passwordHash = await hashPassword(user.password);
  const saved = await db.user.upsert({
    where: { email: user.email },
    update: { name: user.name, passwordHash, roleId: adminRole.id, isActive: true },
    create: { name: user.name, email: user.email, passwordHash, roleId: adminRole.id, isActive: true },
  });
  return saved.id;
}

async function seedCompanyProfile(db: Db, ctx: SeedContext): Promise<void> {
  const profile = DEMO_DATA.companyProfile;
  await db.companyProfile.upsert({
    where: { id: 1 },
    update: { ...profile, updatedById: ctx.adminId },
    create: { id: 1, ...profile, updatedById: ctx.adminId },
  });
}

async function seedSuppliers(db: Db, ctx: SeedContext): Promise<number[]> {
  const ids: number[] = [];
  for (const supplier of DEMO_DATA.suppliers) {
    const created = await db.supplier.create({
      data: {
        name: supplier.name,
        website: supplier.website,
        status: supplier.status,
        country: supplier.country,
        notes: supplier.notes,
        paymentTermsDays: supplier.paymentTermsDays,
        acceptedIncoterms: supplier.acceptedIncoterms as Incoterm[],
        tags: supplier.tags,
        createdById: ctx.adminId,
        contacts: { create: supplier.contacts.map((contact) => ({ ...contact })) },
      },
    });
    ids.push(created.id);
  }
  return ids;
}

async function seedCatalog(db: Db): Promise<{ familyIds: number[]; catalogIds: number[] }> {
  const familyIds: number[] = [];
  for (const name of DEMO_DATA.families) {
    const family = await db.itemFamily.upsert({ where: { name }, update: {}, create: { name } });
    familyIds.push(family.id);
  }
  const catalogIds: number[] = [];
  for (const item of DEMO_DATA.catalogItems) {
    const created = await db.catalogItem.upsert({
      where: { marketName: item.marketName },
      update: {},
      create: {
        commercialName: item.commercialName,
        marketName: item.marketName,
        ncm: item.ncm,
        dbcorpCode: item.dbcorpCode,
        familyId: familyIds[item.familyIndex] ?? null,
      },
    });
    catalogIds.push(created.id);
  }
  return { familyIds, catalogIds };
}

async function seedExchangeRates(db: Db, ctx: SeedContext): Promise<void> {
  const days = lastBusinessDays(ctx.todayKey, 5);
  for (const series of DEMO_DATA.exchangeRates) {
    for (const [index, dateKey] of days.entries()) {
      const rate = series.ratesToBrl[index];
      if (rate === undefined) continue;
      const referenceDate = dateKeyToDbDate(dateKey);
      await db.exchangeRate.upsert({
        where: { currency_referenceDate: { currency: series.currency, referenceDate } },
        update: { rateToBrl: rate, source: 'DEMO' },
        create: { currency: series.currency, referenceDate, rateToBrl: rate, source: 'DEMO' },
      });
    }
  }
}

async function seedQuote(
  db: Db,
  ctx: SeedContext,
  quote: DemoQuote,
  supplierIds: number[],
  catalogIds: number[],
): Promise<void> {
  const createdAt = daysAgo(ctx, quote.createdDaysAgo);
  const request = await db.quoteRequest.create({
    data: {
      requestCode: quote.requestCode,
      productName: quote.productName,
      description: quote.description,
      desiredIncoterm: quote.desiredIncoterm as Incoterm[],
      destinationPort: quote.destinationPort,
      originPort: quote.originPort,
      currency: quote.currency,
      deadlineAt: daysFromNow(ctx, quote.deadlineDaysFromNow),
      status: quote.status,
      closedAt: quote.status === 'closed' ? daysAgo(ctx, Math.max(0, -quote.deadlineDaysFromNow - 1)) : null,
      createdById: ctx.adminId,
      createdAt,
      listedAt: createdAt,
    },
  });

  const itemIds: number[] = [];
  for (const [index, item] of quote.items.entries()) {
    const catalog = DEMO_DATA.catalogItems[item.catalogIndex];
    const created = await db.quoteRequestItem.create({
      data: {
        quoteRequestId: request.id,
        catalogItemId: catalogIds[item.catalogIndex] ?? null,
        itemCode: `ITEM-${pad2(index + 1)}`,
        productName: catalog?.marketName ?? `Item ${index + 1}`,
        description: catalog?.commercialName ?? null,
        quantity: item.quantity,
        unit: item.unit,
        targetPrice: item.targetPrice,
      },
    });
    itemIds.push(created.id);
  }

  const comparisonInputs: QuoteComparisonInput[] = [];
  for (const response of quote.responses) {
    const supplierId = supplierIds[response.supplierIndex];
    if (supplierId === undefined) throw new Error(`Fornecedor demo ${response.supplierIndex} inexistente.`);

    const lines = quote.items.map((item, index) => {
      const unitPrice = response.unitPrices[index] ?? 0;
      return { item, index, unitPrice, totalPrice: Math.round(unitPrice * item.quantity * 100) / 100 };
    });
    const offeredPrice = lines.reduce((sum, line) => sum + line.totalPrice, 0);
    const landed = QuoteComparisonService.calculateLandedCost({
      offeredPrice,
      currency: quote.currency,
      exchangeRate: DEMO_DATA.quoteUsdRate,
      freightCost: response.freightCost,
      insuranceCost: response.insuranceCost,
      otherFees: response.otherFees,
      importDutyRate: response.importDutyPercent,
      ipiRate: response.ipiPercent,
      pisRate: response.pisPercent,
      cofinsRate: response.cofinsPercent,
    });

    const created = await db.quoteResponse.create({
      data: {
        quoteRequestId: request.id,
        supplierId,
        offeredPrice: landed.offeredPrice,
        currency: landed.currency,
        exchangeRate: landed.exchangeRate,
        freightCost: landed.freightCost,
        insuranceCost: landed.insuranceCost,
        otherFees: landed.otherFees,
        importDuty: landed.importDutyRate,
        ipi: landed.ipiRate,
        pis: landed.pisRate,
        cofins: landed.cofinsRate,
        totalLandedCost: landed.totalLandedCost,
        offeredIncoterm: response.incoterm as Incoterm,
        paymentTermsDays: response.paymentTermsDays,
        leadTimeDays: response.leadTimeDays,
        notes: response.notes,
        originPort: response.originPort,
        submittedAt: daysAgo(ctx, response.submittedDaysAgo),
        createdById: ctx.adminId,
        items: {
          create: lines.map((line) => ({
            quoteRequestItemId: itemIds[line.index] as number,
            unitPrice: line.unitPrice,
            quantity: line.item.quantity,
            totalPrice: line.totalPrice,
            leadTimeDays: response.leadTimeDays,
          })),
        },
      },
    });

    comparisonInputs.push({
      id: created.id,
      quoteRequestId: request.id,
      supplierId,
      offeredIncoterm: response.incoterm as Incoterm,
      paymentTermsDays: response.paymentTermsDays,
      offeredPrice,
      currency: quote.currency,
      exchangeRate: DEMO_DATA.quoteUsdRate,
      freightCost: response.freightCost,
      insuranceCost: response.insuranceCost,
      otherFees: response.otherFees,
      importDutyRate: response.importDutyPercent,
      ipiRate: response.ipiPercent,
      pisRate: response.pisPercent,
      cofinsRate: response.cofinsPercent,
    });
  }

  if (!quote.withComparison || comparisonInputs.length === 0) return;

  const weights = QuoteComparisonService.getDefaultWeights();
  const ranked = QuoteComparisonService.compareResponses(comparisonInputs, weights);
  const winner = ranked.find((result) => result.isWinner);
  const comparison = await db.quoteComparison.create({
    data: {
      quoteRequestId: request.id,
      executedById: ctx.adminId,
      priceWeight: weights.priceWeight,
      paymentTermsWeight: weights.paymentTermsWeight,
      incotermWeight: weights.incotermWeight,
      qualityWeight: weights.qualityWeight,
      winnerQuoteResponseId: winner?.id ?? null,
      createdAt: daysAgo(ctx, Math.max(0, -quote.deadlineDaysFromNow)),
    },
  });
  for (const result of ranked) {
    await db.quoteComparisonResult.create({
      data: {
        comparisonId: comparison.id,
        quoteResponseId: result.id,
        supplierId: result.supplierId,
        offeredPrice: result.offeredPrice,
        offeredIncoterm: result.offeredIncoterm,
        paymentTermsDays: result.paymentTermsDays,
        exchangeRate: result.exchangeRate,
        freightCost: result.freightCost,
        insuranceCost: result.insuranceCost,
        otherFees: result.otherFees,
        importDutyRate: result.importDutyRate,
        ipiRate: result.ipiRate,
        pisRate: result.pisRate,
        cofinsRate: result.cofinsRate,
        cifValue: result.cifValue,
        importDutyAmount: result.importDutyAmount,
        ipiAmount: result.ipiAmount,
        pisCofinsAmount: result.pisCofinsAmount,
        totalLandedCost: result.totalLandedCost,
        priceScore: result.priceScore,
        paymentTermsScore: result.paymentTermsScore,
        incotermScore: result.incotermScore,
        qualityScore: result.qualityScore,
        totalScore: result.totalScore,
        isWinner: result.isWinner,
      },
    });
  }
  if (winner) {
    await db.quoteResponse.update({ where: { id: winner.id }, data: { isWinner: true } });
  }
}

async function seedCommercialRequests(db: Db, ctx: SeedContext, catalogIds: number[]): Promise<void> {
  for (const request of DEMO_DATA.commercialRequests) {
    const createdAt = daysAgo(ctx, request.createdDaysAgo);
    await db.commercialRequest.create({
      data: {
        requestedById: ctx.adminId,
        customerName: request.customerName,
        notes: request.notes,
        status: request.status,
        statusChangedById: request.status === 'pending' ? null : ctx.adminId,
        statusChangedAt: request.status === 'pending' ? null : createdAt,
        createdAt,
        items: {
          create: request.items.map((item) => ({
            catalogItemId: catalogIds[item.catalogIndex] as number,
            quantity: item.quantity,
            unit: item.unit,
            targetPrice: item.targetPrice,
            targetCurrency: item.targetCurrency,
          })),
        },
      },
    });
  }
}

async function seedForecast(
  db: Db,
  ctx: SeedContext,
  supplierIds: number[],
  familyIds: number[],
  catalogIds: number[],
): Promise<void> {
  const { source, products } = DEMO_DATA.forecast;
  const createdSource = await db.forecastSource.create({
    data: {
      name: source.name,
      normalizedName: normalizeSourceName(source.name),
      readinessDays: source.readinessDays,
      holidaysDays: source.holidaysDays,
      shippingDays: source.shippingDays,
      transitDays: source.transitDays,
      clearanceDays: source.clearanceDays,
      leadTimeDays: source.leadTimeDays,
      countryCode: source.countryCode,
      supplierId: supplierIds[source.supplierIndex] ?? null,
    },
  });

  const productIds: number[] = [];
  for (const [index, product] of products.entries()) {
    const catalog = DEMO_DATA.catalogItems[product.catalogIndex];
    const code = normalizeProductCode(product.code);
    const created = await db.forecastProduct.create({
      data: {
        name: product.name,
        normalizedName: normalizeProductName(product.name),
        sheetOrder: index + 1,
        sourceId: createdSource.id,
        packaging: product.packagingLabel,
        familyId: catalog ? (familyIds[catalog.familyIndex] ?? null) : null,
        origin: 'dbcorp',
        codes: {
          create: {
            position: 1,
            code,
            catalogItemId: catalogIds[product.catalogIndex] ?? null,
            packagingQtyKg: product.packagingQtyKg,
            packagingLabel: product.packagingLabel,
            packagingIsPrimary: true,
            packagingSource: 'manual',
            packagingUpdatedAt: ctx.now,
          },
        },
      },
    });
    productIds.push(created.id);
  }

  // Historico mensal por codigo: 12 meses, de base-12 a base-1.
  const label = `${ctx.todayKey.slice(5, 7)}-${Number(ctx.todayKey.slice(8, 10)) <= 15 ? 1 : 2}`;
  await db.forecastMonthlySale.createMany({
    data: products.flatMap((product) =>
      product.monthlySalesKg.map((quantity, monthIndex) => ({
        code: normalizeProductCode(product.code),
        yearMonth: yearMonthOffset(ctx.todayKey, monthIndex - 12),
        quantity,
        sourceLabel: `demo ${label}`,
      })),
    ),
  });

  // Quinzena congelada minima para a tela do Forecast renderizar (origem dbcorp, sem planilha de conferencia).
  const rotulos = rotulosDaQuinzena(ctx.todayKey);
  const fonte = normalizeSourceName(source.name);
  const frozenProducts = products.map((product, index) => ({
    linha: index + 3,
    n: index + 1,
    item: product.name,
    codigos: [normalizeProductCode(product.code), '', '', '', '', '', ''],
    // J..N = base-6 .. base-2 (indices 6..10 da serie de 12 meses).
    historico: product.monthlySalesKg.slice(6, 11),
    analiseForecast: null,
    obs: '',
    fonte: source.name,
    precoFechado: '',
    embalagem: product.packagingLabel,
    naoFraciona: '',
    qtdAmostra: '',
    solicitarAmostra: '',
    status: 'nao',
    productId: productIds[index] ?? null,
  }));
  const codeOf = (product: (typeof products)[number]) => normalizeProductCode(product.code);
  const entradas = {
    estoque: products.map((product) => ({ codigo: codeOf(product), qtd: product.stockKg })),
    vendasMes: products.map((product) => ({ codigo: codeOf(product), qtd: product.monthlySalesKg[11] ?? 0 })),
    vendasAtual: products.map((product) => ({ codigo: codeOf(product), qtd: product.currentMonthSalesKg })),
    vendasAnual: products.map((product) => ({
      codigo: codeOf(product),
      qtd: product.monthlySalesKg.slice(1).reduce((sum, value) => sum + value, 0),
    })),
    programacoes: [],
    chegadas: products
      .filter((product) => product.arrivalKg > 0)
      .map((product) => ({ codigo: codeOf(product), qtd: product.arrivalKg, mes: rotulos.chegada[1] ?? '' })),
    leadtime: [{ fonte, total: source.leadTimeDays }],
    margem: products.map((product) => ({ codigo: codeOf(product), margem: product.marginPercent })),
    clientesAtivos: products.flatMap((product) => [codeOf(product), codeOf(product), codeOf(product)]),
  };

  await db.forecastSnapshot.create({
    data: {
      label,
      baseDate: dateKeyToDbDate(ctx.todayKey),
      half: Number(ctx.todayKey.slice(8, 10)) <= 15 ? 1 : 2,
      origin: 'dbcorp',
      months: rotulos as unknown as Prisma.InputJsonValue,
      products: frozenProducts as unknown as Prisma.InputJsonValue,
      inputs: entradas as unknown as Prisma.InputJsonValue,
      files: [] as unknown as Prisma.InputJsonValue,
      createdById: ctx.adminId,
    },
  });
}

async function seedIndent(db: Db, ctx: SeedContext): Promise<void> {
  const indent = DEMO_DATA.indent;
  const year = Number(ctx.todayKey.slice(0, 4));

  const clientIds: number[] = [];
  for (const client of indent.clients) {
    const created = await db.indentClient.create({
      data: { name: client.name, cnpj: client.cnpj, city: client.city, ownerName: client.ownerName },
    });
    clientIds.push(created.id);
  }

  const supplierIds: number[] = [];
  for (const supplier of indent.suppliers) {
    const created = await db.indentSupplier.create({
      data: {
        name: supplier.name,
        nameKey: normalizeItemNameKey(supplier.name),
        country: supplier.country,
        contactName: supplier.contactName,
        type: supplier.type as IndentSupplierType,
        defaultCurrency: supplier.defaultCurrency,
        defaultIncoterm: supplier.defaultIncoterm as Incoterm,
        contactEmails: [...supplier.contactEmails],
      },
    });
    supplierIds.push(created.id);
  }

  const productIds: number[] = [];
  for (const product of indent.products) {
    const created = await db.indentProduct.create({
      data: {
        name: product.name,
        nameKey: normalizeItemNameKey(product.name),
        acronym: product.acronym,
        manufacturer: product.manufacturer,
        cas: product.cas,
        suppliers: {
          create: product.supplierIndexes.map((supplierIndex) => ({
            supplierId: supplierIds[supplierIndex] as number,
          })),
        },
      },
    });
    productIds.push(created.id);
  }

  // Sequencia NNN/AA do ano corrente (a mesma tabela que a criacao de solicitacao le com FOR UPDATE).
  await db.indentSequence.upsert({
    where: { year },
    update: { lastNumber: indent.requests.length },
    create: { year, lastNumber: indent.requests.length },
  });

  for (const [index, request] of indent.requests.entries()) {
    const seq = index + 1;
    const createdAt = daysAgo(ctx, request.createdDaysAgo);
    const created = await db.indentRequest.create({
      data: {
        processNumber: formatProcessNumber(year, seq),
        processYear: year,
        processSeq: seq,
        origin: 'IQ_INDENT',
        clientId: clientIds[request.clientIndex] ?? null,
        ownerName: request.ownerName,
        status: request.status,
        createdByName: 'Usuário Demo',
        createdAt,
        statusChangedAt: createdAt,
        stageEnteredAt: createdAt,
        items: {
          create: request.items.map((item, position) => ({
            productId: productIds[item.productIndex] ?? null,
            description: item.description,
            quantityKg: item.quantityKg,
            confirmed: true,
            position: position + 1,
          })),
        },
      },
      include: { items: true },
    });

    if (request.draftQuote) {
      const supplierId = supplierIds[request.draftQuote.supplierIndex];
      if (supplierId === undefined) throw new Error('Fornecedor Indent demo inexistente.');
      await db.indentQuote.create({
        data: {
          requestId: created.id,
          supplierId,
          status: 'RASCUNHO',
          currency: request.draftQuote.currency,
          incoterm: request.draftQuote.incoterm as Incoterm,
          destination: request.draftQuote.destination,
          items: { create: created.items.map((item) => ({ requestItemId: item.id })) },
        },
      });
    }
  }
}

async function seedDemoData(db: Db, ctx: SeedContext): Promise<void> {
  await seedCompanyProfile(db, ctx);
  const supplierIds = await seedSuppliers(db, ctx);
  const { familyIds, catalogIds } = await seedCatalog(db);
  await seedExchangeRates(db, ctx);
  for (const quote of DEMO_DATA.quotes) {
    await seedQuote(db, ctx, quote, supplierIds, catalogIds);
  }
  await seedCommercialRequests(db, ctx, catalogIds);
  await seedForecast(db, ctx, supplierIds, familyIds, catalogIds);
  await seedIndent(db, ctx);
}

async function main(): Promise<void> {
  // 1) Guard ANTES de qualquer conexao: valida cada URL que o Prisma poderia usar.
  const targetUrl = assertAllDemoTargets(process.env);
  const demoUser = readDemoUserFromEnv(process.env);

  const prisma = new PrismaClient({ datasources: { db: { url: targetUrl } } });
  try {
    const now = new Date();
    const ctx: SeedContext = { now, todayKey: todayKeyInSaoPaulo(now), adminId: 0 };

    // 2-3) Roles e usuario demo (sempre: re-executar redefine a credencial).
    ctx.adminId = await prisma.$transaction((tx) => seedRolesAndUser(tx, demoUser));

    // 4) Ja semeado: para aqui (sem reset, sem duplicar).
    const already = await prisma.quoteRequest.findFirst({
      where: { requestCode: { startsWith: DEMO_QUOTE_CODE_PREFIX }, deletedAt: null },
      select: { id: true },
    });
    if (already) {
      console.log('Seed demo: dados ja existem; apenas a credencial do usuario demo foi redefinida.');
      return;
    }

    // 5) Dados sinteticos, tudo ou nada.
    await prisma.$transaction((tx) => seedDemoData(tx, ctx), { maxWait: 20_000, timeout: 120_000 });
    console.log('Seed demo concluido.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error('Erro ao executar seed demo:', error instanceof Error ? error.message : error);
  process.exit(1);
});
