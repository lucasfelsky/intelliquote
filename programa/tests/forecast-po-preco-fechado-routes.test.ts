import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError } from '../src/utils/http';
import { hashPassword } from '../src/utils/password';

// O arquivo faz varios logins: sobe o limite do rate limit de /auth/login.
vi.hoisted(() => {
  process.env.AUTH_RATE_LIMIT_MAX = '1000';
});

vi.mock('../src/lib/prisma', () => {
  const prisma = {
    user: { findUnique: vi.fn(), findFirst: vi.fn() },
    session: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    auditLog: { create: vi.fn() },
  };
  return { prisma };
});

vi.mock('../src/services/ForecastPoDiretaService', () => ({
  ForecastPoDiretaService: { enviar: vi.fn(), destinatarios: vi.fn(), cotadosElegiveis: vi.fn(), poConjuntaDaProposta: vi.fn() },
}));

import { app } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { ForecastPoDiretaService } from '../src/services/ForecastPoDiretaService';
import { MENSAGEM_PO_JA_ENVIADA } from '../src/services/ForecastPurchaseOrderService';

type Mock = ReturnType<typeof vi.fn>;
const prismaMock = prisma as unknown as {
  user: { findUnique: Mock; findFirst: Mock };
  session: { create: Mock };
};
const enviar = ForecastPoDiretaService.enviar as unknown as Mock;
const destinatarios = ForecastPoDiretaService.destinatarios as unknown as Mock;
const cotadosElegiveis = ForecastPoDiretaService.cotadosElegiveis as unknown as Mock;
const poConjuntaDaProposta = ForecastPoDiretaService.poConjuntaDaProposta as unknown as Mock;

type Role = 'admin' | 'comprador' | 'gestor' | 'viewer' | 'comercial';

const PATH = '/api/v1/forecast/snapshots/7/po-preco-fechado';

// Dados SINTETICOS (repo publico). PDF minimo em base64 (so' passa pelo parser e pelo Zod; o servico esta mockado).
const corpo = (over: Record<string, unknown> = {}) => ({
  productId: 42,
  quantidadeKg: 25000,
  chaveEnvio: 'k-0123456789abcdef',
  subject: 'Purchase Order - PRODUTO A',
  message: 'Please confirm.',
  forwarderInfo: 'Forwarder Sintetico, contato@forwarder.example',
  fileName: 'PO-0001.pdf',
  contentBase64: Buffer.from('%PDF-1.4 sintetico').toString('base64'),
  fileType: 'application/pdf',
  fileSize: 18,
  ...over,
});

const resultado = (over: Record<string, unknown> = {}) => ({
  purchaseOrderId: 5,
  jaEnviada: false,
  registro: 'ok',
  qtdFinalKg: 25000,
  statusDaDecisao: 'po',
  fornecedor: 'FORNECEDOR SINTETICO',
  para: 'contato@fornecedor.example',
  copia: [],
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.session.create.mockResolvedValue({ id: 'session-1' });
  enviar.mockResolvedValue(resultado());
  destinatarios.mockResolvedValue({
    fornecedor: 'FORNECEDOR SINTETICO',
    to: { name: 'Mei', email: 'mei@fornecedor.example' },
    contactCc: [],
    comexCc: [],
    cc: [],
  });
});

describe('POST /forecast/snapshots/:id/po-preco-fechado - papeis', () => {
  it('sem login -> 401 sem chamar o servico', async () => {
    const res = await request(app).post(PATH).send(corpo());
    expect(res.status).toBe(401);
    expect(enviar).not.toHaveBeenCalled();
  });

  it.each(['gestor', 'viewer', 'comercial'] as Role[])('%s -> 403 sem enviar', async (role) => {
    const cookies = await loginAs(role);
    const res = await request(app).post(PATH).set('Cookie', cookies).send(corpo());
    expect(res.status).toBe(403);
    expect(enviar).not.toHaveBeenCalled();
  });

  it.each(['admin', 'comprador'] as Role[])('%s envia e recebe 201 com o resultado', async (role) => {
    const cookies = await loginAs(role);
    const res = await request(app).post(PATH).set('Cookie', cookies).send(corpo());
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ purchaseOrderId: 5, registro: 'ok', qtdFinalKg: 25000 });
    expect(enviar).toHaveBeenCalledTimes(1);
    const [snapshotId, input, user] = enviar.mock.calls[0]!;
    expect(snapshotId).toBe(7);
    // a forma antiga (productId + quantidadeKg) vira `itens` de 1
    expect(input).toMatchObject({ itens: [{ productId: 42, quantidadeKg: 25000 }], chaveEnvio: 'k-0123456789abcdef' });
    expect(input).not.toHaveProperty('productId');
    expect(user).toMatchObject({ id: 1 });
  });
});

