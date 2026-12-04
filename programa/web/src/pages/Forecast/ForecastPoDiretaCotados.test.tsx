import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ForecastPoCotado } from '@/services/forecastPoDireta';
import ForecastPoDiretaCotados, { avisosDeDivergencia, cotadoEmKg, grupoDoCotado } from './ForecastPoDiretaCotados';

// Bloco "Incluir item cotado do mesmo fornecedor" (PO conjunta). Dados 100% sinteticos.

const cotado = (over: Partial<ForecastPoCotado> = {}): ForecastPoCotado => ({
  productId: 50,
  productName: 'PRODUTO COTADO',
  quoteRequestId: 70,
  requestCode: 'COT-TESTE-70',
  quoteResponseId: 700,
  elegivel: true,
  motivo: null,
  quantidade: 5000,
  unidade: 'KG',
  preco: 1.5,
  moeda: 'USD',
  incoterm: 'FOB',
  ...over,
});

function renderBloco(props: Partial<React.ComponentProps<typeof ForecastPoDiretaCotados>> = {}) {
  const onAlternar = vi.fn();
  const view = render(
    <ForecastPoDiretaCotados
      cotados={[cotado()]}
      selecionados={new Set()}
      onAlternar={onAlternar}
      desabilitado={false}
      vagas={50}
      avisos={[]}
      {...props}
    />,
  );
  return { ...view, onAlternar };
}

