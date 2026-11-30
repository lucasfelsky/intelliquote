// Executa o <script> real de public/portal.html e public/credit-portal.html com um `window` falso (so a
// location muda) e confere para qual base de API o GET inicial vai. No ambiente demo (Hosting demo) a API
// e a mesma origem (rewrite /api/**); em producao (Hosting) continua o Cloud Run; nunca producao a partir do host demo.
import { afterEach, describe, expect, it, vi } from 'vitest';
import portalHtml from '../../../public/portal.html?raw';
import creditPortalHtml from '../../../public/credit-portal.html?raw';

const PROD_API = 'https://intelliquote-api-705697815580.southamerica-east1.run.app/api';
const TOKEN = 'x'.repeat(43);

const PAGES: Array<{ name: string; html: string; apiPath: string }> = [
  { name: 'portal.html', html: portalHtml, apiPath: 'portal' },
  { name: 'credit-portal.html', html: creditPortalHtml, apiPath: 'credit-portal' },
];

// [hostname, origin, base esperada]
const CASES: Array<[string, string, string]> = [
  ['intelliquote-demo.web.app', 'https://intelliquote-demo.web.app', 'https://intelliquote-demo.web.app/api'],
  ['intelliquote-demo.firebaseapp.com', 'https://intelliquote-demo.firebaseapp.com', 'https://intelliquote-demo.firebaseapp.com/api'],
  ['intelliquote.portal-comex.com', 'https://intelliquote.portal-comex.com', PROD_API],
  ['intelliquote.web.app', 'https://intelliquote.web.app', PROD_API],
  ['evil-intelliquote-demo.web.app', 'https://evil-intelliquote-demo.web.app', PROD_API],
  ['intelliquote-demo.web.app.example.com', 'https://intelliquote-demo.web.app.example.com', PROD_API],
  ['localhost', 'http://localhost:3000', 'http://localhost:3000/api'],
  ['127.0.0.1', 'http://127.0.0.1:3000', 'http://127.0.0.1:3000/api'],
  ['x.southamerica-east1.run.app', 'https://x.southamerica-east1.run.app', 'https://x.southamerica-east1.run.app/api'],
];

function firstFetchUrl(html: string, hostname: string, origin: string): Promise<string> {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const scriptText = parsed.querySelector('script')?.textContent ?? '';
  parsed.querySelector('script')?.remove();
  document.body.innerHTML = parsed.body.innerHTML;

  const fetchMock = vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) }));
  vi.stubGlobal('fetch', fetchMock);
  const fakeWindow = {
    location: { hostname, origin, search: `?token=${TOKEN}` },
    scrollTo: () => undefined,
  };
  new Function('window', scriptText)(fakeWindow);

  return vi
    .waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
    })
    .then(() => String((fetchMock.mock.calls[0] as unknown[])[0]));
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe.each(PAGES)('$name: base da API por host', ({ html, apiPath }) => {
  it.each(CASES)('host %s -> GET em %s', async (hostname, origin, apiBase) => {
    const url = await firstFetchUrl(html, hostname, origin);

    expect(url).toBe(`${apiBase}/${apiPath}/${TOKEN}`);
  });

  it('host demo nunca chama a API de producao nem *.run.app', async () => {
    for (const host of ['intelliquote-demo.web.app', 'intelliquote-demo.firebaseapp.com']) {
      const url = await firstFetchUrl(html, host, `https://${host}`);

      expect(url).not.toContain('run.app');
      expect(url.startsWith(`https://${host}/api/${apiPath}/`)).toBe(true);
    }
  });
});

describe('hosts demo nos arquivos (lista explicita, sem heuristica)', () => {
  it('portal.html: os 2 pontos de apiBase (GET e POST /respond) consultam DEMO_HOSTS', () => {
    expect(portalHtml).toContain("const DEMO_HOSTS = ['intelliquote-demo.web.app', 'intelliquote-demo.firebaseapp.com'];");
    expect(portalHtml.split('DEMO_HOSTS.indexOf(window.location.hostname) !== -1')).toHaveLength(3);
  });

  it('credit-portal.html: o ponto de apiBase consulta DEMO_HOSTS', () => {
    expect(creditPortalHtml).toContain("const DEMO_HOSTS = ['intelliquote-demo.web.app', 'intelliquote-demo.firebaseapp.com'];");
    expect(creditPortalHtml.split('DEMO_HOSTS.indexOf(window.location.hostname) !== -1')).toHaveLength(2);
  });
});
