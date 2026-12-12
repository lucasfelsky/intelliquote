// Auditoria SOMENTE LEITURA do motivo da revisao (IndentQuote.revisionReason) das cotacoes R2+.
// Casca fina: toda a regra esta em src/utils/indentRevisaoMotivoAuditoria.ts. NAO existe --apply: o script nao grava nada
// (a leitura roda em transacao READ ONLY). O stdout traz so contagens; o texto do motivo existe SO no CSV (--saida).
//
// Uso (PowerShell 5.1, cwd = programa\; DATABASE_URL definida so na sessao, via Cloud SQL Auth Proxy do runbook;
// CSV SEMPRE fora do repositorio, que e publico, e de preferencia fora do OneDrive):
//   1) pasta do CSV:
//      New-Item -ItemType Directory -Force C:\auditoria-indent | Out-Null
//   2) auditoria:
//      node node_modules/ts-node/dist/bin.js --transpile-only scripts/indent-revisao-motivo-auditoria.ts --saida C:\auditoria-indent\motivos-r2.csv
//   3) limpar a sessao:
//      Remove-Item Env:DATABASE_URL
//   Opcional: --id N (repetivel) restringe as cotacoes lidas. Se o CSV ja existir, ele e SOBRESCRITO.
// Exit 0 = ok (com ou sem barradas); 1 = CSV nao gravado ou erro inesperado; 2 = argumento/ambiente invalido.
// O stdout nunca traz e-mail, nome de fornecedor/cliente, texto do motivo nem a DATABASE_URL.
import 'dotenv/config';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { prisma } from '../src/lib/prisma';
import {
  executarAuditoriaMotivo,
  lerArgumentosMotivo,
  paraCsvMotivo,
  resumoMotivo,
} from '../src/utils/indentRevisaoMotivoAuditoria';

async function main(): Promise<number> {
  const config = lerArgumentosMotivo(process.argv.slice(2), {
    raizRepo: path.resolve(__dirname, '..', '..'),
    databaseUrl: process.env.DATABASE_URL ?? '',
  });
  if (!config.ok) {
    process.stderr.write(`${config.erro}\n`);
    return config.codigo;
  }

  // A pasta do CSV e conferida ANTES de consultar o banco.
  if (config.saida && !fs.existsSync(path.dirname(path.resolve(config.saida)))) {
    process.stderr.write('A pasta de --saida nao existe: crie-a antes. Nada foi lido.\n');
    return 2;
  }

  const relatorio = await executarAuditoriaMotivo(prisma, { ids: config.ids, agora: new Date() });
  // O resumo sai ANTES do CSV: se o CSV falhar, o operador ainda ve as contagens.
  for (const texto of resumoMotivo(relatorio, config.banco, config.saida !== null)) process.stdout.write(`${texto}\n`);
  let codigo = 0;
  if (config.saida) {
    try {
      fs.writeFileSync(config.saida, paraCsvMotivo(relatorio.linhas), 'utf8');
    } catch {
      process.stderr.write('O CSV nao foi gravado; o resumo acima mostra as contagens.\n');
      codigo = 1;
    }
  }
  return codigo;
}

main()
  .then((codigo) => {
    process.exitCode = codigo;
  })
  .catch((error: unknown) => {
    // Nunca imprime error.message (pode trazer host/usuario da conexao): so o nome e o codigo do erro.
    const nome = error instanceof Error ? error.name : 'Error';
    const codigo = (error as { code?: unknown } | null)?.code;
    process.stderr.write(`erro inesperado (${nome}${typeof codigo === 'string' ? ` ${codigo}` : ''}).\n`);
    process.stderr.write(`Se for 'Unknown field revisionReason', rode 'npx prisma generate' em programa\\ e repita. P1001 = proxy/banco inacessivel.\n`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
