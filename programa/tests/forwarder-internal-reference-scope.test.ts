// "Referencia interna" do forwarder (internalReference) e um campo de USO INTERNO: nunca pode
// sair do IQ (e-mail da PO, portal do fornecedor, dispatch). Nenhum renderer recebe o objeto
// Forwarder inteiro (so a string `forwarderInfo`), entao o sigilo e estrutural: o nome do campo
// so pode aparecer no CRUD (controller) e no validador. Se alguem passar a usa-lo em mailer,
// servico de PO ou portal, este teste falha e obriga uma revisao consciente.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const FIELD = 'internalReference';
const ALLOWED = new Set(['src/controllers/ForwarderController.ts', 'src/validators/domain.ts']);

function listTs(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listTs(full));
    else if (full.endsWith('.ts')) out.push(full);
  }
  return out;
}

describe('internalReference do forwarder e de uso interno', () => {
  it('aparece somente no controller de forwarders e no validador Zod (src/** e portal.html)', () => {
    const files = [...listTs(join(ROOT, 'src')), join(ROOT, 'public', 'portal.html')];
    const offenders = files
      .filter((file) => readFileSync(file, 'utf8').includes(FIELD))
      .map((file) => relative(ROOT, file).split(sep).join('/'))
      .filter((file) => !ALLOWED.has(file));

    expect(offenders).toEqual([]);
  });

  it('o controller e o validador realmente citam o campo (guarda contra teste vazio)', () => {
    for (const file of ALLOWED) {
      expect(readFileSync(join(ROOT, file), 'utf8')).toContain(FIELD);
    }
  });
});
