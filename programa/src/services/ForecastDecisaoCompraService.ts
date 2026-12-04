import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import {
  itemDaListaDeCompra,
  paraDecisaoCompraData,
  paraDecisaoCompraLeitura,
  type DecisaoCompraData,
  type DecisaoCompraLeitura,
} from '../utils/forecastDecisaoCompra';
import type { ItemRelatorioCompras } from '../utils/forecastRelatorioCompras';
import { HttpError } from '../utils/http';
import type { ForecastDecisaoPutInput } from '../validators/forecast';
import { AuditLogService } from './AuditLogService';
import { ForecastCotacaoVinculoService } from './ForecastCotacaoVinculoService';
import { ForecastSnapshotService, type FrozenProduct } from './ForecastSnapshotService';

const ENTITY_TYPE = 'forecast_purchase_decision';

const MSG_CORRIDA =
  'A quantidade decidida deste item acabou de ser gravada por outra pessoa. Atualize a tela e confira.';

export type AcaoDecisao = 'create' | 'update' | 'delete' | 'nenhuma';

export interface ForecastDecisoesData {
  snapshotId: number;
  label: string;
  decisoes: DecisaoCompraLeitura[];
}

export interface ForecastDecisaoGravada {
  acao: AcaoDecisao;
  decisao: DecisaoCompraData | null;
}

type CampoAlterado = 'quantidadeKg' | 'status' | 'observacao' | 'incluidoManualmente';

function naoEncontrada(): HttpError {
  return new HttpError(404, 'Quinzena nao encontrada.');
}

function corrida(): HttpError {
  return new HttpError(409, MSG_CORRIDA);
}

function foraDaLista(): HttpError {
  return new HttpError(400, 'O item não está na lista de compra desta quinzena.');
}

// Quantidade decidida de compra (PR3 do piloto do Forecast), por item e quinzena. A quinzena excluida (soft delete) some
// da rota (404) e mantem as decisoes. O AuditLog guarda so ids, kg, rotulo da quinzena, status e se ha observacao: nunca o
// texto da observacao (texto livre). Item de fora da lista com cadastro so aceita quantidade com `incluidoManualmente: true`;
// sendo candidato a cotacao (E3, inclusive sem demanda), a decisao guarda `manuallyIncluded` e o AuditLog
// `incluidoManualmente`; nao sendo (sem fonte, sem vinculo, 0 kg, membro de grupo), a decisao fica registrada com
// `manuallyIncluded` false e o AuditLog `semDemanda`. Este service importa o ForecastSnapshotService; o inverso nao existe
// (evita ciclo).
export class ForecastDecisaoCompraService {
  static async listar(snapshotId: number): Promise<ForecastDecisoesData> {
    const snapshot = await prisma.forecastSnapshot.findFirst({
      where: { id: snapshotId, deletedAt: null },
      select: { id: true, label: true },
    });
    if (!snapshot) throw naoEncontrada();
    const rows = await prisma.forecastPurchaseDecision.findMany({
      where: { snapshotId },
      orderBy: { productId: 'asc' },
    });
    // E4a: campos aditivos (cotacao vinculada, Qtd. final e status derivado); so 1 consulta extra, sem vinculo = null.
    const cotacoes = await ForecastCotacaoVinculoService.cotacoesDosItens(snapshotId);
    return {
      snapshotId: snapshot.id,
      label: snapshot.label,
      decisoes: rows.map((row) => paraDecisaoCompraLeitura(row, cotacoes.get(row.productId) ?? null)),
    };
  }

