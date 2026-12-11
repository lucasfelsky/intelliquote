import { Incoterm, QuoteRequestStatus, SupplierStatus } from '@prisma/client';
import { z } from 'zod';
import {
  PO_FILE_NAME_MAX_LENGTH,
  PO_INVALID_FILE_NAME_MESSAGE,
  PO_MAX_ATTACHMENTS,
  PO_TOO_MANY_FILES_MESSAGE,
} from '../constants/purchaseOrder';
import { USER_ROLES } from '../constants/roles';
import { cleanProposedName, normalizeItemNameKey } from '../utils/commercialItemName';
import { normalizeAcceptedIncoterms } from '../utils/incoterm';
import { ORIGIN_PORT_MAX_LENGTH } from '../utils/originPort';

const requiredTrimmedStringField = z.string().trim().min(1);
const uppercaseTrimmedStringField = requiredTrimmedStringField.transform((value) =>
  value.toUpperCase(),
);
const lowercasedEmailField = z.string().trim().email().transform((value) =>
  value.toLowerCase(),
);

const optionalTrimmedStringField = z.preprocess(
  (value) =>
    value === undefined || value === null || value === '' ? undefined : value,
  requiredTrimmedStringField.optional(),
);
const optionalUppercaseTrimmedStringField = z.preprocess(
  (value) =>
    value === undefined || value === null || value === '' ? undefined : value,
  uppercaseTrimmedStringField.optional(),
);
const nullableTrimmedStringField = z.preprocess(
  (value) =>
    value === undefined || value === null || value === '' ? null : value,
  requiredTrimmedStringField.nullable(),
);
const nullableOptionalTrimmedStringField = z.preprocess(
  (value) =>
    value === undefined ? undefined : value === null || value === '' ? null : value,
  requiredTrimmedStringField.nullable().optional(),
);
const optionalEmailField = z.preprocess(
  (value) =>
    value === undefined || value === null || value === '' ? undefined : value,
  lowercasedEmailField.optional(),
);

const currencyCodeField = uppercaseTrimmedStringField.refine(
  (value) => /^[A-Z]{3}$/.test(value),
  {
    message: 'Informe um codigo de moeda valido.',
  },
);
const optionalCurrencyCodeField = z.preprocess(
  (value) =>
    value === undefined || value === null || value === '' ? undefined : value,
  currencyCodeField.optional(),
);

const positiveNumberField = z.coerce.number().positive();
const positiveIntegerField = z.coerce.number().int().positive();
const nonNegativeNumberField = z.coerce.number().min(0);
const nonNegativeIntegerField = z.coerce.number().int().min(0);

const optionalPositiveNumberField = z.preprocess(
  (value) =>
    value === undefined || value === null || value === '' ? undefined : value,
  positiveNumberField.optional(),
);
const optionalPositiveIntegerField = z.preprocess(
  (value) =>
    value === undefined || value === null || value === '' ? undefined : value,
  positiveIntegerField.optional(),
);
const optionalNonNegativeNumberField = z.preprocess(
  (value) =>
    value === undefined || value === null || value === '' ? undefined : value,
  nonNegativeNumberField.optional(),
);
const nullableNonNegativeIntegerField = z.preprocess(
  (value) =>
    value === undefined || value === null || value === '' ? null : value,
  nonNegativeIntegerField.nullable(),
);
const nullableOptionalNonNegativeIntegerField = z.preprocess(
  (value) =>
    value === undefined ? undefined : value === null || value === '' ? null : value,
  nonNegativeIntegerField.nullable().optional(),
);

const incotermField = z.nativeEnum(Incoterm);
const optionalIncotermField = z.preprocess(
  (value) =>
    value === undefined || value === null || value === '' ? undefined : value,
  incotermField.optional(),
);
// Fornecedor sem incoterm selecionado = aceita todos (normaliza para os 11).
const acceptedIncotermsCreateField = z.preprocess(
  (value) => (value === undefined || value === null ? [] : value),
  z.array(incotermField).transform(normalizeAcceptedIncoterms),
);
const acceptedIncotermsUpdateField = z
  .array(incotermField)
  .transform(normalizeAcceptedIncoterms)
  .optional();

const nullableDateField = z.preprocess(
  (value) =>
    value === undefined || value === null || value === '' ? null : value,
  z.coerce.date().nullable(),
);
const nullableOptionalDateField = z.preprocess(
  (value) =>
    value === undefined ? undefined : value === null || value === '' ? null : value,
  z.coerce.date().nullable().optional(),
);
const optionalDateField = z.preprocess(
  (value) =>
    value === undefined || value === null || value === '' ? undefined : value,
  z.coerce.date().optional(),
);

// F12 (backlog 2026-07-12): etiquetas livres do fornecedor. Trim, descarta
// vazias, limita tamanho e dedup (case-insensitive) preservando a 1a grafia.
const tagsField = z.preprocess(
  (value) => (value === undefined || value === null || value === '' ? undefined : value),
  z
    .array(z.string().trim().min(1).max(40))
    .max(20)
    .transform((tags) => {
      const seen = new Set<string>();
      const result: string[] = [];
      for (const tag of tags) {
        const key = tag.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        result.push(tag);
      }
      return result;
    })
    .optional(),
);

// F12: nota por dimensao (1..5).
const ratingField = z.coerce.number().int().min(1).max(5);

// Fornecedor <-> ItemFamily (m2m implicito): ids das familias vinculadas ao
// fornecedor. Opcional; quando ausente, o controller nao toca em `families`.
const familyIdsField = z.preprocess(
  (value) => (value === undefined || value === null || value === '' ? undefined : value),
  z.array(positiveIntegerField).optional(),
);

