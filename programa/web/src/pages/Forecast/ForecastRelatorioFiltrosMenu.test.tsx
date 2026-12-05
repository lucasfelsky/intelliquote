import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import ForecastRelatorioFiltrosMenu from './ForecastRelatorioFiltrosMenu';

// Dados 100% sinteticos.
const POR_URGENCIA = { 'sem-estoque': 4, critico: 3, atrasado: 2, 'no-prazo': 1 };

function montar(props: Partial<React.ComponentProps<typeof ForecastRelatorioFiltrosMenu>> = {}) {
  const onAlternarAnalise = vi.fn();
  const onFiltro = vi.fn();
  render(
    <>
      <button type="button">fora</button>
      <ForecastRelatorioFiltrosMenu
        soComAnalise={false}
        comAnalise={5}
        onAlternarAnalise={onAlternarAnalise}
        filtro="todas"
        onFiltro={onFiltro}
        totalItens={10}
        porUrgencia={POR_URGENCIA}
        diasCritico={15}
        {...props}
      />
    </>,
  );
  return { onAlternarAnalise, onFiltro };
}

describe('ForecastRelatorioFiltrosMenu', () => {
  it('fechado nao ha controle; abrir mostra "Análise forecast" (switch) e "Faixa de urgência" (radiogroup) nessa ordem', () => {
    montar();
    const botao = screen.getByTestId('fcr-filtros-botao');
    expect(botao.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    fireEvent.click(botao);
    expect(botao.getAttribute('aria-expanded')).toBe('true');
    const analise = screen.getByRole('group', { name: 'Análise forecast' });
    const faixas = screen.getByRole('radiogroup', { name: 'Faixa de urgência' });
    expect(within(analise).getByRole('switch', { name: 'Só com análise forecast 5' })).toBeTruthy();
    expect(analise.compareDocumentPosition(faixas) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('as faixas vem com a conta de cada uma; "Todas" marcada por padrao; escolher chama onFiltro e o balao fica aberto', () => {
    const { onFiltro } = montar();
    fireEvent.click(screen.getByTestId('fcr-filtros-botao'));
    const radios = within(screen.getByRole('radiogroup', { name: 'Faixa de urgência' })).getAllByRole('radio');
    expect(radios.map((r) => r.closest('label')?.textContent)).toEqual([
      'Todas 10',
      'Sem estoque agora 4',
      'Ruptura em até 15 dias 3',
      'Atrasado 2',
      'No prazo 1',
    ]);
    expect(radios.map((r) => (r as HTMLInputElement).checked)).toEqual([true, false, false, false, false]);
    fireEvent.click(screen.getByRole('radio', { name: 'Atrasado 2' }));
    expect(onFiltro).toHaveBeenCalledWith('atrasado');
    expect(screen.getByRole('radiogroup', { name: 'Faixa de urgência' })).toBeTruthy();
  });

  it('diasCritico 0: a faixa "Ruptura em até N dias" nao aparece', () => {
    montar({ diasCritico: 0 });
    fireEvent.click(screen.getByTestId('fcr-filtros-botao'));
    expect(screen.getAllByRole('radio')).toHaveLength(4);
    expect(screen.queryByRole('radio', { name: /Ruptura/ })).toBeNull();
  });

  it('contador: sem nada ligado o botao nao mostra numero', () => {
    montar();
    expect(screen.getByRole('button', { name: 'Filtros do relatório' })).toBeTruthy();
    expect(screen.getByTestId('fcr-filtros-botao').textContent).toBe('Filtros');
  });

  it('contador: so a analise ligada vale 1; so a faixa diferente de Todas vale 1; as duas valem 2', () => {
    const { unmount } = render(
      <ForecastRelatorioFiltrosMenu
        soComAnalise
        comAnalise={5}
        onAlternarAnalise={vi.fn()}
        filtro="todas"
        onFiltro={vi.fn()}
        totalItens={10}
        porUrgencia={POR_URGENCIA}
        diasCritico={15}
      />,
    );
    expect(screen.getByRole('button', { name: 'Filtros do relatório: 1 ligado' }).textContent).toContain('1');
    unmount();
    const faixa = render(
      <ForecastRelatorioFiltrosMenu
        soComAnalise={false}
        comAnalise={5}
        onAlternarAnalise={vi.fn()}
        filtro="atrasado"
        onFiltro={vi.fn()}
        totalItens={10}
        porUrgencia={POR_URGENCIA}
        diasCritico={15}
      />,
    );
    expect(screen.getByRole('button', { name: 'Filtros do relatório: 1 ligado' })).toBeTruthy();
    faixa.unmount();
    montar({ filtro: 'atrasado', soComAnalise: true });
    expect(screen.getByRole('button', { name: 'Filtros do relatório: 2 ligados' }).textContent).toContain('2');
  });

  it('clicar na chave chama o callback e mantem o balao aberto', () => {
    const { onAlternarAnalise } = montar();
    fireEvent.click(screen.getByTestId('fcr-filtros-botao'));
    fireEvent.click(screen.getByRole('switch', { name: /^Só com análise forecast/ }));
    expect(onAlternarAnalise).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('switch')).toHaveLength(1);
  });

  it('Esc fecha o balao e devolve o foco ao botao; clicar fora tambem fecha', () => {
    montar();
    const botao = screen.getByTestId('fcr-filtros-botao');
    fireEvent.click(botao);
    fireEvent.keyDown(screen.getByRole('group', { name: 'Filtros do relatório' }), { key: 'Escape' });
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    expect(document.activeElement).toBe(botao);
    fireEvent.click(botao);
    expect(screen.getAllByRole('switch')).toHaveLength(1);
    fireEvent.pointerDown(screen.getByText('fora'));
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
  });

  it('decisoes indisponiveis (comAnalise=null): chave com aria-disabled e "–"; clicar nao chama o callback nem fecha o balao', () => {
    const { onAlternarAnalise } = montar({ comAnalise: null });
    fireEvent.click(screen.getByTestId('fcr-filtros-botao'));
    const chave = screen.getByRole('switch', { name: 'Só com análise forecast –' });
    expect(chave.getAttribute('aria-disabled')).toBe('true');
    expect(chave.hasAttribute('disabled')).toBe(false);
    fireEvent.click(chave);
    expect(onAlternarAnalise).not.toHaveBeenCalled();
    expect(screen.getAllByRole('switch')).toHaveLength(1);
  });
});
