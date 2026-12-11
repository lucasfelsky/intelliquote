import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState, type MouseEvent, type MutableRefObject } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMatch, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { Icon } from '@/components/icons';
import Spinner from '@/components/Spinner';
import {
  forecastErrorMessage,
  forecastKeys,
  getForecastSnapshot,
  listForecastSnapshots,
  type ForecastDivergencia,
  type ForecastLinha,
  type ForecastOrigin,
  type ForecastSnapshotDetail,
  type ForecastSnapshotSummary,
} from '@/services/forecast';
import { forecastDecisoesKeys, listForecastDecisoes, type ForecastDecisao } from '@/services/forecastDecisoes';
import { forecastPendentesKeys } from '@/services/forecastPendentes';
import { colunasComDecisoes } from './Forecast/forecastAnaliseDecidida';
import { colunasComEdicao, type FeedbackCelula } from './Forecast/ForecastPainelAnaliseEditavel';
import { colunasComObservacao } from './Forecast/ForecastObservacaoEditavel';
import { APOIO_ANALISE_CANDIDATO, APOIO_ANALISE_PREENCHER } from './Forecast/forecastAnaliseEditavel';
import ForecastGrid, { chaveDaDivergencia } from './Forecast/ForecastGrid';
import ForecastExcluirQuinzenaModal from './Forecast/ForecastExcluirQuinzenaModal';
import ForecastAvisos, { ProvedorAvisos, useAviso } from './Forecast/ForecastAvisos';
import ForecastExportarMacro from './Forecast/ForecastExportarMacro';
import ForecastEtiquetaGrupo from './Forecast/ForecastEtiquetaGrupo';
import ForecastFiltroSemVenda from './Forecast/ForecastFiltroSemVenda';
import ForecastFiltrosMenu from './Forecast/ForecastFiltrosMenu';
import ForecastNotasIcone, { ProvedorNotas } from './Forecast/ForecastNotas';
import ForecastTelaCheia, { pedirFullscreen, type EstadoTelaCheia } from './Forecast/ForecastTelaCheiaOverlay';
import { ForecastToast, useToastForecast } from './Forecast/ForecastToast';
import { useMediaQuery } from './Forecast/useMediaQuery';
import { LINHAS_INICIAIS_PAGINA } from './Forecast/forecastTelaCheia';
import { casaBuscaOuGrupo, grupoDaBusca, textoDaEtiqueta } from './Forecast/forecastGrupoBusca';
import { useMontagemEmLotes } from './Forecast/useMontagemEmLotes';
import { InfoPopover } from '@/components/InfoPopover';
import ForecastFontesModal from './Forecast/ForecastFontesModal';
import { useDialogoFontes } from './Forecast/useDialogoFontes';
import { ProvedorGerarCotacao } from './Forecast/ForecastGerarCotacao';
import ForecastGruposModal from './Forecast/ForecastGruposModal';
import ForecastImportModal from './Forecast/ForecastImportModal';
import ForecastItemPagina from './Forecast/ForecastItemPagina';
import { CLASSE_ENTRADA, agendarFimDaEntrada } from './Forecast/forecastEntradaCascata';
import { linhaDaRota } from './Forecast/forecastLinhaDaRota';
import ForecastMenuMais from './Forecast/ForecastMenuMais';
import ForecastPendentesCadastro from './Forecast/ForecastPendentesCadastro';
import { hojeEmSaoPaulo, proximaAnalise } from './Forecast/forecastProximaAnalise';
import ForecastRelatorioCompras from './Forecast/ForecastRelatorioCompras';
import { statusDoPainelPorLinha } from './Forecast/forecastTrackingRegras';
import { useTituloDaPagina } from './Forecast/useTituloDaPagina';
import {
  colunasDoPainel,
  contarPorFiltro,
  dataBr,
  FILTROS,
  STATUS_ORDEM,
  STATUS_ROTULO,
  mediaAjustadaDoPainel,
  regraALDoPainel,
  textoDoSelo,
  type FiltroId,
} from './Forecast/forecastPainel';
import {
  contarOcultaveis,
  filtrarPorSemVenda,
  ocultavelPorSemVenda,
  useMostrarSemVenda,
} from './Forecast/forecastSemVenda';

const TITULO_FORECAST = 'Forecast de compras · IntelliQuote';

/** Abaixo disto a busca da barra de filtros vira so a lupa (a barra segue numa linha so). Igual ao @media do CSS (.fc-busca). */
const CONSULTA_BUSCA_COMPACTA = '(max-width: 980px)';

// De onde o comprador saiu ao abrir a pagina de um item: ao voltar para a grade da MESMA quinzena o foco retorna ao link desse item.
type OrigemDoItem = { linha: number; quinzena: number } | null;

const ORIGEM_ROTULO: Record<ForecastOrigin, string> = {
  planilha: 'planilha',
  dbcorp: 'relatórios DBCorp',
};

