import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import { itemDaListaDeCompra } from '../utils/forecastDecisaoCompra';
import { estadoDoPrecoFechado, motivoDoPrecoBloqueado } from '../utils/forecastPrecoFechado';
import { HttpError } from '../utils/http';
import { dbDateToKey, todayKeyInSaoPaulo } from '../utils/supplierDocumentDates';
import type { ForecastPoCotadoInput, ForecastPoPrecoFechadoInput } from '../validators/forecast';
import { AuditLogService } from './AuditLogService';
import {
  ForecastPurchaseOrderService,
  MENSAGEM_PO_JA_ENVIADA,
  type PoConcluida,
  type ReferenciaDecisao,
  type ReservaPoInput,
} from './ForecastPurchaseOrderService';
import { ForecastSnapshotService, type FrozenProduct } from './ForecastSnapshotService';
import { loadSupplierEmailRecipients, registrarPoDaCotacao, sendPurchaseOrderEmail } from './PurchaseOrderEmailService';

export interface UsuarioDoEnvio {
  id?: number;
  name?: string;
  email?: string;
}

export interface ItemEnviadoPoDireta {
  productId: number;
  purchaseOrderId: number;
  /** Qtd. final da decisao do item depois da soma, quando ha decisao. */
  qtdFinalKg: number | null;
  statusDaDecisao: string | null;
}

/** Item cotado avaliado para a PO conjunta (quantidade e preco so para exibicao: nunca vem do corpo do envio). */
export interface CotadoElegivel {
  productId: number;
  productName: string;
  quoteRequestId: number;
  requestCode: string;
  /** Proposta vencedora viva da cotacao (nula quando nao ha). */
  quoteResponseId: number | null;
  elegivel: boolean;
  /** Por que nao pode entrar na PO (nulo quando elegivel). */
  motivo: string | null;
  quantidade: number | null;
  unidade: string | null;
  preco: number | null;
  moeda: string | null;
  incoterm: string | null;
  /**
   * Outros itens que a proposta vencedora cobre nesta cotacao e que passam a "PO enviada" junto (a PO e da proposta inteira):
   * os da MESMA quinzena precisam ir no mesmo envio (grupo); os de outra quinzena so sao avisados e auditados.
   */
  tambemCobre: ItemCobertoJunto[];
}

export interface ItemCobertoJunto {
  productId: number;
  nome: string;
  snapshotId: number;
  mesmaQuinzena: boolean;
}

interface CotadoValidado {
  productId: number;
  productName: string;
  quoteRequestId: number;
  requestCode: string;
  quoteResponseId: number;
  foraDoEnvio: Array<{ productId: number; snapshotId: number }>;
}

export interface CotadoEnviado {
  productId: number;
  quoteRequestId: number;
  requestCode: string;
  /** `pendente` = o e-mail saiu mas marcar a cotacao como "PO enviada" falhou (precisa de conferencia). */
  registro: 'ok' | 'pendente';
}

export interface EnvioPoDireta {
  /** Primeira PO do envio (um envio de varios itens tem uma PO por item; ver `itens`). */
  purchaseOrderId: number;
  purchaseOrderIds: number[];
  /** `true` quando a mesma `chaveEnvio` ja estava enviada: nada foi enviado nem somado de novo. */
  jaEnviada: boolean;
  /** `pendente` = o e-mail saiu mas o registro de algum item na decisao falhou (a PO fica 'enviando' e precisa de conferencia). */
  registro: 'ok' | 'pendente';
  /** Do primeiro item (compatibilidade com o envio de um item so). */
  qtdFinalKg: number | null;
  statusDaDecisao: string | null;
  itens: ItemEnviadoPoDireta[];
  /** Itens cotados que foram junto no mesmo e-mail (PO conjunta); vazio sem cotados e na repeticao (`jaEnviada`). */
  cotados: CotadoEnviado[];
  fornecedor: string;
  para: string;
  copia: string[];
}

const naoFazParte = () => new HttpError(400, 'O produto não faz parte desta quinzena.');
const ASSUNTO_NOMES_MAX = 150;

/** Item da PO conjunta lido pela proposta: o produto de preco fechado do fornecedor, com o motivo quando nao pode ir. */
export interface FixoDaProposta {
  productId: number;
  nome: string;
  elegivel: boolean;
  motivo: string | null;
  /** Quantidade de referencia (kg): a da analise do Forecast quando > 0, senao a sugerida. So para pre-preencher o campo. */
  referenciaKg: number;
  origem: 'analise' | 'sugerida';
  /** Preco do CADASTRO (so conferencia; o envio le o cadastro de novo). */
  preco: number | null;
  moeda: string | null;
  incoterm: string | null;
  validoAte: string | null;
}

export interface PoConjuntaDaProposta {
  disponivel: boolean;
  motivo: string | null;
  snapshotId: number | null;
  quinzena: string | null;
  fornecedor: string;
  cotados: Array<{ productId: number; productName: string; quoteResponseId: number }>;
  outraQuinzena: Array<{ productId: number; nome: string; snapshotId: number }>;
  fixos: FixoDaProposta[];
}

interface ProdutoDeFixo {
  isActive: boolean;
  fixedPriceFlag: boolean;
  fixedPrice: unknown;
  fixedPriceCurrency: string | null;
  fixedPriceIncoterm: string | null;
  fixedPriceValidUntil: Date | null;
  source: { supplierId: number | null } | null;
}