export const supplierCreateSchema = z.object({
  name: requiredTrimmedStringField,
  website: nullableTrimmedStringField.optional(),
  acceptedIncoterms: acceptedIncotermsCreateField,
  status: z.nativeEnum(SupplierStatus).optional(),
  country: nullableTrimmedStringField.optional(),
  notes: nullableTrimmedStringField.optional(),
  paymentTermsDays: nonNegativeIntegerField.optional(),
  tags: tagsField,
  familyIds: familyIdsField,
});

export const supplierUpdateSchema = z.object({
  name: optionalTrimmedStringField,
  website: nullableOptionalTrimmedStringField,
  acceptedIncoterms: acceptedIncotermsUpdateField,
  status: z.nativeEnum(SupplierStatus).optional(),
  country: nullableOptionalTrimmedStringField,
  notes: nullableOptionalTrimmedStringField,
  documentsNotes: nullableTrimmedText(2000, 'As observacoes da documentacao devem ter no maximo 2000 caracteres.'),
  paymentTermsDays: nonNegativeIntegerField.optional(),
  tags: tagsField,
  familyIds: familyIdsField,
});

// Importação em massa de fornecedores via planilha (.xlsx). O parser puro
// (`src/utils/supplierImport.ts`) monta o candidato linha a linha e valida
// aqui antes de aceitar; a mensagem de erro do Zod vira 1 dos `reasons`.
export const supplierImportRowSchema = z.object({
  name: requiredTrimmedStringField,
  country: nullableTrimmedStringField,
  website: nullableTrimmedStringField,
  acceptedIncoterms: acceptedIncotermsCreateField,
  paymentTermsDays: nonNegativeIntegerField,
  familyIds: z.array(positiveIntegerField).default([]),
  tags: tagsField,
  notes: nullableTrimmedStringField,
  contacts: z
    .array(
      z.object({
        name: requiredTrimmedStringField,
        email: lowercasedEmailField,
        phone: nullableTrimmedStringField,
        position: nullableTrimmedStringField,
      }),
    )
    .max(20),
});

export const supplierImportPreviewSchema = z.object({
  contentBase64: z.string().min(1),
});

export const supplierImportConfirmSchema = z.object({
  rows: z
    .array(
      z.object({
        row: positiveIntegerField,
        data: supplierImportRowSchema,
      }),
    )
    .min(1)
    .max(500),
});

// F12: avaliacao opcional do fornecedor vencedor, capturada ao concluir a
// cotacao. O supplierId e' validado no controller (precisa ter respondido a
// cotacao). comment opcional.
export const supplierReviewInputSchema = z.object({
  supplierId: positiveIntegerField,
  priceRating: ratingField,
  leadTimeRating: ratingField,
  qualityRating: ratingField,
  comment: nullableTrimmedStringField.optional(),
});

export const quoteRequestCloseSchema = z.object({
  notifyLosers: z.boolean().optional(),
  review: supplierReviewInputSchema.optional(),
});

// Unidades aceitas em solicitacoes do comercial (e nos itens inline da cotacao criada a partir delas).
export const COMMERCIAL_REQUEST_UNITS = ['KG', 'UN', 'M3', 'L', 'TON', 'BOX'] as const;

// Limite do tipo Int do Postgres: id maior viraria erro 500 no banco; aqui vira 400.
const MAX_DB_INT = 2147483647;

// PR2 (solicitacoes do comercial): itens inline + vinculo, SO aceitos juntos.
const quoteRequestLinkedItemSchema = z.object({
  catalogItemId: z
    .number({ error: 'Item invalido.' })
    .int('Item invalido.')
    .positive('Item invalido.')
    .max(MAX_DB_INT, 'Item invalido.'),
  quantity: z
    .number({ error: 'Quantidade invalida.' })
    .int('A quantidade deve ser um numero inteiro.')
    .positive('A quantidade deve ser maior que zero.')
    .max(2147483647, 'A quantidade excede o limite permitido.'),
  unit: z.enum(COMMERCIAL_REQUEST_UNITS, { error: 'Unidade invalida.' }),
  targetPrice: z
    .number({ error: 'Preco-alvo invalido.' })
    .positive('O preco-alvo deve ser maior que zero.')
    .max(9999999999.99, 'O preco-alvo excede o limite permitido.')
    // Coluna Decimal(12,2): mais casas seriam arredondadas em silencio.
    .refine((v) => /^\d+(\.\d{1,2})?$/.test(String(v)), {
      message: 'O preco-alvo aceita no maximo 2 casas decimais.',
    })
    .nullable()
    .optional(),
  notes: z.string().trim().max(2000, 'As observacoes do item excedem o limite.').nullable().optional(),
});