describe('ForecastPoDiretaCotados', () => {
  it('sem itens cotados nao renderiza nada', () => {
    const { container } = renderBloco({ cotados: [] });
    expect(container.firstChild).toBeNull();
  });

  it('clicar no item elegivel avisa o pai com o produto', () => {
    const { onAlternar } = renderBloco();
    fireEvent.click(screen.getByLabelText('Incluir PRODUTO COTADO na PO'));
    expect(onAlternar).toHaveBeenCalledWith(50);
  });

  it('item marcado aparece marcado; envio em andamento desabilita tudo', () => {
    renderBloco({ selecionados: new Set([50]), desabilitado: true });
    const caixa = screen.getByLabelText('Incluir PRODUTO COTADO na PO') as HTMLInputElement;
    expect(caixa.checked).toBe(true);
    expect(caixa.disabled).toBe(true);
  });

  it('nao elegivel: desabilitado, com o motivo ligado por aria-describedby e sem quantidade nem preco', () => {
    renderBloco({
      cotados: [cotado({ elegivel: false, motivo: 'A proposta vencedora é de outro fornecedor (OUTRO FORNECEDOR). A PO é por fornecedor.', quantidade: null, preco: null })],
    });
    const caixa = screen.getByLabelText('Incluir PRODUTO COTADO na PO') as HTMLInputElement;
    expect(caixa.disabled).toBe(true);
    const motivo = screen.getByText(/outro fornecedor \(OUTRO FORNECEDOR\)/);
    expect(caixa.getAttribute('aria-describedby')).toBe(motivo.id);
    const linha = caixa.closest('tr') as HTMLElement;
    expect(within(linha).getAllByText('—')).toHaveLength(2);
  });

  it('limite de itens atingido: so desmarca (o marcado continua habilitado, o livre trava com o aviso)', () => {
    renderBloco({
      cotados: [cotado(), cotado({ productId: 51, productName: 'OUTRO PRODUTO COTADO', quoteRequestId: 71, requestCode: 'COT-TESTE-71', quoteResponseId: 701 })],
      selecionados: new Set([50]),
      vagas: 0,
    });
    expect((screen.getByLabelText('Incluir PRODUTO COTADO na PO') as HTMLInputElement).disabled).toBe(false);
    expect((screen.getByLabelText('Incluir OUTRO PRODUTO COTADO na PO') as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText('A PO aceita no máximo 50 itens.')).toBeTruthy();
  });

  describe('grupo da cotacao (a PO e da proposta inteira)', () => {
    const grupo = [
      cotado({ tambemCobre: [{ productId: 51, nome: 'OUTRO PRODUTO COTADO', snapshotId: 7, mesmaQuinzena: true }] }),
      cotado({ productId: 51, productName: 'OUTRO PRODUTO COTADO', tambemCobre: [{ productId: 50, nome: 'PRODUTO COTADO', snapshotId: 7, mesmaQuinzena: true }] }),
    ];

    it('mostra o texto "A PO cobre todos os itens desta cotação" com a lista do grupo, ligado aos checkboxes', () => {
      renderBloco({ cotados: grupo });
      const nota = screen.getByTestId('po-cotados-grupo-70');
      expect(within(nota).getByText(/A PO cobre todos os itens desta cotação \(COT-TESTE-70\):/)).toBeTruthy();
      expect(nota.textContent).toContain('PRODUTO COTADO, OUTRO PRODUTO COTADO');
      const caixa = screen.getByLabelText('Incluir PRODUTO COTADO na PO');
      expect(caixa.getAttribute('aria-describedby')).toContain(nota.id);
      expect(screen.getByRole('group', { name: 'Incluir item cotado do mesmo fornecedor' })).toBeTruthy();
    });

    it('cotacao de um item so nao ganha nota de grupo', () => {
      renderBloco();
      expect(screen.queryByText(/A PO cobre todos os itens desta cotação/)).toBeNull();
    });

    it('o grupo nao cabe nas vagas: os dois ficam desabilitados com o aviso do grupo; cabendo, habilita', () => {
      const { unmount } = renderBloco({ cotados: grupo, vagas: 1 });
      expect((screen.getByLabelText('Incluir PRODUTO COTADO na PO') as HTMLInputElement).disabled).toBe(true);
      expect((screen.getByLabelText('Incluir OUTRO PRODUTO COTADO na PO') as HTMLInputElement).disabled).toBe(true);
      expect(screen.getAllByText(/esta cotação leva 2 itens juntos/)).toHaveLength(2);
      unmount();
      renderBloco({ cotados: grupo, vagas: 2 });
      expect((screen.getByLabelText('Incluir PRODUTO COTADO na PO') as HTMLInputElement).disabled).toBe(false);
    });

    it('grupo ja marcado continua habilitado para desmarcar mesmo sem vagas', () => {
      renderBloco({ cotados: grupo, selecionados: new Set([50, 51]), vagas: 0 });
      expect((screen.getByLabelText('Incluir PRODUTO COTADO na PO') as HTMLInputElement).disabled).toBe(false);
    });

    it('cotacao que cobre item de OUTRA quinzena: aviso visivel com o nome', () => {
      renderBloco({ cotados: [cotado({ tambemCobre: [{ productId: 60, nome: 'PRODUTO DE OUTRA QUINZENA', snapshotId: 99, mesmaQuinzena: false }] })] });
      const nota = screen.getByTestId('po-cotados-grupo-70');
      expect(within(nota).getByRole('status').textContent).toMatch(/também cobre itens de outra quinzena \(PRODUTO DE OUTRA QUINZENA\)/);
      expect(nota.textContent).toMatch(/ficam como “PO enviada”/);
    });

    it('backend antigo sem tambemCobre: sem nota e sem erro', () => {
      renderBloco({ cotados: [cotado({ tambemCobre: undefined })] });
      expect(screen.queryByTestId('po-cotados-grupo-70')).toBeNull();
    });
  });

  it('mostra os avisos de divergencia como status', () => {
    renderBloco({ avisos: ['Moedas diferentes nesta PO (EUR e USD). O total estimado é mostrado por moeda.'] });
    expect(screen.getByRole('status').textContent).toContain('Moedas diferentes nesta PO (EUR e USD)');
  });

  it('item em outra unidade mostra a unidade na quantidade e no preco', () => {
    renderBloco({ cotados: [cotado({ unidade: 'MT', quantidade: 20, preco: 900 })] });
    expect(screen.getByText(/20 mt/)).toBeTruthy();
    expect(screen.getByText(/US\$ 900,00\/mt/)).toBeTruthy();
  });
});

describe('grupoDoCotado', () => {
  const lista = [
    cotado(),
    cotado({ productId: 51, productName: 'B' }),
    cotado({ productId: 52, productName: 'C', quoteRequestId: 71, requestCode: 'COT-TESTE-71' }),
    cotado({ productId: 53, productName: 'D', elegivel: false, motivo: 'x' }),
  ];

  it('devolve os elegiveis da mesma cotacao (inclui o proprio); nao elegivel ou desconhecido = vazio', () => {
    expect(grupoDoCotado(lista, 50).map((c) => c.productId)).toEqual([50, 51]);
    expect(grupoDoCotado(lista, 52).map((c) => c.productId)).toEqual([52]);
    expect(grupoDoCotado(lista, 53)).toEqual([]);
    expect(grupoDoCotado(lista, 999)).toEqual([]);
  });
});

describe('avisosDeDivergencia', () => {
  const fixo = (moeda: string | null | undefined, incoterm: string | null | undefined) => ({ moeda, incoterm });

  it('sem cotado escolhido nao ha o que comparar', () => {
    expect(avisosDeDivergencia([fixo('USD', 'CFR'), fixo('EUR', 'FOB')], [])).toEqual([]);
  });

  it('mesma moeda e mesmo incoterm: nenhum aviso', () => {
    expect(avisosDeDivergencia([fixo('USD', 'FOB')], [cotado()])).toEqual([]);
  });

  it('moeda diferente avisa so da moeda; incoterm diferente avisa so do incoterm; os dois avisam os dois', () => {
    expect(avisosDeDivergencia([fixo('USD', 'FOB')], [cotado({ moeda: 'EUR' })])).toEqual([
      'Moedas diferentes nesta PO (EUR e USD). O total estimado é mostrado por moeda.',
    ]);
    expect(avisosDeDivergencia([fixo('USD', 'CFR')], [cotado()])).toEqual(['Incoterms diferentes nesta PO (CFR e FOB). Confira no PDF antes de enviar.']);
    expect(avisosDeDivergencia([fixo('USD', 'CFR')], [cotado({ moeda: 'EUR' })])).toHaveLength(2);
  });

  it('fixo sem preco cadastrado (moeda/incoterm vazios) nao conta como divergencia', () => {
    expect(avisosDeDivergencia([fixo(undefined, undefined), fixo(null, null)], [cotado()])).toEqual([]);
  });

  it('varios fixos com moedas diferentes ja avisam quando ha cotado marcado', () => {
    expect(avisosDeDivergencia([fixo('USD', 'FOB'), fixo('EUR', 'FOB')], [cotado()])).toEqual([
      'Moedas diferentes nesta PO (EUR e USD). O total estimado é mostrado por moeda.',
    ]);
  });
});

describe('cotadoEmKg', () => {
  it('so quantidade em kg entra no total estimado (sem unidade vale kg)', () => {
    expect(cotadoEmKg(cotado())).toBe(true);
    expect(cotadoEmKg(cotado({ unidade: 'kg ' }))).toBe(true);
    expect(cotadoEmKg(cotado({ unidade: null }))).toBe(true);
    expect(cotadoEmKg(cotado({ unidade: 'MT' }))).toBe(false);
  });
});