describe('POST /forecast/snapshots/:id/po-preco-fechado - corpo e respostas', () => {
  it('a mesma chave ja enviada devolve 200 (nada foi enviado de novo)', async () => {
    enviar.mockResolvedValue(resultado({ jaEnviada: true }));
    const cookies = await loginAs('comprador');
    const res = await request(app).post(PATH).set('Cookie', cookies).send(corpo());
    expect(res.status).toBe(200);
    expect(res.body.data.jaEnviada).toBe(true);
  });

  it.each([
    ['quantidade zero', { quantidadeKg: 0 }],
    ['quantidade com 4 casas', { quantidadeKg: 1.2345 }],
    ['quantidade como texto', { quantidadeKg: '100' }],
    ['produto invalido', { productId: 0 }],
    ['chave curta', { chaveEnvio: 'curta' }],
    ['sem chave', { chaveEnvio: undefined }],
    ['PDF sem conteudo', { contentBase64: '' }],
    ['tipo que nao e PDF', { fileType: 'text/plain' }],
    ['preco no corpo (vem do cadastro)', { preco: 1.5 }],
    ['nonWinner (nao ha proposta)', { nonWinner: true }],
  ])('%s -> 400 sem enviar', async (_nome, over) => {
    const cookies = await loginAs('comprador');
    const res = await request(app).post(PATH).set('Cookie', cookies).send(corpo(over));
    expect(res.status).toBe(400);
    expect(typeof res.body.message).toBe('string');
    expect(enviar).not.toHaveBeenCalled();
  });

  it('quinzena invalida na URL -> 400', async () => {
    const cookies = await loginAs('comprador');
    const res = await request(app).post('/api/v1/forecast/snapshots/abc/po-preco-fechado').set('Cookie', cookies).send(corpo());
    expect(res.status).toBe(400);
    expect(enviar).not.toHaveBeenCalled();
  });

  it.each([
    [404, 'Quinzena não encontrada.'],
    [409, 'O item não é de preço fechado.'],
    [502, 'Falha ao enviar a Ordem de Compra.'],
  ])('erro %s do servico vira o mesmo status e a mensagem', async (status, message) => {
    enviar.mockRejectedValue(new HttpError(status, message));
    const cookies = await loginAs('comprador');
    const res = await request(app).post(PATH).set('Cookie', cookies).send(corpo());
    expect(res.status).toBe(status);
    expect(res.body.message).toBe(message);
  });

  it('item que ja tem PO enviada: o 409 do servico chega ao cliente com a mensagem do bloqueio', async () => {
    enviar.mockRejectedValue(new HttpError(409, MENSAGEM_PO_JA_ENVIADA));
    const cookies = await loginAs('comprador');
    const res = await request(app).post(PATH).set('Cookie', cookies).send(corpo());
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(MENSAGEM_PO_JA_ENVIADA);
    expect(res.body.message).toMatch(/já tem PO enviada/);
  });

  it('aceita um PDF de ~5 MB em base64 (parser proprio da rota, acima do global de 1 MB)', async () => {
    const grande = Buffer.alloc(5 * 1024 * 1024, 1).toString('base64');
    const cookies = await loginAs('comprador');
    const res = await request(app)
      .post(PATH)
      .set('Cookie', cookies)
      .send(corpo({ contentBase64: grande, fileSize: 5 * 1024 * 1024 }));
    expect(res.status).toBe(201);
  });
});