export const quoteRequestCreateSchema = z
  .object({
  commercialRequestIds: z
    .array(
      z
        .number({ error: 'Solicitacao invalida.' })
        .int('Solicitacao invalida.')
        .positive('Solicitacao invalida.')
        .max(MAX_DB_INT, 'Solicitacao invalida.'),
    )
    .min(1, 'Informe ao menos uma solicitacao.')
    .max(20, 'Limite de 20 solicitacoes por cotacao.')
    .optional(),
  items: z
    .array(quoteRequestLinkedItemSchema)
    .min(1, 'Informe ao menos um item.')
    .max(50, 'Limite de 50 itens por cotacao.')
    .optional(),
  requestCode: optionalUppercaseTrimmedStringField,
  productName: nullableTrimmedStringField.optional(),
  quantity: optionalPositiveIntegerField,
  description: nullableTrimmedStringField.optional(),
  desiredIncoterm: z.array(incotermField).min(1),
  destinationPort: nullableTrimmedStringField.optional(),
  originPort: nullableTrimmedStringField.optional(),
  currency: optionalCurrencyCodeField,
  deadlineAt: nullableDateField.optional(),
  status: z.nativeEnum(QuoteRequestStatus).optional(),
})
  .superRefine((value, ctx) => {
    const hasIds = value.commercialRequestIds !== undefined;
    const hasItems = value.items !== undefined;
    if (hasIds !== hasItems) {
      ctx.addIssue({
        code: 'custom',
        path: [hasIds ? 'items' : 'commercialRequestIds'],
        message: 'Informe commercialRequestIds e items juntos.',
      });
      return;
    }
    if (value.commercialRequestIds) {
      const seenRequests = new Set<number>();
      value.commercialRequestIds.forEach((id, index) => {
        if (seenRequests.has(id)) {
          ctx.addIssue({
            code: 'custom',
            path: ['commercialRequestIds', index],
            message: 'Ha solicitacoes repetidas na cotacao.',
          });
        }
        seenRequests.add(id);
      });
    }
    if (value.items) {
      const seenItems = new Set<number>();
      value.items.forEach((item, index) => {
        if (seenItems.has(item.catalogItemId)) {
          ctx.addIssue({
            code: 'custom',
            path: ['items', index, 'catalogItemId'],
            message: 'Ha itens repetidos na cotacao.',
          });
        }
        seenItems.add(item.catalogItemId);
      });
    }
  });

export const quoteRequestUpdateSchema = z.object({
  requestCode: optionalUppercaseTrimmedStringField,
  productName: nullableOptionalTrimmedStringField,
  quantity: optionalPositiveIntegerField,
  description: nullableOptionalTrimmedStringField,
  desiredIncoterm: z.array(incotermField).min(1).optional(),
  destinationPort: nullableOptionalTrimmedStringField,
  originPort: nullableOptionalTrimmedStringField,
  currency: optionalCurrencyCodeField,
  deadlineAt: nullableOptionalDateField,
});

// Filtro da lista de Cotacoes: PO enviada (true) / nao enviada (false); ausente = sem filtro.
export const quoteRequestPoSentQuerySchema = z.enum(['true', 'false']).optional();

// Filtro da lista de Cotacoes por mes de listagem (listedAt: criacao ou ultima reabertura; AAAA-MM, fuso de Sao Paulo); ausente = sem filtro.
export const quoteRequestMonthQuerySchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Informe o mes no formato AAAA-MM.')
  .optional();

// Porto de origem informado pelo fornecedor: ''/espacos viram null (herda a geral); max 120.
// undefined = ausente (no update, nao mexe).
const originPortField = z.preprocess(
  (value) => (typeof value === 'string' ? value.trim() || null : value),
  z.string().max(ORIGIN_PORT_MAX_LENGTH).nullable().optional(),
);

// Item da resposta manual. `isUnavailable` = "Temporarily unavailable": a API ignora
// preco/quantidade enviados e grava zeros; item disponivel exige unitPrice e quantity.
const quoteResponseItemInputSchema = z
  .object({
    quoteRequestItemId: positiveIntegerField,
    isUnavailable: z.boolean().optional().default(false),
    // undefined = nao informado (create grava false; update preserva o valor anterior)
    isDangerousGood: z.boolean().optional(),
    unitPrice: optionalPositiveNumberField,
    quantity: optionalPositiveIntegerField,
    leadTimeDays: nullableOptionalNonNegativeIntegerField,
    notes: nullableOptionalTrimmedStringField,
    originPort: originPortField,
  })
  .superRefine((item, ctx) => {
    if (item.isUnavailable) return;
    for (const field of ['unitPrice', 'quantity'] as const) {
      if (item[field] === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: [field],
          message: `Informe ${field} para todo item que nao esta marcado como indisponivel.`,
        });
      }
    }
  });

export const quoteResponseCreateSchema = z.object({
  quoteRequestId: positiveIntegerField,
  supplierId: positiveIntegerField,
  offeredPrice: optionalPositiveNumberField,
  targetPrice: optionalPositiveNumberField,
  currency: optionalCurrencyCodeField,
  exchangeRate: optionalPositiveNumberField,
  freightCost: optionalNonNegativeNumberField,
  insuranceCost: optionalNonNegativeNumberField,
  otherFees: optionalNonNegativeNumberField,
  importDuty: optionalNonNegativeNumberField,
  ipi: optionalNonNegativeNumberField,
  pis: optionalNonNegativeNumberField,
  cofins: optionalNonNegativeNumberField,
  offeredIncoterm: incotermField,
  paymentTermsDays: nonNegativeIntegerField,
  leadTimeDays: nullableNonNegativeIntegerField.optional(),
  notes: nullableTrimmedStringField.optional(),
  originPort: originPortField,
  submittedAt: optionalDateField,
  items: z.array(quoteResponseItemInputSchema).optional(),
});

