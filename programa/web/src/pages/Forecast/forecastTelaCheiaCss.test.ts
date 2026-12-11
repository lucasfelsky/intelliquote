import { describe, expect, it } from 'vitest';
import {
  classesDoSeletor,
  foraDasRegioes,
  over,
  parseColor,
  parseRules,
  ratioOf,
  readSource,
  regioes,
  stripComments,
  tokensDosTemas,
  type Rgb,
} from '../../test/rfCss';

// jsdom nao avalia @media nem posicionamento: estes guardas leem o bloco `.fctc` (tela cheia do Forecast) do globals.css.
const bruto = readSource('../styles/globals.css').replace(/\r\n/g, '\n');
const fora = foraDasRegioes(bruto, regioes(bruto));
// Bloco proprio, appendado depois de todas as regioes: comeca no comentario de abertura da tela cheia.
const inicio = fora.indexOf('/* Forecast em TELA CHEIA');
const bloco = stripComments(fora.slice(inicio));
const regras = parseRules(bloco);

const regra = (seletor: string) => regras.find((r) => r.prelude === seletor);
const declaracao = (corpo: string, propriedade: string) =>
  new RegExp(`(^|[;\\s])${propriedade}:\\s*([^;]+);?`).exec(corpo)?.[2]?.trim();

