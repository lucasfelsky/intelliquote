import { CSSProperties, FormEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/client';
import { useAuth } from '@/auth/AuthProvider';
import { Icon } from '@/components/icons';
import { Modal } from '@/components/Modal';
import { useConfirm } from '@/components/useConfirm';
import {
  SUPPLIER_DOCUMENT_ALLOWED_MIME,
  SUPPLIER_DOCUMENT_MAX_FILE_BYTES,
  SupplierDocument,
  SupplierDocumentMime,
  createSupplierDocument,
  deleteSupplierDocument,
  downloadSupplierDocument,
  formatDateKeyBR,
  formatFileSize,
  listSupplierDocuments,
  readFileAsBase64,
  replaceSupplierDocumentFile,
  statusLabel,
  updateSupplierDocument,
  updateSupplierDocumentsNotes,
  type UpdateSupplierDocumentInput,
} from '@/services/supplierDocuments';

interface SupplierDocumentsSectionProps {
  supplierId: number;
  supplierName: string;
  /** Supplier.documentsNotes (observacoes internas); null/ausente = sem observacao. */
  documentsNotes?: string | null;
}

type FormMode =
  | { kind: 'new' }
  | { kind: 'edit'; doc: SupplierDocument }
  | { kind: 'replace'; doc: SupplierDocument };

const MIME_BY_EXTENSION: Record<string, SupplierDocumentMime> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
};

const TYPE_ERROR = 'Tipo de arquivo não permitido. Envie PDF, PNG ou JPEG.';
const SIZE_ERROR = 'O arquivo excede o limite de 10 MB.';
const DOCUMENTS_NOTES_MAX = 2000;

function messageOf(err: unknown): string {
  if (err instanceof ApiError) {
    const body = err.body as { message?: unknown } | null;
    if (body && typeof body.message === 'string') return body.message;
    return err.message;
  }
  return err instanceof Error ? err.message : 'Erro desconhecido.';
}

function buildActionErrorMessage(prefix: string, err: unknown): string {
  return `${prefix} (${messageOf(err)})`;
}

/** Valida tamanho e tipo no cliente (o backend revalida pelos magic bytes). */
function resolveMime(file: File): { mime: SupplierDocumentMime } | { error: string } {
  if (file.size > SUPPLIER_DOCUMENT_MAX_FILE_BYTES) return { error: SIZE_ERROR };
  if (file.size === 0) return { error: 'O arquivo selecionado está vazio.' };

  const declared = SUPPLIER_DOCUMENT_ALLOWED_MIME.find((mime) => mime === file.type);
  if (declared) return { mime: declared };

  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  const byExtension = MIME_BY_EXTENSION[extension];
  if (byExtension && file.type === '') return { mime: byExtension };

  return { error: TYPE_ERROR };
}

function stripExtension(fileName: string): string {
  const index = fileName.lastIndexOf('.');
  return index > 0 ? fileName.slice(0, index) : fileName;
}

// Abaixo de 720px os documentos viram cards empilhados (a tabela de fornecedores que
// contem esta secao rola na horizontal e jogaria as acoes para fora da tela). Sem
// matchMedia (jsdom) fica na tabela.
const NARROW_QUERY = '(max-width: 719px)';

function useIsNarrow(): boolean {
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.(NARROW_QUERY).matches,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mql = window.matchMedia(NARROW_QUERY);
    const onChange = () => setNarrow(mql.matches);
    onChange();
    mql.addEventListener?.('change', onChange);
    return () => mql.removeEventListener?.('change', onChange);
  }, []);

  return narrow;
}

interface NarrowBox {
  width: number;
  left: number;
}

// Ancestral mais proximo que rola na horizontal (na pagina: o .table-wrapper da tabela de
// fornecedores que contem esta secao).
function findHorizontalScroller(from: HTMLElement): HTMLElement | null {
  for (let el = from.parentElement; el; el = el.parentElement) {
    if (/(auto|scroll|hidden)/.test(window.getComputedStyle(el).overflowX)) return el;
  }
  return null;
}