export const quoteResponseUpdateSchema = z.object({
  quoteRequestId: optionalPositiveIntegerField,
  supplierId: optionalPositiveIntegerField,
  offeredPrice: optionalPositiveNumberField,
  targetPrice: optionalPositiveNumberField,
  currency: optionalCurrencyCodeField,
  exchangeRate: optionalPositiveNumberField,
  freightCost: optionalNonNegativeNumberField,
  insuranceCost: optionalNonNegativeNumberField,
  otherFees: optionalNonNegativeNumberField,
  importDuty: optionalNonNegativeNumberField,
  ipi: optionalNonNegativeNumberField,
  pis: optionalNonNegativeNumberField,
  cofins: optionalNonNegativeNumberField,
  offeredIncoterm: incotermField.optional(),
  paymentTermsDays: z.preprocess(
    (value) =>
      value === undefined || value === null || value === '' ? undefined : value,
    nonNegativeIntegerField.optional(),
  ),
  leadTimeDays: nullableOptionalNonNegativeIntegerField,
  notes: nullableOptionalTrimmedStringField,
  originPort: originPortField,
  submittedAt: optionalDateField,
  items: z.array(quoteResponseItemInputSchema).optional(),
});

// Usado tanto pra preview quanto pro envio de verdade do botao "Responder"
// (POST /quote-responses/:id/reply[/preview]). `subject`/`message` sao
// editados na hora, na modal de resposta -- por isso opcionais (sem eles,
// usa-se o default calculado a partir do item/fornecedor).
export const quoteResponseReplySchema = z.object({
  subject: z.string().trim().max(300).optional(),
  message: z.string().trim().max(4000).optional(),
  targetPrice: z.number().positive().nullable().optional(),
  // Target price POR ITEM (modal "Responder" em cotacoes multi-item). O
  // caminho de 1 item continua usando so' `targetPrice` acima (zero
  // regressao); este campo so' e' usado quando `items.length > 1`.
  itemTargets: z
    .array(
      z.object({
        quoteResponseItemId: positiveIntegerField,
        targetPrice: z.number().positive().nullable(),
      })
    )
    .optional(),
});

// Usado pelo botao "Enviar Ordem de Compra" (POST
// /quote-responses/:id/purchase-order) na tela de Comparacao. Anexo = upload
// de PDF em base64 (so'-envio, sem storage durave -- espelha o padrao do
// attachmentCreateSchema). `forwarderInfo` e' o contato do despachante,
// digitado na hora no modal. O 1o PDF fica nos campos fileName/contentBase64/fileType/fileSize;
// os demais (ate 4) vao em `extraAttachments`. So shape, SEM refine: `.omit()` em schema com
// refinement lanca no Zod 4 (forecast.ts omite `nonWinner`). O limite total (soma dos bytes) e
// aplicado no servico (PurchaseOrderEmailService.prepararAnexosDaPo).
export const quotePurchaseOrderSchema = z.object({
  subject: z.string().trim().max(300).optional(),
  message: z.string().trim().max(4000).optional(),
  forwarderInfo: z.string().trim().max(2000).optional(),
  forwarderId: positiveIntegerField.optional(),
  fileName: z.string().trim().min(1, 'Informe o nome do arquivo.'),
  contentBase64: z.string().min(1, 'Envie o conteudo do PDF em base64.'),
  fileType: z.literal(
    'application/pdf',
    'Apenas arquivos PDF sao aceitos para a Ordem de Compra.',
  ),
  fileSize: z.coerce.number().int().nonnegative(),
  extraAttachments: z
    .array(
      z.object({
        fileName: z
          .string()
          .trim()
          .min(1, 'Informe o nome do arquivo.')
          .max(PO_FILE_NAME_MAX_LENGTH, PO_INVALID_FILE_NAME_MESSAGE)
          // eslint-disable-next-line no-control-regex
          .refine((n) => !/[\\/\x00-\x1f\x7f]/.test(n), PO_INVALID_FILE_NAME_MESSAGE),
        contentBase64: z.string().min(1, 'Envie o conteúdo do PDF em base64.'),
        fileType: z.literal('application/pdf', 'Apenas arquivos PDF são aceitos para a Ordem de Compra.'),
        fileSize: z.coerce.number().int().nonnegative(),
      }),
    )
    .max(PO_MAX_ATTACHMENTS - 1, PO_TOO_MANY_FILES_MESSAGE)
    .optional(),
  // PO a uma proposta que NAO e a vencedora (ex.: parte dos itens fechada com outro
  // fornecedor). So a rota da proposta direta le; sem a confirmacao o backend recusa.
  nonWinner: z.boolean().optional(),
});

export const quoteComparisonWeightsSchema = z.object({
  priceWeight: optionalNonNegativeNumberField,
  paymentTermsWeight: optionalNonNegativeNumberField,
  incotermWeight: optionalNonNegativeNumberField,
  qualityWeight: optionalNonNegativeNumberField,
});

// A obrigatoriedade condicional de `reason` (exigido quando o vencedor manual
// difere do vencedor calculado) e' aplicada no controller, nao aqui.
export const quoteWinnerOverrideSchema = z.object({
  quoteResponseId: positiveIntegerField,
  // PR4a: vencedor = alternativa via parceiro (Credit Support) da resposta `quoteResponseId`.
  creditSupportRequestId: positiveIntegerField.optional(),
  reason: z.preprocess(
    (value) =>
      value === undefined ? undefined : value === null || value === '' ? null : value,
    z.string().trim().max(2000).nullable().optional(),
  ),
});

export const userCreateSchema = z.object({
  name: requiredTrimmedStringField,
  email: lowercasedEmailField,
  password: z.string().min(8, 'A palavra-passe deve ter pelo menos 8 caracteres.'),
  role: z.enum(USER_ROLES),
});

export const userUpdateSchema = z.object({
  name: optionalTrimmedStringField,
  email: optionalEmailField,
  role: z.enum(USER_ROLES).optional(),
  isActive: z.boolean().optional(),
});

