import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/prisma', async () => (await import('./helpers/indentRoutesMock')).createIndentPrismaModule());
vi.mock('../src/mailer/MailerService', async (original) =>
  (await import('./helpers/indentEnvioFixtures')).createMailerModule(await original<Record<string, unknown>>()),
);
import '../src/app'; // carrega o app na coleta, fora do timeout do 1o teste (o helper importa tarde)

import { buildClientTerms, findClientLeak, hasForbiddenBuyerPhrase } from '../src/utils/indentExposure';
import { call, loginAs, prismaMock, quoteItemRow, tx } from './helpers/indentRoutesMock';
import {
  activeToken,
  draftQuote,
  envioClient,
  envioSupplier,
  expectNothingSent,
  mailerMock,
  mockQuoteWithPrevious,
  outroCliente,
  portal,
  portalItem,
  portalQuote,
  portalTokenRow,
  previousItemRow,
  persistedJson,
  previousQuoteRow,
  RAW_TOKEN,
  resetEnvioMocks,
  resetPortalMocks,
  sendBody,
  sentMails,
  sentWithTokens,
} from './helpers/indentEnvioFixtures';

// Sigilo do cliente final no envio do IQ Indent (PR 4a), com NOMES FICTICIOS (repo publico): o e-mail (HTML, texto e assunto)
// de um fornecedor SEM parceria nunca cita o cliente nem frases como "buyer". Usuario logado: id 7.
// A segunda parte (4a-2) cobre a view JSON do portal publico.

beforeEach(resetEnvioMocks);

const FORBIDDEN = /\b(buyer|purchaser|on behalf of|our customer|comprador|nosso cliente)\b/i;

function expectNoClientIn(mail: Record<string, unknown>, client: { name: string; cnpj: string }) {
  const terms = buildClientTerms(client);
  const fields = { subject: String(mail.subject), html: String(mail.html), text: String(mail.text) };

  // A checagem usa o mesmo normalizador do backend (acento, caixa e pontuacao).
  expect(findClientLeak(fields, terms)).toBeNull();
  expect(hasForbiddenBuyerPhrase(fields.html)).toBe(false);
  expect(fields.html).not.toMatch(FORBIDDEN);
  expect(fields.text).not.toMatch(FORBIDDEN);
  expect(fields.subject).not.toMatch(FORBIDDEN);
  expect(fields.html).not.toContain('End customer');
  expect(fields.text).not.toContain('End customer');
}

// Item livre com o nome dado (sem produto): o nome do item vem da descricao.
function quoteWithItem(name: string, overrides: Record<string, unknown> = {}) {
  const base = quoteItemRow(201, 21);
  return draftQuote({
    items: [{ ...base, requestItem: { ...base.requestItem, productId: null, product: null, description: name } }],
    ...overrides,
  });
}