describe('tela cheia do Forecast: bloco de CSS', () => {
  it('existe FORA das regioes de tema, no fim do arquivo (depois do bloco .fcr-busca)', () => {
    expect(inicio).toBeGreaterThan(0);
    expect(fora.lastIndexOf('.fcr-busca__limpar')).toBeLessThan(inicio);
    for (const r of regioes(bruto)) expect(r.bruto).not.toContain('.fctc');
    expect(regra('.fctc')).toBeDefined();
  });

  it('o overlay cobre a janela acima da sidebar e abaixo do toast (z-index 70 < 80)', () => {
    const corpo = regra('.fctc')?.body ?? '';
    expect(declaracao(corpo, 'position')).toBe('fixed');
    expect(declaracao(corpo, 'inset')).toBe('0');
    expect(declaracao(corpo, 'z-index')).toBe('70');
  });

  it('a grade compacta vence o max-height da grade normal (.fc-pagina .fctc .fc-scroll) e a pilula fica acima da grade', () => {
    const corpo = regra('.fc-pagina .fctc .fc-scroll')?.body ?? '';
    expect(declaracao(corpo, 'max-height')).toBe('none');
    expect(declaracao(corpo, 'flex')).toBe('1');
    expect(declaracao(regra('.fctc-pilula')?.body ?? '', 'z-index')).toBe('75');
  });

  it('prefers-reduced-motion desliga as animacoes (linhas em cascata) e esconde a pilula', () => {
    const reduzido = regras.find((r) => r.prelude === '@media (prefers-reduced-motion: reduce)');
    expect(reduzido).toBeDefined();
    const internas = parseRules(reduzido?.body ?? '');
    const animacoes = internas.find((r) => r.prelude.split(',').map((s) => s.trim()).includes('.fctc-anim .fctc-linha'));
    expect(animacoes?.body).toMatch(/animation:\s*none/);
    const pilula = internas.find((r) => r.prelude === '.fctc-pilula');
    expect(declaracao(pilula?.body ?? '', 'display')).toBe('none');
    const seletores = (animacoes?.prelude ?? '').split(',').map((s) => s.trim());
    for (const s of ['.fctc .fctc__topo', '.fctc .fctc__rodape', '.fctc .fc-faixas th', '.fctc-abrir']) expect(seletores).toContain(s);
  });

  it('a chave "Só com análise forecast" do topo tem a densidade da tela cheia e some a transicao com movimento reduzido', () => {
    expect(declaracao(regra('.fc-pagina .fctc .fc-chave')?.body ?? '', 'min-height')).toBe('30px');
    const reduzido = regras.find((r) => r.prelude === '@media (prefers-reduced-motion: reduce)');
    const interna = parseRules(reduzido?.body ?? '').find((r) =>
      r.prelude.split(',').map((s) => s.trim()).includes('.fc-pagina .fctc .fc-chave'),
    );
    expect(interna).toBeDefined();
    expect(interna?.body).toMatch(/transition:\s*none/);
  });

  it('a rolagem da grade mantem scrollbar-gutter: stable (a escala nao muda quando a barra vertical some ao filtrar)', () => {
    expect(declaracao(regra('.fc-pagina .fctc .fc-scroll')?.body ?? '', 'scrollbar-gutter')).toBe('stable');
  });

  it('no papel o overlay, a pilula e o botao somem', () => {
    const papel = regras.find((r) => r.prelude === '@media print');
    expect(papel).toBeDefined();
    const interna = parseRules(papel?.body ?? '').find((r) => r.prelude.includes('.fctc'));
    const seletores = (interna?.prelude ?? '').split(',').map((s) => s.trim());
    expect(seletores).toEqual(['.fctc', '.fctc-pilula', '.fctc-abrir']);
    expect(declaracao(interna?.body ?? '', 'display')).toBe('none');
  });

  it('so tokens legados: nenhuma cor literal, var(--rf-*), variavel local alem de --k nem !important', () => {
    expect(bloco).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
    expect(bloco).not.toContain('--rf-');
    expect(bloco).not.toContain('!important');
    const usadas = new Set([...bloco.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]));
    const permitidas = new Set([
      '--bg', '--surface', '--surface-alt', '--ink', '--ink-soft', '--primary-50', '--primary-700', '--border', '--border-strong',
      '--info', '--tone-info-bg', '--radius-sm', '--shadow', '--hover-tint', '--focus-ring-strong', '--k',
      // chip Programacoes da barrinha da linha selecionada (tokens legados de aviso, ja declarados nos 2 temas)
      '--tone-warning-bg-soft', '--tone-warning-fg-strong', '--tone-warning-border-strong',
    ]);
    expect([...usadas].filter((u) => !permitidas.has(u ?? ''))).toEqual([]);
    // declaracao de variavel: nenhuma
    expect(bloco).not.toMatch(/(^|[;{\s])--[\w-]+\s*:/);
  });

  it('a grade compacta troca so o necessario: faixa 28, rotulos a 28 de topo, celula 34, N 30 e ITENS sticky em 30', () => {
    const corpo = (seletor: string) => regra(seletor)?.body ?? '';
    expect(declaracao(corpo('.fc-pagina .fctc .fc-grid .fc-faixas th'), 'height')).toBe('28px');
    expect(declaracao(corpo('.fc-pagina .fctc .fc-grid .fc-rotulos th'), 'top')).toBe('28px');
    expect(declaracao(corpo('.fc-pagina .fctc .fc-grid .fc-cell'), 'height')).toBe('34px');
    expect(declaracao(corpo('.fc-pagina .fctc .fc-grid .fc-fixa--n'), 'width')).toBe('30px');
    expect(declaracao(corpo('.fc-pagina .fctc .fc-grid .fc-fixa--item'), 'left')).toBe('30px');
  });

  it('o botao da barra perde o texto ate 1180 px (o icone e o aria-label ficam)', () => {
    const media = regras.find((r) => r.prelude === '@media screen and (max-width: 1180px)');
    const interna = parseRules(media?.body ?? '').find((r) => r.prelude === '.fc-pagina .fc-barra--linha .fctc-abrir__txt');
    expect(declaracao(interna?.body ?? '', 'display')).toBe('none');
  });
});

