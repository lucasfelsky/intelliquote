// Linha de TOTAL do grupo (funcoes puras, sem React). So as colunas com `aditiva` somam; as demais ficam em branco.
import type { ForecastLinha } from '@/services/forecast';
import type { ColunaPainel } from './forecastPainel';

const valorFinito = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Soma da coluna aditiva nas linhas dadas; valor nulo ou nao finito vale 0. Coluna nao aditiva: nulo. */
export function somaDaColuna(coluna: Pick<ColunaPainel, 'aditiva'>, linhas: readonly ForecastLinha[]): number | null {
  const aditiva = coluna.aditiva;
  if (!aditiva) return null;
  return linhas.reduce((soma, linha) => soma + valorFinito(aditiva.valor(linha)), 0);
}

/** Texto do total de cada coluna, no formato da propria celula; coluna nao aditiva = ''. */
export function celulasDoTotal(colunas: readonly ColunaPainel[], linhas: readonly ForecastLinha[]): string[] {
  return colunas.map((coluna) => {
    const soma = somaDaColuna(coluna, linhas);
    return soma === null || !coluna.aditiva ? '' : coluna.aditiva.formato(soma);
  });
}

/**
 * Textos que servem de cota superior do total (medicao de largura): para cada grupo (todas as linhas com aquele
 * `grupo.id`), `formato(soma dos positivos)` e, so se o grupo tem algum valor negativo, `formato(-soma dos negativos)`
 * (a medicao usa o mais largo dos dois). Todo subconjunto filtrado tem soma entre -negativos e +positivos: nenhum texto o excede,
 * e coluna que nunca e negativa nao ganha o "-" (nao infla a largura). Coluna nao aditiva ou sem grupo: [].
 */
export function limiteDoTotal(coluna: Pick<ColunaPainel, 'aditiva'>, linhas: readonly ForecastLinha[]): string[] {
  const aditiva = coluna.aditiva;
  if (!aditiva) return [];
  const somas = new Map<number, { positivos: number; negativos: number; temNegativo: boolean }>();
  for (const linha of linhas) {
    const id = linha.grupo?.id;
    if (id === undefined) continue;
    const valor = valorFinito(aditiva.valor(linha));
    const atual = somas.get(id) ?? { positivos: 0, negativos: 0, temNegativo: false };
    if (valor > 0) atual.positivos += valor;
    else if (valor < 0) {
      atual.negativos += -valor;
      atual.temNegativo = true;
    }
    somas.set(id, atual);
  }
  return [...somas.values()].flatMap((s) => {
    const textos = [aditiva.formato(s.positivos)];
    if (s.temNegativo) textos.push(aditiva.formato(-s.negativos));
    // devolve os dois candidatos: quem mede (em px) fica com o mais largo
    return textos;
  });
}

/** "3 itens do grupo" / "1 item do grupo". */
export function textoItensDoGrupo(n: number): string {
  return `${n} ${n === 1 ? 'item' : 'itens'} do grupo`;
}
