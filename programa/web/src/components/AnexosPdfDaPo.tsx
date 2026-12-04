import { useEffect, useRef, useState, type ChangeEvent, type Dispatch, type SetStateAction } from 'react';
import { Icon } from '@/components/icons';
import { ehArquivoPdf, useSoltarArquivo } from '@/components/useSoltarArquivo';

// Lista de PDFs anexados da Ordem de Compra (1 a 5 arquivos, 10 MB no total), compartilhada pelos modais da PO da cotacao
// (e ao parceiro) e da PO direta do Forecast. O 1o PDF e o "principal": vai nos campos antigos do corpo; os demais, em
// `extraAttachments`. Limites e mensagens ESPELHAM src/constants/purchaseOrder.ts (backend).

export const PO_ANEXOS_MAX_ARQUIVOS = 5;
export const PO_ANEXOS_MAX_BYTES = 10 * 1024 * 1024;

export const PO_ANEXOS_MUITOS_ARQUIVOS_MENSAGEM = 'A Ordem de Compra aceita no máximo 5 PDFs.';
// Texto antigo (sem espaco em "10MB"): e o do servidor para 1 arquivo.
export const PO_ANEXOS_ARQUIVO_GRANDE_MENSAGEM = 'O PDF excede o limite de 10MB.';
export const PO_ANEXOS_SOMA_GRANDE_MENSAGEM = 'Os PDFs somam mais de 10 MB. O limite é de 10 MB no total.';

const PDF_INVALIDO_MENSAGEM = 'Selecione um arquivo PDF.';
const LEITURA_FALHOU_MENSAGEM = 'Não foi possível ler o arquivo selecionado.';

export type AnexoPdfDaPo = {
  /** Nome + tamanho: identifica o arquivo na lista (o mesmo arquivo escolhido de novo e ignorado). */
  chave: string;
  fileName: string;
  fileSize: number;
  /** Data URL (readAsDataURL), como o backend ja recebe. */
  contentBase64: string;
};

export type AnexoExtraDaPoCorpo = {
  fileName: string;
  contentBase64: string;
  fileType: 'application/pdf';
  fileSize: number;
};

/** Tamanho em MB, com virgula decimal (pt-BR), como o resto da tela. */
export function formatMb(bytes: number): string {
  return (bytes / 1024 / 1024).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * Parte do corpo do envio que vem dos anexos: o 1o PDF nos campos de sempre e, SO com 2 ou mais, os demais em `extraAttachments`
 * (com 1 arquivo o corpo fica identico ao de antes).
 */
export function corpoDosAnexosDaPo(anexos: readonly AnexoPdfDaPo[]): {
  fileName: string;
  contentBase64: string;
  fileType: 'application/pdf';
  fileSize: number;
  extraAttachments?: AnexoExtraDaPoCorpo[];
} {
  const [primeiro, ...demais] = anexos;
  return {
    fileName: primeiro?.fileName ?? '',
    contentBase64: primeiro?.contentBase64 ?? '',
    fileType: 'application/pdf',
    fileSize: primeiro?.fileSize ?? 0,
    ...(demais.length > 0
      ? {
          extraAttachments: demais.map((anexo) => ({
            fileName: anexo.fileName,
            contentBase64: anexo.contentBase64,
            fileType: 'application/pdf' as const,
            fileSize: anexo.fileSize,
          })),
        }
      : {}),
  };
}

function chaveDoArquivo(file: Pick<File, 'name' | 'size'>): string {
  return `${file.name}:${file.size}`;
}

function lerComoDataUrl(file: File): Promise<AnexoPdfDaPo> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve({
        chave: chaveDoArquivo(file),
        fileName: file.name,
        fileSize: file.size,
        contentBase64: String(reader.result ?? ''),
      });
    reader.onerror = () => reject(reader.error ?? new Error(LEITURA_FALHOU_MENSAGEM));
    reader.readAsDataURL(file);
  });
}

interface Props {
  anexos: AnexoPdfDaPo[];
  onChange: Dispatch<SetStateAction<AnexoPdfDaPo[]>>;
  /** Erro de selecao (ou `null` para limpar). Quem usa mostra no aviso de erro do modal. */
  onErro: (mensagem: string | null) => void;
  /** Envio em andamento: desliga o seletor, a queda e os botoes Remover. */
  desabilitado?: boolean;
}

