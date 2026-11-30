// DEMO_MODE: e-mails simulados, jobs internos/PTAX/Pipedrive/Firebase desligados e login local com tokens no corpo.
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  smtpCtor: vi.fn(),
  consoleCtor: vi.fn(),
  mailLogCreate: vi.fn(),
  mailLogUpdate: vi.fn(),
  loadComercialEmails: vi.fn(),
  loggerInfo: vi.fn(),
  refresh: vi.fn(),
  runReminderSweep: vi.fn(),
  runExpiryAlertSweep: vi.fn(),
  runSweep: vi.fn(),
  getAuth: vi.fn(),
  login: vi.fn(),
  mailerEnv: {
    provider: 'smtp',
    smtp: { from: 'noreply@example.com', user: '' },
    comexCcList: [] as Array<{ email: string }>,
  },
}));

vi.mock('../src/mailer/SmtpMailer', () => ({
  SmtpMailer: class {
    constructor() {
      h.smtpCtor();
    }
    send = vi.fn(async () => ({ providerMessageId: 'smtp-1', status: 'sent' as const }));
  },
}));
vi.mock('../src/mailer/ConsoleMailer', () => ({
  ConsoleMailer: class {
    constructor() {
      h.consoleCtor();
    }
    send = vi.fn(async () => ({ providerMessageId: 'console-1', status: 'sent' as const }));
  },
}));
vi.mock('../src/lib/prisma', () => ({
  prisma: { mailLog: { create: h.mailLogCreate, update: h.mailLogUpdate } },
}));
vi.mock('../src/services/CompanyProfileService', () => ({
  loadComercialEmails: h.loadComercialEmails,
}));
vi.mock('../src/lib/logger', () => ({
  logger: { debug: vi.fn(), info: h.loggerInfo, warn: vi.fn(), error: vi.fn() },
}));
vi.mock('../src/services/ExchangeRateService', () => ({
  ExchangeRateService: { refresh: h.refresh },
}));
vi.mock('../src/services/SupplierPortalReminderService', () => ({
  SupplierPortalReminderService: { runReminderSweep: h.runReminderSweep },
}));
vi.mock('../src/services/SupplierDocumentAlertService', () => ({
  SupplierDocumentAlertService: { runExpiryAlertSweep: h.runExpiryAlertSweep },
}));
vi.mock('../src/services/IndentPipedriveSyncService', () => ({
  IndentPipedriveSyncService: { runSweep: h.runSweep },
}));
vi.mock('firebase-admin/auth', () => ({ getAuth: h.getAuth }));
vi.mock('../src/services/AuthService', () => ({
  AuthService: { login: h.login },
}));

const mailInput = {
  to: { email: 'comprador@example.com', name: 'Comprador' },
  subject: 'Assunto demo',
  html: '<p>corpo secreto https://portal.example.com/portal?token=abc</p>',
  templateId: 'quote-dispatch',
  templateVars: {},
};

