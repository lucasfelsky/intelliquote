// Busca por grupo de equivalencia do Forecast (funcoes puras, sem React).
// O termo da busca que casa com o nome de EXATAMENTE UM grupo vira "busca por grupo": a grade mostra so os itens do grupo.
import type { ForecastLinha } from '@/services/forecast';
import { casaBusca, normalizarBusca } from './forecastPainel';

/** Menos caracteres que isto nunca vira busca por grupo (evita casar "a" com tudo). */
export const MIN_CARACTERES_GRUPO = 2;

export interface GrupoDaBusca {
  id: number;
  nome: string;
}

/**
 * Grupo que o termo identifica: o termo (normalizado, >= 2 caracteres) esta contido no nome de exatamente UM grupo
 * distinto (por `grupo.id`) entre as linhas dadas. Zero ou mais de um grupo: nulo (busca normal).
 * Linhas sem `grupo` (avulsas ou backend antigo) nao entram.
 */
export function grupoDaBusca(linhas: readonly ForecastLinha[], termo: string): GrupoDaBusca | null {
  const alvo = normalizarBusca(termo);
  if (alvo.length < MIN_CARACTERES_GRUPO) return null;
  const achados = new Map<number, string>();
  const jaVistos = new Set<number>();
  for (const linha of linhas) {
    const grupo = linha.grupo;
    if (!grupo || jaVistos.has(grupo.id)) continue;
    jaVistos.add(grupo.id);
    if (normalizarBusca(grupo.nome).includes(alvo)) {
      achados.set(grupo.id, grupo.nome);
      if (achados.size > 1) return null;
    }
  }
  const [primeiro] = [...achados.entries()];
  return primeiro ? { id: primeiro[0], nome: primeiro[1] } : null;
}

/** Com grupo ativo casa so quem e do grupo (prevalece sobre item/codigo/fonte); sem grupo vale `casaBusca`. */
export function casaBuscaOuGrupo(linha: ForecastLinha, termo: string, grupo: GrupoDaBusca | null): boolean {
  if (grupo) return linha.grupo?.id === grupo.id;
  return casaBusca(linha, termo);
}

/** Texto da etiqueta (`title` e anuncio): "Grupo X · 3 itens" / "Grupo X · 1 item". */
export function textoDaEtiqueta(nome: string, n: number): string {
  return `Grupo ${nome} · ${n} ${n === 1 ? 'item' : 'itens'}`;
}
