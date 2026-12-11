import { Prisma } from '@prisma/client';
import request from 'supertest';
import { expect, vi } from 'vitest';
import { hashPassword } from '../../src/utils/password';
import { addDaysToKey, todayKeyInSaoPaulo } from '../../src/utils/supplierDocumentDates';

// Mock compartilhado dos testes de rota do IQ Indent (clientes, fornecedores, produtos, importacao e solicitacoes).
// Cada arquivo de teste declara, no topo:
//   vi.mock('../src/lib/prisma', async () => (await import('./helpers/indentRoutesMock')).createIndentPrismaModule());
// e chama `beforeEach(resetIndentMocks)`.
// ATENCAO: este modulo NAO importa `src/app` nem `src/lib/prisma` de forma estatica (o vi.mock carrega este arquivo
// enquanto resolve o prisma: um import estatico viraria ciclo). O `app` entra por import dinamico em `call`/`loginAs`.

export type Mock = ReturnType<typeof vi.fn>;

export interface SourceMock {
  findMany: Mock;
  count: Mock;
  create: Mock;
  createMany: Mock;
  update: Mock;
  updateMany: Mock;
  delete: Mock;
  deleteMany: Mock;
  upsert: Mock;
}

// Delegates de ORIGEM do IntelliQuote (Supplier/SupplierContact/CatalogItem): so leitura. As fns de
// escrita existem apenas como espioes para provar que a importacao nunca escreve neles.
const readOnlySource = (): SourceMock => ({
  findMany: vi.fn(),
  count: vi.fn(),
  create: vi.fn(),
  createMany: vi.fn(),
  update: vi.fn(),
  updateMany: vi.fn(),
  delete: vi.fn(),
  deleteMany: vi.fn(),
  upsert: vi.fn(),
});

// Delegates da integracao Pipedrive (PR 5a.2): a varredura le/escreve pelo `prisma` e pelo `tx`; os dois usam o mesmo conjunto.
function pipedriveDelegates() {
  return {
    indentPipedriveDeal: { findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    indentPipedriveEvent: { create: vi.fn(), findFirst: vi.fn() },
    indentPendingOrg: { findFirst: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), count: vi.fn() },
    indentIntegrationConfig: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), upsert: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  };
}

