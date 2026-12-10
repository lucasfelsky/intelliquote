import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { LinkInterno } from './ForecastTrackingLinha';

function Detalhe() {
  const loc = useLocation();
  return (
    <>
      <output data-testid="rota">{loc.pathname}</output>
      <output data-testid="state">{JSON.stringify(loc.state)}</output>
    </>
  );
}

describe('LinkInterno - origem para o botão Voltar', () => {
  it('dentro do Router entrega a tela atual (com filtros) em state.from', () => {
    render(
      <MemoryRouter initialEntries={['/forecast?visao=compras&quinzena=3']}>
        <Routes>
          <Route path="/forecast" element={<LinkInterno to="/cotacoes/7">Ver cotação</LinkInterno>} />
          <Route path="/cotacoes/:id" element={<Detalhe />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('link', { name: 'Ver cotação' }));
    expect(screen.getByTestId('rota').textContent).toBe('/cotacoes/7');
    expect(JSON.parse(screen.getByTestId('state').textContent ?? 'null')).toEqual({
      from: '/forecast?visao=compras&quinzena=3',
    });
  });

  it('fora do Router continua sendo uma âncora simples', () => {
    render(<LinkInterno to="/cotacoes/7">Ver cotação</LinkInterno>);
    expect(screen.getByRole('link', { name: 'Ver cotação' }).getAttribute('href')).toBe('/cotacoes/7');
  });
});
