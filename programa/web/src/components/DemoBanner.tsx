import { isDemoMode } from '@/lib/demoMode';

export const DEMO_BANNER_TEXT =
  'Ambiente de demonstração — dados fictícios · e-mails simulados, nada é enviado';

// Faixa fixa no topo (inclusive na tela de login) so no build de demonstracao. Estilo inline com os tokens de aviso
// do app (`--tone-warning-*`): nao mexe no globals.css.
export default function DemoBanner() {
  if (!isDemoMode()) return null;
  return (
    <div
      role="status"
      data-testid="demo-banner"
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 2000,
        padding: '6px 12px',
        textAlign: 'center',
        fontSize: '0.8125rem',
        fontWeight: 600,
        lineHeight: 1.3,
        background: 'var(--tone-warning-bg)',
        color: 'var(--tone-warning-fg-strong)',
        borderBottom: '1px solid var(--tone-warning-border-strong)',
      }}
    >
      {DEMO_BANNER_TEXT}
    </div>
  );
}
