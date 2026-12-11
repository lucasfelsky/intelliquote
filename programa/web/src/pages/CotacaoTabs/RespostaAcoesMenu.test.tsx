import { afterEach, describe, it, expect, vi } from 'vitest';
import { render, fireEvent, screen } from '@testing-library/react';
import { RespostaAcoesMenu, type AcaoMenu } from './RespostaAcoesMenu';

// Componente isolado; dados fictícios. O menu vive em portal no document.body.

const ROTULO = 'Ações da resposta de Fornecedor Demo';

function montar(acoes?: AcaoMenu[]) {
  const aoResponder = vi.fn();
  const aoEditar = vi.fn();
  const aoApagar = vi.fn();
  const padrao: AcaoMenu[] = [
    { id: 'responder', rotulo: 'Responder', titulo: 'Responder agora', aoEscolher: aoResponder },
    { id: 'editar', rotulo: 'Editar', desabilitado: true, motivo: 'Edição bloqueada por teste.', titulo: 'Edição bloqueada por teste.', aoEscolher: aoEditar },
    { id: 'historico', rotulo: 'Histórico', aoEscolher: vi.fn() },
    { id: 'apagar', rotulo: 'Apagar', perigo: true, aoEscolher: aoApagar },
  ];
  const view = render(<RespostaAcoesMenu rotuloAcessivel={ROTULO} acoes={acoes ?? padrao} />);
  const botao = () => screen.getByRole('button', { name: ROTULO });
  const abrir = () => fireEvent.click(botao());
  const itens = () => screen.getAllByRole('menuitem');
  return { ...view, botao, abrir, itens, aoResponder, aoEditar, aoApagar };
}

