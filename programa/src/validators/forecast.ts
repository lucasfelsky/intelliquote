import { Incoterm } from '@prisma/client';
import { z } from 'zod';
import { chaveDeEnvioValida, quantidadeDaPoValida } from '../utils/forecastPoDireta';
import { PRECO_FECHADO_MOEDAS, valorPorKgValido } from '../utils/forecastPrecoFechado';
import { quotePurchaseOrderSchema } from './domain';
import {
  FORECAST_BASE64_MAX_LENGTH,
  FORECAST_COUNTRY_CODE_PATTERN,
  FORECAST_LABEL_PATTERN,
  FORECAST_DBCORP_PRAZOS_MAX_FONTES,
  FORECAST_DBCORP_PRAZO_ESTIMATIVA_MAX_DIAS,
  FORECAST_MAX_CODES_PER_PRODUCT,
  FORECAST_MAX_PALLETS_POR_CODIGO,
  FORECAST_OBS_MAX_CHARS,
  FORECAST_OCASIAO_DIAS_MAX,
  FORECAST_OCASIAO_DURACAO_MAX_DIAS,
  FORECAST_OCASIAO_EFEITOS,
  FORECAST_OCASIAO_ESCOPOS,
  FORECAST_OCASIAO_ETAPAS,
  FORECAST_OCASIAO_NOME_MAX,
  FORECAST_OCASIAO_OBS_MAX,
  FORECAST_OCASIAO_PERCENTUAL_MAX,
  FORECAST_OCASIAO_PERCENTUAL_MIN,
  FORECAST_OCASIAO_RECORRENCIAS,
  FORECAST_OCASIOES_JANELA_MAX_DIAS,
  FORECAST_TOO_LARGE_MESSAGE,
} from '../constants/forecast';
import type { StatusCompra } from '../utils/forecastTypes';
import { daysUntil, isValidDateKey, todayKeyInSaoPaulo } from '../utils/supplierDocumentDates';

const contentBase64Field = z
  .string({ error: 'Envie a planilha em contentBase64.' })
  .min(1, 'Envie a planilha em contentBase64.')
  // Rejeita antes de decodificar o base64 (evita copias grandes em memoria).
  .max(FORECAST_BASE64_MAX_LENGTH, FORECAST_TOO_LARGE_MESSAGE);

const fileNameField = z
  .string({ error: 'Informe o nome do arquivo.' })
  .trim()
  .min(1, 'Informe o nome do arquivo.')
  .max(200, 'O nome do arquivo aceita no maximo 200 caracteres.');

const labelField = z
  .string({ error: 'Informe o rotulo da quinzena (ex.: 10-2).' })
  .trim()
  .regex(FORECAST_LABEL_PATTERN, 'Rotulo da quinzena invalido (use o formato NN-q, ex.: 10-2).');

const dateKeyField = (message: string) =>
  z.string({ error: message }).refine((value) => isValidDateKey(value), message);

export const forecastWorkbookPreviewSchema = z.object({
  contentBase64: contentBase64Field,
  fileName: fileNameField,
  label: labelField,
  baseDate: dateKeyField('Data base invalida (use AAAA-MM-DD).'),
});

export const forecastWorkbookConfirmSchema = forecastWorkbookPreviewSchema.extend({
  options: z
    .object({
      atualizarCadastro: z.boolean({ error: 'Informe atualizarCadastro (true/false).' }),
      gravarHistorico: z.boolean({ error: 'Informe gravarHistorico (true/false).' }),
      criarQuinzena: z.boolean({ error: 'Informe criarQuinzena (true/false).' }),
    })
    .refine(
      (value) => value.atualizarCadastro || value.gravarHistorico || value.criarQuinzena,
      'Selecione ao menos uma opcao de importacao.',
    ),
});

const dbcorpFileField = z.object({
  fileName: fileNameField,
  contentBase64: contentBase64Field,
});

const prazoDiasField = z
  .number({ error: 'Informe os dias como numero inteiro.' })
  .int('Informe os dias como numero inteiro.')
  .min(0, 'Os dias nao podem ser negativos.')
  .max(
    FORECAST_DBCORP_PRAZO_ESTIMATIVA_MAX_DIAS,
    `Os dias aceitam no maximo ${FORECAST_DBCORP_PRAZO_ESTIMATIVA_MAX_DIAS}.`,
  );

// Prazo (dias) das chegadas estimadas do FUP, por fonte: DATA PRONTIDAO + n e ETD + n.
const prazoEstimativaField = z.object({
  sourceId: z
    .number({ error: 'Fonte invalida.' })
    .int('Fonte invalida.')
    .positive('Fonte invalida.'),
  prontidaoDias: prazoDiasField,
  etdDias: prazoDiasField,
});

// Quinzena a partir dos relatorios DBCorp. O confirm recebe o mesmo corpo do preview (grava sempre a
// quinzena; o mes anterior do historico e os prazos alterados so sem `modoTeste`). `prazosEstimativa` (opcional)
// viaja nos dois: o confirm repete o calculo do preview com os mesmos prazos. `modoTeste` (opcional) so existe no
// confirm: o preview descarta a chave.
const forecastDbcorpBaseSchema = z.object({
  label: labelField,
  baseDate: dateKeyField('Data base invalida (use AAAA-MM-DD).'),
  files: z.object({
    saldo: dbcorpFileField,
    vendasMes: dbcorpFileField,
    vendasAtual: dbcorpFileField.optional(),
    vendasAnual: dbcorpFileField,
    programacao: dbcorpFileField,
    fup: dbcorpFileField,
    clientesAtivos: dbcorpFileField.optional(),
    margem: dbcorpFileField.optional(),
  }),
  prazosEstimativa: z
    .array(prazoEstimativaField)
    .max(
      FORECAST_DBCORP_PRAZOS_MAX_FONTES,
      `Informe no maximo ${FORECAST_DBCORP_PRAZOS_MAX_FONTES} fontes em prazosEstimativa.`,
    )
    .optional(),
});

function regrasDbcorp(
  value: z.infer<typeof forecastDbcorpBaseSchema>,
  ctx: z.RefinementCtx,
): void {
  if (value.prazosEstimativa) {
    const vistos = new Set<number>();
    for (const [index, prazo] of value.prazosEstimativa.entries()) {
      if (vistos.has(prazo.sourceId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['prazosEstimativa', index, 'sourceId'],
          message: 'Fonte repetida em prazosEstimativa.',
        });
      }
      vistos.add(prazo.sourceId);
    }
  }
  if (value.label.endsWith('-2') && !value.files.vendasAtual) {
    ctx.addIssue({
      code: 'custom',
      path: ['files', 'vendasAtual'],
      message: 'Na 2a quinzena envie o relatorio de vendas do mes atual (ate o dia 15).',
    });
  }
}

export const forecastDbcorpPreviewSchema = forecastDbcorpBaseSchema.superRefine(regrasDbcorp);

export const forecastDbcorpConfirmSchema = forecastDbcorpBaseSchema
  .extend({ modoTeste: z.boolean({ error: 'Informe modoTeste (true/false).' }).optional() })
  .superRefine(regrasDbcorp);

const leadTimeDaysField = z
  .number({ error: 'Informe um numero inteiro de dias (ou null).' })
  .int('Informe um numero inteiro de dias.')
  .min(0, 'Os dias nao podem ser negativos.')
  .nullable();

// Pais da fonte (ISO 3166-1 alfa-2), informado a mao; casa com as ocasioes de escopo 'pais'. Maiusculo por transform.
const countryCodeField = z
  .string({ error: 'Informe o código do país com 2 letras (ou null).' })
  .trim()
  .transform((value) => value.toUpperCase())
  .refine((value) => FORECAST_COUNTRY_CODE_PATTERN.test(value), {
    message: 'O código do país deve ter 2 letras (ISO 3166-1 alfa-2, ex.: BR).',
  });

