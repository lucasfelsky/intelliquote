import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ForecastLinha, ForecastMonths } from '@/services/forecast';
import ForecastGrid, { type SelecaoDaGrade } from './ForecastGrid';
import { colunasDoPainel } from './forecastPainel';
import { colunasCompactas, colunasDaTelaCheia, rotulosDoResumo } from './forecastTelaCheia';

// Dados 100% sinteticos.
const MONTHS: ForecastMonths = {
  consumo: ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7 (ATUAL)'],
  chegada: ['B1', 'B2', 'B3', 'B4', 'B5'],
  programacao: ['C1', 'C2', 'C3', 'C4'],
};
const COLUNAS = colunasDoPainel(MONTHS, { ocultas: false });
const DIVERGENCIAS = new Map();
const GRUPO = { id: 1, nome: 'GRUPO SINTETICO ALFA', principalProductId: null };

function linha(i: number, extra: Partial<ForecastLinha> = {}): ForecastLinha {
  return {
    linha: 3 + i, O: 1000, P: 716, Q: 100.04, R: 50, S: 1, T: 1, U: 10, chegadas: [100, 0, 200, 0, 300], AA: 1, programacoes: [10, 20, 0, 5], AG: 1,
    projecao: [1, 1, 1, 1, 1, 1], AN: 2.5, AQ: 1, AP: '2026-11-20', AR: 0, AS: 0, item: `PRODUTO ${i + 1}`, codigos: [`C${i}`],
    fonte: 'FONTE SINTETICA', status: 'nao', analiseForecast: null, productId: null, n: i + 1, historico: [1, 2, 3, 4, 5], obs: '', precoFixo: false,
    grupo: GRUPO,
    ...extra,
  } as unknown as ForecastLinha;
}
const lista = (n: number) => Array.from({ length: n }, (_, i) => linha(i));

type Props = Partial<Parameters<typeof ForecastGrid>[0]>;
function grade(linhas: ForecastLinha[], extra: Props = {}) {
  return (
    <MemoryRouter>
      <ForecastGrid colunas={COLUNAS} linhas={linhas} divergencias={DIVERGENCIAS} buscaDoItem="" legenda="legenda" {...extra} />
    </MemoryRouter>
  );
}
const total = (linhas: ForecastLinha[]) => ({ nome: GRUPO.nome, linhas });

