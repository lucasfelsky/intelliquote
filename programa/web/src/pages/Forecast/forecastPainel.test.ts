import { describe, expect, it } from 'vitest';
import type { ForecastLinha, ForecastMonths, ForecastSnapshotDetail, ForecastStatus } from '@/services/forecast';
import {
  alertaProjecao,
  casaBusca,
  colunasDoPainel,
  COLUNAS_DO_CALCULO,
  COLUNAS_INFORMATIVAS,
  NOME_COLUNA_PLANILHA,
  colunasDaGrade,
  contabil,
  contabil1,
  contarPorFiltro,
  d1,
  dataBr,
  descreverDivergencia,
  dMmm,
  FILTROS,
  inteiroBr,
  kgBr,
  mediaAjustadaDoPainel,
  mesAbrevDoAnoMes,
  mesesDaJanelaDeVendas,
  mesesDaProjecao,
  nomeDoMes,
  normalizarBusca,
  passosDaMemoria,
  regraALDoPainel,
  risco,
  textoAA,
  textoDoSelo,
  vendaAcimaDaMedia,
} from './forecastPainel';

// Dados 100% sinteticos.
function linha(over: Partial<ForecastLinha> = {}): ForecastLinha {
  return {
    linha: 3,
    O: 100,
    P: 50,
    Q: 100,
    R: 90,
    S: 80,
    T: 10,
    U: 500,
    chegadas: [0, 0, 0, 0, 0],
    AA: 5,
    programacoes: [0, 0, 0, 0],
    AG: 100,
    projecao: [400, 300, 200, 100, 50, 20],
    AN: 200,
    AQ: 30,
    AP: '2026-11-20',
    AR: 0,
    AS: 0,
    item: 'PRODUTO A',
    codigos: ['C0001', 'C0002'],
    fonte: 'FONTE 1',
    status: 'nao',
    analiseForecast: null,
    productId: null,
    n: 1,
    historico: [10, 20, 30, 40, 50],
    obs: '',
    precoFixo: false,
    ...over,
  };
}

const MONTHS: ForecastMonths = {
  consumo: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7 (ATUAL)'],
  chegada: ['B1', 'B2', 'B3', 'B4', 'B5'],
  programacao: ['C1', 'C2', 'C3', 'C4'],
};

const IDS_PADRAO = [
  'h3', 'h4', 'O', 'P', 'Q', 'R', 'T', 'U',
  'V', 'W', 'X', 'Y', 'Z', 'AA',
  'AC', 'AD', 'AE', 'AF',
  'AN', 'analiseForecast', 'AP', 'precoFixo', 'fonte', 'obs',
];

describe('formatos', () => {
  it('contabil: inteiro pt-BR, zero e nulo viram "-"', () => {
    expect(contabil(null)).toBe('-');
    expect(contabil(0)).toBe('-');
    expect(contabil(0.4)).toBe('-');
    expect(contabil(-0.4)).toBe('-');
    expect(contabil(1468.3)).toBe('1.468');
    expect(contabil(-1522.2)).toBe('-1.522');
  });

  it('contabil1: 1 casa pt-BR, zero e nulo viram "-"', () => {
    expect(contabil1(null)).toBe('-');
    expect(contabil1(0)).toBe('-');
    expect(contabil1(-1522.2)).toBe('-1.522,2');
    expect(contabil1(12.34)).toBe('12,3');
  });

  it('d1: 1 casa com virgula, sem milhar; nulo = #N/D', () => {
    expect(d1(null)).toBe('#N/D');
    expect(d1(1468.3)).toBe('1468,3');
    expect(d1(0)).toBe('0,0');
    expect(d1(-5.25)).toBe('-5,3');
  });

  it('kgBr mostra ate 3 casas pt-BR e "—" para ausente', () => {
    expect(kgBr(0.5)).toBe('0,5');
    expect(kgBr(2.125)).toBe('2,125');
    expect(kgBr(1250.5)).toBe('1.250,5');
    expect(kgBr(25)).toBe('25');
    expect(kgBr(null)).toBe('—');
  });

  it('inteiroBr usa o sinal tipografico e "—" para ausente', () => {
    expect(inteiroBr(-1234.4)).toBe('−1.234');
    expect(inteiroBr(0)).toBe('0');
    expect(inteiroBr(undefined)).toBe('—');
  });

  it('datas saem do texto, sem fuso', () => {
    expect(dMmm('2027-01-19')).toBe('19-jan');
    expect(dMmm(null)).toBe('#N/D');
    expect(dataBr('2026-10-15')).toBe('15/10/2026');
    expect(dataBr('2026-10-15T00:00:00.000Z')).toBe('15/10/2026');
    expect(dataBr(null)).toBe('#N/D');
    expect(dataBr('lixo')).toBe('#N/D');
  });

  it('textoAA: numero em 1 casa, texto como veio', () => {
    expect(textoAA(5)).toBe('5,0');
    expect(textoAA('0')).toBe('0');
  });
});

