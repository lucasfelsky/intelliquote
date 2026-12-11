import { useCallback, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { Icon } from '@/components/icons';
import type { ForecastLinha, ForecastSnapshotDetail } from '@/services/forecast';
import ForecastChaveAnalise from './ForecastChaveAnalise';
import ForecastEtiquetaGrupo from './ForecastEtiquetaGrupo';
import ForecastGrid, { type DivergenciasPorCelula } from './ForecastGrid';
import { textoDaEtiqueta, type GrupoDaBusca } from './forecastGrupoBusca';
import { FILTROS, STATUS_ORDEM, STATUS_ROTULO, type ColunaPainel, type FiltroId } from './forecastPainel';
import type { StatusDoPainel } from './forecastTrackingRegras';
import {
  ATRASO_ANUNCIO_MS,
  ATRASO_PILULA_MS,
  aplicarLarguras,
  colunasCompactas,
  colunasDaTelaCheia,
  CONSULTA_TELA_LARGA,
  DURACAO_CASCATA_MS,
  DURACAO_ENTRADA_MS,
  DURACAO_PILULA_MS,
  escalaDaGrade,
  larguraItemCompacta,
  larguraMinimaDaGrade,
  mostraEscala,
  proximaSelecao,
  resumoDaLinha,
  rotulosDoResumo,
  selecaoValida,
  textoDaEscala,
  textoDoAnuncio,
} from './forecastTelaCheia';
import { useLarguraDasColunas } from './useLarguraDasColunas';
import { useMediaQuery } from './useMediaQuery';
import { useMontagemEmLotes } from './useMontagemEmLotes';

/** Tela cheia do Forecast: a MESMA grade em densidade compacta, num overlay que cobre a janela (mock mockups/forecast-tela-cheia). */

export type EstadoTelaCheia = 'entrando' | 'aberta' | 'saindo';

const CONSULTA_MOVIMENTO_REDUZIDO = '(prefers-reduced-motion: reduce)';
const CURVA_CIRCULO = 'cubic-bezier(.7,0,.2,1)';
const FOCAVEIS =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Pede a tela cheia do navegador. Precisa rodar no clique (gesto do usuario); falha em silencio: o overlay abre de qualquer jeito. */
export function pedirFullscreen(): void {
  try {
    const promessa = document.documentElement.requestFullscreen?.();
    if (promessa && typeof promessa.catch === 'function') promessa.catch(() => {});
  } catch {
    // sem Fullscreen API (ou bloqueada): a tela cheia segue so como overlay
  }
}

interface Props {
  detail: ForecastSnapshotDetail;
  /** As colunas da tela normal (com os editaveis); aqui viram as compactas. */
  colunas: ColunaPainel[];
  /** Linhas visiveis (ja filtradas pela pagina). */
  linhas: ForecastLinha[];
  divergencias: DivergenciasPorCelula;
  buscaDoItem: string;
  legenda: string;
  mensagemVazia?: string;
  statusPorLinha?: ReadonlyMap<number, StatusDoPainel> | null;
  /** Busca por grupo ativa (o termo casa com um unico grupo): etiqueta no topo e linha de TOTAL; nulo = busca normal. */
  grupo?: GrupoDaBusca | null;
  filtro: FiltroId;
  contagem: Record<FiltroId, number>;
  onFiltro: (id: FiltroId) => void;
  /** Filtro "Só com análise forecast" ligado (o mesmo estado do Painel, na URL). */
  soComAnalise: boolean;
  /** Itens com quantidade fechada preenchida; `null` = quantidades decididas indisponíveis. */
  comAnalise: number | null;
  onAlternarAnalise: () => void;
  busca: string;
  onBusca: (busca: string) => void;
  /** "N de M produtos". */
  total: number;
  totalGeral: number;
  /** admin/comprador: so eles editam ANALISE FORECAST e OBS. */
  podeEditar: boolean;
  /** Texto do alerta de erro da gravacao (o mesmo `erroAnalise` do Painel). */
  erro: string;
  /** Retangulo do botao que abriu: o circulo nasce dali (sem ele, do centro). */
  origem: DOMRect | null;
  onEstado: (estado: EstadoTelaCheia) => void;
  onFechada: () => void;
}

export default function ForecastTelaCheia({
  detail,
  colunas,
  linhas,
  divergencias,
  buscaDoItem,
  legenda,
  mensagemVazia,
  statusPorLinha,
  grupo = null,
  filtro,
  contagem,
  onFiltro,
  soComAnalise,
  comAnalise,
  onAlternarAnalise,
  busca,
  onBusca,
  total,
  totalGeral,
  podeEditar,
  erro,
  origem,
  onEstado,
  onFechada,
}: Props) {
  const reduzir = useMediaQuery(CONSULTA_MOVIMENTO_REDUZIDO);
  const largo = useMediaQuery(CONSULTA_TELA_LARGA);
  const raiz = useRef<HTMLDivElement>(null);
  const rolagem = useRef<HTMLDivElement>(null);
  const botaoSair = useRef<HTMLButtonElement>(null);
  const grupoChips = useRef<HTMLDivElement>(null);
  const animacao = useRef<Animation | null>(null);
  const fechando = useRef(false);
  const idBusca = useId();

  const sabeAnimar = typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.animate === 'function';
  const [estado, setEstado] = useState<EstadoTelaCheia>(() => (reduzir || !sabeAnimar ? 'aberta' : 'entrando'));

  // Callbacks do Painel mudam a cada render: os efeitos leem a versao atual por ref.
  const aoEstado = useRef(onEstado);
  aoEstado.current = onEstado;
  const aoFechada = useRef(onFechada);
  aoFechada.current = onFechada;
  useEffect(() => {
    aoEstado.current(estado);
  }, [estado]);

  // ---------- entrada e saida: circulo que cresce a partir do botao (WAAPI: sem variavel CSS nova) ----------
  const centro = useCallback((): { x: string; y: string } => {
    if (!origem) return { x: '50%', y: '50%' };
    return { x: `${origem.left + origem.width / 2}px`, y: `${origem.top + origem.height / 2}px` };
  }, [origem]);

  useLayoutEffect(() => {
    const el = raiz.current;
    if (!el || reduzir || typeof el.animate !== 'function') return undefined;
    const { x, y } = centro();
    const anim = el.animate(
      [{ clipPath: `circle(0px at ${x} ${y})` }, { clipPath: `circle(150vmax at ${x} ${y})` }],
      { duration: DURACAO_ENTRADA_MS, easing: CURVA_CIRCULO },
    );
    if (!anim) {
      setEstado('aberta');
      return undefined;
    }
    animacao.current = anim;
    anim.onfinish = () => setEstado((atual) => (atual === 'entrando' ? 'aberta' : atual));
    return () => {
      anim.onfinish = null;
      anim.cancel();
    };
    // So na montagem: a origem e o movimento reduzido valem para esta abertura.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fechar = useCallback(() => {
    if (fechando.current) return;
    fechando.current = true;
    setEstado('saindo');
    if (document.fullscreenElement) {
      try {
        void document.exitFullscreen().catch(() => {});
      } catch {
        // ja saiu
      }
    }
    const el = raiz.current;
    if (!reduzir && el && typeof el.animate === 'function') {
      animacao.current?.cancel();
      const { x, y } = centro();
      const anim = el.animate(
        [{ clipPath: `circle(150vmax at ${x} ${y})` }, { clipPath: `circle(0px at ${x} ${y})` }],
        { duration: DURACAO_ENTRADA_MS, easing: CURVA_CIRCULO, fill: 'forwards' },
      );
      if (anim) {
        animacao.current = anim;
        anim.onfinish = () => aoFechada.current();
        return;
      }
    }
    aoFechada.current();
  }, [reduzir, centro]);

  // Sair do modo tela cheia do navegador (Esc nativo) fecha o overlay junto; imprimir fecha na hora (o papel sai com a grade normal).
  useEffect(() => {
    const aoMudarFullscreen = () => {
      if (!document.fullscreenElement) fechar();
    };
    const antesDeImprimir = () => {
      fechando.current = true;
      flushSync(() => aoFechada.current());
    };
    document.addEventListener('fullscreenchange', aoMudarFullscreen);
    window.addEventListener('beforeprint', antesDeImprimir);
    return () => {
      document.removeEventListener('fullscreenchange', aoMudarFullscreen);
      window.removeEventListener('beforeprint', antesDeImprimir);
    };
  }, [fechar]);

  // ---------- rolagem do body travada; fullscreen encerrado se o overlay sumir por outro caminho (ex.: abrir um item) ----------
  useEffect(() => {
    const anterior = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = anterior;
      if (document.fullscreenElement) {
        try {
          void document.exitFullscreen().catch(() => {});
        } catch {
          // ja saiu
        }
      }
    };
  }, []);

  // ---------- foco inicial ----------
  useEffect(() => {
    botaoSair.current?.focus({ preventScroll: true });
  }, []);

  // Os chips rolam por dentro do topo (uma linha so): o chip ligado sempre fica a vista (some atras da rolagem se o filtro vier da URL).
  // So na horizontal (scrollIntoView poderia rolar a pagina inteira).
  useEffect(() => {
    const grupo = grupoChips.current;
    const ligado = grupo?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!grupo || !ligado) return;
    const g = grupo.getBoundingClientRect();
    const c = ligado.getBoundingClientRect();
    if (c.left < g.left) grupo.scrollLeft -= g.left - c.left + 8;
    else if (c.right > g.right) grupo.scrollLeft += c.right - g.right + 8;
  }, [filtro]);

  // ---------- escala: a grade reduz em vez de rolar para o lado ----------
  const [larguraUtil, setLarguraUtil] = useState(0);
  useLayoutEffect(() => {
    const el = rolagem.current;
    if (!el) return undefined;
    const medir = () => setLarguraUtil(el.clientWidth);
    medir();
    window.addEventListener('resize', medir);
    const observador = typeof ResizeObserver === 'function' ? new ResizeObserver(medir) : null;
    observador?.observe(el);
    return () => {
      window.removeEventListener('resize', medir);
      observador?.disconnect();
    };
  }, []);
  // Sem FONTE, PREÇO FIXO e o 5º mês de chegada. As larguras das colunas numericas e do Nº sao MEDIDAS (canvas) sobre TODAS as linhas do snapshot:
  // nenhum numero fica cortado e as larguras nao pulam ao trocar chip/filtro/busca. Sem medidor (jsdom) valem as estaticas.
  const baseCompactas = useMemo(
    () => colunasCompactas(colunasDaTelaCheia(colunas), detail.baseDate, { largo }),
    [colunas, detail.baseDate, largo],
  );
  const medidas = useLarguraDasColunas({ refRolagem: rolagem, colunas: baseCompactas, linhas: detail.linhas, temLinhaMontada: linhas.length > 0 });
  const compactas = useMemo(() => aplicarLarguras(baseCompactas, medidas?.porId ?? null), [baseCompactas, medidas]);
  const larguraN = medidas?.larguraN;
  const larguraMinima = larguraMinimaDaGrade(compactas, { largo, larguraN });
  const escala = escalaDaGrade(larguraMinima, larguraUtil);
  // Linha de TOTAL do grupo: soma as linhas COMPLETAS (nao as montadas em lotes) ja filtradas por chip/busca.
  const totalDoGrupo = useMemo(() => (grupo && linhas.length > 0 ? { nome: grupo.nome, linhas } : null), [grupo, linhas]);

  // ---------- cascata das linhas: so ao abrir e ao mudar filtro/busca (nunca por edicao) ----------
  const [cascata, setCascata] = useState<'off' | 'reinicio' | 'on'>(() => (reduzir ? 'off' : 'on'));
  useEffect(() => {
    if (cascata === 'reinicio') {
      // Classe fora, reflow, classe de volta: so assim a animacao CSS recomeca.
      void rolagem.current?.querySelector('tbody')?.offsetWidth;
      setCascata('on');
      return undefined;
    }
    if (cascata === 'on') {
      const t = window.setTimeout(() => setCascata('off'), DURACAO_CASCATA_MS);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [cascata]);
  const termo = useDeferredValue(busca);
  const primeiroRender = useRef(true);
  useEffect(() => {
    if (primeiroRender.current) {
      primeiroRender.current = false;
      return;
    }
    if (!reduzir) setCascata('reinicio');
  }, [filtro, termo, soComAnalise, reduzir]);

  // ---------- montagem em lotes: com o circulo animando, so as primeiras linhas existem; o resto entra por quadro depois do onfinish ----------
  const linhasMontadas = useMontagemEmLotes(linhas, !reduzir && sabeAnimar, estado !== 'aberta');

  // ---------- linha selecionada: a 1a visivel ao abrir; sai do filtro/busca = volta para a 1a visivel (derivado no render, sem efeito) ----------
  // `seq` so cresce por acao do usuario (clique ou seta): so entao a grade desliza e rola.
  const [escolha, setEscolha] = useState<{ linha: number | null; seq: number; rolar: boolean }>({ linha: null, seq: 0, rolar: false });
  const selecionada = selecaoValida(linhas, escolha.linha);
  // A escolha vira a efetiva quando a lista a esconde (filtro/busca): ao limpar o filtro a selecao FICA na que assumiu, nao volta para a antiga.
  // Sem `seq`: filtro nunca anima nem rola por clique/seta (mesmo padrao derivado no render de `useMontagemEmLotes`).
  if (escolha.linha !== null && escolha.linha !== selecionada) setEscolha((a) => ({ ...a, linha: selecionada }));
  const rotulosResumo = useMemo(() => rotulosDoResumo(detail.baseDate), [detail.baseDate]);
  const aoSelecionar = useCallback((linha: number) => setEscolha((a) => ({ linha, seq: a.seq + 1, rolar: false })), []);
  const anuncio = useMemo(() => {
    if (selecionada === null) return '';
    const posicao = linhas.findIndex((l) => l.linha === selecionada);
    const alvo = linhas[posicao];
    return alvo ? textoDoAnuncio(alvo, posicao + 1, resumoDaLinha(alvo)) : '';
  }, [linhas, selecionada]);
  // Tecla segurada troca a selecao dezenas de vezes por segundo: o leitor de tela so recebe o texto ATRASO_ANUNCIO_MS depois da ultima troca;
  // a troca isolada (sem outra nos ultimos ATRASO_ANUNCIO_MS) e anunciada na hora.
  const [anunciado, setAnunciado] = useState(anuncio);
  const ultimaTroca = useRef<number | null>(null);
  useEffect(() => {
    const agora = Date.now();
    const desde = ultimaTroca.current === null ? Infinity : agora - ultimaTroca.current;
    ultimaTroca.current = agora;
    if (desde >= ATRASO_ANUNCIO_MS) {
      setAnunciado(anuncio);
      return undefined;
    }
    const t = window.setTimeout(() => setAnunciado(anuncio), ATRASO_ANUNCIO_MS);
    return () => window.clearTimeout(t);
  }, [anuncio]);

  // ---------- pilula "Todas as N colunas na tela" ----------
  const [pilula, setPilula] = useState(false);
  useEffect(() => {
    if (reduzir) return undefined;
    let fim: number | undefined;
    const inicio = window.setTimeout(() => {
      setPilula(true);
      fim = window.setTimeout(() => setPilula(false), DURACAO_PILULA_MS);
    }, ATRASO_PILULA_MS);
    return () => {
      window.clearTimeout(inicio);
      if (fim !== undefined) window.clearTimeout(fim);
    };
  }, [reduzir]);

  // ---------- teclado: Esc fecha (salvo balao/campo tratando o proprio Esc); Tab fica dentro do overlay ----------
  const aoTeclar = (e: KeyboardEvent<HTMLDivElement>) => {
    const el = raiz.current;
    if (!el) return;
    if (e.key === 'Escape') {
      // Os editaveis ja tratam o proprio Esc (preventDefault); com balao/menu aberto o 1o Esc fecha so ele.
      if (e.defaultPrevented || el.querySelector('[aria-expanded="true"]')) return;
      e.preventDefault();
      fechar();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      // Setas movem a selecao, salvo em campo de texto/lista (cursor, valor) ou com balao/menu aberto, ou com modificador.
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || el.querySelector('[aria-expanded="true"]')) return;
      if ((e.target as Element).closest?.('input, textarea, select, [contenteditable="true"]')) return;
      e.preventDefault();
      const proxima = proximaSelecao(linhasMontadas, selecionada, e.key === 'ArrowDown' ? 1 : -1);
      if (proxima !== null && proxima !== selecionada) setEscolha((a) => ({ linha: proxima, seq: a.seq + 1, rolar: true }));
      return;
    }
    if (e.key !== 'Tab') return;
    const lista = Array.from(el.querySelectorAll<HTMLElement>(FOCAVEIS));
    const primeiro = lista[0];
    const ultimo = lista[lista.length - 1];
    if (!primeiro || !ultimo) return;
    if (!e.shiftKey && document.activeElement === ultimo) {
      e.preventDefault();
      primeiro.focus();
    } else if (e.shiftKey && document.activeElement === primeiro) {
      e.preventDefault();
      ultimo.focus();
    }
  };

  return (
    <div
      ref={raiz}
      className={`fctc fctc--${estado}`}
      role="dialog"
      aria-modal="true"
      aria-label="Forecast em tela cheia"
      tabIndex={-1}
      onKeyDown={aoTeclar}
    >
      <div className="fctc__topo">
        <div className="fctc__titulo">
          <strong>Forecast</strong>
          <span>Quinzena {detail.label}</span>
        </div>
        <div ref={grupoChips} className="fc-filtros fc-filtros--chips" role="group" aria-label="Filtros">
          {FILTROS.map((f) => (
            <button key={f.id} type="button" className="fc-filtro" aria-pressed={filtro === f.id} onClick={() => onFiltro(f.id)}>
              {f.rotulo(detail.baseDate)} <span className="fc-filtro__conta">{contagem[f.id]}</span>
            </button>
          ))}
        </div>
        <ForecastChaveAnalise ligado={soComAnalise} contagem={comAnalise} onAlternar={onAlternarAnalise} />
        <div className="fc-busca">
          <label className="sr-only" htmlFor={idBusca}>
            Buscar produto, código, fonte ou grupo
          </label>
          <Icon name="search" size={16} />
          <input
            id={idBusca}
            className="input"
            type="search"
            placeholder="Produto, código, fonte ou grupo"
            value={busca}
            onChange={(e) => onBusca(e.target.value)}
          />
        </div>
        {grupo && <ForecastEtiquetaGrupo nome={grupo.nome} n={total} />}
        <button ref={botaoSair} type="button" className="fctc__sair" aria-label="Sair da tela cheia" aria-keyshortcuts="Escape" onClick={fechar}>
          <Icon name="sair-tela-cheia" size={16} />
          <span className="fctc__sair-txt">Sair da tela cheia</span> <kbd aria-hidden="true">Esc</kbd>
        </button>
        {mostraEscala(escala) && (
          <span className="fctc__escala" title="A tela é menor que a grade: ela reduz em vez de rolar para o lado">
            {textoDaEscala(escala)}
          </span>
        )}
        {!grupo && (
          <span className="fc-legenda__total">
            {total} de {totalGeral} produtos
          </span>
        )}
      </div>
      <div className="fctc__corpo">
        {erro && (
          <p className="fcad-aviso fcae-retorno fcae-retorno--erro" role="alert">
            {erro}
          </p>
        )}
        <ForecastGrid
          densidade="compacta"
          rotuloRegiao="Grade do Forecast em tela cheia"
          colunas={compactas}
          linhas={linhasMontadas}
          divergencias={divergencias}
          buscaDoItem={buscaDoItem}
          legenda={legenda}
          mensagemVazia={mensagemVazia}
          statusPorLinha={statusPorLinha}
          escala={escala}
          larguraTabela={escala < 1 ? larguraMinima : null}
          larguraItem={larguraItemCompacta(largo)}
          larguraN={larguraN}
          totalDoGrupo={totalDoGrupo}
          refRolagem={rolagem}
          animarLinhas={cascata === 'on'}
          selecao={{
            linha: selecionada,
            seq: escolha.seq,
            rolar: escolha.rolar,
            animar: !reduzir && sabeAnimar,
            rotulos: rotulosResumo,
            onSelecionar: aoSelecionar,
          }}
        />
      </div>
      <p className="sr-only" aria-live="polite">
        {anunciado}
      </p>
      {/* Busca por grupo (o aria-modal esconde a regiao do Painel): sempre montada, vazia sem grupo. */}
      <p className="sr-only" aria-live="polite">
        {grupo ? textoDaEtiqueta(grupo.nome, total) : ''}
      </p>
      <div className="fctc__rodape">
        {STATUS_ORDEM.map((s) => (
          <span key={s}>
            <i className={`fc-legenda__marca fc-status--${s}`} aria-hidden="true" />
            {STATUS_ROTULO[s]}
          </span>
        ))}
        {podeEditar && (
          <span className="fctc__nota">
            Editáveis: <b>ANÁLISE FORECAST</b> e <b>OBS.</b> · as demais colunas seguem só leitura
          </span>
        )}
      </div>
      {pilula && (
        <div className="fctc-pilula" aria-hidden="true">
          <Icon name="table" size={16} />
          <span>{`Todas as ${compactas.length + 2} colunas na tela, sem rolar para o lado`}</span>
        </div>
      )}
    </div>
  );
}