export const forecastSourcePatchSchema = z
  .object({
    readinessDays: leadTimeDaysField.optional(),
    holidaysDays: leadTimeDaysField.optional(),
    shippingDays: leadTimeDaysField.optional(),
    transitDays: leadTimeDaysField.optional(),
    clearanceDays: leadTimeDaysField.optional(),
    leadTimeDays: leadTimeDaysField.optional(),
    supplierId: z
      .number({ error: 'Fornecedor invalido.' })
      .int('Fornecedor invalido.')
      .positive('Fornecedor invalido.')
      .nullable()
      .optional(),
    countryCode: countryCodeField.nullable().optional(),
    isActive: z.boolean({ error: 'Informe isActive (true/false).' }).optional(),
  })
  .refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    'Informe ao menos um campo para atualizar.',
  );

const packagingQtyField = z
  .number({ error: 'Informe a quantidade da embalagem em kg (ou null).' })
  .positive('A quantidade da embalagem deve ser maior que zero.')
  .max(1000000, 'A quantidade da embalagem aceita no maximo 1.000.000 kg.')
  // Coluna Decimal(18,6) aceita mais, mas a edicao manual limita a 3 casas (padrao de validators/domain.ts).
  .refine((v) => /^\d+(\.\d{1,3})?$/.test(String(v)), {
    message: 'A quantidade da embalagem aceita no maximo 3 casas decimais.',
  })
  .nullable();

// Pallet (PR 6e): mesmas regras da quantidade. Nao precisa ser multiplo da embalagem (rodada 5 do Comex); a regra
// entre campos (precisa de quantidade na embalagem) depende do estado do codigo e fica no service.
const packagingPalletValue = z
  .number({ error: 'Informe os kg do pallet (ou null).' })
  .positive('O pallet deve ser maior que zero.')
  .max(1000000, 'O pallet aceita no maximo 1.000.000 kg.')
  .refine((v) => /^\d+(\.\d{1,3})?$/.test(String(v)), {
    message: 'O pallet aceita no maximo 3 casas decimais.',
  });
const packagingPalletField = packagingPalletValue.nullable();

const packagingLabelField = z
  .string({ error: 'Rotulo invalido.' })
  .trim()
  .max(60, 'O rotulo aceita no maximo 60 caracteres.')
  .transform((value) => (value === '' ? null : value))
  .nullable()
  .optional();

const codigoIdField = z
  .number({ error: 'Codigo invalido.' })
  .int('Codigo invalido.')
  .positive('Codigo invalido.');

// Embalagem por codigo (PR 2C): `embalagens` altera quantidade/rotulo dos codigos citados; `principalCodigoId`
// ausente = mantem, null = nenhuma principal, numero = esse codigo. Pelo menos um dos dois.
export const forecastEmbalagensPatchSchema = z
  .object({
    embalagens: z
      .array(
        z
          .object({
            codigoId: codigoIdField,
            quantidadeKg: packagingQtyField,
            rotulo: packagingLabelField,
            // Ausente = mantem; null = sem pallet; numero = kg de um pallet (opcao de compra; nao precisa ser multiplo da embalagem).
            // Legado: troca SO o 1o tamanho (os demais ficam) e null apaga todos.
            palletKg: packagingPalletField.optional(),
            // Varios tamanhos: substitui a lista inteira ([] = sem pallet). Nao vai junto com `palletKg`.
            palletsKg: z
              .array(packagingPalletValue, { error: 'Informe os pallets como lista de kg.' })
              .max(FORECAST_MAX_PALLETS_POR_CODIGO, `Informe no máximo ${FORECAST_MAX_PALLETS_POR_CODIGO} tamanhos de pallet por código.`)
              .refine((lista) => new Set(lista).size === lista.length, 'Tamanho de pallet repetido no mesmo código.')
              .optional(),
          })
          .refine((e) => e.palletKg === undefined || e.palletsKg === undefined, 'Informe palletKg ou palletsKg, não os dois.'),
        { error: 'Informe as embalagens como lista.' },
      )
      .min(1, 'Informe ao menos uma embalagem ou a principal.')
      .max(7, 'Informe no maximo 7 embalagens.')
      .refine((lista) => new Set(lista.map((e) => e.codigoId)).size === lista.length, 'Codigo repetido na lista.')
      .optional(),
    principalCodigoId: codigoIdField.nullable().optional(),
  })
  .refine(
    (value) => value.embalagens !== undefined || value.principalCodigoId !== undefined,
    'Informe ao menos uma embalagem ou a principal.',
  );

export const forecastSnapshotQuerySchema = z.object({
  hoje: dateKeyField('Data invalida (use AAAA-MM-DD).').optional(),
});

// XLSX da quinzena: 'relatorio' (padrao, o relatorio de compras) ou 'macro' (layout da aba FORECAST (MACRO)).
export const FORECAST_XLSX_LAYOUTS = ['relatorio', 'macro'] as const;
export const forecastRelatorioXlsxQuerySchema = forecastSnapshotQuerySchema.extend({
  layout: z.enum(FORECAST_XLSX_LAYOUTS, { error: 'Layout invalido (use relatorio ou macro).' }).optional(),
});

export type ForecastWorkbookPreviewInput = z.infer<typeof forecastWorkbookPreviewSchema>;
export type ForecastWorkbookConfirmInput = z.infer<typeof forecastWorkbookConfirmSchema>;
export type ForecastDbcorpPreviewInput = z.infer<typeof forecastDbcorpPreviewSchema>;
export type ForecastDbcorpConfirmInput = z.infer<typeof forecastDbcorpConfirmSchema>;
export type ForecastSourcePatchInput = z.infer<typeof forecastSourcePatchSchema>;
export type ForecastSnapshotQueryInput = z.infer<typeof forecastSnapshotQuerySchema>;
export type ForecastRelatorioXlsxQueryInput = z.infer<typeof forecastRelatorioXlsxQuerySchema>;
export type ForecastEmbalagensPatchInput = z.infer<typeof forecastEmbalagensPatchSchema>;

// Produto novo a partir de um pendente de cadastro (PR 3B): nome, ate 7 codigos, fonte e familia. O lead time
// pertence a fonte (precisa estar preenchido; a regra e do service).
const productCodeField = z
  .string({ error: 'Informe o código do produto.' })
  .trim()
  .min(1, 'Informe o código do produto.')
  .max(40, 'O código aceita no máximo 40 caracteres.')
  .transform((value) => value.toUpperCase());

const positiveIdField = (message: string) =>
  z.number({ error: message }).int(message).positive(message);

export const forecastProductCreateSchema = z.object({
  nome: z
    .string({ error: 'Informe o nome do produto.' })
    .trim()
    .min(1, 'Informe o nome do produto.')
    .max(200, 'O nome aceita no máximo 200 caracteres.'),
  codigos: z
    .array(productCodeField, { error: 'Informe os códigos do produto como lista.' })
    .min(1, 'Informe ao menos um código.')
    .max(FORECAST_MAX_CODES_PER_PRODUCT, `Informe no máximo ${FORECAST_MAX_CODES_PER_PRODUCT} códigos.`)
    .refine((lista) => new Set(lista).size === lista.length, 'Código repetido na lista.'),
  sourceId: positiveIdField('Fonte inválida.'),
  familyId: positiveIdField('Família inválida.'),
});

export const forecastProductCodeAddSchema = z.object({
  codigo: productCodeField,
});

// Reativar produto inativo: sem corpo (campo extra = 400).
export const forecastProductReativarSchema = z.strictObject({});

export type ForecastProductReativarInput = z.infer<typeof forecastProductReativarSchema>;

// Excluir quinzena (soft delete): sem corpo (campo extra = 400).
export const forecastSnapshotDeleteSchema = z.strictObject({});

export type ForecastSnapshotDeleteInput = z.infer<typeof forecastSnapshotDeleteSchema>;
export type ForecastProductCreateInput = z.infer<typeof forecastProductCreateSchema>;
export type ForecastProductCodeAddInput = z.infer<typeof forecastProductCodeAddSchema>;

