// Ambiente de demonstracao (build com `--mode demo` + web/.env.demo): login local por e-mail/senha, sem Firebase,
// e banner fixo avisando que os dados sao ficticios e os e-mails, simulados.
export function isDemoMode(): boolean {
  return import.meta.env.VITE_DEMO_MODE === 'true';
}
