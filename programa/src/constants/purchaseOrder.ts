// Ordem de Compra por e-mail com mais de um PDF anexo (cotacao, parceiro de Credit Support e PO direta
// do Forecast). Vive em constants/ para evitar import circular: o servico importa validators/domain.
// Espelhado em web/src/components/AnexosPdfDaPo.tsx.

export const PO_MAX_ATTACHMENTS = 5;
export const PO_MAX_TOTAL_ATTACHMENT_BYTES = 10 * 1024 * 1024; // soma dos PDFs
// 10 MB de binario somados viram ~14,03 MB de JSON (base64 + prefixo data-URL + demais campos): 14 MiB cobre.
export const PO_JSON_BODY_LIMIT_BYTES = 14 * 1024 * 1024;
export const PO_FILE_NAME_MAX_LENGTH = 255;

export const PO_TOO_MANY_FILES_MESSAGE = 'A Ordem de Compra aceita no máximo 5 PDFs.';
// Texto atual (sem espaço em "10MB"), mantido de propósito: há testes e um front que dependem dele.
export const PO_SINGLE_FILE_TOO_LARGE_MESSAGE = 'O PDF excede o limite de 10MB.';
export const PO_TOTAL_TOO_LARGE_MESSAGE = 'Os PDFs somam mais de 10 MB. O limite é de 10 MB no total.';
export const PO_INVALID_FILE_NAME_MESSAGE = 'Nome de arquivo inválido: use só o nome do PDF, sem pasta.';
