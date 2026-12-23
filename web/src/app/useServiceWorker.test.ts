// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useServiceWorker } from './useServiceWorker';

/** Opens the app in a browser tab, or in its own window as an installed app does. */
function openedAs(display: 'browser' | 'standalone') {
  vi.stubGlobal('matchMedia', (media: string) => ({
    matches: media === `(display-mode: ${display})`,
  }));
}

describe('useServiceWorker', () => {
  beforeEach(() => {
    openedAs('browser');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('registers under the base path, with a matching scope', () => {
    const register = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { serviceWorker: { register } });
    renderHook(() => useServiceWorker());
    // NEXT_PUBLIC_BASE_PATH and NEXT_PUBLIC_BUILD_ID are unset outside a build; a build inlines literals.
    expect(register).toHaveBeenCalledWith('/sw.js?build=', { scope: '/' });
  });

  // A new script URL per build is what installs a new worker, and with it a new cache.
  it('names the build in the script URL', () => {
    vi.stubEnv('NEXT_PUBLIC_BASE_PATH', '/ExposureBuddy');
    vi.stubEnv('NEXT_PUBLIC_BUILD_ID', 'build-42');
    const register = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { serviceWorker: { register } });
    renderHook(() => useServiceWorker());
    expect(register).toHaveBeenCalledWith(
      '/ExposureBuddy/sw.js?build=build-42',
      { scope: '/ExposureBuddy/' },
    );
  });

  it('registers once, however often the page re-renders', () => {
    const register = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { serviceWorker: { register } });
    const { rerender } = renderHook(() => useServiceWorker());

    rerender();
    rerender();

    expect(register).toHaveBeenCalledOnce();
  });

  it('does nothing when the browser has no serviceWorker support', () => {
    vi.stubGlobal('navigator', {});
    expect(() => renderHook(() => useServiceWorker())).not.toThrow();
  });

  describe('and the storage the worker lives in', () => {
    function visit(persist?: () => Promise<boolean>) {
      const register = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal('navigator', {
        serviceWorker: { register },
        storage: { persist },
      });
      renderHook(() => useServiceWorker());
    }

    // An evicted worker no longer answers the share target, and the browser would post the photos to the host.
    it('asks the browser to keep it once the app is installed', () => {
      openedAs('standalone');
      const persist = vi.fn().mockResolvedValue(true);
      visit(persist);
      expect(persist).toHaveBeenCalledOnce();
    });

    it('does not ask in a browser tab, where Firefox would ask the visitor', () => {
      const persist = vi.fn().mockResolvedValue(true);
      visit(persist);
      expect(persist).not.toHaveBeenCalled();
    });

    it('carries on when the browser refuses with an error', async () => {
      openedAs('standalone');
      const persist = vi.fn().mockRejectedValue(new TypeError('refused'));
      visit(persist);
      // An unhandled rejection would fail the run.
      await vi.waitFor(() => expect(persist).toHaveBeenCalled());
    });

    it('carries on where the browser has no way to ask', () => {
      openedAs('standalone');
      expect(() => visit()).not.toThrow();
      vi.stubGlobal('navigator', {
        serviceWorker: { register: vi.fn().mockResolvedValue(undefined) },
      });
      expect(() => renderHook(() => useServiceWorker())).not.toThrow();
    });
  });

  it('reports a failed registration rather than swallowing it', async () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    const failure = new Error('registration failed');
    const register = vi.fn().mockRejectedValue(failure);
    vi.stubGlobal('navigator', { serviceWorker: { register } });
    renderHook(() => useServiceWorker());
    await vi.waitFor(() => expect(consoleError).toHaveBeenCalled());
    expect(consoleError).toHaveBeenCalledWith(
      'Service worker registration failed:',
      failure,
    );
    consoleError.mockRestore();
  });
});
