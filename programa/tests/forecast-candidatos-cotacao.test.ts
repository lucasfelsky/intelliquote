import { describe, expect, it } from 'vitest';
import {
  agruparPorFonte,
  candidatoDoProduto,
  demandaDoHorizonte,
  montarCandidatosCotacao,
} from '../src/utils/forecastCandidatosCotacao';
import {
  montarRelatorioCompras,
  type LinhaParaRelatorio,
  type QuinzenaParaRelatorio,
} from '../src/utils/forecastRelatorioCompras';
import type { GrupoDeEquivalencia } from '../src/utils/forecastGruposEquivalencia';

// Tudo SINTETICO (repo publico). Quinzena 10-2: base 2026-10-15, hoje 2026-10-20 (janela de projecao: 2026-10..2027-03).
const BASE = '2026-10-15';
const HOJE = '2026-10-20';

const linha = (
  parcial: Partial<LinhaParaRelatorio> & Pick<LinhaParaRelatorio, 'linha' | 'item' | 'fonte'>,
): LinhaParaRelatorio => ({
  codigos: [`C${String(parcial.linha).padStart(4, '0')}`],
  status: 'nao',
  Q: 60,
  AG: 60,
  U: 0,
  AN: -100,
  AQ: 30,
  projecao: [40, -20, -80, -140, -200, -260],
  chegadas: [0, 0, 0, 0, 0],
  programacoes: [0, 0, 0, 0],
  ...parcial,
});

const quinzena = (linhas: LinhaParaRelatorio[]): QuinzenaParaRelatorio => ({
  id: 1,
  label: '10-2',
  baseDate: BASE,
  half: 2,
  origin: 'planilha',
  hoje: HOJE,
  linhas,
});

const POSITIVA = [500, 440, 380, 320, 260, 200];

// FONTE A: lista, sem falta, sob demanda, sem consumo com programacao, sem consumo so com estoque, sem cadastro, sem
// vinculo no catalogo, grupo coberto (membro + principal); FONTE B: sem lead time; sem fonte.
const linhas: LinhaParaRelatorio[] = [
  linha({ linha: 3, productId: 1, item: 'NA LISTA', fonte: 'FONTE A' }),
  linha({ linha: 4, productId: 2, item: 'SEM FALTA', fonte: 'FONTE A', AN: 500, projecao: POSITIVA }),
  linha({ linha: 5, productId: 3, item: 'SOB DEMANDA', fonte: 'FONTE A', AN: -50, Q: 40, AG: 40 }),
  linha({
    linha: 6,
    productId: 4,
    item: 'SEM CONSUMO COM PROGRAMACAO',
    fonte: 'FONTE A',
    Q: 0,
    AG: 0,
    U: 100,
    AN: 70,
    projecao: [70, 70, 70, 70, 70, 70],
    programacoes: [30, 0, 0, 0],
  }),
  linha({
    linha: 7,
    productId: 5,
    item: 'SEM CONSUMO SO ESTOQUE',
    fonte: 'FONTE A',
    Q: 0,
    AG: 0,
    U: 100,
    AN: 100,
    projecao: [100, 100, 100, 100, 100, 100],
  }),
  linha({ linha: 8, item: 'FORA DO CADASTRO', fonte: 'FONTE A', AN: 500, projecao: POSITIVA }),
  linha({ linha: 9, productId: 9, item: 'SEM VINCULO', fonte: 'FONTE A', AN: 500, projecao: POSITIVA }),
  linha({ linha: 10, productId: 10, item: 'PRINCIPAL DO GRUPO', fonte: 'FONTE A', Q: 10, AG: 10, U: 500, AN: 400, projecao: POSITIVA }),
  linha({ linha: 11, productId: 11, item: 'MEMBRO COBERTO', fonte: 'FONTE A', Q: 50, AG: 50, U: 0, AN: -30, projecao: [-10, -20, -30, -40, -50, -60] }),
  linha({ linha: 12, productId: 12, item: 'SEM LEAD TIME', fonte: 'FONTE B', AN: null, AQ: null, projecao: POSITIVA }),
  linha({ linha: 13, productId: 13, item: 'SEM FONTE', fonte: '', AN: null, AQ: null, projecao: POSITIVA }),
  linha({ linha: 14, productId: 14, item: 'NA LISTA B', fonte: 'FONTE B' }),
  linha({ linha: 15, productId: 15, item: 'SEM FALTA B', fonte: 'fonte b', AN: 10, Q: 5, AG: 5, projecao: POSITIVA }),
  // Sem lead time com programacao (cai em "sem consumo" no relatorio) e codigo pendente de cadastro com Q <= 0: nunca candidatos.
  linha({
    linha: 16,
    productId: 16,
    item: 'SEM LEAD TIME COM PROGRAMACAO',
    fonte: 'FONTE A',
    Q: 0,
    AG: 0,
    AN: null,
    AQ: null,
    projecao: [0, 0, 0, 0, 0, 0],
    programacoes: [30, 0, 0, 0],
  }),
  linha({
    linha: 17,
    productId: 17,
    item: 'PENDENTE DE CADASTRO',
    fonte: 'FONTE A',
    Q: 0,
    AG: 0,
    AN: 100,
    projecao: [0, 0, 0, 0, 0, 0],
    programacoes: [30, 0, 0, 0],
    pendenteCadastro: 'sem_cadastro',
  }),
];