  // Grava (cria/atualiza/apaga) a decisao de um item. `quantidadeKg: null` apaga. Sem mudanca = 'nenhuma' (sem gravar nem
  // auditar). A quantidade nova (criar ou mudar) vale para item da lista de compra ou de fora dela (com a flag) e congela `suggestedKg`/`demandKg`.
  static async gravar(
    snapshotId: number,
    productId: number,
    input: ForecastDecisaoPutInput,
    userId: number | null,
  ): Promise<ForecastDecisaoGravada> {
    const snapshot = await prisma.forecastSnapshot.findFirst({
      where: { id: snapshotId, deletedAt: null },
      select: { id: true, label: true, products: true },
    });
    if (!snapshot) throw naoEncontrada();
    const produtos = snapshot.products as unknown as FrozenProduct[];
    if (!produtos.some((p) => p.productId === productId)) {
      throw new HttpError(400, 'O produto não faz parte desta quinzena.');
    }

    // Referencia que a quantidade nova congela (suggestedKg/demandKg): o item da lista de compra ou, so com
    // `incluidoManualmente: true`, o item de fora da lista com cadastro: candidato a cotacao (mesma regra de GET
    // .../candidatos-cotacao, ja com a quantidade nova) ou, nao sendo candidato (sem fonte, sem vinculo, 0 kg, membro de
    // grupo), a analise registrada com sugerida 0 e demanda = AN do motor (`semDemanda`).
    let referencia: { sugeridaKg: number; demandaKg: number; manual: boolean; semDemanda?: boolean } | null = null;
    if (input.quantidadeKg !== null) {
      const relatorio = await ForecastSnapshotService.getRelatorioCompras(snapshotId);
      const item: ItemRelatorioCompras | null = itemDaListaDeCompra(relatorio, productId);
      if (item) {
        referencia = { sugeridaKg: item.quantidadeFinal, demandaKg: item.demanda, manual: false };
      } else if (input.incluidoManualmente === true) {
        const fora = await ForecastSnapshotService.getReferenciaForaDaLista(snapshotId, productId, input.quantidadeKg);
        if (fora?.candidato) {
          referencia = {
            sugeridaKg: fora.candidato.quantidadeSugeridaKg ?? 0,
            demandaKg: fora.candidato.anMotorKg,
            manual: true,
          };
        } else if (fora) {
          referencia = { sugeridaKg: 0, demandaKg: fora.an ?? 0, manual: false, semDemanda: true };
        }
      }
    }
    const label = snapshot.label;

    try {
      return await prisma.$transaction(async (tx) => {
        const viva = await tx.forecastSnapshot.findFirst({
          where: { id: snapshotId, deletedAt: null },
          select: { id: true },
        });
        if (!viva) throw naoEncontrada();

        const atual = await tx.forecastPurchaseDecision.findUnique({
          where: { snapshotId_productId: { snapshotId, productId } },
        });

        if (input.quantidadeKg === null) {
          if (!atual) return { acao: 'nenhuma' as const, decisao: null };
          const resultado = await tx.forecastPurchaseDecision.deleteMany({
            where: { id: atual.id, updatedAt: atual.updatedAt },
          });
          if (resultado.count === 0) throw corrida();
          await AuditLogService.log(
            {
              entityType: ENTITY_TYPE,
              entityId: atual.id,
              action: 'delete',
              performedById: userId,
              metadata: {
                snapshotId,
                productId,
                label,
                quantidadeKg: Number(atual.quantityKg),
                sugeridaKg: Number(atual.suggestedKg),
                status: atual.status,
                comObservacao: atual.note != null,
                ...(atual.manuallyIncluded ? { incluidoManualmente: true } : {}),
              },
            },
            tx,
          );
          return { acao: 'delete' as const, decisao: null };
        }

        const quantidadeKg = input.quantidadeKg;

        if (!atual) {
          if (!referencia) throw foraDaLista();
          const criada = await tx.forecastPurchaseDecision.create({
            data: {
              snapshotId,
              productId,
              quantityKg: quantidadeKg,
              status: input.status ?? 'nao',
              note: input.observacao ?? null,
              suggestedKg: referencia.sugeridaKg,
              demandKg: referencia.demandaKg,
              manuallyIncluded: referencia.manual,
              decidedById: userId,
            },
          });
          await AuditLogService.log(
            {
              entityType: ENTITY_TYPE,
              entityId: criada.id,
              action: 'create',
              performedById: userId,
              metadata: {
                snapshotId,
                productId,
                label,
                quantidadeKg,
                sugeridaKg: referencia.sugeridaKg,
                demandaKg: referencia.demandaKg,
                status: criada.status,
                comObservacao: criada.note != null,
                ...(referencia.manual ? { incluidoManualmente: true } : {}),
                ...(referencia.semDemanda ? { semDemanda: true } : {}),
              },
            },
            tx,
          );
          return { acao: 'create' as const, decisao: paraDecisaoCompraData(criada) };
        }

        const camposAlterados: CampoAlterado[] = [];
        const data: Prisma.ForecastPurchaseDecisionUncheckedUpdateManyInput = {};
        if (Number(atual.quantityKg) !== quantidadeKg) {
          if (!referencia) throw foraDaLista();
          camposAlterados.push('quantidadeKg');
          data.quantityKg = quantidadeKg;
          // Mudou a quantidade: recongela a sugestao e a demanda do momento.
          data.suggestedKg = referencia.sugeridaKg;
          data.demandKg = referencia.demandaKg;
          // Item de fora da lista aceito pela flag: a decisao passa a constar como incluida de proposito.
          if (referencia.manual && !atual.manuallyIncluded) {
            camposAlterados.push('incluidoManualmente');
            data.manuallyIncluded = true;
          }
        }
        if (input.status !== undefined && input.status !== atual.status) {
          camposAlterados.push('status');
          data.status = input.status;
        }
        if (input.observacao !== undefined && input.observacao !== atual.note) {
          camposAlterados.push('observacao');
          data.note = input.observacao;
        }
        if (camposAlterados.length === 0) {
          return { acao: 'nenhuma' as const, decisao: paraDecisaoCompraData(atual) };
        }

        const resultado = await tx.forecastPurchaseDecision.updateMany({
          where: { id: atual.id, updatedAt: atual.updatedAt },
          data: { ...data, decidedById: userId, updatedAt: new Date() },
        });
        if (resultado.count === 0) throw corrida();

        const depois = await tx.forecastPurchaseDecision.findUnique({ where: { id: atual.id } });
        if (!depois) throw corrida();
        await AuditLogService.log(
          {
            entityType: ENTITY_TYPE,
            entityId: atual.id,
            action: 'update',
            performedById: userId,
            metadata: {
              snapshotId,
              productId,
              label,
              quantidadeKg: Number(depois.quantityKg),
              sugeridaKg: Number(depois.suggestedKg),
              demandaKg: Number(depois.demandKg),
              status: depois.status,
              comObservacao: depois.note != null,
              ...(depois.manuallyIncluded ? { incluidoManualmente: true } : {}),
              ...(referencia?.semDemanda ? { semDemanda: true } : {}),
              antes: { quantidadeKg: Number(atual.quantityKg), status: atual.status },
              camposAlterados,
            },
          },
          tx,
        );
        return { acao: 'update' as const, decisao: paraDecisaoCompraData(depois) };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw corrida();
      }
      throw error;
    }
  }
}
