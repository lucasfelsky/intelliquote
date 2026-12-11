import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  buildIndentPortalLink,
  buildIndentSubject,
  renderIndentQuoteRequest,
  type IndentQuoteRequestVars,
  type IndentRevisionMailChange,
} from '../src/mailer/renderIndentQuoteRequest';

const FORBIDDEN = /\b(buyer|purchaser|on behalf of|our customer)\b/i;

function vars(overrides: Partial<IndentQuoteRequestVars> = {}): IndentQuoteRequestVars {
  return {
    processNumber: '275/26',
    revision: 1,
    subject: 'x',
    portalLink: 'https://portal.example.test/portal/indent?token=abc_DEF-123&v=1',
    expiresAt: new Date('2026-11-30T15:00:00.000Z'),
    destinationPort: 'Santos',
    incoterm: 'CFR',
    message: null,
    endCustomer: null,
    items: [
      { name: 'Citric acid anhydrous', cas: '77-92-9', quantityKg: '25000.000' },
      { name: 'Sodium tripolyphosphate (STPP)', cas: null, quantityKg: '10000.000' },
    ],
    ...overrides,
  };
}

describe('buildIndentSubject', () => {
  it('R1 com cliente: NNN/AA || NEW INQUIRY | SQ QUÍMICA x cliente', () => {
    expect(buildIndentSubject('275/26', 1, 'Acme Ltda')).toBe('275/26 || NEW INQUIRY | SQ QUÍMICA x Acme Ltda');
  });

  it('R1 sem cliente (null, vazio ou so espaco): customer', () => {
    const esperado = '275/26 || NEW INQUIRY | SQ QUÍMICA x customer';

    expect(buildIndentSubject('275/26', 1, null)).toBe(esperado);
    expect(buildIndentSubject('275/26', 1, '')).toBe(esperado);
    expect(buildIndentSubject('275/26', 1, '  \t ')).toBe(esperado);
  });

  it('R2+: R<n> - NNN/AA || NEW INQUIRY | ...', () => {
    expect(buildIndentSubject('275/26', 2, null)).toBe('R2 - 275/26 || NEW INQUIRY | SQ QUÍMICA x customer');
    expect(buildIndentSubject('275/26', 3, 'Acme Ltda')).toBe('R3 - 275/26 || NEW INQUIRY | SQ QUÍMICA x Acme Ltda');
  });

  it('trunca o cliente em 80 caracteres com reticencias', () => {
    const subject = buildIndentSubject('275/26', 1, 'A'.repeat(200));
    const name = subject.split(' x ')[1];

    expect(name).toHaveLength(80);
    expect(name.endsWith('…')).toBe(true);
  });

  it('CR, LF e TAB no cliente viram espaco (sem injecao de cabecalho)', () => {
    const subject = buildIndentSubject('275/26', 1, 'Acme\r\nBcc: x@evil.test\tLtda');

    expect(subject).not.toMatch(/[\r\n\t]/);
    expect(subject).toContain('x Acme Bcc: x@evil.test Ltda');
  });

  it('o primeiro item nao aparece mais no assunto', () => {
    expect(buildIndentSubject('275/26', 1, 'Acme Ltda')).not.toMatch(/Indent (quotation|price)/);
    expect(buildIndentSubject('275/26', 2, null)).not.toMatch(/Indent (quotation|price)/);
  });
});

