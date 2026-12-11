import fs from 'fs';
import path from 'path';
import { mailerEnv } from '../config/env';
import { formatQuoteRef } from '../utils/indentQuote';
import { escapeHtml } from './renderQuoteDispatch';

// IQ Indent PR 4: e-mail EM INGLES de pedido de cotacao (novo pedido e revisao R2+) para o fornecedor.
// Template so em arquivo (sem EmailTemplateService). Todo valor passa por escapeHtml. O renderer NAO decide sigilo:
// recebe `endCustomer` ja filtrado pelo perfil de exposicao (null quando o fornecedor nao pode ver o cliente).

export type IndentMailKindName = 'REQUEST' | 'REVISION' | 'RESEND';

const TEMPLATE_FILE = 'indent-quote-request.en.html';

const CANDIDATE_PATHS = [
  path.join(__dirname, 'templates', TEMPLATE_FILE),
  path.join(__dirname, '..', '..', 'src', 'mailer', 'templates', TEMPLATE_FILE),
  path.join(process.cwd(), 'dist', 'src', 'mailer', 'templates', TEMPLATE_FILE),
  path.join(process.cwd(), 'src', 'mailer', 'templates', TEMPLATE_FILE),
];

function resolveTemplatePath(): string {
  for (const candidate of CANDIDATE_PATHS) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return CANDIDATE_PATHS[0];
}

const TEMPLATE_PATH = resolveTemplatePath();

function loadFileTemplate(): string {
  return fs.readFileSync(TEMPLATE_PATH, 'utf-8');
}

/** Link do portal do Indent. O token CRU so existe em memoria: nunca em MailLog, AuditLog nem logger. */
export function buildIndentPortalLink(rawToken: string): string {
  const base = mailerEnv.portalUrl.replace(/\/$/, '');
  return `${base}/portal/indent?token=${encodeURIComponent(rawToken)}&v=${Date.now()}`;
}

const SUBJECT_CLIENT_MAX = 80;

function singleLine(text: string): string {
  // eslint-disable-next-line no-control-regex
  return String(text ?? '').replace(/[\x00-\x1f\x7f\u2028\u2029]+/g, ' ').replace(/ {2,}/g, ' ').trim();
}

/**
 * Assunto sem CR/LF/TAB (anti injecao de cabecalho): `{REF} || NEW INQUIRY` + marca SQ + cliente (ou `customer`).
 * R1: `NNN/AA || ...`; R2+: `R<n> - NNN/AA || ...`. O renderer NAO decide sigilo: o chamador passa `null`
 * quando o perfil de exposicao nao permite mostrar o cliente (vazio/so espaco tambem vira `customer`).
 */
export function buildIndentSubject(processNumber: string, revision: number, clientName: string | null): string {
  const ref = singleLine(formatQuoteRef(processNumber, revision));
  const raw = singleLine(clientName ?? '');
  const name =
    raw === '' ? 'customer' : raw.length > SUBJECT_CLIENT_MAX ? `${raw.slice(0, SUBJECT_CLIENT_MAX - 1).trimEnd()}…` : raw;

  return `${ref} || NEW INQUIRY | SQ QUÍMICA x ${name}`;
}

/** Uma linha do bloco "What changed" do e-mail da revisao (R2+). Valores ja em texto; o renderer escapa. */
export interface IndentRevisionMailChange {
  kind: 'updated' | 'added' | 'removed';
  name: string;
  cas: string | null;
  quantityKg: string;
  previousQuantityKg?: string;
}

