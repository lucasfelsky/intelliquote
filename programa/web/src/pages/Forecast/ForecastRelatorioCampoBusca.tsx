import { useId, type RefObject } from 'react';
import { Icon } from '@/components/icons';

interface Props {
  valor: string;
  aoMudar: (texto: string) => void;
  inputRef: RefObject<HTMLInputElement>;
}

/** Campo de busca do relatório de compras (nome do item ou código DBCorp). Esc limpa quando há texto. */
export default function ForecastRelatorioCampoBusca({ valor, aoMudar, inputRef }: Props) {
  const id = useId();
  return (
    <div className="fc-busca fcr-busca" role="search">
      <label htmlFor={id} className="fcr-so-leitor">
        Buscar item por nome ou código DBCorp
      </label>
      <Icon name="search" size={16} />
      <input
        id={id}
        ref={inputRef}
        type="search"
        className="input"
        placeholder="Item ou código"
        autoComplete="off"
        value={valor}
        onChange={(e) => aoMudar(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && valor !== '') {
            e.preventDefault();
            e.stopPropagation();
            aoMudar('');
          }
        }}
      />
      {valor !== '' && (
        <button
          type="button"
          className="fcr-busca__limpar"
          aria-label="Limpar busca"
          title="Limpar busca"
          onClick={() => {
            aoMudar('');
            inputRef.current?.focus();
          }}
        >
          <Icon name="x" size={14} />
        </button>
      )}
    </div>
  );
}
