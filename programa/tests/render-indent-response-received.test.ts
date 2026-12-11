import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { renderIndentResponseReceived, type IndentResponseReceivedVars } from '../src/mailer/renderIndentResponseReceived';

// Dados FICTICIOS (repo publico).
const TEMPLATE_FILE_PATH = path.join(__dirname, '..', 'src', 'mailer', 'templates', 'indent-response-received.pt.html');

function base(overrides: Partial<IndentResponseReceivedVars> = {}): IndentResponseReceivedVars {
  return {
    supplierName: 'Acme Chemicals',
    ref: '275/26',
    version: 1,
    afterAcceptance: false,
    quoteUrl: 'https://portal.example.test/indent/cotacoes?cotacao=100',
    ...overrides,
  };
}

function full(overrides: Partial<IndentResponseReceivedVars> = {}): IndentResponseReceivedVars {
  return base({
    productNames: ['Citric acid', 'Zinc oxide', 'STPP'],
    destination: 'Santos, Brazil',
    incoterm: 'CFR',
    sentByName: 'Ana',
    sentAt: new Date('2026-12-11T15:00:00Z'),
    receivedAt: new Date('2026-12-12T13:42:00Z'),
    ...overrides,
  });
}

describe('renderIndentResponseReceived: contexto', () => {
  it('contexto completo aparece no HTML e no texto (pt-BR, fuso de Sao Paulo)', () => {
    const { html, text } = renderIndentResponseReceived(full());

    for (const out of [html, text]) {
      expect(out).toContain('Citric acid e mais 2 itens');
      expect(out).toContain('Santos, Brazil (CFR)');
      expect(out).toContain('Ana, em 11/12/2026');
      expect(out).toContain('12/12/2026, 10h42');
    }
    expect(text).toContain('Produtos: Citric acid e mais 2 itens');
    expect(text).toContain('Destino: Santos, Brazil (CFR)');
    expect(text).toContain('Enviada por: Ana, em 11/12/2026');
    expect(text).toContain('Resposta recebida: 12/12/2026, 10h42');
  });

  it('usa o fuso de Sao Paulo e nao UTC', () => {
    const { html } = renderIndentResponseReceived(full({ receivedAt: new Date('2026-12-12T02:30:00Z') }));

    expect(html).toContain('11/12/2026, 23h30');
  });

  it('singular e plural em "e mais N item(ns)"', () => {
    expect(renderIndentResponseReceived(full({ productNames: ['A', 'B'] })).html).toContain('A e mais 1 item<');
    expect(renderIndentResponseReceived(full({ productNames: ['A', 'B'] })).html).not.toContain('itens');
    expect(renderIndentResponseReceived(full({ productNames: ['A'] })).html).toContain('<b>A</b>');
    expect(renderIndentResponseReceived(full({ productNames: [] })).html).not.toContain('Produtos');
    expect(renderIndentResponseReceived(full({ productNames: undefined })).html).not.toContain('Produtos');
  });

  it('destino vazio some; sem incoterm nao ha parenteses', () => {
    expect(renderIndentResponseReceived(full({ destination: null })).html).not.toContain('Destino');
    expect(renderIndentResponseReceived(full({ destination: '  ' })).html).not.toContain('Destino');
    expect(renderIndentResponseReceived(full({ incoterm: 'CFR', destination: null })).text).not.toContain('(CFR)');

    const noTerm = renderIndentResponseReceived(full({ incoterm: null }));

    expect(noTerm.html).toContain('<b>Santos, Brazil</b>');
    expect(noTerm.text).toContain('Destino: Santos, Brazil');
    expect(noTerm.text).not.toContain('(');
  });

  it('enviada por: so data, so nome, nada e data invalida', () => {
    expect(renderIndentResponseReceived(full({ sentByName: null })).html).toContain('Equipe Indent, em 11/12/2026');

    const onlyName = renderIndentResponseReceived(full({ sentAt: null }));

    expect(onlyName.html).toContain('<b>Ana</b>');
    expect(onlyName.html).not.toContain('Ana, em');

    expect(renderIndentResponseReceived(full({ sentByName: null, sentAt: null })).html).not.toContain('Enviada por');

    const badDate = renderIndentResponseReceived(full({ receivedAt: new Date('x') }));

    expect(badDate.html).not.toContain('Resposta recebida</td>');
    expect(badDate.text).not.toContain('Resposta recebida:');
    expect(renderIndentResponseReceived(full({ sentByName: null, sentAt: new Date('x') })).html).not.toContain('Enviada por');
  });

  it('chamada legada (so os 5 campos): sem tabela de contexto e sem marcadores', () => {
    const { html, text } = renderIndentResponseReceived(base());

    for (const label of ['Produtos', 'Destino', 'Enviada por']) {
      expect(html).not.toContain(label);
      expect(text).not.toContain(label);
    }
    expect(html).not.toContain('{{');
    expect(html).not.toMatch(/<!--(END)?IF:/);
  });

  it('escapa os valores e nao reprocessa marcadores (passada unica)', () => {
    const { html } = renderIndentResponseReceived(
      full({ productNames: ['<script>x</script> {{ref}}'], destination: 'Porto "Seco"', incoterm: null }),
    );

    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('{{ref}}');
    expect(html).toContain('Porto &quot;Seco&quot;');
  });

  it('nunca expoe preco, token nem link do portal do fornecedor', () => {
    const { html, text } = renderIndentResponseReceived(full({ version: 2, afterAcceptance: true }));

    expect(html + text).not.toMatch(/token|price|preço|\/portal\/indent/i);
  });
});

