import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/demoMode', () => ({ isDemoMode: vi.fn() }));

import { isDemoMode } from '@/lib/demoMode';
import DemoBanner from './DemoBanner';

describe('DemoBanner', () => {
  beforeEach(() => {
    vi.mocked(isDemoMode).mockReset();
  });

  it('em DEMO_MODE mostra a faixa com o texto exato', () => {
    vi.mocked(isDemoMode).mockReturnValue(true);
    render(<DemoBanner />);

    const banner = screen.getByRole('status');
    expect(banner.textContent).toBe(
      'Ambiente de demonstração — dados fictícios · e-mails simulados, nada é enviado',
    );
  });

  it('fora de DEMO_MODE nao renderiza nada', () => {
    vi.mocked(isDemoMode).mockReturnValue(false);
    const { container } = render(<DemoBanner />);

    expect(container.firstChild).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });
});