describe('tela cheia do Forecast: previa da celula, topo numa linha e Sair compacto', () => {
  const MIDIA_MOUSE = '@media (hover: hover) and (pointer: fine)';
  const SPAN_BASE = '.fc-pagina .fctc .fc-grid .fctc-cel';
  const previa = () => parseRules(regras.find((r) => r.prelude === MIDIA_MOUSE)?.body ?? '');
  const reduzido = () => parseRules(regras.find((r) => r.prelude === '@media (prefers-reduced-motion: reduce)')?.body ?? '');

  it('a previa so existe com mouse (hover: hover + pointer: fine), com o overlay aberto e fora da cascata de entrada', () => {
    expect(regras.some((r) => r.prelude === MIDIA_MOUSE)).toBe(true);
    const alvo = previa().find((r) => ['.fctc--aberta', 'tbody:not(.fctc-anim)', ':not(:focus-within)', ':hover', '.fctc-cel'].every((t) => r.prelude.includes(t)) && /position:\s*absolute/.test(r.body));
    expect(alvo).toBeDefined();
    // toda regra da previa fica atras do overlay aberto e fora da cascata (unica excecao: a base do span, abaixo)
    for (const r of previa()) {
      for (const seletor of r.prelude.split(',').map((x) => x.trim())) {
        if (seletor === SPAN_BASE) continue;
        expect(seletor).toContain('.fctc--aberta');
        expect(seletor).toContain('tbody:not(.fctc-anim)');
      }
    }
  });

  it('a base do span.fctc-cel (display: block + elipse) vale SEMPRE, em qualquer estado do overlay: trocar de estado nao pode refazer o layout de ~10 mil spans (travava abrir e sair)', () => {
    const base = previa().find((r) => r.prelude === SPAN_BASE);
    expect(base).toBeDefined();
    expect(declaracao(base?.body ?? '', 'display')).toBe('block');
    expect(declaracao(base?.body ?? '', 'text-overflow')).toBe('ellipsis');
    // so layout estavel: nada de posicao, transformacao ou animacao fora do hover
    expect(base?.body).not.toMatch(/position|transform|animation|box-shadow|outline/);
  });

  it('a regra do hover vai direto ao estado final e anima 180 ms com a curva do mock-up', () => {
    const alvo = previa().find((r) => r.prelude.includes('.fctc-cel') && r.prelude.includes(':hover') && /position:\s*absolute/.test(r.body));
    const corpo = alvo?.body ?? '';
    expect(declaracao(corpo, 'position')).toBe('absolute');
    expect(declaracao(corpo, 'width')).toBe('max-content');
    expect(declaracao(corpo, 'max-width')).toBe('48em');
    expect(declaracao(corpo, 'min-width')).toBe('100%');
    const animacao = declaracao(corpo, 'animation') ?? '';
    expect(animacao).toContain('fctc-previa');
    expect(animacao).toContain('180ms');
    expect(animacao).toContain('cubic-bezier(0.2, 0.8, 0.2, 1)');
    expect(declaracao(corpo, 'transform')).toBe('translateY(-2px)');
  });

  it('sem atraso nem transicao: nenhuma regra da previa declara transition, transition-delay ou animation-delay', () => {
    for (const r of previa()) {
      expect(r.body).not.toMatch(/transition/);
      expect(r.body).not.toMatch(/animation-delay/);
    }
    const alvo = previa().find((r) => r.prelude.includes('.fctc-cel') && /position:\s*absolute/.test(r.body));
    expect(alvo?.body).not.toMatch(/transition/);
  });

  it('@keyframes fctc-previa: sobe de scale(0.97), sem sombra, ate o destaque com os tokens do produto', () => {
    const k = regras.find((r) => r.prelude === '@keyframes fctc-previa');
    expect(k).toBeDefined();
    const passos = parseRules(k?.body ?? '');
    const de = passos.find((r) => r.prelude === 'from')?.body ?? '';
    const ate = passos.find((r) => r.prelude === 'to')?.body ?? '';
    expect(de).toContain('scale(0.97)');
    expect(declaracao(de, 'box-shadow')).toBe('none');
    expect(ate).toContain('var(--shadow)');
    expect(ate).toContain('var(--surface)');
    expect(ate).toContain('var(--border-strong)');
  });

  it('a previa e so de TEXTO (ITENS e OBS.): nenhuma regra dela cita o Nº nem o botao editavel (.fcae-botao); numeros nao tem balao', () => {
    for (const r of previa()) {
      expect(r.prelude, r.prelude).not.toContain('fc-fixa--n');
      expect(r.prelude, r.prelude).not.toContain('.fcae-botao');
    }
    // toda regra da previa que cria o span absoluto cita a celula de texto (`.fc-cell--esq`) ou o link do ITENS
    const absolutas = previa().filter((x) => x.prelude.includes('.fctc-cel') && /position:\s*absolute/.test(x.body));
    expect(absolutas.length).toBeGreaterThan(0);
    for (const r of absolutas) {
      for (const seletor of r.prelude.split(',').map((s) => s.trim())) {
        expect(seletor.includes('.fc-cell--esq') || seletor.includes('a.fc-item'), seletor).toBe(true);
      }
    }
    // o hover da celula editavel de numero volta ao pontilhado normal da grade (sem regra de previa para ela)
    expect(previa().some((x) => x.prelude.includes('.fcae-botao'))).toBe(false);
  });

  it('numeros, Nº e o botao da ANALISE ficam com text-overflow: clip (sem reticencias); a base do span segue com ellipsis para ITENS/OBS.', () => {
    const clip = regras.find((r) => r.prelude.includes('.fcae-botao') && /text-overflow:\s*clip/.test(r.body));
    expect(clip).toBeDefined();
    const seletores = (clip?.prelude ?? '').split(',').map((s) => s.trim());
    expect(seletores).toContain('.fc-pagina .fctc .fc-grid td.fc-cell:not(.fc-cell--esq):not(.fc-fixa--item)');
    expect(seletores).toContain('.fc-pagina .fctc .fc-grid td.fc-cell:not(.fc-cell--esq):not(.fc-fixa--item) > .fctc-cel');
    expect(seletores).toContain('.fc-pagina .fctc .fc-grid .fcae-botao');
    expect(declaracao(previa().find((r) => r.prelude === SPAN_BASE)?.body ?? '', 'text-overflow')).toBe('ellipsis');
  });

  it('o ITENS vira a previa pelo proprio link (hover e foco por teclado), com a barra de status de 4 px a mostra', () => {
    const itens = previa().find((r) => r.prelude.includes('td.fc-fixa--item') && r.prelude.includes('a.fc-item') && /position:\s*absolute/.test(r.body));
    expect(itens).toBeDefined();
    expect(itens?.prelude).toContain('a.fc-item:focus-visible');
    expect(declaracao(itens?.body ?? '', 'left')).toBe('4px');
    expect(declaracao(itens?.body ?? '', 'animation')).toContain('fctc-previa');
    const z = previa().find((r) => r.prelude.includes('td.fc-fixa--item') && /z-index:\s*3/.test(r.body));
    expect(z).toBeDefined();
  });

  it('a OBS. (a ultima coluna de texto; a FONTE nao existe na tela cheia) cresce para a esquerda, para nao vazar da rolagem', () => {
    const fim = previa().find((r) => r.prelude.includes('td.fc-cell--esq:nth-last-child(-n+2)'));
    expect(fim).toBeDefined();
    expect(declaracao(fim?.body ?? '', 'right')).toBe('0');
    expect(declaracao(fim?.body ?? '', 'left')).toBe('auto');
  });

  it('movimento reduzido: a previa fica so com o destaque (animation: none e transform: none)', () => {
    const r = reduzido().find((x) => x.prelude.includes('.fctc-cel'));
    expect(r).toBeDefined();
    expect(r?.body).toMatch(/animation:\s*none/);
    expect(r?.body).toMatch(/transform:\s*none/);
    // o link do ITENS tambem
    expect(r?.prelude).toContain('a.fc-item');
  });

  it('o topo fica numa linha (flex-wrap: nowrap) e so quebra ate 1100 px', () => {
    expect(declaracao(regra('.fctc__topo')?.body ?? '', 'flex-wrap')).toBe('nowrap');
    const media = regras.find((r) => r.prelude === '@media screen and (max-width: 1100px)');
    const interna = parseRules(media?.body ?? '').find((r) => r.prelude === '.fctc__topo');
    expect(declaracao(interna?.body ?? '', 'flex-wrap')).toBe('wrap');
  });

  it('os chips do topo rolam por dentro (sem barra visivel) e a busca nao encolhe abaixo de 220 px (o placeholder cabe inteiro)', () => {
    const chips = regra('.fc-pagina .fctc__topo > .fc-filtros--chips')?.body ?? '';
    expect(declaracao(chips, 'overflow-x')).toBe('auto');
    expect(declaracao(chips, 'flex-wrap')).toBe('nowrap');
    expect(declaracao(chips, 'scrollbar-width')).toBe('none');
    const busca = regra('.fc-pagina .fctc .fc-busca')?.body ?? '';
    expect(declaracao(busca, 'min-width')).toBe('220px');
    expect(declaracao(busca, 'flex')).toBe('0 1 220px');
  });

  it('ate 1440 px o texto do Sair some (icone + Esc ficam)', () => {
    const media = regras.find((r) => r.prelude === '@media screen and (max-width: 1440px)');
    const interna = parseRules(media?.body ?? '').find((r) => r.prelude === '.fctc__sair-txt');
    expect(declaracao(interna?.body ?? '', 'display')).toBe('none');
  });
});

