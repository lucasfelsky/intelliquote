import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  forecastFontesKeys,
  forecastFornecedorFonteErrorMessage,
  forecastFornecedoresAtivosKey,
  listarFornecedoresAtivos,
  patchForecastSourceSupplier,
} from '@/services/forecastFontes';

interface Props {
  sourceId: number;
  nome: string;
  /** `undefined` = a lista de fontes nao carregou (so leitura, sem editar). `null` = fonte sem fornecedor. */
  fornecedor: { id: number; name: string } | null | undefined;
  podeEditar: boolean;
  onSalvo: (mensagem: string) => void;
}

const ROTULO_SEM_FORNECEDOR = 'Sem fornecedor (bloqueia o Enviar PO)';

/** Celula "Fornecedor" da tabela de fontes: leitura (todos) e edicao inline (admin e comprador). */
export default function ForecastFonteFornecedor({ sourceId, nome, fornecedor, podeEditar, onSalvo }: Props) {
  const queryClient = useQueryClient();
  const baseId = useId();
  const [editando, setEditando] = useState(false);
  const [rascunho, setRascunho] = useState('');
  const [devolverFoco, setDevolverFoco] = useState(false);
  const botao = useRef<HTMLButtonElement>(null);

  const ativos = useQuery({
    queryKey: forecastFornecedoresAtivosKey,
    queryFn: listarFornecedoresAtivos,
    enabled: editando,
  });

  const salvar = useMutation({
    mutationFn: (supplierId: number | null) => patchForecastSourceSupplier(sourceId, supplierId),
    onSuccess: async (_salva, supplierId) => {
      await queryClient.invalidateQueries({ queryKey: forecastFontesKeys.todas });
      if (supplierId === null) {
        onSalvo(`Fornecedor de ${nome} removido. O Enviar PO fica bloqueado para os itens desta fonte.`);
      } else {
        const escolhido =
          ativos.data?.find((f) => f.id === supplierId)?.name ??
          (fornecedor && fornecedor.id === supplierId ? fornecedor.name : `Fornecedor #${supplierId}`);
        onSalvo(`Fornecedor de ${nome} salvo: ${escolhido}.`);
      }
      setEditando(false);
      setDevolverFoco(true);
    },
  });
  const pendente = salvar.isPending;

  // O botao "Editar" some durante a edicao: o foco volta a ele quando o formulario sai.
  useEffect(() => {
    if (devolverFoco && !editando) {
      botao.current?.focus();
      setDevolverFoco(false);
    }
  }, [devolverFoco, editando]);

  const leitura =
    fornecedor ? (
      <span className="fco-pais__texto">{fornecedor.name}</span>
    ) : fornecedor === null ? (
      <>
        <span className="badge badge--warning" title="Sem fornecedor do IntelliQuote o Enviar PO é recusado.">
          Sem fornecedor
        </span>
        <span className="sr-only">: bloqueia o Enviar PO</span>
      </>
    ) : (
      <>—</>
    );

  if (fornecedor === undefined || !podeEditar) return leitura;

  const cancelar = () => {
    salvar.reset();
    setEditando(false);
    setDevolverFoco(true);
  };

  if (!editando) {
    return (
      <>
        {leitura}{' '}
        <button
          ref={botao}
          type="button"
          className="ghost-button fco-pais__editar"
          aria-label={`Editar fornecedor de ${nome}`}
          onClick={() => {
            salvar.reset();
            setRascunho(String(fornecedor?.id ?? ''));
            setEditando(true);
          }}
        >
          Editar
        </button>
      </>
    );
  }

  const botaoCancelar = (
    <button
      type="button"
      className="ghost-button"
      aria-label={`Cancelar fornecedor de ${nome}`}
      disabled={pendente}
      onClick={cancelar}
    >
      Cancelar
    </button>
  );

  if (ativos.isLoading) {
    return (
      <div className="fco-pais__form">
        <span role="status">Carregando fornecedores…</span>
        <div className="modal-actions">{botaoCancelar}</div>
      </div>
    );
  }

  if (ativos.isError || !ativos.data) {
    return (
      <div className="fco-pais__form">
        <p className="fcd-erro" role="alert">
          Não foi possível carregar os fornecedores do IntelliQuote.
        </p>
        <div className="modal-actions">{botaoCancelar}</div>
      </div>
    );
  }

  const valorAtual = String(fornecedor?.id ?? '');
  const atualForaDosAtivos = fornecedor && !ativos.data.some((f) => f.id === fornecedor.id) ? fornecedor : null;

  const enviar = (evento: FormEvent) => {
    evento.preventDefault();
    if (pendente) return;
    if (rascunho === valorAtual) {
      salvar.reset();
      setEditando(false);
      setDevolverFoco(true);
      return;
    }
    salvar.mutate(rascunho === '' ? null : Number(rascunho));
  };

  return (
    <form className="fco-pais__form" onSubmit={enviar} noValidate>
      <div className="fco-pais">
        <select
          id={`${baseId}-fornecedor`}
          className="select"
          aria-label={`Fornecedor de ${nome}`}
          value={rascunho}
          disabled={pendente}
          onChange={(e) => {
            salvar.reset();
            setRascunho(e.target.value);
          }}
        >
          <option value="">{ROTULO_SEM_FORNECEDOR}</option>
          {atualForaDosAtivos && (
            <option value={String(atualForaDosAtivos.id)}>{atualForaDosAtivos.name} (não está entre os ativos)</option>
          )}
          {ativos.data.map((f) => (
            <option key={f.id} value={String(f.id)}>
              {f.name}
            </option>
          ))}
        </select>
      </div>
      {salvar.isError && (
        <p className="fcd-erro" role="alert">
          {forecastFornecedorFonteErrorMessage(salvar.error)}
        </p>
      )}
      <div className="modal-actions">
        <button
          type="submit"
          className="primary-button"
          aria-label={`Salvar fornecedor de ${nome}`}
          disabled={pendente}
          aria-busy={pendente}
        >
          {pendente ? 'Salvando…' : 'Salvar'}
        </button>
        {botaoCancelar}
      </div>
    </form>
  );
}
