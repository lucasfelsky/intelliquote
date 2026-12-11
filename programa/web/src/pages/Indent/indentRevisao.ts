import type { IndentProductOption } from '@/services/indent';
import type { IndentQuoteDetail, IndentQuoteItemsUpdateEntry, IndentQuoteItemsUpdateInput } from '@/services/indentQuotes';
import { normalizeItemNameKey } from '@/pages/Solicitacoes/itemNovo';
import { formatQuantityKg } from './indentCotacao';
import { parseQuantidadePtBr } from './indentFila';

// IQ Indent: editor de itens da REVISAO (R2+ em rascunho). Logica pura (sem React): rascunho a partir do detalhe, situacao de cada linha
// contra a revisao anterior, resumo, validacao local e montagem do payload do PUT /quotes/:id/items (lista desejada completa).
// A regra de negocio e do BACKEND; aqui so se prepara o corpo e se mostra o que o usuario esta desenhando.

export const MAX_ITENS_REVISAO = 50;
export const MAX_MOTIVO = 500;

export type SituacaoRevisao = 'mantido' | 'alterado' | 'novo' | 'removido';

export interface LinhaRevisao {
  /** Chave estavel da linha: `i<requestItemId>` (item da solicitacao) ou `n<seq>` (item novo, ainda sem id). */
  chave: string;
  /** null = item novo digitado (livre ou do catalogo). */
  requestItemId: number | null;
  /** De onde veio: item desta revisao, item retirado da revisao anterior (Restaurar) ou linha nova digitada. */
  origem: 'revisao' | 'anterior' | 'novo';
  nome: string;
  cas: string | null;
  isFree: boolean;
  /** Quantidade (3 casas) e precos da revisao imediatamente anterior; null = o item nao estava nela. */
  qtdAnterior: string | null;
  fobAnterior: string | null;
  cfrAnterior: string | null;
  /** Quantidade em edicao (texto pt-BR). */
  qtd: string;
  removida: boolean;
}

export interface RascunhoRevisao {
  linhas: LinhaRevisao[];
  motivo: string;
  /** Proxima sequencia para a chave de linha nova. */
  proxima: number;
}

export interface ErroLinhaRevisao {
  campo: 'nome' | 'qtd';
  mensagem: string;
}

export interface ErrosRevisao {
  linhas: Record<string, ErroLinhaRevisao>;
  geral: string | null;
  motivo: string | null;
}

export const SEM_ERROS: ErrosRevisao = { linhas: {}, geral: null, motivo: null };

/** Rascunho inicial: itens desta revisao + os retirados da anterior (marcados como removidos, com "Restaurar"). */
export function criarRascunho(quote: IndentQuoteDetail): RascunhoRevisao {
  const diff = quote.revisionDiff ?? null;
  const doDetalhe: LinhaRevisao[] = quote.items.map((item) => ({
    chave: `i${item.requestItemId}`,
    requestItemId: item.requestItemId,
    origem: 'revisao',
    nome: item.name,
    cas: item.cas,
    isFree: item.isFree,
    qtdAnterior: diff ? (item.previousQuantityKg ?? null) : null,
    fobAnterior: item.previousFobPricePerKg ?? null,
    cfrAnterior: item.previousCfrPricePerKg ?? null,
    qtd: formatQuantityKg(item.quantityKg),
    removida: false,
  }));
  const retiradas: LinhaRevisao[] = (diff?.removed ?? []).map((item) => ({
    chave: `i${item.requestItemId}`,
    requestItemId: item.requestItemId,
    origem: 'anterior',
    nome: item.name,
    cas: item.cas,
    isFree: false,
    qtdAnterior: item.quantityKg,
    fobAnterior: item.fobPricePerKg,
    cfrAnterior: item.cfrPricePerKg,
    qtd: formatQuantityKg(item.quantityKg),
    removida: true,
  }));

  return { linhas: [...doDetalhe, ...retiradas], motivo: quote.revisionReason ?? '', proxima: 1 };
}

export function linhaNova(rascunho: RascunhoRevisao): RascunhoRevisao {
  const linha: LinhaRevisao = {
    chave: `n${rascunho.proxima}`,
    requestItemId: null,
    origem: 'novo',
    nome: '',
    cas: null,
    isFree: false,
    qtdAnterior: null,
    fobAnterior: null,
    cfrAnterior: null,
    qtd: '',
    removida: false,
  };

  return { ...rascunho, linhas: [...rascunho.linhas, linha], proxima: rascunho.proxima + 1 };
}

