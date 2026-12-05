import { describe, expect, it } from 'vitest';
import { parseRules, readSource, stripComments } from '../../test/rfCss';

// jsdom nao avalia o leiaute: estes guardas leem o CSS das abas Painel / Relatorio de compras (etiquetas de caderno coladas no cartao).
const css = readSource('../styles/globals.css').replace(/\r\n/g, '\n');
const inicio = css.indexOf('/* abas: botoes com aria-pressed');
const fim = css.indexOf('/* Forecast: resumo do relatorio de compras em indicadores');
const bloco = stripComments(css.slice(inicio, fim));
const regras = parseRules(bloco);

const decl = (prelude: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const r of regras.filter((x) => x.prelude === prelude)) {
    for (const [, nome, valor] of r.body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)) {
      if (nome !== undefined && valor !== undefined) out[nome] = valor.replace(/\s+/g, ' ').trim();
    }
  }
  return out;
};

const ABA = '.fc-pagina .fc-visoes .fc-filtro';
const ATIVA = `${ABA}[aria-pressed="true"]`;
const CARTOES = ':is(.fcr-resumo, section[aria-label="Produtos da quinzena"])';

describe('Forecast: abas como etiquetas de caderno coladas no cartao', () => {
  it('pendentes recolhidos (section.fcp so com filhos hidden) nao ocupam vao acima das abas', () => {
    expect(decl('.fc-pagina .fcp:not(:has(> :not([hidden])))').display).toBe('none');
  });

  it('o bloco existe e o visual antigo (sublinhado, margem negativa de cima, linha da fileira) saiu', () => {
    expect(inicio).toBeGreaterThan(0);
    expect(fim).toBeGreaterThan(inicio);
    expect(bloco).not.toMatch(/border-bottom:\s*3px/);
    expect(bloco).not.toMatch(/margin-top:\s*-4px/);
    expect(decl('.fc-pagina .fc-visoes')['border-bottom']).toBeUndefined();
  });

  it('etiqueta: altura 38 (46 a ativa), padding 0 26, raio 14 so em cima, borda de 1 px e encaixe de -1 px entre elas', () => {
    const aba = decl(ABA);
    expect(aba.height).toBe('38px');
    expect(aba.padding).toBe('0 26px');
    expect(aba['border-radius']).toBe('14px 14px 0 0');
    expect(aba.border).toBe('1px solid var(--border)');
    expect(aba.margin).toBe('0 -1px 0 0');
    expect(decl(ATIVA).height).toBe('46px');
  });

  it('etiqueta ativa emendada no cartao: mesmo fundo do cartao (--surface), sem borda inferior, acima da borda do cartao', () => {
    const ativa = decl(ATIVA);
    expect(ativa['background-color']).toBe('var(--surface)');
    expect(ativa['z-index']).toBe('2');
    expect(ativa.color).toBe('var(--ink)');
    const emendada = `.fc-pagina .fc-visoes:has(+ ${CARTOES}) .fc-filtro[aria-pressed="true"]`;
    expect(decl(emendada)['border-bottom']).toBe('0');
    // a fileira cobre o vao do .page (20 px) + 1 px da borda do cartao, e fica acima dele
    expect(decl(`.fc-pagina .fc-visoes:has(+ ${CARTOES})`)['margin-bottom']).toBe('-21px');
    // o -21px so fecha o vao se o gap do .page continuar 20 px: mudar um sem o outro reprova
    expect(css).toMatch(/\n\.page \{ display: flex; flex-direction: column; gap: 20px; \}/);
    const fileira = decl('.fc-pagina .fc-visoes');
    expect(fileira.position).toBe('relative');
    expect(fileira['z-index']).toBe('1');
    // o cartao do mesmo fundo da etiqueta ativa: o fundo e o do cartao existente
    expect(css).toMatch(/\.fc-card \{[^}]*background: var\(--surface\);/);
  });

  it('o cartao logo abaixo (grade do Painel e resumo do Relatorio) tem o canto superior esquerdo reto', () => {
    expect(decl(`.fc-pagina .fc-visoes + ${CARTOES}`)['border-top-left-radius']).toBe('0');
  });

  it('etiqueta inativa rebaixada: fundo da pagina com veu escuro e texto suave; bolinha cinza (verde na ativa); so tokens', () => {
    const aba = decl(ABA);
    expect(aba['background-color']).toBe('var(--bg)');
    expect(aba['background-image']).toBe('linear-gradient(var(--hover-tint), var(--hover-tint))');
    expect(aba.color).toBe('var(--ink-soft)');
    expect(decl(`${ABA}::before`).background).toBe('var(--border-strong)');
    expect(decl(`${ATIVA}::before`).background).toBe('var(--primary)');
    expect(decl(`${ABA}::before`).width).toBe('8px');
    expect(decl(`${ABA}:hover`).color).toBe('var(--ink)');
    expect(bloco).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
  });

  it('foco visivel por dentro da etiqueta (nao e cortado) e acima da vizinha', () => {
    const foco = decl(`${ABA}:focus-visible`);
    expect(foco.outline).toBe('2px solid var(--primary-700)');
    expect(foco['outline-offset']).toBe('-5px');
    expect(foco['z-index']).toBe('3');
  });

  it('celular (<= 640): etiquetas menores, sem rolagem horizontal (a fileira quebra em vez de rolar)', () => {
    const celular = regras.find((r) => r.prelude === '@media (max-width: 640px)');
    expect(celular).toBeTruthy();
    const interno = parseRules((celular as { body: string }).body);
    const corpo = interno.find((r) => r.prelude === ABA)?.body ?? '';
    expect(corpo).toContain('padding: 0 16px');
    expect(corpo).toContain('font-size: 13px');
    expect(bloco).not.toMatch(/overflow-x\s*:\s*(auto|scroll)/);
    // .fc-filtros ja quebra linha (flex-wrap) e a fileira nao tem largura fixa
    expect(css).toContain('.fc-filtros { display: flex; flex-wrap: wrap;');
  });

  it('toque (pointer: coarse): visual igual, mas a area clicavel de cada etiqueta chega a 44 px (::after invisivel estendido para cima)', () => {
    const corpoDe = (prelude: string) => (regras.find((r) => r.prelude === prelude) as { body: string } | undefined)?.body ?? '';
    const topo = (body: string, seletor: string) => {
      const r = parseRules(body).find((x) => x.prelude === seletor);
      const m = /(?<![-\w])top:\s*(-?\d+)(?:px)?\b/.exec(r?.body ?? '');
      return m ? Number(m[1]) : Number.NaN;
    };
    const altura = (seletor: string) => Number(/^(\d+)px$/.exec(decl(seletor).height ?? '')?.[1]);
    const coarse = corpoDe('@media (pointer: coarse)');
    const coarseCelular = corpoDe('@media (pointer: coarse) and (max-width: 640px)');
    expect(coarse).toContain('position: absolute');
    expect(coarse).toContain('content: ""');
    // desktop-touch: inativa 38 + 6 = 44; ativa 46 ja basta (sem extensao)
    expect(altura(ABA) - topo(coarse, `${ABA}::after`)).toBeGreaterThanOrEqual(44);
    expect(altura(ATIVA) - topo(coarse, `${ATIVA}::after`)).toBeGreaterThanOrEqual(44);
    // celular: inativa 34 + 10 = 44; ativa 42 + 2 = 44
    const celular = parseRules(corpoDe('@media (max-width: 640px)'));
    const alturaCel = (seletor: string) => Number(/(?<![-\w])height:\s*(\d+)px/.exec(celular.find((x) => x.prelude === seletor)?.body ?? '')?.[1]);
    expect(alturaCel(ABA) - topo(coarseCelular, `${ABA}::after`)).toBeGreaterThanOrEqual(44);
    expect(alturaCel(ATIVA) - topo(coarseCelular, `${ATIVA}::after`)).toBeGreaterThanOrEqual(44);
    // a regra de 44 px ja existente para chips segue valendo (a etiqueta nao a anula sem compensar)
    expect(css).toMatch(/@media \(pointer: coarse\) \{\s*\.fc-pagina \.fc-filtro \{ min-height: 44px; \}/);
  });

  it('papel: a fileira de abas segue escondida na impressao do relatorio', () => {
    const regra = css.split('\n').find((l) => l.includes('body:has(.fcr-resumo) :is(.sidebar') && l.includes('display: none !important'));
    expect(regra).toContain('.fc-visoes');
  });
});
