import { describe, expect, it } from 'vitest';
import type { IndentProductOption } from '@/services/indent';
import type { IndentQuoteDetail } from '@/services/indentQuotes';
import {
  SEM_ERROS,
  alternarRemocao,
  atualizarLinha,
  contarSituacoes,
  criarRascunho,
  erroDaQuantidade,
  errosDoServidor,
  linhaNova,
  montarPayload,
  mudarMotivo,
  rascunhoSujo,
  removidaComMesmoNome,
  restaurarNoLugar,
  situacaoDaLinha,
  textoResumo,
} from './indentRevisao';

// Logica pura do editor de itens da revisao (R2+): rascunho, situacao por linha, resumo, payload do PUT e erro 400 por linha.

type Obj = Record<string, unknown>;

function item(id: number, requestItemId: number, extra: Obj = {}) {
  return {
    id,
    requestItemId,
    name: `Produto ${requestItemId}`,
    cas: null,
    productOrigin: 'CADASTRADO',
    isFree: false,
    quantityKg: '1000.000',
    packaging: null,
    fobPricePerKg: null,
    cfrPricePerKg: null,
    change: 'kept',
    previousQuantityKg: '1000.000',
    previousFobPricePerKg: '0.7000',
    previousCfrPricePerKg: '0.7950',
    ...extra,
  };
}

// R2: item 21 mantido, 22 alterado (2.000 -> 1.500), 23 novo; o 24 foi retirado da R1.
function detalhe(extra: Obj = {}): IndentQuoteDetail {
  return {
    id: 101,
    ref: 'R2 - 270/26',
    revision: 2,
    status: 'RASCUNHO',
    revisionReason: null,
    items: [
      item(211, 21),
      item(212, 22, { quantityKg: '1500.000', previousQuantityKg: '2000.000', change: 'changed' }),
      item(213, 23, { change: 'new', previousQuantityKg: null, previousFobPricePerKg: null, previousCfrPricePerKg: null }),
    ],
    revisionDiff: {
      previousQuoteId: 100,
      previousRef: '270/26',
      counts: { kept: 1, changed: 1, new: 1, removed: 1 },
      removed: [{ requestItemId: 24, name: 'Produto 24', cas: '7440-66-6', quantityKg: '300.000', fobPricePerKg: '2.0000', cfrPricePerKg: '2.5000' }],
    },
    ...extra,
  } as unknown as IndentQuoteDetail;
}

const PRODUTOS: IndentProductOption[] = [
  { id: 9, name: 'Zinco', cas: '7440-66-6', isActive: true },
  { id: 10, name: 'Ureia técnica', cas: null, isActive: false },
];

describe('criarRascunho', () => {
  it('linhas da revisao com a anterior, mais os retirados da anterior marcados como removidos', () => {
    const rascunho = criarRascunho(detalhe());

    expect(rascunho.linhas.map((l) => [l.chave, l.origem, l.qtd, l.qtdAnterior, l.removida])).toEqual([
      ['i21', 'revisao', '1.000', '1000.000', false],
      ['i22', 'revisao', '1.500', '2000.000', false],
      ['i23', 'revisao', '1.000', null, false],
      ['i24', 'anterior', '300', '300.000', true],
    ]);
    expect(rascunho.linhas[0]).toMatchObject({ fobAnterior: '0.7000', cfrAnterior: '0.7950' });
    expect(rascunho.motivo).toBe('');
  });

  it('o motivo salvo volta no rascunho; sem revisionDiff (fixture antiga) tudo conta como novo', () => {
    const rascunho = criarRascunho(detalhe({ revisionReason: 'Cliente reduziu o volume', revisionDiff: undefined }));

    expect(rascunho.motivo).toBe('Cliente reduziu o volume');
    expect(rascunho.linhas.every((l) => l.qtdAnterior === null)).toBe(true);
  });
});