describe('renderIndentQuoteRequest', () => {
  it('escapa item, porto e mensagem (script e aspas)', () => {
    const { html } = renderIndentQuoteRequest(
      vars({
        destinationPort: 'Santos "<script>alert(2)</script>',
        message: 'Hi <img src=x onerror=alert(3)>\nSecond "line"',
        items: [{ name: '<script>alert(1)</script> "acid"', cas: '77-92-9', quantityKg: '1000.000' }],
      }),
    );

    expect(html).not.toContain('<script');
    expect(html.match(/<img\b[^>]*>/gi)).toHaveLength(1);
    expect(html).toContain('src="cid:sq-logo-color@intelliquote"');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &quot;acid&quot;');
    expect(html).toContain('Santos &quot;&lt;script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(3)&gt;<br>Second &quot;line&quot;');
  });

  it('escapa o link (atributo) e nao deixa placeholder sem preencher', () => {
    const { html } = renderIndentQuoteRequest(vars({ portalLink: 'https://x.test/portal/indent?token=a"b&v=1' }));

    expect(html).toContain('href="https://x.test/portal/indent?token=a&quot;b&amp;v=1"');
    expect(html).not.toMatch(/\{\{\w+\}\}/);
    expect(html).not.toMatch(/<!--(END)?IF:/);
  });

  it('sem endCustomer nao ha "End customer"; com, ha', () => {
    const without = renderIndentQuoteRequest(vars());
    const withClient = renderIndentQuoteRequest(vars({ endCustomer: 'Vale Verde Fertilizantes Ltda' }));

    expect(without.html).not.toContain('End customer');
    expect(without.text).not.toContain('End customer');
    expect(withClient.html).toContain('End customer');
    expect(withClient.html).toContain('Vale Verde Fertilizantes Ltda');
    expect(withClient.text).toContain('End customer: Vale Verde Fertilizantes Ltda');
  });

  it('endCustomer (parceiro) sai escapado no HTML; no texto sai literal', () => {
    const name = 'A&B <script>alert(1)</script> "Ltda"';
    const { html, text } = renderIndentQuoteRequest(vars({ endCustomer: name }));

    expect(html).toContain('End customer');
    expect(html).toContain('A&amp;B &lt;script&gt;alert(1)&lt;/script&gt; &quot;Ltda&quot;');
    expect(html).not.toContain('<script');
    expect(html).not.toContain(name);
    expect(text).toContain(`End customer: ${name}`);
  });

  it('valor com marcador do template nao e reprocessado (passada unica)', () => {
    const { html } = renderIndentQuoteRequest(
      vars({ message: '{{endCustomer}} <!--IF:endCustomer-->x<!--ENDIF:endCustomer-->', destinationPort: '{{portalLink}}' }),
    );

    expect(html).toContain('{{endCustomer}} &lt;!--IF:endCustomer--&gt;x&lt;!--ENDIF:endCustomer--&gt;');
    expect(html).toContain('>{{portalLink}}<');
    expect(html).not.toContain('End customer');
  });

  it('bloco de mensagem so aparece quando ha mensagem', () => {
    expect(renderIndentQuoteRequest(vars()).html).not.toContain('Message from SQ Química');
    expect(renderIndentQuoteRequest(vars({ message: '   ' })).html).not.toContain('Message from SQ Química');
    expect(renderIndentQuoteRequest(vars({ message: 'Please improve CFR.' })).html).toContain('Message from SQ Química');
  });

  it('R1 e R2: titulo, rotulo do numero e referencia', () => {
    const r1 = renderIndentQuoteRequest(vars());
    const r2 = renderIndentQuoteRequest(vars({ revision: 2 }));

    // "Quotation request" / "Price update requested" so existem no preheader oculto (o h1 agora e NEW INQUIRY | ...): assertivas explicitas.
    expect(r1.html).toContain('Quotation request 275/26 ·');
    expect(r1.html).toContain('Request <span>275/26</span>');
    expect(r1.html).toContain('>275/26<');
    expect(r2.html).toContain('Price update requested R2 - 275/26 ·');
    expect(r2.html).toContain('Revision <span>R2 - 275/26</span>');
    expect(r2.html).toContain('R2 - 275/26');
    expect(r2.text).toContain('R2 - 275/26');
  });

  it('mostra porto, incoterm, itens, validade em fuso de Sao Paulo e o botao', () => {
    const { html, text } = renderIndentQuoteRequest(vars());

    expect(html).not.toContain('Requested by');
    expect(html).toContain('Destination port');
    expect(html).toContain('>Santos<');
    expect(html).toContain('CFR');
    expect(html).toContain('Citric acid anhydrous');
    expect(html).toContain('77-92-9');
    expect(html).toContain('25,000');
    expect(html).toContain('Open quotation form');
    expect(html).toContain('Personal link, valid until <b>Nov 30, 2026</b>. Please do not share it.');
    expect(html).toContain('#144155');
    expect(html).toContain('#F5A524');
    expect(html).not.toContain('#004153');
    expect(text).toContain('Citric acid anhydrous (CAS 77-92-9): 25,000 kg');
    expect(text).toContain('https://portal.example.test/portal/indent?token=abc_DEF-123&v=1');
  });

  it('HTML e texto nunca casam as frases proibidas', () => {
    for (const input of [vars(), vars({ revision: 2, message: 'Please improve.' }), vars({ endCustomer: 'Vale Verde Fertilizantes Ltda' })]) {
      const { html, text, subject } = renderIndentQuoteRequest(input);

      expect(html).not.toMatch(FORBIDDEN);
      expect(text).not.toMatch(FORBIDDEN);
      expect(subject).not.toMatch(FORBIDDEN);
    }
  });

  it('assunto passa sem quebra de linha', () => {
    expect(renderIndentQuoteRequest(vars({ subject: 'a\r\nb' })).subject).toBe('a b');
  });

  it('o arquivo do template nao tem as palavras proibidas nem script ou imagem externa', () => {
    const file = fs.readFileSync(path.join(__dirname, '..', 'src', 'mailer', 'templates', 'indent-quote-request.en.html'), 'utf-8');

    expect(file).not.toMatch(FORBIDDEN);
    expect(file).not.toMatch(/<script|<link|url\(/i);
    for (const img of file.match(/<img\b[^>]*>/gi) ?? []) {
      expect(img).toMatch(/<img\b[^>]*\bsrc="cid:[A-Za-z0-9._@-]+"[^>]*>/);
    }
    expect(file).not.toMatch(/src="(?:https?:|data:)/i);
  });
});

describe('buildIndentPortalLink', () => {
  it('monta /portal/indent?token= com o token codificado', () => {
    const link = buildIndentPortalLink('a+b/c');

    expect(link).toMatch(/\/portal\/indent\?token=a%2Bb%2Fc&v=\d+$/);
  });
});

const TEMPLATE_FILE_PATH = path.join(__dirname, '..', 'src', 'mailer', 'templates', 'indent-quote-request.en.html');
const LOGO_TAG = 'src="cid:sq-logo-color@intelliquote"';

describe('renderIndentQuoteRequest: remake do e-mail (Proposta B)', () => {
  it('logo colorido: exatamente 1 <img>, por CID, com alt acentuado (mesmo com mensagem maliciosa)', () => {
    const plain = renderIndentQuoteRequest(vars()).html;
    const hostile = renderIndentQuoteRequest(vars({ message: '<img src=x onerror=alert(1)>' })).html;

    for (const html of [plain, hostile]) {
      const imgs = html.match(/<img\b[^>]*>/gi) ?? [];

      expect(imgs).toHaveLength(1);
      expect(imgs[0]).toContain(LOGO_TAG);
      expect(imgs[0]).toContain('alt="SQ Química"');
      expect(html).not.toContain('cid:sq-logo@intelliquote');
    }
  });

  it('arquivo do template: sem proibidas, script, link, url(), imagem so por CID, sem "SQ Quimica"; End customer so dentro do IF', () => {
    const file = fs.readFileSync(TEMPLATE_FILE_PATH, 'utf-8');

    expect(file).not.toMatch(FORBIDDEN);
    expect(file).not.toMatch(/<script|<link|url\(/i);
    for (const img of file.match(/<img\b[^>]*>/gi) ?? []) {
      expect(img).toMatch(/<img\b[^>]*\bsrc="cid:[A-Za-z0-9._@-]+"[^>]*>/);
    }
    expect(file).not.toMatch(/src="(?:https?:|data:)/i);
    expect(file).not.toContain('SQ Quimica');

    const inside = /<!--IF:endCustomer-->([\s\S]*?)<!--ENDIF:endCustomer-->/.exec(file);
    const outside = file.replace(/<!--IF:endCustomer-->[\s\S]*?<!--ENDIF:endCustomer-->/g, '');

    expect(inside?.[1]).toContain('End customer');
    expect(outside).not.toContain('End customer');
  });

  it('titulo (h1): NEW INQUIRY | fornecedor x CUSTOMER sem cliente; com cliente, o nome dele; R2 igual', () => {
    const none = renderIndentQuoteRequest(vars({ supplierName: 'Aurora Fine Chemicals Co., Ltd.' }));
    const withClient = renderIndentQuoteRequest(vars({ supplierName: 'Aurora Fine Chemicals Co., Ltd.', endCustomer: 'Cliente Exemplo Ltda' }));
    const r2 = renderIndentQuoteRequest(vars({ supplierName: 'Aurora Fine Chemicals Co., Ltd.', revision: 2 }));

    expect(none.html).toMatch(/<h1\b[^>]*>NEW INQUIRY \| Aurora Fine Chemicals Co\., Ltd\. x CUSTOMER<\/h1>/);
    expect(none.text.split('\n')[0]).toBe('NEW INQUIRY | Aurora Fine Chemicals Co., Ltd. x CUSTOMER');
    expect(withClient.html).toMatch(/<h1\b[^>]*>NEW INQUIRY \| Aurora Fine Chemicals Co\., Ltd\. x Cliente Exemplo Ltda<\/h1>/);
    expect(withClient.text.split('\n')[0]).toBe('NEW INQUIRY | Aurora Fine Chemicals Co., Ltd. x Cliente Exemplo Ltda');
    expect(r2.html).toMatch(/<h1\b[^>]*>NEW INQUIRY \| Aurora Fine Chemicals Co\., Ltd\. x CUSTOMER<\/h1>/);
    expect(r2.html).toContain('Revision <span>R2 - 275/26</span>');
    expect(r2.html).not.toContain('Please quote');
  });

  it('titulo sem supplierName cai para SQ QUÍMICA; nunca usa o cliente quando endCustomer e null (sem vazamento)', () => {
    for (const supplierName of [undefined, '', '   ']) {
      expect(renderIndentQuoteRequest(vars({ supplierName })).html).toContain('>NEW INQUIRY | SQ QUÍMICA x CUSTOMER</h1>');
    }

    const secret = 'Cliente Secreto Ltda';
    const { html, text } = renderIndentQuoteRequest(vars({ supplierName: 'Acme Chemicals', endCustomer: null }));

    expect(html).not.toContain(secret);
    expect(text).not.toContain(secret);
    expect(html).not.toContain('End customer');
  });

  it('titulo escapa o fornecedor e o cliente no HTML; texto sai literal em linha unica', () => {
    const { html, text } = renderIndentQuoteRequest(
      vars({ supplierName: '<script>alert(1)</script>\r\nAcme', endCustomer: 'A&B "Ltda"' }),
    );

    expect(html).not.toContain('<script');
    expect(html).toContain('NEW INQUIRY | &lt;script&gt;alert(1)&lt;/script&gt; Acme x A&amp;B &quot;Ltda&quot;');
    expect(text.split('\n')[0]).toBe('NEW INQUIRY | <script>alert(1)</script> Acme x A&B "Ltda"');
  });

  it('titulo trunca nomes longos em 80 caracteres com reticencias', () => {
    const { html, text } = renderIndentQuoteRequest(vars({ supplierName: 'F'.repeat(200), endCustomer: 'C'.repeat(200) }));
    const [, supplier, customer] = /^NEW INQUIRY \| (.+) x (.+)$/.exec(text.split('\n')[0]) ?? [];

    expect(supplier).toHaveLength(80);
    expect(supplier.endsWith('…')).toBe(true);
    expect(customer).toHaveLength(80);
    expect(customer.endsWith('…')).toBe(true);
    expect(html).not.toContain('F'.repeat(81));
  });

  it('cabecalho: selo Indent amarelo (1x), etiqueta com o numero em elemento proprio e filete amarelo no topo', () => {
    const { html } = renderIndentQuoteRequest(vars());

    expect(html.match(/>Indent</g)).toHaveLength(1);
    expect(html).toMatch(/background:#F5A524;color:#0B2430;[^"]*">Indent</);
    expect(html).toContain('bgcolor="#F5A524"');
    expect(html).toContain('Request <span>275/26</span>');
    expect(html).not.toMatch(/color:#F5A524/);
  });

  it('Attached: ausente com undefined, [] e so espacos; presente (escapado) com nomes', () => {
    for (const attachmentNames of [undefined, [], ['  ']]) {
      const { html, text } = renderIndentQuoteRequest(vars({ attachmentNames }));

      expect(html).not.toContain('Attached:');
      expect(text).not.toContain('Attached:');
    }

    const { html, text } = renderIndentQuoteRequest(vars({ attachmentNames: ['a.pdf', 'b<x>.pdf'] }));

    expect(html).toContain('<b>Attached:</b> a.pdf, b&lt;x&gt;.pdf');
    expect(html).not.toContain('b<x>.pdf');
    expect(text).toContain('Attached: a.pdf, b<x>.pdf');
  });

  it('Total quantity: soma em kg, sem erro de ponto flutuante, e some se algum valor nao for numero', () => {
    const base = renderIndentQuoteRequest(vars());

    expect(base.html).toContain('Total quantity');
    expect(base.html).toContain('35,000 kg');
    expect(base.text).toContain('Total quantity: 35,000 kg');

    const floats = renderIndentQuoteRequest(
      vars({
        items: [
          { name: 'A', cas: null, quantityKg: '0.100' },
          { name: 'B', cas: null, quantityKg: '0.200' },
        ],
      }),
    );

    expect(floats.text).toContain('Total quantity: 0.3 kg');
    expect(floats.html).not.toContain('0.30000000000000004');

    const broken = renderIndentQuoteRequest(vars({ items: [{ name: 'A', cas: null, quantityKg: 'abc' }] }));

    expect(broken.html).not.toContain('Total quantity');
    expect(broken.text).not.toContain('Total quantity');
  });

  it('preheader: R1 com porto e contagem, singular, R2 e porto escapado', () => {
    const r1 = renderIndentQuoteRequest(vars()).html;
    const hidden = /<div style="display:none[^>]*>([^<]*)<\/div>/.exec(r1);

    expect(hidden?.[1]).toContain('Quotation request 275/26 · CFR Santos · 2 items. Open the secure form to quote.');

    const one = renderIndentQuoteRequest(vars({ items: [{ name: 'A', cas: null, quantityKg: '1' }] })).html;
    const r2 = renderIndentQuoteRequest(vars({ revision: 2 })).html;
    const hostile = renderIndentQuoteRequest(vars({ destinationPort: '<script>x</script>, Brazil' })).html;

    expect(one).toContain('· 1 item. Open the secure form to quote.');
    expect(r2).toContain('Price update requested R2 - 275/26');
    expect(hostile).not.toContain('<script');
    expect(hostile).toContain('CFR &lt;script&gt;x&lt;/script&gt; ·');
  });

  it('paragrafo de abertura: R1 literal do mock B; R2 pede a revisao dos precos com a referencia em negrito so no HTML', () => {
    const r1 = renderIndentQuoteRequest(vars());
    const r2 = renderIndentQuoteRequest(vars({ revision: 2 }));

    expect(r1.html).toContain('SQ Química requests your best offer for the items below, in US$ or EUR per kg, FOB and CFR.');
    expect(r2.html).toContain(
      'Thank you for your offer. Please review your prices for request <b>R2 - 275/26</b>. Your previous offer is already filled in on the form: change only what is different.',
    );
    expect(r2.text).toContain(
      'Thank you for your offer. Please review your prices for request R2 - 275/26. Your previous offer is already filled in on the form: change only what is different.',
    );
    expect(r2.text).not.toMatch(/<[a-z!/]/i);
  });

  it('cabecalho: a pilula nao quebra (nowrap) e as celulas empilham no mobile (stk + pl)', () => {
    for (const html of [renderIndentQuoteRequest(vars()).html, renderIndentQuoteRequest(vars({ revision: 2 })).html]) {
      expect(html).toMatch(/<span class="bgs acc" style="[^"]*white-space:nowrap;[^"]*">(Request|Revision) <span>/);
      expect(html).toMatch(/<td class="stk" valign="middle"><table[^>]*><tr><td bgcolor="#FFFFFF"/);
      expect(html).toMatch(/<td class="stk pl" valign="middle" align="right">/);
      expect(html).toContain('.pl{padding-top:12px!important;text-align:left!important}');
    }
  });

  it('link de reserva leva a classe mu (cor legivel no modo escuro)', () => {
    expect(renderIndentQuoteRequest(vars()).html).toContain('<span class="mu" style="word-break:break-all;color:#4A5C64;">');
  });

  it('lista numerada: circulo, nome, CAS so se houver, quantidade com kg; sem travessao', () => {
    const { html } = renderIndentQuoteRequest(vars());
    const stpp = html.slice(html.indexOf('Sodium tripolyphosphate (STPP)'), html.indexOf('Sodium tripolyphosphate (STPP)') + 400);

    expect(html).toContain('>1</span>');
    expect(html).toContain('>2</span>');
    expect(html).toContain('CAS 77-92-9');
    expect(html).toContain('25,000 kg');
    expect(stpp).not.toContain('CAS ');
    expect(html).not.toContain('&ndash;');
  });

  it('quadro de termos em linhas rotulo/valor e passos do formulario', () => {
    const { html } = renderIndentQuoteRequest(vars());

    expect(html).toContain('What the form asks');
    expect(html).toContain('Choose the packaging for each item');
    expect(html).toContain('Enter the FOB and CFR price per kg');
    expect(html).toContain('Add production lead time and payment terms');
    expect(html).toContain('Add offer validity (and the manufacturer, if you are a trading company)');
    expect(html).not.toContain('{{termsCellWidth}}');
  });

  it('modo escuro, mobile e largura fluida', () => {
    const { html } = renderIndentQuoteRequest(vars());

    expect(html).toContain('<meta name="color-scheme" content="light dark">');
    expect(html).toContain('@media (prefers-color-scheme:dark)');
    expect(html).toContain('@media (max-width:480px)');
    expect(html).toContain('max-width:600px');
    expect(html).not.toMatch(/width:\d+px;max-width:100%/);
  });

  it('marca: SQ Química e Química é Vida!, amarelo do Indent e navy, sem a cor antiga', () => {
    const { html, text } = renderIndentQuoteRequest(vars());

    for (const out of [html, text]) {
      expect(out).toContain('SQ Química');
      expect(out).toContain('Química é Vida!');
      expect(out).not.toContain('SQ Quimica');
    }
    expect(html).toContain('#F5A524');
    expect(html).toContain('#144155');
    expect(html).not.toContain('#004153');
    expect(text).not.toContain('Requested by');
  });

  it('ordem dos blocos; a mensagem fica entre o botao e os itens', () => {
    const { html } = renderIndentQuoteRequest(vars({ message: 'Please improve CFR.', attachmentNames: ['a.pdf'] }));
    const marks = [
      'NEW INQUIRY',
      'Open quotation form',
      'Message from SQ Química',
      'Items to quote',
      'Incoterm',
      'What the form asks',
      'Button not working?',
      'Química é Vida!',
    ].map((m) => html.indexOf(m));

    expect(marks.every((index) => index > -1)).toBe(true);
    expect([...marks].sort((a, b) => a - b)).toEqual(marks);
  });

  it('texto simples sem tags; proibidas nunca casam (inclusive com anexos)', () => {
    const base = renderIndentQuoteRequest(vars());

    expect(base.text).not.toMatch(/<[a-z!/]/i);

    for (const input of [vars(), vars({ attachmentNames: ['a.pdf'] }), vars({ revision: 2, message: 'Please improve.', endCustomer: 'Vale Verde Fertilizantes Ltda' })]) {
      const { html, text } = renderIndentQuoteRequest(input);

      expect(html).not.toMatch(FORBIDDEN);
      expect(text).not.toMatch(FORBIDDEN);
    }
  });
});

describe('renderIndentQuoteRequest - bloco "What changed" (revisao R2+)', () => {
  const tres: IndentRevisionMailChange[] = [
    { kind: 'updated', name: 'Zinc oxide', cas: '1314-13-2', previousQuantityKg: '5000.000', quantityKg: '8000.000' },
    { kind: 'added', name: 'Boric acid', cas: '10043-35-3', quantityKg: '2500.000' },
    { kind: 'removed', name: 'Sodium sulfate', cas: null, quantityKg: '12000.000' },
  ];

  it('3 tipos de mudanca + motivo: linhas literais, entre a introducao e o botao, e intro nova', () => {
    const { html, text } = renderIndentQuoteRequest(
      vars({ revision: 2, revisionChanges: tres, revisionReason: 'Volume updated by SQ' }),
    );

    for (const out of [html, text]) {
      expect(out).toContain('What changed:');
      expect(out).toContain('Quantity updated: Zinc oxide, 5,000 kg to 8,000 kg');
      expect(out).toContain('New item: Boric acid, 2,500 kg');
      expect(out).toContain('No longer requested: Sodium sulfate, 12,000 kg');
      expect(out).toContain('Note from SQ: Volume updated by SQ');
    }
    expect(html.indexOf('Thank you for your offer')).toBeLessThan(html.indexOf('What changed:'));
    expect(html.indexOf('What changed:')).toBeLessThan(html.indexOf('Open quotation form'));
    expect(html).toContain('class="warnbox"');
    expect(html).toContain(
      'Prices for items that did not change are already filled in on the form; please enter prices for the items marked as updated or new.',
    );
    expect(html).not.toContain('{{');
    expect(text.indexOf('What changed:')).toBeLessThan(text.indexOf('Open quotation form:'));
    expect(text).toContain('- Quantity updated: Zinc oxide, 5,000 kg to 8,000 kg');
    expect(text).not.toMatch(/<[a-z!/]/i);
    expect(html).not.toMatch(FORBIDDEN);
    expect(text).not.toMatch(FORBIDDEN);
  });

  it('sem mudancas e sem motivo (ou campos ausentes): sem bloco e com a introducao atual', () => {
    const atual = renderIndentQuoteRequest(vars({ revision: 2 }));

    for (const out of [
      atual,
      renderIndentQuoteRequest(vars({ revision: 2, revisionChanges: [], revisionReason: null })),
      renderIndentQuoteRequest(vars({ revision: 2, revisionChanges: [], revisionReason: '  \n ' })),
    ]) {
      expect(out.html).not.toContain('What changed');
      expect(out.text).not.toContain('What changed');
      expect(out.html).not.toContain('warnbox"');
      expect(out.html).toContain('Your previous offer is already filled in on the form: change only what is different.');
      expect(out.html).toBe(atual.html);
      expect(out.text).toBe(atual.text);
    }
  });

  it('so motivo: bloco com titulo e nota, introducao atual', () => {
    const { html, text } = renderIndentQuoteRequest(vars({ revision: 2, revisionReason: 'Volume updated by SQ' }));

    expect(html).toContain('What changed:');
    expect(html).toContain('Note from SQ: Volume updated by SQ');
    expect(html).not.toContain('Quantity updated');
    expect(html).toContain('Your previous offer is already filled in on the form: change only what is different.');
    expect(text).toContain('What changed:\nNote from SQ: Volume updated by SQ\n');
  });

  it('so removido: "No longer requested" e introducao atual', () => {
    const { html } = renderIndentQuoteRequest(vars({ revision: 2, revisionChanges: [tres[2]] }));

    expect(html).toContain('No longer requested: Sodium sulfate, 12,000 kg');
    expect(html).not.toContain('Note from SQ');
    expect(html).toContain('Your previous offer is already filled in on the form: change only what is different.');
    expect(html).not.toContain('please enter prices for the items marked');
  });

  it('R1 com revisionChanges preenchido (defesa): sem bloco e com a introducao de R1', () => {
    const { html, text } = renderIndentQuoteRequest(vars({ revisionChanges: tres, revisionReason: 'Volume updated by SQ' }));

    expect(html).not.toContain('What changed');
    expect(text).not.toContain('What changed');
    expect(html).toContain('SQ Química requests your best offer');
  });

  it('nome e motivo hostis saem escapados e em uma linha', () => {
    const { html, text } = renderIndentQuoteRequest(
      vars({
        revision: 2,
        revisionChanges: [{ kind: 'added', name: '<script>alert(1)</script>\r\nBcc: x', cas: null, quantityKg: '1.000' }],
        revisionReason: '<img src=x onerror=alert(2)>\nsecond line',
      }),
    );

    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('New item: &lt;script&gt;alert(1)&lt;/script&gt; Bcc: x, 1 kg');
    expect(html).toContain('Note from SQ: &lt;img src=x onerror=alert(2)&gt; second line');
    expect(text).toContain('Note from SQ: <img src=x onerror=alert(2)> second line');
  });

  it('limite de 15 linhas: 50 alterados + 50 removidos viram 15 + linha de excedente (HTML e texto)', () => {
    const muitos: IndentRevisionMailChange[] = [
      ...Array.from({ length: 50 }, (_, i): IndentRevisionMailChange => ({
        kind: 'updated',
        name: `Item ${i + 1}`,
        cas: null,
        previousQuantityKg: '1.000',
        quantityKg: '2.000',
      })),
      ...Array.from({ length: 50 }, (_, i): IndentRevisionMailChange => ({ kind: 'removed', name: `Gone ${i + 1}`, cas: null, quantityKg: '3.000' })),
    ];
    const { html, text } = renderIndentQuoteRequest(vars({ revision: 2, revisionChanges: muitos }));

    for (const out of [html, text]) {
      expect(out).toContain('Quantity updated: Item 15, 1 kg to 2 kg');
      expect(out).not.toContain('Item 16,');
      expect(out).not.toContain('Gone 1,');
      expect(out).toContain('…and 85 more changes. See the quotation form for the full list.');
    }
    expect(text.split('\n').filter((line) => line.startsWith('- ')).length).toBeGreaterThanOrEqual(16);
  });

  it('assunto, titulo (h1) e preheader iguais com e sem o bloco', () => {
    const sem = renderIndentQuoteRequest(vars({ revision: 2, subject: 'R2 - 275/26 || NEW INQUIRY | SQ QUÍMICA x customer' }));
    const com = renderIndentQuoteRequest(
      vars({
        revision: 2,
        subject: 'R2 - 275/26 || NEW INQUIRY | SQ QUÍMICA x customer',
        revisionChanges: tres,
        revisionReason: 'Volume updated by SQ',
      }),
    );
    const h1 = (html: string) => html.match(/<h1[^>]*>[\s\S]*?<\/h1>/)?.[0];
    const pre = (html: string) => html.match(/mso-hide:all;[^>]*>([^<]*)</)?.[1];

    expect(com.subject).toBe(sem.subject);
    expect(h1(com.html)).toBe(h1(sem.html));
    expect(pre(com.html)).toBe(pre(sem.html));
    expect(pre(com.html)).toContain('Price update requested');
  });
});
