// Seed demo: os dados sao 100% sinteticos (repo publico) e o seed so roda contra um database "demo".
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEMO_DATA, DEMO_QUOTE_CODE_PREFIX } from '../prisma/demo/demoData';
import { assertAllDemoTargets, assertDemoSeedTarget, databaseNameFromUrl, readDemoUserFromEnv } from '../prisma/demo/seedGuard';
import { isValidCnpj } from '../src/utils/cnpj';

const EXAMPLE_EMAIL = /^[^@\s]+@([a-z0-9-]+\.)*example\.(com|org|net)$/i;
const EXAMPLE_HOST = /(^|\.)example\.(com|org|net)$/i;

type Visit = { path: string; key: string; value: unknown };

// Percorre recursivamente objetos/arrays, entregando cada chave de objeto e cada valor folha.
function walk(value: unknown, trail: string, visit: (entry: Visit) => void): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => walk(item, `${trail}[${index}]`, visit));
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      visit({ path: `${trail}.${key}`, key, value: child });
      walk(child, `${trail}.${key}`, visit);
    }
    return;
  }
  visit({ path: trail, key: '', value });
}

function allStrings(): string[] {
  const strings: string[] = [];
  walk(DEMO_DATA, 'demo', ({ value, key }) => {
    if (key === '' && typeof value === 'string') strings.push(value);
  });
  return strings;
}