const tx = {
  indentClient: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
  indentClientSupplierRule: { deleteMany: vi.fn(), createMany: vi.fn() },
  indentSupplier: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    createManyAndReturn: vi.fn(),
  },
  indentProduct: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    createManyAndReturn: vi.fn(),
  },
  indentSupplierProduct: { findMany: vi.fn(), count: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
  indentSequence: { findUnique: vi.fn() },
  indentRequest: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    aggregate: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  ...pipedriveDelegates(),
  indentRequestItem: { update: vi.fn(), updateMany: vi.fn(), aggregate: vi.fn(), count: vi.fn(), create: vi.fn(), createMany: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn() },
  indentQuote: {
    create: vi.fn(),
    createMany: vi.fn(),
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    update: vi.fn(),
    aggregate: vi.fn(),
  },
  indentQuoteItem: { createMany: vi.fn(), update: vi.fn(), create: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn() },
  // PR 4 (envio e portal do fornecedor)
  indentPortalToken: { create: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), count: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  indentMailLog: { create: vi.fn(), findMany: vi.fn() },
  indentPortalResponse: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  indentPortalResponseItem: { deleteMany: vi.fn(), createMany: vi.fn() },
  indentPortalResponseRevision: { create: vi.fn() },
  indentPortalAttachment: { findMany: vi.fn(), count: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
  indentPortalAttachmentFile: { create: vi.fn() },
  supplier: readOnlySource(),
  supplierContact: readOnlySource(),
  catalogItem: readOnlySource(),
  auditLog: { create: vi.fn() },
  $queryRaw: vi.fn(),
  $executeRaw: vi.fn(),
};

const prisma = {
  user: { findUnique: vi.fn(), findFirst: vi.fn() },
  session: {
    create: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  indentClient: { findMany: vi.fn(), count: vi.fn() },
  indentSupplier: { findMany: vi.fn(), count: vi.fn(), findUnique: vi.fn() },
  indentProduct: { findMany: vi.fn(), count: vi.fn() },
  indentClientSupplierRule: { findMany: vi.fn() },
  indentRequest: { findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn() },
  ...pipedriveDelegates(),
  indentQuote: { findMany: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn() },
  indentPortalToken: { findMany: vi.fn(), count: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  indentMailLog: { update: vi.fn(), findMany: vi.fn(), findFirst: vi.fn() },
  indentPortalResponse: { findUnique: vi.fn() },
  indentPortalAttachment: { findMany: vi.fn(), findFirst: vi.fn() },
  indentPortalAccessLog: { create: vi.fn() },
  supplier: readOnlySource(),
  supplierContact: readOnlySource(),
  catalogItem: readOnlySource(),
  quoteRequest: {},
  quoteResponse: {},
  $transaction: vi.fn(async (cb: (t: unknown) => unknown) => cb(tx)),
  $queryRaw: vi.fn(),
  $executeRaw: vi.fn(),
  __tx: tx,
};

export const prismaMock = prisma as unknown as {
  user: { findUnique: Mock; findFirst: Mock };
  session: { create: Mock };
  indentClient: { findMany: Mock; count: Mock };
  indentSupplier: { findMany: Mock; count: Mock; findUnique: Mock };
  indentProduct: { findMany: Mock; count: Mock };
  indentClientSupplierRule: { findMany: Mock };
  indentRequest: { findUnique: Mock; findMany: Mock; count: Mock };
  indentPipedriveDeal: { findUnique: Mock; findMany: Mock; create: Mock; update: Mock; updateMany: Mock };
  indentPipedriveEvent: { create: Mock; findFirst: Mock };
  indentPendingOrg: { findFirst: Mock; findMany: Mock; findUnique: Mock; create: Mock; update: Mock; count: Mock };
  indentIntegrationConfig: { findUnique: Mock; findUniqueOrThrow: Mock; upsert: Mock; update: Mock; updateMany: Mock };
  indentQuote: { findMany: Mock; findUnique: Mock; findFirst: Mock };
  indentPortalToken: { findMany: Mock; count: Mock; updateMany: Mock; findUnique: Mock; update: Mock };
  indentMailLog: { update: Mock; findMany: Mock; findFirst: Mock };
  indentPortalResponse: { findUnique: Mock };
  indentPortalAttachment: { findMany: Mock; findFirst: Mock };
  indentPortalAccessLog: { create: Mock };
  supplier: SourceMock;
  supplierContact: SourceMock;
  catalogItem: SourceMock;
  $transaction: Mock;
  $queryRaw: Mock;
  $executeRaw: Mock;
  __tx: typeof tx;
};

export { tx };

/** Fabrica do `vi.mock('../src/lib/prisma', ...)`. */
export function createIndentPrismaModule() {
  return { prisma };
}

export const now = new Date('2026-11-12T12:00:00.000Z');

export function clientRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 3,
    name: 'Cliente Exemplo Ltda',
    cnpj: '11222333000181',
    city: 'Itajaí',
    ownerName: null,
    pipedriveOrgId: null,
    supplierRuleMode: 'LIVRE',
    ruleReason: null,
    isActive: true,
    createdAt: now,
    updatedAt: now,
    supplierRules: [] as Array<{ supplierId: number; supplier: { name: string } }>,
    ...overrides,
  };
}

export function supplierRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 5,
    name: 'Acme Chemicals',
    nameKey: 'acme chemicals',
    country: 'China',
    contactName: null,
    type: 'TRADING',
    defaultCurrency: 'USD',
    defaultIncoterm: 'CFR',
    hasPartnership: false,
    importedFromIq: false,
    isActive: true,
    createdAt: now,
    updatedAt: now,
    products: [
      { product: { id: 2, name: 'Zinco', isActive: true } },
      { product: { id: 1, name: 'Ácido cítrico', isActive: false } },
    ],
    ...overrides,
  };
}

export function productRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 2,
    name: 'Zinco',
    nameKey: 'zinco',
    acronym: null,
    manufacturer: null,
    cas: null,
    unit: 'kg',
    synonyms: [] as string[],
    notes: null,
    origin: 'LIVRE',
    sourceRequestNumber: '270/26',
    importedFromIq: false,
    isActive: true,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

// O login tem rate limit: faz 1 login real por papel e reaproveita o cookie nos demais testes.
const cookieCache = new Map<string, string>();

export async function getApp() {
  return (await import('../../src/app')).app;
}