// Compra sob demanda (PR 6a): marca por produto. `motivo` e opcional (vazio = sem motivo); `sobDemanda: false`
// limpa o motivo no service, qualquer que seja o valor enviado.
export const FORECAST_SOB_DEMANDA_MOTIVO_MIN = 3;
export const FORECAST_SOB_DEMANDA_MOTIVO_MAX = 300;

export const forecastSobDemandaPatchSchema = z
  .object({
    sobDemanda: z.boolean({ error: 'Informe se a compra é sob demanda (true/false).' }),
    motivo: z
      .string({ error: 'O motivo deve ser um texto (ou null).' })
      .trim()
      .max(
        FORECAST_SOB_DEMANDA_MOTIVO_MAX,
        `O motivo aceita no máximo ${FORECAST_SOB_DEMANDA_MOTIVO_MAX} caracteres.`,
      )
      .transform((value) => (value === '' ? null : value))
      .nullable()
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.motivo != null && value.motivo.length < FORECAST_SOB_DEMANDA_MOTIVO_MIN) {
      ctx.addIssue({
        code: 'custom',
        path: ['motivo'],
        message: `O motivo precisa ter ao menos ${FORECAST_SOB_DEMANDA_MOTIVO_MIN} caracteres.`,
      });
    }
  });

export type ForecastSobDemandaPatchInput = z.infer<typeof forecastSobDemandaPatchSchema>;

// Meses de venda atipica (PR 6c): `meses` substitui o conjunto do produto. `janela` (opcional) limita a substituicao aos
// meses que a tela mostrou: marcas de outros meses (de outras quinzenas) ficam como estao. Cada mes marcado precisa de
// motivo (3 a 300 caracteres); o mes nao pode ser futuro (calendario de Sao Paulo) nem repetido.
export const FORECAST_MESES_ATIPICOS_MOTIVO_MIN = 3;
export const FORECAST_MESES_ATIPICOS_MOTIVO_MAX = 300;
export const FORECAST_MESES_ATIPICOS_MAX = 24;

const FORECAST_ANO_MES_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const anoMesField = z
  .string({ error: 'Informe o mês no formato AAAA-MM.' })
  .trim()
  .regex(FORECAST_ANO_MES_PATTERN, 'Informe o mês no formato AAAA-MM (ex.: 2026-08).');

export const forecastMesesAtipicosPutSchema = z
  .object({
    meses: z
      .array(
        z.object({
          anoMes: anoMesField,
          motivo: z
            .string({ error: 'Informe o motivo de cada mês atípico.' })
            .trim()
            .min(
              FORECAST_MESES_ATIPICOS_MOTIVO_MIN,
              `O motivo precisa ter ao menos ${FORECAST_MESES_ATIPICOS_MOTIVO_MIN} caracteres.`,
            )
            .max(
              FORECAST_MESES_ATIPICOS_MOTIVO_MAX,
              `O motivo aceita no máximo ${FORECAST_MESES_ATIPICOS_MOTIVO_MAX} caracteres.`,
            ),
        }),
        { error: 'Informe a lista de meses atípicos.' },
      )
      .max(FORECAST_MESES_ATIPICOS_MAX, `Informe no máximo ${FORECAST_MESES_ATIPICOS_MAX} meses atípicos.`),
    janela: z
      .array(anoMesField, { error: 'A janela deve ser uma lista de meses (AAAA-MM).' })
      .max(FORECAST_MESES_ATIPICOS_MAX, `A janela aceita no máximo ${FORECAST_MESES_ATIPICOS_MAX} meses.`)
      .optional(),
  })
  .superRefine((value, ctx) => {
    const atual = todayKeyInSaoPaulo(new Date()).slice(0, 7);
    const vistos = new Set<string>();
    value.meses.forEach((m, i) => {
      if (vistos.has(m.anoMes)) {
        ctx.addIssue({ code: 'custom', path: ['meses', i, 'anoMes'], message: `O mês ${m.anoMes} foi informado mais de uma vez.` });
      }
      vistos.add(m.anoMes);
      if (m.anoMes > atual) {
        ctx.addIssue({ code: 'custom', path: ['meses', i, 'anoMes'], message: `O mês ${m.anoMes} é futuro: marque só meses que já tiveram venda.` });
      }
    });
    if (value.janela) {
      const janela = new Set(value.janela);
      value.meses.forEach((m, i) => {
        if (!janela.has(m.anoMes)) {
          ctx.addIssue({ code: 'custom', path: ['meses', i, 'anoMes'], message: `O mês ${m.anoMes} está fora da janela informada.` });
        }
      });
    }
  });

export type ForecastMesesAtipicosPutInput = z.infer<typeof forecastMesesAtipicosPutSchema>;

// Demanda do comercial (PR 6d): lancamento manual no Forecast (admin/comprador). Compra pedida pelo comercial por uma
// programacao futura de cliente fora do horizonte do DBCorp. Fechada (comprada, cancelada, virou_programacao) nao reabre.
// `solicitacaoId` e so o numero da Solicitacao do IntelliQuote para rastreio (a Solicitacao precisa existir: consulta por id, sem FK).
export const FORECAST_DEMANDA_STATUS = ['aberta', 'comprada', 'cancelada', 'virou_programacao'] as const;
export const FORECAST_DEMANDA_FECHAMENTOS = ['comprada', 'cancelada', 'virou_programacao'] as const;
export const FORECAST_DEMANDA_KG_MAX = 10_000_000;
export const FORECAST_DEMANDA_MOTIVO_MIN = 3;
export const FORECAST_DEMANDA_MOTIVO_MAX = 300;
export const FORECAST_DEMANDA_CLIENTE_MAX = 200;
export const FORECAST_DEMANDA_NOTA_MIN = 3;
export const FORECAST_DEMANDA_NOTA_MAX = 300;
const FORECAST_DEMANDA_ID_MAX = 2_147_483_647; // INTEGER do Postgres

const demandaProdutoField = z
  .number({ error: 'Informe o produto do Forecast.' })
  .int('Produto inválido.')
  .positive('Produto inválido.')
  .max(FORECAST_DEMANDA_ID_MAX, 'Produto inválido.');

const demandaKgField = z
  .number({ error: 'Informe a quantidade em kg.' })
  .positive('A quantidade precisa ser maior que zero.')
  .max(FORECAST_DEMANDA_KG_MAX, 'A quantidade aceita no máximo 10.000.000 kg.')
  // Coluna Decimal(18,6) aceita mais, mas o lancamento manual limita a 3 casas (padrao de validators/domain.ts).
  .refine((v) => /^\d+(\.\d{1,3})?$/.test(String(v)), { message: 'A quantidade aceita no máximo 3 casas decimais.' });

const demandaNecessidadeField = dateKeyField('Informe a data de necessidade (AAAA-MM-DD).');

const demandaMotivoField = z
  .string({ error: 'Informe o motivo do pedido.' })
  .trim()
  .min(FORECAST_DEMANDA_MOTIVO_MIN, `O motivo precisa ter ao menos ${FORECAST_DEMANDA_MOTIVO_MIN} caracteres.`)
  .max(FORECAST_DEMANDA_MOTIVO_MAX, `O motivo aceita no máximo ${FORECAST_DEMANDA_MOTIVO_MAX} caracteres.`);

const demandaClienteField = z
  .string({ error: 'O cliente deve ser um texto (ou null).' })
  .trim()
  .max(FORECAST_DEMANDA_CLIENTE_MAX, `O cliente aceita no máximo ${FORECAST_DEMANDA_CLIENTE_MAX} caracteres.`)
  .transform((value) => (value === '' ? null : value))
  .nullable();

const demandaSolicitacaoField = z
  .number({ error: 'O número da solicitação deve ser um inteiro positivo (ou null).' })
  .int('O número da solicitação deve ser um inteiro positivo (ou null).')
  .positive('O número da solicitação deve ser um inteiro positivo (ou null).')
  .max(FORECAST_DEMANDA_ID_MAX, 'O número da solicitação é inválido.')
  .nullable();

