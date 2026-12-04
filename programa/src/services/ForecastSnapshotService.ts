import { Prisma } from '@prisma/client';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import {
  FORECAST_MAX_DIVERGENCES,
  FORECAST_ORIGIN_DBCORP,
  FORECAST_PENDENTES_PREFIXOS_AMOSTRA,
} from '../constants/forecast';
import {
  anexarDecisoesAoRelatorio,
  paraDecisaoCompraData,
  produtosComDecisao,
  type DecisaoCompraData,
} from '../utils/forecastDecisaoCompra';
import {
  agruparPorFonte,
  candidatoDoProduto,
  chaveDaFonte,
  montarCandidatosCotacao,
  type CandidatoComFonte,
  type CandidatosAgrupados,
} from '../utils/forecastCandidatosCotacao';
import { calcular, conferir, type Divergencia } from '../utils/forecastEngine';
import { gruposDasLinhas } from '../utils/forecastGruposEquivalencia';
import { mapaForaDaMedia, marcasNaJanela } from '../utils/forecastMesesAtipicos';
import {
  codigosPendentes,
  estadoDoPendente,
  situacaoPendenteValida,
  type CadastroDeCodigos,
  type PendentesResultado,
  type SituacaoPendente,
} from '../utils/forecastPendentes';
import type { Entradas, Produto, Quinzena } from '../utils/forecastTypes';
import {
  montarRelatorioCompras,
  type EmbalagemCadastrada,
  type RelatorioCompras,
} from '../utils/forecastRelatorioCompras';
import { anexarOcasioesAoRelatorio, ocasioesDaPoHojePorLinha, type OcasioesDaPoHoje, type OcasioesDoCalculo } from '../utils/forecastRelatorioComprasOcasioes';
import {
  gerarXlsxRelatorioCompras,
  nomeArquivoRelatorioCompras,
} from '../utils/forecastRelatorioComprasXlsx';
import { gerarXlsxForecastMacro, nomeArquivoForecastMacro } from '../utils/forecastMacroXlsx';
import { dateKeyToDbDate, dbDateToKey, todayKeyInSaoPaulo } from '../utils/supplierDocumentDates';
import { HttpError } from '../utils/http';
import { AuditLogService } from './AuditLogService';
import { ForecastDemandaComercialService } from './ForecastDemandaComercialService';
import { ForecastGrupoEquivalenciaService } from './ForecastGrupoEquivalenciaService';
import { ForecastMesesAtipicosService } from './ForecastMesesAtipicosService';
import { ForecastOcasioesService } from './ForecastOcasioesService';
import { CADASTRO_TX_OPTIONS, isCadastroOcupado } from './ForecastProductCadastroService';
import { ForecastProductService } from './ForecastProductService';
import { ForecastSobDemandaService } from './ForecastSobDemandaService';

export interface ForecastPendentesData extends PendentesResultado {
  // false = quinzena da planilha: nao ha relatorio DBCorp para comparar com o cadastro.
  aplicavel: boolean;
  snapshotId: number;
  label: string;
}

type Db = Prisma.TransactionClient;

// Produto congelado na quinzena: o do motor + o id do cadastro quando existia na importacao. `pendenteCadastro` (FZ4) so
// existe na linha de codigo pendente do DBCorp (sem produto e sem fonte); quinzena antiga nao tem a chave.
export type FrozenProduct = Produto & { productId?: number | null; pendenteCadastro?: SituacaoPendente };

export type SnapshotOrigin = 'planilha' | 'dbcorp';

export interface SnapshotFileInfo {
  kind: string;
  fileName: string;
  sha256: string;
  rows: number;
  // Regra do FUP aplicada (ex.: 'F3'); ausente = D2 (quinzenas antigas).
  regra?: string;
  // So no arquivo 'fup' (PR 5A): prazo das chegadas estimadas usado no calculo, por fonte (so as fontes com linha
  // estimada). Ausente = 35 dias para todas.
  estimativa?: {
    padrao: { prontidaoDias: number; etdDias: number };
    porFonte: Array<{ sourceId: number; nome: string; prontidaoDias: number; etdDias: number }>;
  };
}