export async function loginAs(role: string): Promise<string> {
  const passwordHash = await hashPassword('ChangeMe123!');
  const user = {
    id: 7,
    name: role,
    email: `${role}@intelliquote.local`,
    passwordHash,
    isActive: true,
    role: { name: role },
  };
  prismaMock.user.findUnique.mockResolvedValue(user);
  prismaMock.user.findFirst.mockResolvedValue(user);
  prismaMock.session.create.mockImplementation(({ data }: { data: { id: string } }) =>
    Promise.resolve({ id: data.id }),
  );
  const cached = cookieCache.get(role);
  if (cached) return cached;
  const app = await getApp();
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: user.email, password: 'ChangeMe123!' });
  if (res.status !== 200) throw new Error(`login ${role} falhou: ${res.status}`);
  const cookie = ((res.headers['set-cookie'] as string[]) ?? [])
    .map((c) => c.split(';')[0])
    .join('; ');
  cookieCache.set(role, cookie);
  return cookie;
}

export type Method = 'get' | 'post' | 'put' | 'delete';

export async function call(method: Method, path: string, cookie: string, body?: unknown) {
  const app = await getApp();
  const req = request(app)[method](`/api/v1/indent${path}`).set('Cookie', cookie);
  return method === 'get' ? req : req.send((body ?? {}) as object);
}

export function auditActions(): string[] {
  return tx.auditLog.create.mock.calls.map(
    (c) => (c[0] as { data: { action: string } }).data.action,
  );
}

export function auditCall(action: string) {
  const found = tx.auditLog.create.mock.calls.find(
    (c) => (c[0] as { data: { action: string } }).data.action === action,
  );
  return (found?.[0] as { data: Record<string, unknown> } | undefined)?.data;
}

export function uniqueError(target: string[]) {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
    meta: { target },
  });
}

export function expectNoWrites() {
  expect(tx.auditLog.create).not.toHaveBeenCalled();
  expect(tx.indentClient.create).not.toHaveBeenCalled();
  expect(tx.indentClient.update).not.toHaveBeenCalled();
  expect(tx.indentSupplier.create).not.toHaveBeenCalled();
  expect(tx.indentSupplier.update).not.toHaveBeenCalled();
  expect(tx.indentProduct.create).not.toHaveBeenCalled();
  expect(tx.indentProduct.update).not.toHaveBeenCalled();
  expect(tx.indentProduct.delete).not.toHaveBeenCalled();
  expect(tx.indentClientSupplierRule.deleteMany).not.toHaveBeenCalled();
  expect(tx.indentSupplierProduct.deleteMany).not.toHaveBeenCalled();
}

/** `beforeEach` comum a todos os arquivos de teste de rota do Indent. */
export function resetIndentMocks() {
  vi.clearAllMocks();

  tx.auditLog.create.mockResolvedValue({});
  tx.indentClient.findUnique.mockResolvedValue(clientRow());
  tx.indentClient.findMany.mockResolvedValue([]);
  tx.indentClient.create.mockResolvedValue(clientRow());
  tx.indentClient.update.mockResolvedValue(clientRow());
  tx.indentClientSupplierRule.deleteMany.mockResolvedValue({ count: 0 });
  tx.indentClientSupplierRule.createMany.mockResolvedValue({ count: 0 });
  tx.indentSupplier.findUnique.mockResolvedValue(supplierRow());
  tx.indentSupplier.findMany.mockResolvedValue([]);
  tx.indentSupplier.count.mockResolvedValue(0);
  tx.indentSupplier.create.mockResolvedValue(supplierRow());
  tx.indentSupplier.update.mockResolvedValue(supplierRow());
  tx.indentSupplier.createManyAndReturn.mockResolvedValue([]);
  tx.indentProduct.findUnique.mockResolvedValue(productRow());
  tx.indentProduct.findMany.mockResolvedValue([]);
  tx.indentProduct.count.mockResolvedValue(0);
  tx.indentProduct.create.mockResolvedValue(productRow({ origin: 'CADASTRADO' }));
  tx.indentProduct.update.mockResolvedValue(productRow());
  tx.indentProduct.delete.mockResolvedValue(productRow());
  tx.indentProduct.createManyAndReturn.mockResolvedValue([]);
  tx.indentSupplierProduct.findMany.mockResolvedValue([]);
  tx.indentSupplierProduct.count.mockResolvedValue(0);
  tx.indentRequestItem.count.mockResolvedValue(0);
  tx.indentSupplierProduct.deleteMany.mockResolvedValue({ count: 0 });
  tx.indentSupplierProduct.createMany.mockResolvedValue({ count: 0 });
  tx.supplier.findMany.mockResolvedValue([]);
  tx.catalogItem.findMany.mockResolvedValue([]);

  prismaMock.indentClient.findMany.mockResolvedValue([clientRow()]);
  prismaMock.indentClient.count.mockResolvedValue(1);
  prismaMock.indentSupplier.findMany.mockResolvedValue([supplierRow()]);
  prismaMock.indentSupplier.count.mockResolvedValue(1);
  prismaMock.indentProduct.findMany.mockResolvedValue([]);
  prismaMock.indentProduct.count.mockResolvedValue(0);
  prismaMock.indentClientSupplierRule.findMany.mockResolvedValue([]);
  prismaMock.indentIntegrationConfig.findUnique.mockResolvedValue(null); // sem configuracao = prazo interno 2
  prismaMock.supplier.findMany.mockResolvedValue([]);
  prismaMock.supplier.count.mockResolvedValue(0);
  prismaMock.catalogItem.findMany.mockResolvedValue([]);
  prismaMock.catalogItem.count.mockResolvedValue(0);
}