describe('tela cheia do Forecast: linha selecionada e barrinha de somas', () => {
  const P = '.fc-pagina .fctc .fc-grid';
  const ESCURO = ':root[data-theme="dark"]';
  const reduzido = () => parseRules(regras.find((r) => r.prelude === '@media (prefers-reduced-motion: reduce)')?.body ?? '');
  const doResumoOuSel = regras.filter((r) => /fc-resumo|\.sel\b/.test(r.prelude) && !r.prelude.startsWith('@'));

  it('as regras da selecao e da barrinha existem, so com o prefixo da grade da tela cheia', () => {
    const esperadas = [
      `${P} tr.fc-row.sel`,
      `${ESCURO} ${P} tr.fc-row.sel`,
      `${P} tr.fc-row.sel > td`,
      `${P} tr.fc-row.sel > td:not(.fc-fixa--item)`,
      `${P} tr.fc-row.sel > td.fc-fixa--n`,
      `${P} tr.fc-resumo > td`,
      `${ESCURO} ${P} tr.fc-resumo > td`,
      `${P} tr.fc-resumo-par`,
      `${P} .fc-resumo__conteudo`,
      `${P} .fctc-anim .fc-resumo__conteudo`,
      `${P} .fc-resumo__canto`,
      `${P} .fc-resumo__chip`,
      `${P} .fc-resumo__chip--soma`,
      `${P} .fc-resumo__chip--prog`,
      `${P} .fc-resumo__op`,
      `${P} .fc-resumo__sep`,
    ];
    for (const seletor of esperadas) expect(regra(seletor), seletor).toBeDefined();
    const filtrada = regras.find((r) => r.prelude.includes('tr.fc-row.sel') && r.prelude.includes('td.fc-cell--seg'));
    expect(declaracao(filtrada?.body ?? '', 'background')).toBe('transparent');
    // `acima-media` mantem o ambar na linha selecionada: nenhuma regra da `.sel` o deixa transparente
    for (const r of regras.filter((x) => x.prelude.includes('tr.fc-row.sel'))) expect(r.prelude, r.prelude).not.toContain('acima-media');
    expect(declaracao(regra(`${P} tr.fc-row.sel`)?.body ?? '', 'scroll-margin-bottom')).toBe('44px');
    expect(declaracao(regra(`${P} tr.fc-resumo-par`)?.body ?? '', 'display')).toBe('none');
    for (const r of doResumoOuSel) {
      for (const seletor of r.prelude.split(',').map((x) => x.trim())) expect(seletor, seletor).toContain(P);
    }
  });

  it('fidelidade ao mock: linhas clicaveis, operadores em circulo de 18 px, canto 12x12, separador 1x16 e chips com sombra leve (so tokens)', () => {
    expect(declaracao(regra(`${P} tr.fc-row`)?.body ?? '', 'cursor')).toBe('pointer');
    const corpo = (s: string) => regra(`${P} ${s}`)?.body ?? '';
    const op = corpo('.fc-resumo__op');
    expect(declaracao(op, 'width')).toBe('18px');
    expect(declaracao(op, 'height')).toBe('18px');
    expect(declaracao(op, 'border-radius')).toBe('999px');
    expect(declaracao(op, 'border')).toBe('1px solid var(--border-strong)');
    expect(declaracao(op, 'background')).toBe('var(--surface)');
    const canto = corpo('.fc-resumo__canto');
    expect(declaracao(canto, 'width')).toBe('12px');
    expect(declaracao(canto, 'height')).toBe('12px');
    expect(declaracao(canto, 'border-bottom-left-radius')).toBe('7px');
    expect(declaracao(canto, 'margin')).toBe('-7px 3px 0 0');
    expect(declaracao(canto, 'opacity')).toBe('0.85');
    const sep = corpo('.fc-resumo__sep');
    expect(declaracao(sep, 'width')).toBe('1px');
    expect(declaracao(sep, 'height')).toBe('16px');
    expect(declaracao(sep, 'margin')).toBe('0 5px');
    const chip = corpo('.fc-resumo__chip');
    expect(declaracao(chip, 'padding')).toBe('0 11px 0 8px');
    expect(declaracao(chip, 'box-shadow')).toBe('0 1px 0 var(--hover-tint)');
    expect(declaracao(corpo('.fc-resumo__chip svg'), 'opacity')).toBe('0.75');
    expect(declaracao(corpo('.fc-resumo__chip--soma svg'), 'opacity')).toBe('0.9');
    expect(declaracao(corpo('.fc-resumo__chip--soma b'), 'font-size')).toBe('14px');
    expect(declaracao(corpo('.fc-resumo__chip--soma'), 'padding-right')).toBe('13px');
  });

  it('nada anima altura: sem transition, sem grid-template-rows; o @keyframes so mexe em opacity e transform', () => {
    for (const r of doResumoOuSel) {
      expect(r.body, r.prelude).not.toMatch(/transition|grid-template-rows/);
    }
    const k = regras.find((r) => r.prelude === '@keyframes fctc-resumo');
    expect(k).toBeDefined();
    for (const passo of parseRules(k?.body ?? '')) {
      const props = [...passo.body.matchAll(/([\w-]+)\s*:/g)].map((m) => m[1]);
      expect(props.sort(), passo.prelude).toEqual(['opacity', 'transform']);
    }
    const base = regra(`${P} .fc-resumo__conteudo`)?.body ?? '';
    expect(declaracao(base, 'animation')).toContain('fctc-resumo');
    expect(declaracao(base, 'will-change')).toBe('opacity, transform');
    expect(declaracao(regra(`${P} .fctc-anim .fc-resumo__conteudo`)?.body ?? '', 'animation-delay')).toBe('0.6s');
  });

  it('a linha selecionada nao muda a metrica: sem font-weight (trunca numeros), sem border-width e so border-bottom-color', () => {
    const selecionadas = regras.filter((r) => r.prelude.includes('tr.fc-row.sel'));
    expect(selecionadas.length).toBeGreaterThan(0);
    for (const r of selecionadas) {
      expect(r.body, r.prelude).not.toMatch(/font-weight|border-width|(^|[;\s])border-bottom:|(^|[;\s])border:/);
    }
    expect(declaracao(regra(`${P} tr.fc-row.sel > td`)?.body ?? '', 'border-bottom-color')).toBe('transparent');
  });

  it('movimento reduzido desliga a animacao da barrinha', () => {
    const r = reduzido().find((x) => x.prelude.split(',').map((s) => s.trim()).includes(`${P} .fc-resumo__conteudo`));
    expect(r).toBeDefined();
    expect(declaracao(r?.body ?? '', 'animation')).toBe('none');
    expect(declaracao(r?.body ?? '', 'will-change')).toBe('auto');
  });

  it('toda classe literal da barrinha (e a sel) tem regra no bloco', () => {
    const tsx = readSource('../pages/Forecast/ForecastResumoLinha.tsx');
    const usadas = new Set<string>();
    for (const m of tsx.matchAll(/className="([^"]+)"/g)) for (const c of (m[1] ?? '').split(/\s+/)) if (c) usadas.add(c);
    expect(usadas.size).toBeGreaterThan(8);
    const comRegra = new Set(regras.flatMap((r) => r.prelude.split(',').flatMap((s) => classesDoSeletor(s))));
    for (const c of [...usadas, 'sel']) expect(comRegra.has(c), c).toBe(true);
  });

  describe('contraste (WCAG AA, 4,5) calculado dos tokens, com o color-mix em sRGB', () => {
    const { claro, escuro } = tokensDosTemas(bruto);
    const temas = { claro, escuro: { ...claro, ...escuro } } as const;
    const percentual = (seletor: string) => Number(/color-mix\(in srgb, var\(--primary-700\) (\d+)%, var\(--surface\)\)/.exec(regra(seletor)?.body ?? '')?.[1]);
    const rgb = (tema: Record<string, string>, nome: string, sobre: Rgb): Rgb => over(parseColor(tema[nome] ?? ''), sobre);
    const mistura = (a: Rgb, b: Rgb, p: number): Rgb => [0, 1, 2].map((i) => Math.round((a[i] ?? 0) * p + (b[i] ?? 0) * (1 - p))) as Rgb;

    for (const nome of ['claro', 'escuro'] as const) {
      it(`tema ${nome}`, () => {
        const t = temas[nome];
        const surface = rgb(t, '--surface', [255, 255, 255]);
        const primario = rgb(t, '--primary-700', surface);
        const pct = percentual(nome === 'claro' ? `${P} tr.fc-row.sel` : `${ESCURO} ${P} tr.fc-row.sel`);
        expect(pct).toBeGreaterThan(0);
        const fundoSel = mistura(primario, surface, pct / 100);
        // o resumo usa o mesmo tom da linha
        expect(percentual(nome === 'claro' ? `${P} tr.fc-resumo > td` : `${ESCURO} ${P} tr.fc-resumo > td`)).toBe(pct);
        expect(ratioOf(rgb(t, '--ink', surface), fundoSel)).toBeGreaterThanOrEqual(4.5);
        expect(ratioOf(rgb(t, '--ink-soft', surface), fundoSel)).toBeGreaterThanOrEqual(4.5);
        // chip Estoque + chegadas: --surface sobre --primary-700
        expect(ratioOf(surface, primario)).toBeGreaterThanOrEqual(4.5);
        // chip Programacoes: fg sobre o fundo (sobre a superficie e sobre o fundo da barrinha, pois o token do escuro e translucido)
        const fg = rgb(t, '--tone-warning-fg-strong', surface);
        expect(ratioOf(fg, rgb(t, '--tone-warning-bg-soft', surface))).toBeGreaterThanOrEqual(4.5);
        expect(ratioOf(fg, rgb(t, '--tone-warning-bg-soft', fundoSel))).toBeGreaterThanOrEqual(4.5);
        // numeros dos chips neutros
        expect(ratioOf(rgb(t, '--ink', surface), surface)).toBeGreaterThanOrEqual(4.5);
        // operadores + e = (circulo sobre o fundo da barrinha)
        expect(ratioOf(rgb(t, '--ink-soft', surface), surface)).toBeGreaterThanOrEqual(4.5);
        // celula `acima-media` mantida na linha selecionada: texto de aviso sobre o ambar da celula (que, translucido, compoe sobre o fundo da `.sel`)
        expect(ratioOf(fg, rgb(t, '--tone-warning-bg', fundoSel))).toBeGreaterThanOrEqual(4.5);
        expect(ratioOf(fg, rgb(t, '--tone-warning-bg', surface))).toBeGreaterThanOrEqual(4.5);
      });
    }
  });
});

