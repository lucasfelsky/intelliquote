import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import ForecastFiltrosMenu from './ForecastFiltrosMenu';
import ForecastFiltroSemVenda from './ForecastFiltroSemVenda';

function montar(props: Partial<React.ComponentProps<typeof ForecastFiltrosMenu>> = {}) {
  const onAlternarOcultas = vi.fn();
  const onAlternarSemVenda = vi.fn();
  const onAlternarAnalise = vi.fn();
  const onFiltro = vi.fn();
  render(
    <>
      <button type="button">fora</button>
      <ForecastFiltrosMenu
        filtro="todos"
        contagem={{ todos: 8, demanda: 3, falta: 2, andamento: 1 }}
        onFiltro={onFiltro}
        baseDate="2026-12-03"
        ocultas={false}
        onAlternarOcultas={onAlternarOcultas}
        mostrarSemVenda={false}
        ocultaveis={70}
        onAlternarSemVenda={onAlternarSemVenda}
        soComAnalise={false}
        comAnalise={5}
        onAlternarAnalise={onAlternarAnalise}
        {...props}
      />
    </>,
  );
  return { onAlternarOcultas, onAlternarSemVenda, onAlternarAnalise, onFiltro };
}

describe('ForecastFiltrosMenu (refino visual, etapa 5)', () => {
  it('as chaves ficam dentro do balao: fechado nao ha switch; clicar no botao abre (aria-expanded) e Esc fecha devolvendo o foco', () => {
    montar();
    const botao = screen.getByRole('button', { name: 'Filtros avançados' });
    expect(botao.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    fireEvent.click(botao);
    expect(botao.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getAllByRole('switch')).toHaveLength(3);
    fireEvent.keyDown(screen.getByRole('group', { name: 'Filtros avançados' }), { key: 'Escape' });
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    expect(document.activeElement).toBe(botao);
  });

  it('clicar fora fecha; clicar numa chave chama o callback e mantem o balao aberto', () => {
    const { onAlternarOcultas, onAlternarSemVenda, onAlternarAnalise } = montar();
    fireEvent.click(screen.getByTestId('fc-filtros-botao'));
    fireEvent.click(screen.getByRole('switch', { name: 'Colunas ocultas da planilha' }));
    fireEvent.click(screen.getByRole('switch', { name: /^Mostrar produtos sem venda há 6 meses ou mais/ }));
    fireEvent.click(screen.getByRole('switch', { name: /^Só com análise forecast/ }));
    expect(onAlternarOcultas).toHaveBeenCalledTimes(1);
    expect(onAlternarSemVenda).toHaveBeenCalledTimes(1);
    expect(onAlternarAnalise).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('switch')).toHaveLength(3);
    fireEvent.pointerDown(screen.getByText('fora'));
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
  });

  it('o contador do botao e o numero de chaves ligadas; o numero de produtos ocultaveis aparece na chave de sem venda', () => {
    montar({ ocultas: true, mostrarSemVenda: true });
    const botao = screen.getByRole('button', { name: 'Filtros avançados: 2 ligados' });
    expect(botao.textContent).toContain('2');
    fireEvent.click(botao);
    expect(screen.getByRole('switch', { name: /^Mostrar produtos sem venda/ }).textContent).toContain('70');
  });

  it('"Só com análise forecast" abre a lista de chaves, antes de sem venda e de colunas ocultas', () => {
    montar();
    fireEvent.click(screen.getByTestId('fc-filtros-botao'));
    const nomes = screen.getAllByRole('switch').map((s) => s.textContent ?? '');
    expect(nomes[0]).toMatch(/^Só com análise forecast/);
    expect(nomes[1]).toMatch(/^Mostrar produtos sem venda/);
    expect(nomes[2]).toMatch(/^Colunas ocultas da planilha/);
  });

  it('o selo do botao conta a chave de analise junto com as outras', () => {
    montar({ soComAnalise: true, ocultas: true, mostrarSemVenda: true });
    expect(screen.getByRole('button', { name: 'Filtros avançados: 3 ligados' })).toBeTruthy();
  });

  it('so a chave de analise ligada: selo "1 ligado"', () => {
    montar({ soComAnalise: true });
    expect(screen.getByRole('button', { name: 'Filtros avançados: 1 ligado' })).toBeTruthy();
  });

  it('decisoes indisponiveis: chave com aria-disabled (sem disabled), traco na conta; clicar nao chama o callback nem fecha o balao', () => {
    const { onAlternarAnalise } = montar({ comAnalise: null });
    fireEvent.click(screen.getByTestId('fc-filtros-botao'));
    const chave = screen.getByRole('switch', { name: 'Só com análise forecast –' });
    expect(chave.getAttribute('aria-disabled')).toBe('true');
    expect(chave.hasAttribute('disabled')).toBe(false);
    expect(chave.getAttribute('title')).toBe('Quantidades decididas indisponíveis: o filtro volta quando elas carregarem');
    fireEvent.click(chave);
    expect(onAlternarAnalise).not.toHaveBeenCalled();
    expect(screen.getAllByRole('switch')).toHaveLength(3);
  });

  it('decisoes disponiveis: a chave mostra a contagem e nao tem aria-disabled', () => {
    montar({ comAnalise: 5 });
    fireEvent.click(screen.getByTestId('fc-filtros-botao'));
    const chave = screen.getByRole('switch', { name: 'Só com análise forecast 5' });
    expect(chave.hasAttribute('aria-disabled')).toBe(false);
    expect(chave.getAttribute('aria-checked')).toBe('false');
  });

  it('grupo "Mostrar itens": 4 radios com a conta de cada status, Todos marcado por padrao, antes de "Opções da grade"', () => {
    montar();
    fireEvent.click(screen.getByTestId('fc-filtros-botao'));
    const grupo = screen.getByRole('radiogroup', { name: 'Mostrar itens' });
    const radios = within(grupo).getAllByRole('radio');
    expect(radios).toHaveLength(4);
    expect(radios.map((r) => r.closest('label')?.textContent)).toEqual(['Todos 8', 'Demanda ≤ 0 3', 'Falta até março 2', 'Em andamento 1']);
    expect(radios.map((r) => (r as HTMLInputElement).checked)).toEqual([true, false, false, false]);
    expect(screen.getByRole('radio', { name: 'Demanda ≤ 0 3' })).toBeTruthy();
    const grade = screen.getByRole('group', { name: 'Opções da grade' });
    expect(within(grade).getAllByRole('switch')).toHaveLength(3);
    expect(grupo.compareDocumentPosition(grade) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('escolher um status chama onFiltro e o balao continua aberto', () => {
    const { onFiltro } = montar();
    fireEvent.click(screen.getByTestId('fc-filtros-botao'));
    fireEvent.click(screen.getByRole('radio', { name: 'Em andamento 1' }));
    expect(onFiltro).toHaveBeenCalledWith('andamento');
    expect(screen.getByRole('radiogroup', { name: 'Mostrar itens' })).toBeTruthy();
  });

  it('clicar no rotulo de um radio (nao focavel) tira o foco do botao sem destino e mesmo assim nao fecha o balao', () => {
    montar();
    const botao = screen.getByTestId('fc-filtros-botao');
    fireEvent.click(botao);
    botao.focus();
    const opcao = screen.getByRole('radio', { name: 'Em andamento 1' }).closest('label') as HTMLElement;
    // navegador real: pointerdown no rotulo -> blur do botao com relatedTarget nulo -> (pointerup) -> click
    fireEvent.pointerDown(opcao);
    fireEvent.blur(botao, { relatedTarget: null });
    expect(screen.getByRole('radiogroup', { name: 'Mostrar itens' })).toBeTruthy();
    fireEvent.pointerUp(document);
    // sem ponteiro dentro, perder o foco para fora continua fechando
    fireEvent.blur(botao, { relatedTarget: null });
    expect(screen.queryByRole('radiogroup', { name: 'Mostrar itens' })).toBeNull();
  });

  it('pointercancel (toque que vira rolagem) tambem zera a marca: depois dele, perder o foco para fora fecha', () => {
    montar();
    const botao = screen.getByTestId('fc-filtros-botao');
    fireEvent.click(botao);
    botao.focus();
    const opcao = screen.getByRole('radio', { name: 'Em andamento 1' }).closest('label') as HTMLElement;
    fireEvent.pointerDown(opcao);
    fireEvent.blur(botao, { relatedTarget: null });
    expect(screen.getByRole('radiogroup', { name: 'Mostrar itens' })).toBeTruthy();
    fireEvent.pointerCancel(document);
    fireEvent.blur(botao, { relatedTarget: null });
    expect(screen.queryByRole('radiogroup', { name: 'Mostrar itens' })).toBeNull();
  });

  it('clicar no padding/titulo do balao leva o foco ao painel (nao ao body): continua aberto e Esc fecha devolvendo o foco ao botao', () => {
    montar();
    const botao = screen.getByTestId('fc-filtros-botao');
    fireEvent.click(botao);
    const painel = screen.getByRole('group', { name: 'Filtros avançados' });
    expect(painel.getAttribute('tabindex')).toBe('-1');
    painel.focus();
    expect(document.activeElement).toBe(painel);
    // o foco foi do botao para o painel (dentro da raiz): nao fecha
    fireEvent.blur(botao, { relatedTarget: painel });
    expect(screen.getByRole('radiogroup', { name: 'Mostrar itens' })).toBeTruthy();
    fireEvent.keyDown(painel, { key: 'Escape' });
    expect(screen.queryByRole('radiogroup', { name: 'Mostrar itens' })).toBeNull();
    expect(document.activeElement).toBe(botao);
  });

  it('com um status diferente de Todos o botao conta o status (somado as chaves ligadas) e o radio marcado acompanha', () => {
    montar({ filtro: 'demanda', soComAnalise: true });
    const botao = screen.getByRole('button', { name: 'Filtros avançados: 2 ligados' });
    fireEvent.click(botao);
    expect((screen.getByRole('radio', { name: 'Demanda ≤ 0 3' }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('radio', { name: 'Todos 8' }) as HTMLInputElement).checked).toBe(false);
  });
});

describe('ForecastFiltroSemVenda (aviso)', () => {
  it('so o leitor de tela le o aviso de produtos ocultos; vazio quando a chave esta ligada', () => {
    const { container, rerender } = render(<ForecastFiltroSemVenda mostrar={false} ocultaveis={2} />);
    const aviso = container.querySelector('.fcsv-ocultos') as HTMLElement;
    expect(aviso.getAttribute('role')).toBe('status');
    expect(aviso.className).toContain('sr-only');
    expect(aviso.textContent).toBe('2 produtos ocultos pelo filtro de sem venda');
    rerender(<ForecastFiltroSemVenda mostrar ocultaveis={2} />);
    expect(container.querySelector('.fcsv-ocultos')?.textContent).toBe('');
  });
});
