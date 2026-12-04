import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import type { ForecastPoConjuntaDaProposta, ForecastPoFixoDaProposta } from '@/services/forecastPoDireta';
import PurchaseOrderPrecoFechado, { quantidadeInicialDoFixo } from './PurchaseOrderPrecoFechado';

// Bloco "Incluir itens de preço fechado do mesmo fornecedor" do modal da PO da Comparação. Dados sintéticos.

const fixo = (over: Partial<ForecastPoFixoDaProposta> = {}): ForecastPoFixoDaProposta => ({
  productId: 1,
  nome: 'PRODUTO FIXO',
  elegivel: true,
  motivo: null,
  referenciaKg: 20000,
  origem: 'sugerida',
  preco: 2.5,
  moeda: 'USD',
  incoterm: 'FOB',
  validoAte: '2099-12-31',
  ...over,
});

const dados = (over: Partial<ForecastPoConjuntaDaProposta> = {}): ForecastPoConjuntaDaProposta => ({
  disponivel: true,
  motivo: null,
  snapshotId: 7,
  quinzena: '12-1',
  fornecedor: 'FORNECEDOR TESTE',
  cotados: [
    { productId: 2, productName: 'PRODUTO COTADO', quoteResponseId: 500 },
    { productId: 3, productName: 'OUTRO PRODUTO COTADO', quoteResponseId: 500 },
  ],
  outraQuinzena: [],
  fixos: [fixo()],
  ...over,
});

function renderBloco(props: Partial<React.ComponentProps<typeof PurchaseOrderPrecoFechado>> = {}) {
  const onAlternar = vi.fn();
  const onQuantidade = vi.fn();
  const view = render(
    <PurchaseOrderPrecoFechado
      dados={props.dados ?? dados()}
      marcados={props.marcados ?? new Set()}
      quantidades={props.quantidades ?? { 1: '20000' }}
      onAlternar={onAlternar}
      onQuantidade={onQuantidade}
      desabilitado={props.desabilitado ?? false}
      vagas={props.vagas ?? 10}
      avisos={props.avisos ?? []}
    />,
  );
  return { ...view, onAlternar, onQuantidade };
}

