// Tipos compartilhados para a navegação principal.
import type { IconName } from './icons';
import { isModuloOcultoNoDemo } from '@/lib/demoMode';

export interface NavItem {
  to: string;
  label: string;
  icon: IconName;     // chave de ICONS (icons.tsx): icone de traco do mock v68
  end?: boolean;
  group?: 'main' | 'admin';
  roles?: string[];   // se vazio/ausente, todos os papeis veem
  tag?: string;       // selo curto ao lado do rotulo (ex.: 'Beta')
}

// Papeis da equipe COMEX (acesso interno). `comercial` fica de fora: so ve /solicitacoes e o Manual (/manual, so o capitulo Solicitacoes).
export const COMEX_ROLES = ['admin', 'comprador', 'gestor', 'viewer'];

export function isComercialRole(role?: string | null): boolean {
  return role === 'comercial';
}

export const PRIMARY_NAV: NavItem[] = [
  { to: '/',          label: 'Overview',           icon: 'overview', end: true,  group: 'main', roles: COMEX_ROLES },
  { to: '/cotacoes',  label: 'Cotações',           icon: 'cotacoes',             group: 'main', roles: COMEX_ROLES },
  { to: '/solicitacoes', label: 'Solicitações',    icon: 'solicitacoes',             group: 'main', roles: [...COMEX_ROLES, 'comercial'] },
  { to: '/itens',     label: 'Itens',              icon: 'itens',             group: 'main', roles: COMEX_ROLES },
  { to: '/fornecedores', label: 'Fornecedores',    icon: 'fornecedores',             group: 'main', roles: COMEX_ROLES },
  { to: '/forecast',  label: 'Forecast',           icon: 'forecast',             group: 'main', roles: COMEX_ROLES, tag: 'Beta' },
  { to: '/indent',    label: 'Indent',             icon: 'globe',             group: 'main', roles: COMEX_ROLES },
  { to: '/forwarders', label: 'Forwarders',       icon: 'forwarders',             group: 'main', roles: COMEX_ROLES },
  { to: '/familias',  label: 'Famílias',           icon: 'familias',             group: 'main', roles: COMEX_ROLES },
  { to: '/relatorios',label: 'Relatórios',         icon: 'relatorios',             group: 'main', roles: COMEX_ROLES },
  { to: '/manual',    label: 'Manual',             icon: 'ajuda',             group: 'main', roles: [...COMEX_ROLES, 'comercial'] },
];

// Navegacao do IQ Indent (variante da sidebar em /indent/*): Solicitacoes (PR 2), Cotacoes (PR 3) e as 3 paginas de cadastro do PR 1. A Integracao fica no grupo admin (INDENT_ADMIN_NAV).
export const INDENT_NAV: NavItem[] = [
  { to: '/indent/solicitacoes', label: 'Solicitações', icon: 'solicitacoes', group: 'main', roles: COMEX_ROLES },
  { to: '/indent/cotacoes',     label: 'Cotações',     icon: 'cotacoes',     group: 'main', roles: COMEX_ROLES },
  { to: '/indent/catalogo',     label: 'Catálogo',     icon: 'itens',        group: 'main', roles: COMEX_ROLES },
  { to: '/indent/fornecedores', label: 'Fornecedores', icon: 'fornecedores', group: 'main', roles: COMEX_ROLES },
  { to: '/indent/clientes',     label: 'Clientes',     icon: 'usuarios',     group: 'main', roles: COMEX_ROLES },
];

// Administracao do IQ Indent (grupo admin da sidebar em /indent/*): Integracao Pipedrive (PR 5a.4). Equipe COMEX; o viewer so le. `comercial` fica de fora.
export const INDENT_ADMIN_NAV: NavItem[] = [
  { to: '/indent/integracao', label: 'Integração Pipedrive', icon: 'plug', group: 'admin', roles: COMEX_ROLES },
];

export const ADMIN_NAV: NavItem[] = [
  { to: '/usuarios',       label: 'Usuários',         icon: 'usuarios', group: 'admin', roles: ['admin'] },
  { to: '/empresa',        label: 'Empresa',          icon: 'empresa', group: 'admin', roles: ['admin', 'comprador', 'gestor'] },
  { to: '/auditoria',      label: 'Auditoria',        icon: 'auditoria', group: 'admin', roles: ['admin', 'gestor'] },
  { to: '/templates',      label: 'Templates de e-mail', icon: 'templates', group: 'admin', roles: ['admin', 'comprador', 'gestor', 'viewer'] },
];

// Demo: tira da navegacao os modulos Forecast e Indent (entrada principal). Fora do demo devolve a lista intacta.
export function ocultarModulosNoDemo(items: NavItem[]): NavItem[] {
  return items.filter((i) => !(isModuloOcultoNoDemo('forecast') && /^\/forecast(\/|$)/.test(i.to)) && !(isModuloOcultoNoDemo('indent') && /^\/indent(\/|$)/.test(i.to)));
}

export function filterNavByRole(items: NavItem[], role: string | undefined | null): NavItem[] {
  if (!role) return items.filter((i) => !i.roles || i.roles.length === 0);
  return items.filter((i) => !i.roles || i.roles.length === 0 || i.roles.includes(role));
}
