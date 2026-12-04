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
    const animacoes = internas.find((r) => r.prelude.split(',').map((s) => s.trim()).includes('.fctc-anim .fc-row'));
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
