import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, act } from '@testing-library/react';
import { AuthProvider, useAuth } from './AuthProvider';

vi.mock('firebase/auth', () => ({
  signInWithEmailAndPassword: vi.fn(),
  signOut: vi.fn(),
  onAuthStateChanged: vi.fn(() => () => {}),
}));

vi.mock('@/firebase/client', () => ({ auth: { currentUser: null } }));

vi.mock('@/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), postWithIdToken: vi.fn() },
  ApiError: class ApiError extends Error {},
}));

vi.mock('@/lib/demoMode', () => ({ isDemoMode: vi.fn(() => false) }));

import { onAuthStateChanged, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { api } from '@/api/client';
import { isDemoMode } from '@/lib/demoMode';

let logoutFn: (() => Promise<void>) | null = null;
let loginFn: ((email: string, password: string) => Promise<void>) | null = null;
let currentStatus: string | null = null;

function Probe() {
  const ctx = useAuth();
  logoutFn = ctx.logout;
  loginFn = ctx.login;
  currentStatus = ctx.status;
  return null;
}

function renderProvider() {
  return render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
}

describe('AuthProvider.logout', () => {
  beforeEach(() => {
    localStorage.clear();
    logoutFn = null;
    vi.mocked(isDemoMode).mockReturnValue(false);
    vi.mocked(api.post).mockReset();
    vi.mocked(signOut).mockReset();
    vi.mocked(signOut).mockResolvedValue(undefined);
  });

  it('chama POST /auth/logout com o refresh token ANTES do signOut do Firebase', async () => {
    localStorage.setItem('intelliquote.refreshToken', 'refresh-abc');
    vi.mocked(api.post).mockResolvedValue(undefined);
    renderProvider();

    await act(async () => {
      await logoutFn!();
    });

    expect(api.post).toHaveBeenCalledWith('/api/v1/auth/logout', { refreshToken: 'refresh-abc' });
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.post).mock.invocationCallOrder[0]!).toBeLessThan(
      vi.mocked(signOut).mock.invocationCallOrder[0]!,
    );
    expect(localStorage.getItem('intelliquote.refreshToken')).toBeNull();
  });

  it('falha de rede no logout do servidor nao impede o logout local', async () => {
    localStorage.setItem('intelliquote.refreshToken', 'refresh-abc');
    localStorage.setItem('intelliquote.accessToken', 'access-abc');
    vi.mocked(api.post).mockRejectedValue(new Error('network'));
    renderProvider();

    await act(async () => {
      await logoutFn!();
    });

    expect(signOut).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('intelliquote.refreshToken')).toBeNull();
    expect(localStorage.getItem('intelliquote.accessToken')).toBeNull();
  });

  it('sem refresh token nao chama o servidor, mas faz o logout local', async () => {
    renderProvider();

    await act(async () => {
      await logoutFn!();
    });

    expect(api.post).not.toHaveBeenCalled();
    expect(signOut).toHaveBeenCalledTimes(1);
  });
});

describe('AuthProvider em DEMO_MODE (login local, sem Firebase)', () => {
  const demoSession = {
    user: { id: 1, name: 'Usuario Demo', email: 'demo@example.com', role: 'admin' },
    accessToken: 'access-demo',
    refreshToken: 'refresh-demo',
    expiresIn: 900,
  };

  beforeEach(() => {
    localStorage.clear();
    logoutFn = null;
    loginFn = null;
    currentStatus = null;
    vi.mocked(isDemoMode).mockReturnValue(true);
    vi.mocked(api.get).mockReset();
    vi.mocked(api.post).mockReset();
    vi.mocked(signOut).mockReset();
    vi.mocked(signInWithEmailAndPassword).mockReset();
    vi.mocked(onAuthStateChanged).mockClear();
  });

  it('login chama POST /api/v1/auth/login, guarda os tokens e NUNCA usa signInWithEmailAndPassword', async () => {
    vi.mocked(api.post).mockResolvedValue(demoSession);
    renderProvider();

    await act(async () => {
      await loginFn!('demo@example.com', 'senha-de-teste');
    });

    expect(api.post).toHaveBeenCalledWith('/api/v1/auth/login', {
      email: 'demo@example.com',
      password: 'senha-de-teste',
    });
    expect(signInWithEmailAndPassword).not.toHaveBeenCalled();
    expect(localStorage.getItem('intelliquote.accessToken')).toBe('access-demo');
    expect(localStorage.getItem('intelliquote.refreshToken')).toBe('refresh-demo');
    expect(currentStatus).toBe('authenticated');
  });

  it('falha de login propaga o erro e nao autentica', async () => {
    vi.mocked(api.post).mockRejectedValue(new Error('Credenciais invalidas.'));
    renderProvider();

    await act(async () => {
      await expect(loginFn!('demo@example.com', 'errada-errada')).rejects.toThrow('Credenciais invalidas.');
    });

    expect(localStorage.getItem('intelliquote.accessToken')).toBeNull();
    expect(currentStatus).toBe('unauthenticated');
  });

  it('nao assina o Firebase; sem access token fica unauthenticated sem chamar /me', async () => {
    renderProvider();
    await act(async () => {});

    expect(onAuthStateChanged).not.toHaveBeenCalled();
    expect(api.get).not.toHaveBeenCalled();
    expect(currentStatus).toBe('unauthenticated');
  });

  it('com access token guardado valida a sessao por GET /v1/auth/me', async () => {
    localStorage.setItem('intelliquote.accessToken', 'access-demo');
    vi.mocked(api.get).mockResolvedValue({ user: demoSession.user });
    renderProvider();
    await act(async () => {});

    expect(api.get).toHaveBeenCalledWith('/v1/auth/me');
    expect(onAuthStateChanged).not.toHaveBeenCalled();
    expect(currentStatus).toBe('authenticated');
  });

  it('/me recusado limpa a sessao local', async () => {
    localStorage.setItem('intelliquote.accessToken', 'access-vencido');
    vi.mocked(api.get).mockRejectedValue(new Error('401'));
    renderProvider();
    await act(async () => {});

    expect(localStorage.getItem('intelliquote.accessToken')).toBeNull();
    expect(currentStatus).toBe('unauthenticated');
  });

  it('logout chama POST /auth/logout mas nao chama o signOut do Firebase', async () => {
    localStorage.setItem('intelliquote.refreshToken', 'refresh-demo');
    vi.mocked(api.post).mockResolvedValue(undefined);
    renderProvider();

    await act(async () => {
      await logoutFn!();
    });

    expect(api.post).toHaveBeenCalledWith('/api/v1/auth/logout', { refreshToken: 'refresh-demo' });
    expect(signOut).not.toHaveBeenCalled();
    expect(localStorage.getItem('intelliquote.refreshToken')).toBeNull();
  });
});