// MailerService so le `mailerEnv`; as demais suites que precisam do env real nao mockam.
async function importMailerService() {
  vi.doMock('../src/config/env', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/config/env')>();
    return { ...actual, mailerEnv: h.mailerEnv };
  });
  return import('../src/mailer/MailerService');
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  vi.doUnmock('../src/config/env');
  h.mailLogCreate.mockResolvedValue({ id: 1 });
  h.mailLogUpdate.mockResolvedValue({});
  h.loadComercialEmails.mockResolvedValue(new Set<string>());
  h.refresh.mockResolvedValue([]);
  h.mailerEnv.provider = 'smtp';
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('DEMO_MODE - mailer', () => {
  it('a) sendAndLog usa DemoMailer, nunca constroi SmtpMailer, grava provider demo e devolve sent', async () => {
    vi.stubEnv('DEMO_MODE', 'true');
    const { sendAndLog } = await importMailerService();

    const result = await sendAndLog(mailInput);

    expect(result.status).toBe('sent');
    expect(result.providerMessageId).toMatch(/^demo-/);
    expect(h.smtpCtor).not.toHaveBeenCalled();
    expect(h.consoleCtor).not.toHaveBeenCalled();
    expect(h.mailLogCreate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ provider: 'demo', status: 'queued' }) }),
    );
    expect(h.mailLogUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'sent' }) }),
    );
  });

  it('a2) e-mail suprimido (comercial) tambem grava provider demo em DEMO_MODE', async () => {
    vi.stubEnv('DEMO_MODE', 'true');
    h.loadComercialEmails.mockResolvedValue(new Set(['comprador@example.com']));
    const { sendAndLog } = await importMailerService();

    const result = await sendAndLog(mailInput);

    expect(result.status).toBe('failed');
    expect(h.mailLogCreate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ provider: 'demo', status: 'suppressed' }) }),
    );
  });

  it('b) fora de DEMO_MODE com MAILER_PROVIDER=smtp continua SmtpMailer e provider smtp', async () => {
    vi.stubEnv('DEMO_MODE', 'false');
    const { sendAndLog } = await importMailerService();

    const result = await sendAndLog(mailInput);

    expect(h.smtpCtor).toHaveBeenCalledTimes(1);
    expect(result.providerMessageId).toBe('smtp-1');
    expect(h.mailLogCreate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ provider: 'smtp' }) }),
    );
  });

  it('c) DemoMailer.send nao loga e-mail, html, token nem link', async () => {
    const { DemoMailer } = await import('../src/mailer/DemoMailer');
    const mailer = new DemoMailer();

    const result = await mailer.send({
      to: [{ email: 'comprador@example.com' }],
      cc: [{ email: 'copia@example.com' }],
      subject: 'Assunto demo',
      html: mailInput.html,
      attachments: [{ filename: 'a.pdf', content: Buffer.from('x') }],
    });

    expect(result.status).toBe('sent');
    expect(h.loggerInfo).toHaveBeenCalledTimes(1);
    const [meta, message] = h.loggerInfo.mock.calls[0];
    expect(message).toBe('demo_mail_simulated');
    expect(meta).toEqual({ subject: 'Assunto demo', toCount: 1, ccCount: 1, attachmentCount: 1 });
    const logged = JSON.stringify(h.loggerInfo.mock.calls);
    expect(logged).not.toContain('@');
    expect(logged).not.toContain('token=');
    expect(logged).not.toContain('corpo secreto');
  });
});