export const forecastDemandaComercialCreateSchema = z
  .object({
    productId: demandaProdutoField,
    quantidadeKg: demandaKgField,
    necessidade: demandaNecessidadeField,
    motivo: demandaMotivoField,
    cliente: demandaClienteField.optional(),
    solicitacaoId: demandaSolicitacaoField.optional(),
  })
  .superRefine((value, ctx) => {
    if (isValidDateKey(value.necessidade) && value.necessidade < todayKeyInSaoPaulo(new Date())) {
      ctx.addIssue({
        code: 'custom',
        path: ['necessidade'],
        message: 'A data de necessidade não pode ser anterior a hoje.',
      });
    }
  });

// Editar (so aberta; sem `status`) ou fechar (`status` + `nota`). Os dois modos nao se misturam. A regra "necessidade
// nao anterior a hoje" na edicao vale so quando a data muda (service): editar o motivo de pedido antigo continua possivel.
export const forecastDemandaComercialPatchSchema = z
  .object({
    status: z
      .enum(FORECAST_DEMANDA_FECHAMENTOS, {
        error: 'Status inválido: use comprada, cancelada ou virou_programacao.',
      })
      .optional(),
    nota: z
      .string({ error: 'A nota deve ser um texto (ou null).' })
      .trim()
      .max(FORECAST_DEMANDA_NOTA_MAX, `A nota aceita no máximo ${FORECAST_DEMANDA_NOTA_MAX} caracteres.`)
      .transform((value) => (value === '' ? null : value))
      .nullable()
      .optional(),
    quantidadeKg: demandaKgField.optional(),
    necessidade: demandaNecessidadeField.optional(),
    motivo: demandaMotivoField.optional(),
    cliente: demandaClienteField.optional(),
    solicitacaoId: demandaSolicitacaoField.optional(),
  })
  .superRefine((value, ctx) => {
    const edicao = [value.quantidadeKg, value.necessidade, value.motivo, value.cliente, value.solicitacaoId];
    const temEdicao = edicao.some((v) => v !== undefined);
    if (value.status !== undefined) {
      if (temEdicao) {
        ctx.addIssue({ code: 'custom', path: ['status'], message: 'Para fechar a demanda, envie só o status e a nota.' });
      }
      if (value.nota != null && value.nota.length < FORECAST_DEMANDA_NOTA_MIN) {
        ctx.addIssue({
          code: 'custom',
          path: ['nota'],
          message: `A nota precisa ter ao menos ${FORECAST_DEMANDA_NOTA_MIN} caracteres.`,
        });
      }
      if (value.status === 'cancelada' && !value.nota) {
        ctx.addIssue({ code: 'custom', path: ['nota'], message: 'Informe o motivo do cancelamento na nota.' });
      }
      return;
    }
    if (value.nota !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['nota'], message: 'A nota só vale ao fechar a demanda (envie também o status).' });
    }
    if (!temEdicao) {
      ctx.addIssue({ code: 'custom', message: 'Informe o que alterar ou o status para fechar a demanda.' });
    }
  });

export const forecastDemandaComercialQuerySchema = z.object({
  status: z.enum(FORECAST_DEMANDA_STATUS, { error: 'Status inválido.' }).optional(),
  productId: demandaProdutoField.optional(),
});

export type ForecastDemandaComercialCreateInput = z.infer<typeof forecastDemandaComercialCreateSchema>;
export type ForecastDemandaComercialPatchInput = z.infer<typeof forecastDemandaComercialPatchSchema>;
export type ForecastDemandaComercialQueryInput = z.infer<typeof forecastDemandaComercialQuerySchema>;
export type ForecastDemandaComercialStatus = (typeof FORECAST_DEMANDA_STATUS)[number];

// Grupos de equivalencia (PR 6b): produtos que sao o MESMO material (nomes ou fontes diferentes) tem o estoque avaliado
// somado no relatorio de compras. Cadastro por admin/comprador; um produto pertence a um unico grupo. O produto principal
// (opcional) e o que a compra usa; sem ele, o membro de maior media da quinzena.
export const FORECAST_GRUPO_NOME_MAX = 120;
export const FORECAST_GRUPO_OBSERVACAO_MAX = 300;
export const FORECAST_GRUPO_MEMBROS_MIN = 2;
export const FORECAST_GRUPO_MEMBROS_MAX = 20;

const grupoProdutoIdField = z
  .number({ error: 'Produto inválido.' })
  .int('Produto inválido.')
  .positive('Produto inválido.')
  .max(FORECAST_DEMANDA_ID_MAX, 'Produto inválido.');

const grupoNomeField = z
  .string({ error: 'Informe o nome do grupo.' })
  .trim()
  .min(1, 'Informe o nome do grupo.')
  .max(FORECAST_GRUPO_NOME_MAX, `O nome do grupo aceita no máximo ${FORECAST_GRUPO_NOME_MAX} caracteres.`);

const grupoObservacaoField = z
  .string({ error: 'A observação deve ser um texto (ou null).' })
  .trim()
  .max(FORECAST_GRUPO_OBSERVACAO_MAX, `A observação aceita no máximo ${FORECAST_GRUPO_OBSERVACAO_MAX} caracteres.`)
  .transform((value) => (value === '' ? null : value))
  .nullable();

const grupoProdutoIdsField = z
  .array(grupoProdutoIdField, { error: 'Informe os produtos do grupo.' })
  .min(FORECAST_GRUPO_MEMBROS_MIN, `Escolha ao menos ${FORECAST_GRUPO_MEMBROS_MIN} produtos para formar um grupo.`)
  .max(FORECAST_GRUPO_MEMBROS_MAX, `Um grupo aceita no máximo ${FORECAST_GRUPO_MEMBROS_MAX} produtos.`)
  .refine((ids) => new Set(ids).size === ids.length, 'O mesmo produto aparece mais de uma vez no grupo.');

const PRINCIPAL_FORA_DO_GRUPO = 'O produto principal precisa ser um dos produtos do grupo.';

export const forecastGrupoEquivalenciaCreateSchema = z
  .object({
    nome: grupoNomeField,
    observacao: grupoObservacaoField.optional(),
    produtoIds: grupoProdutoIdsField,
    principalProdutoId: grupoProdutoIdField.nullable().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.principalProdutoId != null && !value.produtoIds.includes(value.principalProdutoId)) {
      ctx.addIssue({ code: 'custom', path: ['principalProdutoId'], message: PRINCIPAL_FORA_DO_GRUPO });
    }
  });

// Editar: so os campos enviados mudam. `produtoIds` substitui o conjunto de membros; `principalProdutoId: null` limpa o principal.
export const forecastGrupoEquivalenciaPatchSchema = z
  .object({
    nome: grupoNomeField.optional(),
    observacao: grupoObservacaoField.optional(),
    produtoIds: grupoProdutoIdsField.optional(),
    principalProdutoId: grupoProdutoIdField.nullable().optional(),
  })
  .superRefine((value, ctx) => {
    if (
      value.nome === undefined &&
      value.observacao === undefined &&
      value.produtoIds === undefined &&
      value.principalProdutoId === undefined
    ) {
      ctx.addIssue({ code: 'custom', message: 'Informe o que alterar no grupo.' });
    }
    if (value.principalProdutoId != null && value.produtoIds && !value.produtoIds.includes(value.principalProdutoId)) {
      ctx.addIssue({ code: 'custom', path: ['principalProdutoId'], message: PRINCIPAL_FORA_DO_GRUPO });
    }
  });

export type ForecastGrupoEquivalenciaCreateInput = z.infer<typeof forecastGrupoEquivalenciaCreateSchema>;
export type ForecastGrupoEquivalenciaPatchInput = z.infer<typeof forecastGrupoEquivalenciaPatchSchema>;