export const userPasswordResetSchema = z.object({
  password: z.string().min(8, 'A palavra-passe deve ter pelo menos 8 caracteres.'),
});

// Assinatura de e-mail do proprio usuario (Minha conta). Texto: ate 2000
// caracteres apos o trim; string vazia vira null (remove o texto).
export const ACCOUNT_SIGNATURE_TEXT_MAX_LENGTH = 2000;
export const accountSignatureTextSchema = z.object({
  text: z
    .string('Informe o texto da assinatura (ou null para remover).')
    .trim()
    .max(
      ACCOUNT_SIGNATURE_TEXT_MAX_LENGTH,
      `O texto da assinatura deve ter no maximo ${ACCOUNT_SIGNATURE_TEXT_MAX_LENGTH} caracteres.`,
    )
    .nullable()
    .transform((value) => (value ? value : null)),
});

// Imagem da assinatura: so' PNG/JPEG. O tipo declarado precisa bater com o
// detectado pelo conteudo (validado no controller via detectImage).
export const accountSignatureImageSchema = z.object({
  fileName: z.string().trim().min(1, 'Informe o nome do arquivo.').max(255),
  contentBase64: z.string().min(1, 'Envie o conteudo da imagem em base64.'),
  fileType: z.enum(['image/png', 'image/jpeg'], 'Apenas imagens PNG ou JPEG sao aceitas.'),
  fileSize: z.coerce.number().int().nonnegative(),
});

export const passwordRecoveryRequestSchema = z.object({
  email: z.string().trim().email('Informe um e-mail valido.'),
});

export const passwordRecoveryResetSchema = z.object({
  token: z.string().trim().min(20, 'Token invalido.'),
  password: z.string().min(8, 'A palavra-passe deve ter pelo menos 8 caracteres.'),
});

const attachmentEntityTypeSchema = z.enum([
  'supplier',
  'quote_request',
  'quote_response',
  'quote_request_item',
]);

export const attachmentCreateSchema = z.object({
  fileName: z.string().trim().min(1, 'Informe o nome do arquivo.'),
  contentBase64: z.string().min(1, 'Envie o conteudo do arquivo em base64.'),
  fileType: z.string().trim().min(1, 'Informe o tipo do arquivo.'),
  fileSize: z.coerce.number().int().nonnegative(),
  entityType: attachmentEntityTypeSchema,
  entityId: z.union([z.string(), z.number()]).transform((value) => String(value)),
});

export const attachmentListQuerySchema = z.object({
  entityType: attachmentEntityTypeSchema.optional(),
  entityId: z.string().trim().min(1).optional(),
});

export const supplierContactCreateSchema = z.object({
  supplierId: positiveIntegerField.optional(),
  name: requiredTrimmedStringField,
  email: lowercasedEmailField,
  phone: nullableTrimmedStringField.optional(),
  position: nullableTrimmedStringField.optional(),
  role: nullableTrimmedStringField.optional(),
  isPrimary: z.boolean().optional(),
});

export const supplierContactUpdateSchema = z.object({
  name: optionalTrimmedStringField,
  email: optionalEmailField,
  phone: nullableOptionalTrimmedStringField,
  position: nullableOptionalTrimmedStringField,
  isPrimary: z.boolean().optional(),
});

export const reportQuerySchema = z.object({
  from: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? new Date(value) : undefined)),
  to: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? new Date(value) : undefined)),
});

export const helpArticleListQuerySchema = z.object({
  category: z
    .enum([
      'general',
      'fornecedor',
      'cotacao',
      'proposta',
      'comparacao',
      'auditoria',
      'usuarios',
      'anexos',
      'relatorios',
      'onboarding',
      'portal',
      'empresa',
    ])
    .optional(),
  search: z.string().trim().min(2).max(80).optional(),
});

// Parceiros de credito (Credit Support): cadastro de empresas que oferecem
// condicao de pagamento estendida. `contacts` sempre chega como a lista FINAL
// (no update, id existente = atualiza, sem id = cria, ausente = remove).
function boundedNullableOptionalField(max: number, label: string) {
  return z.preprocess(
    (value) =>
      value === undefined ? undefined : value === null || value === '' ? null : value,
    requiredTrimmedStringField
      .max(max, `${label} deve ter no maximo ${max} caracteres.`)
      .nullable()
      .optional(),
  );
}

// Website opcional; se presente, so http/https (rejeita javascript:, data: etc.).
const creditPartnerWebsiteField = z.preprocess(
  (value) =>
    value === undefined ? undefined : value === null || value === '' ? null : value,
  requiredTrimmedStringField
    .max(300, 'O website deve ter no maximo 300 caracteres.')
    .refine(
      (value) => {
        try {
          const url = new URL(value);
          return url.protocol === 'http:' || url.protocol === 'https:';
        } catch {
          return false;
        }
      },
      { message: 'Informe um website valido com http:// ou https://.' },
    )
    .nullable()
    .optional(),
);

const creditPartnerContactBaseSchema = z.object({
  id: positiveIntegerField.optional(),
  name: requiredTrimmedStringField.max(200, 'O nome do contato deve ter no maximo 200 caracteres.'),
  email: lowercasedEmailField.refine((value) => value.length <= 254, {
    message: 'O e-mail deve ter no maximo 254 caracteres.',
  }),
  phone: boundedNullableOptionalField(40, 'O telefone'),
  position: boundedNullableOptionalField(120, 'O cargo'),
  isPrimary: z.boolean().optional(),
});

export const creditPartnerContactInputSchema = creditPartnerContactBaseSchema;

