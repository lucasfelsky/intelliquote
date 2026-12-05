import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ForecastLinha, ForecastMonths } from '@/services/forecast';
import ForecastGrid from './ForecastGrid';
import { colunasDoPainel } from './forecastPainel';
import { LINHAS_ANIMADAS } from './forecastTelaCheia';

// Dados 100% sinteticos. A cascata de entrada da tela cheia so vale para as primeiras linhas (as da janela): animar as ~400 de uma vez
// criava centenas de camadas animadas e travava a abertura.
const MONTHS: ForecastMonths = {
  consumo: ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7 (ATUAL)'],
  chegada: ['B1', 'B2', 'B3', 'B4', 'B5'],
  programacao: ['C1', 'C2', 'C3', 'C4'],
};

function linha(i: number): ForecastLinha {
  return {
    linha: 3 + i, O: 1, P: 1, Q: 1, R: 1, S: 1, T: 1, U: 1, chegadas: [0, 0, 0, 0, 0], AA: 1, programacoes: [0, 0, 0, 0], AG: 1,
    projecao: [1, 1, 1, 1, 1, 1], AN: 1, AQ: 1, AP: '2026-11-20', AR: 0, AS: 0, item: `PRODUTO ${i + 1}`, codigos: [`C${i}`],
    fonte: 'FONTE SINTETICA', status: 'nao', analiseForecast: null, productId: null, n: i + 1, historico: [1, 2, 3, 4, 5], obs: '', precoFixo: false,
  } as unknown as ForecastLinha;
}

function renderizar(densidade: 'normal' | 'compacta', total: number) {
  const linhas = Array.from({ length: total }, (_, i) => linha(i));
  return render(
    <MemoryRouter>
      <ForecastGrid
        colunas={colunasDoPainel(MONTHS, { ocultas: false })}
        linhas={linhas}
        divergencias={new Map()}
        buscaDoItem=""
        legenda="legenda"
        densidade={densidade}
        animarLinhas
      />
    </MemoryRouter>,
  );
}

describe('ForecastGrid: cascata de entrada so nas primeiras linhas', () => {
  it('compacta: so as primeiras LINHAS_ANIMADAS ganham fctc-linha (e o --k); as demais ficam sem animacao', () => {
    const { container } = renderizar('compacta', LINHAS_ANIMADAS + 12);
    const linhas = Array.from(container.querySelectorAll<HTMLElement>('tbody tr.fc-row'));
    expect(linhas).toHaveLength(LINHAS_ANIMADAS + 12);
    linhas.forEach((tr, i) => {
      if (i < LINHAS_ANIMADAS) {
        expect(tr.classList.contains('fctc-linha')).toBe(true);
        expect(tr.style.getPropertyValue('--k')).toBe(String(Math.min(i, 22)));
      } else {
        expect(tr.classList.contains('fctc-linha')).toBe(false);
        expect(tr.style.getPropertyValue('--k')).toBe('');
      }
    });
    expect(container.querySelector('tbody')?.classList.contains('fctc-anim')).toBe(true);
  });

  it('normal: nenhuma linha leva fctc-linha nem --k', () => {
    const { container } = renderizar('normal', 5);
    expect(container.querySelectorAll('.fctc-linha')).toHaveLength(0);
    expect(container.querySelectorAll<HTMLElement>('tr.fc-row')[0]?.getAttribute('style')).toBeNull();
  });
});
