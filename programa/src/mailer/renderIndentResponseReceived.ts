import fs from 'fs';
import path from 'path';
import { escapeHtml } from './renderQuoteDispatch';

// IQ Indent PR 4a-2: aviso INTERNO (pt-BR) a Compras quando o fornecedor responde (ou revisa) pelo portal. Template so em arquivo
// (sem EmailTemplateService). Todo valor passa por escapeHtml. SEM preco e SEM token: o e-mail so aponta para a cotacao no IQ.

const TEMPLATE_FILE = 'indent-response-received.pt.html';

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

export interface IndentResponseReceivedVars {
  supplierName: string;
  ref: string; // NNN/AA ou R<n> - NNN/AA
  version: number;
  afterAcceptance: boolean;
  quoteUrl: string;
  // Contexto OPCIONAL (aviso a Compras). Ausente/vazio = a linha some. Sem preco e sem token: so nomes, destino, remetente e datas.
  productNames?: string[]; // na ordem da cotacao
  destination?: string | null;
  incoterm?: string | null; // vai entre parenteses depois do destino
  sentByName?: string | null;
  sentAt?: Date | null; // IndentQuote.sentAt
  receivedAt?: Date | null; // IndentPortalResponse.submittedAt
}

const TIME_ZONE = 'America/Sao_Paulo';

function validDate(date: unknown): date is Date {
  return date instanceof Date && !Number.isNaN(date.getTime());
}

function formatDateBr(date: Date): string {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: TIME_ZONE, day: '2-digit', month: '2-digit', year: 'numeric' }).format(date);
}

// dd/mm/aaaa, HHhMM no fuso de Sao Paulo (nunca UTC).
function formatDateTimeBr(date: Date): string {
  const parts = new Intl.DateTimeFormat('pt-BR', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const hour = parts.find((part) => part.type === 'hour')?.value ?? '00';
  const minute = parts.find((part) => part.type === 'minute')?.value ?? '00';

  return `${formatDateBr(date)}, ${hour}h${minute}`;
}

function productsLine(names: string[] | undefined): string | null {
  const clean = (names ?? []).map((name) => singleLine(name)).filter((name) => name !== '');

  if (clean.length === 0) return null;
  if (clean.length === 1) return clean[0];

  const others = clean.length - 1;

  return `${clean[0]} e mais ${others} ${others === 1 ? 'item' : 'itens'}`;
}

function destinationLine(destination: string | null | undefined, incoterm: string | null | undefined): string | null {
  const place = singleLine(destination ?? '');
  if (place === '') return null;

  const term = singleLine(incoterm ?? '');

  return term === '' ? place : `${place} (${term})`;
}

function sentByLine(name: string | null | undefined, sentAt: Date | null | undefined): string | null {
  const who = singleLine(name ?? '');
  const when = validDate(sentAt) ? formatDateBr(sentAt) : null;

  if (who !== '' && when !== null) return `${who}, em ${when}`;
  if (who !== '') return who;
  if (when !== null) return `Equipe Indent, em ${when}`;

  return null;
}

// Assunto sem CR/LF/TAB (anti injecao de cabecalho): o nome do fornecedor vem do cadastro.
function singleLine(text: string): string {
  // eslint-disable-next-line no-control-regex
  return String(text ?? '').replace(/[\x00-\x1f\x7f\u2028\u2029]+/g, ' ').replace(/ {2,}/g, ' ').trim();
}

export function buildIndentResponseSubject(vars: Pick<IndentResponseReceivedVars, 'supplierName' | 'ref' | 'version' | 'afterAcceptance'>): string {
  const version = vars.version > 1 ? ` (versão ${vars.version})` : '';
  const late = vars.afterAcceptance ? ' (após aceite de outra cotação)' : '';

  return singleLine(`[IQ Indent] Resposta de ${vars.supplierName} na cotação ${vars.ref}${version}${late}`);
}

// Passada unica nos valores: um valor que contenha `{{x}}` nao e reprocessado. Os blocos IF podem aninhar (ex.: `context` com uma linha por IF);
// por isso os blocos sao resolvidos em rodadas, SEMPRE antes de qualquer valor entrar no HTML.
function applyTemplate(template: string, optional: Record<string, boolean>, values: Record<string, string>): string {
  const blocks = /<!--IF:(\w+)-->([\s\S]*?)<!--ENDIF:\1-->/g;
  let withBlocks = template;

  for (let round = 0; round < 5 && withBlocks.includes('<!--IF:'); round += 1) {
    withBlocks = withBlocks.replace(blocks, (_match, key: string, body: string) => (optional[key] ? body : ''));
  }

  return withBlocks.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => values[key] ?? '');
}

export function renderIndentResponseReceived(vars: IndentResponseReceivedVars): { subject: string; html: string; text: string } {
  const subject = buildIndentResponseSubject(vars);
  const versionLabel = vars.version > 1 ? `versão ${vars.version}` : '';
  const supplierName = singleLine(vars.supplierName);

  const products = productsLine(vars.productNames);
  const destination = destinationLine(vars.destination, vars.incoterm);
  const sentBy = sentByLine(vars.sentByName, vars.sentAt);
  const receivedAt = validDate(vars.receivedAt) ? formatDateTimeBr(vars.receivedAt) : null;
  const context = products !== null || destination !== null || sentBy !== null || receivedAt !== null;

  const html = applyTemplate(
    fs.readFileSync(TEMPLATE_PATH, 'utf-8'),
    {
      versionLabel: versionLabel !== '',
      afterAcceptance: vars.afterAcceptance,
      context,
      products: products !== null,
      destination: destination !== null,
      sentBy: sentBy !== null,
      receivedAt: receivedAt !== null,
    },
    {
      subject: escapeHtml(subject),
      supplierName: escapeHtml(supplierName),
      ref: escapeHtml(vars.ref),
      versionLabel: escapeHtml(versionLabel),
      quoteUrl: escapeHtml(vars.quoteUrl),
      products: escapeHtml(products ?? ''),
      destination: escapeHtml(destination ?? ''),
      sentBy: escapeHtml(sentBy ?? ''),
      receivedAt: escapeHtml(receivedAt ?? ''),
    },
  );

  const lines = [
    `${supplierName} respondeu pelo portal a cotação ${vars.ref} do Indent${versionLabel ? ` (${versionLabel})` : ''}.`,
  ];

  if (context) {
    lines.push('');
    if (products !== null) lines.push(`Produtos: ${products}`);
    if (destination !== null) lines.push(`Destino: ${destination}`);
    if (sentBy !== null) lines.push(`Enviada por: ${sentBy}`);
    if (receivedAt !== null) lines.push(`Resposta recebida: ${receivedAt}`);
  }

  if (vars.afterAcceptance) {
    lines.push('', 'Esta solicitação já tem outra cotação aceita. A resposta foi registrada, mas não altera o aceite.');
  }

  lines.push('', 'Veja a cotação no IntelliQuote:', vars.quoteUrl);

  return { subject, html, text: lines.join('\r\n') };
}
