import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '@/components/icons';

export interface AcaoMenu {
  id: string;
  rotulo: string;
  /** Tooltip nativo do item (repete o texto que o botao avulso tinha). */
  titulo?: string;
  /** Acao destrutiva: vem depois de um divisor e em vermelho. */
  perigo?: boolean;
  /** Item desabilitado: continua focavel (aria-disabled), mas escolher nao faz nada e o menu segue aberto. */
  desabilitado?: boolean;
  /** Motivo anunciado pelo leitor de tela quando o item esta desabilitado (aria-describedby). */
  motivo?: string;
  aoEscolher: () => void | Promise<void>;
}

interface Props {
  /** aria-label do botao e do menu; deve COMECAR pelo texto visivel ("Ações"). */
  rotuloAcessivel: string;
  acoes: AcaoMenu[];
}

const MARGEM = 8;
const FOLGA = 4;

/**
 * Menu "Ações" de uma linha da tabela (substitui os botoes de texto lado a lado). Botao com `aria-haspopup="menu"`
 * e menu `role="menu"` em portal no `document.body`, `position: fixed` (a tabela tem overflow e cortaria um menu
 * absoluto). Abre para baixo alinhado a direita do botao e, sem espaco (ultima linha), para cima; acompanha a rolagem.
 * Teclado: Enter/Espaco abrem e focam o 1o item; seta para baixo/cima no botao abre no 1o/ultimo; setas navegam com volta;
 * Home/End; Esc fecha e devolve o foco ao botao; Tab fecha (o menu esta no fim do body, o Tab nativo levaria o foco para fora).
 * Item desabilitado usa `aria-disabled` (nao `disabled`) para seguir focavel e o leitor de tela anunciar o motivo.
 * Excecao tecnica ao "sem estilo inline": a coordenada dinamica e aplicada por `ref.style.left/top` no efeito de layout.
 */
export function RespostaAcoesMenu({ rotuloAcessivel, acoes }: Props) {
  const idMenu = useId();
  const [aberto, setAberto] = useState(false);
  // Qual item recebe o foco ao abrir: o 1o (padrao) ou o ultimo (seta para cima no botao).
  const [focoInicial, setFocoInicial] = useState<'primeiro' | 'ultimo'>('primeiro');
  const botao = useRef<HTMLButtonElement | null>(null);
  const menu = useRef<HTMLDivElement | null>(null);

  const itensDoMenu = useCallback(
    () => Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []),
    [],
  );

  const focar = (indice: number) => {
    const itens = itensDoMenu();
    if (itens.length === 0) return;
    itens[((indice % itens.length) + itens.length) % itens.length]?.focus();
  };

  const fecharDevolvendoFoco = () => {
    setAberto(false);
    botao.current?.focus();
  };

  const reposicionar = useCallback(() => {
    const b = botao.current?.getBoundingClientRect();
    const el = menu.current;
    if (!b || !el) return;
    const m = el.getBoundingClientRect();
    const left = Math.max(MARGEM, Math.min(b.right - m.width, window.innerWidth - m.width - MARGEM));
    let top = b.bottom + FOLGA;
    if (top + m.height > window.innerHeight - MARGEM) {
      top =
        b.top - m.height - FOLGA >= MARGEM
          ? b.top - m.height - FOLGA
          : Math.max(MARGEM, Math.min(top, window.innerHeight - m.height - MARGEM));
    }
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }, []);

  // Antes da pintura (sem flash): mede botao e menu, posiciona e acompanha a rolagem (captura pega a do .table-wrapper) e o resize.
  useLayoutEffect(() => {
    if (!aberto) return undefined;
    reposicionar();
    window.addEventListener('scroll', reposicionar, true);
    window.addEventListener('resize', reposicionar);
    return () => {
      window.removeEventListener('scroll', reposicionar, true);
      window.removeEventListener('resize', reposicionar);
    };
  }, [aberto, reposicionar]);

  // Ao abrir, o foco vai para o 1o (ou ultimo) item.
  useEffect(() => {
    if (!aberto) return;
    const itens = itensDoMenu();
    itens[focoInicial === 'ultimo' ? itens.length - 1 : 0]?.focus();
  }, [aberto, focoInicial, itensDoMenu]);

  // Clique fora fecha (o foco fica onde o usuario clicou). Dois refs: o menu esta em portal, fora do DOM do botao.
  useEffect(() => {
    if (!aberto) return undefined;
    const aoPressionar = (e: MouseEvent) => {
      const alvo = e.target as Node | null;
      if (alvo && (botao.current?.contains(alvo) || menu.current?.contains(alvo))) return;
      setAberto(false);
    };
    document.addEventListener('mousedown', aoPressionar);
    return () => document.removeEventListener('mousedown', aoPressionar);
  }, [aberto]);

  const aoTeclarBotao = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setFocoInicial(e.key === 'ArrowUp' ? 'ultimo' : 'primeiro');
      setAberto(true);
    }
  };

  const aoTeclarMenu = (e: KeyboardEvent<HTMLDivElement>) => {
    const atual = itensDoMenu().findIndex((el) => el === document.activeElement);
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        focar(atual + 1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        focar(atual - 1);
        break;
      case 'Home':
        e.preventDefault();
        focar(0);
        break;
      case 'End':
        e.preventDefault();
        focar(-1);
        break;
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        fecharDevolvendoFoco();
        break;
      case 'Tab':
        e.preventDefault();
        fecharDevolvendoFoco();
        break;
      default:
    }
  };

  const escolher = (acao: AcaoMenu) => {
    // aria-disabled nao impede o clique: o proprio handler checa o bloqueio.
    if (acao.desabilitado) return;
    // O foco volta ao botao ANTES da acao: o <dialog> aberto por ela guarda o botao como origem e o devolve ao fechar.
    setAberto(false);
    botao.current?.focus();
    void acao.aoEscolher();
  };

  return (
    <>
      <button
        ref={botao}
        type="button"
        className="ghost-button ghost-button--sm respostas-tab__acoes-botao"
        aria-label={rotuloAcessivel}
        aria-haspopup="menu"
        aria-expanded={aberto}
        aria-controls={aberto ? idMenu : undefined}
        onClick={() => {
          setFocoInicial('primeiro');
          setAberto((v) => !v);
        }}
        onKeyDown={aoTeclarBotao}
      >
        <Icon name="ellipsis" size={16} />
        Ações
      </button>
      {aberto &&
        createPortal(
          <div ref={menu} id={idMenu} role="menu" aria-label={rotuloAcessivel} className="respostas-tab__menu" onKeyDown={aoTeclarMenu}>
            {acoes.map((acao) => {
              const idMotivo = `${idMenu}-motivo-${acao.id}`;
              const comMotivo = Boolean(acao.desabilitado && acao.motivo);
              return (
                <div key={acao.id} role="none">
                  {acao.perigo && <div role="separator" className="respostas-tab__menu-divisor" />}
                  <button
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    className={acao.perigo ? 'respostas-tab__menu-item respostas-tab__menu-item--perigo' : 'respostas-tab__menu-item'}
                    title={acao.titulo}
                    aria-disabled={acao.desabilitado ? 'true' : undefined}
                    aria-describedby={comMotivo ? idMotivo : undefined}
                    onClick={() => escolher(acao)}
                  >
                    {acao.rotulo}
                  </button>
                  {comMotivo && (
                    <span id={idMotivo} hidden>
                      {acao.motivo}
                    </span>
                  )}
                </div>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}