// Por que o produto NAO pode receber PO de preco fechado agora (nulo = pode): ativo, com a flag de preco fechado do CADASTRO atual,
// preco COMPLETO (valor, moeda, incoterm e validade) dentro da validade (o dia da validade ainda vale) e fonte ligada a fornecedor.
// Mesmas mensagens do envio (`elegibilidade`) e da consulta da proposta (`poConjuntaDaProposta`).
function motivoDoFixo(product: ProdutoDeFixo, hoje: string): string | null {
  if (!product.isActive) return 'O produto está inativo no cadastro do Forecast.';
  if (!product.fixedPriceFlag) return 'O item não é de preço fechado. Use “Cotar” para pedir cotação.';
  const validoAte = product.fixedPriceValidUntil === null ? null : dbDateToKey(product.fixedPriceValidUntil);
  const estado = estadoDoPrecoFechado(
    {
      valorPorKg: product.fixedPrice === null ? null : Number(product.fixedPrice),
      moeda: product.fixedPriceCurrency,
      incoterm: product.fixedPriceIncoterm,
      validoAte,
    },
    hoje,
  );
  const motivo = motivoDoPrecoBloqueado(estado, validoAte);
  if (motivo) return motivo;
  if ((product.source?.supplierId ?? null) === null) {
    return 'A fonte deste item não está ligada a um fornecedor do IntelliQuote. Ligue em Fontes do Forecast.';
  }
  return null;
}

// Envio da PO direta (itens de PRECO FECHADO, sem cotacao) pelo Relatorio de compras do Forecast. Um envio = um e-mail e um PDF para
// os itens escolhidos, todos do MESMO fornecedor; cada item vira uma PO (`ForecastPurchaseOrder`) e soma na Qtd. final do proprio item.
// A ordem importa: valida tudo ANTES de reservar; reserva as POs ('enviando') ANTES do e-mail; so a PO 'enviada' soma na Qtd. final.
// O preco vem do CADASTRO atual do produto (nunca do corpo) e a flag de preco fechado e revalidada aqui: a quinzena congela so o selo.
export class ForecastPoDiretaService {
  // Tudo que os itens precisam para receber uma PO direta, sem efeito colateral: quinzena viva, produtos na quinzena, produtos ativos
  // com a flag de preco fechado do CADASTRO atual e o preco completo e valido, fonte ligada a fornecedor ativo (o MESMO fornecedor
  // para todos) e contato de e-mail. Usada pelo envio e pela lista de destinatarios do modal (que assim ja avisa o bloqueio antes
  // de o usuario preencher o formulario). Com varios itens a mensagem diz de qual item vem o motivo.
  // `chavesDoEnvio` (so o envio): as chaves das POs deste envio; se alguma ja existe e o MESMO envio repetido e nao se bloqueia
  // (o caminho idempotente do `reservarLote` responde). Sem chaves (consulta de destinatarios) o bloqueio vale sempre.
  private static async elegibilidade(snapshotId: number, productIds: number[], chavesDoEnvio: string[] | null = null) {
    if (productIds.length === 0) throw new HttpError(400, 'Escolha ao menos um item para a PO.');
    const snapshot = await prisma.forecastSnapshot.findFirst({
      where: { id: snapshotId, deletedAt: null },
      select: { id: true, products: true },
    });
    if (!snapshot) throw new HttpError(404, 'Quinzena não encontrada.');
    const naQuinzena = new Set<number>(
      (snapshot.products as unknown as FrozenProduct[]).map((p) => p.productId).filter((id): id is number => typeof id === 'number'),
    );
    if (productIds.some((id) => !naQuinzena.has(id))) throw naoFazParte();

    const linhas = await prisma.forecastProduct.findMany({
      where: { id: { in: productIds } },
      select: {
        id: true,
        name: true,
        isActive: true,
        fixedPriceFlag: true,
        fixedPrice: true,
        fixedPriceCurrency: true,
        fixedPriceIncoterm: true,
        fixedPriceValidUntil: true,
        source: { select: { name: true, supplierId: true } },
      },
    });
    const porId = new Map(linhas.map((l) => [l.id, l] as const));
    const varios = productIds.length > 1;
    const hoje = todayKeyInSaoPaulo(new Date());
    const recusa = (nome: string, mensagem: string) => new HttpError(409, varios ? `${nome}: ${mensagem}` : mensagem);

    const products = productIds.map((id) => {
      const product = porId.get(id);
      if (!product) throw naoFazParte();
      const motivo = motivoDoFixo(product, hoje);
      if (motivo) throw recusa(product.name, motivo);
      return product;
    });

    const supplierIds = [...new Set(products.map((p) => p.source?.supplierId as number))];
    const fornecedores = await prisma.supplier.findMany({ where: { id: { in: supplierIds }, deletedAt: null }, select: { id: true, name: true } });
    if (fornecedores.length !== supplierIds.length) {
      throw new HttpError(409, 'O fornecedor ligado à fonte do item não existe mais.');
    }
    if (supplierIds.length > 1) {
      const nomes = fornecedores.map((f) => f.name).sort((a, b) => a.localeCompare(b, 'pt-BR')).join(', ');
      throw new HttpError(409, `Os itens escolhidos são de fornecedores diferentes (${nomes}). A PO é por fornecedor: envie uma PO para cada um.`);
    }
    const supplier = fornecedores[0] as { id: number; name: string };
    const recipients = await loadSupplierEmailRecipients(supplier.id);
    if (!recipients) {
      throw new HttpError(409, 'O fornecedor não tem contato com e-mail para receber a PO.');
    }
    await ForecastPoDiretaService.recusarSeJaHaPo(snapshotId, products, chavesDoEnvio, varios);
    return { products, supplier, recipients, naQuinzena };
  }

  /** `true` quando alguma das chaves ja tem PO gravada: e o MESMO envio sendo repetido. */
  private static async ehEnvioRepetido(chavesDoEnvio: string[] | null): Promise<boolean> {
    if (chavesDoEnvio === null || chavesDoEnvio.length === 0) return false;
    const existente = await prisma.forecastPurchaseOrder.findFirst({
      where: { requestKey: { in: chavesDoEnvio } },
      select: { id: true },
    });
    return existente !== null;
  }