describe('GET /forecast/snapshots/:id/po-preco-fechado/destinatarios', () => {
  const URL_DEST = `${PATH}/destinatarios?productId=42`;

  it('sem login -> 401', async () => {
    expect((await request(app).get(URL_DEST)).status).toBe(401);
    expect(destinatarios).not.toHaveBeenCalled();
  });

  it.each(['gestor', 'viewer', 'comercial'] as Role[])('%s -> 403 (a lista expoe o fornecedor e seus contatos)', async (role) => {
    const cookies = await loginAs(role);
    expect((await request(app).get(URL_DEST).set('Cookie', cookies)).status).toBe(403);
    expect(destinatarios).not.toHaveBeenCalled();
  });

  it.each(['admin', 'comprador'] as Role[])('%s le os destinatarios', async (role) => {
    const cookies = await loginAs(role);
    const res = await request(app).get(URL_DEST).set('Cookie', cookies);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ fornecedor: 'FORNECEDOR SINTETICO', to: { email: 'mei@fornecedor.example' } });
    expect(destinatarios).toHaveBeenCalledWith(7, [42]);
  });

  it.each([['', 400], ['?productId=abc', 400], ['?productId=0', 400]])('productId %j -> %s sem consultar', async (consulta, status) => {
    const cookies = await loginAs('comprador');
    const res = await request(app).get(`${PATH}/destinatarios${consulta}`).set('Cookie', cookies);
    expect(res.status).toBe(status);
    expect(destinatarios).not.toHaveBeenCalled();
  });

  it('bloqueio do servico (409) vira 409 com a mensagem', async () => {
    destinatarios.mockRejectedValue(new HttpError(409, 'A fonte deste item não está ligada a um fornecedor do IntelliQuote.'));
    const cookies = await loginAs('comprador');
    const res = await request(app).get(URL_DEST).set('Cookie', cookies);
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/fornecedor/);
  });
});

describe('POST /forecast/snapshots/:id/po-preco-fechado - varios itens num envio', () => {
  const semItemSolto = () => {
    const c: Record<string, unknown> = corpo();
    delete c.productId;
    delete c.quantidadeKg;
    return c;
  };
  const comItens = (itens: unknown, over: Record<string, unknown> = {}) => ({ ...semItemSolto(), itens, ...over });

  it('aceita `itens` (varios produtos do mesmo envio) e entrega ao servico na ordem pedida', async () => {
    const cookies = await loginAs('comprador');
    const res = await request(app)
      .post(PATH)
      .set('Cookie', cookies)
      .send(comItens([{ productId: 42, quantidadeKg: 25000 }, { productId: 43, quantidadeKg: 1500.5 }]));
    expect(res.status).toBe(201);
    expect(enviar.mock.calls[0]![1]).toMatchObject({
      itens: [{ productId: 42, quantidadeKg: 25000 }, { productId: 43, quantidadeKg: 1500.5 }],
      chaveEnvio: 'k-0123456789abcdef',
    });
  });

  it.each([
    ['lista vazia', comItens([])],
    ['produto repetido', comItens([{ productId: 42, quantidadeKg: 1 }, { productId: 42, quantidadeKg: 2 }])],
    ['quantidade invalida num dos itens', comItens([{ productId: 42, quantidadeKg: 1 }, { productId: 43, quantidadeKg: 0 }])],
    ['produto invalido num dos itens', comItens([{ productId: 0, quantidadeKg: 1 }])],
    ['chave dos itens com preco no corpo', comItens([{ productId: 42, quantidadeKg: 1, preco: 3 }])],
    ['itens junto com productId solto', comItens([{ productId: 42, quantidadeKg: 1 }], { productId: 42, quantidadeKg: 1 })],
    ['sem nenhum item', semItemSolto()],
    ['so productId, sem quantidade', { ...semItemSolto(), productId: 42 }],
    ['chave com mais de 50 caracteres e varios itens', comItens([{ productId: 42, quantidadeKg: 1 }, { productId: 43, quantidadeKg: 1 }], { chaveEnvio: 'k'.repeat(51) })],
  ])('%s -> 400 sem enviar', async (_nome, body) => {
    const cookies = await loginAs('comprador');
    const res = await request(app).post(PATH).set('Cookie', cookies).send(body);
    expect(res.status).toBe(400);
    expect(enviar).not.toHaveBeenCalled();
  });

  it('mais de 50 itens -> 400', async () => {
    const cookies = await loginAs('comprador');
    const itens = Array.from({ length: 51 }, (_, i) => ({ productId: i + 1, quantidadeKg: 1 }));
    expect((await request(app).post(PATH).set('Cookie', cookies).send(comItens(itens))).status).toBe(400);
    expect(enviar).not.toHaveBeenCalled();
  });

  it('chave de 64 caracteres vale com UM item (a PO usa a chave como esta)', async () => {
    const cookies = await loginAs('comprador');
    expect((await request(app).post(PATH).set('Cookie', cookies).send(corpo({ chaveEnvio: 'k'.repeat(64) }))).status).toBe(201);
  });
});