// ---- Solicitacoes do Indent (PR 2): fixtures e defaults dos mocks novos ----
export const YEAR = Number(todayKeyInSaoPaulo(new Date()).slice(0, 4));
export const YY = String(YEAR % 100).padStart(2, '0');
export const NUMBER_277 = `277/${YY}`;

export function itemRow(id: number, productId: number | null, overrides: Record<string, unknown> = {}) {
  return {
    id,
    requestId: 11,
    position: id - 21,
    description: productId === 2 ? 'Zinco' : 'Ácido cítrico',
    productId,
    quantityKg: '25000',
    confirmed: true,
    source: 'MANUAL',
    noteLine: null as number | null,
    product:
      productId === null
        ? null
        : { id: productId, name: productId === 2 ? 'Zinco' : 'Ácido cítrico', cas: '7440-66-6', origin: 'CADASTRADO' },
    ...overrides,
  };
}

// Serve o detalhe, as opcoes de fornecedor e o `generate` (todos leem o mesmo formato basico).
export function requestRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 11,
    processNumber: NUMBER_277,
    processYear: YEAR,
    processSeq: 277,
    origin: 'IQ_INDENT',
    pipedriveDealId: null,
    dealTitle: null,
    dealType: null,
    rawNote: null,
    ownerName: 'comprador',
    createdByName: 'comprador',
    status: 'NOVA',
    clientId: 3,
    createdAt: now,
    stageEnteredAt: now,
    statusChangedAt: now,
    referenceAlert: null as string | null,
    revisionAlertAt: null as Date | null,
    noteChangedAt: null as Date | null,
    noteIncoterm: null as string | null,
    noteDestination: null as string | null,
    noteSupplierHint: null as string | null,
    pipedriveDeals: [] as Array<{ currentRevision: number | null }>,
    pendingOrgs: [] as Array<{ id: number; candidates: unknown }>,
    client: {
      id: 3,
      name: 'Cliente Exemplo Ltda',
      cnpj: '11222333000181',
      city: 'Itajaí',
      pipedriveOrgId: null,
      supplierRuleMode: 'LIVRE',
      ruleReason: null,
      supplierRules: [] as Array<{ supplierId: number; supplier: { name: string } }>,
    },
    items: [itemRow(21, 2), itemRow(22, 4)],
    quotes: [] as Array<Record<string, unknown>>,
    ...overrides,
  };
}

export function restrictedClient(mode: 'APROVADOS' | 'BLOQUEIO', supplierIds: number[]) {
  return {
    id: 3,
    name: 'Cliente Exemplo Ltda',
    cnpj: '11222333000181',
    city: 'Itajaí',
    pipedriveOrgId: null,
    supplierRuleMode: mode,
    ruleReason: 'Política interna',
    supplierRules: supplierIds.map((supplierId) => ({ supplierId, supplier: { name: `Fornecedor ${supplierId}` } })),
  };
}

export function genSupplier(id: number, name: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name,
    isActive: true,
    defaultCurrency: 'USD',
    defaultIncoterm: 'CFR',
    ...overrides,
  };
}

export function optionSupplier(id: number, name: string, productIds: number[], overrides: Record<string, unknown> = {}) {
  return {
    id,
    name,
    country: 'China',
    type: 'TRADING',
    hasPartnership: false,
    defaultCurrency: 'USD',
    defaultIncoterm: 'CFR',
    products: productIds.map((productId) => ({ productId })),
    ...overrides,
  };
}

