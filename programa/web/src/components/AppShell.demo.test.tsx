import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AppShell from './AppShell';
import { isModuloOcultoNoDemo } from '@/lib/demoMode';
import { ADMIN_NAV, filterNavByRole, ocultarModulosNoDemo, PRIMARY_NAV, type NavItem } from './navConfig';

vi.mock('@/auth/AuthProvider', () => ({
  useAuth: () => ({ user: { id: 1, name: 'Admin Demo', email: 'a@exemplo.test', role: 'admin' }, logout: vi.fn() }),
}));
vi.mock('@/services/commercialRequests', () => ({
  getCommercialRequestsPendingCount: vi.fn(async () => ({ count: 0 })),
}));
vi.mock('@/services/indentRequests', () => ({
  getIndentRequestsNewCount: vi.fn(async () => ({ count: 0 })),
}));

function renderShell() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/cotacoes']}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/cotacoes" element={<section>pagina-cotacoes</section>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const hrefs = () => screen.getAllByRole('link').map((a) => a.getAttribute('href'));
const principaisSemModulos = ['/', '/cotacoes', '/solicitacoes', '/itens', '/fornecedores', '/forwarders', '/familias', '/relatorios', '/manual'];

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('demo: Forecast e Indent sem entrada na navegacao', () => {
  it('helper: so oculta os dois modulos com VITE_DEMO_MODE=true', () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true');
    expect(isModuloOcultoNoDemo('forecast')).toBe(true);
    expect(isModuloOcultoNoDemo('indent')).toBe(true);
    vi.stubEnv('VITE_DEMO_MODE', '');
    expect(isModuloOcultoNoDemo('forecast')).toBe(false);
    expect(isModuloOcultoNoDemo('indent')).toBe(false);
  });

  it('ocultarModulosNoDemo: tira /forecast e /indent e preserva a ordem das demais entradas', () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true');
    const itens = ocultarModulosNoDemo(filterNavByRole(PRIMARY_NAV, 'admin'));
    expect(itens.map((i) => i.to)).toEqual(principaisSemModulos);
  });

  it('ocultarModulosNoDemo: filtra so o segmento inteiro, /forecasting e /indentation continuam', () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true');
    const icon = PRIMARY_NAV[0]!.icon;
    const entrada: NavItem[] = [
      { to: '/forecast', label: 'Forecast', icon },
      { to: '/forecast/sub', label: 'Forecast sub', icon },
      { to: '/forecasting', label: 'Forecasting', icon },
      { to: '/indent', label: 'Indent', icon },
      { to: '/indent/nova', label: 'Indent nova', icon },
      { to: '/indentation', label: 'Indentation', icon },
      { to: '/itens', label: 'Itens', icon },
    ];
    const saida = ocultarModulosNoDemo(entrada);
    expect(saida.map((i) => i.to)).toEqual(['/forecasting', '/indentation', '/itens']);
  });

  it('fora do demo devolve a mesma lista, incluindo Forecast e Indent', () => {
    vi.stubEnv('VITE_DEMO_MODE', '');
    expect(ocultarModulosNoDemo(PRIMARY_NAV)).toEqual(PRIMARY_NAV);
    expect(ocultarModulosNoDemo(ADMIN_NAV)).toEqual(ADMIN_NAV);
  });

  it('AppShell em demo: sem links Forecast/Indent; Cotacoes, Itens, Fornecedores, Relatorios e Administracao ficam', () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true');
    renderShell();
    const links = hrefs();
    expect(links).not.toContain('/forecast');
    expect(links).not.toContain('/indent');
    expect(screen.queryByRole('link', { name: /Forecast/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Indent/ })).toBeNull();
    for (const to of principaisSemModulos) expect(links).toContain(to);
    for (const item of ADMIN_NAV) expect(links).toContain(item.to);
  });

  it('AppShell sem demo: Forecast e Indent aparecem como antes', () => {
    vi.stubEnv('VITE_DEMO_MODE', '');
    renderShell();
    const links = hrefs();
    expect(links).toContain('/forecast');
    expect(links).toContain('/indent');
    expect(screen.getByRole('link', { name: /Forecast/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Indent/ })).toBeTruthy();
    for (const to of principaisSemModulos) expect(links).toContain(to);
  });
});
