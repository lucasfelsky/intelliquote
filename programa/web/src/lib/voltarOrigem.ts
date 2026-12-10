import { useLocation } from 'react-router-dom';

export const ROTA_PADRAO_VOLTAR = '/cotacoes';

const LIMITE_FROM = 2000;

export interface OrigemState {
  from: string;
}

/** Monta o state que a tela de origem entrega ao detalhe: `pathname + search`. */
export function origemDe(loc: { pathname: string; search?: string }): OrigemState {
  return { from: `${loc.pathname}${loc.search ?? ''}` };
}

/** Caminho interno seguro: começa com "/", sem "//", sem "\", sem controle, fora de /login. */
function caminhoInternoValido(valor: unknown): valor is string {
  if (typeof valor !== 'string') return false;
  if (valor.length === 0 || valor.length > LIMITE_FROM) return false;
  if (!valor.startsWith('/') || valor.startsWith('//')) return false;
  if (valor.includes('\\')) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(valor)) return false;
  if (valor === '/login' || /^\/login([/?#]|$)/.test(valor)) return false;
  return true;
}

/** Destino do botão "Voltar": `state.from` validado, senão o fallback. Nunca usa navigate(-1). */
export function destinoDeVolta(state: unknown, fallback: string = ROTA_PADRAO_VOLTAR): string {
  if (state && typeof state === 'object') {
    const from = (state as { from?: unknown }).from;
    if (caminhoInternoValido(from)) return from;
  }
  return fallback;
}

/** `state` pronto para `<Link state>` / `navigate(..., { state })` a partir da rota atual. */
export function useOrigemAtual(): OrigemState {
  const { pathname, search } = useLocation();
  return origemDe({ pathname, search });
}