// Quantidade decidida de compra (PR3 do piloto): PUT por item e quinzena. `quantidadeKg: null` apaga a decisao (0 e uma
// decisao valida: nao comprar). O status usa o vocabulario da cor do item na planilha. Chave desconhecida = 400.
export const FORECAST_DECISAO_STATUS = ['nao', 'cotando', 'preco', 'confirmado', 'po'] as const satisfies readonly StatusCompra[];
export const FORECAST_DECISAO_KG_MAX = 10_000_000;
export const FORECAST_DECISAO_OBSERVACAO_MAX = 300;

export type ForecastDecisaoStatus = (typeof FORECAST_DECISAO_STATUS)[number];

const decisaoKgField = z
  .number({ error: 'Informe a quantidade em kg (ou null para apagar a decisão).' })
  .min(0, 'A quantidade não pode ser negativa.')
  .max(FORECAST_DECISAO_KG_MAX, 'A quantidade aceita no máximo 10.000.000 kg.')
  .refine((v) => /^\d+(\.\d{1,3})?$/.test(String(v)), { message: 'A quantidade aceita no máximo 3 casas decimais.' });

const decisaoObservacaoField = z
  .string({ error: 'A observação deve ser um texto (ou null).' })
  .trim()
  .max(FORECAST_DECISAO_OBSERVACAO_MAX, `A observação aceita no máximo ${FORECAST_DECISAO_OBSERVACAO_MAX} caracteres.`)
  .transform((value) => (value === '' ? null : value))
  .nullable();

export const forecastDecisaoPutSchema = z
  .strictObject({
    quantidadeKg: decisaoKgField.nullable(),
    observacao: decisaoObservacaoField.optional(),
    status: z.enum(FORECAST_DECISAO_STATUS, { error: 'Status da decisão inválido.' }).optional(),
    // E3: inclui de proposito um item de FORA da lista de compra (candidato a cotacao); sem a flag so a lista aceita quantidade.
    incluidoManualmente: z.boolean({ error: 'incluidoManualmente deve ser true ou false.' }).optional(),
  })
  .superRefine((value, ctx) => {
    if (
      value.quantidadeKg === null &&
      (value.observacao !== undefined || value.status !== undefined || value.incluidoManualmente !== undefined)
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'Para apagar a decisão, envie só quantidadeKg: null.',
      });
    }
  });

// Candidatos a cotacao (E3): `fonte` opcional (sem ela devolve agrupado por fonte); `hoje` so para testes e conferencia.
export const FORECAST_CANDIDATOS_FONTE_MAX = 200;
export const forecastCandidatosCotacaoQuerySchema = forecastSnapshotQuerySchema.extend({
  fonte: z
    .string({ error: 'Fonte invalida.' })
    .trim()
    .min(1, 'Informe a fonte (ou omita o parametro para ver todas).')
    .max(FORECAST_CANDIDATOS_FONTE_MAX, `A fonte aceita no maximo ${FORECAST_CANDIDATOS_FONTE_MAX} caracteres.`)
    .optional(),
});

export type ForecastDecisaoPutInput = z.infer<typeof forecastDecisaoPutSchema>;

// Observacao (coluna OBS.) do item no painel: texto livre de ate FORECAST_OBS_MAX_CHARS; vazio apaga.
export const forecastObservacaoPutSchema = z.strictObject({
  observacao: z
    .string({ error: 'A observação deve ser um texto.' })
    .trim()
    .max(FORECAST_OBS_MAX_CHARS, `A observação aceita no máximo ${FORECAST_OBS_MAX_CHARS} caracteres.`),
});
export type ForecastObservacaoPutInput = z.infer<typeof forecastObservacaoPutSchema>;

// Rascunho da cotacao do Forecast (E5): PUT com a lista COMPLETA de itens (lista vazia = apagar o rascunho). Cada item:
// produto da quinzena (conferido no service), kg de 0 a 10.000.000 com ate 3 casas e observacao de ate 300 caracteres (as
// mesmas regras da decisao). Produto repetido = 400. `atualizadoEm` (opcional) e o `atualizadoEm` que o cliente leu: se o
// rascunho mudou depois (outra aba), o service responde 409. Chave desconhecida = 400.
export const FORECAST_RASCUNHO_ITENS_MAX = 200;

const rascunhoItemSchema = z.strictObject({
  productId: z
    .number({ error: 'Informe o produto de cada item.' })
    .int('O produto do item é inválido.')
    .positive('O produto do item é inválido.'),
  quantidadeKg: decisaoKgField,
  observacao: decisaoObservacaoField.optional(),
});

export const forecastRascunhoCotacaoPutSchema = z
  .strictObject({
    itens: z
      .array(rascunhoItemSchema, { error: 'Informe a lista de itens do rascunho.' })
      .max(FORECAST_RASCUNHO_ITENS_MAX, `O rascunho aceita no máximo ${FORECAST_RASCUNHO_ITENS_MAX} itens.`),
    atualizadoEm: z.iso.datetime({ error: 'atualizadoEm deve ser uma data ISO 8601.' }).nullable().optional(),
  })
  .superRefine((value, ctx) => {
    const vistos = new Set<number>();
    value.itens.forEach((item, index) => {
      if (vistos.has(item.productId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['itens', index, 'productId'],
          message: 'O mesmo produto aparece mais de uma vez no rascunho.',
        });
      }
      vistos.add(item.productId);
    });
  });

export type ForecastRascunhoCotacaoPutInput = z.infer<typeof forecastRascunhoCotacaoPutSchema>;

// Criacao de cotacoes em lote a partir do Forecast (E4a): POST /forecast/snapshots/:id/cotacoes. Cada item: produto da
// quinzena, kg a cotar (> 0 e <= 10.000.000, ate 3 casas; a cotacao leva o kg inteiro para cima), observacao interna
// (grava so na decisao, nunca na cotacao nem no AuditLog), `incluidoManualmente` (item de fora da lista, como no PUT de
// decisao) e `atualizadoEm` (opcional: o `atualizadaEm` da decisao que o cliente leu; `null` = o cliente nao viu decisao).
// Os campos da cotacao sao opcionais e herdam os padroes da CotacaoNova (FOB, origem Shanghai, USD, sem prazo/destino) e
// valem para TODAS as cotacoes do lote (uma por fonte). Chave desconhecida = 400.
export const FORECAST_COTACAO_LOTE_ITENS_MAX = 100;
const COTACAO_PORTO_MAX = 120;

const cotacaoLoteItemSchema = z.strictObject({
  productId: z
    .number({ error: 'Informe o produto de cada item.' })
    .int('O produto do item é inválido.')
    .positive('O produto do item é inválido.'),
  quantidadeKg: decisaoKgField.refine((v) => v > 0, { message: 'A quantidade a cotar deve ser maior que zero.' }),
  observacao: decisaoObservacaoField.optional(),
  incluidoManualmente: z.boolean({ error: 'incluidoManualmente deve ser true ou false.' }).optional(),
  atualizadoEm: z.iso.datetime({ error: 'atualizadoEm deve ser uma data ISO 8601.' }).nullable().optional(),
});

const cotacaoPortoField = z
  .string({ error: 'O porto deve ser um texto.' })
  .trim()
  .max(COTACAO_PORTO_MAX, `O porto aceita no máximo ${COTACAO_PORTO_MAX} caracteres.`)
  .transform((value) => (value === '' ? null : value))
  .nullable();

const cotacaoLoteCodigoSchema = z.strictObject({
  fonte: z
    .string({ error: 'Informe a fonte do código.' })
    .trim()
    .min(1, 'Informe a fonte do código.')
    .max(COTACAO_PORTO_MAX, `A fonte do código aceita no máximo ${COTACAO_PORTO_MAX} caracteres.`),
  requestCode: z
    .string({ error: 'Informe o código da cotação.' })
    .trim()
    .min(1, 'Informe o código da cotação.')
    .transform((value) => value.toUpperCase()),
});