const creditPartnerContactsField = z
  .array(creditPartnerContactInputSchema)
  .min(1, 'Informe ao menos um contato.')
  .max(20, 'Limite de 20 contatos por parceiro.')
  .superRefine((contacts, ctx) => {
    const emails = new Set<string>();
    for (const contact of contacts) {
      if (emails.has(contact.email)) {
        ctx.addIssue({
          code: 'custom',
          message: 'Ha e-mails duplicados entre os contatos do parceiro.',
        });
        break;
      }
      emails.add(contact.email);
    }
    if (contacts.filter((contact) => contact.isPrimary === true).length > 1) {
      ctx.addIssue({
        code: 'custom',
        message: 'Apenas um contato pode ser o principal.',
      });
    }
  });

const creditPartnerNameField = requiredTrimmedStringField.max(
  200,
  'O nome do parceiro deve ter no maximo 200 caracteres.',
);

export const creditPartnerCreateSchema = z.object({
  name: creditPartnerNameField,
  taxId: boundedNullableOptionalField(40, 'O CNPJ/Tax ID'),
  website: creditPartnerWebsiteField,
  country: boundedNullableOptionalField(80, 'O pais'),
  notes: boundedNullableOptionalField(2000, 'As observacoes'),
  isActive: z.boolean().optional(),
  contacts: creditPartnerContactsField,
});

export const creditPartnerUpdateSchema = z.object({
  name: creditPartnerNameField.optional(),
  taxId: boundedNullableOptionalField(40, 'O CNPJ/Tax ID'),
  website: creditPartnerWebsiteField,
  country: boundedNullableOptionalField(80, 'O pais'),
  notes: boundedNullableOptionalField(2000, 'As observacoes'),
  isActive: z.boolean().optional(),
  contacts: creditPartnerContactsField.optional(),
});

export const creditPartnerListQuerySchema = z.object({
  active: z.enum(['true', 'false']).optional(),
});

// Forwarders (agentes de carga): cadastro usado no e-mail da Ordem de Compra.
// `contacts` e' a lista FINAL (mesma semantica dos parceiros de credito); e-mail
// do contato e' opcional e nao pode repetir entre contatos do mesmo forwarder.
const forwarderContactEmailField = z.preprocess(
  (value) =>
    value === undefined ? undefined : value === null || value === '' ? null : value,
  lowercasedEmailField
    .refine((value) => value.length <= 254, {
      message: 'O e-mail deve ter no maximo 254 caracteres.',
    })
    .nullable()
    .optional(),
);

export const forwarderContactInputSchema = z.object({
  id: positiveIntegerField.optional(),
  name: requiredTrimmedStringField.max(200, 'O nome do contato deve ter no maximo 200 caracteres.'),
  email: forwarderContactEmailField,
  phone: boundedNullableOptionalField(40, 'O telefone'),
});

const forwarderContactsField = z
  .array(forwarderContactInputSchema)
  .min(1, 'Informe ao menos um contato.')
  .max(20, 'Limite de 20 contatos por forwarder.')
  .superRefine((contacts, ctx) => {
    const emails = new Set<string>();
    for (const contact of contacts) {
      if (!contact.email) {
        continue;
      }
      if (emails.has(contact.email)) {
        ctx.addIssue({
          code: 'custom',
          message: 'Ha e-mails duplicados entre os contatos do forwarder.',
        });
        break;
      }
      emails.add(contact.email);
    }
  });

const forwarderCompanyNameField = requiredTrimmedStringField.max(
  200,
  'O nome da empresa deve ter no maximo 200 caracteres.',
);

const FORWARDER_INACTIVE_DEFAULT_MESSAGE = 'Forwarder inativo nao pode ser o padrao.';

export const forwarderCreateSchema = z
  .object({
    companyName: forwarderCompanyNameField,
    address: boundedNullableOptionalField(500, 'O endereco'),
    website: creditPartnerWebsiteField,
    internalReference: boundedNullableOptionalField(500, 'A referencia interna'),
    notes: boundedNullableOptionalField(2000, 'As observacoes'),
    isActive: z.boolean().optional(),
    isDefault: z.boolean().optional(),
    contacts: forwarderContactsField,
  })
  .refine((value) => !(value.isDefault === true && value.isActive === false), {
    message: FORWARDER_INACTIVE_DEFAULT_MESSAGE,
    path: ['isDefault'],
  });

export const forwarderUpdateSchema = z
  .object({
    companyName: forwarderCompanyNameField.optional(),
    address: boundedNullableOptionalField(500, 'O endereco'),
    website: creditPartnerWebsiteField,
    internalReference: boundedNullableOptionalField(500, 'A referencia interna'),
    notes: boundedNullableOptionalField(2000, 'As observacoes'),
    isActive: z.boolean().optional(),
    isDefault: z.boolean().optional(),
    contacts: forwarderContactsField.optional(),
  })
  .refine((value) => !(value.isDefault === true && value.isActive === false), {
    message: FORWARDER_INACTIVE_DEFAULT_MESSAGE,
    path: ['isDefault'],
  });

export const forwarderListQuerySchema = z.object({
  active: z.enum(['true', 'false']).optional(),
});

export const portalTokenRegenerateSchema = z.object({
  expiresInDays: z.number().int().min(1).max(60).optional(),
});

export {
  supplierPortalResponseItemSchema,
  supplierPortalResponseSubmitSchema,
  dispatchCreateSchema,
  dispatchRecipientSelectionSchema,
} from './supplierPortal';
export type {
  SupplierPortalResponseSubmitInput,
  SupplierPortalResponseItemInput,
  DispatchCreateInput,
} from './supplierPortal';

