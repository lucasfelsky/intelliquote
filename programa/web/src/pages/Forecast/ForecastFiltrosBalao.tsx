import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Icon } from '@/components/icons';

interface Props {
  /** Quantos filtros estao ligados (o botao mostra o numero quando maior que 0). */
  ativos: number;
  /** Nome acessivel do botao e do grupo do balao (ex.: "Filtros avançados"). */
  rotulo: string;
  testId: string;
  /** Modificador de classe do container (ex.: o balao do relatorio abre alinhado a esquerda). */
  classe?: string;
  children: ReactNode;
}

/**
 * Casca do botao "Filtros" com balao (Painel e Relatorio de compras). Diferente do InfoPopover, o balao tem conteudo
 * interativo: fica no lugar (sem portal) e fecha com Esc (devolvendo o foco ao botao), clique fora ou quando o foco sai dele.
 */
export default function ForecastFiltrosBalao({ ativos, rotulo, testId, classe, children }: Props) {
  const idPainel = useId();
  const [aberto, setAberto] = useState(false);
  const raiz = useRef<HTMLDivElement>(null);
  const botao = useRef<HTMLButtonElement>(null);
  // O painel tem tabIndex -1: clicar no padding/titulo leva o foco para ele (e nao para o body), entao Esc e Tab para fora continuam fechando.
  // Clicar num <label> (nao focavel) tira o foco do botao SEM destino: sem esta marca o balao fecharia no mousedown e o clique se perderia.
  const ponteiroDentro = useRef(false);

  useEffect(() => {
    if (!aberto) return undefined;
    const aoApontar = (e: Event) => {
      if (raiz.current && e.target instanceof Node && !raiz.current.contains(e.target)) setAberto(false);
    };
    document.addEventListener('pointerdown', aoApontar);
    return () => document.removeEventListener('pointerdown', aoApontar);
  }, [aberto]);

  const aoPerderFoco = (e: FocusEvent<HTMLDivElement>) => {
    if (ponteiroDentro.current) return;
    if (!e.relatedTarget || !raiz.current?.contains(e.relatedTarget as Node)) setAberto(false);
  };
  const aoApontarDentro = () => {
    ponteiroDentro.current = true;
    // pointerup OU pointercancel (toque que vira rolagem do painel nao dispara pointerup) zera a marca; o AbortController remove os dois
    const ctl = new AbortController();
    const soltar = () => {
      ponteiroDentro.current = false;
      ctl.abort();
    };
    document.addEventListener('pointerup', soltar, { signal: ctl.signal });
    document.addEventListener('pointercancel', soltar, { signal: ctl.signal });
  };
  const aoTeclar = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && aberto) {
      e.stopPropagation();
      setAberto(false);
      botao.current?.focus();
    }
  };

  return (
    <div ref={raiz} className={classe ? `fc-filtros-menu ${classe}` : 'fc-filtros-menu'} onBlur={aoPerderFoco} onKeyDown={aoTeclar} onPointerDown={aoApontarDentro}>
      <button
        ref={botao}
        type="button"
        className="fc-filtros-menu__botao"
        aria-expanded={aberto}
        aria-controls={aberto ? idPainel : undefined}
        aria-label={ativos > 0 ? `${rotulo}: ${ativos} ${ativos === 1 ? 'ligado' : 'ligados'}` : rotulo}
        data-testid={testId}
        onClick={() => setAberto((a) => !a)}
      >
        <Icon name="filter" size={16} />
        <span className="fc-filtros-menu__txt">Filtros</span>
        {ativos > 0 && (
          <span className="fc-filtro__conta fc-filtros-menu__conta" aria-hidden="true">
            {ativos}
          </span>
        )}
      </button>
      {aberto && (
        <div id={idPainel} className="fc-filtros-menu__painel" role="group" aria-label={rotulo} tabIndex={-1}>
          {children}
        </div>
      )}
    </div>
  );
}
