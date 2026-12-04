import { describe, expect, it } from 'vitest';
import type { ForecastCandidato, ForecastCandidatos } from '@/services/forecastCotacaoLote';
import type { ForecastDecisao } from '@/services/forecastDecisoes';
import {
  agruparAnaliseForaDaLista,
  linhasAnaliseForaDaLista,
  ROTULO_SEM_COTACAO,
  TITULO_SEM_FONTE,
} from './forecastRelatorioAnaliseForaDaLista';

// Dados 100% sinteticos.
const decisao = (productId: number, quantidadeKg: number): ForecastDecisao => ({
  productId,
  quantidadeKg,
  status: 'nao',
  observacao: null,
  sugeridaKg: 0,
  demandaKg: 0,
  decididaPorId: 1,
  criadaEm: '2026-10-26T17:30:00.000Z',
  atualizadaEm: '2026-10-26T17:30:00.000Z',
});

const mapa = (...ds: ForecastDecisao[]) => new Map(ds.map((d) => [d.productId, d] as const));

const candidato = (over: Partial<ForecastCandidato> = {}): ForecastCandidato => ({
  productId: 46,
  item: 'PRODUTO SEM DEMANDA',
  codigos: ['SD-001'],
  fonte: 'FONTE B',
  demandaKg: 0,
  quantidadeSugeridaKg: null,
  motivoForaDaLista: 'sem-demanda-com-analise',
  coberturaAteMes: '2027-03',
  coberturaAteOFimDaJanela: true,
  urgencia: null,
  grupoNome: null,
  ...over,
});

const candidatos = (over: Partial<ForecastCandidatos> = {}): ForecastCandidatos => ({
  snapshotId: 7,
  label: '10-2',
  fonte: null,
  fontes: [],
  analiseSemCotacao: [],
  ...over,
});

const grupos = [
  {
    itens: [{ productId: 42, item: 'PRODUTO DA LISTA', codigos: ['C0001'] }],
  },
] as unknown as Parameters<typeof linhasAnaliseForaDaLista>[0];

describe('linhasAnaliseForaDaLista', () => {
  it('sem candidatos (nao carregou): nada, nem nomear o item', () => {
    expect(linhasAnaliseForaDaLista(grupos, mapa(decisao(46, 25)), undefined)).toEqual([]);
  });

  it('item da lista de compra nao entra, mesmo com decisao', () => {
    expect(linhasAnaliseForaDaLista(grupos, mapa(decisao(42, 100)), candidatos())).toEqual([]);
  });

  it('candidato sem demanda entra como cotavel, com a etiqueta do motivo e a quantidade da decisao', () => {
    const linhas = linhasAnaliseForaDaLista(
      grupos,
      mapa(decisao(46, 25)),
      candidatos({ fontes: [{ fonte: 'FONTE B', itens: [candidato()] }] }),
    );
    expect(linhas).toEqual([
      {
        productId: 46,
        item: 'PRODUTO SEM DEMANDA',
        codigos: ['SD-001'],
        fonte: 'FONTE B',
        kg: 25,
        cotavel: true,
        rotulo: 'Sem demanda: incluído pela análise forecast',
      },
    ]);
  });

  it('candidato com demanda (incluido a mao) entra uma vez so', () => {
    const c = candidato({ productId: 47, item: 'PRODUTO COM DEMANDA', demandaKg: 360, motivoForaDaLista: 'sob-demanda' });
    const linhas = linhasAnaliseForaDaLista(
      grupos,
      mapa(decisao(47, 80)),
      candidatos({ fontes: [{ fonte: 'FONTE B', itens: [c] }] }),
    );
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({ productId: 47, cotavel: true, kg: 80, rotulo: 'Compra sob demanda' });
  });

  it.each(Object.entries(ROTULO_SEM_COTACAO))('analiseSemCotacao %s: nao cotavel, com o rotulo do motivo', (motivo, rotulo) => {
    const linhas = linhasAnaliseForaDaLista(
      grupos,
      mapa(decisao(48, 10)),
      candidatos({
        analiseSemCotacao: [
          {
            productId: 48,
            item: 'PRODUTO X',
            codigos: ['SD-002'],
            fonte: motivo === 'sem-fonte' ? '' : 'FONTE A',
            motivo: motivo as keyof typeof ROTULO_SEM_COTACAO,
          },
        ],
      }),
    );
    expect(linhas).toEqual([
      expect.objectContaining({ productId: 48, item: 'PRODUTO X', cotavel: false, rotulo, kg: 10 }),
    ]);
  });

  it('decisao sem dado nenhum do backend: "Produto #id", sem codigos e sem fonte', () => {
    expect(linhasAnaliseForaDaLista(grupos, mapa(decisao(99, 5)), candidatos())).toEqual([
      expect.objectContaining({ productId: 99, item: 'Produto #99', codigos: [], fonte: '', cotavel: false }),
    ]);
  });

  it('decisao apagada some (o mapa de decisoes e a fonte de verdade)', () => {
    const c = candidatos({ fontes: [{ fonte: 'FONTE B', itens: [candidato()] }] });
    expect(linhasAnaliseForaDaLista(grupos, mapa(decisao(46, 25)), c)).toHaveLength(1);
    expect(linhasAnaliseForaDaLista(grupos, mapa(), c)).toEqual([]);
  });
});

describe('agruparAnaliseForaDaLista', () => {
  const l = (productId: number, item: string, fonte: string, codigos: string[] = []) => ({
    productId,
    item,
    codigos,
    fonte,
    kg: 10,
    cotavel: fonte !== '',
    rotulo: 'x',
  });
  const linhas = [
    l(3, 'ZETA', 'fonte b', ['Z-1']),
    l(1, 'BETA', ''),
    l(2, 'ALFA', 'FONTE B'),
    l(4, 'GAMA', 'FONTE A', ['G-77']),
  ];

  it('agrupa por fonte em ordem pt-BR (sem diferenciar caixa), "Sem fonte" por ultimo e itens por nome', () => {
    const r = agruparAnaliseForaDaLista(linhas);
    expect(r.map((f) => f.titulo)).toEqual(['FONTE A', 'fonte b', TITULO_SEM_FONTE]);
    expect(r[1]?.linhas.map((x) => x.item)).toEqual(['ALFA', 'ZETA']);
    expect(r[2]?.semFonte).toBe(true);
  });

  it('busca por nome e por codigo (sem acento, sem caixa); termo vazio casa tudo', () => {
    expect(agruparAnaliseForaDaLista(linhas, 'zet').flatMap((f) => f.linhas.map((x) => x.productId))).toEqual([3]);
    expect(agruparAnaliseForaDaLista(linhas, 'g-77').flatMap((f) => f.linhas.map((x) => x.productId))).toEqual([4]);
    expect(agruparAnaliseForaDaLista(linhas, 'inexistente')).toEqual([]);
    expect(agruparAnaliseForaDaLista(linhas, '  ').flatMap((f) => f.linhas)).toHaveLength(4);
  });
});