export function AnexosPdfDaPo({ anexos, onChange, onErro, desabilitado = false }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const listaRef = useRef<HTMLUListElement>(null);
  // Indice do item removido: depois da renderizacao o foco vai para quem assumiu a posicao (ou o anterior).
  const focoPendente = useRef<number | null>(null);
  const [anuncio, setAnuncio] = useState('');
  // Arquivos aceitos na validacao e ainda nao refletidos em `anexos` (leitura em andamento ou update ainda nao renderizado).
  // Sem isso, duas escolhas seguidas validariam as duas contra o mesmo `anexos` (closure) e passariam do limite.
  const reservados = useRef<Map<string, { fileSize: number; confirmado: boolean }>>(new Map());

  useEffect(() => {
    // `anexos` renderizou: o que ja foi entregue ao pai deixa de ser reserva.
    for (const [chave, reserva] of reservados.current) {
      if (reserva.confirmado) reservados.current.delete(chave);
    }
    const indice = focoPendente.current;
    if (indice === null) return;
    focoPendente.current = null;
    const botoes = listaRef.current?.querySelectorAll<HTMLButtonElement>('button[data-remover]');
    if (botoes && botoes.length > 0) botoes[Math.min(indice, botoes.length - 1)]?.focus();
    else inputRef.current?.focus();
  }, [anexos]);

  async function adicionar(arquivos: File[]) {
    if (arquivos.length === 0) return;
    // Tudo ou nada por lote: um arquivo que nao e PDF recusa o lote inteiro.
    if (arquivos.some((arquivo) => !ehArquivoPdf(arquivo))) {
      onErro(PDF_INVALIDO_MENSAGEM);
      return;
    }
    // Lista efetiva = o que ja esta em `anexos` + o que outra escolha acabou de reservar.
    const efetivos = new Map<string, number>();
    for (const anexo of anexos) efetivos.set(anexo.chave, anexo.fileSize);
    for (const [chave, reserva] of reservados.current) efetivos.set(chave, reserva.fileSize);

    const novos: File[] = [];
    for (const arquivo of arquivos) {
      const chave = chaveDoArquivo(arquivo);
      if (efetivos.has(chave)) continue;
      efetivos.set(chave, arquivo.size);
      novos.push(arquivo);
    }
    if (novos.length === 0) return;

    const total = efetivos.size;
    if (total > PO_ANEXOS_MAX_ARQUIVOS) {
      onErro(PO_ANEXOS_MUITOS_ARQUIVOS_MENSAGEM);
      return;
    }
    let bytes = 0;
    for (const tamanho of efetivos.values()) bytes += tamanho;
    if (bytes > PO_ANEXOS_MAX_BYTES) {
      onErro(total === 1 ? PO_ANEXOS_ARQUIVO_GRANDE_MENSAGEM : PO_ANEXOS_SOMA_GRANDE_MENSAGEM);
      return;
    }

    onErro(null);
    const chavesNovas = novos.map(chaveDoArquivo);
    novos.forEach((arquivo, i) => reservados.current.set(chavesNovas[i]!, { fileSize: arquivo.size, confirmado: false }));
    let lidos: AnexoPdfDaPo[];
    try {
      lidos = await Promise.all(novos.map(lerComoDataUrl));
    } catch {
      for (const chave of chavesNovas) reservados.current.delete(chave);
      onErro(LEITURA_FALHOU_MENSAGEM);
      return;
    }
    // A reserva vale ate `anexos` renderizar com os arquivos (efeito acima).
    for (const chave of chavesNovas) {
      const reserva = reservados.current.get(chave);
      if (reserva) reserva.confirmado = true;
    }
    // Revalida contra o estado mais recente (defesa final): sem chave repetida e dentro dos limites, tudo ou nada.
    onChange((anteriores) => {
      const chaves = new Set(anteriores.map((anexo) => anexo.chave));
      const aAdicionar = lidos.filter((anexo) => !chaves.has(anexo.chave));
      const bytesTotais = [...anteriores, ...aAdicionar].reduce((soma, anexo) => soma + anexo.fileSize, 0);
      if (
        aAdicionar.length === 0 ||
        anteriores.length + aAdicionar.length > PO_ANEXOS_MAX_ARQUIVOS ||
        bytesTotais > PO_ANEXOS_MAX_BYTES
      ) {
        // Nova referencia mesmo sem mudanca: faz o efeito liberar as reservas.
        return [...anteriores];
      }
      return [...anteriores, ...aAdicionar];
    });
  }

  function aoEscolher(e: ChangeEvent<HTMLInputElement>) {
    const arquivos = Array.from(e.target.files ?? []);
    // Zera o campo: escolher o mesmo arquivo de novo (depois de remover) volta a disparar o change.
    e.target.value = '';
    void adicionar(arquivos);
  }

  function remover(anexo: AnexoPdfDaPo, indice: number) {
    focoPendente.current = indice;
    setAnuncio(`${anexo.fileName} removido.`);
    onErro(null);
    onChange((anteriores) => anteriores.filter((item) => item.chave !== anexo.chave));
  }

  // Arrastar PDFs direto para o campo (alem de clicar); passam pela mesma validacao do seletor.
  const soltar = useSoltarArquivo((arquivos) => void adicionar(arquivos), desabilitado);
  const classeDoCampo = [
    'cmp-po__arquivo',
    anexos.length > 0 ? 'cmp-po__arquivo--ok' : '',
    soltar.arrastando ? 'cmp-po__arquivo--arrastando' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const total = anexos.reduce((soma, anexo) => soma + anexo.fileSize, 0);

  return (
    <div className="cmp-campo cmp-po__arquivo-campo">
      <label className="field-label" htmlFor="poFile">
        PDF da Ordem de Compra
      </label>
      <input
        ref={inputRef}
        id="poFile"
        type="file"
        multiple
        className="cmp-po__arquivo-input"
        accept="application/pdf"
        disabled={desabilitado}
        onChange={aoEscolher}
      />
      <label htmlFor="poFile" className={classeDoCampo} {...soltar.campo}>
        <span className="cmp-po__arquivo-icone" aria-hidden="true">
          <Icon name={anexos.length > 0 ? 'file-text' : 'upload'} size={anexos.length > 0 ? 20 : 18} strokeWidth={1.9} />
        </span>
        <span className="cmp-po__arquivo-texto">
          <strong className="cmp-po__arquivo-nome">{anexos.length > 0 ? 'Adicionar mais PDFs' : 'Nenhum arquivo selecionado'}</strong>
          <span>Arraste os PDFs para cá ou clique. Até 5 PDFs, 10 MB no total</span>
        </span>
        {anexos.length > 0 && (
          <span className="cmp-po__arquivo-botao">
            <Icon name="upload" size={14} strokeWidth={2} />
            Escolher arquivos
          </span>
        )}
      </label>

      {anexos.length > 0 && (
        <>
          <ul className="cmp-po__anexos" aria-label="PDFs anexados" ref={listaRef}>
            {anexos.map((anexo, indice) => (
              <li key={anexo.chave} className="cmp-po__anexo">
                <span className="cmp-po__anexo-nome cmp-mono">{anexo.fileName}</span>
                {indice === 0 && <span className="cmp-po__anexo-principal">Principal</span>}
                <span className="cmp-po__anexo-tamanho">
                  (<span className="cmp-mono">{formatMb(anexo.fileSize)}</span> MB)
                </span>
                <button
                  type="button"
                  className="ghost-button ghost-button--sm"
                  data-remover=""
                  aria-label={`Remover ${anexo.fileName}`}
                  disabled={desabilitado}
                  onClick={() => remover(anexo, indice)}
                >
                  Remover
                </button>
              </li>
            ))}
          </ul>
          <p className="cmp-po__anexo-total">
            <span>Total: {formatMb(total)} MB de 10 MB</span>
            <span>
              {anexos.length} de {PO_ANEXOS_MAX_ARQUIVOS} PDFs
            </span>
          </p>
        </>
      )}
      <p className="sr-only" role="status" aria-live="polite">
        {anuncio}
      </p>
    </div>
  );
}
