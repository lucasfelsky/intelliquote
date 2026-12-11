import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/prisma', async () => (await import('./helpers/indentRoutesMock')).createIndentPrismaModule());
vi.mock('../src/mailer/MailerService', async (original) =>
  (await import('./helpers/indentEnvioFixtures')).createMailerModule(await original<Record<string, unknown>>()),
);
import '../src/app'; // carrega o app na coleta, fora do timeout do 1o teste

import { EMAIL_LOGO_COLOR_CID } from '../src/mailer/emailLogo';
import { IndentPortalNotificationService } from '../src/services/IndentPortalNotificationService';
import { auditCall, call, loginAs, prismaMock, tx } from './helpers/indentRoutesMock';
import {
  activeToken,
  envioClient,
  envioSupplier,
  mailerMock,
  portalQuote,
  resetEnvioMocks,
  resetPortalMocks,
  sendBody,
  sentMails,
  sentWithTokens,
} from './helpers/indentEnvioFixtures';

// Remake dos e-mails do Indent: pedido ao fornecedor (logo inline, Attached, titulo) e aviso a Compras (contexto, logo colorido).
// Nomes FICTICIOS (repo publico). Usuario logado: id 7.

const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n').toString('base64');

type SentAttachment = { filename: string; contentType: string; cid?: string };

describe('pedido ao fornecedor: logo inline, Attached e titulo', () => {
  beforeEach(resetEnvioMocks);

  it('envio sem PDF: so o logo colorido inline; sem "Attached"; IndentMailLog.attachmentNames vazio; titulo com o fornecedor', async () => {
    const cookie = await loginAs('comprador');

    const res = await call('post', '/quotes/100/send', cookie, sendBody());

    expect(res.status).toBe(200);
    const mail = sentMails()[0];
    const attachments = mail.attachments as SentAttachment[];

    expect(attachments).toHaveLength(1);
    expect(attachments[0].cid).toBe(EMAIL_LOGO_COLOR_CID);
    expect(attachments[0].contentType).toBe('image/png');
    expect(String(mail.html)).not.toContain('Attached:');
    expect(String(mail.html)).toContain('>NEW INQUIRY | Acme Chemicals x CUSTOMER</h1>');
    expect(String(mail.text).split('\n')[0]).toBe('NEW INQUIRY | Acme Chemicals x CUSTOMER');
    expect(String(mail.html)).not.toContain(envioClient.name);
    expect(tx.indentMailLog.create.mock.calls[0][0].data.attachmentNames).toEqual([]);
  });

  it('envio com parceria e cliente visivel: o titulo traz o nome do cliente no lugar de CUSTOMER', async () => {
    const cookie = await loginAs('comprador');
    tx.indentSupplier.findUnique.mockResolvedValue(envioSupplier({ hasPartnership: true }));

    const res = await call('post', '/quotes/100/send', cookie, sendBody({ showClientName: true }));

    expect(res.status).toBe(200);
    expect(String(sentMails()[0].html)).toContain(`>NEW INQUIRY | Acme Chemicals x ${envioClient.name}</h1>`);
  });

  it('envio com PDF confirmado: PDF no indice 0, logo por ultimo; o logo nao entra em attachmentNames', async () => {
    const cookie = await loginAs('comprador');
    const attachments = [{ fileName: 'Spec/sheet?.PDF', contentBase64: PDF }];

    const res = await call('post', '/quotes/100/send', cookie, sendBody({ attachments, attachmentsConfirmed: true }));

    expect(res.status).toBe(200);
    const mail = sentMails()[0];
    const sent = mail.attachments as SentAttachment[];

    expect(sent).toHaveLength(2);
    expect(sent[0].filename).toBe('Specsheet.pdf');
    expect(sent[0].cid).toBeUndefined();
    expect(sent[sent.length - 1].cid).toBe(EMAIL_LOGO_COLOR_CID);
    expect(String(mail.html)).toContain('<b>Attached:</b> Specsheet.pdf');
    expect(tx.indentMailLog.create.mock.calls[0][0].data.attachmentNames).toEqual(['Specsheet.pdf']);
    expect(auditCall('indent_quote.sent')).toMatchObject({ metadata: { attachmentNames: ['Specsheet.pdf'] } });
  });

  it('reenvio: logo inline, titulo com o fornecedor e nenhuma linha "Attached"', async () => {
    const cookie = await loginAs('comprador');
    tx.indentQuote.findUnique.mockResolvedValue(sentWithTokens());
    tx.indentPortalToken.findMany.mockResolvedValue([activeToken(11, 'wei@acme.test')]);

    const res = await call('post', '/quotes/100/resend', cookie, {});

    expect(res.status).toBe(200);
    const mail = sentMails()[0];

    expect(mail.templateVars.kind).toBe('RESEND');
    expect((mail.attachments as SentAttachment[]).map((a) => a.cid)).toEqual([EMAIL_LOGO_COLOR_CID]);
    expect(String(mail.html)).not.toContain('Attached:');
    expect(String(mail.html)).toContain('>NEW INQUIRY | Acme Chemicals x CUSTOMER</h1>');
  });
});