function Selo({ detail }: { detail: ForecastSnapshotDetail }) {
  const selo = textoDoSelo(detail, { regraAL: regraALDoPainel(detail), mediaAjustada: mediaAjustadaDoPainel(detail) });
  // So o selo neutro ("sem planilha para conferir", puro informativo) vai para o icone de avisos. O resultado da conferencia
  // (ok, diferencas em colunas informativas ou divergencias) segue visivel no corpo: e o selo de confianca do comprador.
  const textoDoAviso = [selo.detalhe, selo.informativa, selo.nota, selo.notaRegra, selo.notaMedia]
    .filter((t): t is string => Boolean(t))
    .join(' ');
  const noIcone = useAviso(
    'conferencia',
    selo.tom === 'neutro' ? { tom: 'info', titulo: selo.titulo, texto: textoDoAviso || undefined } : null,
  );
  if (noIcone) return null;
  return (
    <div className={`fc-selo-conferencia fc-selo-conferencia--${selo.tom}`} role="status">
      <strong>{selo.titulo}</strong>
      {selo.detalhe && <span>{selo.detalhe}</span>}
      {selo.colunas && (
        <ul className="fc-selo-conferencia__colunas">
          {selo.colunas.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      )}
      {selo.informativa && <span className="fc-selo-conferencia__nota">{selo.informativa}</span>}
      {selo.nota && <span className="fc-selo-conferencia__nota">{selo.nota}</span>}
      {selo.notaRegra && <span className="fc-selo-conferencia__nota">{selo.notaRegra}</span>}
      {selo.notaMedia && <span className="fc-selo-conferencia__nota">{selo.notaMedia}</span>}
    </div>
  );
}

interface PainelProps {
  detail: ForecastSnapshotDetail;
  mostrarSemVenda: boolean;
  onMostrarSemVenda: (mostrar: boolean) => void;
  ocultaveis: number;
  /** Item de onde o comprador voltou (consumido ao montar): recebe o foco; sem ele (ou fora da grade), a regiao da grade. */
  origemDoItem: MutableRefObject<OrigemDoItem>;
}

function Painel({ detail, mostrarSemVenda, onMostrarSemVenda, ocultaveis, origemDoItem }: PainelProps) {
  // Filtro, busca, colunas ocultas e "só com análise forecast" vivem na URL (`filtro`, `busca`, `ocultas`, `analise`): abrir um item e voltar pela aba Painel
  // devolve a grade como estava. A busca digitada fica em estado local (digitacao fluida, sem uma navegacao por tecla)
  // e vai para a URL depois de uma pausa.
  const [params, setParams] = useSearchParams();
  const filtroUrl = params.get('filtro');
  const filtro: FiltroId = FILTROS.find((f) => f.id === filtroUrl)?.id ?? 'todos';
  const ocultas = params.get('ocultas') === '1';
  const soComAnalise = params.get('analise') === '1';
  const buscaUrl = params.get('busca') ?? '';
  const [busca, setBusca] = useState(buscaUrl);
  const termo = useDeferredValue(busca);
  // Largura estreita (<= 980 px): a busca vira so o icone de lupa; clicar abre o campo ao lado (Esc fecha, devolvendo o foco a lupa).
  const buscaCompacta = useMediaQuery(CONSULTA_BUSCA_COMPACTA);
  const [buscaAberta, setBuscaAberta] = useState(false);
  const idCampoBusca = useId();
  const lupa = useRef<HTMLButtonElement>(null);
  const campoBusca = useRef<HTMLInputElement>(null);
  const buscaVisivel = !buscaCompacta || buscaAberta;
  useEffect(() => {
    if (buscaCompacta && buscaAberta) campoBusca.current?.focus();
  }, [buscaCompacta, buscaAberta]);

  // Voltar da pagina do item (aba Painel, Alt+seta esquerda, historico): o foco retorna ao link do item de origem; se o filtro o escondeu, a regiao da grade.
  // Quem rola e foca o link e a propria grade (`focarLinha`): com a janela virtual a linha do item nem existe no DOM no 1o render. Aqui sobra o fallback.
  const secao = useRef<HTMLElement>(null);
  // Entrada em cascata ao abrir o Painel: a classe vem no markup do cartao e sai depois da animacao (a grade remontada ao sair da tela cheia nao repete).
  useEffect(() => agendarFimDaEntrada(secao.current), []);
  // `origemInicial` e consumida uma vez: a grade da pagina remonta ao abrir/fechar a tela cheia e releria a origem (roubaria o foco do botao).
  const [origemInicial, setOrigemInicial] = useState(() => origemDoItem.current);
  useEffect(() => {
    const origem = origemDoItem.current;
    origemDoItem.current = null;
    setOrigemInicial(null);
    if (!origem || origem.quinzena !== detail.id || !secao.current) return;
    if (visiveis.some((l) => l.linha === origem.linha)) return;
    secao.current.querySelector<HTMLElement>('.fc-scroll')?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origemDoItem, detail.id]);

  const atualizarUrl = useCallback(
    (mudar: (next: URLSearchParams) => void) =>
      setParams(
        (atual) => {
          const next = new URLSearchParams(atual);
          mudar(next);
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  useEffect(() => {
    if (busca === buscaUrl) return undefined;
    const t = window.setTimeout(() => atualizarUrl((n) => (busca ? n.set('busca', busca) : n.delete('busca'))), 300);
    return () => window.clearTimeout(t);
  }, [busca, buscaUrl, atualizarUrl]);
  const setFiltro = (id: FiltroId) => atualizarUrl((n) => (id === 'todos' ? n.delete('filtro') : n.set('filtro', id)));
  const alternarOcultas = () => atualizarUrl((n) => (ocultas ? n.delete('ocultas') : n.set('ocultas', '1')));
  const alternarAnalise = () => atualizarUrl((n) => (soComAnalise ? n.delete('analise') : n.set('analise', '1')));

  // Cada item da grade e um <Link> para a pagina do item (/forecast/item/:linha) levando quinzena, filtro, busca e colunas
  // ocultas (Ctrl+clique e nova aba funcionam). A busca e a deferida (a que filtra a grade): a query string e uma string
  // estavel, entao as linhas memoizadas so renderizam de novo quando o destino muda de fato.
  const idDaQuinzena = detail.id;
  const buscaDoItem = useMemo(() => {
    const next = new URLSearchParams(params);
    next.set('quinzena', String(idDaQuinzena));
    next.delete('visao');
    if (filtro === 'todos') next.delete('filtro');
    else next.set('filtro', filtro);
    if (termo) next.set('busca', termo);
    else next.delete('busca');
    if (ocultas) next.set('ocultas', '1');
    else next.delete('ocultas');
    if (soComAnalise) next.set('analise', '1');
    else next.delete('analise');
    return `?${next.toString()}`;
  }, [params, idDaQuinzena, filtro, termo, ocultas, soComAnalise]);

  // Quantidades decididas pelo comprador: mesma chave do relatorio de compras (salvar la atualiza a grade). A grade
  // nunca some: sem dados (carregando ou erro sem cache) a coluna ANALISE FORECAST mostra o valor congelado.
  const decisoes = useQuery({
    queryKey: forecastDecisoesKeys.lista(detail.id),
    queryFn: () => listForecastDecisoes(detail.id),
  });
  const decisoesData = decisoes.data;
  const mapaDecisoes = useMemo(
    () => (decisoesData ? new Map<number, ForecastDecisao>(decisoesData.map((d) => [d.productId, d])) : null),
    [decisoesData],
  );
  // ANALISE FORECAST editavel para admin/comprador (grava a mesma decisao do relatorio); os demais papeis so leem.
  const { user } = useAuth();
  const podeEditarAnalise = user?.role === 'admin' || user?.role === 'comprador';
  // Retorno da celula editavel: gravar/remover vira o aviso flutuante (toast); erro e conflito seguem como alerta persistente.
  const [erroAnalise, setErroAnalise] = useState('');
  const { toast, mostrar: mostrarToast, fechar: fecharToast } = useToastForecast();
  const aoFeedbackAnalise = useCallback(
    (f: FeedbackCelula) => {
      if (f === null) {
        setErroAnalise('');
      } else if (f.tipo === 'erro') {
        setErroAnalise(f.texto);
      } else {
        setErroAnalise('');
        mostrarToast(f.acao, f.titulo ?? (f.acao === 'removido' ? 'Quantidade removida' : 'Quantidade salva'), f.texto);
      }
    },
    [mostrarToast],
  );
  const colunas = useMemo(() => {
    const base = colunasComDecisoes(colunasDoPainel(detail.months, { ocultas }), mapaDecisoes);
    if (!podeEditarAnalise) return base;
    return colunasComObservacao(
      colunasComEdicao(base, { snapshotId: detail.id, mapa: mapaDecisoes, aoFeedback: aoFeedbackAnalise }),
      { snapshotId: detail.id, aoFeedback: aoFeedbackAnalise },
    );
  }, [detail.months, detail.id, ocultas, mapaDecisoes, podeEditarAnalise, aoFeedbackAnalise]);
  const base = useMemo(() => filtrarPorSemVenda(detail.linhas, mostrarSemVenda), [detail.linhas, mostrarSemVenda]);
  // Status da compra igual ao do relatorio (cotacao vinculada); sem decisoes (carregando/erro) vale o congelado.
  const statusPorLinha = useMemo(() => statusDoPainelPorLinha(detail.linhas, mapaDecisoes), [detail.linhas, mapaDecisoes]);
  const statusDe = useCallback((l: ForecastLinha) => statusPorLinha?.get(l.linha)?.classe ?? l.status, [statusPorLinha]);
  const contagem = useMemo(() => contarPorFiltro(base, statusDe), [base, statusDe]);
  // "Só com análise forecast": mesmo critério do relatório de compras (productId com quantidade decidida). Sem decisões
  // (carregando/erro sem cache) o filtro fica suspenso: a grade nunca some e a contagem não vira um 0 falso.
  const temAnalise = useCallback(
    (l: ForecastLinha) => mapaDecisoes !== null && l.productId != null && mapaDecisoes.has(l.productId),
    [mapaDecisoes],
  );
  const comAnalise = useMemo(() => (mapaDecisoes ? base.filter(temAnalise).length : null), [base, mapaDecisoes, temAnalise]);
  const filtroAnaliseAtivo = soComAnalise && mapaDecisoes !== null;
  const divergencias = useMemo(() => {
    const mapa = new Map<string, ForecastDivergencia>();
    for (const d of detail.conferencia?.divergencias ?? []) mapa.set(chaveDaDivergencia(d.linha, d.coluna), d);
    return mapa;
  }, [detail.conferencia]);

  // Busca por grupo: o termo que casa com o nome de exatamente UM grupo (entre TODAS as linhas, nao so as visiveis) mostra so os itens dele.
  const grupoAtivo = useMemo(() => grupoDaBusca(detail.linhas, termo), [detail.linhas, termo]);
  const visiveis = useMemo(() => {
    const teste = FILTROS.find((f) => f.id === filtro)?.teste ?? (() => true);
    return base.filter((l) => teste(l, statusDe(l)) && casaBuscaOuGrupo(l, termo, grupoAtivo) && (!filtroAnaliseAtivo || temAnalise(l)));
  }, [base, filtro, termo, grupoAtivo, statusDe, filtroAnaliseAtivo, temAnalise]);
  // Linha de TOTAL: soma as linhas COMPLETAS do grupo ja filtradas (a grade da pagina monta em lotes).
  const totalDoGrupo = useMemo(() => (grupoAtivo ? { nome: grupoAtivo.nome, linhas: visiveis } : null), [grupoAtivo, visiveis]);

  // Itens ocultos pelo filtro de sem venda que casariam com o chip e a busca atuais (explica o estado vazio).
  const ocultosQueCasariam = useMemo(() => {
    if (mostrarSemVenda || visiveis.length > 0) return 0;
    const teste = FILTROS.find((f) => f.id === filtro)?.teste ?? (() => true);
    return detail.linhas.filter(
      (l) => ocultavelPorSemVenda(l) && teste(l, statusDe(l)) && casaBuscaOuGrupo(l, termo, grupoAtivo) && (!filtroAnaliseAtivo || temAnalise(l)),
    ).length;
  }, [detail.linhas, mostrarSemVenda, visiveis.length, filtro, termo, grupoAtivo, statusDe, filtroAnaliseAtivo, temAnalise]);

  let mensagemVazia: string | undefined;
  if (base.length === 0 && detail.linhas.length > 0) {
    mensagemVazia = 'Todos os produtos desta quinzena estão ocultos pelo filtro “sem venda há 6 meses ou mais”.';
  } else if (ocultosQueCasariam > 0) {
    mensagemVazia = `Nenhum produto visível com esses filtros: ${ocultosQueCasariam} sem venda há 6 meses ou mais ${ocultosQueCasariam === 1 ? 'está oculto' : 'estão ocultos'}.`;
  } else if (filtroAnaliseAtivo && visiveis.length === 0) {
    mensagemVazia = 'Nenhum produto com análise forecast preenchida com esses filtros.';
  }

  // Tela cheia: o overlay mostra a grade compacta; com ele `aberta` a grade normal (e o alerta de erro) saem do DOM para haver uma grade so.
  const botaoTelaCheia = useRef<HTMLButtonElement>(null);
  const [telaCheia, setTelaCheia] = useState<{ origem: DOMRect } | null>(null);
  const [estadoTelaCheia, setEstadoTelaCheia] = useState<EstadoTelaCheia>('entrando');
  const abrirTelaCheia = (e: MouseEvent<HTMLButtonElement>) => {
    pedirFullscreen();
    setEstadoTelaCheia('entrando');
    setTelaCheia({ origem: e.currentTarget.getBoundingClientRect() });
  };
  const aoFecharTelaCheia = useCallback(() => {
    setTelaCheia(null);
    botaoTelaCheia.current?.focus();
  }, []);
  const gradeNormalVisivel = !(telaCheia && estadoTelaCheia === 'aberta');
  const legendaDaGrade = `Forecast da quinzena ${detail.label}: ${visiveis.length} de ${detail.linhas.length} produtos${grupoAtivo ? ` · grupo ${grupoAtivo.nome}` : ''}`;
  // Ao sair da tela cheia a grade da pagina volta com as primeiras linhas e completa em lotes depois do circulo (remontar as ~400 de uma vez travava a saida).
  // `estadoTelaCheia` fica em 'saindo' depois que o overlay desmonta (o onEstado nao roda mais), entao `contido` segue true ate a proxima abertura:
  // sem problema, porque o limite ja chegou a Infinity quando o hook completou a lista (ou no beforeprint); a proxima abertura poe 'entrando' (contido false).
  const linhasDaGrade = useMontagemEmLotes(visiveis, estadoTelaCheia === 'saindo', telaCheia !== null, LINHAS_INICIAIS_PAGINA);

  const decisoesIndisponiveis = decisoes.isError && decisoesData === undefined;
  const decisoesNoIcone = useAviso(
    'decisoes',
    decisoesIndisponiveis
      ? {
          tom: 'erro',
          titulo: 'Quantidades decididas indisponíveis',
          texto: 'A coluna ANÁLISE FORECAST mostra o valor importado da quinzena.',
          acao: { rotulo: 'Tentar de novo', aoClicar: () => void decisoes.refetch() },
        }
      : null,
  );

  return (
    <>
      <section ref={secao} className={`fc-card ${CLASSE_ENTRADA}`} aria-label="Produtos da quinzena">
        <div className="fc-barra fc-barra--linha">
          {buscaVisivel && (
            <div className={buscaCompacta ? 'fc-busca fc-busca--compacta' : 'fc-busca'}>
              <label className="sr-only" htmlFor={idCampoBusca}>
                Buscar produto, código, fonte ou grupo
              </label>
              <Icon name="search" size={16} />
              <input
                ref={campoBusca}
                id={idCampoBusca}
                className="input"
                type="search"
                placeholder="Produto, código, fonte ou grupo"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && buscaCompacta) {
                    e.stopPropagation();
                    setBuscaAberta(false);
                    lupa.current?.focus();
                  }
                }}
              />
            </div>
          )}
          {buscaCompacta && (
            <button
              ref={lupa}
              type="button"
              className={busca ? 'fc-busca__lupa fc-busca__lupa--ativa' : 'fc-busca__lupa'}
              aria-label="Buscar produto, código, fonte ou grupo"
              aria-expanded={buscaAberta}
              aria-controls={buscaAberta ? idCampoBusca : undefined}
              data-testid="fc-busca-lupa"
              title={busca ? `Busca ativa: ${busca}` : undefined}
              onClick={() => setBuscaAberta((a) => !a)}
            >
              <Icon name="search" size={20} />
            </button>
          )}
          {grupoAtivo && <ForecastEtiquetaGrupo nome={grupoAtivo.nome} n={visiveis.length} />}
          <ForecastFiltrosMenu
            filtro={filtro}
            contagem={contagem}
            onFiltro={setFiltro}
            baseDate={detail.baseDate}
            ocultas={ocultas}
            onAlternarOcultas={alternarOcultas}
            mostrarSemVenda={mostrarSemVenda}
            ocultaveis={ocultaveis}
            onAlternarSemVenda={() => onMostrarSemVenda(!mostrarSemVenda)}
            soComAnalise={soComAnalise}
            comAnalise={comAnalise}
            onAlternarAnalise={alternarAnalise}
          />
          <ForecastFiltroSemVenda mostrar={mostrarSemVenda} ocultaveis={ocultaveis} />
          <ForecastNotasIcone />
          <InfoPopover
            label="Legenda do status da compra"
            tone="info"
            className="fc-legenda__icone"
            testId="fc-legenda-botao"
            semPortal
            trigger={<Icon name="info" size={20} />}
          >
            <strong>Status da compra</strong>
            <ul className="fc-legenda__lista">
              {STATUS_ORDEM.map((s) => (
                <li key={s} className="fc-legenda__item">
                  <i className={`fc-legenda__marca fc-status--${s}`} aria-hidden="true" />
                  {STATUS_ROTULO[s]}
                </li>
              ))}
            </ul>
          </InfoPopover>
          {!grupoAtivo && (
            <span className="fc-legenda__total">
              {visiveis.length} de {detail.linhas.length} produtos
            </span>
          )}
          <button
            ref={botaoTelaCheia}
            type="button"
            className="fctc-abrir"
            title="Ver a planilha inteira, sem rolar para o lado"
            aria-label="Tela cheia"
            onClick={abrirTelaCheia}
          >
            <Icon name="tela-cheia" size={16} />
            <span className="fctc-abrir__txt">Tela cheia</span>
          </button>
        </div>
        {/* Anuncio da busca por grupo (sempre montado, vazio sem grupo); com a tela cheia aberta quem anuncia e o overlay (aria-modal). */}
        <p className="sr-only" aria-live="polite">
          {gradeNormalVisivel && grupoAtivo ? textoDaEtiqueta(grupoAtivo.nome, visiveis.length) : ''}
        </p>
        {decisoes.isLoading && (
          <p className="fcad-aviso" role="status">
            Carregando as quantidades decididas…
          </p>
        )}
        {decisoesIndisponiveis && !decisoesNoIcone && (
          <p className="fcad-aviso" role="status">
            Não foi possível carregar as quantidades decididas. A coluna ANÁLISE FORECAST mostra o valor importado da
            quinzena.
            <button type="button" className="ghost-button ghost-button--sm" onClick={() => void decisoes.refetch()}>
              Tentar de novo
            </button>
          </p>
        )}
        {podeEditarAnalise && mapaDecisoes !== null && (
          // A frase de apoio saiu da tela: virou o icone "i" no titulo da coluna. O texto segue no DOM para leitor de tela.
          <p className="fcae-apoio sr-only">
            Coluna ANÁLISE FORECAST: {APOIO_ANALISE_PREENCHER} {APOIO_ANALISE_CANDIDATO}
          </p>
        )}
        {erroAnalise && gradeNormalVisivel && (
          <p className="fcad-aviso fcae-retorno fcae-retorno--erro" role="alert">
            {erroAnalise}
          </p>
        )}
        {gradeNormalVisivel && (
          <ForecastGrid
            colunas={colunas}
            linhas={linhasDaGrade}
            divergencias={divergencias}
            buscaDoItem={buscaDoItem}
            legenda={legendaDaGrade}
            mensagemVazia={mensagemVazia}
            statusPorLinha={statusPorLinha}
            totalDoGrupo={totalDoGrupo}
            focarLinha={
              origemInicial && origemInicial.quinzena === detail.id && visiveis.some((l) => l.linha === origemInicial.linha)
                ? origemInicial.linha
                : null
            }
          />
        )}
      </section>
      {telaCheia && (
        <ForecastTelaCheia
          detail={detail}
          colunas={colunas}
          linhas={visiveis}
          divergencias={divergencias}
          buscaDoItem={buscaDoItem}
          legenda={legendaDaGrade}
          mensagemVazia={mensagemVazia}
          statusPorLinha={statusPorLinha}
          grupo={grupoAtivo}
          filtro={filtro}
          contagem={contagem}
          onFiltro={setFiltro}
          soComAnalise={soComAnalise}
          comAnalise={comAnalise}
          onAlternarAnalise={alternarAnalise}
          busca={busca}
          onBusca={setBusca}
          total={visiveis.length}
          totalGeral={detail.linhas.length}
          podeEditar={podeEditarAnalise}
          erro={erroAnalise}
          origem={telaCheia.origem}
          onEstado={setEstadoTelaCheia}
          onFechada={aoFecharTelaCheia}
        />
      )}
      {toast && <ForecastToast key={toast.id} dados={toast} onFechar={fecharToast} />}
    </>
  );
}

export default function Forecast() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const podeImportar = user?.role === 'admin' || user?.role === 'comprador';
  const [importando, setImportando] = useState(false);
  const [importada, setImportada] = useState<string | null>(null);
  const botaoImportar = useRef<HTMLButtonElement>(null);
  const importouAntes = useRef(false);
  // Excluir quinzena: o alvo e capturado ao abrir (a lista pode mudar por baixo do dialogo).
  const [excluirAlvo, setExcluirAlvo] = useState<ForecastSnapshotSummary | null>(null);
  const [excluida, setExcluida] = useState<string | null>(null);
  const botaoMais = useRef<HTMLButtonElement>(null);
  const seletor = useRef<HTMLSelectElement>(null);
  const excluirAbriuAntes = useRef(false);
  const focoAposExcluir = useRef<'seletor' | 'importar' | null>(null);
  const excluirAberto = excluirAlvo !== null;
  // Grupos de equivalencia (PR 6b): todos os papeis COMEX veem; admin/comprador editam.
  const [gruposAberto, setGruposAberto] = useState(false);
  const gruposAbriuAntes = useRef(false);
  const fontesAbriuAntes = useRef(false);
  // Fontes e lead time (3C) / Eventos estrangeiros (PR 2): todos os papeis COMEX veem; admin/comprador editam.
  const dialogoFontes = useDialogoFontes();
  const lista = useQuery({ queryKey: forecastKeys.snapshots, queryFn: listForecastSnapshots });
  const quinzenas = lista.data ?? [];

  // Pagina do item (/forecast/item/:linha): a linha vem da rota; nao numerica = item inexistente (NaN nunca casa).
  const rotaItem = useMatch('/forecast/item/:linha');
  const linhaDoItem = rotaItem ? linhaDaRota(rotaItem.params.linha) : null;
  const visao = linhaDoItem === null && params.get('visao') === 'compras' ? 'compras' : 'painel';
  const pedida = Number(params.get('quinzena'));
  const escolhida = quinzenas.find((q) => q.id === pedida) ?? quinzenas[0];
  const escolhidaId = escolhida?.id;

  const detalhe = useQuery({
    queryKey: forecastKeys.snapshot(escolhidaId ?? 0),
    queryFn: () => getForecastSnapshot(escolhidaId ?? 0),
    enabled: escolhidaId !== undefined,
  });
  const detail = detalhe.data;
  const [mostrarSemVenda, setMostrarSemVenda] = useMostrarSemVenda(user?.id);
  const ocultaveis = useMemo(() => (detail ? contarOcultaveis(detail.linhas) : 0), [detail]);

  // O titulo da aba identifica o item na pagina dele e volta ao do painel na grade. A origem (linha + quinzena) fica anotada enquanto a pagina do
  // item esta aberta; sair para o relatorio de compras a esquece (a grade que montar depois consome o que sobrar).
  const origemDoItem = useRef<OrigemDoItem>(null);
  useEffect(() => {
    if (linhaDoItem !== null && detail) origemDoItem.current = { linha: linhaDoItem, quinzena: detail.id };
    else if (visao === 'compras') origemDoItem.current = null;
  }, [linhaDoItem, detail, visao]);
  let tituloDaPagina = TITULO_FORECAST;
  if (linhaDoItem !== null && detail) {
    tituloDaPagina = `${detail.linhas.find((l) => l.linha === linhaDoItem)?.item ?? 'Item não encontrado'} · ${TITULO_FORECAST}`;
  } else if (visao === 'compras') {
    tituloDaPagina = `Relatório de compras · ${TITULO_FORECAST}`;
  }
  useTituloDaPagina(tituloDaPagina);
  // PO.COMP.01: calculado no front (hoje em Sao Paulo, uma vez por montagem); null fora da tabela de feriados.
  const proxima = useMemo(() => proximaAnalise(hojeEmSaoPaulo(new Date())), []);

  // O dialogo e desmontado ao fechar (o foco cairia no BODY): devolve o foco ao botao que o abriu.
  useEffect(() => {
    if (importando) {
      importouAntes.current = true;
    } else if (importouAntes.current) {
      importouAntes.current = false;
      botaoImportar.current?.focus();
    }
  }, [importando]);

  useEffect(() => {
    if (excluirAberto) {
      excluirAbriuAntes.current = true;
    } else if (excluirAbriuAntes.current) {
      excluirAbriuAntes.current = false;
      const alvo = focoAposExcluir.current;
      focoAposExcluir.current = null;
      if (alvo === 'seletor') seletor.current?.focus();
      else if (alvo === 'importar') botaoImportar.current?.focus();
      else botaoMais.current?.focus();
    }
  }, [excluirAberto]);

  useEffect(() => {
    if (gruposAberto) {
      gruposAbriuAntes.current = true;
    } else if (gruposAbriuAntes.current) {
      gruposAbriuAntes.current = false;
      botaoMais.current?.focus();
    }
  }, [gruposAberto]);

  // Fontes e lead time / Eventos estrangeiros tambem abrem pelo menu "Mais" (que fecha ao escolher): ao fechar o dialogo o foco
  // volta ao botao "Mais".
  const abaFontesAberta = dialogoFontes.aba !== null;
  useEffect(() => {
    if (abaFontesAberta) {
      fontesAbriuAntes.current = true;
    } else if (fontesAbriuAntes.current) {
      fontesAbriuAntes.current = false;
      botaoMais.current?.focus();
    }
  }, [abaFontesAberta]);

  // Sempre volta para o painel/relatorio (/forecast), nunca fica na pagina de um item de outra quinzena.
  const irPara = useCallback(
    (next: URLSearchParams | Record<string, string>) => {
      const busca = new URLSearchParams(next).toString();
      navigate({ pathname: '/forecast', search: busca ? `?${busca}` : '' });
    },
    [navigate],
  );

  // Trocar de visao (ou voltar do item pela aba Painel) preserva quinzena, filtro, busca e colunas ocultas da URL.
  const mudarVisao = (proxima: 'painel' | 'compras') => {
    const next = new URLSearchParams(params);
    if (proxima === 'compras') next.set('visao', 'compras');
    else next.delete('visao');
    irPara(next);
  };

  const aoImportar = useCallback(
    async (snapshotId: number, label: string) => {
      setImportando(false);
      await queryClient.invalidateQueries({ queryKey: ['forecast'] });
      irPara({ quinzena: String(snapshotId) });
      setExcluida(null);
      setImportada(label);
    },
    [queryClient, irPara],
  );

  // Exclusao confirmada: a quinzena some da lista na hora, as consultas dela saem do cache (um GET so daria 404),
  // a tela passa para a mais recente que sobrou (ou para o estado vazio) e o resto do modulo e revalidado.
  const aoExcluir = useCallback(
    async (id: number, label: string) => {
      const restantes = (queryClient.getQueryData<ForecastSnapshotSummary[]>(forecastKeys.snapshots) ?? []).filter(
        (q) => q.id !== id,
      );
      queryClient.setQueryData(forecastKeys.snapshots, restantes);
      queryClient.removeQueries({ queryKey: forecastKeys.snapshot(id) });
      queryClient.removeQueries({ queryKey: forecastKeys.relatorio(id) });
      queryClient.removeQueries({ queryKey: forecastPendentesKeys.snapshot(id) });
      queryClient.removeQueries({ queryKey: forecastDecisoesKeys.lista(id) });
      focoAposExcluir.current = restantes.length > 0 ? 'seletor' : 'importar';
      setImportada(null);
      setExcluida(label);
      setExcluirAlvo(null);
      const proxima = restantes[0];
      const proximos: Record<string, string> = {};
      if (proxima) proximos.quinzena = String(proxima.id);
      if (visao === 'compras') proximos.visao = visao;
      irPara(proximos);
      await queryClient.invalidateQueries({ queryKey: ['forecast'] });
    },
    [queryClient, irPara, visao],
  );

  const subtitulo = escolhida
    ? detail
      ? `Quinzena ${detail.label} · base ${dataBr(detail.baseDate)} · ${detail.linhas.length} produtos${
          mostrarSemVenda || ocultaveis === 0 || visao !== 'painel'
            ? ''
            : ` (${ocultaveis} ocultos sem venda ≥6 meses)`
        } · origem ${ORIGEM_ROTULO[detail.origin]}`
      : `Quinzena ${escolhida.label} · base ${dataBr(escolhida.baseDate)} · origem ${ORIGEM_ROTULO[escolhida.origin]}`
    : 'Projeção de estoque e demanda por quinzena, no layout da planilha FORECAST (MACRO).';

  return (
    <ProvedorAvisos>
    <ProvedorNotas>
    <div className="page fc-pagina">
      <div className="page-header">
        <div>
          <p className="eyebrow">
            Planejamento<span className="fc-so-papel"> · PO.COMP.01</span>
          </p>
          <h1>
            Forecast de compras <span className="badge badge--warning fc-beta">Beta</span>
          </h1>
          {/* Subtitulo e aviso: so no papel (o mock tira da tela; o relatorio impresso segue identificando a quinzena e a origem). */}
          <p className="fc-so-papel">
            {subtitulo}
            {escolhida && proxima && <span className="fcpa-proxima"> · próxima análise {dataBr(proxima)}</span>}
          </p>
          <p className="fc-beta-aviso fc-so-papel">Em validação: confira os números com a planilha do Forecast.</p>
        </div>
        {(quinzenas.length > 0 || podeImportar || lista.isSuccess) && (
          <div className="page-header__actions fc-cabecalho">
            {quinzenas.length > 0 && (
              <div className="fc-cabecalho__quinzena">
                <div className="fc-quinzena">
                  <label className="field-label" htmlFor="fc-quinzena">
                    Quinzena
                  </label>
                  <select
                    ref={seletor}
                    id="fc-quinzena"
                    className="select"
                    value={escolhidaId}
                    onChange={(e) => {
                      setImportada(null);
                      setExcluida(null);
                      irPara(visao === 'compras' ? { quinzena: e.target.value, visao } : { quinzena: e.target.value });
                    }}
                  >
                    {quinzenas.map((q) => (
                      <option key={q.id} value={q.id}>
                        {q.label} · {dataBr(q.baseDate)} · {ORIGEM_ROTULO[q.origin]}
                      </option>
                    ))}
                  </select>
                </div>
                {escolhida && proxima && (
                  <span className="fc-proxima">
                    Próxima análise
                    <br />
                    <strong>{dataBr(proxima)}</strong>
                  </span>
                )}
              </div>
            )}
            <div className="fc-cabecalho__acoes">
              <ForecastAvisos />
              {detail && visao === 'painel' && <ForecastExportarMacro key={detail.id} snapshotId={detail.id} hoje={detail.hoje} />}
              {podeImportar && (
                <button ref={botaoImportar} type="button" className="primary-button" onClick={() => setImportando(true)}>
                  <Icon name="upload" size={16} />
                  Importar quinzena
                </button>
              )}
              <ForecastMenuMais
                ref={botaoMais}
                podeExcluir={podeImportar && escolhida !== undefined}
                onFontes={() => dialogoFontes.abrir('fontes')}
                onEventos={() => dialogoFontes.abrir('ocasioes')}
                onGrupos={() => setGruposAberto(true)}
                onExcluir={() => escolhida && setExcluirAlvo(escolhida)}
              />
            </div>
          </div>
        )}
      </div>

      {importada && (
        <div className="alert alert--success" role="status">
          Quinzena {importada} importada.
        </div>
      )}
      {excluida && (
        <div className="alert alert--success" role="status">
          Quinzena {excluida} excluída.
        </div>
      )}
      {lista.isLoading && (
        <div className="fc-carregando">
          <Spinner size="sm" />
          <span>Carregando a lista de quinzenas…</span>
        </div>
      )}
      {lista.isError && (
        <div className="fc-estado-erro">
          <div className="alert alert--error" role="alert">
            {forecastErrorMessage(lista.error)}
          </div>
          <button type="button" className="ghost-button" onClick={() => void lista.refetch()}>
            Tentar de novo
          </button>
        </div>
      )}
      {lista.isSuccess && quinzenas.length === 0 && (
        <div className="empty-state fc-vazio-quinzena">
          <span className="empty-state__icon">
            <Icon name="layers" size={36} strokeWidth={1.5} />
          </span>
          {'Nenhuma quinzena importada ainda.'}{' '}
          <br />
          {podeImportar
            ? 'Use “Importar quinzena” para enviar os relatórios do DBCorp.'
            : 'Peça a um comprador ou administrador para importar.'}
        </div>
      )}
      {escolhida && detalhe.isLoading && (
        <div className="fc-carregando">
          <Spinner size="sm" />
          <span>Carregando a quinzena…</span>
        </div>
      )}
      {escolhida && detalhe.isError && (
        <div className="fc-estado-erro">
          <div className="alert alert--error" role="alert">
            {forecastErrorMessage(detalhe.error)}
          </div>
          <button type="button" className="ghost-button" onClick={() => void detalhe.refetch()}>
            Tentar de novo
          </button>
        </div>
      )}
      {/* Selo da conferencia e pendentes de cadastro ficam ACIMA das abas: com as abas coladas no cartao (etiqueta de caderno), nada pode vir entre as duas. */}
      {detail && detail.origin === 'dbcorp' && linhaDoItem === null && (
        <ForecastPendentesCadastro
          key={`pendentes-${detail.id}`}
          snapshotId={detail.id}
          label={detail.label}
          podeEditar={podeImportar}
          comoLinha={detail.linhas.some((l) => l.pendenteCadastro !== undefined)}
        />
      )}
      {detail && linhaDoItem === null && visao === 'painel' && <Selo detail={detail} />}
      {detail && (
        <div className="fc-filtros fc-visoes" role="group" aria-label="Visão">
          <button type="button" className="fc-filtro" aria-pressed={visao === 'painel'} onClick={() => mudarVisao('painel')}>
            Painel
          </button>
          <button type="button" className="fc-filtro" aria-pressed={visao === 'compras'} onClick={() => mudarVisao('compras')}>
            Relatório de compras
          </button>
        </div>
      )}
      {detail && linhaDoItem !== null && <ForecastItemPagina detail={detail} linha={linhaDoItem} podeEditar={podeImportar} />}
      {detail && linhaDoItem === null && visao === 'painel' && (
        <Painel
          key={detail.id}
          detail={detail}
          mostrarSemVenda={mostrarSemVenda}
          onMostrarSemVenda={setMostrarSemVenda}
          ocultaveis={ocultaveis}
          origemDoItem={origemDoItem}
        />
      )}
      {detail && visao === 'compras' && (
        <ProvedorGerarCotacao snapshotId={detail.id} podeCriar={podeImportar}>
          <ForecastRelatorioCompras key={detail.id} snapshotId={detail.id} podeEditar={podeImportar} />
        </ProvedorGerarCotacao>
      )}
      {gruposAberto && <ForecastGruposModal podeEditar={podeImportar} onFechar={() => setGruposAberto(false)} />}
      {dialogoFontes.aba && (
        <ForecastFontesModal podeEditar={podeImportar} abaInicial={dialogoFontes.aba} onFechar={dialogoFontes.fechar} />
      )}
      {excluirAlvo && (
        <ForecastExcluirQuinzenaModal
          quinzena={excluirAlvo}
          produtos={detail && detail.id === excluirAlvo.id ? detail.linhas.length : null}
          onFechar={() => setExcluirAlvo(null)}
          onExcluida={aoExcluir}
        />
      )}
      <ForecastImportModal
        aberto={importando}
        onFechar={() => setImportando(false)}
        quinzenasExistentes={quinzenas.map((q) => q.label)}
        onImportada={aoImportar}
        somenteDbcorp={user?.role !== 'admin'}
      />
    </div>
    </ProvedorNotas>
    </ProvedorAvisos>
  );
}