export function listRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 11,
    processNumber: NUMBER_277,
    createdAt: now,
    stageEnteredAt: now,
    origin: 'IQ_INDENT',
    pipedriveDealId: null,
    ownerName: 'comprador',
    status: 'NOVA',
    clientId: 3,
    client: { id: 3, name: 'Cliente Exemplo Ltda', city: 'Itajaí', supplierRuleMode: 'LIVRE' },
    items: [
      { description: 'zinco', quantityKg: '25000', product: { name: 'Zinco' } },
      { description: 'Item livre X', quantityKg: '500.5', product: null },
    ],
    quotes: [] as Array<{ status: string }>,
    ...overrides,
  };
}

/** `beforeEach` dos testes de solicitacao: os defaults do Indent + os dos delegates novos. */
export function resetRequestMocks() {
  resetIndentMocks();

  resetIndentMocks();

  prismaMock.indentRequest.findMany.mockResolvedValue([]);
  prismaMock.indentRequest.count.mockResolvedValue(0);
  prismaMock.indentRequest.findUnique.mockResolvedValue(requestRow());
  prismaMock.indentSupplier.findMany.mockResolvedValue([optionSupplier(5, 'Acme Chemicals', [2])]);

  tx.$queryRaw.mockResolvedValue([{ lastNumber: 276 }]);
  tx.$executeRaw.mockResolvedValue(1);
  tx.indentRequest.aggregate.mockResolvedValue({ _max: { processSeq: null } });
  tx.indentRequest.create.mockResolvedValue(requestRow());
  tx.indentRequest.update.mockResolvedValue({});
  tx.indentRequest.findUnique.mockResolvedValue(requestRow());
  tx.indentRequestItem.updateMany.mockResolvedValue({ count: 1 });
  tx.indentClient.findUnique.mockResolvedValue(clientRow());
  tx.indentProduct.findMany.mockResolvedValue([{ id: 2, isActive: true }]);
  tx.indentProduct.create.mockResolvedValue(productRow({ id: 31, origin: 'LIVRE' }));
  tx.indentSupplier.findMany.mockResolvedValue([genSupplier(5, 'Acme Chemicals'), genSupplier(6, 'Beta Corp')]);
  tx.indentQuote.create.mockImplementation(({ data }: { data: { supplierId: number } }) =>
    Promise.resolve({ id: 100 + data.supplierId }),
  );
}

// ---- Casos compartilhados dos testes de solicitacao ----
export const VALID_BODY = { clientId: 3, items: [{ productId: 2, description: 'Zinco', quantityKg: 25000 }] };

export const ENDPOINTS: Array<{ method: Method; path: string; body?: unknown; leitura: boolean }> = [
  { method: 'get', path: '/requests', leitura: true },
  { method: 'get', path: '/requests/new-count', leitura: true },
  { method: 'get', path: '/requests/client-options', leitura: true },
  { method: 'get', path: '/requests/11', leitura: true },
  { method: 'get', path: '/requests/11/supplier-options', leitura: true },
  { method: 'post', path: '/requests', body: VALID_BODY, leitura: false },
  { method: 'post', path: '/requests/11/items/confirm', body: { itemIds: [21] }, leitura: false },
  { method: 'post', path: '/requests/11/quotes', body: { suppliers: [{ supplierId: 5 }] }, leitura: false },
];

export function expectNoRequestWrites() {
  expect(tx.auditLog.create).not.toHaveBeenCalled();
  expect(tx.indentRequest.create).not.toHaveBeenCalled();
  expect(tx.indentRequest.update).not.toHaveBeenCalled();
  expect(tx.indentRequestItem.updateMany).not.toHaveBeenCalled();
  expect(tx.indentQuote.create).not.toHaveBeenCalled();
  expect(tx.indentProduct.create).not.toHaveBeenCalled();
}

// ---- Cotacoes do Indent (PR 3): fixtures e defaults ----
// Datas relativas ao relogio REAL (os servicos usam `new Date()`): os testes nao dependem do dia em que rodam.
export function dayKey(offsetDays: number): string {
  return addDaysToKey(todayKeyInSaoPaulo(new Date()), offsetDays);
}

export function quoteItemRow(id: number, requestItemId: number, overrides: Record<string, unknown> = {}) {
  const request = itemRow(requestItemId, requestItemId === 22 ? 4 : 2);
  return {
    id,
    quoteId: 100,
    requestItemId,
    quantityKg: null as unknown,
    packaging: null as string | null,
    fobPricePerKg: null as string | null,
    cfrPricePerKg: null as string | null,
    requestItem: {
      id: request.id,
      description: request.description,
      quantityKg: request.quantityKg,
      position: request.position,
      productId: request.productId,
      product: request.product,
    },
    ...overrides,
  };
}