export function atualizarLinha(rascunho: RascunhoRevisao, chave: string, campos: Partial<Pick<LinhaRevisao, 'nome' | 'qtd'>>): RascunhoRevisao {
  return { ...rascunho, linhas: rascunho.linhas.map((linha) => (linha.chave === chave ? { ...linha, ...campos } : linha)) };
}

/**
 * Remover / Desfazer / Restaurar. Linha NOVA (ainda sem id) removida some; as demais ficam marcadas como removidas e podem voltar.
 */
export function alternarRemocao(rascunho: RascunhoRevisao, chave: string): RascunhoRevisao {
  const alvo = rascunho.linhas.find((linha) => linha.chave === chave);
  if (!alvo) return rascunho;
  if (alvo.origem === 'novo') {
    return { ...rascunho, linhas: rascunho.linhas.filter((linha) => linha.chave !== chave) };
  }

  return { ...rascunho, linhas: rascunho.linhas.map((linha) => (linha.chave === chave ? { ...linha, removida: !linha.removida } : linha)) };
}

/** Linha NOVA digitada com o nome (sem acento/caixa/espacos) de um item RETIRADO desta revisao: a tela sugere "Restaurar". Nao bloqueia salvar. */
export function removidaComMesmoNome(rascunho: RascunhoRevisao, chave: string): LinhaRevisao | undefined {
  const nova = rascunho.linhas.find((linha) => linha.chave === chave);
  if (!nova || nova.origem !== 'novo') return undefined;
  const nome = normalizeItemNameKey(nova.nome);
  if (nome === '') return undefined;
  return rascunho.linhas.find((linha) => linha.removida && linha.origem !== 'novo' && normalizeItemNameKey(linha.nome) === nome);
}

/** Tira a linha nova e desmarca a removida (que mantem a quantidade dela), no lugar em que ja estava. */
export function restaurarNoLugar(rascunho: RascunhoRevisao, chaveNova: string, chaveRemovida: string): RascunhoRevisao {
  return {
    ...rascunho,
    linhas: rascunho.linhas
      .filter((linha) => linha.chave !== chaveNova)
      .map((linha) => (linha.chave === chaveRemovida ? { ...linha, removida: false } : linha)),
  };
}

export function mudarMotivo(rascunho: RascunhoRevisao, motivo: string): RascunhoRevisao {
  return { ...rascunho, motivo };
}

const milesimos = (valor: number) => Math.round(valor * 1000);

/** Mantido (na anterior, mesma quantidade), Alterado (na anterior, outra quantidade), Novo (fora da anterior) ou Removido. */
export function situacaoDaLinha(linha: LinhaRevisao): SituacaoRevisao {
  if (linha.removida) return 'removido';
  if (linha.qtdAnterior === null) return 'novo';
  const atual = parseQuantidadePtBr(linha.qtd);
  if (atual !== null && milesimos(atual) === milesimos(Number(linha.qtdAnterior))) return 'mantido';
  return 'alterado';
}

export interface ResumoRevisao {
  alterado: number;
  removido: number;
  novo: number;
  mantido: number;
}

export function contarSituacoes(rascunho: RascunhoRevisao): ResumoRevisao {
  const resumo: ResumoRevisao = { alterado: 0, removido: 0, novo: 0, mantido: 0 };
  for (const linha of rascunho.linhas) resumo[situacaoDaLinha(linha)] += 1;
  return resumo;
}

/** "1 alterado · 1 removido · 1 novo · 1 mantido" (sempre as 4 contagens, rótulos fixos, como no mock aprovado). */
export function textoResumo(resumo: ResumoRevisao): string {
  return `${resumo.alterado} alterado · ${resumo.removido} removido · ${resumo.novo} novo · ${resumo.mantido} mantido`;
}

/** Mensagem de erro da quantidade digitada (mesmas regras e textos do backend), ou null quando valida. */
export function erroDaQuantidade(texto: string): string | null {
  const valor = parseQuantidadePtBr(texto);
  if (valor === null || valor <= 0) return 'Informe a quantidade em kg.';
  if (valor > 1_000_000_000) return 'A quantidade deve ser de no máximo 1.000.000.000 kg.';
  if (Math.abs(valor * 1000 - Math.round(valor * 1000)) >= 1e-6) return 'A quantidade aceita no máximo 3 casas decimais.';
  return null;
}

