/**
 * Ambiente de demonstracao (DEMO_MODE=true): e-mails simulados, jobs internos e
 * integracoes externas desligados. Le a env a CADA chamada (testavel com vi.stubEnv).
 */
export function isDemoMode(): boolean {
  return process.env.DEMO_MODE?.trim().toLowerCase() === 'true';
}