export const forecastCotacoesLotePostSchema = z
  .strictObject({
    itens: z
      .array(cotacaoLoteItemSchema, { error: 'Informe a lista de itens a cotar.' })
      .min(1, 'Informe ao menos um item a cotar.')
      .max(FORECAST_COTACAO_LOTE_ITENS_MAX, `O lote aceita no máximo ${FORECAST_COTACAO_LOTE_ITENS_MAX} itens.`),
    desiredIncoterm: z
      .array(z.nativeEnum(Incoterm, { error: 'Incoterm inválido.' }), { error: 'Informe os Incoterms em uma lista.' })
      .min(1, 'Informe ao menos um Incoterm.')
      .optional(),
    destinationPort: cotacaoPortoField.optional(),
    originPort: cotacaoPortoField.optional(),
    currency: z
      .string({ error: 'Informe um código de moeda válido.' })
      .trim()
      .transform((value) => value.toUpperCase())
      .refine((value) => /^[A-Z]{3}$/.test(value), { message: 'Informe um código de moeda válido.' })
      .optional(),
    deadlineAt: z.iso.datetime({ error: 'deadlineAt deve ser uma data ISO 8601.' }).nullable().optional(),
    // Codigo da cotacao informado por fonte (opcional): mesmas regras do `requestCode` de `domain.ts` (trim + maiusculas,
    // sem formato). Fonte sem entrada aqui segue com o codigo gerado (`buildRequestCode`).
    codigosCotacao: z
      .array(cotacaoLoteCodigoSchema, { error: 'Informe os códigos das cotações em uma lista.' })
      .max(FORECAST_COTACAO_LOTE_ITENS_MAX, `O lote aceita no máximo ${FORECAST_COTACAO_LOTE_ITENS_MAX} códigos.`)
      .optional(),
  })
  .superRefine((value, ctx) => {
    const vistos = new Set<number>();
    value.itens.forEach((item, index) => {
      if (vistos.has(item.productId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['itens', index, 'productId'],
          message: 'O mesmo produto aparece mais de uma vez no lote.',
        });
      }
      vistos.add(item.productId);
    });
    const fontes = new Set<string>();
    const codigos = new Set<string>();
    (value.codigosCotacao ?? []).forEach((entrada, index) => {
      const chave = entrada.fonte.trim().toUpperCase();
      if (fontes.has(chave)) {
        ctx.addIssue({
          code: 'custom',
          path: ['codigosCotacao', index, 'fonte'],
          message: 'A mesma fonte tem mais de um código.',
        });
      }
      fontes.add(chave);
      if (codigos.has(entrada.requestCode)) {
        ctx.addIssue({
          code: 'custom',
          path: ['codigosCotacao', index, 'requestCode'],
          message: 'O mesmo código foi informado para mais de uma fonte.',
        });
      }
      codigos.add(entrada.requestCode);
    });
  });

export type ForecastCotacoesLotePostInput = z.infer<typeof forecastCotacoesLotePostSchema>;

// Vincular cotacao EXISTENTE a um item do Forecast (PR2): params das 3 rotas (quinzena + produto) e corpo do PUT.
export const forecastVinculoCotacaoParamsSchema = z.object({
  id: z.coerce.number({ error: 'Quinzena invalida.' }).int('Quinzena invalida.').positive('Quinzena invalida.'),
  productId: z.coerce.number({ error: 'Produto inválido.' }).int('Produto inválido.').positive('Produto inválido.'),
});

export const forecastVinculoCotacaoPutSchema = z.strictObject({
  quoteRequestId: z
    .number({ error: 'Informe a cotação.' })
    .int('Informe a cotação.')
    .positive('Informe a cotação.'),
  substituir: z.boolean({ error: 'substituir deve ser verdadeiro ou falso.' }).optional(),
});

export type ForecastVinculoCotacaoPutInput = z.infer<typeof forecastVinculoCotacaoPutSchema>;

// Ocasioes que afetam o lead time (PR 1): feriado, greve, fechamento de porto, safra. Cadastro por admin/comprador; so
// informa no relatorio (nao muda o motor). Chave desconhecida = 400 (inclusive `coverWithStock`, que existe so na coluna).
// Escopo: `global` sem pais/fonte; `pais` com `countryCode`; `fonte` com `sourceId` (a fonte ativa e conferida no service).
// No PATCH os blocos sao atomicos: escopo (scopeType + countryCode + sourceId), periodo (startDate + endDate) e efeito
// (effectKind + effectValue) vem completos ou nao vem.
const ocasiaoNomeField = z
  .string({ error: 'Informe o nome da ocasião.' })
  .trim()
  .min(1, 'Informe o nome da ocasião.')
  .max(FORECAST_OCASIAO_NOME_MAX, `O nome aceita no máximo ${FORECAST_OCASIAO_NOME_MAX} caracteres.`);

const ocasiaoObservacaoField = z
  .string({ error: 'A observação deve ser um texto (ou null).' })
  .trim()
  .max(FORECAST_OCASIAO_OBS_MAX, `A observação aceita no máximo ${FORECAST_OCASIAO_OBS_MAX} caracteres.`)
  .transform((value) => (value === '' ? null : value))
  .nullable();

const ocasiaoEscopoField = z.enum(FORECAST_OCASIAO_ESCOPOS, { error: 'Escopo inválido (global, pais ou fonte).' });
const ocasiaoRecorrenciaField = z.enum(FORECAST_OCASIAO_RECORRENCIAS, { error: 'Recorrência inválida (nenhuma ou anual).' });
const ocasiaoEtapaField = z.enum(FORECAST_OCASIAO_ETAPAS, {
  error: 'Etapa inválida (total, prontidao, embarque, transito ou liberacao).',
});
const ocasiaoEfeitoField = z.enum(FORECAST_OCASIAO_EFEITOS, { error: 'Tipo de efeito inválido (dias ou percentual).' });
const ocasiaoDataField = (campo: string) => dateKeyField(`Informe ${campo} (AAAA-MM-DD).`);
const ocasiaoFonteField = z
  .number({ error: 'Fonte inválida.' })
  .int('Fonte inválida.')
  .positive('Fonte inválida.')
  .max(2_147_483_647, 'Fonte inválida.'); // INTEGER do Postgres
const ocasiaoValorField = z.number({ error: 'Informe o valor do efeito.' });

function regraEscopoOcasiao(
  value: { scopeType: (typeof FORECAST_OCASIAO_ESCOPOS)[number]; countryCode?: string | null; sourceId?: number | null },
  ctx: z.RefinementCtx,
): void {
  const temPais = value.countryCode !== undefined && value.countryCode !== null;
  const temFonte = value.sourceId !== undefined && value.sourceId !== null;
  if (value.scopeType === 'global' && (temPais || temFonte)) {
    ctx.addIssue({ code: 'custom', message: 'Ocasião global não tem país nem fonte.' });
  }
  if (value.scopeType === 'pais') {
    if (!temPais) {
      ctx.addIssue({ code: 'custom', path: ['countryCode'], message: 'Informe o país da ocasião.' });
    }
    if (temFonte) {
      ctx.addIssue({ code: 'custom', path: ['sourceId'], message: 'Ocasião de país não tem fonte.' });
    }
  }
  if (value.scopeType === 'fonte') {
    if (!temFonte) {
      ctx.addIssue({ code: 'custom', path: ['sourceId'], message: 'Informe a fonte da ocasião.' });
    }
    if (temPais) {
      ctx.addIssue({ code: 'custom', path: ['countryCode'], message: 'Ocasião de fonte não tem país.' });
    }
  }
}

function regraPeriodoOcasiao(value: { startDate: string; endDate: string }, ctx: z.RefinementCtx): void {
  if (!isValidDateKey(value.startDate) || !isValidDateKey(value.endDate)) {
    return;
  }
  if (value.endDate < value.startDate) {
    ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'O fim não pode ser anterior ao início.' });
    return;
  }
  if (daysUntil(value.endDate, value.startDate) + 1 > FORECAST_OCASIAO_DURACAO_MAX_DIAS) {
    ctx.addIssue({
      code: 'custom',
      path: ['endDate'],
      message: `O período aceita no máximo ${FORECAST_OCASIAO_DURACAO_MAX_DIAS} dias.`,
    });
  }
}

