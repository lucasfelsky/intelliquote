// Backfill de IndentQuote.destination a partir do porto dos tokens do portal (cotacoes enviadas antes do #309).
// Casca fina: toda a regra esta em src/utils/indentDestinoBackfill.ts. Padrao = DRY-RUN somente leitura;
// --apply grava SO as cotacoes DERIVAVEL (1 porto distinto nos tokens validos), com AuditLog por cotacao.
//
// Uso (PowerShell, cwd = programa/; CSV SEMPRE fora do repositorio, que e publico, e de preferencia fora do OneDrive):
//   1) dry-run (nao grava):
//      node node_modules/ts-node/dist/bin.js --transpile-only scripts/indent-destino-backfill.ts --saida C:\fora-do-repo\destino-dryrun.csv
//   2) canario (grava so a 1a cotacao DERIVAVEL):
//      node node_modules/ts-node/dist/bin.js --transpile-only scripts/indent-destino-backfill.ts --apply --limit 1 --confirmo-banco <host:porta/banco>
//   3) gravar tudo (so apos conferir o dry-run; fora do horario comercial):
//      node node_modules/ts-node/dist/bin.js --transpile-only scripts/indent-destino-backfill.ts --apply --confirmo-banco <host:porta/banco> --saida C:\fora-do-repo\destino-apply.csv
//   Opcional: --id N (repetivel) restringe as cotacoes lidas. Idempotente: a 2a rodada devolve DERIVAVEL: 0.
// O stdout nunca traz e-mail, nome de fornecedor/cliente nem a DATABASE_URL.
import 'dotenv/config';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { prisma } from '../src/lib/prisma';
import {
  executarBackfillDestino,
  lerArgumentosDestino,
  paraCsvDestino,
  resumoDeTexto,
} from '../src/utils/indentDestinoBackfill';

async function main(): Promise<number> {
  const config = lerArgumentosDestino(process.argv.slice(2), {
    raizRepo: path.resolve(__dirname, '..', '..'),
    databaseUrl: process.env.DATABASE_URL ?? '',
  });
  if (!config.ok) {
    process.stderr.write(`${config.erro}\n`);
    return config.codigo;
  }

  // A pasta do CSV e conferida ANTES de executar: falhar depois do --apply esconderia que ja gravou.
  if (config.saida && !fs.existsSync(path.dirname(path.resolve(config.saida)))) {
    process.stderr.write('A pasta de --saida nao existe: crie-a antes. Nada foi executado.\n');
    return 2;
  }

  const relatorio = await executarBackfillDestino(prisma, {
    aplicar: config.aplicar,
    ids: config.ids,
    limite: config.limite,
  });
  // O resumo sai ANTES do CSV: se o CSV falhar, o operador ainda ve o que foi gravado.
  for (const texto of resumoDeTexto(relatorio, config.banco)) process.stdout.write(`${texto}\n`);
  let codigo = relatorio.porClassificacao.NAO_ENCONTRADA > 0 || relatorio.porResultado.MUDOU > 0 ? 1 : 0;
  if (config.saida) {
    try {
      fs.writeFileSync(config.saida, paraCsvDestino(relatorio.linhas), 'utf8');
    } catch {
      process.stderr.write('O CSV nao foi gravado; o resumo acima mostra o que o banco processou.\n');
      codigo = 1;
    }
  }
  return codigo;
}

main()
  .then((codigo) => {
    process.exitCode = codigo;
  })
  .catch(() => {
    process.stderr.write('erro inesperado\n');
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