describe('GET /forecast/snapshots/:id/po-preco-fechado/destinatarios - varios itens', () => {
  it('productIds=42,43,44 consulta os tres (sem repetidos) numa chamada so', async () => {
    const cookies = await loginAs('comprador');
    const res = await request(app).get(`${PATH}/destinatarios?productIds=42,43,43,44`).set('Cookie', cookies);
    expect(res.status).toBe(200);
    expect(destinatarios).toHaveBeenCalledWith(7, [42, 43, 44]);
  });

  it.each(['?productIds=42,abc', '?productIds=42,,43', '?productIds=0', `?productIds=${Array.from({ length: 51 }, (_, i) => i + 1).join(',')}`])('%s -> 400 sem consultar', async (consulta) => {
    const cookies = await loginAs('comprador');
    expect((await request(app).get(`${PATH}/destinatarios${consulta}`).set('Cookie', cookies)).status).toBe(400);
    expect(destinatarios).not.toHaveBeenCalled();
  });

  it('itens de fornecedores diferentes (409 do servico) viram 409 com a mensagem', async () => {
    destinatarios.mockRejectedValue(new HttpError(409, 'Os itens escolhidos são de fornecedores diferentes (A, B). A PO é por fornecedor: envie uma PO para cada um.'));
    const cookies = await loginAs('comprador');
    const res = await request(app).get(`${PATH}/destinatarios?productIds=42,43`).set('Cookie', cookies);
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/fornecedores diferentes/);
  });
});

