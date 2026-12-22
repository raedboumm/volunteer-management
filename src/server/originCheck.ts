/**
 * Same-origin check for browser requests that carry an `Origin` header.
 *
 * The scheme is intentionally NOT compared. When the app runs behind a
 * TLS-terminating reverse proxy, Express sees plain HTTP (`req.protocol` is
 * "http") unless `TRUST_PROXY` is configured, while the browser sends
 * `Origin: https://...`. Comparing schemes would reject every same-origin
 * POST/PUT/PATCH/DELETE in that setup. The host (including port) is what
 * distinguishes our own pages from a third-party site.
 */
export function isSameOriginRequest(
  requestOrigin: string,
  hostHeader: string | undefined
): boolean {
  const host = hostHeader?.trim().toLowerCase();
  if (!host) return false;
  try {
    return new URL(requestOrigin).host.toLowerCase() === host;
  } catch {
    return false;
  }
}

/**
 * Returns a warning message when the app looks like it is running behind a
 * reverse proxy (forwarding headers present) but TRUST_PROXY is not set, which
 * makes every client share the proxy's IP for login rate limiting.
 */
export function detectMissingTrustProxy(
  headers: Record<string, string | string[] | undefined>,
  trustProxy: boolean | number | string
): string | null {
  if (trustProxy !== false) return null;
  if (!headers['x-forwarded-for'] && !headers['x-forwarded-proto']) return null;
  return (
    '[config] Proxy headers (X-Forwarded-*) were received but TRUST_PROXY is not set. ' +
    'All clients will share the proxy IP for login rate limiting (10 attempts / 15 min in total) ' +
    'and request.protocol will be "http". Set TRUST_PROXY to the number of proxies in front of the app (e.g. 1).'
  );
}