describe('meses', () => {
  it('mesesDaProjecao: 6 rotulos mmm/aaaa e virada de ano', () => {
    expect(mesesDaProjecao('2026-10-15')).toEqual(['out/2026', 'nov/2026', 'dez/2026', 'jan/2027', 'fev/2027', 'mar/2027']);
    expect(mesesDaProjecao('2026-12-01')).toEqual(['dez/2026', 'jan/2027', 'fev/2027', 'mar/2027', 'abr/2027', 'mai/2027']);
  });

  it('mesAbrevDoAnoMes: AAAA-MM -> mmm/aaaa; invalido = travessao', () => {
    expect(mesAbrevDoAnoMes('2026-10')).toBe('out/2026');
    expect(mesAbrevDoAnoMes('2027-02')).toBe('fev/2027');
    expect(mesAbrevDoAnoMes('2026-13')).toBe('—');
    expect(mesAbrevDoAnoMes('lixo')).toBe('—');
  });

  it('nomeDoMes: por extenso, com deslocamento', () => {
    expect(nomeDoMes('2026-10-15', 0)).toBe('outubro');
    expect(nomeDoMes('2026-10-15', 3)).toBe('janeiro');
    expect(nomeDoMes('2026-11-15', 4)).toBe('março');
    expect(nomeDoMes('lixo', 0)).toBe('');
  });
});