describe('situacao por linha e resumo', () => {
  it('Mantido, Alterado, Novo e Removido; o resumo conta cada uma', () => {
    const rascunho = criarRascunho(detalhe());

    expect(rascunho.linhas.map(situacaoDaLinha)).toEqual(['mantido', 'alterado', 'novo', 'removido']);
    expect(contarSituacoes(rascunho)).toEqual({ alterado: 1, removido: 1, novo: 1, mantido: 1 });
    expect(textoResumo(contarSituacoes(rascunho))).toBe('1 alterado · 1 removido · 1 novo · 1 mantido');
  });

  it('digitar a quantidade da anterior volta a Mantido; outra quantidade vira Alterado; o resumo mantém rótulos fixos', () => {
    let rascunho = criarRascunho(detalhe());
    rascunho = atualizarLinha(rascunho, 'i22', { qtd: '2.000' });
    expect(situacaoDaLinha(rascunho.linhas[1]!)).toBe('mantido');

    rascunho = atualizarLinha(rascunho, 'i21', { qtd: '900,5' });
    expect(situacaoDaLinha(rascunho.linhas[0]!)).toBe('alterado');

    rascunho = alternarRemocao(alternarRemocao(rascunho, 'i24'), 'i23'); // restaura o 24 e remove o 23
    // i21 alterado, i22 mantido, i23 removido, i24 restaurado e mantido
    expect(textoResumo(contarSituacoes(rascunho))).toBe('1 alterado · 1 removido · 0 novo · 2 mantido');
  });

  it('sem itens: todas as contagens zeradas', () => {
    expect(textoResumo({ alterado: 0, removido: 0, novo: 0, mantido: 0 })).toBe('0 alterado · 0 removido · 0 novo · 0 mantido');
  });
});

describe('Remover / Desfazer / Restaurar', () => {
  it('item da revisao: Remover marca, Desfazer volta; retirado da anterior: Restaurar tira a marca', () => {
    let rascunho = criarRascunho(detalhe());

    rascunho = alternarRemocao(rascunho, 'i21');
    expect(rascunho.linhas.find((l) => l.chave === 'i21')?.removida).toBe(true);
    rascunho = alternarRemocao(rascunho, 'i21');
    expect(rascunho.linhas.find((l) => l.chave === 'i21')?.removida).toBe(false);

    rascunho = alternarRemocao(rascunho, 'i24');
    expect(rascunho.linhas.find((l) => l.chave === 'i24')?.removida).toBe(false);
  });

  it('linha nova removida antes de salvar some do rascunho', () => {
    const base = linhaNova(criarRascunho(detalhe()));
    const chave = base.linhas[base.linhas.length - 1]!.chave;

    const depois = alternarRemocao(atualizarLinha(base, chave, { nome: 'Item ficticio X' }), chave);

    expect(depois.linhas.some((l) => l.chave === chave)).toBe(false);
    expect(depois.linhas).toHaveLength(base.linhas.length - 1);
  });
});