interface SnapshotMonths {
  consumo: string[];
  chegada: string[];
  programacao: string[];
}

export interface ForecastConferencia {
  celulas: number;
  batem: number;
  porColuna: Record<string, { celulas: number; batem: number }>;
  totalDivergencias: number;
  divergencias: Divergencia[];
}

// Conferencia motor x valores que o Excel gravou. Compara SEMPRE com a regra da planilha (AG = maior
// entre Q e P, quinzena 2) e a regra AL da planilha (sem somar a chegada do 5o mes): o Excel nao conhece
// a regra "1a quinzena" nem a regra AL do Comex, entao comparar com elas geraria divergencia que nao e
// erro do motor. Pelo mesmo motivo NAO passa `mesesForaDaMedia` (PR 6c): a marca de mes atipico e decisao do Comex, nao
// do Excel; a conferencia continua sobre as medias da planilha, com ou sem marcas no cadastro.
export function conferenciaDaQuinzena(q: Quinzena, hoje: string): ForecastConferencia {
  const linhas = calcular(q, { hoje, quinzena: 2, somarChegada5oMes: false });
  const resultado = conferir(q, linhas);
  return {
    celulas: resultado.celulas,
    batem: resultado.batem,
    porColuna: resultado.porColuna,
    totalDivergencias: resultado.divergencias.length,
    divergencias: resultado.divergencias.slice(0, FORECAST_MAX_DIVERGENCES),
  };
}

const LABEL_HALF = /^\d{2}-([12])$/;

export function halfDoRotulo(label: string): 1 | 2 {
  const match = LABEL_HALF.exec(label);
  if (!match) {
    throw new HttpError(400, 'Rotulo da quinzena invalido (use o formato NN-q, ex.: 10-2).');
  }
  return match[1] === '1' ? 1 : 2;
}

const asJson = (value: unknown) => value as Prisma.InputJsonValue;

// Texto congelado com trim; vazio, so espacos ou ausente -> null.
const textoOuNulo = (value: string | undefined): string | null => value?.trim() || null;

export class ForecastSnapshotService {
  // 409 quando ja existe quinzena nao deletada com o mesmo rotulo (o Prisma nao expressa unique parcial).
  static async assertLabelFree(db: Db, label: string): Promise<void> {
    const existing = await db.forecastSnapshot.findFirst({
      where: { label, deletedAt: null },
      select: { id: true },
    });
    if (existing) {
      throw new HttpError(409, `Ja existe uma quinzena ${label}.`);
    }
  }

  // Congela a quinzena (origem planilha ou dbcorp). `quinzena.produtos` pode carregar `productId`.
  static async createFromParsed(
    tx: Db,
    quinzena: Quinzena,
    origin: SnapshotOrigin,
    files: SnapshotFileInfo[],
    userId: number | null,
  ) {
    const half = halfDoRotulo(quinzena.id);
    await ForecastSnapshotService.assertLabelFree(tx, quinzena.id);

    const months: SnapshotMonths = {
      consumo: quinzena.mesesConsumo,
      chegada: quinzena.mesesChegada,
      programacao: quinzena.mesesProgramacao,
    };
    return tx.forecastSnapshot.create({
      data: {
        label: quinzena.id,
        baseDate: dateKeyToDbDate(quinzena.dataBase),
        half,
        origin,
        months: asJson(months),
        products: asJson(quinzena.produtos),
        inputs: asJson(quinzena.entradas),
        ...(origin === 'planilha' ? { expected: asJson(quinzena.esperado) } : {}),
        files: asJson(files),
        createdById: userId,
      },
    });
  }