describe('aviso a Compras: contexto e logo colorido', () => {
  const notice = { quoteId: 100, version: 1, afterAcceptance: false };
  const sentAt = new Date('2026-12-11T15:00:00Z');
  const submittedAt = new Date('2026-12-12T13:42:00Z');

  beforeEach(() => {
    resetPortalMocks();
    prismaMock.indentMailLog.findFirst.mockResolvedValue({ sentById: 7 });
    prismaMock.user.findUnique.mockResolvedValue({ name: 'Ana Compradora', email: 'ana@sq.test', isActive: true, role: { name: 'comprador' } });
  });

  it('inclui produtos, destino, quem enviou e as datas; anexa o logo colorido; templateVars continua enxuto', async () => {
    prismaMock.indentQuote.findUnique
      .mockResolvedValueOnce(portalQuote())
      .mockResolvedValueOnce({ ...portalQuote(), destination: 'Santos, Brazil', sentAt, portalResponse: { submittedAt } });

    await IndentPortalNotificationService.notifyResponseReceived(notice);

    expect(mailerMock.sendAndLog).toHaveBeenCalledTimes(1);
    const mail = sentMails()[0];
    const html = String(mail.html);

    expect(html).toContain('Zinco e mais 1 item');
    expect(html).toContain('Santos, Brazil (CFR)');
    expect(html).toContain('Ana Compradora, em 11/12/2026');
    expect(html).toContain('12/12/2026, 10h42');
    expect(String(mail.text)).toContain('Produtos: Zinco e mais 1 item');
    expect((mail.attachments as SentAttachment[]).map((a) => a.cid)).toEqual([EMAIL_LOGO_COLOR_CID]);
    expect(mail.templateVars).toEqual({ quoteId: 100, version: 1, afterAcceptance: false });
  });

  it('a consulta de contexto falha: o aviso sai mesmo assim, sem as linhas de contexto, e nao lanca', async () => {
    prismaMock.indentQuote.findUnique.mockResolvedValueOnce(portalQuote()).mockRejectedValueOnce(new Error('db fora do ar'));

    await expect(IndentPortalNotificationService.notifyResponseReceived(notice)).resolves.toBeUndefined();

    expect(mailerMock.sendAndLog).toHaveBeenCalledTimes(1);
    const html = String(sentMails()[0].html);

    expect(html).not.toContain('Produtos');
    expect(html).not.toContain('Destino');
    expect(html).toContain('Ver cotação no IntelliQuote');
  });

  it('o select do contexto nao pede preco, token nem cliente', async () => {
    prismaMock.indentQuote.findUnique.mockResolvedValueOnce(portalQuote()).mockResolvedValueOnce(portalQuote());

    await IndentPortalNotificationService.notifyResponseReceived(notice);

    const args = prismaMock.indentQuote.findUnique.mock.calls[1][0];

    expect(JSON.stringify(args.select)).not.toMatch(/price|token|client/i);
    expect(args.where).toEqual({ id: 100 });
  });
});