const grupos: GrupoDeEquivalencia[] = [{ id: 1, nome: 'GRUPO COBERTO', principalProductId: 10, productIds: [10, 11] }];
const sobDemanda = new Map([[3, { motivo: 'so com programacao' }]]);
const comCatalogo = new Set([1, 2, 3, 4, 5, 10, 11, 12, 13, 14, 15, 16, 17]);

const q = quinzena(linhas);
const relatorio = montarRelatorioCompras(q, [], { sobDemanda, grupos });
const resultado = montarCandidatosCotacao(q, relatorio, { grupos, produtosComVinculoCatalogo: comCatalogo });
const doProduto = (id: number) => candidatoDoProduto(resultado, id);

describe('demandaDoHorizonte', () => {
  it('AG + 5 x Q + programacoes (mesmas parcelas de saida da projecao)', () => {
    expect(demandaDoHorizonte({ AG: 60, Q: 60, programacoes: [0, 0, 0, 0] })).toBe(360);
    expect(demandaDoHorizonte({ AG: 80, Q: 60, programacoes: [10, 5, 0, 0] })).toBe(395);
    expect(demandaDoHorizonte({ AG: 0, Q: 0, programacoes: [30, 0, 0, 0] })).toBe(30);
  });

  it('sem consumo nem programacao = 0 (nunca -0)', () => {
    expect(Object.is(demandaDoHorizonte({ AG: 0, Q: 0, programacoes: [0, 0, 0, 0] }), 0)).toBe(true);
  });

  it('bate com a projecao do motor: projecao[5] = U + chegadas - demanda (sem a chegada do 5o mes)', () => {
    const l = { AG: 70, Q: 60, programacoes: [10, 20, 0, 5] };
    const U = 1000;
    const projecao5 = U - 70 - 5 * 60 - 35;
    expect(U - demandaDoHorizonte(l)).toBe(projecao5);
  });
});