export interface IndentQuoteRequestVars {
  processNumber: string;
  revision: number;
  subject: string;
  portalLink: string;
  expiresAt: Date;
  destinationPort: string;
  incoterm: string;
  message: string | null;
  endCustomer: string | null;
  items: Array<{ name: string; cas: string | null; quantityKg: string }>;
  supplierName?: string; // nome do fornecedor no titulo; ausente/vazio = SQ QUÍMICA
  attachmentNames?: string[]; // nomes JA saneados dos PDFs da Compras (sem o logo); ausente/vazio = sem linha "Attached"
  revisionChanges?: IndentRevisionMailChange[]; // so R2+: alterados, novos e removidos; ausente/vazio = sem linhas
  revisionReason?: string | null; // so R2+: motivo da revisao ("Note from SQ"); o sigilo e checado por quem chama
}

function formatExpiresOn(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

function formatQuantity(quantityKg: string): string {
  const value = Number(quantityKg);

  if (!Number.isFinite(value)) {
    return quantityKg;
  }

  return value.toLocaleString('en-US', { maximumFractionDigits: 3 });
}

function messageToHtml(message: string): string {
  return escapeHtml(message.replace(/\r\n?/g, '\n')).replace(/\n/g, '<br>');
}

// Paragrafo de abertura. R2: a referencia vai em negrito so no HTML (escapada); o texto simples e a mesma frase sem tags.
function introParts(
  vars: IndentQuoteRequestVars,
  ref: string,
  hasQuotableChange: boolean,
): { html: string; text: string } {
  if (vars.revision > 1) {
    const before = 'Thank you for your offer. Please review your prices for request ';
    // Com item alterado/novo: os mantidos ja vem preenchidos e o fornecedor so precifica o que mudou.
    const after = hasQuotableChange
      ? '. Prices for items that did not change are already filled in on the form; please enter prices for the items marked as updated or new.'
      : '. Your previous offer is already filled in on the form: change only what is different.';

    return { html: `${escapeHtml(before)}<b>${escapeHtml(ref)}</b>${escapeHtml(after)}`, text: `${before}${ref}${after}` };
  }

  const literal = 'SQ Química requests your best offer for the items below, in US$ or EUR per kg, FOB and CFR.';

  return { html: escapeHtml(literal), text: literal };
}

// Titulo do e-mail (h1): a linha do assunto sem a referencia. O cliente e SO o `endCustomer` que o renderer ja recebe filtrado pelo perfil de
// exposicao (null = CUSTOMER); o renderer nao decide sigilo. Nomes em linha unica e truncados como no assunto.
function clampName(raw: string): string {
  const name = singleLine(raw);

  return name.length > SUBJECT_CLIENT_MAX ? `${name.slice(0, SUBJECT_CLIENT_MAX - 1).trimEnd()}…` : name;
}

// Bloco "What changed" (R2+): linhas por mudanca (limite fixo, com linha de excedente) e a nota da SQ. Tudo em texto puro aqui;
// o HTML escapa na montagem. O renderer nao decide sigilo: motivo e nomes ja chegam checados por quem chama.
const WHAT_CHANGED_MAX_LINES = 15;

function whatChangedLine(change: IndentRevisionMailChange): string {
  const name = clampName(change.name);
  const quantity = `${formatQuantity(change.quantityKg)} kg`;

  if (change.kind === 'updated') {
    const previous = change.previousQuantityKg !== undefined ? `${formatQuantity(change.previousQuantityKg)} kg` : '';

    return `Quantity updated: ${name}, ${previous} to ${quantity}`;
  }

  return change.kind === 'added' ? `New item: ${name}, ${quantity}` : `No longer requested: ${name}, ${quantity}`;
}

function buildWhatChanged(
  changes: IndentRevisionMailChange[],
  reason: string | null,
): { lines: string[]; note: string | null } {
  const lines = changes.slice(0, WHAT_CHANGED_MAX_LINES).map(whatChangedLine);
  const extra = changes.length - WHAT_CHANGED_MAX_LINES;

  if (extra > 0) {
    lines.push(`…and ${extra} more ${extra === 1 ? 'change' : 'changes'}. See the quotation form for the full list.`);
  }

  return { lines, note: reason !== null ? `Note from SQ: ${reason}` : null };
}

function buildInquiryTitle(supplierName: string | undefined, endCustomer: string | null): string {
  const supplier = clampName(supplierName ?? '');
  const customer = endCustomer !== null ? clampName(endCustomer) : '';

  return `NEW INQUIRY | ${supplier === '' ? 'SQ QUÍMICA' : supplier} x ${customer === '' ? 'CUSTOMER' : customer}`;
}

const FONT = 'Aptos,Arial,Helvetica,sans-serif';
const ROW_BORDER = 'border-bottom:1px solid #D5E0E2;';

// Lista numerada: circulo com o numero, nome + CAS (so se houver) e a quantidade em kg a direita.
function renderItemsRows(items: IndentQuoteRequestVars['items']): string {
  return items
    .map((item, index) => {
      const cas = item.cas
        ? `<span class="mu" style="display:block;font:13px/18px ${FONT};color:#4A5C64;">CAS ${escapeHtml(item.cas)}</span>`
        : '';

      return (
        `<tr><td class="bd" width="36" valign="top" style="padding:14px 0;${ROW_BORDER}"><span class="bgs acc" style="display:inline-block;width:26px;height:26px;border-radius:13px;background:#E8F5F1;color:#007A66;font:bold 14px/26px ${FONT};text-align:center;">${index + 1}</span></td>` +
        `<td class="bd" valign="top" style="padding:14px 8px 14px 0;${ROW_BORDER}"><span class="tx" style="display:block;font:bold 16px/22px ${FONT};color:#144155;">${escapeHtml(item.name)}</span>${cas}</td>` +
        `<td class="bd tx" valign="top" align="right" style="padding:14px 0;${ROW_BORDER}font:bold 16px/22px ${FONT};color:#144155;white-space:nowrap;text-align:right;">${escapeHtml(formatQuantity(item.quantityKg))} kg</td></tr>`
      );
    })
    .join('\n');
}

// Soma em milesimos inteiros (sem erro de ponto flutuante). null se a lista for vazia ou algum valor nao for numerico.
function totalKg(items: IndentQuoteRequestVars['items']): string | null {
  if (items.length === 0) return null;

  let thousandths = 0;
  for (const item of items) {
    const value = Number(item.quantityKg);
    if (!Number.isFinite(value)) return null;
    thousandths += Math.round(value * 1000);
  }

  return formatQuantity(String(thousandths / 1000));
}

function applyTemplate(template: string, optional: Record<string, boolean>, values: Record<string, string>): string {
  const withBlocks = template.replace(/<!--IF:(\w+)-->([\s\S]*?)<!--ENDIF:\1-->/g, (_match, key: string, body: string) =>
    optional[key] ? body : '',
  );

  // Passada unica: um valor que contenha `{{x}}` nao e reprocessado.
  return withBlocks.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => values[key] ?? '');
}