// Em modo cards, mede o clientWidth real do ancestral rolavel para que a secao inteira
// (titulo + botao + cards) caiba na area visivel, colada a esquerda em qualquer posicao de
// rolagem. Sem ancestral rolavel (ou sem layout): null -> 100%.
function useNarrowBox(active: boolean, rootRef: { current: HTMLDivElement | null }): NarrowBox | null {
  const [box, setBox] = useState<NarrowBox | null>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!active || !root) {
      setBox(null);
      return;
    }
    const scroller = findHorizontalScroller(root);
    if (!scroller) {
      setBox(null);
      return;
    }
    const cell = root.closest('td');
    const pad = cell ? parseFloat(window.getComputedStyle(cell).paddingLeft) || 0 : 0;

    const measure = () => {
      const width = scroller.clientWidth - 2 * pad;
      setBox(width > 0 ? { width, left: pad } : null);
    };
    measure();

    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(scroller);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [active, rootRef]);

  return box;
}

export function SupplierDocumentsSection({
  supplierId,
  supplierName,
  documentsNotes = null,
}: SupplierDocumentsSectionProps) {
  const isNarrow = useIsNarrow();
  const rootRef = useRef<HTMLDivElement>(null);
  const narrowBox = useNarrowBox(isNarrow, rootRef);
  const { user } = useAuth();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const canManage = user?.role === 'admin' || user?.role === 'comprador';

  const queryKey = ['supplier-documents', supplierId] as const;
  const documents = useQuery({
    queryKey,
    queryFn: () => listSupplierDocuments(supplierId),
  });

  const [mode, setMode] = useState<FormMode | null>(null);
  const [name, setName] = useState('');
  const [expiresOn, setExpiresOn] = useState('');
  const [notes, setNotes] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Observacoes da documentacao (edicao em linha, sem autosave). `savedNotes` e o valor que o
  // servidor devolveu, usado ate a lista de fornecedores recarregar e a prop mudar.
  const [savedNotes, setSavedNotes] = useState<string | null>(documentsNotes);
  const [isEditingNotes, setIsEditingNotes] = useState(false);
  const [notesDraft, setNotesDraft] = useState('');
  const [notesError, setNotesError] = useState<string | null>(null);
  const notesTitleId = `sd-documents-notes-title-${supplierId}`;
  const notesFieldId = `sd-documents-notes-${supplierId}`;
  const notesCounterId = `${notesFieldId}-counter`;
  const notesHintId = `${notesFieldId}-hint`;
  const notesSectionRef = useRef<HTMLElement>(null);
  const notesEditButtonRef = useRef<HTMLButtonElement>(null);
  const notesTextareaRef = useRef<HTMLTextAreaElement>(null);
  // Marca que a saida da edicao (Salvar/Cancelar) deve devolver o foco ao botao Editar/Adicionar.
  const restoreNotesFocusRef = useRef(false);

  useEffect(() => {
    setSavedNotes(documentsNotes);
  }, [documentsNotes]);

  // Foco: ao abrir a edicao vai para o textarea (cursor no fim); ao sair, volta ao botao
  // Editar/Adicionar (ou ao bloco, se o botao nao existir para este usuario).
  useEffect(() => {
    if (isEditingNotes) {
      const field = notesTextareaRef.current;
      if (field) {
        field.focus();
        field.setSelectionRange(field.value.length, field.value.length);
      }
      return;
    }
    if (restoreNotesFocusRef.current) {
      restoreNotesFocusRef.current = false;
      (notesEditButtonRef.current ?? notesSectionRef.current)?.focus();
    }
  }, [isEditingNotes]);

  // Erro ao gravar: o textarea volta a ficar habilitado e recebe o foco de novo.
  useEffect(() => {
    if (notesError && isEditingNotes) notesTextareaRef.current?.focus();
  }, [notesError, isEditingNotes]);

  function invalidate() {
    void qc.invalidateQueries({ queryKey });
    void qc.invalidateQueries({ queryKey: ['supplier-documents-summary'] });
  }

  function closeForm() {
    setMode(null);
    setFile(null);
    setFormError(null);
  }

  const save = useMutation({
    mutationFn: async (currentMode: FormMode) => {
      if (currentMode.kind === 'edit') {
        const { doc } = currentMode;
        const patch: UpdateSupplierDocumentInput = {};
        if (name.trim() !== doc.name) patch.name = name.trim();
        if (expiresOn !== (doc.expiresOn ?? '')) patch.expiresOn = expiresOn === '' ? null : expiresOn;
        if (notes.trim() !== (doc.notes ?? '')) patch.notes = notes.trim() === '' ? null : notes.trim();
        if (Object.keys(patch).length === 0) return;
        await updateSupplierDocument(doc.id, patch);
        return;
      }

      if (!file) throw new Error('Selecione o arquivo.');
      const resolved = resolveMime(file);
      if ('error' in resolved) throw new Error(resolved.error);
      const contentBase64 = await readFileAsBase64(file);

      if (currentMode.kind === 'replace') {
        await replaceSupplierDocumentFile(currentMode.doc.id, {
          fileName: file.name,
          mimeType: resolved.mime,
          contentBase64,
          expiresOn: expiresOn === '' ? null : expiresOn,
        });
        return;
      }

      await createSupplierDocument({
        supplierId,
        name: name.trim(),
        expiresOn: expiresOn === '' ? null : expiresOn,
        notes: notes.trim() === '' ? null : notes.trim(),
        fileName: file.name,
        mimeType: resolved.mime,
        contentBase64,
      });
    },
    onSuccess: () => {
      invalidate();
      closeForm();
    },
    onError: (err) => setFormError(messageOf(err)),
  });

  const saveNotes = useMutation({
    mutationFn: (value: string | null) => updateSupplierDocumentsNotes(supplierId, value),
    onSuccess: (response, value) => {
      const returned =
        response && typeof response === 'object' && 'documentsNotes' in response
          ? (response as { documentsNotes: string | null }).documentsNotes
          : undefined;
      setSavedNotes(returned !== undefined ? returned : value === null ? null : value.trim());
      setNotesError(null);
      restoreNotesFocusRef.current = true;
      setIsEditingNotes(false);
      void qc.invalidateQueries({ queryKey: ['suppliers'] });
    },
    onError: (err) =>
      setNotesError(buildActionErrorMessage('Não foi possível salvar as observações', err)),
  });

  const remove = useMutation({
    mutationFn: (id: number) => deleteSupplierDocument(id),
    onSuccess: () => {
      setActionError(null);
      invalidate();
    },
    onError: (err) => setActionError(buildActionErrorMessage('Não foi possível excluir o documento', err)),
  });

  const download = useMutation({
    mutationFn: (id: number) => downloadSupplierDocument(id),
    onSuccess: () => setActionError(null),
    onError: (err) => setActionError(buildActionErrorMessage('Não foi possível baixar o documento', err)),
  });

  function startEditNotes() {
    setNotesDraft(savedNotes ?? '');
    setNotesError(null);
    setIsEditingNotes(true);
  }

  function cancelEditNotes() {
    restoreNotesFocusRef.current = true;
    setIsEditingNotes(false);
    setNotesError(null);
  }

  function handleSaveNotes() {
    // Sem mudanca (ignorando espacos nas pontas): sai da edicao sem request.
    if (notesDraft.trim() === (savedNotes ?? '').trim()) {
      cancelEditNotes();
      return;
    }
    setNotesError(null);
    saveNotes.mutate(notesDraft.trim() === '' ? null : notesDraft);
  }

  function openNew() {
    setName('');
    setExpiresOn('');
    setNotes('');
    setFile(null);
    setFormError(null);
    setMode({ kind: 'new' });
  }

  function openEdit(doc: SupplierDocument) {
    setName(doc.name);
    setExpiresOn(doc.expiresOn ?? '');
    setNotes(doc.notes ?? '');
    setFile(null);
    setFormError(null);
    setMode({ kind: 'edit', doc });
  }

  function openReplace(doc: SupplierDocument) {
    setName(doc.name);
    setExpiresOn(doc.expiresOn ?? '');
    setNotes(doc.notes ?? '');
    setFile(null);
    setFormError(null);
    setMode({ kind: 'replace', doc });
  }

  function handleFileChange(selected: File | null) {
    if (!selected) {
      setFile(null);
      return;
    }
    const resolved = resolveMime(selected);
    if ('error' in resolved) {
      setFile(null);
      setFormError(resolved.error);
      return;
    }
    setFormError(null);
    setFile(selected);
    if (mode?.kind === 'new' && name.trim() === '') setName(stripExtension(selected.name));
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!mode) return;

    if (mode.kind !== 'replace' && name.trim() === '') {
      setFormError('Informe o nome do documento.');
      return;
    }
    // Vencimento e opcional: vazio = sem vencimento; preenchido precisa ser uma data valida.
    if (expiresOn !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(expiresOn)) {
      setFormError('Data de vencimento inválida.');
      return;
    }
    if (mode.kind !== 'edit') {
      if (!file) {
        setFormError('Selecione o arquivo (PDF, PNG ou JPEG de até 10 MB).');
        return;
      }
      const resolved = resolveMime(file);
      if ('error' in resolved) {
        setFormError(resolved.error);
        return;
      }
    }

    setFormError(null);
    save.mutate(mode);
  }

  async function handleDelete(doc: SupplierDocument) {
    const ok = await confirm({
      title: 'Excluir documento',
      message: `Excluir o documento "${doc.name}" de ${supplierName}?`,
      confirmText: 'Excluir',
      tone: 'danger',
    });
    if (ok) remove.mutate(doc.id);
  }

  function renderActions(doc: SupplierDocument): ReactNode {
    return (
      <div className="row-actions documentos-acoes">
        <button
          type="button"
          className="ghost-button"
          onClick={() => download.mutate(doc.id)}
          disabled={download.isPending}
        >
          Baixar
        </button>
        {canManage && (
          <>
            <button type="button" className="ghost-button" onClick={() => openEdit(doc)}>
              Editar
            </button>
            <button type="button" className="ghost-button" onClick={() => openReplace(doc)}>
              Substituir
            </button>
            <button
              type="button"
              className="ghost-button danger-button"
              onClick={() => void handleDelete(doc)}
              disabled={remove.isPending}
            >
              Excluir
            </button>
          </>
        )}
      </div>
    );
  }

  const rows = documents.data ?? [];
  const modalTitle =
    mode?.kind === 'edit'
      ? 'Editar documento'
      : mode?.kind === 'replace'
        ? 'Substituir arquivo'
        : 'Novo documento';

  // Tabela (>= 720px): width 0 + min-width 100% tira a secao do calculo de largura
  // intrinseca da tabela de fornecedores (ela nao pode alarga-la). Cards (< 720px): secao
  // inteira sticky, com a largura visivel do ancestral rolavel.
  const rootStyle: CSSProperties = isNarrow
    ? {
        position: 'sticky',
        left: narrowBox?.left ?? 0,
        width: narrowBox ? narrowBox.width : '100%',
        boxSizing: 'border-box',
      }
    : { width: 0, minWidth: '100%' };

  return (
    <div ref={rootRef} style={rootStyle} className="documentos-secao">
      <div className="page-header documentos-cabecalho">
        <h3>Documentos</h3>
        {canManage && (
          <button type="button" className="ghost-button" onClick={openNew}>
            <Icon name="file-plus" size={14} strokeWidth={2} />
            Novo documento
          </button>
        )}
      </div>

      {actionError && (
        <p role="alert" className="text-sm documentos-erro">
          {actionError}
        </p>
      )}

      {documents.isLoading && <p className="text-sm documentos-estado">Carregando documentos…</p>}

      {documents.isError && (
        <p role="alert" className="text-sm documentos-erro">
          Não foi possível carregar os documentos: {messageOf(documents.error)}
        </p>
      )}

      {!documents.isLoading && !documents.isError && rows.length === 0 && (
        <p className="documentos-vazio">Nenhum documento cadastrado.</p>
      )}

      {rows.length > 0 && !isNarrow && (
        <div className="table-wrapper documentos-tabela">
          <table className="table table--dense" style={{ tableLayout: 'fixed', width: '100%' }}>
            <thead>
              <tr>
                <th style={{ width: '23%' }}>Documento</th>
                <th style={{ width: '11%' }}>Vencimento</th>
                <th style={{ width: '15%' }}>Situação</th>
                <th style={{ width: '14%' }}>Observação</th>
                <th style={{ width: '14%' }}>Arquivo</th>
                <th style={{ width: '23%' }}>
                  <span className="sr-only">Ações</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((doc) => {
                const status = statusLabel(doc);
                return (
                  <tr key={doc.id}>
                    <td className="documentos-nome">
                      <strong>{doc.name}</strong>
                    </td>
                    <td className="cell-nowrap documentos-vencimento">{formatDateKeyBR(doc.expiresOn)}</td>
                    <td>
                      <span className={`${status.badgeClass} documentos-situacao`}>{status.text}</span>
                    </td>
                    <td className="cell-truncate documentos-observacao" title={doc.notes ?? undefined}>
                      {doc.notes ?? '—'}
                    </td>
                    <td className="cell-truncate documentos-arquivo-celula" title={`${doc.fileName} · ${formatFileSize(doc.fileSize)}`}>
                      <div className="documentos-arquivo-celula__linha">
                        <span className="documentos-arquivo-celula__nome">{doc.fileName}</span>
                        <span className="documentos-arquivo-celula__sep"> · </span>
                        <span className="documentos-tamanho">{formatFileSize(doc.fileSize)}</span>
                      </div>
                    </td>
                    <td className="documentos-acoes-celula">{renderActions(doc)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {rows.length > 0 && isNarrow && (
        <div className="documentos-cartoes">
          {rows.map((doc) => {
            const status = statusLabel(doc);
            return (
              <article
                key={doc.id}
                aria-label={doc.name}
                className="documentos-cartao"
              >
                <div className="documentos-cartao__topo">
                  <strong className="documentos-cartao__nome">{doc.name}</strong>
                  <span className={`${status.badgeClass} documentos-situacao`}>{status.text}</span>
                </div>
                <div className="text-sm documentos-cartao__vencimento">
                  Vencimento: {formatDateKeyBR(doc.expiresOn)}
                </div>
                {doc.notes && (
                  <div className="text-sm documentos-cartao__texto">
                    {doc.notes}
                  </div>
                )}
                <div className="text-sm documentos-cartao__texto">
                  {doc.fileName} · {formatFileSize(doc.fileSize)}
                </div>
                <div className="documentos-cartao__acoes">{renderActions(doc)}</div>
              </article>
            );
          })}
        </div>
      )}

      <section
        ref={notesSectionRef}
        tabIndex={-1}
        className="documentos-observacoes"
        aria-labelledby={notesTitleId}
      >
        <div className="documentos-cabecalho documentos-observacoes__cabecalho">
          <h4 id={notesTitleId} className="documentos-observacoes__titulo">
            Observações da documentação
          </h4>
          {canManage && !isEditingNotes && (
            <button
              ref={notesEditButtonRef}
              type="button"
              className="ghost-button"
              aria-label="Editar observações da documentação"
              onClick={startEditNotes}
            >
              {savedNotes && savedNotes.trim() !== '' ? 'Editar' : 'Adicionar'}
            </button>
          )}
        </div>

        {isEditingNotes ? (
          <>
            <label className="field-label" htmlFor={notesFieldId}>
              Observações da documentação
            </label>
            <textarea
              ref={notesTextareaRef}
              id={notesFieldId}
              className="input documentos-observacoes__campo"
              rows={4}
              maxLength={DOCUMENTS_NOTES_MAX}
              value={notesDraft}
              disabled={saveNotes.isPending}
              aria-describedby={`${notesCounterId} ${notesHintId}`}
              onChange={(e) => setNotesDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && !saveNotes.isPending) {
                  e.preventDefault();
                  e.stopPropagation();
                  cancelEditNotes();
                }
              }}
            />
            <p id={notesCounterId} className="text-sm documentos-dica">
              {notesDraft.length}/{DOCUMENTS_NOTES_MAX}
            </p>
            <p id={notesHintId} className="text-sm documentos-dica">
              Uso interno: o que já foi pedido, a quem e quando. Não aparece para o fornecedor.
            </p>
            {notesError && (
              <p role="alert" className="text-sm documentos-erro">
                {notesError}
              </p>
            )}
            <div className="documentos-observacoes__acoes">
              <button
                type="button"
                className="ghost-button"
                onClick={cancelEditNotes}
                disabled={saveNotes.isPending}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="primary-button"
                onClick={handleSaveNotes}
                disabled={saveNotes.isPending}
              >
                {saveNotes.isPending ? 'Salvando…' : 'Salvar'}
              </button>
            </div>
          </>
        ) : savedNotes && savedNotes.trim() !== '' ? (
          <p className="documentos-observacoes__texto">{savedNotes}</p>
        ) : (
          <p className="documentos-vazio">Nenhuma observação sobre a documentação.</p>
        )}
      </section>

      {/* Montado só com o formulário aberto: o Modal sempre renderiza <dialog> e o
          Fornecedores.test.tsx localiza os dialogs da página por índice. */}
      {mode && (
        <Modal isOpen onClose={closeForm} title={modalTitle}>
          <form className="documentos-form" onSubmit={handleSubmit}>
            <p className="text-sm documentos-form__fornecedor">
              Fornecedor: {supplierName}
            </p>
            {mode.kind === 'replace' && (
              <div className="text-sm documentos-atual">
                <span className="documentos-atual__icone">
                  <Icon name="file-text" size={18} strokeWidth={1.9} />
                </span>
                <div className="documentos-atual__texto">
                <div>
                  Documento: <strong>{mode.doc.name}</strong>
                </div>
                  <div className="documentos-atual__arquivo">
                  Arquivo atual: {mode.doc.fileName} · {formatFileSize(mode.doc.fileSize)}
                </div>
              </div>
              </div>
            )}
            <div className="documentos-form__grade">
              {mode.kind !== 'replace' && (
                <div className="documentos-campo documentos-campo--cheio">
                  <label className="field-label" htmlFor="sd-name">Nome do documento *</label>
                  <input
                    id="sd-name"
                    className="input"
                    value={name}
                    maxLength={120}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
              )}
              <div className="documentos-campo">
                <label className="field-label" htmlFor="sd-expires">Vencimento</label>
                <input
                  id="sd-expires"
                  className="input documentos-form__data"
                  type="date"
                  value={expiresOn}
                  onChange={(e) => setExpiresOn(e.target.value)}
                />
                <p className="text-sm documentos-dica">
                  Último dia de validade. Deixe em branco se não vence.
                </p>
              </div>
              {mode.kind !== 'edit' && (
                <div className="documentos-campo">
                  <label className="field-label" htmlFor="sd-file">Arquivo *</label>
                  <div className="documentos-arquivo">
                  <input
                    id="sd-file"
                      className="documentos-arquivo__input"
                    type="file"
                    accept="application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg"
                    onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
                  />
                    <label className="documentos-arquivo__botao" htmlFor="sd-file">
                      <Icon name="upload" size={14} strokeWidth={2} />
                      {mode.kind === 'replace' ? 'Escolher' : 'Escolher arquivo'}
                    </label>
                    <span className={file ? 'documentos-arquivo__nome' : 'documentos-arquivo__nome documentos-arquivo__nome--vazio'}>
                      {file ? file.name : mode.kind === 'replace' ? 'Nenhum arquivo' : 'Nenhum arquivo escolhido'}
                    </span>
                  </div>
                  <p className="text-sm documentos-dica">
                    PDF, PNG ou JPEG, até 10 MB.
                  </p>
                </div>
              )}
              {mode.kind !== 'replace' && (
                <div className="documentos-campo documentos-campo--cheio">
                  <label className="field-label" htmlFor="sd-notes">Observação</label>
                  <textarea
                    id="sd-notes"
                    className="input"
                    rows={2}
                    maxLength={1000}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </div>
              )}
            </div>

            {formError && (
              <p role="alert" className="text-sm documentos-erro">
                {formError}
              </p>
            )}

            <div className="modal-actions">
              <button type="button" className="ghost-button" onClick={closeForm}>
                Cancelar
              </button>
              <button type="submit" className="primary-button" disabled={save.isPending}>
                {save.isPending ? 'Salvando…' : 'Salvar'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
