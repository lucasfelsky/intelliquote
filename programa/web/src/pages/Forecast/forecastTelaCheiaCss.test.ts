import { describe, expect, it } from 'vitest';
import { foraDasRegioes, parseRules, readSource, regioes, stripComments } from '../../test/rfCss';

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

  it('celula editavel em previa: o botao fica com borda e fundo transparentes (sem segundo contorno); vazia, sem previa, mantem o pontilhado', () => {
    const r = previa().find((x) => x.prelude.endsWith(':hover .fcae-botao') && /border-color:\s*transparent/.test(x.body));
    expect(r).toBeDefined();
    expect(declaracao(r?.body ?? '', 'background')).toBe('transparent');
    expect(r?.prelude).toContain('.fctc--aberta');
    expect(r?.prelude).toContain(':not(.fc-cell--vazio)');
    expect(r?.prelude).toContain(':not(:focus-within)');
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

  it('FONTE e OBS (as 2 ultimas colunas de texto) crescem para a esquerda, para nao vazar da rolagem', () => {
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