describe('ForecastGrid: linha de TOTAL do grupo (tfoot)', () => {
  it('com total: tfoot > tr.fc-total-grupo e o ultimo tr da tabela, com aria-label e aria-rowindex/rowcount = n + 3', () => {
    const linhas = lista(4);
    const { container } = render(grade(linhas, { totalDoGrupo: total(linhas) }));
    const tabela = container.querySelector('table')!;
    const trs = tabela.querySelectorAll('tr');
    const ultimo = trs[trs.length - 1]!;
    expect(ultimo.matches('tfoot > tr.fc-total-grupo')).toBe(true);
    expect(ultimo.getAttribute('aria-label')).toBe('Total do grupo GRUPO SINTETICO ALFA');
    expect(ultimo.getAttribute('aria-rowindex')).toBe('7');
    expect(tabela.getAttribute('aria-rowcount')).toBe('7');
    expect(container.querySelector('.fc-scroll')?.classList.contains('fc-scroll--com-total')).toBe(true);
  });

  it('textos: TOTAL · nome e "N itens do grupo"; celulas so nas colunas aditivas, o resto em branco', () => {
    const linhas = lista(3);
    const { container } = render(grade(linhas, { totalDoGrupo: total(linhas) }));
    const tr = container.querySelector('tfoot tr')!;
    const tds = Array.from(tr.querySelectorAll('td'));
    expect(tds).toHaveLength(COLUNAS.length + 2);
    expect(tds[0]?.textContent).toBe('');
    expect(tds[1]?.textContent).toContain('TOTAL · GRUPO SINTETICO ALFA');
    expect(tds[1]?.textContent).toContain('3 itens do grupo');
    const porId = Object.fromEntries(COLUNAS.map((c, i) => [c.id, tds[i + 2]?.textContent]));
    expect(porId.O).toBe('3.000');
    expect(porId.P).toBe('2.148');
    expect(porId.Q).toBe('300,1');
    expect(porId.V).toBe('300');
    expect(porId.Z).toBe('900');
    expect(porId.AN).toBe('7,5');
    for (const id of ['T', 'AA', 'analiseForecast', 'AP', 'precoFixo', 'fonte', 'obs']) expect(porId[id], id).toBe('');
  });

  it('1 item: "1 item do grupo"', () => {
    const linhas = lista(1);
    const { container } = render(grade(linhas, { totalDoGrupo: total(linhas) }));
    expect(container.querySelector('tfoot')?.textContent).toContain('1 item do grupo');
  });

  it('nao e .fc-row, nao tem data-linha e clicar nele nao seleciona; tbody igual com e sem total (zebra intacta)', () => {
    const onSelecionar = vi.fn();
    const selecao: SelecaoDaGrade = { linha: 3, seq: 0, rolar: false, animar: false, rotulos: rotulosDoResumo('2026-10-15'), onSelecionar };
    const linhas = lista(5);
    const com = render(grade(linhas, { densidade: 'compacta', selecao, totalDoGrupo: total(linhas) }));
    const tfoot = com.container.querySelector('tfoot')!;
    expect(tfoot.querySelector('.fc-row, [data-linha]')).toBeNull();
    fireEvent.click(tfoot.querySelectorAll('td')[4]!);
    fireEvent.click(tfoot.querySelector('tr')!);
    expect(onSelecionar).not.toHaveBeenCalled();
    const trsCom = com.container.querySelectorAll('tbody > tr').length;
    com.unmount();
    const sem = render(grade(linhas, { densidade: 'compacta', selecao }));
    expect(sem.container.querySelectorAll('tbody > tr').length).toBe(trsCom);
    expect(sem.container.querySelector('tfoot')).toBeNull();
  });

  it('sem totalDoGrupo, nulo ou com linhas vazias: sem tfoot e aria-rowcount = n + 2', () => {
    const linhas = lista(3);
    for (const extra of [{}, { totalDoGrupo: null }, { totalDoGrupo: total([]) }] as Props[]) {
      const { container, unmount } = render(grade(linhas, extra));
      expect(container.querySelector('tfoot')).toBeNull();
      expect(container.querySelector('table')?.getAttribute('aria-rowcount')).toBe('5');
      expect(container.querySelector('.fc-scroll')?.classList.contains('fc-scroll--com-total')).toBe(false);
      unmount();
    }
  });

  it('tela cheia: o total so tem as colunas exibidas (4 chegadas) e as tds = colunas + 2', () => {
    const colunas = colunasCompactas(colunasDaTelaCheia(COLUNAS), '2026-10-15', { largo: false });
    const linhas = lista(2);
    const { container } = render(grade(linhas, { colunas, densidade: 'compacta', totalDoGrupo: total(linhas) }));
    const tds = container.querySelectorAll('tfoot td');
    expect(tds).toHaveLength(colunas.length + 2);
    expect(colunas.map((c) => c.id)).not.toContain('Z');
  });

  it('compacta com larguraN=36: <col> do Nº 36 e left inline no ITENS (cabecalho, linhas e total); normal sem inline', () => {
    const linhas = lista(2);
    const compacta = render(grade(linhas, { densidade: 'compacta', larguraN: 36, totalDoGrupo: total(linhas) }));
    const cols = compacta.container.querySelectorAll('col');
    expect((cols[0] as HTMLElement).style.width).toBe('36px');
    const itens = compacta.container.querySelectorAll<HTMLElement>('th.fc-fixa--item, td.fc-fixa--item');
    expect(itens.length).toBe(1 + 2 + 1);
    itens.forEach((el) => expect(el.style.left).toBe('36px'));
    const ns = compacta.container.querySelectorAll<HTMLElement>('th.fc-fixa--n, td.fc-fixa--n');
    expect(ns.length).toBe(1 + 2 + 1);
    ns.forEach((el) => {
      expect(el.style.width).toBe('36px');
      expect(el.style.minWidth).toBe('36px');
      expect(el.style.maxWidth).toBe('36px');
    });
    compacta.unmount();

    const normal = render(grade(linhas, { larguraN: 36, totalDoGrupo: total(linhas) }));
    expect((normal.container.querySelectorAll('col')[0] as HTMLElement).style.width).toBe('44px');
    normal.container.querySelectorAll<HTMLElement>('th.fc-fixa--item, td.fc-fixa--item, th.fc-fixa--n, td.fc-fixa--n').forEach((el) => {
      expect(el.getAttribute('style') ?? '').not.toContain('left');
      expect(el.getAttribute('style') ?? '').not.toContain('width');
    });
  });

  it('compacta sem larguraN: sem estilo inline no Nº/ITENS e <col> de 30', () => {
    const { container } = render(grade(lista(2), { densidade: 'compacta' }));
    expect((container.querySelectorAll('col')[0] as HTMLElement).style.width).toBe('30px');
    container.querySelectorAll<HTMLElement>('td.fc-fixa--item, td.fc-fixa--n').forEach((el) => expect(el.getAttribute('style')).toBeNull());
  });
});