describe('POST /forecast/snapshots/:id/po-preco-fechado - cotados (PO conjunta)', () => {
  const comCotados = (cotados: unknown, over: Record<string, unknown> = {}) => corpo({ cotados, ...over });

  it('aceita `cotados` e entrega ao servico junto com os itens de preco fechado', async () => {
    const cookies = await loginAs('comprador');
    const res = await request(app)
      .post(PATH)
      .set('Cookie', cookies)
      .send(comCotados([{ productId: 43, quoteResponseId: 500 }, { productId: 44, quoteResponseId: 501 }]));
    expect(res.status).toBe(201);
    expect(enviar.mock.calls[0]![1]).toMatchObject({
      itens: [{ productId: 42, quantidadeKg: 25000 }],
      cotados: [{ productId: 43, quoteResponseId: 500 }, { productId: 44, quoteResponseId: 501 }],
    });
  });

  it('corpo antigo, sem `cotados`, chega igual a hoje (sem a chave)', async () => {
    const cookies = await loginAs('comprador');
    await request(app).post(PATH).set('Cookie', cookies).send(corpo());
    expect(enviar.mock.calls[0]![1]).not.toHaveProperty('cotados');
  });

  it('o resultado do servico com `cotados` volta ao cliente', async () => {
    enviar.mockResolvedValue(resultado({ cotados: [{ productId: 43, quoteRequestId: 50, requestCode: 'COT-TESTE-50', registro: 'ok' }] }));
    const cookies = await loginAs('comprador');
    const res = await request(app).post(PATH).set('Cookie', cookies).send(comCotados([{ productId: 43, quoteResponseId: 500 }]));
    expect(res.body.data.cotados).toEqual([{ productId: 43, quoteRequestId: 50, requestCode: 'COT-TESTE-50', registro: 'ok' }]);
  });

  const itensFixos = (n: number) => Array.from({ length: n }, (_, i) => ({ productId: 1000 + i, quantidadeKg: 1 }));
  const cotadosN = (n: number) => Array.from({ length: n }, (_, i) => ({ productId: 2000 + i, quoteResponseId: 3000 + i }));
  const semItemSolto = () => {
    const c: Record<string, unknown> = corpo();
    delete c.productId;
    delete c.quantidadeKg;
    return c;
  };

  it.each([
    ['cotados vazio', comCotados([])],
    ['cotado repetido', comCotados([{ productId: 43, quoteResponseId: 500 }, { productId: 43, quoteResponseId: 501 }])],
    ['cotado que tambem e item de preco fechado (productId solto)', comCotados([{ productId: 42, quoteResponseId: 500 }])],
    ['proposta invalida (zero)', comCotados([{ productId: 43, quoteResponseId: 0 }])],
    ['proposta como texto', comCotados([{ productId: 43, quoteResponseId: '500' }])],
    ['proposta ausente', comCotados([{ productId: 43 }])],
    ['produto invalido', comCotados([{ productId: -1, quoteResponseId: 500 }])],
    ['chave desconhecida no cotado (preco nao vem do corpo)', comCotados([{ productId: 43, quoteResponseId: 500, preco: 1 }])],
    ['quantidade no cotado (vem da proposta)', comCotados([{ productId: 43, quoteResponseId: 500, quantidadeKg: 10 }])],
    ['cotados que nao e lista', comCotados({ productId: 43, quoteResponseId: 500 })],
    ['mais de 50 cotados', comCotados(cotadosN(51))],
    ['chave desconhecida no corpo', corpo({ cotado: [{ productId: 43, quoteResponseId: 500 }] })],
  ])('%s -> 400 sem enviar', async (_nome, body) => {
    const cookies = await loginAs('comprador');
    const res = await request(app).post(PATH).set('Cookie', cookies).send(body);
    expect(res.status).toBe(400);
    expect(enviar).not.toHaveBeenCalled();
  });

  it('o limite de 50 itens vale para fixos + cotados somados', async () => {
    const cookies = await loginAs('comprador');
    const corpoSoma = (fixos: number, cotados: number) => ({ ...semItemSolto(), itens: itensFixos(fixos), cotados: cotadosN(cotados), chaveEnvio: 'k'.repeat(40) });
    expect((await request(app).post(PATH).set('Cookie', cookies).send(corpoSoma(30, 21))).status).toBe(400);
    expect(enviar).not.toHaveBeenCalled();
    expect((await request(app).post(PATH).set('Cookie', cookies).send(corpoSoma(30, 20))).status).toBe(201);
  });

  it('cotado repetido entre `itens` e `cotados` -> 400', async () => {
    const cookies = await loginAs('comprador');
    const body = { ...semItemSolto(), itens: [{ productId: 42, quantidadeKg: 1 }, { productId: 43, quantidadeKg: 1 }], cotados: [{ productId: 43, quoteResponseId: 500 }] };
    expect((await request(app).post(PATH).set('Cookie', cookies).send(body)).status).toBe(400);
    expect(enviar).not.toHaveBeenCalled();
  });

  it('409 do servico (ex.: cotado de outro fornecedor) chega ao cliente com a mensagem', async () => {
    enviar.mockRejectedValue(new HttpError(409, 'PRODUTO COTADO: A proposta vencedora é de outro fornecedor (OUTRO FORNECEDOR). A PO é por fornecedor.'));
    const cookies = await loginAs('comprador');
    const res = await request(app).post(PATH).set('Cookie', cookies).send(comCotados([{ productId: 43, quoteResponseId: 500 }]));
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/outro fornecedor/);
  });
});

describe('GET /forecast/snapshots/:id/po-preco-fechado/destinatarios - cotados', () => {
  it('?cotados=43:500,44:501 vai ao servico como lista de { productId, quoteResponseId }', async () => {
    const cookies = await loginAs('comprador');
    const res = await request(app).get(`${PATH}/destinatarios?productIds=42&cotados=43:500,44:501`).set('Cookie', cookies);
    expect(res.status).toBe(200);
    expect(destinatarios).toHaveBeenCalledWith(7, [42], [{ productId: 43, quoteResponseId: 500 }, { productId: 44, quoteResponseId: 501 }]);
  });

  it.each(['43', '43:', ':500', '43:abc', '0:500', '43:0', '43:500:1', '43:500,', Array.from({ length: 51 }, (_, i) => `${i + 1}:5`).join(',')])('cotados=%s -> 400 sem consultar', async (cotados) => {
    const cookies = await loginAs('comprador');
    const res = await request(app).get(`${PATH}/destinatarios?productIds=42&cotados=${cotados}`).set('Cookie', cookies);
    expect(res.status).toBe(400);
    expect(destinatarios).not.toHaveBeenCalled();
  });
});

