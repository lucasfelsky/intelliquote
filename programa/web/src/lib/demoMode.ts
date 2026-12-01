// Ambiente de demonstracao (build com `--mode demo` + web/.env.demo): login local por e-mail/senha, sem Firebase,
// e banner fixo avisando que os dados sao ficticios e os e-mails, simulados.
export function isDemoMode(): boolean {
  return import.meta.env.VITE_DEMO_MODE === 'true';
}

// Modulos sem ponto de entrada na demonstracao: so some o acesso (menu, botoes, links). Rotas, paginas e dados seguem existindo.
export type ModuloOcultoNoDemo = 'forecast' | 'indent';
const MODULOS_OCULTOS_NO_DEMO: readonly ModuloOcultoNoDemo[] = ['forecast', 'indent'];

export function isModuloOcultoNoDemo(modulo: ModuloOcultoNoDemo): boolean {
  return isDemoMode() && MODULOS_OCULTOS_NO_DEMO.includes(modulo);
}