describe('RespostaAcoesMenu', () => {
  it('fechado: só o botão, com aria-haspopup="menu", aria-expanded="false" e sem aria-controls', () => {
    const { botao } = montar();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(botao().getAttribute('aria-haspopup')).toBe('menu');
    expect(botao().getAttribute('aria-expanded')).toBe('false');
    expect(botao().hasAttribute('aria-controls')).toBe(false);
    expect(botao().textContent).toBe('Ações');
  });

  it('clique abre: aria-expanded, aria-controls = id do menu, menu rotulado, foco no 1º item, menu em portal fora do container', () => {
    const { botao, abrir, container } = montar();
    abrir();
    const menu = screen.getByRole('menu', { name: ROTULO });
    expect(botao().getAttribute('aria-expanded')).toBe('true');
    expect(botao().getAttribute('aria-controls')).toBe(menu.id);
    expect(menu.id).not.toBe('');
    expect(document.activeElement).toBe(screen.getAllByRole('menuitem')[0]);
    expect(container.contains(menu)).toBe(false);
    expect(menu.parentElement).toBe(document.body);
    expect(menu.style.left).not.toBe('');
    expect(menu.style.top).not.toBe('');
  });

  it('clique no botão com o menu aberto fecha', () => {
    const { botao, abrir } = montar();
    abrir();
    fireEvent.click(botao());
    expect(screen.queryByRole('menu')).toBeNull();
    expect(botao().getAttribute('aria-expanded')).toBe('false');
  });

  it('ArrowDown/ArrowUp navegam com volta, Home/End vão às pontas e passam pelo item aria-disabled', () => {
    const { abrir, itens } = montar();
    abrir();
    const menu = screen.getByRole('menu');
    const lista = itens();
    expect(lista).toHaveLength(4);
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(lista[1]); // Editar, desabilitado, mas focável
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(lista[2]);
    fireEvent.keyDown(menu, { key: 'End' });
    expect(document.activeElement).toBe(lista[3]);
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(lista[0]); // volta ao início
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(lista[3]); // volta ao fim
    fireEvent.keyDown(menu, { key: 'Home' });
    expect(document.activeElement).toBe(lista[0]);
  });

  it('ArrowUp no botão abre e foca o último item; ArrowDown foca o primeiro', () => {
    const { botao, itens } = montar();
    fireEvent.keyDown(botao(), { key: 'ArrowUp' });
    expect(document.activeElement).toBe(itens()[3]);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    fireEvent.keyDown(botao(), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(itens()[0]);
  });

  it('Escape fecha e devolve o foco ao botão', () => {
    const { botao, abrir } = montar();
    abrir();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(botao());
  });

  it('Tab e Shift+Tab fecham e devolvem o foco ao botão (o Tab nativo é impedido)', () => {
    const { botao, abrir } = montar();
    abrir();
    const livre = fireEvent.keyDown(screen.getByRole('menu'), { key: 'Tab' });
    expect(livre).toBe(false); // preventDefault chamado
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(botao());

    abrir();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Tab', shiftKey: true });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(botao());
  });

  it('mouseDown fora fecha sem mover o foco para o botão; mouseDown dentro do menu não fecha', () => {
    const { botao, abrir } = montar();
    abrir();
    fireEvent.mouseDown(screen.getByRole('menu'));
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.mouseDown(screen.getAllByRole('menuitem')[0]!);
    expect(screen.getByRole('menu')).toBeTruthy();

    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).not.toBe(botao());
  });

  it('escolher um item habilitado chama aoEscolher 1 vez, fecha e já devolveu o foco ao botão dentro da ação', () => {
    let focoNaAcao: Element | null = null;
    const aoEscolher = vi.fn(() => {
      focoNaAcao = document.activeElement;
    });
    const { botao, abrir } = montar([
      { id: 'a', rotulo: 'Abrir modal', aoEscolher },
      { id: 'b', rotulo: 'Outra', aoEscolher: vi.fn() },
    ]);
    abrir();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Abrir modal' }));
    expect(aoEscolher).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(focoNaAcao).toBe(botao());
  });

  it('item aria-disabled: clique não chama a ação, o menu segue aberto e o motivo é a descrição acessível', () => {
    const { abrir, aoEditar } = montar();
    abrir();
    const editar = screen.getByRole('menuitem', { name: 'Editar' });
    expect(editar.getAttribute('aria-disabled')).toBe('true');
    expect(editar.hasAttribute('disabled')).toBe(false);
    const idMotivo = editar.getAttribute('aria-describedby');
    expect(idMotivo).toBeTruthy();
    expect(document.getElementById(idMotivo as string)?.textContent).toBe('Edição bloqueada por teste.');
    fireEvent.click(editar);
    expect(aoEditar).not.toHaveBeenCalled();
    expect(screen.getByRole('menu')).toBeTruthy();
  });

  it('item habilitado não tem aria-disabled nem aria-describedby; o title do item é repetido', () => {
    const { abrir } = montar();
    abrir();
    const responder = screen.getByRole('menuitem', { name: 'Responder' });
    expect(responder.hasAttribute('aria-disabled')).toBe(false);
    expect(responder.hasAttribute('aria-describedby')).toBe(false);
    expect(responder.title).toBe('Responder agora');
  });

  it('perigo: classe --perigo e um separator logo antes do item; os demais não têm divisor', () => {
    const { abrir } = montar();
    abrir();
    const apagar = screen.getByRole('menuitem', { name: 'Apagar' });
    expect(apagar.classList.contains('respostas-tab__menu-item--perigo')).toBe(true);
    expect(apagar.previousElementSibling?.getAttribute('role')).toBe('separator');
    expect(screen.getAllByRole('separator')).toHaveLength(1);
    expect(screen.getByRole('menuitem', { name: 'Responder' }).classList.contains('respostas-tab__menu-item--perigo')).toBe(false);
  });

  describe('posição (medidas simuladas: viewport 1000 x 800, menu 240 x 200)', () => {
    const rect = (left: number, top: number, width: number, height: number) =>
      ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

    function medir(botao: DOMRect) {
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        return this.getAttribute('role') === 'menu' ? rect(0, 0, 240, 200) : botao;
      });
      vi.stubGlobal('innerWidth', 1000);
      vi.stubGlobal('innerHeight', 800);
    }
    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    it('abre para baixo, alinhado pela direita do botão', () => {
      medir(rect(700, 100, 85, 36));
      const { abrir } = montar();
      abrir();
      const menu = screen.getByRole('menu');
      expect(menu.style.left).toBe('545px'); // 785 - 240
      expect(menu.style.top).toBe('140px'); // 136 + 4
    });

    it('na última linha (sem espaço embaixo) abre para cima', () => {
      medir(rect(700, 740, 85, 36));
      const { abrir } = montar();
      abrir();
      const menu = screen.getByRole('menu');
      expect(menu.style.top).toBe('536px'); // 740 - 200 - 4
    });

    it('reposiciona ao rolar (o menu acompanha o botão)', () => {
      let b = rect(700, 100, 85, 36);
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        return this.getAttribute('role') === 'menu' ? rect(0, 0, 240, 200) : b;
      });
      vi.stubGlobal('innerWidth', 1000);
      vi.stubGlobal('innerHeight', 800);
      const { abrir } = montar();
      abrir();
      const menu = screen.getByRole('menu');
      expect(menu.style.top).toBe('140px');
      b = rect(700, 60, 85, 36);
      fireEvent.scroll(window);
      expect(menu.style.top).toBe('100px');
    });
  });

  it('desmontar com o menu aberto remove o menu do body', () => {
    const { abrir, unmount } = montar();
    abrir();
    unmount();
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