export function quoteRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 100,
    requestId: 11,
    supplierId: 5,
    status: 'RASCUNHO',
    revision: 1,
    currency: 'USD',
    incoterm: 'CFR',
    destination: null as string | null,
    exceptionReason: null as string | null,
    exceptionById: null as number | null,
    exceptionByName: null as string | null,
    exceptionAt: null as Date | null,
    createdById: 7,
    baseQuoteId: null as number | null,
    sentAt: null as Date | null,
    respondedAt: null as Date | null,
    decidedAt: null as Date | null,
    validUntil: null as Date | null,
    productionLeadTimeDays: null as number | null,
    paymentTerms: null as string | null,
    manufacturer: null as string | null,
    notes: null as string | null,
    revisionReason: null as string | null,
    createdAt: new Date(Date.now() - 3 * 24 * 3600 * 1000),
    updatedAt: now,
    request: {
      id: 11,
      processNumber: NUMBER_277,
      status: 'COTACAO',
      client: { id: 3, name: 'Cliente Exemplo Ltda', city: 'Itajaí', supplierRuleMode: 'LIVRE' },
    },
    supplier: { id: 5, name: 'Acme Chemicals', country: 'China', contactName: null, hasPartnership: false, type: 'TRADING' },
    items: [quoteItemRow(201, 21), quoteItemRow(202, 22)],
    ...overrides,
  };
}

/** Cotacao ENVIADA ha 2 dias (a que recebe o registro de resposta). */
export function sentQuote(overrides: Record<string, unknown> = {}) {
  return quoteRow({ status: 'ENVIADA', sentAt: new Date(Date.now() - 2 * 24 * 3600 * 1000), ...overrides });
}

/** A cotacao ACEITA de outra solicitacao-irma (formato do select do aceite unico). */
export function acceptedRow(overrides: Record<string, unknown> = {}) {
  return { id: 150, revision: 1, supplier: { name: 'Beta Corp' }, request: { processNumber: NUMBER_277 }, ...overrides };
}

/** `beforeEach` dos testes de cotacao: os defaults do Indent + os dos delegates de cotacao. */
export function resetQuoteMocks() {
  resetIndentMocks();

  prismaMock.indentQuote.findMany.mockResolvedValue([]);
  prismaMock.indentQuote.findUnique.mockResolvedValue(quoteRow());
  prismaMock.indentQuote.findFirst.mockResolvedValue(null);

  tx.$queryRaw.mockResolvedValue([{ requestId: 11 }]);
  tx.indentQuote.findUnique.mockResolvedValue(quoteRow());
  tx.indentQuote.findFirst.mockResolvedValue(null);
  tx.indentQuote.update.mockResolvedValue({});
  tx.indentQuote.aggregate.mockResolvedValue({ _max: { revision: 1 } });
  tx.indentQuote.create.mockResolvedValue({ id: 150 });
  tx.indentQuoteItem.update.mockResolvedValue({});
  tx.indentQuoteItem.create.mockResolvedValue({ id: 203 });
  tx.indentRequestItem.aggregate.mockResolvedValue({ _max: { position: 1 } });
  tx.indentRequestItem.create.mockResolvedValue({ id: 23 });
  tx.indentRequestItem.findMany.mockResolvedValue([]);
  tx.indentRequestItem.deleteMany.mockResolvedValue({ count: 0 });
  tx.indentQuoteItem.deleteMany.mockResolvedValue({ count: 0 });
  tx.indentQuoteItem.findMany.mockResolvedValue([]);
  tx.indentRequest.update.mockResolvedValue({});
  tx.indentProduct.findMany.mockResolvedValue([]);
  tx.indentProduct.create.mockResolvedValue(productRow({ id: 31, origin: 'LIVRE' }));
}

export const QUOTE_ROUTES: Array<{ method: Method; path: string; body?: unknown; leitura: boolean }> = [
  { method: 'get', path: '/quotes', leitura: true },
  { method: 'get', path: '/quotes/100', leitura: true },
  { method: 'post', path: '/quotes/100/mark-sent', body: { sentOn: '2026-11-13' }, leitura: false },
  { method: 'post', path: '/quotes/100/items', body: { description: 'Item X', quantityKg: 10 }, leitura: false },
  { method: 'put', path: '/quotes/100/items', body: { items: [{ requestItemId: 21, quantityKg: 10 }] }, leitura: false },
  { method: 'post', path: '/quotes/100/response', body: {}, leitura: false },
  { method: 'post', path: '/quotes/100/accept', leitura: false },
  { method: 'post', path: '/quotes/100/refuse', leitura: false },
  { method: 'post', path: '/quotes/100/revision', leitura: false },
];