describe('DEMO_MODE - scheduler e jobs internos', () => {
  it('d) startExchangeRateScheduler nao chama refresh em DEMO_MODE fora de producao', async () => {
    vi.stubEnv('DEMO_MODE', 'true');
    vi.stubEnv('NODE_ENV', 'development');
    const { startExchangeRateScheduler } = await import('../src/lib/scheduler');

    startExchangeRateScheduler();

    expect(h.refresh).not.toHaveBeenCalled();
  });

  it('d2) fora de DEMO_MODE (nao producao) o refresh continua disparando', async () => {
    vi.stubEnv('DEMO_MODE', 'false');
    vi.stubEnv('NODE_ENV', 'development');
    const { startExchangeRateScheduler } = await import('../src/lib/scheduler');

    startExchangeRateScheduler();

    expect(h.refresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    'exchange-rates',
    'supplier-reminders',
    'supplier-document-alerts',
    'indent-pipedrive-sweep',
  ])('e) POST /api/internal/jobs/%s em DEMO_MODE -> 200 skipped sem executar job', async (job) => {
    vi.stubEnv('DEMO_MODE', 'true');
    const { internalJobRoutes } = await import('../src/routes/InternalJobRoutes');
    const app = express();
    app.use(internalJobRoutes);

    const res = await request(app).post(`/api/internal/jobs/${job}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ skipped: 'demo_mode' });
    expect(h.refresh).not.toHaveBeenCalled();
    expect(h.runReminderSweep).not.toHaveBeenCalled();
    expect(h.runExpiryAlertSweep).not.toHaveBeenCalled();
    expect(h.runSweep).not.toHaveBeenCalled();
  });

  it('e2) fora de DEMO_MODE o OIDC continua protegendo os jobs (job nao roda sem token)', async () => {
    vi.stubEnv('DEMO_MODE', 'false');
    const { internalJobRoutes } = await import('../src/routes/InternalJobRoutes');
    const app = express();
    app.use(internalJobRoutes);

    const res = await request(app).post('/api/internal/jobs/supplier-reminders');

    expect(res.body).not.toEqual({ skipped: 'demo_mode' });
    expect([401, 503]).toContain(res.status);
    expect(h.runReminderSweep).not.toHaveBeenCalled();
  });
});

describe('DEMO_MODE - auth e Pipedrive', () => {
  async function buildAuthApp() {
    const { AuthController } = await import('../src/controllers/AuthController');
    const { FirebaseAuthController } = await import('../src/controllers/FirebaseAuthController');
    const app = express();
    app.use(express.json());
    app.post('/api/v1/auth/login', AuthController.login);
    app.post('/api/v1/auth/firebase', FirebaseAuthController.exchange);
    return app;
  }

  it('f) POST /api/v1/auth/firebase em DEMO_MODE -> 403 sem chamar getAuth', async () => {
    vi.stubEnv('DEMO_MODE', 'true');
    const app = await buildAuthApp();

    const res = await request(app).post('/api/v1/auth/firebase').set('Authorization', 'Bearer qualquer');

    expect(res.status).toBe(403);
    expect(h.getAuth).not.toHaveBeenCalled();
  });

  it('f2) tryFirebaseAuth em DEMO_MODE segue sem verificar o token', async () => {
    vi.stubEnv('DEMO_MODE', 'true');
    const { tryFirebaseAuth } = await import('../src/middlewares/firebaseAuth');
    const next = vi.fn();

    await tryFirebaseAuth(
      { headers: { authorization: 'Bearer qualquer' } } as never,
      {} as never,
      next,
    );

    expect(next).toHaveBeenCalledTimes(1);
    expect(h.getAuth).not.toHaveBeenCalled();
  });

  it('g) pipedriveEnv em DEMO_MODE -> configured=false mesmo com envs setadas', async () => {
    const pipedrive = {
      PIPEDRIVE_API_TOKEN: 'token-ficticio',
      PIPEDRIVE_DOMAIN: 'empresa-demo',
      PIPEDRIVE_PIPELINE_ID: '1',
      PIPEDRIVE_STAGE_ID: '2',
      PIPEDRIVE_STAGE_NAME: 'Coluna',
      PIPEDRIVE_ORG_CNPJ_FIELD_KEY: 'a'.repeat(40),
    };
    for (const [key, value] of Object.entries(pipedrive)) vi.stubEnv(key, value);

    vi.stubEnv('DEMO_MODE', 'false');
    let mod = await import('../src/config/env');
    expect(mod.pipedriveEnv.configured).toBe(true);

    vi.resetModules();
    vi.stubEnv('DEMO_MODE', 'true');
    mod = await import('../src/config/env');
    expect(mod.pipedriveEnv.configured).toBe(false);
    expect(mod.pipedriveEnv.apiToken).toBeUndefined();
  });

  const session = {
    user: { id: 1, name: 'Usuario Demo', email: 'demo@example.com', role: 'admin' },
    accessToken: 'access-ficticio',
    refreshToken: 'refresh-ficticio',
  };

  it('h) POST /api/v1/auth/login em DEMO_MODE devolve accessToken/refreshToken/expiresIn no corpo', async () => {
    vi.stubEnv('DEMO_MODE', 'true');
    h.login.mockResolvedValue(session);
    const app = await buildAuthApp();

    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'demo@example.com', password: 'qualquer-senha' });

    expect(res.status).toBe(200);
    expect(res.body.user).toEqual(session.user);
    expect(res.body.accessToken).toBe('access-ficticio');
    expect(res.body.refreshToken).toBe('refresh-ficticio');
    expect(typeof res.body.expiresIn).toBe('number');
  });

  it('h2) fora de DEMO_MODE o login devolve so user', async () => {
    vi.stubEnv('DEMO_MODE', 'false');
    h.login.mockResolvedValue(session);
    const app = await buildAuthApp();

    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'demo@example.com', password: 'qualquer-senha' });

    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual(['user']);
  });
});