function regraEfeitoOcasiao(
  value: { effectKind: (typeof FORECAST_OCASIAO_EFEITOS)[number]; effectValue: number },
  ctx: z.RefinementCtx,
): void {
  if (value.effectKind === 'dias') {
    if (!Number.isInteger(value.effectValue) || value.effectValue < 0 || value.effectValue > FORECAST_OCASIAO_DIAS_MAX) {
      ctx.addIssue({
        code: 'custom',
        path: ['effectValue'],
        message: `Informe os dias como inteiro de 0 a ${FORECAST_OCASIAO_DIAS_MAX}.`,
      });
    }
    return;
  }
  if (
    value.effectValue < FORECAST_OCASIAO_PERCENTUAL_MIN ||
    value.effectValue > FORECAST_OCASIAO_PERCENTUAL_MAX ||
    !/^\d+(\.\d{1,2})?$/.test(String(value.effectValue))
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['effectValue'],
      message: `Informe o percentual de ${FORECAST_OCASIAO_PERCENTUAL_MIN} a ${FORECAST_OCASIAO_PERCENTUAL_MAX} com até 2 casas decimais.`,
    });
  }
}

export const forecastOcasiaoCreateSchema = z
  .strictObject({
    name: ocasiaoNomeField,
    scopeType: ocasiaoEscopoField,
    countryCode: countryCodeField.nullable().optional(),
    sourceId: ocasiaoFonteField.nullable().optional(),
    startDate: ocasiaoDataField('o início'),
    endDate: ocasiaoDataField('o fim'),
    recurrence: ocasiaoRecorrenciaField.default('nenhuma'),
    component: ocasiaoEtapaField.default('total'),
    effectKind: ocasiaoEfeitoField.default('dias'),
    effectValue: ocasiaoValorField,
    notes: ocasiaoObservacaoField.optional(),
    isActive: z.boolean({ error: 'Informe isActive (true/false).' }).default(true),
  })
  .superRefine((value, ctx) => {
    regraEscopoOcasiao(value, ctx);
    regraPeriodoOcasiao(value, ctx);
    regraEfeitoOcasiao(value, ctx);
  })
  .transform((value) => ({
    ...value,
    countryCode: value.countryCode ?? null,
    sourceId: value.sourceId ?? null,
    notes: value.notes ?? null,
  }));

export const forecastOcasiaoPatchSchema = z
  .strictObject({
    name: ocasiaoNomeField.optional(),
    scopeType: ocasiaoEscopoField.optional(),
    countryCode: countryCodeField.nullable().optional(),
    sourceId: ocasiaoFonteField.nullable().optional(),
    startDate: ocasiaoDataField('o início').optional(),
    endDate: ocasiaoDataField('o fim').optional(),
    recurrence: ocasiaoRecorrenciaField.optional(),
    component: ocasiaoEtapaField.optional(),
    effectKind: ocasiaoEfeitoField.optional(),
    effectValue: ocasiaoValorField.optional(),
    notes: ocasiaoObservacaoField.optional(),
    isActive: z.boolean({ error: 'Informe isActive (true/false).' }).optional(),
  })
  .superRefine((value, ctx) => {
    if (Object.values(value).every((campo) => campo === undefined)) {
      ctx.addIssue({ code: 'custom', message: 'Informe o que alterar na ocasião.' });
      return;
    }
    if (value.scopeType === undefined && (value.countryCode !== undefined || value.sourceId !== undefined)) {
      ctx.addIssue({ code: 'custom', path: ['scopeType'], message: 'Para alterar país ou fonte, informe também o escopo.' });
    }
    if (value.scopeType !== undefined) {
      regraEscopoOcasiao({ scopeType: value.scopeType, countryCode: value.countryCode, sourceId: value.sourceId }, ctx);
    }
    if ((value.startDate === undefined) !== (value.endDate === undefined)) {
      ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'Informe o início e o fim juntos.' });
    } else if (value.startDate !== undefined && value.endDate !== undefined) {
      regraPeriodoOcasiao({ startDate: value.startDate, endDate: value.endDate }, ctx);
    }
    if ((value.effectKind === undefined) !== (value.effectValue === undefined)) {
      ctx.addIssue({ code: 'custom', path: ['effectValue'], message: 'Informe o tipo e o valor do efeito juntos.' });
    } else if (value.effectKind !== undefined && value.effectValue !== undefined) {
      regraEfeitoOcasiao({ effectKind: value.effectKind, effectValue: value.effectValue }, ctx);
    }
  })
  .transform((value) =>
    value.scopeType === undefined
      ? value
      : { ...value, countryCode: value.countryCode ?? null, sourceId: value.sourceId ?? null },
  );

export const forecastOcasioesQuerySchema = z
  .object({
    de: dateKeyField('Informe a data inicial da janela (AAAA-MM-DD).').optional(),
    ate: dateKeyField('Informe a data final da janela (AAAA-MM-DD).').optional(),
    scopeType: ocasiaoEscopoField.optional(),
    countryCode: countryCodeField.optional(),
    sourceId: ocasiaoFonteField.optional(),
    ativa: z
      .enum(['true', 'false'], { error: 'Informe ativa=true ou ativa=false.' })
      .transform((value) => value === 'true')
      .optional(),
  })
  .superRefine((value, ctx) => {
    if ((value.de === undefined) !== (value.ate === undefined)) {
      ctx.addIssue({ code: 'custom', path: ['ate'], message: 'Informe a janela com de e ate juntos.' });
      return;
    }
    if (value.de !== undefined && value.ate !== undefined) {
      if (value.ate < value.de) {
        ctx.addIssue({ code: 'custom', path: ['ate'], message: 'A data final não pode ser anterior à inicial.' });
      } else if (daysUntil(value.ate, value.de) + 1 > FORECAST_OCASIOES_JANELA_MAX_DIAS) {
        ctx.addIssue({
          code: 'custom',
          path: ['ate'],
          message: `A janela aceita no máximo ${FORECAST_OCASIOES_JANELA_MAX_DIAS} dias.`,
        });
      }
    }
  });

export type ForecastOcasiaoCreateInput = z.infer<typeof forecastOcasiaoCreateSchema>;
export type ForecastOcasiaoPatchInput = z.infer<typeof forecastOcasiaoPatchSchema>;
export type ForecastOcasioesQueryInput = z.infer<typeof forecastOcasioesQuerySchema>;

// PO direta de itens de PRECO FECHADO (sem cotacao): o mesmo corpo da PO ao fornecedor (assunto, mensagem, forwarder, PDF em base64)
// sem `nonWinner` (nao ha proposta), mais os itens (produto + quantidade em kg, ate 3 casas) e a `chaveEnvio` de idempotencia gerada
// pelo cliente a cada tentativa. Um e-mail e um PDF para ate 50 itens do MESMO fornecedor (o servico confere). Forma antiga com
// `productId` + `quantidadeKg` soltos (um item) continua valendo e vira `itens` de 1. Chave desconhecida = 400. O preco NUNCA vem
// do corpo: sai do cadastro do produto.
export const FORECAST_PO_ITENS_MAX = 50;
/** Com varios itens a chave de cada PO e `${chaveEnvio}-${productId}` (<= 64): a chave do envio fica em ate 50. */
export const FORECAST_PO_CHAVE_MAX_COM_VARIOS = 50;

const forecastPoItemSchema = z.strictObject({
  productId: z.number({ error: 'Produto inválido.' }).int('Produto inválido.').positive('Produto inválido.'),
  quantidadeKg: z
    .number({ error: 'Informe a quantidade da PO em kg.' })
    .refine(quantidadeDaPoValida, 'Informe a quantidade da PO em kg (maior que zero, até 3 casas decimais).'),
});