describe('sigilo do cliente no envio', () => {
  it('nome do cliente sem parceria -> 400 em showClientName', async () => {
    const cookie = await loginAs('comprador');

    const res = await call('post', '/quotes/100/send', cookie, sendBody({ showClientName: true }));

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Este fornecedor não tem parceria firmada: o nome do cliente não pode ser exibido.');
    expect(res.body.path).toBe('showClientName');
    expectNothingSent();
  });

  it('porto que identifica o cliente -> 400, com ou sem parceria', async () => {
    const cookie = await loginAs('comprador');
    const destinationPort = 'Terminal Industria Quimica Vale do Itajai';

    for (const hasPartnership of [false, true]) {
      tx.indentSupplier.findUnique.mockResolvedValue(envioSupplier({ hasPartnership }));
      const res = await call('post', '/quotes/100/send', cookie, sendBody({ destinationPort }));
      expect(res.status, String(hasPartnership)).toBe(400);
      expect(res.body.message).toBe('O porto de destino identifica o cliente. Informe só o porto.');
      expect(res.body.path).toBe('destinationPort');
    }
    expectNothingSent();
  });

  it('mensagem com o cliente ou frase proibida: barrada sem parceria, livre com parceria', async () => {
    const cookie = await loginAs('comprador');
    const literal =
      'A mensagem cita o cliente ou diz que a SQ é a compradora. Remova antes de enviar: este fornecedor não tem parceria firmada.';

    for (const message of ['This is for Industria Quimica Vale do Itajai Ltda', 'We are the buyer of this lot', 'Somos a compradora']) {
      const res = await call('post', '/quotes/100/send', cookie, sendBody({ message }));
      expect(res.status, message).toBe(400);
      expect(res.body.message).toBe(literal);
      expect(res.body.path).toBe('message');
    }
    expectNothingSent();

    tx.indentSupplier.findUnique.mockResolvedValue(envioSupplier({ hasPartnership: true }));
    const ok = await call('post', '/quotes/100/send', cookie, sendBody({ message: 'This is for Industria Quimica Vale do Itajai Ltda' }));
    expect(ok.status).toBe(200);
  });

  it('sentinela: item com o nome do cliente -> 422 com a CHAVE do campo, sem o valor, e nada enviado', async () => {
    const cookie = await loginAs('comprador');
    tx.indentQuote.findUnique.mockResolvedValue(quoteWithItem('Acido citrico (Industria Quimica Vale do Itajai)'));
    const warned: string[] = [];
    const spy = vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => void warned.push(args.map(String).join(' ')));

    const res = await call('post', '/quotes/100/send', cookie, sendBody());
    spy.mockRestore();

    expect(res.status).toBe(422);
    expect(res.body.message).toBe(
      'O conteúdo do e-mail identifica o cliente (campo: firstItemName). Revise o item ou o porto antes de enviar.',
    );
    expect(res.body.message).not.toContain('Vale');
    expect(warned.join('\n')).toContain('"field":"firstItemName"');
    expect(warned.join('\n')).not.toContain('Vale do Itajai');
    expectNothingSent();
  });

  it('com parceria o item pode citar o cliente (sentinela so vale sem parceria)', async () => {
    const cookie = await loginAs('comprador');
    tx.indentSupplier.findUnique.mockResolvedValue(envioSupplier({ hasPartnership: true }));
    tx.indentQuote.findUnique.mockResolvedValue(quoteWithItem('Acido citrico (Industria Quimica Vale do Itajai)'));

    expect((await call('post', '/quotes/100/send', cookie, sendBody())).status).toBe(200);
  });

  it('parceria + showClientName: o nome do cliente entra no e-mail e o token guarda showClientName', async () => {
    const cookie = await loginAs('comprador');
    tx.indentSupplier.findUnique.mockResolvedValue(envioSupplier({ hasPartnership: true }));

    const res = await call('post', '/quotes/100/send', cookie, sendBody({ showClientName: true }));

    expect(res.status).toBe(200);
    expect(tx.indentPortalToken.create.mock.calls[0][0].data.showClientName).toBe(true);
    expect(String(sentMails()[0].html)).toContain(envioClient.name);
    expect(tx.indentMailLog.create.mock.calls[0][0].data).toMatchObject({ hasPartnership: true, showClientName: true });
  });
});