describe('GET /forecast/snapshots/:id/po-preco-fechado/cotados-elegiveis', () => {
  const URL_COT = `${PATH}/cotados-elegiveis?productIds=42`;
  const lista = {
    fornecedor: 'FORNECEDOR SINTETICO',
    cotados: [
      { productId: 43, productName: 'PRODUTO COTADO', quoteRequestId: 50, requestCode: 'COT-TESTE-50', quoteResponseId: 500, elegivel: true, motivo: null, quantidade: 5000, unidade: 'KG', preco: 1.5, moeda: 'USD', incoterm: 'FOB', tambemCobre: [{ productId: 44, nome: 'OUTRO PRODUTO COTADO', snapshotId: 7, mesmaQuinzena: true }] },
    ],
  };

  beforeEach(() => {
    cotadosElegiveis.mockResolvedValue(lista);
  });

  it('sem login -> 401', async () => {
    expect((await request(app).get(URL_COT)).status).toBe(401);
    expect(cotadosElegiveis).not.toHaveBeenCalled();
  });

  it.each(['gestor', 'viewer', 'comercial'] as Role[])('%s -> 403 (a lista expoe preco da proposta)', async (role) => {
    const cookies = await loginAs(role);
    expect((await request(app).get(URL_COT).set('Cookie', cookies)).status).toBe(403);
    expect(cotadosElegiveis).not.toHaveBeenCalled();
  });

  it.each(['admin', 'comprador'] as Role[])('%s le os cotados elegiveis', async (role) => {
    const cookies = await loginAs(role);
    const res = await request(app).get(URL_COT).set('Cookie', cookies);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(lista);
    expect(cotadosElegiveis).toHaveBeenCalledWith(7, [42]);
  });

  it('productIds=42,43,43 consulta sem repetidos', async () => {
    const cookies = await loginAs('comprador');
    await request(app).get(`${PATH}/cotados-elegiveis?productIds=42,43,43`).set('Cookie', cookies);
    expect(cotadosElegiveis).toHaveBeenCalledWith(7, [42, 43]);
  });

  it.each(['', '?productIds=', '?productIds=abc', '?productIds=0', '?productIds=42,,43', `?productIds=${Array.from({ length: 51 }, (_, i) => i + 1).join(',')}`])('%j -> 400 sem consultar', async (consulta) => {
    const cookies = await loginAs('comprador');
    expect((await request(app).get(`${PATH}/cotados-elegiveis${consulta}`).set('Cookie', cookies)).status).toBe(400);
    expect(cotadosElegiveis).not.toHaveBeenCalled();
  });

  it('quinzena invalida na URL -> 400', async () => {
    const cookies = await loginAs('comprador');
    expect((await request(app).get('/api/v1/forecast/snapshots/abc/po-preco-fechado/cotados-elegiveis?productIds=42').set('Cookie', cookies)).status).toBe(400);
    expect(cotadosElegiveis).not.toHaveBeenCalled();
  });

  it('bloqueio do servico (409) vira 409 com a mensagem', async () => {
    cotadosElegiveis.mockRejectedValue(new HttpError(409, MENSAGEM_PO_JA_ENVIADA));
    const cookies = await loginAs('comprador');
    const res = await request(app).get(URL_COT).set('Cookie', cookies);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(MENSAGEM_PO_JA_ENVIADA);
  });
});

async function loginAs(role: Role) {
  const passwordHash = await hashPassword('ChangeMe123!');
  const usuario = { id: 1, name: `${role} user`, email: `${role}@intelliquote.local`, isActive: true, role: { name: role } };
  prismaMock.user.findUnique.mockResolvedValue({ ...usuario, passwordHash });
  prismaMock.user.findFirst.mockResolvedValue(usuario);
  prismaMock.session.create.mockResolvedValue({ id: 'session-1' });
  const login = await request(app).post('/api/v1/auth/login').send({ email: usuario.email, password: 'ChangeMe123!' });
  return login.headers['set-cookie'];
}