describe('busca por grupo: linha de TOTAL (tfoot) e etiqueta', () => {
  const TOTAL_TR = '.fc-pagina .fc-grid tr.fc-total-grupo';
  const TOTAL = `${TOTAL_TR} > td`;
  const doTotal = regras.filter((r) => !r.prelude.startsWith('@') && /fc-total-grupo|fc-scroll--com-total/.test(r.prelude));

  it('o TR do total e sticky no rodape (sticky/bottom nas td nao fixa no Chrome); as td levam fundo --primary-700 e texto --surface, sem opacity nem transition', () => {
    const tr = regra(TOTAL_TR)?.body ?? '';
    expect(declaracao(tr, 'position')).toBe('sticky');
    expect(declaracao(tr, 'bottom')).toBe('0');
    expect(declaracao(tr, 'z-index')).toBe('3');
    const corpo = regra(TOTAL)?.body ?? '';
    // nenhuma regra de td do total declara bottom nem position (a fixacao e do tr; a td.fc-fixa herda o sticky a esquerda da grade)
    for (const r of regras.filter((x) => !x.prelude.startsWith('@') && /tr\.fc-total-grupo\s*>\s*td/.test(x.prelude))) {
      expect(r.body, r.prelude).not.toMatch(/(^|[;\s])bottom\s*:/);
      expect(r.body, r.prelude).not.toMatch(/(^|[;\s])position\s*:/);
    }
    expect(declaracao(corpo, 'background')).toBe('var(--primary-700)');
    expect(declaracao(corpo, 'color')).toBe('var(--surface)');
    expect(declaracao(regra(`${TOTAL}.fc-fixa`)?.body ?? '', 'z-index')).toBe('5');
    expect(doTotal.length).toBeGreaterThan(5);
    for (const r of doTotal) {
      expect(r.body, r.prelude).not.toMatch(/opacity|transition|animation|box-shadow/);
    }
    // rotulo e subtitulo na cor do texto do total
    const subtextos = regras.find((r) => r.prelude.includes('.fc-total-grupo__rotulo') && r.prelude.includes('.fc-total-grupo__sub') && /color:/.test(r.body));
    expect(declaracao(subtextos?.body ?? '', 'color')).toBe('var(--surface)');
  });

  it('a rolagem reserva a altura do total para a selecao/foco (normal 48, tela cheia 40; a celula da tela cheia tem 40)', () => {
    expect(declaracao(regra('.fc-pagina .fc-scroll.fc-scroll--com-total')?.body ?? '', 'scroll-padding-bottom')).toBe('48px');
    expect(declaracao(regra('.fc-pagina .fctc .fc-scroll.fc-scroll--com-total')?.body ?? '', 'scroll-padding-bottom')).toBe('40px');
    expect(declaracao(regra('.fc-pagina .fctc .fc-grid tr.fc-total-grupo > td')?.body ?? '', 'height')).toBe('40px');
  });

  it('a etiqueta usa so --tone-info-bg e --info, encolhe com reticencias e vence o flex: none da barra e do topo', () => {
    const corpo = regra('.fc-etiqueta-grupo')?.body ?? '';
    expect(declaracao(corpo, 'background')).toBe('var(--tone-info-bg)');
    expect(declaracao(corpo, 'color')).toBe('var(--info)');
    expect(declaracao(corpo, 'text-overflow')).toBe('ellipsis');
    expect(declaracao(corpo, 'white-space')).toBe('nowrap');
    expect(declaracao(corpo, 'overflow')).toBe('hidden');
    for (const seletor of ['.fc-pagina .fc-barra--linha > .fc-etiqueta-grupo', '.fc-pagina .fctc__topo > .fc-etiqueta-grupo']) {
      const c = regra(seletor)?.body ?? '';
      expect(declaracao(c, 'flex'), seletor).toBe('0 1 auto');
      expect(declaracao(c, 'min-width'), seletor).toBe('0');
    }
  });

  it('no papel o total sai com texto --ink, sem fundo, sem posicao fixa e com filete de 2 px (@media print proprio, separado do da tela cheia)', () => {
    const papeis = regras.filter((r) => r.prelude === '@media print');
    expect(papeis.length).toBe(2);
    const proprio = papeis.find((r) => parseRules(r.body).some((x) => x.prelude === TOTAL_TR));
    expect(proprio).toBeDefined();
    const interno = parseRules(proprio?.body ?? '');
    expect(declaracao(interno.find((x) => x.prelude === TOTAL_TR)?.body ?? '', 'position')).toBe('static');
    const corpo = interno.find((x) => x.prelude === TOTAL)?.body ?? '';
    expect(declaracao(corpo, 'background')).toBe('none');
    expect(declaracao(corpo, 'color')).toBe('var(--ink)');
    expect(declaracao(corpo, 'border-top')).toBe('2px solid var(--ink)');
    // o @media print da tela cheia segue exatamente como era
    const original = papeis.find((r) => parseRules(r.body).some((x) => x.prelude.includes('.fctc')));
    expect(parseRules(original?.body ?? '').length).toBe(1);
  });

  describe('contraste (WCAG AA, 4,5) calculado dos tokens', () => {
    const { claro, escuro } = tokensDosTemas(bruto);
    const temas = { claro, escuro: { ...claro, ...escuro } } as const;
    for (const nome of ['claro', 'escuro'] as const) {
      it(`tema ${nome}: --surface sobre --primary-700 (total) e --info sobre --tone-info-bg (etiqueta)`, () => {
        const t = temas[nome];
        const surface = over(parseColor(t['--surface'] ?? ''), [255, 255, 255]);
        const primario = over(parseColor(t['--primary-700'] ?? ''), surface);
        expect(ratioOf(surface, primario)).toBeGreaterThanOrEqual(4.5);
        const fundoEtiqueta = over(parseColor(t['--tone-info-bg'] ?? ''), surface);
        const fundoPagina = over(parseColor(t['--bg'] ?? t['--surface'] ?? ''), surface);
        const info = over(parseColor(t['--info'] ?? ''), fundoEtiqueta);
        expect(ratioOf(info, fundoEtiqueta)).toBeGreaterThanOrEqual(4.5);
        // a etiqueta tambem aparece sobre o fundo da pagina/topo (translucido no escuro): compoe com ele
        expect(ratioOf(over(parseColor(t['--info'] ?? ''), over(parseColor(t['--tone-info-bg'] ?? ''), fundoPagina)), over(parseColor(t['--tone-info-bg'] ?? ''), fundoPagina))).toBeGreaterThanOrEqual(4.5);
      });
    }
  });
});