const purchaseOrderLabelField = z
  .string({ error: 'Informe o rotulo da PO.' })
  .trim()
  .min(1, 'Informe o rotulo da PO.')
  .max(60, 'O rotulo da PO deve ter no maximo 60 caracteres.');

export const purchaseOrderCreateSchema = z
  .object({
    label: purchaseOrderLabelField.optional(),
    adoptUnassigned: z.boolean().optional().default(false),
    group: z.boolean().optional().default(false),
  })
  .refine((v) => !v.group || (v.label === undefined && !v.adoptUnassigned), {
    message: 'Agrupar por PO nao aceita rotulo nem adoptUnassigned.',
  });

export const purchaseOrderRenameSchema = z.object({
  label: purchaseOrderLabelField,
});

export const purchaseOrderReorderSchema = z.object({
  orderedIds: z.array(z.number().int().positive()),
});

export const itemMovePurchaseOrderSchema = z.object({
  purchaseOrderId: z.number().int().positive().nullable(),
});

export const itemCreatePurchaseOrderIdSchema = z.number().int().positive();

// Credit Support (PR2a): encaminhamento da proposta ao parceiro de credito.
const creditSupportTtlField = z
  .number({ error: 'Informe a validade do link em dias.' })
  .int('A validade do link deve ser um numero inteiro de dias.')
  .min(1, 'A validade do link deve ser de no minimo 1 dia.')
  .max(60, 'A validade do link deve ser de no maximo 60 dias.');

export const creditSupportForwardSchema = z.object({
  creditPartnerId: z
    .number({ error: 'Parceiro de credito invalido.' })
    .int('Parceiro de credito invalido.')
    .positive('Parceiro de credito invalido.')
    .optional(),
  contactIds: z
    .array(
      z
        .number({ error: 'Contato invalido.' })
        .int('Contato invalido.')
        .positive('Contato invalido.'),
    )
    .min(1, 'Selecione ao menos um contato.')
    .max(20, 'Limite de 20 contatos por encaminhamento.')
    .refine((ids) => new Set(ids).size === ids.length, {
      message: 'Ha contatos repetidos na selecao.',
    })
    .optional(),
  subject: z
    .string({ error: 'Assunto invalido.' })
    .trim()
    .min(1, 'Informe o assunto do e-mail.')
    .max(255, 'O assunto deve ter no maximo 255 caracteres.')
    .optional(),
  message: z
    .string({ error: 'Mensagem invalida.' })
    .max(4000, 'A mensagem deve ter no maximo 4000 caracteres.')
    .optional(),
  ttlDays: creditSupportTtlField.optional(),
});

export const creditSupportResendSchema = z.object({
  ttlDays: creditSupportTtlField.optional(),
});

export type CreditSupportForwardInput = z.infer<typeof creditSupportForwardSchema>;

// Solicitacoes do comercial (PR1). Quantidade inteira positiva (mesmo tipo de
// QuoteRequestItem.quantity); unidades = lista de CotacaoNova.
// (COMMERCIAL_REQUEST_UNITS sobe para antes de quoteRequestCreateSchema no PR2.)
const commercialRequestStatusEnum = z.enum(['pending', 'quoting', 'fulfilled', 'rejected']);

function nullableTrimmedText(max: number, message: string) {
  return z.preprocess(
    (value) => {
      if (value === undefined) return undefined;
      if (value === null) return null;
      if (typeof value === 'string') {
        const trimmed = value.trim();
        return trimmed === '' ? null : trimmed;
      }
      return value;
    },
    z.string({ error: message }).max(max, message).nullable().optional(),
  );
}

export const commercialRequestCreateSchema = z
  .object({
    customerName: nullableTrimmedText(200, 'O cliente deve ter no maximo 200 caracteres.'),
    notes: nullableTrimmedText(2000, 'As observacoes devem ter no maximo 2000 caracteres.'),
    items: z
      .array(
        z.object({
          // Item de catalogo OU item novo (proposedName): exatamente um (superRefine abaixo).
          catalogItemId: z
            .number({ error: 'Item invalido.' })
            .int('Item invalido.')
            .positive('Item invalido.')
            .optional(),
          proposedName: z.preprocess(
            (value) => {
              if (value === undefined || value === null) return undefined;
              return typeof value === 'string' ? cleanProposedName(value) : value;
            },
            z
              .string({ error: 'Nome do item novo invalido.' })
              .min(2, 'O nome do item novo deve ter ao menos 2 caracteres.')
              .max(120, 'O nome do item novo deve ter no maximo 120 caracteres.')
              .optional(),
          ),
          notes: nullableTrimmedText(500, 'A observacao do item deve ter no maximo 500 caracteres.'),
          quantity: z
            .number({ error: 'Quantidade invalida.' })
            .int('A quantidade deve ser um numero inteiro.')
            .positive('A quantidade deve ser maior que zero.')
            .max(2147483647, 'A quantidade excede o limite permitido.'),
          unit: z.enum(COMMERCIAL_REQUEST_UNITS, { error: 'Unidade invalida.' }),
          targetPrice: z
            .number({ error: 'Preco-alvo invalido.' })
            .positive('O preco-alvo deve ser maior que zero.')
            .max(9999999999.99, 'O preco-alvo excede o limite permitido.')
            // Coluna Decimal(12,2): mais casas seriam arredondadas em silencio.
            .refine((v) => /^\d+(\.\d{1,2})?$/.test(String(v)), {
              message: 'O preco-alvo aceita no maximo 2 casas decimais.',
            })
            .nullable()
            .optional(),
          targetCurrency: optionalCurrencyCodeField,
        }),
      )
      .min(1, 'Informe ao menos um item.')
      .max(50, 'Limite de 50 itens por solicitacao.'),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<number>();
    const seenNewKeys = new Set<string>();
    value.items.forEach((item, index) => {
      const hasCatalog = item.catalogItemId !== undefined;
      const hasProposed = item.proposedName !== undefined;
      if (hasCatalog === hasProposed) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', index],
          message: 'Informe o item do catalogo ou o nome do item novo.',
        });
        return;
      }
      if (item.catalogItemId !== undefined) {
        if (seen.has(item.catalogItemId)) {
          ctx.addIssue({
            code: 'custom',
            path: ['items', index, 'catalogItemId'],
            message: 'Ha itens repetidos na solicitacao.',
          });
        }
        seen.add(item.catalogItemId);
      } else if (item.proposedName !== undefined) {
        const key = normalizeItemNameKey(item.proposedName);
        if (seenNewKeys.has(key)) {
          ctx.addIssue({
            code: 'custom',
            path: ['items', index, 'proposedName'],
            message: 'Ha itens novos repetidos na solicitacao.',
          });
        }
        seenNewKeys.add(key);
      }
    });
  });