describe('colunasDoPainel', () => {
  it('lista exata do painel (sem as ocultas) e nenhuma coluna proibida', () => {
    const ids = colunasDoPainel(MONTHS, { ocultas: false }).map((c) => c.id);
    expect(ids).toEqual(IDS_PADRAO);
    for (const proibida of ['AG', 'AH', 'AI', 'AJ', 'AK', 'AL', 'AM', 'AQ', 'AR', 'AS']) {
      expect(ids).not.toContain(proibida);
    }
  });

  it('com ocultas: EMB.1-7 logo no inicio e os 3 meses mais antigos antes do 4o', () => {
    const colunas = colunasDoPainel(MONTHS, { ocultas: true });
    expect(colunas.map((c) => c.id)).toEqual(['cod', 'h0', 'h1', 'h2', ...IDS_PADRAO]);
    expect(colunas[0]?.rotulo).toBe('EMB.1–7');
  });

  it('a coluna S (ANUAL / MED.) nao aparece na visualizacao, nem com ocultas', () => {
    for (const ocultas of [false, true]) {
      const colunas = colunasDoPainel(MONTHS, { ocultas });
      expect(colunas.map((c) => c.id)).not.toContain('S');
      expect(colunas.map((c) => c.grupo)).not.toContain('anual');
      expect(colunas.map((c) => c.colunaPlanilha)).not.toContain('S');
    }
    expect(colunasDaGrade().has('S')).toBe(false);
    expect(COLUNAS_INFORMATIVAS).toContain('S');
    expect(NOME_COLUNA_PLANILHA.S).toBe('Média anual');
  });

  it('rotulos dos meses vem de months (nunca fixos)', () => {
    const colunas = colunasDoPainel(MONTHS, { ocultas: true });
    const rotulo = (id: string) => colunas.find((c) => c.id === id)?.rotulo;
    expect(['h0', 'h1', 'h2', 'h3', 'h4', 'O', 'P'].map(rotulo)).toEqual(MONTHS.consumo);
    expect(['V', 'W', 'X', 'Y', 'Z'].map(rotulo)).toEqual(MONTHS.chegada);
    expect(['AC', 'AD', 'AE', 'AF'].map(rotulo)).toEqual(MONTHS.programacao);
  });

  it('textos das celulas seguem os formatos da planilha', () => {
    const colunas = colunasDoPainel(MONTHS, { ocultas: true });
    const texto = (id: string, l: ForecastLinha) => colunas.find((c) => c.id === id)?.texto(l);
    const l = linha({
      historico: [1, 2, 3, 1468, 0],
      Q: 1468.3,
      AN: -1522.2,
      AP: null,
      AA: '0',
      precoFixo: true,
      obs: 'Obs. de teste',
    });
    expect(texto('cod', l)).toBe('C0001 · C0002');
    expect(texto('h3', l)).toBe('1.468');
    expect(texto('h4', l)).toBe('-');
    expect(texto('Q', l)).toBe('1468,3');
    expect(texto('AN', l)).toBe('-1.522,2');
    expect(texto('AN', linha({ AN: null }))).toBe('#N/D');
    expect(texto('AP', l)).toBe('#N/D');
    expect(texto('AA', l)).toBe('0');
    expect(texto('precoFixo', l)).toBe('Fixo');
    expect(texto('precoFixo', linha({ precoFixo: false }))).toBe('');
    expect(texto('obs', l)).toBe('Obs. de teste');
  });

  it('backend antigo (sem historico/obs/precoFixo) nao quebra', () => {
    const semNovos = linha();
    delete semNovos.historico;
    delete semNovos.obs;
    delete semNovos.precoFixo;
    delete semNovos.n;
    const colunas = colunasDoPainel(MONTHS, { ocultas: true });
    const textos = colunas.map((c) => c.texto(semNovos));
    expect(textos.every((t) => typeof t === 'string')).toBe(true);
    expect(colunas.find((c) => c.id === 'h3')?.texto(semNovos)).toBe('-');
    expect(colunas.find((c) => c.id === 'obs')?.texto(semNovos)).toBe('');
  });

  it('alertas de celula: P > Q e DEMANDA <= 0', () => {
    const colunas = colunasDoPainel(MONTHS, { ocultas: false });
    const col = (id: string) => colunas.find((c) => c.id === id);
    expect(col('P')?.classe?.(linha({ P: 101, Q: 100 }))).toBe('fc-cell--acima-media');
    expect(col('P')?.classe?.(linha({ P: 100, Q: 100 }))).toBe('');
    expect(col('AN')?.destaque?.(linha({ AN: 0 }))).toBe('fc-pill--falta');
    expect(col('AN')?.destaque?.(linha({ AN: -3 }))).toBe('fc-pill--falta');
    expect(col('AN')?.destaque?.(linha({ AN: 1 }))).toBe('');
    expect(col('AN')?.destaque?.(linha({ AN: null }))).toBe('');
  });

  it('colunaPlanilha so nas colunas que o motor calcula', () => {
    const colunas = colunasDoPainel(MONTHS, { ocultas: true });
    const comLetra = colunas.filter((c) => c.colunaPlanilha).map((c) => c.colunaPlanilha);
    expect(comLetra).toEqual(['O', 'P', 'Q', 'R', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', 'AA', 'AC', 'AD', 'AE', 'AF', 'AN']);
  });
});

describe('vendaAcimaDaMedia e alertaProjecao', () => {
  it('vendaAcimaDaMedia: P > Q estrito', () => {
    expect(vendaAcimaDaMedia({ P: 11, Q: 10 })).toBe(true);
    expect(vendaAcimaDaMedia({ P: 10, Q: 10 })).toBe(false);
  });

  it('alertaProjecao: < Q falta, < 3Q atencao, regra exata sem guarda de Q > 0', () => {
    expect(alertaProjecao(99, 100)).toBe('falta');
    expect(alertaProjecao(100, 100)).toBe('atencao');
    expect(alertaProjecao(299, 100)).toBe('atencao');
    expect(alertaProjecao(300, 100)).toBeNull();
    expect(alertaProjecao(-1, 0)).toBe('falta');
    expect(alertaProjecao(0, 0)).toBeNull();
  });
});

describe('filtros e busca', () => {
  const linhas = [
    linha({ linha: 1, AN: -5, Q: 10, projecao: [5, 5, 5, 5, 5, 5], status: 'nao' }),
    linha({ linha: 2, AN: 0, Q: 0, projecao: [-1, -1, 5, 5, 5, 5], status: 'cotando' }),
    linha({ linha: 3, AN: null, Q: 10, projecao: [5, 5, 5, -2, 5, 5], status: 'po' }),
    linha({ linha: 4, AN: 40, Q: 10, projecao: [5, 5, 5, 5, -2, -2], status: 'nao' }),
  ];

  it('contagens sobre a quinzena inteira (Q = 0 fica fora de "Demanda <= 0" e de "Falta ate")', () => {
    expect(contarPorFiltro(linhas)).toEqual({ todos: 4, demanda: 1, falta: 1, andamento: 2 });
  });

  it('"Em andamento" usa o status efetivo quando informado, senao o congelado', () => {
    const andamento = FILTROS.find((f) => f.id === 'andamento')!;
    expect(andamento.teste(linha({ status: 'nao' }), 'cotando')).toBe(true);
    expect(andamento.teste(linha({ status: 'cotando' }), 'nao')).toBe(false);
    expect(andamento.teste(linha({ status: 'cotando' }))).toBe(true);
    expect(andamento.teste(linha({ status: 'nao' }))).toBe(false);
  });

  it('contarPorFiltro com statusDe muda so "Em andamento"; sem statusDe segue o congelado (indice nao vira status)', () => {
    const efetivo = new Map<number, ForecastStatus>([[1, 'cotando'], [2, 'nao'], [3, 'po'], [4, 'nao']]);
    const statusDe = (l: ForecastLinha) => efetivo.get(l.linha) ?? l.status;
    expect(contarPorFiltro(linhas, statusDe)).toEqual({ todos: 4, demanda: 1, falta: 1, andamento: 2 });
    const todosAndamento = contarPorFiltro(linhas, () => 'cotando');
    expect(todosAndamento).toEqual({ todos: 4, demanda: 1, falta: 1, andamento: 4 });
    const nenhum = contarPorFiltro(linhas, () => 'nao');
    expect(nenhum).toEqual({ todos: 4, demanda: 1, falta: 1, andamento: 0 });
    expect(contarPorFiltro(linhas)).toEqual({ todos: 4, demanda: 1, falta: 1, andamento: 2 });
  });

  it('"Demanda <= 0" segue a regra do relatorio: sem consumo so entra com demanda negativa', () => {
    const demanda = FILTROS.find((f) => f.id === 'demanda')!;
    expect(demanda.teste(linha({ AN: 0, Q: 0 }))).toBe(false);
    expect(demanda.teste(linha({ AN: -3, Q: 0 }))).toBe(true);
    expect(demanda.teste(linha({ AN: 0, Q: 10 }))).toBe(true);
    expect(demanda.teste(linha({ AN: 5, Q: 10 }))).toBe(false);
    expect(demanda.teste(linha({ AN: null, Q: 10 }))).toBe(false);
    expect(contarPorFiltro([linha({ AN: -3, Q: 0 }), linha({ AN: 0, Q: 0 })]).demanda).toBe(1);
  });

  it('rotulo do filtro de falta acompanha o mes da base', () => {
    const falta = FILTROS.find((f) => f.id === 'falta');
    expect(falta?.rotulo('2026-10-15')).toBe('Falta até janeiro');
    expect(falta?.rotulo('2026-11-02')).toBe('Falta até fevereiro');
  });

  it('busca sem acento e sem caixa por item, codigo e fonte', () => {
    const l = linha({ item: 'Produto Ácido', codigos: ['C0099', ''], fonte: 'Fonte Çá' });
    expect(normalizarBusca('  Áçaí ')).toBe('ACAI');
    expect(casaBusca(l, 'acido')).toBe(true);
    expect(casaBusca(l, 'ÁCIDO')).toBe(true);
    expect(casaBusca(l, 'c0099')).toBe(true);
    expect(casaBusca(l, 'fonte ca')).toBe(true);
    expect(casaBusca(l, 'inexistente')).toBe(false);
    expect(casaBusca(l, '   ')).toBe(true);
  });
});

describe('risco', () => {
  it('sem falta: ok ate o ultimo mes da projecao', () => {
    expect(risco(linha(), '2026-10-15')).toEqual({ tom: 'ok', texto: 'Sem falta projetada até mar/2027.' });
  });

  it('com falta e sem AP: aviso (nao afirma "sem falta")', () => {
    const r = risco(linha({ projecao: [10, 5, -1, -2, -3, -4], AP: null }), '2026-10-15');
    expect(r.tom).toBe('aviso');
    expect(r.texto).toBe('Falta em dez/2026. Fonte sem lead time: não dá para saber se uma PO nova chega a tempo.');
  });

  it('falta antes da chegada: erro', () => {
    const r = risco(linha({ projecao: [10, -1, -2, -3, -4, -5], AP: '2027-01-19' }), '2026-10-15');
    expect(r).toEqual({ tom: 'erro', texto: 'Falta em nov/2026, antes de uma compra nova chegar (19/01/2027).' });
  });

  it('falta no mes da chegada ou depois: aviso "a tempo"', () => {
    const r = risco(linha({ projecao: [10, 5, 3, -3, -4, -5], AP: '2026-12-10' }), '2026-10-15');
    expect(r).toEqual({ tom: 'aviso', texto: 'Falta em jan/2027. Uma PO feita hoje chega em 10/12/2026, a tempo.' });
  });
});

describe('textoDoSelo', () => {
  const conf = (over: object = {}) => ({
    celulas: 1540,
    batem: 1540,
    porColuna: {},
    totalDivergencias: 0,
    divergencias: [],
    ...over,
  });
  const detail = (over: Partial<Pick<ForecastSnapshotDetail, 'conferencia' | 'half'>>) => ({
    conferencia: conf(),
    half: 2,
    ...over,
  });

  it('dbcorp (sem conferencia)', () => {
    const selo = textoDoSelo(detail({ conferencia: null }));
    expect(selo.tom).toBe('neutro');
    expect(selo.titulo).toBe('Quinzena gerada dos relatórios DBCorp — sem planilha para conferir.');
  });

  it('planilha identica', () => {
    expect(textoDoSelo(detail({}))).toEqual({
      tom: 'ok',
      titulo: 'Cálculo idêntico ao da planilha',
      detalhe: '1.540 de 1.540 células batem',
    });
  });

  it('planilha divergente, com e sem "primeiras N"', () => {
    const sem = textoDoSelo(
      detail({ conferencia: conf({ batem: 1538, totalDivergencias: 2, divergencias: [{}, {}] }) }),
    );
    expect(sem.tom).toBe('erro');
    expect(sem.titulo).toBe('Há diferenças com a planilha');
    expect(sem.detalhe).toBe('1.538 de 1.540 células batem · 2 divergem');

    const divergencias = Array.from({ length: 50 }, () => ({}));
    const com = textoDoSelo(
      detail({ conferencia: conf({ batem: 1440, totalDivergencias: 100, divergencias }) }),
    );
    expect(com.detalhe).toBe('1.440 de 1.540 células batem · 100 divergem');
    expect(com.colunas).toBeUndefined();
  });

  describe('selo por coluna', () => {
    const COLUNAS_28 = [
      'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', 'AA', 'AC', 'AD', 'AE', 'AF', 'AG',
      'AH', 'AI', 'AJ', 'AK', 'AL', 'AM', 'AN', 'AQ', 'AR', 'AS',
    ];
    // 28 colunas conferidas com 338 celulas cada (9.464 no total, como a quinzena 10-2).
    const confColunas = (divergentes: Record<string, number>, devolvidas = 50, semColunas: string[] = [], em?: string) => {
      const porColuna = Object.fromEntries(
        COLUNAS_28.filter((c) => !semColunas.includes(c)).map((c) => [c, { celulas: 338, batem: 338 - (divergentes[c] ?? 0) }]),
      );
      const total = Object.values(divergentes).reduce((a, b) => a + b, 0);
      const primeira = Object.keys(divergentes)[0] ?? 'AS';
      return conf({
        celulas: 338 * (28 - semColunas.length),
        batem: 338 * (28 - semColunas.length) - total,
        porColuna,
        totalDivergencias: total,
        divergencias: Array.from({ length: Math.min(devolvidas, total) }, () => ({ coluna: em ?? primeira })),
      });
    };
    const TEXTO_INFORMATIVA =
      'Só colunas informativas divergem: a demanda, a projeção e o relatório de compras não usam esses valores, e as colunas do cálculo batem com a planilha.';

    it('divergencia so em AS (clientes ativos): aviso, nomeia a coluna e diz que esta fora da grade', () => {
      const selo = textoDoSelo(detail({ conferencia: confColunas({ AS: 97 }) }));
      expect(selo.tom).toBe('aviso');
      expect(selo.titulo).toBe('Diferenças só em colunas informativas');
      expect(selo.detalhe).toBe('9.367 de 9.464 células batem · 97 divergem');
      expect(selo.colunas).toEqual(['97 em Clientes ativos 3m (col. AS) — coluna fora da grade']);
      expect(selo.informativa).toBe(TEXTO_INFORMATIVA);
    });

    it('divergencia so em S (media anual): aviso, coluna fora da grade (S saiu da visualizacao)', () => {
      const selo = textoDoSelo(detail({ conferencia: confColunas({ S: 4 }) }));
      expect(selo.tom).toBe('aviso');
      expect(selo.colunas).toEqual(['4 em Média anual (col. S) — coluna fora da grade']);
      expect(selo.informativa).toBe(TEXTO_INFORMATIVA);
    });

    it('divergencia em coluna do calculo junto: erro, sem a frase informativa, por quantidade e com a nota da grade', () => {
      const selo = textoDoSelo(detail({ conferencia: confColunas({ AS: 97, AN: 3 }, 50, [], 'AN') }));
      expect(selo.tom).toBe('erro');
      expect(selo.titulo).toBe('Há diferenças com a planilha');
      expect(selo.informativa).toBeUndefined();
      expect(selo.colunas).toEqual([
        '97 em Clientes ativos 3m (col. AS) — coluna fora da grade',
        '3 em Demanda (col. AN) — marcadas na grade',
        // as 50 devolvidas sao de AN (coluna da grade) e o total passa de 50
        'Na grade aparecem só as primeiras 50 divergências.',
      ]);
    });

    it('sem a prova de que as colunas do calculo foram conferidas, nao afirma "informativa"', () => {
      const selo = textoDoSelo(detail({ conferencia: confColunas({ AS: 97 }, 50, ['AG']) }));
      expect(selo.tom).toBe('erro');
      expect(selo.informativa).toBeUndefined();
      expect(selo.titulo).toBe('Há diferenças com a planilha');
      expect(selo.colunas).toEqual(['97 em Clientes ativos 3m (col. AS) — coluna fora da grade']);
    });

    it('comGrade: false (resumo da importacao) nao fala de grade', () => {
      const selo = textoDoSelo(detail({ conferencia: confColunas({ AS: 97, AN: 3 }) }), { comGrade: false });
      expect(selo.colunas).toEqual(['97 em Clientes ativos 3m (col. AS)', '3 em Demanda (col. AN)']);
      expect(selo.detalhe).toBe('9.364 de 9.464 células batem · 100 divergem');
    });

    it('1a quinzena so em AS: mantem titulo e nota da regra e acrescenta a frase informativa', () => {
      const selo = textoDoSelo(detail({ half: 1, conferencia: confColunas({ AS: 97 }) }));
      expect(selo.tom).toBe('aviso');
      expect(selo.titulo).toBe('Conferência motor × planilha (regra da planilha, 2ª quinzena)');
      expect(selo.nota).toBe(
        'Nesta 1ª quinzena o consumo do mês (AG) usa a média trimestral; a conferência usa a regra da planilha.',
      );
      expect(selo.informativa).toBe(TEXTO_INFORMATIVA);
    });

    it('empate de quantidade segue a ordem da planilha (Z antes de AA, AR antes de AS)', () => {
      const selo = textoDoSelo(detail({ conferencia: confColunas({ AS: 5, AA: 5, AR: 5, Z: 5 }) }));
      expect(selo.colunas?.map((c) => c.split(' em ')[1]?.split(' (')[0])).toEqual([
        'Chegadas',
        'Meses de estoque',
        'Margem',
        'Clientes ativos 3m',
      ]);
      expect(selo.tom).toBe('erro');
    });

    it('convive com a nota da regra AL (so quando ha chegada no 5o mes)', () => {
      const conferencia = confColunas({ AS: 97 });
      const com = textoDoSelo(detail({ conferencia }), { regraAL: { linhas: 2, mes: 'fev/2027' } });
      expect(com.informativa).toBe(TEXTO_INFORMATIVA);
      expect(com.notaRegra).toMatch(/^2 produtos têm chegada em fev\/2027:/);
      const sem = textoDoSelo(detail({ conferencia }), { regraAL: { linhas: 0, mes: 'fev/2027' } });
      expect(sem.informativa).toBe(TEXTO_INFORMATIVA);
      expect(sem.notaRegra).toBeUndefined();
    });

    it('colunasDaGrade e a particao das colunas conferidas', () => {
      expect([...colunasDaGrade()].sort()).toEqual(
        ['O', 'P', 'Q', 'R', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', 'AA', 'AC', 'AD', 'AE', 'AF', 'AN'].sort(),
      );
      const todas = [...COLUNAS_INFORMATIVAS, ...COLUNAS_DO_CALCULO].sort();
      expect(todas).toEqual([...COLUNAS_28].sort());
      expect(COLUNAS_INFORMATIVAS.filter((c) => (COLUNAS_DO_CALCULO as readonly string[]).includes(c))).toEqual([]);
      for (const c of COLUNAS_28) expect(NOME_COLUNA_PLANILHA[c], c).toBeTruthy();
    });
  });

  it('1a quinzena (half 1): rotulo da regra da planilha e nota; nunca "identico"', () => {
    const selo = textoDoSelo(detail({ half: 1 }));
    expect(selo.titulo).toBe('Conferência motor × planilha (regra da planilha, 2ª quinzena)');
    expect(selo.titulo).not.toMatch(/idêntico/);
    expect(selo.detalhe).toBe('1.540 de 1.540 células batem');
    expect(selo.nota).toBe(
      'Nesta 1ª quinzena o consumo do mês (AG) usa a média trimestral; a conferência usa a regra da planilha.',
    );
    const ruim = textoDoSelo(detail({ half: 1, conferencia: conf({ batem: 1500, totalDivergencias: 40, divergencias: [] }) }));
    expect(ruim.tom).toBe('erro');
    expect(ruim.nota).toBeDefined();
  });

  it('regra AL: nota so com conferencia e chegada no 5o mes; singular e plural', () => {
    const um = textoDoSelo(detail({}), { regraAL: { linhas: 1, mes: 'fev/2027' } });
    expect(um.notaRegra).toBe(
      '1 produto tem chegada em fev/2027: o painel e o relatório somam essa chegada na projeção de fev/2027 (colunas AL e AM), regra confirmada pelo Comex. A conferência acima usa a regra da planilha, que não soma.',
    );
    expect(um.titulo).toBe('Cálculo idêntico ao da planilha');
    const dois = textoDoSelo(detail({}), { regraAL: { linhas: 2, mes: 'fev/2027' } });
    expect(dois.notaRegra).toMatch(/^2 produtos têm chegada em fev\/2027:/);
    const meia = textoDoSelo(detail({ half: 1 }), { regraAL: { linhas: 2, mes: 'fev/2027' } });
    expect(meia.nota).toBeDefined();
    expect(meia.notaRegra).toBeDefined();

    expect(textoDoSelo(detail({}), { regraAL: { linhas: 0, mes: 'fev/2027' } })).toEqual({
      tom: 'ok',
      titulo: 'Cálculo idêntico ao da planilha',
      detalhe: '1.540 de 1.540 células batem',
    });
    const dbcorp = textoDoSelo(detail({ conferencia: null }), { regraAL: { linhas: 3, mes: 'fev/2027' } });
    expect(dbcorp.notaRegra).toBeUndefined();
  });

  it('regraALDoPainel conta linhas com chegada no 5o mes e rotula o mes da janela', () => {
    const com = (n: number) => linha({ chegadas: [0, 0, 0, 0, n] });
    expect(regraALDoPainel({ baseDate: '2026-10-15', linhas: [linha(), com(0)] })).toEqual({ linhas: 0, mes: 'fev/2027' });
    expect(regraALDoPainel({ baseDate: '2026-10-15', linhas: [linha(), com(50)] })).toEqual({ linhas: 1, mes: 'fev/2027' });
    expect(regraALDoPainel({ baseDate: '2026-10-15', linhas: [com(50), com(10), linha()] }).linhas).toBe(2);
    expect(regraALDoPainel({ baseDate: '2026-11-05', linhas: [com(50)] }).mes).toBe('mar/2027');
  });

  it('descreverDivergencia mostra planilha x motor', () => {
    expect(descreverDivergencia({ esperado: 12.5, calculado: null })).toBe('Planilha: 12,5 · motor: (vazio)');
    expect(descreverDivergencia({ esperado: '#N/D', calculado: 3 })).toBe('Planilha: #N/D · motor: 3');
  });
});

describe('passosDaMemoria', () => {
  it('6 passos com as contas da planilha (2a quinzena)', () => {
    const l = linha({
      historico: [0, 0, 0, 300, 600],
      O: 900,
      P: 120,
      Q: 600,
      AG: 600,
      U: 1000,
      chegadas: [100, 0, 0, 0, 0],
      programacoes: [50, 0, 0, 0],
      projecao: [450, 300, 100, -100, -300, -500],
      T: 20,
      AQ: 30,
      AN: -250,
    });
    const passos = passosDaMemoria(l, 2, '2026-10-15');
    expect(passos.map((p) => p.titulo)).toEqual([
      'Média trimestral',
      'Consumo do mês atual',
      'Final de outubro',
      'Meses seguintes',
      'Segurança',
      'Demanda',
    ]);
    expect(passos[0]?.conta).toBe('(300 + 600 + 900) ÷ 3');
    expect(passos[0]?.resultado).toBe('600,0');
    expect(passos[1]?.conta).toBe('maior entre a média (600,0) e a venda até o dia 15 (120)');
    expect(passos[2]?.conta).toBe('1.000 estoque + 100 chegadas − 50 programações − 600,0');
    expect(passos[2]?.resultado).toBe('450');
    expect(passos[2]?.tom).toBe('falta');
    expect(passos[3]?.meses?.map((m) => [m.rotulo, m.valor, m.tom])).toEqual([
      ['nov/2026', '300', 'falta'],
      ['dez/2026', '100', 'falta'],
      ['jan/2027', '−100', 'falta'],
      ['fev/2027', '−300', 'falta'],
      ['mar/2027', '−500', 'falta'],
    ]);
    expect(passos[4]?.conta).toBe('600,0 ÷ 30 × 30 dias de lead time');
    expect(passos[5]?.resultado).toBe('-250,0');
    expect(passos[5]?.tom).toBe('neg');
  });

  it('1a quinzena e fonte sem lead time mudam o texto', () => {
    const passos = passosDaMemoria(linha({ AQ: null, T: null, AN: null }), 1, '2026-10-15');
    expect(passos[1]?.conta).toBe('1ª quinzena: igual à média trimestral (100,0)');
    expect(passos[4]?.conta).toBe('fonte sem lead time cadastrado');
    expect(passos[4]?.resultado).toBe('#N/D');
    expect(passos[5]?.conta).toBe('fonte sem lead time: sem segurança, a demanda não é calculada');
    expect(passos[5]?.resultado).toBe('#N/D');
  });

  it('meses da projecao: ambar abaixo de 3x a media, sem alerta acima', () => {
    const passos = passosDaMemoria(linha({ Q: 100, projecao: [1000, 250, 300, 400, 50, 0] }), 2, '2026-10-15');
    expect(passos[2]?.tom).toBeNull();
    expect(passos[3]?.meses?.map((m) => m.tom)).toEqual(['atencao', null, null, 'falta', 'falta']);
  });
});

describe('meses atipicos (PR 6c)', () => {
  // Caso A sintetico: J..N = 300 300 300 300 2100 (N = ago/2026), O = 300; sem ago/2026 a media cai de 900 para 300.
  const MARCA = { anoMes: '2026-08', motivo: 'VENDA ATIPICA SINTETICA', indice: 4 };
  const atipica = (over: Partial<ForecastLinha> = {}) =>
    linha({
      historico: [300, 300, 300, 300, 2100],
      O: 300,
      P: 100,
      Q: 300,
      R: 300,
      AG: 300,
      mesesForaDaMedia: [MARCA],
      mediaAjustada: { meses: [4], Q: 900, R: 600, AG: 900, semMesValido: false },
      ...over,
    });

  it('mesesDaJanelaDeVendas: os 7 meses J..N, O e P', () => {
    expect(mesesDaJanelaDeVendas('2026-10-15')).toEqual([
      '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10',
    ]);
    expect(mesesDaJanelaDeVendas('2027-02-05')[0]).toBe('2026-08');
    expect(mesesDaJanelaDeVendas('lixo')).toEqual(['', '', '', '', '', '', '']);
  });

  it('passo da media trimestral: so os meses restantes entram na conta e a nota diz qual mes saiu', () => {
    const passos = passosDaMemoria(atipica(), 2, '2026-10-15');
    expect(passos[0]?.conta).toBe('(300 + 300) ÷ 2');
    expect(passos[0]?.resultado).toBe('300,0');
    expect(passos[0]?.nota).toBe('média usa 2 de 3 meses (excluído: ago/2026) · pela planilha seria 900,0');
    // AG: o maior entre a media e a venda do dia 15; a planilha daria 900,0 -> nota.
    expect(passos[1]?.conta).toBe('maior entre a média (300,0) e a venda até o dia 15 (100)');
    expect(passos[1]?.nota).toBe('pela planilha seria 900,0');
  });

  it('2 meses marcados: "excluídos" no plural e 1 mes restante', () => {
    const l = atipica({
      mediaAjustada: { meses: [3, 4], Q: 900, R: 600, AG: 900, semMesValido: false },
      Q: 300,
    });
    const nota = passosDaMemoria(l, 2, '2026-10-15')[0];
    expect(nota?.conta).toBe('(300) ÷ 1');
    expect(nota?.nota).toBe('média usa 1 de 3 meses (excluídos: jul/2026, ago/2026) · pela planilha seria 900,0');
  });

  it('os 3 meses marcados: a conta e a da planilha e a nota avisa que nao ha mes valido', () => {
    const l = atipica({
      Q: 900,
      mediaAjustada: { meses: [3, 4, 5], Q: 900, R: 600, AG: 900, semMesValido: true },
    });
    const passo = passosDaMemoria(l, 2, '2026-10-15')[0];
    expect(passo?.conta).toBe('(300 + 2.100 + 300) ÷ 3');
    expect(passo?.nota).toBe(
      'os 3 meses estão marcados como atípicos (jul/2026, ago/2026, set/2026): sem mês válido, a média usa os 3 meses, como a planilha',
    );
  });

  it('mes atual marcado: AG igual a media, com a nota da planilha; 1a quinzena mantem o texto', () => {
    const l = atipica({
      AG: 300,
      mediaAjustada: { meses: [4, 6], Q: 900, R: 600, AG: 900, semMesValido: false },
    });
    expect(passosDaMemoria(l, 2, '2026-10-15')[1]?.conta).toBe(
      'mês atual marcado como atípico: igual à média trimestral (300,0), sem a venda até o dia 15 (100)',
    );
    expect(passosDaMemoria(l, 1, '2026-10-15')[1]?.conta).toBe('1ª quinzena: igual à média trimestral (300,0)');
  });

  it('marca so em J/K/L: a conta da trimestral nao muda e nao ha nota', () => {
    const l = atipica({ mesesForaDaMedia: [{ ...MARCA, anoMes: '2026-04', indice: 0 }], mediaAjustada: { meses: [0], Q: 300, R: 600, AG: 300, semMesValido: false } });
    const passos = passosDaMemoria(l, 2, '2026-10-15');
    expect(passos[0]?.conta).toBe('(300 + 2.100 + 300) ÷ 3');
    expect(passos[0]?.nota).toBeUndefined();
    expect(passos[1]?.nota).toBeUndefined();
  });

  it('sem marca: passos identicos aos de antes (sem a chave nota)', () => {
    const passos = passosDaMemoria(linha(), 2, '2026-10-15');
    expect(passos.every((p) => !('nota' in p))).toBe(true);
  });

  it('colunas: celula do mes riscada (classe + title com o motivo), Q e R com asterisco e title da planilha', () => {
    const colunas = colunasDoPainel(MONTHS, { ocultas: true });
    const col = (id: string) => colunas.find((c) => c.id === id)!;
    const l = atipica();
    expect(col('h4').classe?.(l)).toBe('fc-cell--fora-media');
    expect(col('h4').titulo?.(l)).toBe('Venda atípica, fora da média: VENDA ATIPICA SINTETICA');
    expect(col('h3').classe?.(l)).toBe('');
    expect(col('h3').titulo?.(l)).toBeUndefined();
    expect(col('Q').texto(l)).toBe('300,0*');
    expect(col('R').texto(l)).toBe('300,0*');
    expect(col('Q').titulo?.(l)).toBe('Média sem meses atípicos (ago/2026) · pela planilha seria 900,0');
    expect(col('R').titulo?.(l)).toBe('Média sem meses atípicos (ago/2026) · pela planilha seria 600,0');
    // Sem marca: textos de antes, sem classe nem title.
    const sem = linha({ Q: 100, R: 90 });
    expect(col('Q').texto(sem)).toBe('100,0');
    expect(col('R').texto(sem)).toBe('90,0');
    expect(col('Q').titulo?.(sem)).toBeUndefined();
    expect(col('h4').classe?.(sem)).toBe('');
  });

  it('sem mes valido (os 3 meses da trimestral marcados): Q sem asterisco e so o aviso, sem "pela planilha seria"; R segue com asterisco', () => {
    const colunas = colunasDoPainel(MONTHS, { ocultas: true });
    const col = (id: string) => colunas.find((c) => c.id === id)!;
    const l = atipica({
      Q: 900,
      R: 600,
      mesesForaDaMedia: [3, 4, 5].map((indice) => ({ ...MARCA, anoMes: `2026-0${indice + 4}`, indice })),
      mediaAjustada: { meses: [3, 4, 5], Q: 900, R: 1200, AG: 900, semMesValido: true },
    });
    expect(col('Q').texto(l)).toBe('900,0');
    expect(col('Q').titulo?.(l)).toBe(
      'Sem mês válido: todos os meses da média estão marcados como atípicos, a média usa todos eles, como a planilha',
    );
    expect(col('Q').titulo?.(l)).not.toContain('pela planilha seria');
    // O semestre ainda tem J, K e L: R mudou e segue marcado com asterisco.
    expect(col('R').texto(l)).toBe('600,0*');
    expect(col('R').titulo?.(l)).toBe('Média sem meses atípicos (jul/2026, ago/2026, set/2026) · pela planilha seria 1200,0');
  });

  it('sem mes valido nos 6 meses da semestral: R tambem sem asterisco e so com o aviso', () => {
    const colunas = colunasDoPainel(MONTHS, { ocultas: true });
    const col = (id: string) => colunas.find((c) => c.id === id)!;
    const l = atipica({
      Q: 900,
      R: 1200,
      mesesForaDaMedia: [0, 1, 2, 3, 4, 5].map((indice) => ({ ...MARCA, anoMes: `2026-0${indice + 4}`, indice })),
      mediaAjustada: { meses: [0, 1, 2, 3, 4, 5], Q: 900, R: 1200, AG: 900, semMesValido: true },
    });
    expect(col('Q').texto(l)).toBe('900,0');
    expect(col('R').texto(l)).toBe('1200,0');
    expect(col('R').titulo?.(l)).toMatch(/^Sem mês válido/);
    expect(col('R').titulo?.(l)).not.toContain('pela planilha seria');
  });

  it('mes atual marcado risca o P (e mantem o destaque de P acima da media)', () => {
    const colunas = colunasDoPainel(MONTHS, { ocultas: false });
    const p = colunas.find((c) => c.id === 'P')!;
    const l = atipica({
      P: 5000,
      Q: 300,
      mesesForaDaMedia: [{ ...MARCA, anoMes: '2026-10', indice: 6 }],
      mediaAjustada: { meses: [6], Q: 300, R: 300, AG: 5000, semMesValido: false },
    });
    expect(p.classe?.(l)).toBe('fc-cell--acima-media fc-cell--fora-media');
    // Marcar so o P nao muda a media trimestral: sem asterisco no Q.
    const q = colunas.find((c) => c.id === 'Q')!;
    expect(q.texto(l)).toBe('300,0');
  });

  it('mediaAjustadaDoPainel conta as linhas com media ajustada', () => {
    expect(mediaAjustadaDoPainel({ linhas: [linha(), atipica(), atipica({ linha: 9 })] })).toEqual({ linhas: 2 });
    expect(mediaAjustadaDoPainel({ linhas: [linha()] })).toEqual({ linhas: 0 });
  });

  it('selo: nota da media com conferencia (singular e plural); DBCorp sem a frase da conferencia; sem linhas, nada', () => {
    const conf = { celulas: 10, batem: 10, porColuna: {}, totalDivergencias: 0, divergencias: [] };
    const um = textoDoSelo({ conferencia: conf, half: 2 }, { mediaAjustada: { linhas: 1 } });
    expect(um.notaMedia).toBe(
      '1 produto tem meses fora da média: o painel e o relatório usam a média sem esses meses. A conferência acima usa a regra da planilha.',
    );
    const dois = textoDoSelo({ conferencia: conf, half: 1 }, { mediaAjustada: { linhas: 2 } });
    expect(dois.notaMedia).toBe(
      '2 produtos têm meses fora da média: o painel e o relatório usam a média sem esses meses. A conferência acima usa a regra da planilha.',
    );
    const dbcorp = textoDoSelo({ conferencia: null, half: 1 }, { mediaAjustada: { linhas: 3 } });
    expect(dbcorp.tom).toBe('neutro');
    expect(dbcorp.notaMedia).toBe(
      '3 produtos têm meses fora da média: o painel e o relatório usam a média sem esses meses.',
    );
    // Sem linhas ajustadas o selo e o mesmo de antes (sem a chave notaMedia).
    expect(textoDoSelo({ conferencia: conf, half: 2 }, { mediaAjustada: { linhas: 0 } })).toEqual({
      tom: 'ok',
      titulo: 'Cálculo idêntico ao da planilha',
      detalhe: '10 de 10 células batem',
    });
    expect(textoDoSelo({ conferencia: conf, half: 2 })).not.toHaveProperty('notaMedia');
  });
});
