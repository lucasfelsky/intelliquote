import { describe, expect, it } from 'vitest';
import { escreverFiltros, FILTROS_PADRAO, lerFiltros } from './cotacoesFiltrosUrl';

const MESES = ['2026-12', '2026-11', '2026-10'];
const ler = (qs: string) => lerFiltros(new URLSearchParams(qs), MESES);

describe('lerFiltros', () => {
  it('URL vazia devolve os padrões', () => {
    expect(ler('')).toEqual({
      search: '',
      status: 'abertas',
      incoterm: 'todos',
      po: 'todas',
      month: 'todos',
      page: 1,
    });
  });

  it('lê todos os filtros válidos', () => {
    expect(ler('busca=soda&status=fechadas&incoterm=FOB&po=nao-enviada&mes=2026-11&pagina=3')).toEqual({
      search: 'soda',
      status: 'fechadas',
      incoterm: 'FOB',
      po: 'nao-enviada',
      month: '2026-11',
      page: 3,
    });
    expect(ler('status=todas&po=enviada').status).toBe('todas');
  });

  it('aceita a página no teto (10000)', () => {
    expect(ler('pagina=10000').page).toBe(10000);
  });

  it.each([
    ['status=xyz', 'status', 'abertas'],
    ['incoterm=ABC', 'incoterm', 'todos'],
    ['po=talvez', 'po', 'todas'],
    ['mes=2020-13', 'month', 'todos'],
    ['mes=1999-01', 'month', 'todos'],
    ['pagina=0', 'page', 1],
    ['pagina=-1', 'page', 1],
    ['pagina=abc', 'page', 1],
    ['pagina=2.5', 'page', 1],
    ['pagina=10001', 'page', 1],
    ['pagina=99999999999', 'page', 1],
  ])('valor inválido (%s) vira padrão', (qs, campo, esperado) => {
    expect(ler(qs)[campo as keyof typeof FILTROS_PADRAO]).toBe(esperado);
  });
});

describe('escreverFiltros', () => {
  it('omite os padrões', () => {
    expect(escreverFiltros(FILTROS_PADRAO).toString()).toBe('');
  });

  it('inclui só o que difere do padrão', () => {
    const qs = escreverFiltros({ ...FILTROS_PADRAO, status: 'todas', incoterm: 'CIF', page: 2 });
    expect(qs.get('status')).toBe('todas');
    expect(qs.get('incoterm')).toBe('CIF');
    expect(qs.get('pagina')).toBe('2');
    expect(qs.has('po')).toBe(false);
    expect(qs.has('mes')).toBe(false);
    expect(qs.has('busca')).toBe(false);
  });

  it('preserva a busca bruta, com espaços', () => {
    const qs = escreverFiltros({ ...FILTROS_PADRAO, search: '  soda ' });
    expect(qs.get('busca')).toBe('  soda ');
  });

  it('página 1 fica omitida', () => {
    expect(escreverFiltros({ ...FILTROS_PADRAO, page: 1 }).has('pagina')).toBe(false);
  });

  it('ida e volta é idempotente', () => {
    const filtros = {
      search: ' soda cáustica ',
      status: 'fechadas' as const,
      incoterm: 'DAP' as const,
      po: 'enviada' as const,
      month: '2026-10',
      page: 4,
    };
    const volta = lerFiltros(escreverFiltros(filtros), MESES);
    expect(volta).toEqual(filtros);
    expect(escreverFiltros(volta).toString()).toBe(escreverFiltros(filtros).toString());
  });
});