describe('renderIndentResponseReceived: versao, aceite e marca', () => {
  it('versao so aparece a partir da v2', () => {
    expect(renderIndentResponseReceived(base({ version: 2 })).html).toContain('Resposta recebida · versão 2');
    expect(renderIndentResponseReceived(base({ version: 1 })).html).not.toContain('versão');
  });

  it('aviso de aceite so com afterAcceptance', () => {
    const late = renderIndentResponseReceived(base({ afterAcceptance: true })).html;
    const normal = renderIndentResponseReceived(base()).html;

    expect(late).toContain('Atenção:');
    expect(late).toContain('já tem outra cotação aceita');
    expect(normal).not.toContain('Atenção:');
    expect(normal).not.toContain('já tem outra cotação aceita');
  });

  it('logo colorido por CID: 1 <img>; template sem script, link, url() nem imagem externa', () => {
    const { html } = renderIndentResponseReceived(base());
    const imgs = html.match(/<img\b[^>]*>/gi) ?? [];

    expect(imgs).toHaveLength(1);
    expect(imgs[0]).toContain('src="cid:sq-logo-color@intelliquote"');

    const file = fs.readFileSync(TEMPLATE_FILE_PATH, 'utf-8');

    expect(file).not.toMatch(/<script|<link|url\(/i);
    for (const img of file.match(/<img\b[^>]*>/gi) ?? []) {
      expect(img).toMatch(/<img\b[^>]*\bsrc="cid:[A-Za-z0-9._@-]+"[^>]*>/);
    }
    expect(file).not.toMatch(/src="(?:https?:|data:)/i);
  });

  it('amarelo do Indent so como fundo: selo (1x) e filete de topo; navy presente e sem a cor antiga', () => {
    const { html } = renderIndentResponseReceived(base());

    expect(html.match(/>Indent</g)).toHaveLength(1);
    expect(html).toMatch(/background:#F5A524;color:#0B2430;[^"]*">Indent</);
    expect(html).toContain('bgcolor="#F5A524"');
    expect(html).not.toMatch(/color:#F5A524/);
    expect(html).toContain('#144155');
    expect(html).not.toContain('#004153');
  });

  it('rodape em #4A5C64, sem a cor antiga, com modo escuro e mobile', () => {
    const { html } = renderIndentResponseReceived(base());

    expect(html).toContain('Você recebeu este aviso porque enviou a cotação 275/26 ao fornecedor pelo Indent.');
    expect(html).toContain('#4A5C64');
    expect(html).not.toContain('#9AA4AD');
    expect(html).toContain('color-scheme');
    expect(html).toContain('@media (prefers-color-scheme:dark)');
    expect(html).toContain('@media (max-width:480px)');
    expect(html).toContain('max-width:600px');
    expect(html).not.toMatch(/width:\d+px;max-width:100%/);
  });

  it('cabecalho: a pilula nao quebra (nowrap) e as celulas empilham no mobile (stk + pl)', () => {
    for (const version of [1, 2]) {
      const { html } = renderIndentResponseReceived(base({ version }));

      expect(html).toMatch(/<span class="bgs acc" style="[^"]*white-space:nowrap;[^"]*">Resposta recebida/);
      expect(html).toMatch(/<td class="stk" valign="middle"><table[^>]*><tr><td bgcolor="#FFFFFF"/);
      expect(html).toMatch(/<td class="stk pl" valign="middle" align="right">/);
      expect(html).toContain('.pl{padding-top:12px!important;text-align:left!important}');
    }
  });
});