describe('e-mail sem parceria: nenhum termo do cliente, nenhuma frase proibida, nenhum "End customer"', () => {
  for (const client of [envioClient, outroCliente]) {
    describe(client.name, () => {
      beforeEach(() => {
        tx.indentClient.findUnique.mockResolvedValue(client);
      });

      it('novo pedido', async () => {
        const cookie = await loginAs('comprador');

        const res = await call('post', '/quotes/100/send', cookie, sendBody({ message: 'Please send your best offer.' }));

        expect(res.status).toBe(200);
        expectNoClientIn(sentMails()[0], client);
      });

      it('revisao R2', async () => {
        const cookie = await loginAs('comprador');
        tx.indentQuote.findUnique.mockResolvedValue(draftQuote({ revision: 2, baseQuoteId: 99 }));

        const res = await call('post', '/quotes/100/send', cookie, sendBody());

        expect(res.status).toBe(200);
        expectNoClientIn(sentMails()[0], client);
      });

      it('reenvio', async () => {
        const cookie = await loginAs('comprador');
        tx.indentQuote.findUnique.mockResolvedValue(sentWithTokens());
        tx.indentPortalToken.findMany.mockResolvedValue([activeToken(11, 'wei@acme.test')]);

        const res = await call('post', '/quotes/100/resend', cookie, {});

        expect(res.status).toBe(200);
        expectNoClientIn(sentMails()[0], client);
      });
    });
  }

  it('reenvio com a parceria desligada depois do envio: o nome do cliente some, mesmo se o envio original o mostrava', async () => {
    const cookie = await loginAs('comprador');
    tx.indentQuote.findUnique.mockResolvedValue(sentWithTokens());
    tx.indentPortalToken.findMany.mockResolvedValue([activeToken(11, 'wei@acme.test', { showClientName: true })]);
    tx.indentSupplier.findUnique.mockResolvedValue(envioSupplier({ hasPartnership: false }));

    const res = await call('post', '/quotes/100/resend', cookie, {});

    expect(res.status).toBe(200);
    expect(tx.indentPortalToken.create.mock.calls[0][0].data.showClientName).toBe(false);
    expectNoClientIn(sentMails()[0], envioClient);
  });

  it('reenvio: mensagem do envio original que passou a citar o cliente (parceria caiu) -> 422 e nada enviado', async () => {
    const cookie = await loginAs('comprador');
    tx.indentQuote.findUnique.mockResolvedValue(sentWithTokens());
    tx.indentPortalToken.findMany.mockResolvedValue([
      activeToken(11, 'wei@acme.test', { message: 'For Industria Quimica Vale do Itajai Ltda', showClientName: true }),
    ]);

    const res = await call('post', '/quotes/100/resend', cookie, {});

    expect(res.status).toBe(422);
    expect(mailerMock.sendAndLog).not.toHaveBeenCalled();
    expect(tx.indentPortalToken.create).not.toHaveBeenCalled();
  });
});

describe('contraprovas: o cliente aparece so quando deve', () => {
  it('parceiro COM a opcao: o nome do cliente aparece (HTML e texto)', async () => {
    const cookie = await loginAs('comprador');
    tx.indentSupplier.findUnique.mockResolvedValue(envioSupplier({ hasPartnership: true }));

    const res = await call('post', '/quotes/100/send', cookie, sendBody({ showClientName: true }));

    expect(res.status).toBe(200);
    expect(String(sentMails()[0].html)).toContain('End customer');
    expect(String(sentMails()[0].html)).toContain(envioClient.name);
    expect(String(sentMails()[0].text)).toContain(`End customer: ${envioClient.name}`);
  });

  it('parceiro SEM a opcao: o nome do cliente nao aparece', async () => {
    const cookie = await loginAs('comprador');
    tx.indentSupplier.findUnique.mockResolvedValue(envioSupplier({ hasPartnership: true }));

    const res = await call('post', '/quotes/100/send', cookie, sendBody({ showClientName: false }));

    expect(res.status).toBe(200);
    expect(String(sentMails()[0].html)).not.toContain(envioClient.name);
    expect(String(sentMails()[0].html)).not.toContain('End customer');
  });

  it('sem parceria, o nome do cliente no item -> 422 e nada enviado', async () => {
    const cookie = await loginAs('comprador');
    tx.indentQuote.findUnique.mockResolvedValue(quoteWithItem('Citric acid for Industria Quimica Vale do Itajai Ltda'));

    const res = await call('post', '/quotes/100/send', cookie, sendBody());

    expect(res.status).toBe(422);
    expectNothingSent();
  });

  it('o HTML escapa a mensagem do fornecedor sem parceria (sem tag solta)', async () => {
    const cookie = await loginAs('comprador');

    const res = await call('post', '/quotes/100/send', cookie, sendBody({ message: '<b>Bold</b> & "quotes"' }));

    expect(res.status).toBe(200);
    expect(String(sentMails()[0].html)).toContain('&lt;b&gt;Bold&lt;/b&gt; &amp; &quot;quotes&quot;');
  });
});

