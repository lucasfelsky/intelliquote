import { useId } from 'react';
import type { ForecastUrgencia } from '@/services/forecast';
import ForecastChaveAnalise from './ForecastChaveAnalise';
import ForecastFiltrosBalao from './ForecastFiltrosBalao';
import { filtrosVisiveis, rotuloUrgencia, type FiltroUrgencia } from './forecastRelatorioUrgencia';

interface Props {
  /** Filtro "Só com análise forecast" efetivamente ligado. */
  soComAnalise: boolean;
  /** Itens do relatório com quantidade fechada preenchida; `null` = quantidades decididas indisponíveis. */
  comAnalise: number | null;
  onAlternarAnalise: () => void;
  filtro: FiltroUrgencia;
  onFiltro: (filtro: FiltroUrgencia) => void;
  /** Itens do relatório inteiro (a conta de "Todas"). */
  totalItens: number;
  /** Itens por faixa de urgência (vem do backend; não depende da análise). */
  porUrgencia: Record<ForecastUrgencia, number>;
  diasCritico: number;
}

/**
 * Botao "Filtros" do Relatorio de compras: reune num balao a analise forecast ("Análise forecast", chave) e a
 * faixa de urgencia ("Faixa de urgência", escolha unica). O contador soma a analise ligada e a faixa diferente de Todas.
 */
export default function ForecastRelatorioFiltrosMenu({
  soComAnalise,
  comAnalise,
  onAlternarAnalise,
  filtro,
  onFiltro,
  totalItens,
  porUrgencia,
  diasCritico,
}: Props) {
  const idAnalise = useId();
  const idFaixa = useId();
  const nomeDoGrupo = useId();
  const ativos = (soComAnalise ? 1 : 0) + (filtro !== 'todas' ? 1 : 0);

  return (
    <ForecastFiltrosBalao ativos={ativos} rotulo="Filtros do relatório" testId="fcr-filtros-botao" classe="fc-filtros-menu--relatorio">
      <div className="fc-filtros-menu__grupo" role="group" aria-labelledby={idAnalise}>
        <p id={idAnalise} className="fc-filtros-menu__titulo">
          Análise forecast
        </p>
        <ForecastChaveAnalise ligado={soComAnalise} contagem={comAnalise} onAlternar={onAlternarAnalise} />
      </div>
      <div className="fc-filtros-menu__grupo" role="radiogroup" aria-labelledby={idFaixa}>
        <p id={idFaixa} className="fc-filtros-menu__titulo">
          Faixa de urgência
        </p>
        <label className="fc-chave fc-filtros-menu__opcao">
          <input type="radio" name={nomeDoGrupo} checked={filtro === 'todas'} onChange={() => onFiltro('todas')} />
          <span className="fc-filtros-menu__rotulo">Todas</span>{' '}
          <span className="fc-filtro__conta">{totalItens}</span>
        </label>
        {filtrosVisiveis(diasCritico).map((u) => (
          <label key={u} className="fc-chave fc-filtros-menu__opcao">
            <input type="radio" name={nomeDoGrupo} checked={filtro === u} onChange={() => onFiltro(u)} />
            <span className="fc-filtros-menu__rotulo">
              <span className={`fcr-ponto fcr-ponto--${u}`} aria-hidden="true" />
              {rotuloUrgencia(u, diasCritico)}
            </span>{' '}
            <span className="fc-filtro__conta">{porUrgencia[u]}</span>
          </label>
        ))}
      </div>
    </ForecastFiltrosBalao>
  );
}
