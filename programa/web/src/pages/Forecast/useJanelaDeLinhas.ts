import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import {
  ALTURA_ESTIMADA,
  calcularJanela,
  CONSULTA_SEM_JANELA,
  JANELA_VIRTUAL_LIGADA,
  LINHAS_PRIMEIRO_RENDER,
  SOBRA_LINHAS,
  trechosDaJanela,
  type Trecho,
} from './forecastJanela';
import { useMediaQuery } from './useMediaQuery';

/**
 * Impressao em andamento. O ouvinte fica no MODULO (registrado antes de qualquer componente): a tela cheia fecha no `beforeprint` e a grade
 * da pagina monta dentro desse mesmo evento, tarde demais para assinar o `beforeprint` (ouvintes adicionados durante o despacho nao rodam).
 */
let imprimindoAgora = false;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeprint', () => {
    imprimindoAgora = true;
  });
  window.addEventListener('afterprint', () => {
    imprimindoAgora = false;
  });
}

interface Estado {
  inicio: number;
  fim: number;
  /** Altura de uma linha em px visuais (medida; antes da 1a medida, a estimativa vezes a escala). */
  passo: number;
  /** Sem medida (jsdom, `display: none`, `clientHeight` 0): tudo montado. */
  semMedida: boolean;
  /** Ja houve uma medida real do passo. */
  medido: boolean;
}

interface Entrada {
  /** Regiao rolavel (`.fc-scroll`) da grade. */
  refRolagem: RefObject<HTMLDivElement>;
  total: number;
  densidade: 'normal' | 'compacta';
  /** Fator de `zoom` da grade compacta (1 = sem reducao). */
  escala: number;
  /** `linha.linha` de cada linha, na ordem da lista. */
  chaves: number[];
  /** Retorno do item: `linha.linha` que recebe rolagem e foco ao montar (nulo/ausente = nenhuma). */
  focarLinha?: number | null;
}

export interface JanelaDeLinhas {
  /** Janela ligada e com medida (ha espacadoras possiveis); falso = tudo montado. */
  janelada: boolean;
  trechos: Trecho[];
  /** Altura de uma linha em px CSS (dentro do `zoom`) para as espacadoras. */
  passoCss: number;
}

function arredondar(v: number): number {
  return Math.round(v * 64) / 64;
}

/** Altura do cabecalho e passo (px visuais) entre linhas montadas contiguas e sem a cascata (que desloca com `translateY`). */
function medirGrade(el: HTMLElement): { cabecalho: number; passo: number | null } {
  const cabecalho = el.querySelector('thead')?.getBoundingClientRect().height ?? 0;
  const primeira = el.querySelector<HTMLElement>('tbody > tr.fc-row:not(.fctc-linha)');
  if (!primeira) return { cabecalho, passo: null };
  let ultima = primeira;
  let passos = 0;
  for (let prox = primeira.nextElementSibling; prox && prox.matches('tr.fc-row:not(.fctc-linha)'); prox = prox.nextElementSibling) {
    ultima = prox as HTMLElement;
    passos += 1;
  }
  if (passos < 1) return { cabecalho, passo: null };
  const passo = (ultima.getBoundingClientRect().top - primeira.getBoundingClientRect().top) / passos;
  return { cabecalho, passo: passo > 0 ? arredondar(passo) : null };
}

/**
 * Janela virtual de linhas da grade: mede o scroller (`scrollTop`, `clientHeight`, altura da linha) e devolve os trechos a montar.
 * Sem medida (jsdom) ou desligada (`JANELA_VIRTUAL_LIGADA`, faixa estreita, impressao) tudo fica montado. A linha com foco fica montada
 * mesmo fora da janela (o campo de edicao grava no `blur`; desmontar descartaria a edicao).
 */