describe('POST /forecast/snapshots/:id/po-preco-fechado - varios PDFs', () => {
  const extra = (n: number) => ({
    fileName: `anexo-${n}.pdf`,
    contentBase64: Buffer.from(`%PDF-1.4 sintetico ${n}`).toString('base64'),
    fileType: 'application/pdf',
    fileSize: 20,
  });

  it('extraAttachments chega ao servico junto com a chaveEnvio intacta', async () => {
    const cookies = await loginAs('comprador');
    const res = await request(app)
      .post(PATH)
      .set('Cookie', cookies)
      .send(corpo({ extraAttachments: [extra(2), extra(3)] }));
    expect(res.status).toBe(201);
    expect(enviar).toHaveBeenCalledTimes(1);
    const [, input] = enviar.mock.calls[0]!;
    expect(input.chaveEnvio).toBe('k-0123456789abcdef');
    expect(input.extraAttachments).toEqual([extra(2), extra(3)]);
  });

  it('5 extras -> 400 sem enviar', async () => {
    const cookies = await loginAs('comprador');
    const res = await request(app)
      .post(PATH)
      .set('Cookie', cookies)
      .send(corpo({ extraAttachments: [2, 3, 4, 5, 6].map(extra) }));
    expect(res.status).toBe(400);
    expect(enviar).not.toHaveBeenCalled();
  });

  it('chave desconhecida continua 400', async () => {
    const cookies = await loginAs('comprador');
    const res = await request(app)
      .post(PATH)
      .set('Cookie', cookies)
      .send(corpo({ extraAttachments: [extra(2)], anexosExtras: [extra(3)] }));
    expect(res.status).toBe(400);
    expect(enviar).not.toHaveBeenCalled();
  });
});

describe('GET /forecast/po-preco-fechado/proposta/:quoteResponseId (PO conjunta pela Comparacao)', () => {
  const URL_PROPOSTA = '/api/v1/forecast/po-preco-fechado/proposta/500';
  const dados = {
    disponivel: true,
    motivo: null,
    snapshotId: 7,
    quinzena: '12-1',
    fornecedor: 'FORNECEDOR SINTETICO',
    cotados: [{ productId: 43, productName: 'PRODUTO COTADO', quoteResponseId: 500 }],
    outraQuinzena: [],
    fixos: [
      { productId: 42, nome: 'PRODUTO FIXO', elegivel: true, motivo: null, referenciaKg: 20000, origem: 'sugerida', preco: 2.5, moeda: 'USD', incoterm: 'FOB', validoAte: '2099-12-31' },
    ],
  };

  beforeEach(() => {
    poConjuntaDaProposta.mockResolvedValue(dados);
  });

  it('sem login -> 401 sem consultar', async () => {
    expect((await request(app).get(URL_PROPOSTA)).status).toBe(401);
    expect(poConjuntaDaProposta).not.toHaveBeenCalled();
  });

  it.each(['gestor', 'viewer', 'comercial'] as Role[])('%s -> 403 (a lista expoe preco do cadastro)', async (role) => {
    const cookies = await loginAs(role);
    expect((await request(app).get(URL_PROPOSTA).set('Cookie', cookies)).status).toBe(403);
    expect(poConjuntaDaProposta).not.toHaveBeenCalled();
  });

  it.each(['admin', 'comprador'] as Role[])('%s le a PO conjunta da proposta: 200 com o shape do contrato', async (role) => {
    const cookies = await loginAs(role);
    const res = await request(app).get(URL_PROPOSTA).set('Cookie', cookies);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(dados);
    expect(poConjuntaDaProposta).toHaveBeenCalledWith(500);
  });

  it.each(['abc', '0', '-3', '1.5', '99999999999'])('id %j -> 400 sem consultar', async (id) => {
    const cookies = await loginAs('comprador');
    expect((await request(app).get(`/api/v1/forecast/po-preco-fechado/proposta/${id}`).set('Cookie', cookies)).status).toBe(400);
    expect(poConjuntaDaProposta).not.toHaveBeenCalled();
  });

  it('proposta inexistente ou excluida (404 do servico) vira 404', async () => {
    poConjuntaDaProposta.mockRejectedValue(new HttpError(404, 'Proposta não encontrada.'));
    const cookies = await loginAs('comprador');
    const res = await request(app).get(URL_PROPOSTA).set('Cookie', cookies);
    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Proposta não encontrada.');
  });
});
