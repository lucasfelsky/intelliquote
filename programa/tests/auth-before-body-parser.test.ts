import fs from 'fs';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ATTACHMENT_JSON_BODY_LIMIT_BYTES } from '../src/constants/attachments';
import { PO_JSON_BODY_LIMIT_BYTES } from '../src/constants/purchaseOrder';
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
    attachment: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      delete: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
    },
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
  attachment: {
    create: ReturnType<typeof vi.fn>;
  };
};

const TEN_MB = 10 * 1024 * 1024;

describe('Autenticacao antes do parser de corpo grande', () => {
  // Evita gravar em uploads/ durante os testes.
  const mkdirSpy = vi.spyOn(fs.promises, 'mkdir');
  const writeFileSpy = vi.spyOn(fs.promises, 'writeFile');

  beforeEach(() => {
    vi.clearAllMocks();
    mkdirSpy.mockResolvedValue(undefined);
    writeFileSpy.mockResolvedValue(undefined);
  });

  const unauthenticatedCases: Array<[string, number]> = [
    ['/api/v1/attachments', ATTACHMENT_JSON_BODY_LIMIT_BYTES],
    ['/api/v1/catalog-items/import', TEN_MB],
    ['/api/v1/suppliers/import', TEN_MB],
    // O limite destas duas rotas (PO_JSON_BODY_LIMIT_BYTES, 14 MiB) passa do teto de descarte sem login
    // (UNAUTHENTICATED_DRAIN_MAX_BYTES, 11 MiB): acima dele o 401 sai com a conexao encerrada (ECONNRESET
    // no cliente do supertest). Aqui o corpo (10 MiB) fica abaixo do teto de descarte e abaixo do parser de PO, entao
    // estes dois casos NAO provam a ordem login-antes-do-corpo; quem prova, contra o `app` real, e o describe
    // 'app real: login antes do corpo nas rotas de PO' (http.request cru, content-length de 20 MiB). O describe
    // 'descarte limitado' usa o middleware isolado, nao o app.
    ['/api/v1/quote-responses', TEN_MB],
    ['/api/v1/credit-support-requests/1/purchase-order', TEN_MB],
  ];

  it.each(unauthenticatedCases)(
    'POST %s sem login devolve 401 JSON mesmo com corpo acima do limite (sem 413)',
    async (path, limit) => {
      const response = await request(app)
        .post(path)
        .send({ contentBase64: 'A'.repeat(limit + 1) });

      expect(response.status).toBe(401);
      expect(response.type).toBe('application/json');
      expect(response.body.message).toBe('Token de acesso ausente.');
    },
  );

  it('token invalido em /attachments com corpo acima do limite devolve 401, nao 413', async () => {
    const response = await request(app)
      .post('/api/v1/attachments')
      .set('Authorization', 'Bearer invalido')
      .send({ contentBase64: 'A'.repeat(ATTACHMENT_JSON_BODY_LIMIT_BYTES + 1) });

    expect(response.status).toBe(401);
    expect(response.body.message).toBe('Token invalido.');
  });

  it('GET /quote-responses sem login devolve 401', async () => {
    const response = await request(app).get('/api/v1/quote-responses');

    expect(response.status).toBe(401);
  });

  it('com login o parser continua valendo: corpo acima de 10MB em /catalog-items/import devolve 413', async () => {
    const cookies = await loginAs('admin');

    const response = await request(app)
      .post('/api/v1/catalog-items/import')
      .set('Cookie', cookies)
      .send({ contentBase64: 'A'.repeat(TEN_MB + 1) });

    expect(response.status).toBe(413);
  });

  it.each([
    '/api/v1/quote-responses/1/purchase-order',
    '/api/v1/credit-support-requests/1/purchase-order',
  ])('com login, %s aceita corpo de 12 MiB (parser de PO) e recusa acima de PO_JSON_BODY_LIMIT_BYTES com 413', async (path) => {
    const cookies = await loginAs('comprador');

    const dentro = await request(app)
      .post(path)
      .set('Cookie', cookies)
      .send({ contentBase64: 'A'.repeat(12 * 1024 * 1024) });
    // Passou pelo parser e caiu na validacao do corpo (faltam campos), nao no 413.
    expect(dentro.status).toBe(400);

    const fora = await request(app)
      .post(path)
      .set('Cookie', cookies)
      .send({ contentBase64: 'A'.repeat(PO_JSON_BODY_LIMIT_BYTES + 1) });
    expect(fora.status).toBe(413);
  });

  it('com login a request segue para o requireAuth/allowRoles da rota (viewer recebe 403)', async () => {
    const cookies = await loginAs('viewer');

    const response = await request(app)
      .post('/api/v1/attachments')
      .set('Cookie', cookies)
      .send({
        fileName: 'a.pdf',
        contentBase64: Buffer.from('x').toString('base64'),
        fileType: 'application/pdf',
        fileSize: 1,
        entityType: 'quote_request',
        entityId: '1',
      });

    expect(response.status).toBe(403);
    expect(prismaMock.attachment.create).not.toHaveBeenCalled();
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

  const loginResponse = await request(app)
    .post('/api/v1/auth/login')
    .send({
      email: `${role}@intelliquote.local`,
      password: 'ChangeMe123!',
    });

  return loginResponse.headers['set-cookie'];
}

// Review do #92: o descarte do corpo sem login tem teto de bytes e de tempo.
describe('requireAuthBeforeBody - descarte limitado', () => {
  async function startServer(options: { maxBytes: number; timeoutMs: number }) {
    const { default: expressLib } = await import('express');
    const { createRequireAuthBeforeBody } = await import('../src/middlewares/auth');
    const testApp = expressLib();
    testApp.use('/x', createRequireAuthBeforeBody(options), (_req, res) => {
      res.status(204).end();
    });
    const http = await import('http');
    const server = http.createServer(testApp);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address() as { port: number };
    return { server, port: address.port, http };
  }

  function send(
    http: typeof import('http'),
    port: number,
    { headers, chunks, end }: { headers: Record<string, string | number>; chunks: string[]; end: boolean },
  ) {
    return new Promise<{ status: number; connection: string | undefined; body: string; ms: number }>(
      (resolve, reject) => {
        const started = Date.now();
        const req = http.request(
          { host: '127.0.0.1', port, path: '/x', method: 'POST', headers },
          (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (c) => (body += c));
            res.on('end', () =>
              resolve({
                status: res.statusCode ?? 0,
                connection: res.headers.connection,
                body,
                ms: Date.now() - started,
              }),
            );
          },
        );
        req.on('error', reject);
        for (const chunk of chunks) req.write(chunk);
        if (end) req.end();
      },
    );
  }

  it('corpo declarado acima do teto: 401 na hora com Connection: close', async () => {
    const { server, port, http } = await startServer({ maxBytes: 1024, timeoutMs: 5_000 });
    try {
      const result = await send(http, port, {
        headers: { 'content-type': 'application/json', 'content-length': 50 * 1024 * 1024 },
        chunks: ['{"a":"'],
        end: false,
      });
      expect(result.status).toBe(401);
      expect(result.connection).toBe('close');
      expect(JSON.parse(result.body)).toEqual({ message: 'Token de acesso ausente.' });
      expect(result.ms).toBeLessThan(2_000);
    } finally {
      server.close();
    }
  });

  it('corpo lento que nao termina: 401 apos o prazo e conexao encerrada', async () => {
    const { server, port, http } = await startServer({ maxBytes: 1024 * 1024, timeoutMs: 200 });
    try {
      const result = await send(http, port, {
        headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked' },
        chunks: ['{"a":"'],
        end: false,
      });
      expect(result.status).toBe(401);
      expect(result.connection).toBe('close');
      expect(result.ms).toBeGreaterThanOrEqual(150);
      expect(result.ms).toBeLessThan(3_000);
    } finally {
      server.close();
    }
  });

  it('corpo chunked que passa do teto: 401 e conexao encerrada', async () => {
    const { server, port, http } = await startServer({ maxBytes: 1024, timeoutMs: 5_000 });
    try {
      const result = await send(http, port, {
        headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked' },
        chunks: ['{"a":"' + 'A'.repeat(4096)],
        end: false,
      });
      expect(result.status).toBe(401);
      expect(result.connection).toBe('close');
    } finally {
      server.close();
    }
  });

  it('corpo pequeno e completo: 401 normal, sem forcar o fechamento', async () => {
    const { server, port, http } = await startServer({ maxBytes: 1024, timeoutMs: 5_000 });
    try {
      const body = '{"a":"b"}';
      const result = await send(http, port, {
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
        chunks: [body],
        end: true,
      });
      expect(result.status).toBe(401);
      expect(result.connection).not.toBe('close');
    } finally {
      server.close();
    }
  });
});

// Review da rodada 1 (PO com varios PDFs): contra o `app` REAL, sem login o 401 sai ANTES de o parser de 14 MiB ler o corpo.
// supertest nao serve aqui: com content-length acima do teto de descarte o servidor encerra a conexao e o cliente leva
// ECONNRESET. Cliente cru: declara 20 MiB, escreve so o inicio e le o status. Sem requireAuthBeforeBody, o express.json
// ficaria esperando o corpo e a resposta nunca chegaria (timeout abaixo).
describe('app real: login antes do corpo nas rotas de PO', () => {
  const TWENTY_MIB = 20 * 1024 * 1024;

  async function postSemLogin(path: string) {
    const http = await import('http');
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as { port: number };
    let req: import('http').ClientRequest | undefined;
    try {
      return await new Promise<{ status: number; body: string }>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('sem resposta em 3s: o corpo foi lido antes do login')), 3_000);
        req = http.request(
          {
            host: '127.0.0.1',
            port,
            path,
            method: 'POST',
            headers: { 'content-type': 'application/json', 'content-length': TWENTY_MIB },
          },
          (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => (body += chunk));
            res.on('end', () => {
              clearTimeout(timer);
              resolve({ status: res.statusCode ?? 0, body });
            });
          },
        );
        req.on('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
        // So o inicio do corpo: os 20 MiB declarados nunca sao enviados.
        req.write('{"contentBase64":"' + 'A'.repeat(1024));
      });
    } finally {
      req?.destroy();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  it.each(['/api/v1/quote-responses', '/api/v1/credit-support-requests/1/purchase-order'])(
    'POST %s sem login com content-length de 20 MiB devolve 401 sem esperar o corpo',
    async (path) => {
      const { status, body } = await postSemLogin(path);

      expect(status).toBe(401);
      expect(JSON.parse(body)).toEqual({ message: 'Token de acesso ausente.' });
    },
  );
});