export function useJanelaDeLinhas({ refRolagem, total, densidade, escala, chaves, focarLinha = null }: Entrada): JanelaDeLinhas {
  const estreita = useMediaQuery(CONSULTA_SEM_JANELA);
  const [imprimindo, setImprimindo] = useState(() => imprimindoAgora);
  const ativa = JANELA_VIRTUAL_LIGADA && !estreita && !imprimindo;

  const estimativa = ALTURA_ESTIMADA[densidade] * escala;
  const [estado, setEstado] = useState<Estado>(() => ({
    inicio: 0,
    fim: Math.min(total, LINHAS_PRIMEIRO_RENDER),
    passo: estimativa,
    semMedida: false,
    medido: false,
  }));
  const [fixadaLinha, setFixadaLinha] = useState<number | null>(null);

  const medidas = useRef({ cabecalho: 0, passo: 0, ok: false });
  const dados = useRef({ total, estimativa });
  dados.current = { total, estimativa };

  const aplicar = useCallback((novo: Estado) => {
    setEstado((atual) =>
      atual.inicio === novo.inicio &&
      atual.fim === novo.fim &&
      atual.passo === novo.passo &&
      atual.semMedida === novo.semMedida &&
      atual.medido === novo.medido
        ? atual
        : novo,
    );
  }, []);

  const calcular = useCallback(
    (remedir: boolean) => {
      const el = refRolagem.current;
      if (!el) return;
      const alturaVisivel = el.clientHeight;
      const { total: n, estimativa: est } = dados.current;
      if (alturaVisivel <= 0) {
        aplicar({ inicio: 0, fim: n, passo: est, semMedida: true, medido: false });
        return;
      }
      const m = medidas.current;
      if (remedir || !m.ok) {
        const lido = medirGrade(el);
        m.cabecalho = lido.cabecalho;
        if (lido.passo !== null) {
          m.passo = lido.passo;
          m.ok = true;
        }
      }
      const passo = m.ok ? m.passo : est;
      const j = calcularJanela({ scrollTop: el.scrollTop, alturaVisivel, alturaCabecalho: m.cabecalho, passo, total: n, sobra: SOBRA_LINHAS, fixada: null });
      aplicar({ inicio: j.inicio, fim: j.fim, passo, semMedida: false, medido: m.ok });
    },
    [refRolagem, aplicar],
  );
  const calcularRef = useRef(calcular);
  useLayoutEffect(() => {
    calcularRef.current = calcular;
  });

  // Densidade ou escala novas invalidam o passo medido; total novo (filtro, busca, lotes) recalcula a janela.
  useLayoutEffect(() => {
    medidas.current.ok = false;
  }, [densidade, escala]);
  useLayoutEffect(() => {
    if (!ativa) return;
    calcularRef.current(true);
  }, [ativa, total, densidade, escala]);

  // Rolagem (1 recalculo por quadro), tamanho do scroller (sidebar, tela cheia, janela) e foco (linha fixada).
  useEffect(() => {
    const el = refRolagem.current;
    if (!ativa || !el) return undefined;
    let quadro = 0;
    const aoRolar = () => {
      if (quadro) return;
      quadro = window.requestAnimationFrame(() => {
        quadro = 0;
        calcularRef.current(false);
      });
    };
    const aoFocar = (e: FocusEvent) => {
      const linha = (e.target as Element | null)?.closest?.('tr.fc-row')?.getAttribute('data-linha');
      if (linha) setFixadaLinha((atual) => (atual === Number(linha) ? atual : Number(linha)));
    };
    el.addEventListener('scroll', aoRolar, { passive: true });
    el.addEventListener('focusin', aoFocar);
    const observador = typeof ResizeObserver === 'function' ? new ResizeObserver(() => calcularRef.current(true)) : null;
    observador?.observe(el);
    return () => {
      if (quadro) window.cancelAnimationFrame(quadro);
      el.removeEventListener('scroll', aoRolar);
      el.removeEventListener('focusin', aoFocar);
      observador?.disconnect();
    };
  }, [ativa, refRolagem]);

  // Impressao: tudo montado de forma sincrona antes do papel; volta a janela depois.
  useEffect(() => {
    const antes = () => flushSync(() => setImprimindo(true));
    const depois = () => setImprimindo(false);
    window.addEventListener('beforeprint', antes);
    window.addEventListener('afterprint', depois);
    return () => {
      window.removeEventListener('beforeprint', antes);
      window.removeEventListener('afterprint', depois);
    };
  }, []);

  const indicePorChave = useMemo(() => new Map(chaves.map((c, i) => [c, i])), [chaves]);
  const fixada = fixadaLinha === null ? null : (indicePorChave.get(fixadaLinha) ?? null);

  const tudo = !ativa || estado.semMedida;
  const trechos = useMemo<Trecho[]>(() => {
    if (total <= 0) return [];
    if (tudo) return [{ tipo: 'linhas', de: 0, ate: total }];
    return trechosDaJanela(estado.inicio, estado.fim, total, fixada);
  }, [tudo, total, estado.inicio, estado.fim, fixada]);

  // Foco inicial (retorno da pagina do item): rola ate a linha (centralizada) e foca o link dela. Em duas fases porque a linha so existe
  // depois de a janela chegar nela: 'rolar' (layout, antes de pintar) e 'focar' (efeito, com a linha ja montada).
  const pendente = useRef<number | null>(focarLinha);
  const fase = useRef<'rolar' | 'focar'>('rolar');
  const tentativas = useRef(0);
  useLayoutEffect(() => {
    if (pendente.current === null || fase.current !== 'rolar') return;
    const idx = chaves.indexOf(pendente.current);
    if (idx < 0) {
      pendente.current = null;
      return;
    }
    const tudoMontado = tudo || (estado.inicio === 0 && estado.fim >= total);
    if (tudoMontado) {
      fase.current = 'focar';
      return;
    }
    const el = refRolagem.current;
    if (!el || !estado.medido) return;
    const { cabecalho, passo } = medidas.current;
    el.scrollTop = Math.max(0, cabecalho + idx * passo - (el.clientHeight - cabecalho) / 2);
    fase.current = 'focar';
    calcularRef.current(false);
  });
  useEffect(() => {
    if (pendente.current === null || fase.current !== 'focar') return;
    const el = refRolagem.current;
    const alvo = pendente.current;
    const link = el ? Array.from(el.querySelectorAll<HTMLAnchorElement>('a.fc-item')).find((a) => a.pathname === `/forecast/item/${alvo}`) : undefined;
    if (!link) {
      tentativas.current += 1;
      if (tentativas.current > 5) {
        // Sem o link (nao deveria acontecer): o foco nao fica perdido no body, vai a regiao da grade (mesmo fallback do Painel).
        pendente.current = null;
        el?.focus({ preventScroll: true });
      }
      return;
    }
    pendente.current = null;
    if (tudo) link.focus();
    else link.focus({ preventScroll: true });
  });

  return { janelada: !tudo, trechos, passoCss: estado.passo / escala };
}

/** Estilo inline do scroller quando a janela esta ligada: o scroll anchoring do Chrome nao pode "corrigir" o `scrollTop` quando a espacadora de cima muda. */
export const ESTILO_SCROLL_JANELADO = { overflowAnchor: 'none' } as const;