export function expectNoQuoteWrites() {
  expect(tx.auditLog.create).not.toHaveBeenCalled();
  expect(tx.indentQuote.update).not.toHaveBeenCalled();
  expect(tx.indentQuote.create).not.toHaveBeenCalled();
  expect(tx.indentQuoteItem.update).not.toHaveBeenCalled();
  expect(tx.indentQuoteItem.create).not.toHaveBeenCalled();
  expect(tx.indentQuoteItem.deleteMany).not.toHaveBeenCalled();
  expect(tx.indentRequestItem.create).not.toHaveBeenCalled();
  expect(tx.indentRequestItem.update).not.toHaveBeenCalled();
  expect(tx.indentRequestItem.deleteMany).not.toHaveBeenCalled();
  expect(tx.indentRequest.update).not.toHaveBeenCalled();
  expect(tx.indentProduct.create).not.toHaveBeenCalled();
}

// ---- Banco em memoria da integracao Pipedrive (PR 5a.2): os testes da sincronizacao usam estado de verdade (idempotencia, revisao) ----
/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;
type Where = Record<string, any>;

export const fake = {
  requests: [] as Row[],
  items: [] as Row[],
  mirrors: [] as Row[],
  events: [] as Row[],
  pendings: [] as Row[],
  clients: [] as Row[],
  products: [] as Row[],
  config: null as Row | null,
  sequence: new Map<number, number>(),
  claimTaken: false,
  ids: { request: 1, item: 1, mirror: 1, pending: 1, event: 1 },
};

export function resetFakeDb() {
  Object.assign(fake, {
    requests: [],
    items: [],
    mirrors: [],
    events: [],
    pendings: [],
    clients: [],
    products: [],
    config: null,
    sequence: new Map<number, number>(),
    claimTaken: false,
    ids: { request: 1, item: 1, mirror: 1, pending: 1, event: 1 },
  });
}

function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
      if ('in' in cond) return (cond.in as unknown[]).includes(row[key]);
      if ('notIn' in cond) return !(cond.notIn as unknown[]).includes(row[key]);
      if ('not' in cond) return row[key] !== cond.not;
    }
    return row[key] === cond;
  });
}

const requestOut = (row: Row | undefined) =>
  row ? { ...row, items: fake.items.filter((item) => item.requestId === row.id).map((item) => ({ ...item })) } : null;
const mirrorOut = (row: Row) => ({
  ...row,
  request: row.requestId ? requestOut(fake.requests.find((request) => request.id === row.requestId)) : null,
});

