import { Icon } from '@/components/icons';

interface Props {
  /** Filtro "Só com análise forecast" ligado (vem da URL). */
  ligado: boolean;
  /** Itens com quantidade fechada preenchida; `null` = quantidades decididas indisponíveis. */
  contagem: number | null;
  onAlternar: () => void;
}

/**
 * Chave "Só com análise forecast": a mesma do balão Filtros do Painel e do topo da tela cheia.
 * aria-disabled (e nao disabled): botao desabilitado nao recebe foco e o clique nele fecharia o balao pelo onBlur.
 */
export default function ForecastChaveAnalise({ ligado, contagem, onAlternar }: Props) {
  const indisponivel = contagem === null;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={ligado}
      aria-disabled={indisponivel || undefined}
      className="fc-chave"
      title={
        indisponivel
          ? 'Quantidades decididas indisponíveis: o filtro volta quando elas carregarem'
          : 'Mostra só os itens em que a quantidade fechada (Análise Forecast) foi preenchida'
      }
      onClick={indisponivel ? undefined : onAlternar}
    >
      <span className={ligado ? 'fc-trilho fc-trilho--on' : 'fc-trilho'} aria-hidden="true">
        <span />
      </span>
      <span className="fc-filtros-menu__rotulo">
        <Icon name="check" size={14} />
        Só com análise forecast
      </span>{' '}
      <span className="fc-filtro__conta">{contagem ?? '–'}</span>
    </button>
  );
}
