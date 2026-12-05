import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseRules, readSource, stripComments } from '../../test/rfCss';
import { agendarFimDaEntrada, CLASSE_ENTRADA, TEMPO_DA_ENTRADA_MS } from './forecastEntradaCascata';

// jsdom nao anima nem avalia o leiaute: estes guardas leem o CSS da animacao "mola + cascata" ao trocar entre Painel e Relatorio de compras.
const css = readSource('../styles/globals.css').replace(/\r\n/g, '\n');
const inicio = css.indexOf('/* abas: botoes com aria-pressed');
const fim = css.indexOf('/* Forecast: resumo do relatorio de compras em indicadores');
const bloco = stripComments(css.slice(inicio, fim));
const regras = parseRules(bloco);

const MOLA = 'cubic-bezier(0.34, 1.56, 0.64, 1)';
const ABA = '.fc-pagina .fc-visoes .fc-filtro';
const ATIVA_BOLINHA = `${ABA}[aria-pressed="true"]::before`;
const compacta = (s: string) => s.replace(/\s+/g, ' ').trim();
const corpo = (prelude: string) => compacta(regras.find((r) => r.prelude === prelude)?.body ?? '');
const reduzido = parseRules(regras.find((r) => r.prelude === '@media (prefers-reduced-motion: reduce)')?.body ?? '');
const seletoresDe = (prelude: string) => prelude.split(/,(?![^(]*\))/).map((s) => s.trim());

// Regras da cascata (as que ligam `animation:` num filho direto de .fcab-entra).
const cascata = regras.filter((r) => r.prelude.startsWith('.fc-pagina .fcab-entra >'));
const baseDaCascata = cascata.find((r) => /animation:/.test(r.body));

describe('Forecast: mola nas etiquetas das abas', () => {
  it('altura, fundo e cor transicionam ~380 ms com easing de mola', () => {
    const transicao = compacta(/transition:\s*([^;]+);/.exec(regras.find((r) => r.prelude === ABA)?.body ?? '')?.[1] ?? '');
    expect(transicao).toBeTruthy();
    for (const prop of ['height', 'background-color', 'color']) {
      expect(transicao).toContain(`${prop} 380ms ${MOLA}`);
    }
    // 3 propriedades, todas com a mesma mola: nada de easing diferente nem de propriedade extra (ex.: all)
    expect(transicao.split(/,(?![^(]*\))/)).toHaveLength(3);
    // a borda inferior fica fora: `border-bottom: 0` da ativa deixa a cor em currentcolor e a transicao mostraria um fio escuro sob a etiqueta que saiu
    expect(transicao).not.toContain('border');
  });

  it('o min-height das etiquetas e fixo (38; 34 no celular) e a ativa nao o muda: ele nao transiciona e venceria o max-height no overshoot', () => {
    expect(corpo(ABA)).toContain('min-height: 38px');
    expect(corpo(`${ABA}[aria-pressed="true"]`)).not.toContain('min-height');
    const celular = parseRules(regras.find((r) => r.prelude === '@media (max-width: 640px)')?.body ?? '');
    expect(compacta(celular.find((r) => r.prelude === ABA)?.body ?? '')).toContain('min-height: 34px');
    expect(compacta(celular.find((r) => r.prelude === `${ABA}[aria-pressed="true"]`)?.body ?? '')).not.toContain('min-height');
  });

  it('a fileira tem min-height da etiqueta ativa (46; 42 no celular): a troca nao faz o cartao abaixo subir e descer', () => {
    expect(corpo('.fc-pagina .fc-visoes')).toContain('min-height: 46px');
    const celular = parseRules(regras.find((r) => r.prelude === '@media (max-width: 640px)')?.body ?? '');
    expect(compacta(celular.find((r) => r.prelude === '.fc-pagina .fc-visoes')?.body ?? '')).toContain('min-height: 42px');
  });

  it('o excesso da mola e cortado na altura da ativa (max-height 46; 42 no celular): a fileira nao cresce e o cartao nao se mexe', () => {
    expect(corpo(ABA)).toContain('max-height: 46px');
    const celular = parseRules(regras.find((r) => r.prelude === '@media (max-width: 640px)')?.body ?? '');
    expect(compacta(celular.find((r) => r.prelude === ABA)?.body ?? '')).toContain('max-height: 42px');
  });

  it('o contrato visual das etiquetas nao mudou: 38/46, fundos por token e emenda no cartao', () => {
    expect(corpo(ABA)).toContain('height: 38px');
    expect(corpo(`${ABA}[aria-pressed="true"]`)).toContain('height: 46px');
    expect(corpo(`${ABA}[aria-pressed="true"]`)).toContain('background-color: var(--surface)');
  });
});

describe('Forecast: bolinha da etiqueta estoura ao acender', () => {
  it('so a etiqueta aria-pressed="true" anima a bolinha, 420 ms com a mesma mola', () => {
    expect(corpo(ATIVA_BOLINHA)).toContain(`animation: fcab-bolinha 420ms ${MOLA}`);
    expect(compacta(regras.find((r) => r.prelude === `${ABA}::before`)?.body ?? '')).not.toContain('animation');
  });

  it('keyframes: 0% scale(.4), 60% scale(1.5), 100% scale(1)', () => {
    const k = parseRules(regras.find((r) => r.prelude === '@keyframes fcab-bolinha')?.body ?? '');
    expect(k.map((r) => [r.prelude, compacta(r.body)])).toEqual([
      ['0%', 'transform: scale(0.4);'],
      ['60%', 'transform: scale(1.5);'],
      ['100%', 'transform: scale(1);'],
    ]);
  });
});