/** Liga os delegates do `prisma` e do `tx` (mesmo estado) ao banco em memoria. Chamar depois de `resetIndentMocks`. */
export function installFakeDb() {
  const impl: Record<string, Record<string, (args: any) => Promise<unknown>>> = {
    indentPipedriveDeal: {
      findUnique: async ({ where }) => {
        const row = fake.mirrors.find((mirror) => mirror.dealId === where.dealId);
        return row ? mirrorOut(row) : null;
      },
      findMany: async ({ where, take }) =>
        fake.mirrors
          .filter((mirror) => matches(mirror, where))
          .slice(0, take ?? 1000)
          .map(mirrorOut),
      create: async ({ data }) => {
        const row = { id: fake.ids.mirror++, orgIds: [], leftStageAt: null, notFoundAt: null, ...data };
        fake.mirrors.push(row);
        return { ...row };
      },
      update: async ({ where, data }) => Object.assign(fake.mirrors.find((mirror) => mirror.dealId === where.dealId) as Row, data),
      updateMany: async ({ where, data }) => {
        const found = fake.mirrors.filter((mirror) => matches(mirror, where));
        found.forEach((mirror) => Object.assign(mirror, data));
        return { count: found.length };
      },
    },
    indentRequest: {
      findUnique: async ({ where }) =>
        requestOut(
          fake.requests.find(
            (row) =>
              (where.id !== undefined && row.id === where.id) ||
              (where.processNumber !== undefined && row.processNumber === where.processNumber) ||
              (where.pipedriveDealId !== undefined && row.pipedriveDealId === where.pipedriveDealId),
          ),
        ),
      create: async ({ data }) => {
        const { items, ...scalars } = data;
        if (scalars.processNumber && fake.requests.some((row) => row.processNumber === scalars.processNumber)) {
          throw uniqueError(['processNumber']);
        }
        if (scalars.pipedriveDealId && fake.requests.some((row) => row.pipedriveDealId === scalars.pipedriveDealId)) {
          throw uniqueError(['pipedriveDealId']);
        }
        const row = { id: fake.ids.request++, status: 'NOVA', referenceAlert: null, noteHash: null, ...scalars };
        fake.requests.push(row);
        for (const item of items?.create ?? []) fake.items.push({ id: fake.ids.item++, requestId: row.id, ...item });
        return { ...row };
      },
      update: async ({ where, data }) => Object.assign(fake.requests.find((row) => row.id === where.id) as Row, data),
    },
    indentRequestItem: {
      deleteMany: async ({ where }) => {
        const gone = fake.items.filter((item) => matches(item, where));
        fake.items = fake.items.filter((item) => !gone.includes(item));
        return { count: gone.length };
      },
      createMany: async ({ data }) => {
        for (const item of data) fake.items.push({ id: fake.ids.item++, ...item });
        return { count: data.length };
      },
    },
    indentClient: {
      findUnique: async ({ where }) => fake.clients.find((row) => row.pipedriveOrgId === where.pipedriveOrgId) ?? null,
      findFirst: async ({ where }) => fake.clients.find((row) => matches(row, where)) ?? null,
      update: async ({ where, data }) => Object.assign(fake.clients.find((row) => row.id === where.id) as Row, data),
    },
    indentPendingOrg: {
      findFirst: async ({ where }) => fake.pendings.find((row) => matches(row, where)) ?? null,
      create: async ({ data }) => {
        const row = { id: fake.ids.pending++, status: 'OPEN', ...data };
        fake.pendings.push(row);
        return { ...row };
      },
      count: async ({ where }) => fake.pendings.filter((row) => matches(row, where)).length,
    },
    indentPipedriveEvent: {
      create: async ({ data }) => {
        fake.events.push({ id: fake.ids.event++, ...data });
        return {};
      },
      findFirst: async ({ where }) => fake.events.find((row) => matches(row, where)) ?? null,
    },
    indentProduct: { findMany: async () => fake.products.map((row) => ({ ...row })) },
    indentIntegrationConfig: {
      findUnique: async () => (fake.config ? { ...fake.config } : null),
      findUniqueOrThrow: async () => ({ ...(fake.config as Row) }),
      upsert: async ({ create }) => {
        fake.config ??= {
          slaBusinessDays: 2,
          connectionStatus: 'not_configured',
          lastSyncNewDeals: 0,
          lastSyncErrors: 0,
          lastSyncMissed: 0,
          pipelineName: null,
          ...create,
        };
        return { ...fake.config };
      },
      update: async ({ data }) => Object.assign(fake.config as Row, data),
      updateMany: async ({ data }) => {
        Object.assign(fake.config ?? {}, data);
        return { count: fake.config ? 1 : 0 };
      },
    },
  };

  for (const [delegate, methods] of Object.entries(impl)) {
    for (const [method, fn] of Object.entries(methods)) {
      for (const target of [tx, prisma] as any[]) {
        target[delegate] ??= {};
        target[delegate][method] ??= vi.fn();
        target[delegate][method].mockImplementation(fn);
      }
    }
  }

  const execute = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const sql = strings.join('?');
    if (sql.includes('INSERT INTO "IndentSequence"')) {
      fake.sequence.set(values[0] as number, fake.sequence.get(values[0] as number) ?? 0);
    } else if (sql.includes('UPDATE "IndentSequence"')) {
      // Le o SQL: so GREATEST(...) nunca desce o contador; atribuicao simples (regressao) sobrescreve.
      const previous = fake.sequence.get(values[1] as number) ?? 0;
      fake.sequence.set(values[1] as number, sql.includes('GREATEST(') ? Math.max(previous, values[0] as number) : (values[0] as number));
    } else if (sql.includes('"sweepLockedUntil" = now()')) {
      if (fake.claimTaken) return 0;
      fake.claimTaken = true;
    } else if (sql.includes('"sweepLockedUntil" = NULL')) {
      fake.claimTaken = false;
    }
    return 1;
  };
  const query = async (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.join('?').includes('"IndentSequence"') ? [{ lastNumber: fake.sequence.get(values[0] as number) ?? 0 }] : [{ id: 1 }];

  for (const target of [tx, prisma] as any[]) {
    target.$executeRaw.mockImplementation(execute);
    target.$queryRaw.mockImplementation(query);
  }
}
