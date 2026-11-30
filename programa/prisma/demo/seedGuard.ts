// Guardas puras do seed do ambiente de demonstracao. Sem Prisma, sem efeito colateral: testaveis em tests/seed-demo-data.test.ts.
// As mensagens de erro NUNCA incluem URL de conexao, usuario ou senha (so o nome do database).

export interface DemoUser {
  email: string;
  password: string;
  name: string;
}

const RESERVED_EMAIL_DOMAIN = /@([a-z0-9-]+\.)*example\.(com|org|net)$/i;
const MIN_DEMO_PASSWORD_LENGTH = 12;
const DEFAULT_DEMO_USER_NAME = 'Usuário Demo';

/** Nome do database no fim de uma URL de conexao Postgres ("...:5432/nome?schema=public" -> "nome"). */
export function databaseNameFromUrl(url: string): string {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    // Nunca ecoar a URL na mensagem (pode ter usuario/senha).
    throw new Error('Seed demo recusado: URL de conexao invalida. Nada foi gravado.');
  }
  const name = pathname.slice(pathname.lastIndexOf('/') + 1);
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/**
 * Impede o seed demo de rodar contra um banco que nao seja o database demo:
 * DEMO_MODE precisa ser 'true', o nome do database precisa conter "demo" e ser igual a DEMO_SEED_CONFIRM.
 */
export function assertDemoSeedTarget(
  url: string | undefined,
  confirm: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (env.DEMO_MODE?.trim().toLowerCase() !== 'true') {
    throw new Error('Seed demo recusado: DEMO_MODE=true e obrigatorio.');
  }
  if (!url || !url.trim()) {
    throw new Error('Seed demo recusado: DATABASE_URL/DIRECT_URL ausente.');
  }
  const database = databaseNameFromUrl(url.trim());
  if (!database || !/demo/i.test(database)) {
    throw new Error(
      `Seed demo recusado: o database "${database}" nao tem "demo" no nome. Nada foi gravado.`,
    );
  }
  if (!confirm || confirm.trim() !== database) {
    throw new Error(
      'Seed demo recusado: DEMO_SEED_CONFIRM precisa ser igual ao nome do database alvo. Nada foi gravado.',
    );
  }
}

/**
 * Valida CADA URL que o Prisma poderia usar (DIRECT_URL e DATABASE_URL) com o guard acima e devolve a URL
 * efetiva (DIRECT_URL ?? DATABASE_URL). Lanca se nenhuma estiver definida ou se qualquer uma nao for o database demo.
 */
export function assertAllDemoTargets(env: NodeJS.ProcessEnv): string {
  const urls = [env.DIRECT_URL, env.DATABASE_URL].filter((url): url is string => Boolean(url));
  if (urls.length === 0) {
    throw new Error('Seed demo recusado: DATABASE_URL/DIRECT_URL ausente.');
  }
  for (const url of urls) {
    assertDemoSeedTarget(url, env.DEMO_SEED_CONFIRM, env);
  }
  return env.DIRECT_URL || (env.DATABASE_URL as string);
}

/** Credencial do usuario demo, SO por env (sem default de e-mail/senha no codigo). */
export function readDemoUserFromEnv(env: NodeJS.ProcessEnv): DemoUser {
  const email = env.DEMO_USER_EMAIL?.trim().toLowerCase();
  if (!email) {
    throw new Error('DEMO_USER_EMAIL ausente.');
  }
  if (!RESERVED_EMAIL_DOMAIN.test(email)) {
    throw new Error('DEMO_USER_EMAIL precisa usar um dominio reservado (example.com, example.org ou example.net).');
  }
  const password = env.DEMO_USER_PASSWORD;
  if (!password) {
    throw new Error('DEMO_USER_PASSWORD ausente.');
  }
  if (password.length < MIN_DEMO_PASSWORD_LENGTH) {
    throw new Error(`DEMO_USER_PASSWORD precisa ter pelo menos ${MIN_DEMO_PASSWORD_LENGTH} caracteres.`);
  }
  return {
    email,
    password,
    name: env.DEMO_USER_NAME?.trim() || DEFAULT_DEMO_USER_NAME,
  };
}