  // Item que ja tem PO 'enviando'/'enviada' (ou decisao em 'po') nesta quinzena nao recebe outra: o primeiro na ordem pedida
  // gera o 409. PO 'falhou' nao bloqueia. Roda por ultimo para nao mudar a ordem das mensagens de elegibilidade. A checagem
  // atomica (sob lock) fica no `reservarLote`; esta serve para avisar ja na consulta de destinatarios.
  private static async recusarSeJaHaPo(
    snapshotId: number,
    products: Array<{ id: number; name: string }>,
    chavesDoEnvio: string[] | null,
    varios: boolean,
  ): Promise<void> {
    if (await ForecastPoDiretaService.ehEnvioRepetido(chavesDoEnvio)) return;
    const comPo = await ForecastPoDiretaService.produtosComPoAtiva(snapshotId, products.map((p) => p.id));
    const bloqueado = products.find((p) => comPo.has(p.id));
    if (bloqueado) throw ForecastPoDiretaService.recusaPoJaEnviada(bloqueado.name, varios);
  }

  /** Produtos da quinzena com PO 'enviando'/'enviada' ou decisao em 'po' (mesma regra do bloqueio, para fixos e cotados). */
  private static async produtosComPoAtiva(snapshotId: number, ids: number[]): Promise<Set<number>> {
    const [pos, decisoes] = await Promise.all([
      prisma.forecastPurchaseOrder.findMany({
        where: { snapshotId, productId: { in: ids }, status: { in: ['enviando', 'enviada'] } },
        select: { productId: true },
      }),
      prisma.forecastPurchaseDecision.findMany({
        where: { snapshotId, productId: { in: ids }, status: 'po' },
        select: { productId: true },
      }),
    ]);
    return new Set([...pos.map((p) => p.productId), ...decisoes.map((d) => d.productId)]);
  }