// ---- Portal publico (4a-2): a view JSON de um fornecedor SEM parceria nunca cita o cliente nem frases de comprador ----
describe('sigilo do cliente no portal publico', () => {
  beforeEach(resetPortalMocks);

  const clients = [envioClient, outroCliente];

  function expectViewClean(body: unknown, client: { name: string; cnpj: string }) {
    const json = JSON.stringify(body);

    expect(findClientLeak({ json }, buildClientTerms(client))).toBeNull();
    expect(hasForbiddenBuyerPhrase(json)).toBe(false);
    expect(json).not.toMatch(FORBIDDEN);
    expect(json).not.toContain('End customer');
  }

  const states: Array<[string, Record<string, unknown>]> = [
    ['open', {}],
    ['revision', { revision: 2 }],
    ['sent', { status: 'RESPONDIDA', respondedAt: new Date('2026-11-14T12:00:00Z'), paymentTerms: 'L/C at sight', validUntil: new Date('2026-12-20T00:00:00Z'), productionLeadTimeDays: 12 }],
  ];

  for (const client of clients) {
    for (const [state, override] of states) {
      it(`${state}: sem parceria, a view nao cita ${client.name.split(' ')[0]} nem frases proibidas`, async () => {
        prismaMock.indentQuote.findUnique.mockResolvedValue(portalQuote({ request: { processNumber: '277/26', status: 'COTACAO', client }, ...override }));
        prismaMock.indentQuote.findFirst.mockResolvedValue({ currency: 'USD', productionLeadTimeDays: 10, paymentTerms: 'L/C at sight', validUntil: null, manufacturer: null, items: [] });

        const res = await portal('get', `/${RAW_TOKEN}`);

        expect(res.status).toBe(200);
        expect(res.body.state).toBe(state);
        expect(res.body.endCustomer).toBeNull();
        expectViewClean(res.body, client);
      });
    }
  }

  it('parceria DESLIGADA depois do envio: o token tinha a opcao, mas a view volta sem cliente e a mensagem que o cita vira null', async () => {
    prismaMock.indentPortalToken.findUnique.mockResolvedValue(
      portalTokenRow({ showClientName: true, message: `Special price for ${envioClient.name}, we are the buyer` }),
    );
    prismaMock.indentQuote.findUnique.mockResolvedValue(portalQuote({ supplier: { name: 'Acme', hasPartnership: false, type: 'TRADING' } }));

    const res = await portal('get', `/${RAW_TOKEN}`);

    expect(res.status).toBe(200);
    expect(res.body.endCustomer).toBeNull();
    expect(res.body.message).toBeNull();
    expectViewClean(res.body, envioClient);
  });

  it('item atual com o nome do cliente, sem parceria -> 200 com o nome neutro; VIEW registrada; log so com a CHAVE', async () => {
    prismaMock.indentQuote.findUnique.mockResolvedValue(
      portalQuote({ items: [portalItem(201, 21, 'Citric acid for Industria Quimica Vale do Itajai Ltda')] }),
    );
    const warned: string[] = [];
    const spy = vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => void warned.push(args.map(String).join(' ')));

    const res = await portal('get', `/${RAW_TOKEN}`);
    spy.mockRestore();

    expect(res.status).toBe(200);
    expect(res.body.items[0].name).toBe('Item 1');
    expect(res.body.items[0].quoteItemId).toBe(201);
    expectViewClean(res.body, envioClient);
    expect(res.text).not.toMatch(/vale|itajai/i);
    expect(prismaMock.indentPortalAccessLog.create).toHaveBeenCalled();
    expect(warned.join('\n')).toContain('items[0].name');
    expect(warned.join('\n')).not.toContain('Vale do Itajai');
  });

  it('contraprova: com parceria o item mantem o nome original', async () => {
    prismaMock.indentQuote.findUnique.mockResolvedValue(
      portalQuote({
        supplier: { name: 'Acme', hasPartnership: true, type: 'TRADING' },
        items: [portalItem(201, 21, 'Citric acid for Industria Quimica Vale do Itajai Ltda')],
      }),
    );

    const res = await portal('get', `/${RAW_TOKEN}`);

    expect(res.status).toBe(200);
    expect(res.body.items[0].name).toBe('Citric acid for Industria Quimica Vale do Itajai Ltda');
  });

  it('resposta MANUAL com o cliente num campo digitado pela Compras -> 500 (sentinela cobre a resposta tambem)', async () => {
    // o cliente deste teste e o "Vale Verde"
    prismaMock.indentQuote.findUnique.mockResolvedValue(
      portalQuote({ status: 'RESPONDIDA', respondedAt: new Date(), manufacturer: 'Vale Verde Fertilizantes', request: { processNumber: '277/26', status: 'COTACAO', client: outroCliente } }),
    );

    const res = await portal('get', `/${RAW_TOKEN}`);

    expect(res.status).toBe(500);
    expect(res.text).not.toMatch(/vale verde/i);
  });

  it('contraprova: parceria + opcao -> o nome do cliente aparece; parceria sem opcao -> nao aparece', async () => {
    prismaMock.indentQuote.findUnique.mockResolvedValue(portalQuote({ supplier: { name: 'Acme', hasPartnership: true, type: 'TRADING' } }));
    prismaMock.indentPortalToken.findUnique.mockResolvedValue(portalTokenRow({ showClientName: true, message: `Offer for ${envioClient.name}` }));

    const shown = await portal('get', `/${RAW_TOKEN}`);
    expect(shown.body.endCustomer).toBe(envioClient.name);
    expect(shown.body.message).toBe(`Offer for ${envioClient.name}`);

    prismaMock.indentPortalToken.findUnique.mockResolvedValue(portalTokenRow({ showClientName: false }));
    const hidden = await portal('get', `/${RAW_TOKEN}`);
    expect(hidden.body.endCustomer).toBeNull();
  });
});