  // Exclui a quinzena (soft delete: deletedAt). Mesma advisory lock dos dois imports, que criam quinzenas: um import em
  // andamento termina antes (e a exclusao ve a quinzena recem-criada) ou comeca depois (e ve o rotulo livre). Nao
  // desfaz o que a importacao gravou (cadastro, historico de vendas, prazos). Ja excluida/inexistente = 404 sem gravar
  // nem auditar. O AuditLog guarda so rotulo (NN-q), data base, origem e metade: nunca dados da quinzena (estoque,
  // vendas, nomes de produto e observacoes sao texto livre).
  static async excluir(id: number, userId: number | null) {
    try {
      return await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'forecast:import'}))`;

        const atual = await tx.forecastSnapshot.findFirst({
          where: { id, deletedAt: null },
          select: { id: true, label: true, baseDate: true, origin: true, half: true },
        });
        if (!atual) throw new HttpError(404, 'Quinzena nao encontrada.');

        const { count } = await tx.forecastSnapshot.updateMany({
          where: { id, deletedAt: null },
          data: { deletedAt: new Date() },
        });
        if (count === 0) throw new HttpError(404, 'Quinzena nao encontrada.');

        await AuditLogService.log(
          {
            entityType: 'forecast_snapshot',
            entityId: id,
            action: 'soft_delete',
            performedById: userId,
            metadata: {
              label: atual.label,
              baseDate: dbDateToKey(atual.baseDate),
              origin: atual.origin,
              half: atual.half,
            },
          },
          tx,
        );
        return { id, label: atual.label, excluida: true as const };
      }, CADASTRO_TX_OPTIONS);
    } catch (error) {
      if (isCadastroOcupado(error)) {
        throw new HttpError(503, 'Há uma importação do Forecast em andamento. Tente de novo em instantes.');
      }
      throw error;
    }
  }

  // Observacao (coluna OBS.) de um item no painel. Grava no produto congelado da quinzena (o painel e o relatorio leem de
  // la) e, SO quando a quinzena e a mais recente, no cadastro (`ForecastProduct.notes`): e de la que o proximo import
  // DBCorp puxa a observacao, entao editar uma quinzena antiga nao desfaz a da atual. Nao e entrada do motor (o calculo
  // nao muda). Lock por quinzena: duas edicoes de itens diferentes nao se atropelam no Json. O AuditLog guarda so o
  // tamanho do texto, nunca o texto (observacao e texto livre).
  static async gravarObservacao(id: number, productId: number, observacao: string, userId: number | null) {
    const texto = observacao.trim();
    try {
      return await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`forecast:obs:${id}`}))`;

        const snapshot = await tx.forecastSnapshot.findFirst({
          where: { id, deletedAt: null },
          select: { id: true, label: true, products: true },
        });
        if (!snapshot) throw new HttpError(404, 'Quinzena nao encontrada.');

        const produtos = snapshot.products as unknown as FrozenProduct[];
        const indice = produtos.findIndex((p) => p.productId === productId);
        if (indice < 0) throw new HttpError(404, 'Item fora do cadastro do Forecast nesta quinzena.');

        const antes = produtos[indice].obs ?? '';
        const atualizados = produtos.map((p, i) => (i === indice ? { ...p, obs: texto } : p));
        await tx.forecastSnapshot.update({ where: { id }, data: { products: asJson(atualizados) } });

        const maisRecente = await tx.forecastSnapshot.findFirst({
          where: { deletedAt: null },
          orderBy: [{ baseDate: 'desc' }, { id: 'desc' }],
          select: { id: true },
        });
        const cadastroAtualizado = maisRecente?.id === id;
        if (cadastroAtualizado) {
          const { count } = await tx.forecastProduct.updateMany({
            where: { id: productId },
            data: { notes: texto === '' ? null : texto },
          });
          if (count === 0) throw new HttpError(404, 'Produto nao encontrado no cadastro do Forecast.');
        }

        await AuditLogService.log(
          {
            entityType: 'forecast_snapshot',
            entityId: id,
            action: 'update_obs',
            performedById: userId,
            metadata: {
              label: snapshot.label,
              productId,
              caracteresAntes: antes.length,
              caracteresDepois: texto.length,
              cadastroAtualizado,
            },
          },
          tx,
        );
        return { productId, observacao: texto, cadastroAtualizado };
      }, CADASTRO_TX_OPTIONS);
    } catch (error) {
      if (isCadastroOcupado(error)) {
        throw new HttpError(503, 'Há uma operação do Forecast em andamento. Tente de novo em instantes.');
      }
      throw error;
    }
  }

  // Lista sem os Json grandes (products/inputs/expected).
  static async list() {
    return prisma.forecastSnapshot.findMany({
      where: { deletedAt: null },
      orderBy: [{ baseDate: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        label: true,
        baseDate: true,
        half: true,
        origin: true,
        months: true,
        files: true,
        createdById: true,
        createdAt: true,
      },
    });
  }

  // Quinzena congelada (nao deletada) montada para o motor; 404 quando nao existe. So leitura.
  private static async carregarQuinzena(id: number) {
    const snapshot = await prisma.forecastSnapshot.findFirst({ where: { id, deletedAt: null } });
    if (!snapshot) {
      throw new HttpError(404, 'Quinzena nao encontrada.');
    }

    const months = snapshot.months as unknown as SnapshotMonths;
    const produtos = snapshot.products as unknown as FrozenProduct[];
    const files = snapshot.files as unknown as SnapshotFileInfo[];
    const quinzena: Quinzena = {
      id: snapshot.label,
      arquivo: files[0]?.fileName ?? '',
      dataBase: dbDateToKey(snapshot.baseDate),
      mesesConsumo: months.consumo,
      mesesChegada: months.chegada,
      mesesProgramacao: months.programacao,
      produtos,
      entradas: snapshot.inputs as unknown as Entradas,
      esperado: (snapshot.expected ?? {}) as unknown as Quinzena['esperado'],
    };
    const half: 1 | 2 = snapshot.half === 1 ? 1 : 2;
    return { snapshot, months, produtos, files, quinzena, half };
  }

  // Meses atipicos (PR 6c): marcas do cadastro ATUAL, 1 consulta; so as que cabem na janela de vendas da quinzena
  // entram na media. Sem marca, o calculo e o mesmo de antes.
  private static async marcasDaQuinzena(produtos: FrozenProduct[], dataBase: string) {
    const productIds = produtos.flatMap((p) => (p.productId != null ? [p.productId] : []));
    const marcas = await ForecastMesesAtipicosService.doProdutos(productIds);
    const mesesForaDaMedia = mapaForaDaMedia(
      produtos,
      new Map([...marcas].map(([id, lista]) => [id, lista.map((m) => m.anoMes)])),
      dataBase,
    );
    return { marcas, mesesForaDaMedia };
  }

  // Ocasioes do lead time (PR 3): falha em qualquer etapa nunca derruba a rota; devolve o `fallback` e avisa. O log leva so
  // o id da quinzena e o tipo do erro (nunca nome nem observacao de ocasiao).
  private static async comFallbackDeOcasioes<T>(snapshotId: number, mensagem: string, fn: () => T | Promise<T>, fallback: () => T): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      logger.warn({ snapshotId, erro: error instanceof Error ? error.name : 'desconhecido' }, mensagem);
      return fallback();
    }
  }

  // Quinzena calculada pelo motor (+ conferencia com o Excel quando a origem e a planilha).
  static async getCalculated(id: number, hoje?: string) {
    return (await ForecastSnapshotService.calcularComOcasioes(id, hoje, true)).calc;
  }

  // Corpo de getCalculated + o contexto das ocasioes (carregado depois de carregarQuinzena: o 404 segue sem consulta extra).
  // `comMemoria`: so o painel (getCalculated) calcula o bloco por linha; o relatorio (e a decisao de compra) nao precisa.
  private static async calcularComOcasioes(id: number, hoje: string | undefined, comMemoria: boolean) {
    const { snapshot, months, produtos, files, quinzena, half } = await ForecastSnapshotService.carregarQuinzena(id);

    const hojeKey = hoje ?? todayKeyInSaoPaulo(new Date());
    const produtoPorLinha = new Map(produtos.map((p) => [p.linha, p]));
    const productIds = produtos.flatMap((p) => (p.productId != null ? [p.productId] : []));
    // Compra sob demanda: marca do cadastro ATUAL (nao congelada na quinzena), 1 consulta por produto.
    const sobDemanda = await ForecastSobDemandaService.regrasDosProdutos(productIds);
    // Grupos de equivalencia (PR 6b): vinculo do cadastro ATUAL (nao congelado na quinzena), 1 consulta.
    const gruposDosProdutos = await ForecastGrupoEquivalenciaService.gruposDosProdutos(productIds);
    const { marcas, mesesForaDaMedia } = await ForecastSnapshotService.marcasDaQuinzena(produtos, quinzena.dataBase);
    const calculadas = calcular(quinzena, { hoje: hojeKey, quinzena: half, mesesForaDaMedia });
    // Linhas pendentes de cadastro (FZ4): estado derivado do cadastro ATUAL, 1 consulta e so quando ha linha marcada
    // (quinzena antiga/da planilha nao consulta nada e sai igual). Nada disso altera a linha congelada nem o calculo.
    const cadastroAtual: CadastroDeCodigos | null = produtos.some((p) => situacaoPendenteValida(p.pendenteCadastro))
      ? await ForecastProductService.cadastroDeCodigos()
      : null;
    // Cadastro ATUAL lido UMA vez por requisicao; null = nenhuma ocasiao ativa (saida igual a de antes).
    const ocasioes = await ForecastSnapshotService.comFallbackDeOcasioes<OcasioesDoCalculo | null>(
      id,
      'Eventos estrangeiros do lead time indisponiveis; relatorio sem o bloco.',
      () => ForecastOcasioesService.contextoDoCalculo(produtos.map((p) => p.fonte)),
      () => ({ indisponivel: true }),
    );
    // Memoria de calculo (so no painel): dado ruim descarta o bloco de TODAS as linhas, sem derrubar o painel.
    const memoria =
      comMemoria && ocasioes && !('indisponivel' in ocasioes)
        ? await ForecastSnapshotService.comFallbackDeOcasioes(
            id,
            'Eventos estrangeiros da memoria de calculo indisponiveis; detalhe sem o bloco.',
            () => ocasioesDaPoHojePorLinha(calculadas.map((l) => ({ linha: l.linha, fonte: produtoPorLinha.get(l.linha)?.fonte ?? '', AQ: l.AQ })), hojeKey, ocasioes),
            () => new Map<number, OcasioesDaPoHoje>(),
          )
        : new Map<number, OcasioesDaPoHoje>();

    const calc = {
      id: snapshot.id,
      label: snapshot.label,
      baseDate: quinzena.dataBase,
      half: snapshot.half,
      origin: snapshot.origin,
      hoje: hojeKey,
      months,
      files,
      createdAt: snapshot.createdAt,
      linhas: calculadas.map((linha) => {
        const produto = produtoPorLinha.get(linha.linha);
        // Memoria de calculo: ocasioes da PO que sai hoje (so informa); sem bloco o objeto e o de antes.
        const ocasioesHoje = memoria.get(linha.linha);
        const estadoPendente = produto && cadastroAtual ? estadoDoPendente(produto, cadastroAtual) : null;
        return {
          ...linha,
          n: produto?.n ?? null,
          item: produto?.item ?? '',
          historico: produto?.historico ?? [],
          obs: produto?.obs ?? '',
          // So o selo (flag X da coluna AV); o valor do preco fechado nao sai da API.
          precoFixo: (produto?.precoFechado ?? '').trim().toUpperCase() === 'X',
          // Colunas AY/AZ congeladas na quinzena (texto livre do Comex); vazio ou ausente (quinzena antiga) = null.
          qtdAmostra: textoOuNulo(produto?.qtdAmostra),
          solicitarAmostra: textoOuNulo(produto?.solicitarAmostra),
          // Flag X da coluna AX: o relatorio de compras so sinaliza, nao muda o arredondamento.
          naoFraciona: (produto?.naoFraciona ?? '').trim().toUpperCase() === 'X',
          codigos: (produto?.codigos ?? []).filter((c) => c !== ''),
          fonte: produto?.fonte ?? '',
          status: produto?.status ?? 'nao',
          analiseForecast: produto?.analiseForecast ?? null,
          productId: produto?.productId ?? null,
          sobDemanda: produto?.productId != null && sobDemanda.has(produto.productId),
          sobDemandaMotivo: (produto?.productId != null && sobDemanda.get(produto.productId)?.motivo) || null,
          grupo: (produto?.productId != null && gruposDosProdutos.get(produto.productId)) || null,
          // Marcas da janela desta quinzena (indice 0..5 = J..O, 6 = P); o motivo e o do cadastro. Vazio sem marca.
          mesesForaDaMedia:
            produto?.productId != null ? marcasNaJanela(quinzena.dataBase, marcas.get(produto.productId) ?? []) : [],
          ...(ocasioesHoje ? { ocasioesHoje } : {}),
          // So a linha pendente de cadastro ganha estas chaves; as demais saem como antes.
          ...(estadoPendente && estadoPendente.pendenteCadastro !== null
            ? {
                pendenteCadastro: estadoPendente.pendenteCadastro,
                cadastradoDepois: estadoPendente.cadastradoDepois,
                produtoInativoAtual: estadoPendente.produtoInativoAtual,
              }
            : {}),
        };
      }),
      conferencia: snapshot.expected ? conferenciaDaQuinzena(quinzena, hojeKey) : null,
    };
    return { calc, ocasioes };
  }

  // Pendentes de cadastro da quinzena: os codigos que o DBCorp trouxe (congelados em `inputs`) comparados com o
  // cadastro ATUAL - o codigo sai da lista quando entra no cadastro. So leitura (nada e gravado na quinzena).
  static async getPendentes(id: number): Promise<ForecastPendentesData> {
    const snapshot = await prisma.forecastSnapshot.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, label: true, origin: true, baseDate: true, inputs: true },
    });
    if (!snapshot) {
      throw new HttpError(404, 'Quinzena nao encontrada.');
    }
    if (snapshot.origin !== FORECAST_ORIGIN_DBCORP) {
      return {
        aplicavel: false,
        snapshotId: snapshot.id,
        label: snapshot.label,
        itens: [],
        totalItens: 0,
        omitidos: 0,
        soSaldo: { codigos: 0, kg: 0 },
        semVendaRecente: { codigos: 0, vendasAnual: 0 },
        amostrasIgnoradas: { codigos: 0, prefixos: [...FORECAST_PENDENTES_PREFIXOS_AMOSTRA] },
        regra: { mesesVenda: [], historicoAusente: [], compras: 'chegadas' },
      };
    }
    const cadastro = await ForecastProductService.cadastroDeCodigos();
    // Historico ATUAL de base-3/base-2 (so leitura): regravar esses meses muda a lista, como o cadastro atual.
    const vendas = await ForecastProductService.vendasRecentes(prisma, dbDateToKey(snapshot.baseDate));
    const resultado = codigosPendentes(snapshot.inputs as unknown as Entradas, cadastro, vendas);
    return { aplicavel: true, snapshotId: snapshot.id, label: snapshot.label, ...resultado };
  }

  // Relatorio de compras: a quinzena calculada + a embalagem do cadastro ATUAL por codigo (nao e congelada
  // na quinzena; reusa o 404 de getCalculated). Nada aqui escreve em forecastSnapshot.
  static async getRelatorioCompras(id: number, hoje?: string): Promise<RelatorioCompras> {
    const { ocasioes, relatorio } = await ForecastSnapshotService.montarRelatorio(id, hoje);
    // Blocos no relatorio (pos-motor): falha ao anexar = relatorio sem blocos e com o aviso de indisponivel.
    return ocasioes
      ? ForecastSnapshotService.comFallbackDeOcasioes(
          id,
          'Eventos estrangeiros do lead time indisponiveis; relatorio sem o bloco.',
          () => anexarOcasioesAoRelatorio(relatorio, ocasioes),
          () => anexarOcasioesAoRelatorio(relatorio, { indisponivel: true }),
        )
      : relatorio;
  }

  // Corpo do relatorio (sem o bloco de ocasioes) + o que os candidatos a cotacao reaproveitam: a quinzena calculada e os
  // grupos de equivalencia. Mesmas consultas de antes (extraido de getRelatorioCompras sem mudar o resultado).
  private static async montarRelatorio(id: number, hoje: string | undefined) {
    const { calc, ocasioes } = await ForecastSnapshotService.calcularComOcasioes(id, hoje, false);
    const embalagens: EmbalagemCadastrada[] = await ForecastProductService.embalagensDosCodigos(
      calc.linhas.flatMap((l) => l.codigos),
    );
    const sobDemanda = new Map(
      calc.linhas.flatMap((l) =>
        l.productId != null && l.sobDemanda ? [[l.productId, { motivo: l.sobDemandaMotivo }] as const] : [],
      ),
    );
    // Demanda do comercial (PR 6d): pedidos abertos do cadastro ATUAL (nao congelados na quinzena), 1 consulta.
    const demandasComerciais = await ForecastDemandaComercialService.abertas();
    const grupos = gruposDasLinhas(calc.linhas);
    const relatorio = montarRelatorioCompras(calc, embalagens, { sobDemanda, demandasComerciais, grupos });
    return { calc, ocasioes, relatorio, grupos };
  }

  // Candidatos a cotacao da quinzena (E3): itens FORA da lista de compra com demanda (regra em forecastCandidatosCotacao.ts).
  // Cadastro ATUAL, so leitura: 2 consultas a mais (codigos vinculados ao catalogo e decisoes gravadas da quinzena). A
  // analise gravada (> 0 kg) inclui item sem demanda como candidato; `extra` e a quantidade que esta sendo gravada agora
  // (vale por cima da gravada), para decidir se o item passa a ser candidato.
  private static async candidatosDaQuinzena(
    id: number,
    hoje: string | undefined,
    extra?: { productId: number; kg: number },
  ) {
    const { calc, relatorio, grupos } = await ForecastSnapshotService.montarRelatorio(id, hoje);
    const productIds = calc.linhas.flatMap((l) => (l.productId != null ? [l.productId] : []));
    const vinculados =
      productIds.length === 0
        ? []
        : await prisma.forecastProductCode.findMany({
            where: { productId: { in: productIds }, catalogItemId: { not: null } },
            select: { productId: true },
            distinct: ['productId'],
          });
    const decisoes = await prisma.forecastPurchaseDecision.findMany({
      where: { snapshotId: id },
      select: { productId: true, quantityKg: true },
    });
    const analise = new Map(decisoes.map((d) => [d.productId, Number(d.quantityKg)] as const));
    if (extra) analise.set(extra.productId, extra.kg);
    const resultado = montarCandidatosCotacao(calc, relatorio, {
      grupos,
      produtosComVinculoCatalogo: new Set(vinculados.map((v) => v.productId)),
      analise,
    });
    return { calc, relatorio, resultado };
  }

  // Lista de compra (grupos[].itens, corpo do relatorio sem o bloco de ocasioes) + candidatos da MESMA quinzena, calculados
  // uma unica vez: a criacao de cotacoes em lote (E4a) resolve fonte e referencia de cada item sem recalcular por item.
  static async getListaECandidatos(id: number, hoje?: string) {
    const { relatorio, resultado } = await ForecastSnapshotService.candidatosDaQuinzena(id, hoje);
    return { relatorio, resultado };
  }

  // Candidatos agrupados por fonte (`fonte` nula = todas). Fonte que nao existe na quinzena = 404.
  static async getCandidatosCotacao(
    id: number,
    fonte: string | null,
    hoje?: string,
  ): Promise<CandidatosAgrupados & { snapshotId: number; label: string }> {
    const { calc, resultado } = await ForecastSnapshotService.candidatosDaQuinzena(id, hoje);
    let nomeDaFonte: string | null = null;
    if (fonte !== null) {
      const chave = chaveDaFonte(fonte);
      const existente = calc.linhas.find((l) => chaveDaFonte(l.fonte) === chave && chave !== '');
      if (!existente) throw new HttpError(404, 'Fonte nao encontrada nesta quinzena.');
      nomeDaFonte = existente.fonte.trim();
    }
    return { snapshotId: calc.id, label: calc.label, ...agruparPorFonte(resultado, nomeDaFonte) };
  }

  // Referencia de UM produto FORA da lista de compra que esta recebendo `kg` (UM calculo so): o candidato valido (mesma regra
  // da listagem, com a quantidade nova considerada) e o AN do motor da linha do produto. Nulo = o produto nao tem linha.
  static async getReferenciaForaDaLista(
    id: number,
    productId: number,
    kg: number,
    hoje?: string,
  ): Promise<{ candidato: CandidatoComFonte | null; an: number | null } | null> {
    const { calc, resultado } = await ForecastSnapshotService.candidatosDaQuinzena(id, hoje, { productId, kg });
    const linha = calc.linhas.find((l) => l.productId === productId);
    if (!linha) return null;
    return { candidato: candidatoDoProduto(resultado, productId), an: linha.AN };
  }

  // Decisoes de compra da quinzena (PR3), por productId: 1 consulta. So os caminhos XLSX leem; a rota JSON do relatorio e o
  // calculo nao mudam (a tela busca as decisoes em rota propria).
  private static async decisoesDaQuinzena(id: number): Promise<Map<number, DecisaoCompraData>> {
    const rows = await prisma.forecastPurchaseDecision.findMany({ where: { snapshotId: id } });
    return new Map(rows.map((r) => [r.productId, paraDecisaoCompraData(r)] as const));
  }

  // XLSX do relatorio: o MESMO objeto da tela (getRelatorioCompras) + as decisoes de compra (3 colunas); a planilha so formata.
  static async getRelatorioComprasXlsx(
    id: number,
    hoje?: string,
  ): Promise<{ fileName: string; contentBase64: string }> {
    const relatorio = await ForecastSnapshotService.getRelatorioCompras(id, hoje);
    const decisoes = await ForecastSnapshotService.decisoesDaQuinzena(id);
    const buffer = await gerarXlsxRelatorioCompras(anexarDecisoesAoRelatorio(relatorio, decisoes));
    return { fileName: nomeArquivoRelatorioCompras(relatorio.quinzena), contentBase64: buffer.toString('base64') };
  }

  // XLSX no layout da aba FORECAST (MACRO): a quinzena congelada + as marcas de mes atipico do cadastro ATUAL (como a
  // tela); formulas vivas com o resultado do motor em cache. Nao consulta cadastro, grupos nem demanda; so consulta as
  // decisoes de compra (PR3): a coluna AO recebe a decisao, senao o analiseForecast congelado. So leitura.
  static async getRelatorioComprasXlsxMacro(
    id: number,
    hoje?: string,
  ): Promise<{ fileName: string; contentBase64: string }> {
    const { snapshot, produtos, quinzena, half } = await ForecastSnapshotService.carregarQuinzena(id);
    const hojeKey = hoje ?? todayKeyInSaoPaulo(new Date());
    const { mesesForaDaMedia } = await ForecastSnapshotService.marcasDaQuinzena(produtos, quinzena.dataBase);
    const decisoes = await ForecastSnapshotService.decisoesDaQuinzena(id);
    const buffer = await gerarXlsxForecastMacro({
      quinzena: { ...quinzena, produtos: produtosComDecisao(quinzena.produtos, decisoes) },
      hoje: hojeKey,
      half,
      origin: snapshot.origin,
      mesesForaDaMedia,
    });
    return {
      fileName: nomeArquivoForecastMacro({ label: quinzena.id, hoje: hojeKey }),
      contentBase64: buffer.toString('base64'),
    };
  }
}