export function renderIndentQuoteRequest(vars: IndentQuoteRequestVars): { subject: string; html: string; text: string } {
  const subject = singleLine(vars.subject);
  const ref = formatQuoteRef(vars.processNumber, vars.revision);
  const revision = vars.revision > 1;
  const expiresOn = formatExpiresOn(vars.expiresAt);
  const message = vars.message && vars.message.trim() !== '' ? vars.message : null;
  const endCustomer = vars.endCustomer && vars.endCustomer.trim() !== '' ? vars.endCustomer : null;
  const title = revision ? 'Price update requested' : 'Quotation request';
  const numberLabel = revision ? 'Revision' : 'Request';
  const total = totalKg(vars.items);
  const attachmentNames = (vars.attachmentNames ?? []).map((name) => name.trim()).filter((name) => name !== '');
  const city = vars.destinationPort.split(',')[0].trim();
  const count = vars.items.length;
  const itemsLabel = `${count} ${count === 1 ? 'item' : 'items'}`;
  const headline = buildInquiryTitle(vars.supplierName, endCustomer);
  const preheader = `${title} ${ref} · ${vars.incoterm} ${city} · ${itemsLabel}. Open the secure form to quote.`;
  const changes = revision ? (vars.revisionChanges ?? []) : [];
  const reasonLine = singleLine(vars.revisionReason ?? '');
  const reason = revision && reasonLine !== '' ? reasonLine : null;
  const showWhatChanged = revision && (changes.length > 0 || reason !== null);
  const whatChanged = buildWhatChanged(showWhatChanged ? changes : [], showWhatChanged ? reason : null);
  const intro = introParts(
    vars,
    ref,
    changes.some((change) => change.kind === 'updated' || change.kind === 'added'),
  );

  const html = applyTemplate(
    loadFileTemplate(),
    {
      message: message !== null,
      endCustomer: endCustomer !== null,
      total: total !== null,
      attachments: attachmentNames.length > 0,
      whatChanged: showWhatChanged,
    },
    {
      whatChangedRows: whatChanged.lines
        .map((line) => `<div class="tx" style="margin:0 0 4px;font:15px/22px ${FONT};color:#144155;">${escapeHtml(line)}</div>`)
        .join(''),
      whatChangedNote:
        whatChanged.note !== null
          ? `<div class="tx" style="margin:8px 0 0;font:15px/22px ${FONT};color:#144155;">${escapeHtml(whatChanged.note)}</div>`
          : '',
      subject: escapeHtml(subject),
      preheader: escapeHtml(preheader),
      headline: escapeHtml(headline),
      numberLabel,
      processNumber: escapeHtml(ref),
      intro: intro.html,
      message: message !== null ? messageToHtml(message) : '',
      endCustomer: endCustomer !== null ? escapeHtml(endCustomer) : '',
      destinationPort: escapeHtml(vars.destinationPort),
      incoterm: escapeHtml(vars.incoterm),
      itemsRows: renderItemsRows(vars.items),
      totalKg: total !== null ? escapeHtml(total) : '',
      attachmentNames: attachmentNames.map(escapeHtml).join(', '),
      portalLink: escapeHtml(vars.portalLink),
      expiresOn: escapeHtml(expiresOn),
    },
  );

  const lines = [
    headline,
    `${numberLabel} ${ref}`,
    '',
    intro.text,
    '',
  ];

  if (showWhatChanged) {
    lines.push('What changed:', ...whatChanged.lines.map((line) => `- ${line}`));
    if (whatChanged.note !== null) {
      lines.push(whatChanged.note);
    }
    lines.push('');
  }

  lines.push(
    'Open quotation form:',
    vars.portalLink,
    `Personal link, valid until ${expiresOn}. Please do not share it.`,
    '',
  );

  if (message !== null) {
    lines.push('Message from SQ Química:', message.replace(/\r\n?/g, '\n'), '');
  }

  lines.push('Items to quote:');
  for (const item of vars.items) {
    lines.push(`- ${item.name}${item.cas ? ` (CAS ${item.cas})` : ''}: ${formatQuantity(item.quantityKg)} kg`);
  }
  lines.push('', `Incoterm: ${vars.incoterm}`, `Destination port: ${vars.destinationPort}`);
  if (endCustomer !== null) {
    lines.push(`End customer: ${endCustomer}`);
  }
  if (total !== null) {
    lines.push(`Total quantity: ${total} kg`);
  }
  if (attachmentNames.length > 0) {
    lines.push('', `Attached: ${attachmentNames.join(', ')}`);
  }
  lines.push(
    '',
    'What the form asks: choose the packaging for each item; enter the FOB and CFR price per kg; add production lead time and payment terms; add offer validity (and the manufacturer, if you are a trading company).',
    '',
    'IntelliQuote Indent · SQ Química · Química é Vida!',
    'Reply to this e-mail to reach the SQ Química Indent team.',
  );

  return { subject, html, text: lines.join('\n') };
}