/** Produto do catalogo ATIVO cujo nome bate (sem acento/caixa/espacos), como na "Nova solicitacao". */
export function produtoDoCatalogo(nome: string, produtos: IndentProductOption[]): IndentProductOption | undefined {
  const chave = normalizeItemNameKey(nome);
  if (chave === '') return undefined;
  return produtos.find((produto) => produto.isActive && normalizeItemNameKey(produto.name) === chave);
}

export const linhasAtivas = (rascunho: RascunhoRevisao): LinhaRevisao[] => rascunho.linhas.filter((linha) => !linha.removida);

export type MontagemRevisao =
  | { payload: IndentQuoteItemsUpdateInput; erros: null }
  | { payload: null; erros: ErrosRevisao };

/** Valida o rascunho e monta o corpo do PUT (itens ATIVOS, na ordem da tabela). Sem corpo quando ha erro: `erros` diz onde. */
export function montarPayload(rascunho: RascunhoRevisao, produtos: IndentProductOption[]): MontagemRevisao {
  const ativas = linhasAtivas(rascunho);
  const erros: ErrosRevisao = { linhas: {}, geral: null, motivo: null };

  if (ativas.length === 0) erros.geral = 'Mantenha ao menos um item.';
  if (ativas.length > MAX_ITENS_REVISAO) erros.geral = `Informe no máximo ${MAX_ITENS_REVISAO} itens.`;
  if (rascunho.motivo.trim().length > MAX_MOTIVO) erros.motivo = `O motivo deve ter no máximo ${MAX_MOTIVO} caracteres.`;

  const items: IndentQuoteItemsUpdateEntry[] = [];
  for (const linha of ativas) {
    const erroQtd = erroDaQuantidade(linha.qtd);
    if (erroQtd) {
      erros.linhas[linha.chave] = { campo: 'qtd', mensagem: erroQtd };
      continue;
    }
    const quantityKg = parseQuantidadePtBr(linha.qtd) as number;

    if (linha.requestItemId !== null) {
      items.push({ requestItemId: linha.requestItemId, quantityKg });
      continue;
    }

    const descricao = linha.nome.trim();
    if (descricao === '') {
      erros.linhas[linha.chave] = { campo: 'nome', mensagem: 'Informe o produto.' };
      continue;
    }
    const doCatalogo = produtoDoCatalogo(descricao, produtos);
    items.push({ ...(doCatalogo ? { productId: doCatalogo.id } : {}), description: descricao, quantityKg });
  }

  if (erros.geral || erros.motivo || Object.keys(erros.linhas).length > 0) return { payload: null, erros };

  return { payload: { reason: rascunho.motivo.trim() === '' ? null : rascunho.motivo.trim(), items }, erros: null };
}

/**
 * Erro 400 do backend (`path` = `items.<i>.<campo>`, `items` ou `reason`) para a linha certa: `<i>` e o indice na lista ENVIADA, ou seja,
 * entre as linhas ATIVAS do rascunho no momento do envio.
 */
export function errosDoServidor(rascunho: RascunhoRevisao, caminho: string, mensagem: string): ErrosRevisao {
  const erros: ErrosRevisao = { linhas: {}, geral: null, motivo: null };
  const partes = caminho.split('.');

  if (partes[0] === 'reason') {
    erros.motivo = mensagem;
    return erros;
  }

  const indice = partes[0] === 'items' && partes[1] !== undefined ? Number(partes[1]) : Number.NaN;
  const linha = Number.isInteger(indice) ? linhasAtivas(rascunho)[indice] : undefined;
  if (!linha) {
    erros.geral = mensagem;
    return erros;
  }

  erros.linhas[linha.chave] = { campo: partes[2] === 'quantityKg' ? 'qtd' : 'nome', mensagem };
  return erros;
}

// Assinatura comparavel do rascunho (linhas ativas, quantidade normalizada e motivo): "sujo" = difere da cotacao salva.
function assinatura(rascunho: RascunhoRevisao): string {
  const linhas = rascunho.linhas.map((linha) => {
    const valor = parseQuantidadePtBr(linha.qtd);
    return [linha.chave, linha.removida ? 'x' : 'a', valor === null ? linha.qtd.trim() : milesimos(valor), linha.origem === 'novo' ? linha.nome.trim() : ''].join('|');
  });

  return JSON.stringify([linhas, rascunho.motivo.trim()]);
}

/** O rascunho tem mudanca ainda nao salva em relacao ao detalhe da cotacao? */
export function rascunhoSujo(rascunho: RascunhoRevisao, quote: IndentQuoteDetail): boolean {
  return assinatura(rascunho) !== assinatura(criarRascunho(quote));
}