describe('montarCandidatosCotacao', () => {
  it('item da lista de compra nao e candidato', () => {
    expect(doProduto(1)).toBeNull();
    expect(doProduto(14)).toBeNull();
  });

  it('sem falta: tem consumo e lead time, o calculo nao aponta compra', () => {
    expect(doProduto(2)).toEqual({
      productId: 2,
      item: 'SEM FALTA',
      codigos: ['C0004'],
      fonte: 'FONTE A',
      fonteChave: 'FONTE A',
      demandaKg: 360,
      quantidadeSugeridaKg: null,
      motivoForaDaLista: 'sem-falta',
      coberturaAteMes: '2027-03',
      coberturaAteOFimDaJanela: true,
      urgencia: null,
      grupoNome: null,
      anMotorKg: 500,
    });
  });

  it('sob demanda: traz a quantidade que a lista sugeriria e a urgencia da ruptura', () => {
    expect(doProduto(3)).toMatchObject({
      motivoForaDaLista: 'sob-demanda',
      demandaKg: 240,
      quantidadeSugeridaKg: 50,
      anMotorKg: -50,
      coberturaAteMes: '2026-10',
      coberturaAteOFimDaJanela: false,
      // Ruptura estimada em 2026-11-16 (Q=40), data-limite 2026-10-17 (lead time 30) < hoje: faixa 'atrasado'.
      urgencia: 'atrasado',
    });
  });

  it('sem consumo com movimento: so entra com programacao; estoque parado nao e demanda', () => {
    expect(doProduto(4)).toMatchObject({
      motivoForaDaLista: 'sem-consumo-com-movimento',
      demandaKg: 30,
      quantidadeSugeridaKg: null,
    });
    expect(doProduto(5)).toBeNull();
  });

  it('coberto por grupo: demanda propria do membro, cobertura pela linha do grupo', () => {
    expect(doProduto(11)).toMatchObject({
      productId: 11,
      item: 'MEMBRO COBERTO',
      motivoForaDaLista: 'coberto-por-grupo',
      demandaKg: 300,
      quantidadeSugeridaKg: 30,
      grupoNome: 'GRUPO COBERTO',
      coberturaAteOFimDaJanela: true,
      urgencia: null,
    });
  });

  it('principal do grupo que nao entraria sozinho aparece como a linha do grupo (sem falta)', () => {
    expect(doProduto(10)).toMatchObject({
      item: 'GRUPO COBERTO',
      motivoForaDaLista: 'sem-falta',
      grupoNome: 'GRUPO COBERTO',
      demandaKg: 360,
    });
  });

  it('um productId aparece uma vez; o membro coberto vence a linha do grupo do mesmo principal', () => {
    const duplo = montarCandidatosCotacao(
      q,
      relatorio,
      { grupos: [{ ...grupos[0], principalProductId: 11 }], produtosComVinculoCatalogo: comCatalogo },
    );
    const ids = duplo.candidatos.map((c) => c.productId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(candidatoDoProduto(duplo, 11)?.motivoForaDaLista).toBe('coberto-por-grupo');
  });

  it('sem lead time NUNCA e candidato: Q <= 0 com AN nulo e programacao, ou codigo pendente de cadastro com Q <= 0', () => {
    // O relatorio os coloca em "sem consumo" (programacao > 0), mas sem lead time o AN do motor nao existe.
    expect(relatorio.semConsumo.itens.map((i) => i.productId)).toEqual(expect.arrayContaining([16, 17]));
    expect(demandaDoHorizonte(linhas.find((l) => l.linha === 16) as LinhaParaRelatorio)).toBe(30);
    expect(doProduto(16)).toBeNull();
    expect(doProduto(17)).toBeNull();
    // Nenhum candidato, em nenhuma combinacao, chega sem o AN real.
    for (const c of resultado.candidatos) expect(typeof c.anMotorKg).toBe('number');
  });

  it('exclui e conta: sem cadastro, sem fonte, sem vinculo no catalogo e sem lead time', () => {
    for (const id of [9, 12, 13, 16, 17]) expect(doProduto(id)).toBeNull();
    expect(resultado.excluidos).toEqual(
      expect.arrayContaining([
        { motivo: 'sem-cadastro', fonte: 'FONTE A' },
        { motivo: 'sem-fonte', fonte: '' },
        { motivo: 'sem-vinculo-catalogo', fonte: 'FONTE A' },
        { motivo: 'sem-lead-time', fonte: 'FONTE B' },
      ]),
    );
    // sem-cadastro, sem-fonte, sem-vinculo-catalogo e 3 x sem-lead-time (12, 16 e 17).
    expect(resultado.excluidos).toHaveLength(6);
    expect(resultado.excluidos.filter((e) => e.motivo === 'sem-lead-time')).toHaveLength(3);
  });

  it('o mesmo produto conta uma vez em excluidos (linha do grupo e membro coberto)', () => {
    const semCatalogoDe11 = new Set([...comCatalogo].filter((id) => id !== 11));
    const dupla = montarCandidatosCotacao(q, relatorio, {
      grupos: [{ ...grupos[0], principalProductId: 11 }],
      produtosComVinculoCatalogo: semCatalogoDe11,
    });
    // Baseline: o produto 9 (sem vinculo) + o produto 11 UMA vez, apesar de aparecer nos dois laços.
    expect(dupla.excluidos.filter((e) => e.motivo === 'sem-vinculo-catalogo')).toHaveLength(2);
    expect(candidatoDoProduto(dupla, 11)).toBeNull();
  });

  it('nao toca o relatorio: a mesma entrada gera o mesmo relatorio', () => {
    expect(montarRelatorioCompras(q, [], { sobDemanda, grupos })).toEqual(relatorio);
  });
});

describe('agruparPorFonte', () => {
  it('sem fonte: agrupado por fonte (ordem alfabetica) e sem campos internos', () => {
    const r = agruparPorFonte(resultado, null);
    expect(r.fonte).toBeNull();
    expect(r.fontes.map((f) => f.fonte)).toEqual(['FONTE A', 'fonte b']);
    const a = r.fontes[0].itens;
    expect(a.map((i) => i.productId)).toEqual([10, 2, 11, 3, 4]);
    expect(a[0]).not.toHaveProperty('anMotorKg');
    expect(a[0]).not.toHaveProperty('fonteChave');
    expect(r.excluidos).toEqual([
      { motivo: 'sem-cadastro', quantidade: 1 },
      { motivo: 'sem-fonte', quantidade: 1 },
      { motivo: 'sem-vinculo-catalogo', quantidade: 1 },
      { motivo: 'sem-lead-time', quantidade: 3 },
    ]);
  });

  it('com fonte: so os itens e os excluidos dela, sem diferenciar maiusculas', () => {
    const r = agruparPorFonte(resultado, 'FONTE B');
    expect(r.fontes).toHaveLength(1);
    expect(r.fontes[0].itens.map((i) => i.productId)).toEqual([15]);
    expect(r.excluidos).toEqual([{ motivo: 'sem-lead-time', quantidade: 1 }]);
  });

  it('fonte sem candidatos aparece com a lista vazia', () => {
    const r = agruparPorFonte({ candidatos: [], excluidos: [], analiseSemCotacao: [] }, 'FONTE Z');
    expect(r).toEqual({
      fonte: 'FONTE Z',
      fontes: [{ fonte: 'FONTE Z', itens: [] }],
      excluidos: [],
      analiseSemCotacao: [],
    });
  });

  it('analiseSemCotacao segue a fonte pedida (sem diferenciar maiusculas)', () => {
    const base = { candidatos: [], excluidos: [] };
    const r = {
      ...base,
      analiseSemCotacao: [
        { productId: 1, item: 'A', codigos: ['C1'], fonte: 'FONTE A', motivo: 'quantidade-zero' as const },
        { productId: 2, item: 'B', codigos: ['C2'], fonte: 'fonte b', motivo: 'sem-vinculo-catalogo' as const },
      ],
    };
    expect(agruparPorFonte(r, null).analiseSemCotacao.map((a) => a.productId)).toEqual([1, 2]);
    expect(agruparPorFonte(r, 'FONTE B').analiseSemCotacao.map((a) => a.productId)).toEqual([2]);
  });
});

// Analise forecast gravada (decisao do Painel) em item FORA da lista: vira candidato sem demanda ou sem lead time, nos limites
// de fonte e vinculo (P4) e de quantidade > 0 (P5). Tudo sintetico.
describe('montarCandidatosCotacao com analise gravada', () => {
  const SEM_DEMANDA = { Q: 0, AG: 0, projecao: [100, 100, 100, 100, 100, 100] };
  const linhasAnalise: LinhaParaRelatorio[] = [
    linha({ linha: 3, productId: 1, item: 'NA LISTA', fonte: 'FONTE A' }),
    linha({ linha: 20, productId: 20, item: 'PARADO SEM DEMANDA', fonte: 'FONTE A', U: 100, AN: 100, ...SEM_DEMANDA }),
    linha({
      linha: 21,
      productId: 21,
      item: 'PARADO SEM LEAD TIME',
      fonte: 'FONTE A',
      U: 100,
      AN: null,
      AQ: null,
      ...SEM_DEMANDA,
    }),
    linha({ linha: 22, productId: 22, item: 'PARADO SEM FONTE', fonte: '', U: 100, AN: 100, ...SEM_DEMANDA }),
    linha({ linha: 23, productId: 23, item: 'PARADO SEM VINCULO', fonte: 'FONTE A', U: 100, AN: 100, ...SEM_DEMANDA }),
    // Grupo 40 (principal 40, membro 41): a linha do grupo entra na lista; o membro e comprado pela linha do grupo.
    linha({ linha: 40, productId: 40, item: 'PRINCIPAL EM LISTA', fonte: 'FONTE A' }),
    linha({ linha: 41, productId: 41, item: 'MEMBRO COMPRADO PELO GRUPO', fonte: 'FONTE A' }),
  ];
  const gruposAnalise: GrupoDeEquivalencia[] = [
    { id: 7, nome: 'GRUPO NA LISTA', principalProductId: 40, productIds: [40, 41] },
  ];
  const vinculos = new Set([1, 20, 21, 22, 40, 41]);
  const q2 = quinzena(linhasAnalise);
  const relatorio2 = montarRelatorioCompras(q2, [], { grupos: gruposAnalise });
  const rodar = (analise?: ReadonlyMap<number, number>) =>
    montarCandidatosCotacao(q2, relatorio2, {
      grupos: gruposAnalise,
      produtosComVinculoCatalogo: vinculos,
      ...(analise ? { analise } : {}),
    });

  it('sem demanda + analise > 0: vira candidato com o AN do motor', () => {
    const r = rodar(new Map([[20, 25]]));
    expect(candidatoDoProduto(r, 20)).toMatchObject({
      productId: 20,
      item: 'PARADO SEM DEMANDA',
      fonte: 'FONTE A',
      motivoForaDaLista: 'sem-demanda-com-analise',
      demandaKg: 0,
      quantidadeSugeridaKg: null,
      anMotorKg: 100,
    });
    expect(r.analiseSemCotacao).toEqual([]);
  });

  it('AN nulo (sem lead time) + analise > 0: candidato com anMotorKg 0', () => {
    const r = rodar(new Map([[21, 25]]));
    expect(candidatoDoProduto(r, 21)).toMatchObject({
      motivoForaDaLista: 'sem-demanda-com-analise',
      demandaKg: 0,
      anMotorKg: 0,
    });
    expect(r.excluidos.filter((e) => e.motivo === 'sem-lead-time')).toHaveLength(0);
  });

  it('sem demanda + analise 0: nao e candidato e sai como quantidade-zero', () => {
    const r = rodar(new Map([[20, 0]]));
    expect(candidatoDoProduto(r, 20)).toBeNull();
    expect(r.analiseSemCotacao).toEqual([
      { productId: 20, item: 'PARADO SEM DEMANDA', codigos: ['C0020'], fonte: 'FONTE A', motivo: 'quantidade-zero' },
    ]);
  });

  it('sem fonte + analise: nao e candidato e sai como sem-fonte', () => {
    const r = rodar(new Map([[22, 25]]));
    expect(candidatoDoProduto(r, 22)).toBeNull();
    expect(r.analiseSemCotacao).toEqual([expect.objectContaining({ productId: 22, fonte: '', motivo: 'sem-fonte' })]);
    // Sem demanda: a recusa sai so em analiseSemCotacao, nao infla a contagem de excluidos.
    expect(r.excluidos).toEqual([]);
  });

  it('sem vinculo no catalogo + analise: nao e candidato e sai como sem-vinculo-catalogo', () => {
    const r = rodar(new Map([[23, 25]]));
    expect(candidatoDoProduto(r, 23)).toBeNull();
    expect(r.analiseSemCotacao).toEqual([expect.objectContaining({ productId: 23, motivo: 'sem-vinculo-catalogo' })]);
    expect(r.excluidos).toEqual([]);
  });

  it('membro de grupo comprado pela linha do grupo + analise: sai como membro-de-grupo', () => {
    const r = rodar(new Map([[41, 25]]));
    expect(candidatoDoProduto(r, 41)).toBeNull();
    expect(r.analiseSemCotacao).toEqual([expect.objectContaining({ productId: 41, motivo: 'membro-de-grupo' })]);
  });

  it('item da lista de compra com analise: nem candidato nem analiseSemCotacao', () => {
    const r = rodar(new Map([[1, 40]]));
    expect(candidatoDoProduto(r, 1)).toBeNull();
    expect(r.analiseSemCotacao).toEqual([]);
  });

  it('produto sem linha na quinzena e ignorado', () => {
    expect(rodar(new Map([[999, 10]])).analiseSemCotacao).toEqual([]);
  });

  it('sem analise (ausente ou vazia): mesmo resultado de antes, com analiseSemCotacao vazia', () => {
    const semOpcao = rodar();
    expect(rodar(new Map())).toEqual(semOpcao);
    expect(semOpcao.analiseSemCotacao).toEqual([]);
    expect(semOpcao.candidatos.map((c) => c.productId)).not.toContain(20);
    // Fixture principal: a analise de itens que ja sao candidatos por demanda nao muda o motivo.
    const comAnalise = montarCandidatosCotacao(q, relatorio, {
      grupos,
      produtosComVinculoCatalogo: comCatalogo,
      analise: new Map([[2, 10]]),
    });
    expect(candidatoDoProduto(comAnalise, 2)).toEqual(doProduto(2));
    expect(resultado.analiseSemCotacao).toEqual([]);
  });
});