describe('montarPayload', () => {
  it('lista desejada: so as linhas ativas, na ordem; existente por requestItemId, novo com productId do catalogo ativo e motivo vazio -> null', () => {
    let rascunho = criarRascunho(detalhe());
    rascunho = alternarRemocao(rascunho, 'i23'); // remove o novo
    rascunho = linhaNova(rascunho);
    rascunho = atualizarLinha(rascunho, 'n1', { nome: ' zinco ', qtd: '500' });
    rascunho = linhaNova(rascunho);
    rascunho = atualizarLinha(rascunho, 'n2', { nome: 'Item ficticio X', qtd: '12,5' });
    rascunho = linhaNova(rascunho);
    rascunho = atualizarLinha(rascunho, 'n3', { nome: 'Ureia tecnica', qtd: '1' }); // existe no catalogo mas INATIVO: vai como livre

    const montagem = montarPayload(rascunho, PRODUTOS);

    expect(montagem.erros).toBeNull();
    expect(montagem.payload).toEqual({
      reason: null,
      items: [
        { requestItemId: 21, quantityKg: 1000 },
        { requestItemId: 22, quantityKg: 1500 },
        { productId: 9, description: 'zinco', quantityKg: 500 },
        { description: 'Item ficticio X', quantityKg: 12.5 },
        { description: 'Ureia tecnica', quantityKg: 1 },
      ],
    });
  });

  it('o motivo vai com trim e vazio vira null', () => {
    const rascunho = mudarMotivo(criarRascunho(detalhe()), '  Cliente reduziu o volume ');

    expect(montarPayload(rascunho, []).payload?.reason).toBe('Cliente reduziu o volume');
    expect(montarPayload(mudarMotivo(rascunho, '   '), []).payload?.reason).toBeNull();
  });

  it('quantidade invalida, item novo sem nome, nenhuma linha ativa e mais de 50 -> erros no lugar certo e sem payload', () => {
    let rascunho = atualizarLinha(criarRascunho(detalhe()), 'i21', { qtd: '0' });
    rascunho = atualizarLinha(rascunho, 'i22', { qtd: '1,2345' });
    rascunho = atualizarLinha(rascunho, 'i23', { qtd: 'abc' });
    rascunho = linhaNova(rascunho);
    rascunho = atualizarLinha(rascunho, 'n1', { qtd: '10' });

    const montagem = montarPayload(rascunho, []);

    expect(montagem.payload).toBeNull();
    expect(montagem.erros?.linhas).toEqual({
      i21: { campo: 'qtd', mensagem: 'Informe a quantidade em kg.' },
      i22: { campo: 'qtd', mensagem: 'A quantidade aceita no máximo 3 casas decimais.' },
      i23: { campo: 'qtd', mensagem: 'Informe a quantidade em kg.' },
      n1: { campo: 'nome', mensagem: 'Informe o produto.' },
    });

    const vazio = ['i21', 'i22', 'i23'].reduce((r, chave) => alternarRemocao(r, chave), criarRascunho(detalhe()));
    expect(montarPayload(vazio, []).erros?.geral).toBe('Mantenha ao menos um item.');

    let muitos = criarRascunho(detalhe());
    for (let i = 0; i < 50; i += 1) muitos = atualizarLinha(linhaNova(muitos), `n${i + 1}`, { nome: `Novo ${i}`, qtd: '1' });
    expect(montarPayload(muitos, []).erros?.geral).toBe('Informe no máximo 50 itens.');
  });

  it('erroDaQuantidade: acima de 1e9 e 4 casas', () => {
    expect(erroDaQuantidade('1.000.000.001')).toBe('A quantidade deve ser de no máximo 1.000.000.000 kg.');
    expect(erroDaQuantidade('0,0001')).toBe('A quantidade aceita no máximo 3 casas decimais.');
    expect(erroDaQuantidade('25.000')).toBeNull();
  });
});

describe('errosDoServidor', () => {
  it('path items.<i>.quantityKg aponta para a i-esima linha ATIVA (removidas nao contam)', () => {
    let rascunho = criarRascunho(detalhe());
    rascunho = alternarRemocao(rascunho, 'i21'); // ativas: i22, i23 -> indice 0 = i22

    expect(errosDoServidor(rascunho, 'items.1.quantityKg', 'Informe a quantidade em kg.').linhas).toEqual({
      i23: { campo: 'qtd', mensagem: 'Informe a quantidade em kg.' },
    });
    expect(errosDoServidor(rascunho, 'items.0.requestItemId', 'Item inexistente nesta solicitação.').linhas).toEqual({
      i22: { campo: 'nome', mensagem: 'Item inexistente nesta solicitação.' },
    });
  });

  it('items, reason e indice fora da lista viram erro geral/motivo', () => {
    const rascunho = criarRascunho(detalhe());

    expect(errosDoServidor(rascunho, 'items', 'Mantenha ao menos um item.')).toEqual({ ...SEM_ERROS, geral: 'Mantenha ao menos um item.' });
    expect(errosDoServidor(rascunho, 'reason', 'Motivo longo.').motivo).toBe('Motivo longo.');
    expect(errosDoServidor(rascunho, 'items.9.quantityKg', 'x').geral).toBe('x');
  });
});