// Item COTADO que viaja junto no mesmo envio (PO conjunta): so o produto e a proposta vencedora escolhida. Quantidade e preco
// NUNCA vem do corpo: saem da proposta (o servico confere que ela e a vencedora viva do mesmo fornecedor dos itens fixos).
const forecastPoCotadoSchema = z.strictObject({
  productId: forecastPoItemSchema.shape.productId,
  quoteResponseId: z
    .number({ error: 'Proposta inválida.' })
    .int('Proposta inválida.')
    .positive('Proposta inválida.'),
});
export type ForecastPoCotadoInput = z.infer<typeof forecastPoCotadoSchema>;

export const forecastPoPrecoFechadoSchema = z
  .strictObject({
    ...quotePurchaseOrderSchema.omit({ nonWinner: true }).shape,
    itens: z
      .array(forecastPoItemSchema, { error: 'Informe os itens da PO.' })
      .min(1, 'Escolha ao menos um item para a PO.')
      .max(FORECAST_PO_ITENS_MAX, `A PO aceita no máximo ${FORECAST_PO_ITENS_MAX} itens.`)
      .optional(),
    productId: forecastPoItemSchema.shape.productId.optional(),
    quantidadeKg: forecastPoItemSchema.shape.quantidadeKg.optional(),
    cotados: z
      .array(forecastPoCotadoSchema, { error: 'Informe os itens cotados da PO.' })
      .min(1, 'Escolha ao menos um item cotado ou remova o campo.')
      .max(FORECAST_PO_ITENS_MAX, `A PO aceita no máximo ${FORECAST_PO_ITENS_MAX} itens.`)
      .optional(),
    chaveEnvio: z.string({ error: 'Chave do envio inválida.' }).refine(chaveDeEnvioValida, 'Chave do envio inválida.'),
  })
  .superRefine((v, ctx) => {
    if (v.cotados !== undefined) {
      const fixos = v.itens !== undefined ? v.itens.map((i) => i.productId) : v.productId !== undefined ? [v.productId] : [];
      const cotados = v.cotados.map((c) => c.productId);
      if (new Set(cotados).size !== cotados.length) {
        ctx.addIssue({ code: 'custom', path: ['cotados'], message: 'Há itens cotados repetidos na PO.' });
      } else if (cotados.some((id) => fixos.includes(id))) {
        ctx.addIssue({ code: 'custom', path: ['cotados'], message: 'Um item não pode ser de preço fechado e cotado ao mesmo tempo na PO.' });
      }
      if (fixos.length + cotados.length > FORECAST_PO_ITENS_MAX) {
        ctx.addIssue({ code: 'custom', path: ['cotados'], message: `A PO aceita no máximo ${FORECAST_PO_ITENS_MAX} itens.` });
      }
    }
    const solto = v.productId !== undefined || v.quantidadeKg !== undefined;
    if (v.itens !== undefined && solto) {
      ctx.addIssue({ code: 'custom', message: 'Envie `itens` ou `productId` com `quantidadeKg`, não os dois.' });
      return;
    }
    if (v.itens === undefined) {
      if (v.productId === undefined || v.quantidadeKg === undefined) {
        ctx.addIssue({ code: 'custom', message: 'Escolha ao menos um item para a PO.' });
      }
      return;
    }
    if (new Set(v.itens.map((i) => i.productId)).size !== v.itens.length) {
      ctx.addIssue({ code: 'custom', path: ['itens'], message: 'Há itens repetidos na PO.' });
    }
    if (v.itens.length > 1 && v.chaveEnvio.length > FORECAST_PO_CHAVE_MAX_COM_VARIOS) {
      ctx.addIssue({ code: 'custom', path: ['chaveEnvio'], message: 'Chave do envio inválida.' });
    }
  })
  .transform(({ productId, quantidadeKg, itens, ...resto }) => ({
    ...resto,
    itens: itens ?? [{ productId: productId as number, quantidadeKg: quantidadeKg as number }],
  }));
export type ForecastPoPrecoFechadoInput = z.infer<typeof forecastPoPrecoFechadoSchema>;

// Consultas de leitura da PO conjunta (querystring). `cotados` = `productId:quoteResponseId` separados por virgula; `productIds` =
// os itens de preco fechado do envio (o fornecedor sai deles). Sem valor = lista vazia; valor invalido = 400.
const idDaQuery = (mensagem: string) =>
  z
    .string()
    .regex(/^[1-9]\d{0,9}$/, mensagem)
    .transform(Number)
    .refine((n) => Number.isSafeInteger(n) && n <= 2147483647, mensagem);

export const forecastPoCotadosQuerySchema = z
  .string()
  .transform((s) => s.split(',').map((t) => t.trim()))
  .pipe(
    z
      .array(
        z.string().transform((t, ctx) => {
          const partes = t.split(':');
          const produto = partes.length === 2 ? idDaQuery('Item cotado inválido.').safeParse(partes[0]) : null;
          const proposta = partes.length === 2 ? idDaQuery('Item cotado inválido.').safeParse(partes[1]) : null;
          if (!produto?.success || !proposta?.success) {
            ctx.addIssue({ code: 'custom', message: 'Item cotado inválido.' });
            return z.NEVER;
          }
          return { productId: produto.data, quoteResponseId: proposta.data } as ForecastPoCotadoInput;
        }),
      )
      .max(FORECAST_PO_ITENS_MAX, `A PO aceita no máximo ${FORECAST_PO_ITENS_MAX} itens.`),
  );

export const forecastPoCotadosElegiveisQuerySchema = z.object({
  productIds: z
    .string({ error: 'Produto inválido.' })
    .transform((s) => s.split(',').map((t) => t.trim()))
    .pipe(z.array(idDaQuery('Produto inválido.')).min(1, 'Produto inválido.').max(FORECAST_PO_ITENS_MAX, 'Produto inválido.')),
});

// Consulta da PO conjunta pela Comparacao: a proposta (QuoteResponse) vencedora aberta no modal da PO.
export const forecastPoPropostaParamsSchema = z.object({
  quoteResponseId: idDaQuery('Proposta inválida.'),
});

// Preco fechado do produto (PUT): valor por kg (ate 4 casas) + moeda + incoterm + validade, tudo obrigatorio; ou `limpar: true`
// (sozinho) para remover o preco. Chave desconhecida = 400. So admin e comprador (rota).
export const forecastPrecoFechadoPutSchema = z
  .strictObject({
    limpar: z.literal(true, { error: 'O campo limpar só aceita true.' }).optional(),
    valorPorKg: z
      .number({ error: 'Informe o preço por kg.' })
      .refine(valorPorKgValido, 'Informe o preço por kg (maior que zero, até 4 casas decimais).')
      .optional(),
    moeda: z.enum(PRECO_FECHADO_MOEDAS, { error: 'Moeda inválida.' }).optional(),
    incoterm: z.nativeEnum(Incoterm, { error: 'Incoterm inválido.' }).optional(),
    validoAte: dateKeyField('Informe até quando o preço vale.').optional(),
  })
  .superRefine((v, ctx) => {
    const termos = [v.valorPorKg, v.moeda, v.incoterm, v.validoAte];
    if (v.limpar === true) {
      if (termos.some((t) => t !== undefined)) {
        ctx.addIssue({ code: 'custom', message: 'Para remover o preço, envie só limpar: true.' });
      }
      return;
    }
    if (v.valorPorKg === undefined) ctx.addIssue({ code: 'custom', path: ['valorPorKg'], message: 'Informe o preço por kg.' });
    else if (v.moeda === undefined) ctx.addIssue({ code: 'custom', path: ['moeda'], message: 'Informe a moeda.' });
    else if (v.incoterm === undefined) ctx.addIssue({ code: 'custom', path: ['incoterm'], message: 'Informe o incoterm.' });
    else if (v.validoAte === undefined) ctx.addIssue({ code: 'custom', path: ['validoAte'], message: 'Informe até quando o preço vale.' });
  });
export type ForecastPrecoFechadoPutInput = z.infer<typeof forecastPrecoFechadoPutSchema>;