// ---- Revisao (R2+): o motivo e os itens removidos seguem a mesma regra de sigilo da mensagem ----
describe('sigilo do motivo da revisao e dos itens removidos (envio)', () => {
  const literal =
    'O motivo da revisão cita o cliente ou diz que a SQ é a compradora. Ajuste o motivo nos itens da revisão antes de enviar: este fornecedor não tem parceria firmada.';
  const quote = (revisionReason: string | null, extra: Record<string, unknown> = {}) =>
    draftQuote({ revision: 2, baseQuoteId: 99, revisionReason, ...extra });

  it('send sem parceria: motivo com o cliente ou frase proibida -> 400 com path revisionReason e nada enviado', async () => {
    const cookie = await loginAs('comprador');

    for (const reason of ['Volume cut for Industria Quimica Vale do Itajai Ltda', 'We are the buyer of this lot', 'Somos a compradora']) {
      tx.indentQuote.findUnique.mockResolvedValue(quote(reason));
      const res = await call('post', '/quotes/100/send', cookie, sendBody());

      expect(res.status, reason).toBe(400);
      expect(res.body.message).toBe(literal);
      expect(res.body.path).toBe('revisionReason');
    }
    expectNothingSent();
  });

  it('send com parceria: o mesmo motivo passa e vai no e-mail', async () => {
    const cookie = await loginAs('comprador');
    tx.indentSupplier.findUnique.mockResolvedValue(envioSupplier({ hasPartnership: true }));
    tx.indentQuote.findUnique.mockResolvedValue(quote('Volume cut for Industria Quimica Vale do Itajai Ltda'));

    const res = await call('post', '/quotes/100/send', cookie, sendBody());

    expect(res.status).toBe(200);
    expect(String(sentMails()[0].html)).toContain('Note from SQ: Volume cut for Industria Quimica Vale do Itajai Ltda');
  });

  it('resend sem parceria: motivo barrado -> 200 sem a nota, omitted.revisionReason e auditoria sem o texto', async () => {
    const cookie = await loginAs('comprador');
    tx.indentQuote.findUnique.mockResolvedValue(
      sentWithTokens({ revision: 2, baseQuoteId: 99, revisionReason: 'We are the buyer of this lot' }),
    );
    tx.indentPortalToken.findMany.mockResolvedValue([activeToken(11, 'wei@acme.test')]);

    const res = await call('post', '/quotes/100/resend', cookie, {});

    expect(res.status).toBe(200);
    expect(res.body.omitted).toEqual({ revisionReason: true, removedItemNames: 0 });
    expect(sentMails()).toHaveLength(1);
    expect(String(sentMails()[0].html)).not.toContain('Note from SQ');
    expect(String(sentMails()[0].text)).not.toContain('Note from SQ');
    expect(String(sentMails()[0].html)).not.toMatch(FORBIDDEN);
    expect(tx.indentPortalToken.create).toHaveBeenCalled();
    const resent = tx.auditLog.create.mock.calls.find((c) => c[0].data.action === 'indent_quote.resent')?.[0].data;
    expect(resent.metadata).toMatchObject({ revisionReasonOmitted: true, removedItemNamesRedacted: 0 });
    expect(persistedJson()).not.toContain('We are the buyer');
  });

  it('resend sem parceria: motivo que cita o cliente -> 200 sem a nota e sem o cliente no e-mail', async () => {
    const cookie = await loginAs('comprador');
    tx.indentQuote.findUnique.mockResolvedValue(
      sentWithTokens({ revision: 2, baseQuoteId: 99, revisionReason: 'Volume cut for Industria Quimica Vale do Itajai Ltda' }),
    );
    tx.indentPortalToken.findMany.mockResolvedValue([activeToken(11, 'wei@acme.test')]);

    const res = await call('post', '/quotes/100/resend', cookie, {});

    expect(res.status).toBe(200);
    expect(res.body.omitted).toEqual({ revisionReason: true, removedItemNames: 0 });
    expect(String(sentMails()[0].html)).not.toContain('Note from SQ');
    expectNoClientIn(sentMails()[0], envioClient);
    expect(persistedJson()).not.toContain('Vale do Itajai');
  });

  it('resend com parceria: o mesmo motivo vai e omitted fica zerado', async () => {
    const cookie = await loginAs('comprador');
    tx.indentSupplier.findUnique.mockResolvedValue(envioSupplier({ hasPartnership: true }));
    tx.indentQuote.findUnique.mockResolvedValue(
      sentWithTokens({ revision: 2, baseQuoteId: 99, revisionReason: 'Volume cut for Industria Quimica Vale do Itajai Ltda' }),
    );
    tx.indentPortalToken.findMany.mockResolvedValue([activeToken(11, 'wei@acme.test')]);

    const res = await call('post', '/quotes/100/resend', cookie, {});

    expect(res.status).toBe(200);
    expect(res.body.omitted).toEqual({ revisionReason: false, removedItemNames: 0 });
    expect(String(sentMails()[0].html)).toContain('Note from SQ: Volume cut for Industria Quimica Vale do Itajai Ltda');
  });

  it('resend sem parceria: item REMOVIDO que cita o cliente -> 200 com o nome neutro no e-mail', async () => {
    const cookie = await loginAs('comprador');
    mockQuoteWithPrevious(
      sentWithTokens({ revision: 2, baseQuoteId: 99, revisionReason: null }),
      previousQuoteRow([
        previousItemRow(21, 'Zinco', null),
        previousItemRow(22, 'Ácido cítrico', null),
        previousItemRow(23, 'Acido citrico (Industria Quimica Vale do Itajai)', '1000.000'),
      ]),
    );
    tx.indentPortalToken.findMany.mockResolvedValue([activeToken(11, 'wei@acme.test')]);
    const warned: string[] = [];
    const spy = vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => void warned.push(args.map(String).join(' ')));

    const res = await call('post', '/quotes/100/resend', cookie, {});
    spy.mockRestore();

    expect(res.status).toBe(200);
    expect(res.body.omitted).toEqual({ revisionReason: false, removedItemNames: 1 });
    expect(String(sentMails()[0].html)).toContain('No longer requested: A previous item, 1,000 kg');
    expect(String(sentMails()[0].text)).toContain('No longer requested: A previous item, 1,000 kg');
    expectNoClientIn(sentMails()[0], envioClient);
    expect(res.text).not.toMatch(/vale|itajai/i);
    expect(warned.join('\n')).not.toContain('Vale do Itajai');
    const resent = tx.auditLog.create.mock.calls.find((c) => c[0].data.action === 'indent_quote.resent')?.[0].data;
    expect(resent.metadata).toMatchObject({ revisionReasonOmitted: false, removedItemNamesRedacted: 1 });
    expect(persistedJson()).not.toContain('Vale do Itajai');
  });

  it('resend sem parceria: item ATUAL que cita o cliente continua 422 (fora do escopo do PR3)', async () => {
    const cookie = await loginAs('comprador');
    const base = quoteItemRow(201, 21);
    tx.indentQuote.findUnique.mockResolvedValue(
      sentWithTokens({
        revision: 2,
        baseQuoteId: 99,
        items: [{ ...base, requestItem: { ...base.requestItem, productId: null, product: null, description: 'Acido citrico (Industria Quimica Vale do Itajai)' } }],
      }),
    );
    tx.indentPortalToken.findMany.mockResolvedValue([activeToken(11, 'wei@acme.test')]);

    const res = await call('post', '/quotes/100/resend', cookie, {});

    expect(res.status).toBe(422);
    expect(res.body.message).toContain('O conteúdo do e-mail identifica o cliente');
    expect(mailerMock.sendAndLog).not.toHaveBeenCalled();
    expect(tx.indentPortalToken.create).not.toHaveBeenCalled();
  });

  it('sentinela: item REMOVIDO com o nome do cliente -> 422 com a chave removedItems[0].name, sem o valor no corpo e no log', async () => {
    const cookie = await loginAs('comprador');
    mockQuoteWithPrevious(
      quote(null),
      previousQuoteRow([
        previousItemRow(21, 'Zinco', null),
        previousItemRow(22, 'Ácido cítrico', null),
        previousItemRow(23, 'Acido citrico (Industria Quimica Vale do Itajai)', '1000.000'),
      ]),
    );
    const warned: string[] = [];
    const spy = vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => void warned.push(args.map(String).join(' ')));

    const res = await call('post', '/quotes/100/send', cookie, sendBody());
    spy.mockRestore();

    expect(res.status).toBe(422);
    expect(res.body.message).toBe(
      'O conteúdo do e-mail identifica o cliente (campo: removedItems[0].name). Revise o item ou o porto antes de enviar.',
    );
    expect(res.text).not.toContain('Vale');
    expect(warned.join('\n')).toContain('"field":"removedItems[0].name"');
    expect(warned.join('\n')).not.toContain('Vale do Itajai');
    expectNothingSent();
  });

  it('revisao com mudancas e motivo neutro, sem parceria: o e-mail continua sem termo do cliente', async () => {
    const cookie = await loginAs('comprador');
    mockQuoteWithPrevious(
      quote('Volume updated by SQ', { items: [quoteItemRow(201, 21, { quantityKg: '8000.000' }), quoteItemRow(202, 22)] }),
      previousQuoteRow([previousItemRow(21, 'Zinco', '5000.000'), previousItemRow(23, 'Sodium sulfate', '12000.000')]),
    );

    const res = await call('post', '/quotes/100/send', cookie, sendBody());

    expect(res.status).toBe(200);
    expect(String(sentMails()[0].html)).toContain('What changed:');
    expectNoClientIn(sentMails()[0], envioClient);
  });
});