describe('demoData - sem dado real', () => {
  it('a) todo texto com @ e e-mail em example.*; toda URL tem host example.*', () => {
    const strings = allStrings();
    expect(strings.length).toBeGreaterThan(50);

    const withAt = strings.filter((text) => text.includes('@'));
    expect(withAt.length).toBeGreaterThan(5);
    for (const text of withAt) {
      expect(text, text).toMatch(EXAMPLE_EMAIL);
    }

    const urls = strings.filter((text) => /^https?:\/\//i.test(text) || /\bwww\./i.test(text));
    expect(urls.length).toBeGreaterThan(3);
    for (const text of urls) {
      expect(text, text).toMatch(/^https:\/\//);
      expect(new URL(text).hostname, text).toMatch(EXAMPLE_HOST);
    }
  });

  it('a2) telefones seguem +55 11 0000-xxxx', () => {
    const phones = allStrings().filter((text) => text.startsWith('+'));
    expect(phones.length).toBeGreaterThan(5);
    for (const phone of phones) {
      expect(phone).toMatch(/^\+55 11 0000-\d{4}$/);
    }
  });

  it('b) todo taxId/cnpj e nulo ou falha no digito verificador', () => {
    const found: Array<string | null> = [];
    walk(DEMO_DATA, 'demo', ({ key, value }) => {
      if (/^(taxId|cnpj)$/i.test(key)) found.push(value as string | null);
    });
    expect(found.length).toBeGreaterThan(0);
    for (const value of found) {
      expect(value === null || (typeof value === 'string' && !isValidCnpj(value))).toBe(true);
    }
    // Indent: os 2 clientes ficam como "CNPJ pendente".
    expect(DEMO_DATA.indent.clients.map((client) => client.cnpj)).toEqual([null, null]);
  });

  it('c) nenhum campo de senha/token/segredo no modulo', () => {
    const keys: string[] = [];
    walk(DEMO_DATA, 'demo', ({ key }) => {
      if (key) keys.push(key);
    });
    for (const key of keys) {
      expect(key, key).not.toMatch(/pass(word)?|senha|token|secret|credential/i);
    }
  });

  it('cobre os cenarios do roteiro da demo', () => {
    const quotes = DEMO_DATA.quotes;
    expect(quotes).toHaveLength(4);
    for (const quote of quotes) {
      expect(quote.requestCode.startsWith(DEMO_QUOTE_CODE_PREFIX)).toBe(true);
    }
    const [a, b, c, d] = quotes;
    expect(a?.status).toBe('open');
    expect(a?.responses).toHaveLength(0);
    expect(b?.status).toBe('open');
    expect(b?.responses).toHaveLength(3);
    expect(b?.withComparison).toBe(false);
    expect(c?.status).toBe('closed');
    expect(c?.withComparison).toBe(true);
    expect(d?.status).toBe('open');
    expect(d?.deadlineDaysFromNow).toBeGreaterThan(0);
    expect(d?.deadlineDaysFromNow).toBeLessThanOrEqual(2);

    expect(DEMO_DATA.suppliers.filter((s) => s.status === 'active')).toHaveLength(4);
    expect(DEMO_DATA.suppliers.filter((s) => s.status === 'inactive')).toHaveLength(1);
    expect(DEMO_DATA.commercialRequests.map((r) => r.status).sort()).toEqual(['pending', 'quoting']);
    expect(DEMO_DATA.forecast.products.length).toBeGreaterThanOrEqual(6);
    for (const product of DEMO_DATA.forecast.products) {
      expect(product.monthlySalesKg).toHaveLength(12);
    }
    expect(DEMO_DATA.indent.requests.map((r) => r.status)).toEqual(['NOVA', 'COTACAO']);
    for (const quote of quotes) {
      for (const response of quote.responses) {
        expect(response.unitPrices).toHaveLength(quote.items.length);
      }
    }
  });
});

describe('demoData - comparacao da cotacao fechada', () => {
  it('o motor ranqueia as 3 respostas da cotacao C e escolhe exatamente 1 vencedor', async () => {
    const { QuoteComparisonService } = await import('../src/services/QuoteComparisonService');
    const quote = DEMO_DATA.quotes[2];
    const inputs = quote.responses.map((response, index) => ({
      id: index + 1,
      quoteRequestId: 1,
      supplierId: response.supplierIndex + 1,
      offeredIncoterm: response.incoterm,
      paymentTermsDays: response.paymentTermsDays,
      offeredPrice: quote.items.reduce((sum, item, i) => sum + (response.unitPrices[i] ?? 0) * item.quantity, 0),
      currency: quote.currency,
      exchangeRate: DEMO_DATA.quoteUsdRate,
      freightCost: response.freightCost,
      insuranceCost: response.insuranceCost,
      otherFees: response.otherFees,
      importDutyRate: response.importDutyPercent,
      ipiRate: response.ipiPercent,
      pisRate: response.pisPercent,
      cofinsRate: response.cofinsPercent,
    }));

    const ranked = QuoteComparisonService.compareResponses(inputs);

    expect(ranked).toHaveLength(3);
    expect(ranked.filter((result) => result.isWinner)).toHaveLength(1);
  });
});

describe('assertDemoSeedTarget', () => {
  const DEMO_URL = 'postgresql://u:p@h:5432/intelliquote_demo';
  const demoEnv = { DEMO_MODE: 'true' } as NodeJS.ProcessEnv;

  it('d) passa para database demo com a confirmacao igual (ignora query string)', () => {
    expect(() => assertDemoSeedTarget(DEMO_URL, 'intelliquote_demo', demoEnv)).not.toThrow();
    expect(() =>
      assertDemoSeedTarget(`${DEMO_URL}?schema=public`, 'intelliquote_demo', demoEnv),
    ).not.toThrow();
  });

  it('d) lanca para database sem "demo" no nome', () => {
    expect(() =>
      assertDemoSeedTarget('postgresql://u:p@h:5432/intelliquote', 'intelliquote', demoEnv),
    ).toThrow(/demo/);
  });

  it('d) lanca para confirmacao divergente ou ausente', () => {
    expect(() => assertDemoSeedTarget(DEMO_URL, 'outro_demo', demoEnv)).toThrow(/DEMO_SEED_CONFIRM/);
    expect(() => assertDemoSeedTarget(DEMO_URL, undefined, demoEnv)).toThrow(/DEMO_SEED_CONFIRM/);
  });

  it('d) lanca sem DEMO_MODE=true e sem URL', () => {
    expect(() => assertDemoSeedTarget(DEMO_URL, 'intelliquote_demo', {} as NodeJS.ProcessEnv)).toThrow(/DEMO_MODE/);
    expect(() =>
      assertDemoSeedTarget(DEMO_URL, 'intelliquote_demo', { DEMO_MODE: 'false' } as NodeJS.ProcessEnv),
    ).toThrow(/DEMO_MODE/);
    expect(() => assertDemoSeedTarget(undefined, 'intelliquote_demo', demoEnv)).toThrow();
  });

  it('a mensagem de erro nunca vaza usuario/senha/host da URL', () => {
    try {
      assertDemoSeedTarget('postgresql://usuario_x:senha_y@host-z:5432/producao', 'producao', demoEnv);
      throw new Error('deveria ter lancado');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).not.toContain('usuario_x');
      expect(message).not.toContain('senha_y');
      expect(message).not.toContain('host-z');
    }
  });

  it('usa o DEMO_MODE do process.env quando o env nao e informado', () => {
    const previous = process.env.DEMO_MODE;
    process.env.DEMO_MODE = 'true';
    try {
      expect(() => assertDemoSeedTarget(DEMO_URL, 'intelliquote_demo')).not.toThrow();
    } finally {
      if (previous === undefined) delete process.env.DEMO_MODE;
      else process.env.DEMO_MODE = previous;
    }
  });
});

describe('assertAllDemoTargets (valida DIRECT_URL e DATABASE_URL)', () => {
  const DEMO_URL = 'postgresql://u:p@h:5432/intelliquote_demo';
  const PROD_URL = 'postgresql://usuario_x:senha_y@host-z:5432/intelliquote';
  const base = { DEMO_MODE: 'true', DEMO_SEED_CONFIRM: 'intelliquote_demo' };
  const env = (extra: Record<string, string>) => ({ ...base, ...extra }) as NodeJS.ProcessEnv;

  it('passa com so uma das URLs demo e devolve a efetiva (DIRECT_URL tem prioridade)', () => {
    expect(assertAllDemoTargets(env({ DATABASE_URL: DEMO_URL }))).toBe(DEMO_URL);
    expect(assertAllDemoTargets(env({ DIRECT_URL: DEMO_URL }))).toBe(DEMO_URL);
    const other = 'postgresql://u:p@h2:5432/intelliquote_demo?schema=public';
    expect(assertAllDemoTargets(env({ DIRECT_URL: other, DATABASE_URL: DEMO_URL }))).toBe(other);
  });

  it('lanca quando as duas URLs divergem e UMA aponta para database nao-demo (qualquer ordem)', () => {
    expect(() => assertAllDemoTargets(env({ DIRECT_URL: DEMO_URL, DATABASE_URL: PROD_URL }))).toThrow(/demo/);
    expect(() => assertAllDemoTargets(env({ DIRECT_URL: PROD_URL, DATABASE_URL: DEMO_URL }))).toThrow(/demo/);
  });

  it('lanca sem nenhuma URL, e ignora URL vazia', () => {
    expect(() => assertAllDemoTargets(env({}))).toThrow(/ausente/);
    expect(() => assertAllDemoTargets(env({ DIRECT_URL: '', DATABASE_URL: '' }))).toThrow(/ausente/);
  });

  it('lanca para confirmacao divergente de uma das URLs e sem DEMO_MODE', () => {
    expect(() =>
      assertAllDemoTargets(env({ DIRECT_URL: DEMO_URL, DATABASE_URL: 'postgresql://u:p@h:5432/outro_demo' })),
    ).toThrow(/DEMO_SEED_CONFIRM/);
    expect(() =>
      assertAllDemoTargets({ DEMO_SEED_CONFIRM: 'intelliquote_demo', DATABASE_URL: DEMO_URL } as NodeJS.ProcessEnv),
    ).toThrow(/DEMO_MODE/);
  });

  it('URL invalida lanca sem ecoar a URL', () => {
    try {
      assertAllDemoTargets(env({ DATABASE_URL: 'senha_y-sem-formato-de-url' }));
      throw new Error('deveria ter lancado');
    } catch (error) {
      expect((error as Error).message).toMatch(/invalida/);
      expect((error as Error).message).not.toContain('senha_y');
    }
  });

  it('databaseNameFromUrl usa o parser de URL: senha com @ escapado e query nao enganam', () => {
    expect(databaseNameFromUrl('postgresql://u:p%40ss@h:5432/intelliquote_demo?schema=public&x=/producao')).toBe(
      'intelliquote_demo',
    );
    expect(databaseNameFromUrl('postgresql://u:p@h:5432/intelliquote_demo/')).toBe('');
  });
});

describe('readDemoUserFromEnv', () => {
  const ok = { DEMO_USER_EMAIL: 'demo@example.com', DEMO_USER_PASSWORD: 'x'.repeat(12) } as NodeJS.ProcessEnv;

  it('e) lanca sem e-mail e sem senha', () => {
    expect(() => readDemoUserFromEnv({ DEMO_USER_PASSWORD: 'x'.repeat(12) } as NodeJS.ProcessEnv)).toThrow(
      /DEMO_USER_EMAIL/,
    );
    expect(() => readDemoUserFromEnv({ DEMO_USER_EMAIL: 'demo@example.com' } as NodeJS.ProcessEnv)).toThrow(
      /DEMO_USER_PASSWORD/,
    );
  });

  it('e) lanca com dominio nao reservado', () => {
    expect(() => readDemoUserFromEnv({ ...ok, DEMO_USER_EMAIL: 'alguem@gmail.com' })).toThrow(/dominio reservado/);
    expect(() => readDemoUserFromEnv({ ...ok, DEMO_USER_EMAIL: 'alguem@example.com.br' })).toThrow(
      /dominio reservado/,
    );
  });

  it('e) lanca com senha menor que 12 caracteres', () => {
    expect(() => readDemoUserFromEnv({ ...ok, DEMO_USER_PASSWORD: 'x'.repeat(11) })).toThrow(/12/);
  });

  it('aceita example.* (inclusive subdominio), normaliza o e-mail e usa o nome padrao', () => {
    expect(readDemoUserFromEnv(ok)).toEqual({
      email: 'demo@example.com',
      password: 'x'.repeat(12),
      name: 'Usuário Demo',
    });
    const custom = readDemoUserFromEnv({
      ...ok,
      DEMO_USER_EMAIL: ' Demo@Equipe.Example.ORG ',
      DEMO_USER_NAME: 'Nome Escolhido',
    });
    expect(custom.email).toBe('demo@equipe.example.org');
    expect(custom.name).toBe('Nome Escolhido');
  });

  it('a mensagem de erro nao vaza a senha', () => {
    try {
      readDemoUserFromEnv({ DEMO_USER_EMAIL: 'alguem@gmail.com', DEMO_USER_PASSWORD: 'segredo-curto' } as NodeJS.ProcessEnv);
      throw new Error('deveria ter lancado');
    } catch (error) {
      expect((error as Error).message).not.toContain('segredo-curto');
    }
  });
});

describe('seed-demo.ts - sem credencial no codigo', () => {
  const root = path.resolve(__dirname, '..');
  const source = fs.readFileSync(path.join(root, 'prisma', 'seed-demo.ts'), 'utf8');

  it('f) nao tem literal de senha e le a credencial de process.env via guard', () => {
    expect(source).not.toMatch(/password\s*[:=]\s*['"]/i);
    expect(source).toContain('readDemoUserFromEnv(process.env)');
  });

  it('f) o guard roda antes de construir o PrismaClient', () => {
    const guardAt = source.indexOf('assertAllDemoTargets(process.env)');
    const clientAt = source.indexOf('new PrismaClient(');
    expect(guardAt).toBeGreaterThan(-1);
    expect(clientAt).toBeGreaterThan(guardAt);
  });
});
