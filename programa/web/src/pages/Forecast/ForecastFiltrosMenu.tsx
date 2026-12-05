import { useId } from 'react';
import { Icon } from '@/components/icons';
import ForecastChaveAnalise from './ForecastChaveAnalise';
import ForecastFiltrosBalao from './ForecastFiltrosBalao';
import { FILTROS, type FiltroId } from './forecastPainel';

interface Props {
  /** Status da compra mostrado na grade (Todos = sem filtro). */
  filtro: FiltroId;
  /** Itens por status (a conta ao lado de cada opcao). */
  contagem: Record<FiltroId, number>;
  onFiltro: (id: FiltroId) => void;
  /** Data-base da quinzena: o rotulo "Falta até …" usa o mes dela. */
  baseDate: string;
  ocultas: boolean;
  onAlternarOcultas: () => void;
  mostrarSemVenda: boolean;
  /** Produtos que o filtro de sem venda esconde (ou mostraria). */
  ocultaveis: number;
  onAlternarSemVenda: () => void;
  /** Filtro "Só com análise forecast" ligado (vem da URL). */
  soComAnalise: boolean;
  /** Itens com quantidade fechada preenchida; `null` = quantidades decididas indisponíveis. */
  comAnalise: number | null;
  onAlternarAnalise: () => void;
}

/**
 * Botao "Filtros" do Painel: reune num balao o status dos itens ("Mostrar itens", escolha unica) e as tres chaves da grade
 * ("Opções da grade"). O contador mostra quantos filtros estao ligados (o status conta quando diferente de Todos).
 */
export default function ForecastFiltrosMenu({
  filtro,
  contagem,
  onFiltro,
  baseDate,
  ocultas,
  onAlternarOcultas,
  mostrarSemVenda,
  ocultaveis,
  onAlternarSemVenda,
  soComAnalise,
  comAnalise,
  onAlternarAnalise,
}: Props) {
  const idStatus = useId();
  const idGrade = useId();
  const nomeDoGrupo = useId();
  const ativos = (filtro !== 'todos' ? 1 : 0) + (soComAnalise ? 1 : 0) + (mostrarSemVenda ? 1 : 0) + (ocultas ? 1 : 0);

  return (
    <ForecastFiltrosBalao ativos={ativos} rotulo="Filtros avançados" testId="fc-filtros-botao">
      <div className="fc-filtros-menu__grupo" role="radiogroup" aria-labelledby={idStatus}>
        <p id={idStatus} className="fc-filtros-menu__titulo">
          Mostrar itens
        </p>
        {FILTROS.map((f) => (
          <label key={f.id} className="fc-chave fc-filtros-menu__opcao">
            <input type="radio" name={nomeDoGrupo} checked={filtro === f.id} onChange={() => onFiltro(f.id)} />
            <span className="fc-filtros-menu__rotulo">{f.rotulo(baseDate)}</span>{' '}
            <span className="fc-filtro__conta">{contagem[f.id]}</span>
          </label>
        ))}
      </div>
      <div className="fc-filtros-menu__grupo" role="group" aria-labelledby={idGrade}>
        <p id={idGrade} className="fc-filtros-menu__titulo">
          Opções da grade
        </p>
        <ForecastChaveAnalise ligado={soComAnalise} contagem={comAnalise} onAlternar={onAlternarAnalise} />
        <button type="button" role="switch" aria-checked={mostrarSemVenda} className="fc-chave fcsv-chave" onClick={onAlternarSemVenda}>
          <span className={mostrarSemVenda ? 'fc-trilho fc-trilho--on' : 'fc-trilho'} aria-hidden="true">
            <span />
          </span>
          <span className="fc-filtros-menu__rotulo">
            <Icon name="clock" size={14} />
            Mostrar produtos sem venda há 6 meses ou mais
          </span>
          <span className="fc-filtro__conta">{ocultaveis}</span>
        </button>
        <button type="button" role="switch" aria-checked={ocultas} className="fc-chave" onClick={onAlternarOcultas}>
          <span className={ocultas ? 'fc-trilho fc-trilho--on' : 'fc-trilho'} aria-hidden="true">
            <span />
          </span>
          Colunas ocultas da planilha
        </button>
      </div>
    </ForecastFiltrosBalao>
  );
}