// ---- Portal: o motivo da revisao segue a parceria ATUAL (filtro dinamico, igual ao da mensagem) ----
describe('sigilo do motivo da revisao no portal publico', () => {
  beforeEach(resetPortalMocks);

  const supplier = (hasPartnership: boolean) => ({ name: 'Acme', hasPartnership, type: 'TRADING' });
  const revision = (revisionReason: string, hasPartnership: boolean) =>
    portalQuote({ revision: 2, revisionReason, supplier: supplier(hasPartnership) });

  it('motivo que cita o cliente, sem parceria: some da view (200, sem 500); com parceria aparece', async () => {
    const reason = `Volume cut for ${envioClient.name}`;
    prismaMock.indentQuote.findFirst.mockResolvedValue(null);

    prismaMock.indentQuote.findUnique.mockResolvedValue(revision(reason, false));
    const hidden = await portal('get', `/${RAW_TOKEN}`);
    expect(hidden.status).toBe(200);
    expect(hidden.body.state).toBe('revision');
    expect(hidden.body.revisionReason).toBeNull();
    expect(hidden.text).not.toContain('Vale do Itaja');

    prismaMock.indentQuote.findUnique.mockResolvedValue(revision(reason, true));
    const shown = await portal('get', `/${RAW_TOKEN}`);
    expect(shown.status).toBe(200);
    expect(shown.body.revisionReason).toBe(reason);
  });

  it('frase de comprador no motivo, sem parceria: some da view', async () => {
    prismaMock.indentQuote.findFirst.mockResolvedValue(null);
    prismaMock.indentQuote.findUnique.mockResolvedValue(revision('We are the buyer of this lot', false));

    const res = await portal('get', `/${RAW_TOKEN}`);

    expect(res.status).toBe(200);
    expect(res.body.revisionReason).toBeNull();
  });

  it('motivo neutro, sem parceria: aparece', async () => {
    prismaMock.indentQuote.findFirst.mockResolvedValue(null);
    prismaMock.indentQuote.findUnique.mockResolvedValue(revision('Volume updated by SQ', false));

    const res = await portal('get', `/${RAW_TOKEN}`);

    expect(res.status).toBe(200);
    expect(res.body.revisionReason).toBe('Volume updated by SQ');
  });

  it('item REMOVIDO com o nome do cliente, sem parceria: 200 com o nome neutro e a quantidade; so a chave no log', async () => {
    prismaMock.indentQuote.findUnique.mockResolvedValue(revision('Volume updated by SQ', false));
    prismaMock.indentQuote.findFirst.mockResolvedValue({
      currency: 'USD',
      productionLeadTimeDays: null,
      paymentTerms: null,
      validUntil: null,
      manufacturer: null,
      items: [
        {
          requestItemId: 99,
          quantityKg: '1000',
          packaging: null,
          fobPricePerKg: null,
          cfrPricePerKg: null,
          requestItem: { quantityKg: '1000', description: 'Acido citrico (Industria Quimica Vale do Itajai)', product: null },
        },
      ],
    });
    const logged: string[] = [];
    const spy = vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' ')));

    const res = await portal('get', `/${RAW_TOKEN}`);
    spy.mockRestore();

    expect(res.status).toBe(200);
    expect(res.body.removedItems).toEqual([{ name: 'A previous item', cas: null, quantityKg: '1000.000' }]);
    expect(res.text).not.toMatch(/vale|itajai/i);
    expect(logged.join('\n')).toContain('removedItems[0].name');
    expect(logged.join('\n')).not.toContain('Vale do Itajai');
  });

  it('contraprova: com parceria o item removido mantem o nome original', async () => {
    prismaMock.indentQuote.findUnique.mockResolvedValue(revision('Volume updated by SQ', true));
    prismaMock.indentQuote.findFirst.mockResolvedValue({
      currency: 'USD',
      productionLeadTimeDays: null,
      paymentTerms: null,
      validUntil: null,
      manufacturer: null,
      items: [
        {
          requestItemId: 99,
          quantityKg: '1000',
          packaging: null,
          fobPricePerKg: null,
          cfrPricePerKg: null,
          requestItem: { quantityKg: '1000', description: 'Acido citrico (Industria Quimica Vale do Itajai)', product: null },
        },
      ],
    });

    const res = await portal('get', `/${RAW_TOKEN}`);

    expect(res.status).toBe(200);
    expect(res.body.removedItems[0].name).toBe('Acido citrico (Industria Quimica Vale do Itajai)');
  });
});
