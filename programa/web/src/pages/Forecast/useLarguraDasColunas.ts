import { useLayoutEffect, useState, type RefObject } from 'react';
import type { ForecastLinha } from '@/services/forecast';
import type { ColunaPainel } from './forecastPainel';
import { criarMedidorCanvas, medirLarguras, type LargurasMedidas, type Medidor } from './forecastLarguraColunas';

interface Opcoes {
  /** Regiao rolavel da grade: a familia e o peso de fonte vem da PRIMEIRA celula numerica montada dentro dela (e do cabecalho). */
  refRolagem: RefObject<HTMLElement | null>;
  /** Colunas na largura estatica (identidade estavel: memoize; trocar refaz a medicao). */
  colunas: readonly ColunaPainel[];
  /** TODAS as linhas do snapshot: a largura nao muda ao trocar chip/filtro/busca. */
  linhas: readonly ForecastLinha[];
  /** Injecao em teste; o padrao mede por canvas. */
  criarMedidor?: (fontFamily: string) => Medidor | null;
  /**
   * Ha alguma linha montada na grade (ex.: `linhas visiveis > 0`). Sem celula numerica montada nao ha fonte real para medir: a medida
   * NAO e gravada (larguras estaticas) e, quando uma linha aparecer (limpar filtro/busca), esta flag muda e a medicao refaz.
   */
  temLinhaMontada?: boolean;
}

function iguais(a: LargurasMedidas | null, b: LargurasMedidas | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.larguraN !== b.larguraN) return false;
  const ids = Object.keys(a.porId);
  return ids.length === Object.keys(b.porId).length && ids.every((id) => a.porId[id] === b.porId[id]);
}

/**
 * Larguras medidas das colunas numericas e do Nº da tela cheia. Mede ao montar e ao trocar colunas/linhas (nunca por
 * selecao ou tecla) e remede quando as fontes terminam de carregar. Sem medidor (jsdom, sem OffscreenCanvas): nulo.
 */
export function useLarguraDasColunas({ refRolagem, colunas, linhas, criarMedidor = criarMedidorCanvas, temLinhaMontada = true }: Opcoes): LargurasMedidas | null {
  const [medidas, setMedidas] = useState<LargurasMedidas | null>(null);
  useLayoutEffect(() => {
    let vivo = true;
    const medirAgora = () => {
      // A fonte REAL da celula numerica (no app, mono com peso 500 por regra da F13) e do cabecalho: a `.fc-grid` sozinha daria a fonte base.
      const tabela = refRolagem.current?.querySelector('.fc-grid');
      const celula = tabela?.querySelector('tbody td.fc-cell:not(.fc-cell--esq):not(.fc-fixa)') ?? null;
      const cabecalho = tabela?.querySelector('thead .fc-rotulos th') ?? null;
      // Sem celula numerica montada a fonte seria a da tabela (errada para as celulas): nao grava; remede quando `temLinhaMontada` mudar.
      if (!celula) return;
      const estiloCelula = celula ?? tabela;
      const familia = (estiloCelula ? getComputedStyle(estiloCelula).fontFamily : '') || 'sans-serif';
      const familiaCabecalho = (cabecalho ? getComputedStyle(cabecalho).fontFamily : '') || familia;
      const peso = celula ? Number.parseInt(getComputedStyle(celula).fontWeight, 10) : Number.NaN;
      const medidor = criarMedidor(familia);
      const medidorCabecalho = familiaCabecalho === familia ? medidor : criarMedidor(familiaCabecalho);
      const novas = medidor
        ? medirLarguras({ colunas, linhas, medir: medidor, medirCabecalho: medidorCabecalho ?? medidor, pesoCelula: Number.isFinite(peso) ? peso : undefined })
        : null;
      setMedidas((atuais) => (iguais(atuais, novas) ? atuais : novas));
    };
    medirAgora();
    // jsdom nao tem `document.fonts`.
    const prontas = typeof document !== 'undefined' ? document.fonts?.ready : undefined;
    void prontas?.then(() => {
      if (vivo) medirAgora();
    });
    return () => {
      vivo = false;
    };
  }, [refRolagem, colunas, linhas, criarMedidor, temLinhaMontada]);
  return medidas;
}