describe('Forecast: conteudo do cartao novo entra em cascata', () => {
  it('opacidade 320 ms + subida de 14 px em 420 ms (cubic-bezier .2,.8,.2,1), atraso base de 80 ms, `backwards` (nada sobra depois)', () => {
    expect(baseDaCascata).toBeDefined();
    const b = compacta(baseDaCascata?.body ?? '');
    expect(b).toContain('animation: fcab-opacidade 320ms ease backwards, fcab-sobe 420ms cubic-bezier(0.2, 0.8, 0.2, 1) backwards;');
    expect(b).toContain('animation-delay: 80ms, 80ms;');
    expect(compacta(regras.find((r) => r.prelude === '@keyframes fcab-sobe')?.body ?? '')).toBe('from { transform: translateY(14px); } to { transform: none; }');
    expect(compacta(regras.find((r) => r.prelude === '@keyframes fcab-opacidade')?.body ?? '')).toBe('from { opacity: 0; } to { opacity: 1; }');
    // o fim e `none`/1: o cartao nao fica com transform nem filter residual (sticky e a tela cheia dependem disso)
    expect(bloco).not.toMatch(/filter\s*:/);
  });

  it('exclui a tela cheia (.fctc) em toda regra e so mira os blocos de topo do cartao com a classe de entrada', () => {
    expect(cascata.length).toBeGreaterThanOrEqual(6);
    for (const r of cascata) {
      expect(r.prelude).toContain(':not(.fctc)');
      expect(r.prelude).toMatch(/^\.fc-pagina \.fcab-entra > :is\(/);
    }
    const alvos = seletoresDe(/:is\((.*?)\):not/.exec(baseDaCascata?.prelude ?? '')?.[1] ?? '');
    for (const a of ['.fc-barra', '.fc-scroll', '.fcr-resumo__titulo', '.fcr-acoes', '.fcr-ind-grade', '.fcr-controles']) expect(alvos).toContain(a);
    // linhas da grade, celulas e cartoes de grupo (recriados a cada filtro) nao entram
    for (const proibido of ['tr', 'td', '.fc-grid', '.fctc', '.fcr-grupo']) expect(alvos).not.toContain(proibido);
  });

  it('atrasos escalonados de 70 em 70 ms a partir de 80 ms, no maximo 6 degraus (80..430 ms)', () => {
    const atrasos = new Set(
      cascata.flatMap((r) => [...r.body.matchAll(/animation-delay:\s*(\d+)ms,\s*(\d+)ms/g)].map((m) => Number(m[1]))),
    );
    expect([...atrasos].sort((a, b) => a - b)).toEqual([80, 150, 220, 290, 360, 430]);
  });

  it('nome dos keyframes com prefixo proprio (fcab-) e nada de animacao fora de @media screen (a regiao inteira e tela)', () => {
    const nomes = [...bloco.matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]);
    expect(nomes).toEqual(['fcab-bolinha', 'fcab-opacidade', 'fcab-sobe']);
    // o bloco das abas vive dentro de `@media screen { ... }` (abre antes do comentario inicial, fecha no fim do bloco)
    const antes = css.slice(0, inicio);
    expect(antes.lastIndexOf('@media screen {')).toBeGreaterThan(antes.lastIndexOf('\n}\n'));
  });

  it('sem !important novo, sem cor literal e sem variavel CSS nova no bloco', () => {
    expect(bloco).not.toContain('!important');
    expect(bloco).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
    expect(bloco).not.toMatch(/--[\w-]+\s*:/);
  });
});

describe('Forecast: movimento reduzido', () => {
  it('desliga a transicao das etiquetas, a animacao da bolinha e a cascata (mesmos seletores das regras animadas)', () => {
    expect(reduzido.length).toBeGreaterThan(0);
    const porSeletor = (s: string) => reduzido.find((r) => r.prelude === s);
    expect(compacta(porSeletor(ABA)?.body ?? '')).toMatch(/transition:\s*none/);
    expect(compacta(porSeletor(ATIVA_BOLINHA)?.body ?? '')).toMatch(/animation:\s*none/);
    const desligada = reduzido.find((r) => r.prelude === baseDaCascata?.prelude);
    expect(desligada).toBeDefined();
    expect(compacta(desligada?.body ?? '')).toMatch(/animation:\s*none/);
  });
});

describe('Forecast: classe de entrada da cascata', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('sai do cartao depois do tempo da cascata (>= 850 ms) e o cancelamento a mantem', () => {
    expect(TEMPO_DA_ENTRADA_MS).toBeGreaterThanOrEqual(850);
    const a = document.createElement('section');
    const b = document.createElement('section');
    a.classList.add(CLASSE_ENTRADA);
    b.classList.add(CLASSE_ENTRADA);
    agendarFimDaEntrada(a);
    const cancelar = agendarFimDaEntrada(b);
    cancelar();
    vi.advanceTimersByTime(TEMPO_DA_ENTRADA_MS - 1);
    expect(a.classList.contains(CLASSE_ENTRADA)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(a.classList.contains(CLASSE_ENTRADA)).toBe(false);
    expect(b.classList.contains(CLASSE_ENTRADA)).toBe(true);
    expect(() => agendarFimDaEntrada(null)()).not.toThrow();
  });
});