  // Itens COTADOS da quinzena que podem (ou nao) ir na PO conjunta com os itens de preco fechado do fornecedor `supplierId`.
  // Regra (D2): cotacao viva MAIS RECENTE vinculada ao item (a mesma de `decisao.cotacao`), sem PO enviada, com proposta VENCEDORA
  // viva do MESMO fornecedor e item disponivel na proposta. Sem efeito colateral. `excluir` = os itens de preco fechado do envio.
  private static async avaliarCotados(snapshotId: number, supplierId: number, excluir: number[]): Promise<CotadoElegivel[]> {
    const itens = await prisma.quoteRequestItem.findMany({
      where: { forecastSnapshotId: snapshotId, forecastProductId: { not: null }, deletedAt: null, quoteRequest: { deletedAt: null } },
      select: {
        id: true,
        forecastProductId: true,
        quantity: true,
        unit: true,
        quoteRequestId: true,
        quoteRequest: { select: { id: true, requestCode: true, purchaseOrderSentAt: true } },
      },
      orderBy: { quoteRequestId: 'asc' },
    });
    // productId -> itens da cotacao de MAIOR id (a mais recente) ligada a ele.
    const porProduto = new Map<number, { quoteRequest: (typeof itens)[number]['quoteRequest']; itens: typeof itens }>();
    for (const item of itens) {
      const productId = item.forecastProductId as number;
      if (excluir.includes(productId)) continue;
      const atual = porProduto.get(productId);
      if (atual && atual.quoteRequest.id === item.quoteRequestId) atual.itens.push(item);
      else porProduto.set(productId, { quoteRequest: item.quoteRequest, itens: [item] });
    }
    if (porProduto.size === 0) return [];

    const productIds = [...porProduto.keys()];
    const quoteRequestIds = [...new Set([...porProduto.values()].map((v) => v.quoteRequest.id))];
    const [respostas, viaParceiro, comPo, itensOutrasQuinzenas] = await Promise.all([
      prisma.quoteResponse.findMany({
        where: { quoteRequestId: { in: quoteRequestIds }, deletedAt: null, supplier: { deletedAt: null } },
        select: {
          id: true,
          quoteRequestId: true,
          supplierId: true,
          isWinner: true,
          offeredPrice: true,
          currency: true,
          offeredIncoterm: true,
          supplier: { select: { name: true } },
          items: { where: { deletedAt: null }, select: { quoteRequestItemId: true, quantity: true, isUnavailable: true } },
        },
      }),
      prisma.creditSupportRequest.findMany({
        where: { quoteRequestId: { in: quoteRequestIds }, isWinner: true },
        select: { quoteRequestId: true },
      }),
      ForecastPoDiretaService.produtosComPoAtiva(snapshotId, productIds),
      // Itens da MESMA cotacao ligados a OUTRA quinzena: a PO da proposta os leva a "PO enviada" junto (como na Comparacao).
      prisma.quoteRequestItem.findMany({
        where: { quoteRequestId: { in: quoteRequestIds }, deletedAt: null, forecastProductId: { not: null }, forecastSnapshotId: { not: snapshotId } },
        select: { id: true, quoteRequestId: true, forecastSnapshotId: true, forecastProductId: true },
      }),
    ]);
    const outras = itensOutrasQuinzenas.filter((i) => typeof i.forecastSnapshotId === 'number' && i.forecastSnapshotId !== snapshotId);
    const idsParaNome = [...new Set([...itens.map((i) => i.forecastProductId as number), ...outras.map((i) => i.forecastProductId as number)])];
    const nomes = new Map(
      (await prisma.forecastProduct.findMany({ where: { id: { in: idsParaNome } }, select: { id: true, name: true } })).map((p) => [p.id, p.name] as const),
    );
    const cotacoesViaParceiro = new Set(viaParceiro.map((c) => c.quoteRequestId));

    const avaliados = [...porProduto.entries()]
      .sort(([a], [b]) => a - b)
      .map(([productId, { quoteRequest, itens: itensDoProduto }]): CotadoElegivel => {
        const delaCotacao = respostas.filter((r) => r.quoteRequestId === quoteRequest.id);
        const vencedora = delaCotacao.find((r) => r.isWinner) ?? null;
        const base: CotadoElegivel = {
          productId,
          productName: nomes.get(productId) ?? `Produto ${productId}`,
          quoteRequestId: quoteRequest.id,
          requestCode: quoteRequest.requestCode,
          quoteResponseId: vencedora?.id ?? null,
          elegivel: false,
          motivo: null,
          quantidade: null,
          unidade: itensDoProduto[0]?.unit ?? null,
          preco: null,
          moeda: null,
          incoterm: null,
          tambemCobre: [],
        };
        const recusa = (motivo: string): CotadoElegivel => ({ ...base, motivo });

        if (quoteRequest.purchaseOrderSentAt !== null || comPo.has(productId)) return recusa(MENSAGEM_PO_JA_ENVIADA);
        if (delaCotacao.length === 0) return recusa('A cotação ainda não recebeu resposta de fornecedor.');
        if (cotacoesViaParceiro.has(quoteRequest.id)) {
          return recusa('A cotação foi decidida via parceiro (Credit Support). Envie a PO pela Comparação.');
        }
        if (!vencedora) return recusa('A cotação ainda não tem proposta vencedora. Defina o vencedor na Comparação.');
        if (vencedora.supplierId !== supplierId) {
          return recusa(`A proposta vencedora é de outro fornecedor (${vencedora.supplier.name}). A PO é por fornecedor.`);
        }
        const idsDoProduto = new Set(itensDoProduto.map((i) => i.id));
        const daProposta = vencedora.items.filter((i) => idsDoProduto.has(i.quoteRequestItemId));
        const disponiveis = daProposta.filter((i) => !i.isUnavailable && i.quantity > 0);
        if (disponiveis.length === 0) {
          return recusa(
            daProposta.length > 0 && daProposta.every((i) => i.isUnavailable)
              ? 'O fornecedor marcou o item como indisponível na proposta vencedora.'
              : 'A proposta vencedora não cobre este item.',
          );
        }
        // O que mais a proposta vencedora cobre nesta cotacao (vinculado ao Forecast): vai a "PO enviada" junto, marcado ou nao.
        const cobertos = new Set(vencedora.items.filter((i) => !i.isUnavailable && i.quantity > 0).map((i) => i.quoteRequestItemId));
        const juntos = new Map<string, ItemCobertoJunto>();
        for (const i of itens) {
          const outro = i.forecastProductId as number;
          if (i.quoteRequestId !== quoteRequest.id || !cobertos.has(i.id) || outro === productId || excluir.includes(outro)) continue;
          juntos.set(`${snapshotId}:${outro}`, { productId: outro, nome: nomes.get(outro) ?? `Produto ${outro}`, snapshotId, mesmaQuinzena: true });
        }
        for (const i of outras) {
          const outro = i.forecastProductId as number;
          if (i.quoteRequestId !== quoteRequest.id || !cobertos.has(i.id)) continue;
          const outraQuinzena = i.forecastSnapshotId as number;
          juntos.set(`${outraQuinzena}:${outro}`, { productId: outro, nome: nomes.get(outro) ?? `Produto ${outro}`, snapshotId: outraQuinzena, mesmaQuinzena: false });
        }
        return {
          ...base,
          elegivel: true,
          quantidade: disponiveis.reduce((soma, i) => soma + i.quantity, 0),
          preco: Number(vencedora.offeredPrice),
          moeda: vencedora.currency,
          incoterm: vencedora.offeredIncoterm,
          tambemCobre: [...juntos.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
        };
      });

    // Grupo: item cuja cotacao tambem leva a "PO enviada" um item da MESMA quinzena que nao pode entrar nesta PO (nao elegivel, ou
    // cotacao mais nova e dona dele) nao e elegivel: a PO sairia cobrindo um item que nao pode ir no mesmo envio. Repete ate estabilizar.
    let mudou = true;
    while (mudou) {
      mudou = false;
      for (const c of avaliados) {
        if (!c.elegivel) continue;
        const preso = c.tambemCobre.find((t) => {
          if (!t.mesmaQuinzena) return false;
          const par = avaliados.find((a) => a.productId === t.productId);
          return !par || par.quoteRequestId !== c.quoteRequestId || !par.elegivel;
        });
        if (!preso) continue;
        c.elegivel = false;
        c.motivo = `A cotação ${c.requestCode} também cobre ${preso.nome}, que não pode entrar nesta PO. Envie a PO pela Comparação.`;
        c.quantidade = null;
        c.preco = null;
        c.moeda = null;
        c.incoterm = null;
        c.tambemCobre = [];
        mudou = true;
      }
    }
    return avaliados;
  }

  // Confere os itens cotados do envio: cada um precisa estar elegivel AGORA e a proposta escolhida ser a vencedora atual. Qualquer
  // falha = 409 com o nome do item (padrao `recusa` dos fixos). So leitura.
  private static async elegibilidadeDosCotados(
    snapshotId: number,
    cotados: ForecastPoCotadoInput[],
    supplierId: number,
    fixos: number[],
    naQuinzena: Set<number>,
  ): Promise<CotadoValidado[]> {
    if (cotados.some((c) => !naQuinzena.has(c.productId))) throw naoFazParte();
    const avaliados = new Map((await ForecastPoDiretaService.avaliarCotados(snapshotId, supplierId, fixos)).map((a) => [a.productId, a] as const));
    const faltantes = cotados.filter((c) => !avaliados.has(c.productId)).map((c) => c.productId);
    const nomes =
      faltantes.length === 0
        ? new Map<number, string>()
        : new Map((await prisma.forecastProduct.findMany({ where: { id: { in: faltantes } }, select: { id: true, name: true } })).map((p) => [p.id, p.name] as const));

    const marcados = new Set(cotados.map((c) => c.productId));
    return cotados.map((c) => {
      const a = avaliados.get(c.productId);
      if (!a) {
        throw new HttpError(409, `${nomes.get(c.productId) ?? `Produto ${c.productId}`}: o item não tem cotação vinculada nesta quinzena.`);
      }
      if (!a.elegivel) throw new HttpError(409, `${a.productName}: ${a.motivo ?? 'o item cotado não pode entrar nesta PO.'}`);
      if (a.quoteResponseId !== c.quoteResponseId) {
        throw new HttpError(409, `${a.productName}: a proposta vencedora mudou. Atualize a tela e confira.`);
      }
      // D11: a PO e da proposta inteira. Item da MESMA quinzena que a cotacao tambem cobre precisa ir no mesmo envio.
      const faltando = a.tambemCobre.find((t) => t.mesmaQuinzena && !marcados.has(t.productId));
      if (faltando) {
        throw new HttpError(409, `A cotação ${a.requestCode} também cobre ${faltando.nome}: inclua-o na mesma PO ou envie a PO pela Comparação.`);
      }
      return {
        productId: a.productId,
        productName: a.productName,
        quoteRequestId: a.quoteRequestId,
        requestCode: a.requestCode,
        quoteResponseId: c.quoteResponseId,
        // So os de OUTRA quinzena: ficam como "PO enviada" sem estarem no envio e vao ao AuditLog da proposta.
        foraDoEnvio: a.tambemCobre.filter((t) => !t.mesmaQuinzena).map((t) => ({ productId: t.productId, snapshotId: t.snapshotId })),
      };
    });
  }

  /** Itens cotados da quinzena que podem ir junto na PO dos itens de preco fechado `productIds` (mesmo fornecedor). So leitura. */
  static async cotadosElegiveis(snapshotId: number, productIds: number[]) {
    const { supplier } = await ForecastPoDiretaService.elegibilidade(snapshotId, productIds);
    const cotados = await ForecastPoDiretaService.avaliarCotados(snapshotId, supplier.id, productIds);
    return { fornecedor: supplier.name, cotados };
  }

  // Caminho INVERSO da PO conjunta: parte da proposta VENCEDORA aberta na Comparacao e oferece os itens de preco fechado do mesmo
  // fornecedor, da mesma quinzena da cotacao e ainda sem PO. So leitura: o envio sai pelo `enviar` (que revalida tudo sob lock) e
  // nenhuma quantidade ou preco vem de parametro. Quinzena = a da cotacao (itens ligados ao Forecast e cobertos pela vencedora);
  // com mais de uma, a mais recente (baseDate, half, id). `disponivel: false` = so o motivo; o envio segue pela Comparacao normal.
  static async poConjuntaDaProposta(quoteResponseId: number): Promise<PoConjuntaDaProposta> {
    const proposta = await prisma.quoteResponse.findFirst({
      where: { id: quoteResponseId, deletedAt: null, supplier: { deletedAt: null }, quoteRequest: { deletedAt: null } },
      select: {
        id: true,
        quoteRequestId: true,
        supplierId: true,
        isWinner: true,
        supplier: { select: { name: true } },
        quoteRequest: { select: { id: true, purchaseOrderSentAt: true } },
        items: { where: { deletedAt: null }, select: { quoteRequestItemId: true, quantity: true, isUnavailable: true } },
      },
    });
    if (!proposta) throw new HttpError(404, 'Proposta não encontrada.');
    const indisponivel = (motivo: string | null, quinzena: { id: number; label: string } | null = null): PoConjuntaDaProposta => ({
      disponivel: false,
      motivo,
      snapshotId: quinzena?.id ?? null,
      quinzena: quinzena?.label ?? null,
      fornecedor: proposta.supplier.name,
      cotados: [],
      outraQuinzena: [],
      fixos: [],
    });

    const viaParceiro = await prisma.creditSupportRequest.findMany({
      where: { quoteRequestId: proposta.quoteRequestId, isWinner: true },
      select: { quoteRequestId: true },
    });
    if (viaParceiro.length > 0) return indisponivel('A cotação foi decidida via parceiro (Credit Support). Envie a PO pela Comparação.');
    if (!proposta.isWinner) return indisponivel('Esta proposta não é a vencedora da cotação.');

    const cobertos = new Set(proposta.items.filter((i) => !i.isUnavailable && i.quantity > 0).map((i) => i.quoteRequestItemId));
    const ligados = await prisma.quoteRequestItem.findMany({
      where: { quoteRequestId: proposta.quoteRequestId, deletedAt: null, forecastSnapshotId: { not: null }, forecastProductId: { not: null } },
      select: { id: true, forecastSnapshotId: true, forecastProductId: true },
    });
    const idsDeQuinzenas = [...new Set(ligados.filter((i) => cobertos.has(i.id)).map((i) => i.forecastSnapshotId as number))];
    // Cotacao fora do Forecast: sem motivo (o modal nao mostra nada, o envio segue pela Comparacao normal).
    if (idsDeQuinzenas.length === 0) return indisponivel(null);

    const quinzenas = await prisma.forecastSnapshot.findMany({
      where: { id: { in: idsDeQuinzenas }, deletedAt: null },
      select: { id: true, label: true, baseDate: true, half: true },
    });
    const quinzena = [...quinzenas].sort(
      (a, b) => b.baseDate.getTime() - a.baseDate.getTime() || b.half - a.half || b.id - a.id,
    )[0];
    if (!quinzena) return indisponivel(null);
    if (proposta.quoteRequest.purchaseOrderSentAt !== null) return indisponivel(MENSAGEM_PO_JA_ENVIADA, quinzena);

    // Mesma avaliacao do envio (sem itens de preco fechado a excluir): o grupo D11 da cotacao precisa estar inteiro elegivel.
    const avaliados = await ForecastPoDiretaService.avaliarCotados(quinzena.id, proposta.supplierId, []);
    const daCotacao = avaliados.filter((a) => a.quoteRequestId === proposta.quoteRequestId);
    const elegiveis = daCotacao.filter((a) => a.elegivel && a.quoteResponseId === proposta.id);
    if (elegiveis.length === 0) {
      const recusado = daCotacao.find((a) => !a.elegivel && a.motivo);
      return indisponivel(
        recusado ? `${recusado.productName}: ${recusado.motivo}` : 'Nenhum item desta cotação pode entrar na PO conjunta.',
        quinzena,
      );
    }
    const cotados = elegiveis.map((a) => ({ productId: a.productId, productName: a.productName, quoteResponseId: proposta.id }));
    const outraQuinzena = new Map<string, { productId: number; nome: string; snapshotId: number }>();
    for (const a of elegiveis) {
      for (const t of a.tambemCobre) {
        if (!t.mesmaQuinzena) outraQuinzena.set(`${t.snapshotId}:${t.productId}`, { productId: t.productId, nome: t.nome, snapshotId: t.snapshotId });
      }
    }

    const fixos = await ForecastPoDiretaService.fixosDoMesmoFornecedor(
      quinzena.id,
      proposta.supplierId,
      new Set(ligados.filter((i) => i.forecastSnapshotId === quinzena.id).map((i) => i.forecastProductId as number)),
    );
    return {
      disponivel: true,
      motivo: null,
      snapshotId: quinzena.id,
      quinzena: quinzena.label,
      fornecedor: proposta.supplier.name,
      cotados,
      outraQuinzena: [...outraQuinzena.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
      fixos,
    };
  }

  // Produtos de preco fechado do fornecedor que estao na quinzena (e nao sao itens da cotacao), cada um com a elegibilidade e a
  // quantidade de referencia. Mesmas regras do envio: motivoDoFixo, lista de compra da quinzena e PO ativa/decisao 'po'.
  private static async fixosDoMesmoFornecedor(snapshotId: number, supplierId: number, dosCotados: ReadonlySet<number>): Promise<FixoDaProposta[]> {
    const snapshot = await prisma.forecastSnapshot.findFirst({ where: { id: snapshotId, deletedAt: null }, select: { id: true, products: true } });
    if (!snapshot) return [];
    const candidatos = [
      ...new Set(
        (snapshot.products as unknown as FrozenProduct[]).map((p) => p.productId).filter((id): id is number => typeof id === 'number' && !dosCotados.has(id)),
      ),
    ];
    if (candidatos.length === 0) return [];
    const linhas = (
      await prisma.forecastProduct.findMany({
        where: { id: { in: candidatos }, fixedPriceFlag: true, source: { supplierId } },
        select: {
          id: true,
          name: true,
          isActive: true,
          fixedPriceFlag: true,
          fixedPrice: true,
          fixedPriceCurrency: true,
          fixedPriceIncoterm: true,
          fixedPriceValidUntil: true,
          source: { select: { supplierId: true } },
        },
      })
    ).filter((p) => p.fixedPriceFlag && p.source?.supplierId === supplierId);
    if (linhas.length === 0) return [];

    const ids = linhas.map((p) => p.id);
    const [relatorio, comPo, decisoes] = await Promise.all([
      ForecastSnapshotService.getRelatorioCompras(snapshotId),
      ForecastPoDiretaService.produtosComPoAtiva(snapshotId, ids),
      prisma.forecastPurchaseDecision.findMany({ where: { snapshotId, productId: { in: ids } }, select: { productId: true, quantityKg: true } }),
    ]);
    const analises = new Map(decisoes.map((d) => [d.productId, Number(d.quantityKg)] as const));
    const hoje = todayKeyInSaoPaulo(new Date());

    return linhas
      .map((p): FixoDaProposta => {
        const item = itemDaListaDeCompra(relatorio, p.id);
        let motivo = motivoDoFixo(p, hoje);
        if (!motivo && !item) motivo = 'O item não está na lista de compra desta quinzena.';
        // Status 'po' congelado da planilha importada: ja ha PO fora do sistema.
        if (!motivo && (comPo.has(p.id) || item?.status === 'po')) motivo = MENSAGEM_PO_JA_ENVIADA;
        const analise = analises.get(p.id) ?? 0;
        return {
          productId: p.id,
          nome: p.name,
          elegivel: motivo === null,
          motivo,
          referenciaKg: analise > 0 ? analise : (item?.quantidadeFinal ?? 0),
          origem: analise > 0 ? 'analise' : 'sugerida',
          preco: p.fixedPrice === null ? null : Number(p.fixedPrice),
          moeda: p.fixedPriceCurrency,
          incoterm: p.fixedPriceIncoterm,
          validoAte: p.fixedPriceValidUntil === null ? null : dbDateToKey(p.fixedPriceValidUntil),
        };
      })
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  }

  private static recusaPoJaEnviada(nome: string, varios: boolean): HttpError {
    return new HttpError(409, varios ? `${nome}: ${MENSAGEM_PO_JA_ENVIADA}` : MENSAGEM_PO_JA_ENVIADA);
  }

  /** Quem recebe a PO direta (Para/Cc), a MESMA lista que o envio usa. Admin e comprador (rota). So leitura. */
  // `cotados` (PO conjunta): valida tambem os itens cotados, para o modal avisar o bloqueio antes do formulario.
  static async destinatarios(snapshotId: number, productIds: number[], cotados: ForecastPoCotadoInput[] = []) {
    const { supplier, recipients, naQuinzena } = await ForecastPoDiretaService.elegibilidade(snapshotId, productIds);
    if (cotados.length > 0) {
      await ForecastPoDiretaService.elegibilidadeDosCotados(snapshotId, cotados, supplier.id, productIds, naQuinzena);
    }
    return {
      fornecedor: supplier.name,
      to: { name: recipients.to.name, email: recipients.to.email },
      contactCc: recipients.contactCc.map((c) => ({ name: c.name, email: c.email })),
      comexCc: recipients.comexCc.map((c) => c.email),
      cc: recipients.cc.map((c) => c.email),
    };
  }

  static async enviar(
    snapshotId: number,
    input: ForecastPoPrecoFechadoInput,
    user: UsuarioDoEnvio | null,
  ): Promise<EnvioPoDireta> {
    const { itens, chaveEnvio, cotados: cotadosPedidos = [], ...payload } = input;
    const userId = user?.id ?? null;
    const productIds = itens.map((i) => i.productId);
    const varios = productIds.length > 1;

    // Um item: a chave do envio e a da PO. Varios: uma chave por PO, derivada (`<chave>-<produto>`), para o mesmo envio repetido
    // reconhecer a lista inteira.
    const chaveDoItem = (productId: number) => (varios ? `${chaveEnvio}-${productId}` : chaveEnvio);
    const chaves = productIds.map(chaveDoItem);

    const { products, supplier, recipients, naQuinzena } = await ForecastPoDiretaService.elegibilidade(snapshotId, productIds, chaves);

    // PO conjunta: o envio repetido (mesma chaveEnvio) nao revalida nem remarca os cotados (a cotacao ja esta em "PO enviada").
    const cotados =
      cotadosPedidos.length > 0 && !(await ForecastPoDiretaService.ehEnvioRepetido(chaves))
        ? await ForecastPoDiretaService.elegibilidadeDosCotados(snapshotId, cotadosPedidos, supplier.id, productIds, naQuinzena)
        : [];

    // Mesma referencia do PUT da decisao: so item da lista de compra desta quinzena (e o que o relatorio mostra).
    const relatorio = await ForecastSnapshotService.getRelatorioCompras(snapshotId);
    const referencias = new Map<number, ReferenciaDecisao>();
    for (const product of products) {
      const item = itemDaListaDeCompra(relatorio, product.id);
      if (!item) {
        throw new HttpError(400, varios ? `${product.name}: o item não está na lista de compra desta quinzena.` : 'O item não está na lista de compra desta quinzena.');
      }
      // Status 'po' congelado da planilha importada: ja ha PO fora do sistema (exceto o MESMO envio repetido).
      if (item.status === 'po' && !(await ForecastPoDiretaService.ehEnvioRepetido(chaves))) {
        throw ForecastPoDiretaService.recusaPoJaEnviada(product.name, varios);
      }
      referencias.set(product.id, { sugeridaKg: item.quantidadeFinal, demandaKg: item.demanda, manual: false });
    }

    const reservas: ReservaPoInput[] = products.map((product, indice) => ({
      snapshotId,
      productId: product.id,
      supplierId: supplier.id,
      supplierName: supplier.name,
      quantityKg: (itens[indice] as { quantidadeKg: number }).quantidadeKg,
      unitPrice: product.fixedPrice === null ? null : Number(product.fixedPrice),
      currency: product.fixedPriceCurrency,
      incoterm: product.fixedPriceIncoterm,
      requestKey: chaveDoItem(product.id),
      userId,
    }));
    // Checagem atomica (sob o advisory lock do item) contra a corrida de duas abas/usuarios.
    const reserva = await ForecastPurchaseOrderService.reservarLote(reservas, { semOutraPoAtiva: true });
    const poIds = reserva.pos.map((p) => p.id);
    const primeira = poIds[0] as number;

    const copia = recipients.cc.map((c) => c.email);
    const base = { fornecedor: supplier.name, para: recipients.to.email, copia };

    if (reserva.jaExistia) {
      const status = reserva.pos.map((p) => p.status);
      if (status.every((s) => s === 'enviada')) {
        const decisoes = await prisma.forecastPurchaseDecision.findMany({
          where: { snapshotId, productId: { in: productIds } },
          select: { productId: true, finalKg: true, status: true },
        });
        const porProduto = new Map(decisoes.map((d) => [d.productId, d] as const));
        const itensEnviados = reserva.pos.map((po) => {
          const d = porProduto.get(po.productId);
          return {
            productId: po.productId,
            purchaseOrderId: po.id,
            qtdFinalKg: d?.finalKg == null ? null : Number(d.finalKg),
            statusDaDecisao: d?.status ?? null,
          };
        });
        return {
          ...base,
          purchaseOrderId: primeira,
          purchaseOrderIds: poIds,
          jaEnviada: true,
          registro: 'ok',
          qtdFinalKg: itensEnviados[0]?.qtdFinalKg ?? null,
          statusDaDecisao: itensEnviados[0]?.statusDaDecisao ?? null,
          itens: itensEnviados,
          cotados: [],
        };
      }
      if (status.some((s) => s === 'enviando')) {
        throw new HttpError(409, 'Este envio ainda está em andamento. Aguarde e confira o status dos itens.');
      }
      throw new HttpError(409, 'Este envio falhou. Abra o envio de novo para tentar outra vez.');
    }

    const nomes = [...products.map((p) => p.name), ...cotados.map((c) => c.productName)].join(', ');
    const conjunta = cotados.length > 0;
    const quoteRequestIds = [...new Set(cotados.map((c) => c.quoteRequestId))];
    const quoteResponseIds = [...new Set(cotados.map((c) => c.quoteResponseId))];
    try {
      await sendPurchaseOrderEmail({
        payload,
        quoteRequest: null,
        produtoSemCotacao: nomes.length > ASSUNTO_NOMES_MAX ? `${nomes.slice(0, ASSUNTO_NOMES_MAX - 1)}…` : nomes,
        recipient: { name: recipients.to.name, email: recipients.to.email },
        cc: recipients.cc,
        user,
        templateVars: {
          forecastPurchaseOrderId: primeira,
          forecastPurchaseOrderIds: poIds,
          snapshotId,
          productIds,
          supplierId: supplier.id,
          supplierContactId: recipients.to.id,
          ccSupplierContactIds: recipients.contactCc.map((c) => c.id),
          ...(conjunta ? { via: 'po-conjunta', cotadoProductIds: cotados.map((c) => c.productId), quoteRequestIds, quoteResponseIds } : {}),
        },
        related: { type: 'forecast_purchase_order', id: String(primeira) },
        audit: {
          entityType: 'forecast_purchase_order',
          entityId: primeira,
          metadata: {
            via: conjunta ? 'po-conjunta' : 'po-direta',
            purchaseOrderIds: poIds,
            itensNaPo: poIds.length,
            ...(conjunta ? { cotadoProductIds: cotados.map((c) => c.productId), quoteRequestIds, quoteResponseIds } : {}),
          },
        },
      });
    } catch (error) {
      // HttpError = recusado antes de enviar (PDF, forwarder) ou envio que falhou: nada saiu, as POs deixam de valer.
      // Qualquer outro erro pode ter acontecido DEPOIS do e-mail sair: nao marca falha (evita reenvio em dobro).
      if (error instanceof HttpError) {
        for (const id of poIds) {
          await ForecastPurchaseOrderService.falhar(id, userId, `http_${error.status}`).catch((e: unknown) =>
            logger.error({ purchaseOrderId: id, reason: e instanceof Error ? e.message : String(e) }, 'Falha ao marcar a PO direta como falhou.'),
          );
        }
        throw error;
      }
      logger.error(
        { purchaseOrderIds: poIds, reason: error instanceof Error ? error.message : String(error) },
        'Erro inesperado no envio da PO direta; as POs seguem em envio (o e-mail pode ter saido).',
      );
      throw new HttpError(500, 'Não foi possível confirmar o envio da PO. Confira a caixa de saída antes de tentar de novo.');
    }

    // E-mail ja saiu: registrar (soma na Qtd. final e status) cada item, com 1 nova tentativa; se algum ainda falhar, devolve
    // `pendente` (nunca 5xx). Cada PO tem a sua transacao: um item que falha nao desfaz os outros.
    const resultados: Array<{ po: { id: number; productId: number }; concluida: PoConcluida | null }> = [];
    for (const po of reserva.pos) {
      let concluida: PoConcluida | null = null;
      for (let tentativa = 1; tentativa <= 2 && concluida === null; tentativa += 1) {
        try {
          concluida = await ForecastPurchaseOrderService.concluir(po.id, userId, referencias.get(po.productId) ?? null);
        } catch (error) {
          logger.error(
            { purchaseOrderId: po.id, tentativa, reason: error instanceof Error ? error.message : String(error) },
            'Falha ao registrar a PO direta enviada; e-mail ja enviado.',
          );
        }
      }
      resultados.push({ po, concluida });
    }

    // Itens cotados: NUNCA viram `ForecastPurchaseOrder` nem somam na Qtd. final (a cotacao ja gravou a quantidade). Marca a
    // cotacao como "PO enviada" e leva a decisao a 'po' pelo mesmo caminho da PO da Comparacao. Uma vez por cotacao.
    const registroDosCotados = new Map<number, boolean>();
    for (const cotado of cotados) {
      if (registroDosCotados.has(cotado.quoteRequestId)) continue;
      let ok = false;
      for (let tentativa = 1; tentativa <= 2 && !ok; tentativa += 1) {
        try {
          ok = await registrarPoDaCotacao(cotado.quoteRequestId, cotado.quoteResponseId, userId);
        } catch (error) {
          logger.error(
            { quoteRequestId: cotado.quoteRequestId, tentativa, reason: error instanceof Error ? error.message : String(error) },
            'Falha ao registrar a PO conjunta na cotacao; e-mail ja enviado.',
          );
        }
      }
      registroDosCotados.set(cotado.quoteRequestId, ok);
      // Rastro na cotacao (so ids; nunca preco): a tela da cotacao mostra que a PO saiu junto com a PO direta.
      try {
        await AuditLogService.log({
          entityType: 'quote_response',
          entityId: cotado.quoteResponseId,
          action: 'purchase_order',
          performedById: userId,
          metadata: {
            via: 'po-conjunta',
            quoteRequestId: cotado.quoteRequestId,
            forecastPurchaseOrderIds: poIds,
            productIds: cotados.filter((c) => c.quoteRequestId === cotado.quoteRequestId).map((c) => c.productId),
            // D11: itens de outra quinzena que a proposta tambem levou a "PO enviada" (a PO e da proposta inteira); omitido quando nao ha.
            ...(cotado.foraDoEnvio.length > 0 ? { alemDosEnviados: cotado.foraDoEnvio } : {}),
          },
        });
      } catch (error) {
        logger.error(
          { quoteRequestId: cotado.quoteRequestId, reason: error instanceof Error ? error.message : String(error) },
          'Falha ao auditar a PO conjunta na cotacao; e-mail ja enviado.',
        );
      }
    }
    const cotadosEnviados: CotadoEnviado[] = cotados.map((c) => ({
      productId: c.productId,
      quoteRequestId: c.quoteRequestId,
      requestCode: c.requestCode,
      registro: registroDosCotados.get(c.quoteRequestId) ? 'ok' : 'pendente',
    }));

    const itensEnviados: ItemEnviadoPoDireta[] = resultados.map(({ po, concluida }) => ({
      productId: po.productId,
      purchaseOrderId: po.id,
      qtdFinalKg: concluida?.finalKg ?? null,
      statusDaDecisao: concluida?.status ?? null,
    }));
    return {
      ...base,
      purchaseOrderId: primeira,
      purchaseOrderIds: poIds,
      jaEnviada: false,
      registro: resultados.some((r) => r.concluida === null) || cotadosEnviados.some((c) => c.registro === 'pendente') ? 'pendente' : 'ok',
      qtdFinalKg: itensEnviados[0]?.qtdFinalKg ?? null,
      statusDaDecisao: itensEnviados[0]?.statusDaDecisao ?? null,
      itens: itensEnviados,
      cotados: cotadosEnviados,
    };
  }
}