describe('rascunhoSujo', () => {
  it('limpo igual ao detalhe; quantidade, remocao, restauracao, linha nova e motivo deixam sujo', () => {
    const quote = detalhe();
    const limpo = criarRascunho(quote);
    expect(rascunhoSujo(limpo, quote)).toBe(false);

    expect(rascunhoSujo(atualizarLinha(limpo, 'i21', { qtd: '999' }), quote)).toBe(true);
    expect(rascunhoSujo(atualizarLinha(limpo, 'i21', { qtd: '1000' }), quote)).toBe(false); // mesmo valor, formato diferente
    expect(rascunhoSujo(alternarRemocao(limpo, 'i21'), quote)).toBe(true);
    expect(rascunhoSujo(alternarRemocao(limpo, 'i24'), quote)).toBe(true);
    expect(rascunhoSujo(linhaNova(limpo), quote)).toBe(true);
    expect(rascunhoSujo(mudarMotivo(limpo, 'x'), quote)).toBe(true);
  });
});

describe('sugestao de Restaurar (item novo com o nome de um removido)', () => {
  const comNova = (nome: string) => {
    const base = linhaNova(criarRascunho(detalhe()));
    const chave = base.linhas[base.linhas.length - 1]!.chave;
    return { rascunho: atualizarLinha(base, chave, { nome }), chave };
  };

  it('acha o removido ignorando acento, caixa e espacos extras', () => {
    const { rascunho, chave } = comNova('  PRODUTO   24 ');

    expect(removidaComMesmoNome(rascunho, chave)?.chave).toBe('i24');
    const acentuado = criarRascunho(detalhe({ revisionDiff: { ...(detalhe().revisionDiff as unknown as Obj), removed: [{ requestItemId: 30, name: 'Ácido cítrico', cas: null, quantityKg: '10.000', fobPricePerKg: null, cfrPricePerKg: null }] } }));
    const base = linhaNova(acentuado);
    const nova = base.linhas[base.linhas.length - 1]!.chave;

    expect(removidaComMesmoNome(atualizarLinha(base, nova, { nome: 'acido citrico' }), nova)?.chave).toBe('i30');
  });

  it('ignora nome vazio, nome sem correspondencia, linha que nao e nova e removido que ja foi restaurado', () => {
    expect(removidaComMesmoNome(comNova('').rascunho, comNova('').chave)).toBeUndefined();
    const { rascunho, chave } = comNova('Outro produto');

    expect(removidaComMesmoNome(rascunho, chave)).toBeUndefined();
    // linha da revisao (nao nova), mesmo com o nome de outra removida
    expect(removidaComMesmoNome(atualizarLinha(rascunho, 'i21', { nome: 'Produto 24' }), 'i21')).toBeUndefined();
    // a removida ja voltou: nao ha mais o que restaurar
    const restaurada = alternarRemocao(comNova('Produto 24').rascunho, 'i24');
    const outra = restaurada.linhas.find((l) => l.origem === 'novo')!;

    expect(removidaComMesmoNome(restaurada, outra.chave)).toBeUndefined();
  });

  it('restaurarNoLugar tira a linha nova e desmarca a antiga, mantendo a quantidade dela', () => {
    const { rascunho, chave } = comNova('Produto 24');
    const depois = restaurarNoLugar(atualizarLinha(rascunho, chave, { qtd: '999' }), chave, 'i24');
    const antiga = depois.linhas.find((l) => l.chave === 'i24')!;

    expect(depois.linhas.some((l) => l.chave === chave)).toBe(false);
    expect(depois.linhas).toHaveLength(rascunho.linhas.length - 1);
    expect(antiga.removida).toBe(false);
    expect(antiga.qtd).toBe('300');
  });
});