export const commercialRequestListQuerySchema = z.object({
  status: z.preprocess(
    (value) => (value === '' ? undefined : value),
    commercialRequestStatusEnum.optional(),
  ),
  requestedById: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.coerce.number().int().positive().optional(),
  ),
  // So a visao COMEX le este filtro (cotacao -> solicitacoes ligadas a ela).
  quoteRequestId: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.coerce.number().int().positive().max(2147483647).optional(),
  ),
});

export const commercialCatalogSearchQuerySchema = z.object({
  search: z.preprocess(
    (value) => (typeof value === 'string' ? value.trim() : value),
    z.string().max(100, 'A busca deve ter no maximo 100 caracteres.').optional(),
  ),
});

export type CommercialRequestCreateInput = z.infer<typeof commercialRequestCreateSchema>;

// PR2 (solicitacoes do comercial): acoes do COMEX.
export const commercialRequestLinkQuoteSchema = z.object({
  quoteRequestId: z
    .number({ error: 'Cotacao invalida.' })
    .int('Cotacao invalida.')
    .positive('Cotacao invalida.')
    .max(2147483647, 'Cotacao invalida.'),
});

export const commercialRequestRejectSchema = z.object({
  reason: z
    .string({ error: 'Informe o motivo da recusa.' })
    .trim()
    .min(3, 'O motivo da recusa deve ter ao menos 3 caracteres.')
    .max(500, 'O motivo da recusa deve ter no maximo 500 caracteres.'),
});

export const commercialRequestFulfillSchema = z
  .object({
    force: z.boolean({ error: 'force invalido.' }).optional(),
    note: z
      .string({ error: 'Nota invalida.' })
      .trim()
      .min(3, 'A nota deve ter ao menos 3 caracteres.')
      .max(500, 'A nota deve ter no maximo 500 caracteres.')
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.force === true && value.note === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['note'],
        message: 'Informe o motivo para atender sem preco.',
      });
    }
    if (value.note !== undefined && value.force !== true) {
      ctx.addIssue({
        code: 'custom',
        path: ['note'],
        message: 'A nota so e aceita junto com force.',
      });
    }
  });

export type CommercialRequestFulfillInput = z.infer<typeof commercialRequestFulfillSchema>;
export type QuoteRequestCreateInput = z.infer<typeof quoteRequestCreateSchema>;

// Vinculo do item de catalogo com o Forecast: produto existente (acrescenta o codigo) ou produto novo (origin dbcorp).
const catalogForecastId = (message: string) => z.number({ error: message }).int(message).positive(message);
export const catalogItemForecastLinkSchema = z.discriminatedUnion(
  'modo',
  [
    z.strictObject({ modo: z.literal('existente'), productId: catalogForecastId('Produto do Forecast inválido.') }),
    z.strictObject({
      modo: z.literal('novo'),
      nome: z
        .string({ error: 'Informe o nome do produto.' })
        .trim()
        .min(1, 'Informe o nome do produto.')
        .max(200, 'O nome aceita no máximo 200 caracteres.'),
      sourceId: catalogForecastId('Fonte inválida.'),
      familyId: catalogForecastId('Família inválida.'),
    }),
  ],
  { error: 'Escolha o produto do Forecast ou crie um produto novo.' },
);
export const catalogItemForecastFieldSchema = catalogItemForecastLinkSchema.nullish();
export const catalogItemSemForecastQuerySchema = z.strictObject({});
export type CatalogItemForecastLink = z.infer<typeof catalogItemForecastLinkSchema>;

// Lista de Cotacoes: com `withNewResponses=true` cada linha ganha `hasNewResponse` (por usuario); ausente = resposta inalterada.
export const quoteRequestWithNewResponsesQuerySchema = z.enum(['true', 'false']).optional();

// POST /quote-requests/:id/seen
export const quoteRequestSeenParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
});

// GET /quote-requests/code-availability?requestCode=...
// Mesma normalizacao do create (trim + maiusculas).
export const quoteRequestCodeAvailabilityQuerySchema = z.object({
  requestCode: z
    .string({ error: 'Informe o código.' })
    .trim()
    .min(1, 'Informe o código.')
    .transform((value) => value.toUpperCase()),
});

// GET /quote-request-items/:id/price-history
export const quoteRequestItemPriceHistoryParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
});
