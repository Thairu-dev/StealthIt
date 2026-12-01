import { app, net } from 'electron';

/**
 * Uses Chromium's native Windows network stack (Electron `net.fetch`) when
 * running inside Electron — avoiding Node.js Undici's 10s IPv6/keep-alive
 * `fetch failed` timeouts while supporting system proxies, HTTP/2, and Happy
 * Eyeballs IPv4/IPv6 failover. Falls back to global `fetch` under Vitest.
 */
export function appFetch(
  input: string | URL,
  init?: RequestInit
): Promise<Response> {
  if (typeof app?.isReady === 'function' && app.isReady() && typeof net?.fetch === 'function') {
    return net.fetch(typeof input === 'string' ? input : input.toString(), init);
  }
  return fetch(input, init);
}

/** Formats fetch/network errors including nested `cause.code` / `cause.message`. */
export function formatNetworkError(err: unknown, fallback = 'Request failed.'): string {
  if (!(err instanceof Error)) return fallback;
  const cause = (err as Error & { cause?: unknown }).cause;
  if (cause && typeof cause === 'object') {
    const c = cause as { code?: string; message?: string };
    const detail = [c.code, c.message].filter(Boolean).join(': ');
    if (detail && !err.message.includes(detail)) {
      return `${err.message} (${detail})`;
    }
  }
  return err.message || fallback;
}

/** True for transient upstream overload (502/503/504) or pre-stream socket drops. */
export function isTransientAIError(err: unknown): boolean {
  const msg = formatNetworkError(err, '').toLowerCase();
  return (
    msg.includes('(503)') ||
    msg.includes('(502)') ||
    msg.includes('(504)') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('fetch failed') ||
    msg.includes('econnreset') ||
    msg.includes('err_connection_reset') ||
    msg.includes('err_network_changed') ||
    msg.includes('err_timed_out')
  );
}