describe('PurchaseOrderPrecoFechado', () => {
  it('quantidadeInicialDoFixo: a referencia em kg com virgula decimal', () => {
    expect(quantidadeInicialDoFixo(20000)).toBe('20000');
    expect(quantidadeInicialDoFixo(18500.5)).toBe('18500,5');
  });

  it('lista o fixo com a quantidade de referencia, a origem e o preco do cadastro so para conferencia', () => {
    const { getByTestId, getByLabelText } = renderBloco({ dados: dados({ fixos: [fixo({ origem: 'analise', referenciaKg: 18000 })] }), quantidades: { 1: '18000' } });
    const bloco = getByTestId('po-fixos');
    expect(bloco.textContent).toContain('PRODUTO FIXO');
    expect(bloco.textContent).toContain('análise');
    expect(bloco.textContent).toContain('US$ 2,50/kg · FOB · até 31/12/2099');
    expect((getByLabelText('Quantidade da PO de PRODUTO FIXO (kg)') as HTMLInputElement).value).toBe('18000');
    expect(Array.from(bloco.querySelectorAll('[style]'))).toEqual([]);
  });

  it('marcar chama onAlternar e editar a quantidade chama onQuantidade com o texto digitado', () => {
    const { getByLabelText, onAlternar, onQuantidade } = renderBloco();
    fireEvent.click(getByLabelText('Incluir PRODUTO FIXO na PO'));
    expect(onAlternar).toHaveBeenCalledWith(1);
    fireEvent.change(getByLabelText('Quantidade da PO de PRODUTO FIXO (kg)'), { target: { value: '1234,5' } });
    expect(onQuantidade).toHaveBeenCalledWith(1, '1234,5');
  });

  it('nao elegivel: caixa desabilitada, motivo visivel e sem campo de quantidade', () => {
    const { getByLabelText, queryByLabelText, getByText } = renderBloco({
      dados: dados({ fixos: [fixo({ elegivel: false, motivo: 'O produto está inativo no cadastro do Forecast.' })] }),
    });
    expect((getByLabelText('Incluir PRODUTO FIXO na PO') as HTMLInputElement).disabled).toBe(true);
    expect(getByText('O produto está inativo no cadastro do Forecast.')).toBeTruthy();
    expect(queryByLabelText('Quantidade da PO de PRODUTO FIXO (kg)')).toBeNull();
  });

  it('erro de quantidade so aparece para o item marcado', () => {
    const naoMarcado = renderBloco({ quantidades: { 1: '0' } });
    expect(naoMarcado.queryByText('A quantidade deve ser maior que zero.')).toBeNull();
    naoMarcado.unmount();
    const marcado = renderBloco({ quantidades: { 1: '0' }, marcados: new Set([1]) });
    expect(marcado.getByText('A quantidade deve ser maior que zero.')).toBeTruthy();
    expect((marcado.getByLabelText('Quantidade da PO de PRODUTO FIXO (kg)') as HTMLInputElement).getAttribute('aria-invalid')).toBe('true');
  });

  it('sem vagas: o item ainda nao marcado fica desabilitado com o aviso do limite e o marcado continua liberado', () => {
    const duplo = dados({ fixos: [fixo(), fixo({ productId: 4, nome: 'OUTRO FIXO' })] });
    const { getByLabelText, getByText } = renderBloco({ dados: duplo, vagas: 0, marcados: new Set([1]), quantidades: { 1: '10', 4: '10' } });
    expect((getByLabelText('Incluir OUTRO FIXO na PO') as HTMLInputElement).disabled).toBe(true);
    expect(getByText(/A PO aceita no máximo 50 itens \(esta cotação leva 2 itens juntos\)/)).toBeTruthy();
    expect((getByLabelText('Incluir PRODUTO FIXO na PO') as HTMLInputElement).disabled).toBe(false);
  });

  it('envio em andamento desabilita caixas e campos', () => {
    const { getByLabelText } = renderBloco({ desabilitado: true });
    expect((getByLabelText('Incluir PRODUTO FIXO na PO') as HTMLInputElement).disabled).toBe(true);
    expect((getByLabelText('Quantidade da PO de PRODUTO FIXO (kg)') as HTMLInputElement).disabled).toBe(true);
  });

  it('nota fixa: os itens da cotacao ligados a quinzena vao juntos (a PO e da proposta inteira), com os nomes do grupo', () => {
    const { getByTestId } = renderBloco();
    const nota = getByTestId('po-fixos-nota').textContent ?? '';
    expect(nota).toContain('Os itens desta cotação ligados à quinzena 12-1 vão juntos (a PO é da proposta inteira)');
    expect(nota).toContain('PRODUTO COTADO, OUTRO PRODUTO COTADO');
    expect(nota).toContain('os da cotação não somam');
  });

  it('itens de outra quinzena e avisos de divergencia aparecem como aviso, sem bloquear', () => {
    const { getByTestId, getByText } = renderBloco({
      dados: dados({ outraQuinzena: [{ productId: 9, nome: 'PRODUTO DE OUTRA QUINZENA', snapshotId: 3 }] }),
      avisos: ['Moedas diferentes nesta PO (EUR e USD). O total estimado é mostrado por moeda.'],
    });
    expect(getByTestId('po-fixos-outra-quinzena').textContent).toContain('PRODUTO DE OUTRA QUINZENA');
    expect(getByText('Moedas diferentes nesta PO (EUR e USD). O total estimado é mostrado por moeda.')).toBeTruthy();
  });

  it('disponivel false: so o motivo (role=status), sem tabela nem caixas; sem motivo nao renderiza nada', () => {
    const com = renderBloco({ dados: dados({ disponivel: false, motivo: 'PO já enviada para esta cotação.', cotados: [], fixos: [] }) });
    expect(com.getByTestId('po-fixos-motivo').getAttribute('role')).toBe('status');
    expect(com.getByTestId('po-fixos-motivo').textContent).toBe('PO já enviada para esta cotação.');
    expect(com.queryByTestId('po-fixos')).toBeNull();
    expect(com.queryAllByRole('checkbox')).toHaveLength(0);
    com.unmount();
    const sem = renderBloco({ dados: dados({ disponivel: false, motivo: null, cotados: [], fixos: [] }) });
    expect(sem.container.innerHTML).toBe('');
  });

  it('disponivel mas sem fixo para oferecer: nao renderiza nada', () => {
    const { container } = renderBloco({ dados: dados({ fixos: [] }) });
    expect(container.innerHTML).toBe('');
  });
});
