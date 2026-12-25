/**
 * Pure API base-URL normalization (no React Native / Expo imports, so this
 * module is directly unit-testable in Node).
 *
 * The backend routes all live under `/api/v1/...`, and every caller appends
 * that prefix itself. Users nevertheless paste values like
 * `http://192.168.1.5:8000/api/v1` into the server-address field, which used
 * to produce `.../api/v1/api/v1/demo/...` and silent 404s. Normalization
 * therefore strips a trailing `/api` or `/api/v1` path suffix (repeatedly),
 * drops query/hash, and strips any embedded credentials so they are never
 * stored or sent.
 */

/**
 * Parse and normalize a user-supplied base URL.
 * Returns the normalized `scheme://host[:port][/prefix]` string, or `null`
 * when the input is empty or garbage that cannot be a safe http(s) base URL.
 */
export function parseBaseUrl(input: unknown): string | null {
  if (typeof input !== 'string') return null;

  let raw = input.trim();
  // Tolerate one pair of surrounding quotes from copy/paste.
  if (
    raw.length >= 2 &&
    ((raw.startsWith('"') && raw.endsWith('"')) ||
      (raw.startsWith("'") && raw.endsWith("'")))
  ) {
    raw = raw.slice(1, -1).trim();
  }
  if (!raw) return null;
  // Whitespace, control characters, or backslashes anywhere => garbage.
  if (/[\s\\\u0000-\u001f\u007f]/.test(raw)) return null;

  let candidate: string;
  const schemeMatch = raw.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):(.*)$/);
  if (raw.startsWith('//')) {
    candidate = `http:${raw}`;
  } else if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    const rest = schemeMatch[2];
    if (scheme === 'http' || scheme === 'https') {
      // Accept `http://host`, and repair `http:host` / `http:/host` typos.
      candidate = rest.startsWith('//')
        ? `${scheme}:${rest}`
        : `${scheme}://${rest.replace(/^\/+/, '')}`;
    } else if (/^\d+(\/.*)?$/.test(rest)) {
      // `localhost:8000` / `192.168.1.5:8000/api/v1` — host:port, no scheme.
      candidate = `http://${raw}`;
    } else {
      // ftp:, file:, javascript:, data:, ... are never a valid API base.
      return null;
    }
  } else {
    candidate = `http://${raw}`;
  }

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;

  const hostname = url.hostname.replace(/\.+$/, '');
  if (!hostname) return null;
  if (hostname.startsWith('[')) {
    // IPv6 literal, e.g. [::1]
    if (!/^\[[0-9a-fA-F:.]+\]$/.test(hostname)) return null;
  } else {
    // DNS name / IPv4 / single LAN label. The URL parser happily accepts
    // junk like `garbage!!` as a hostname, so validate the charset/labels.
    const labels = hostname.split('.');
    const labelOk = (label: string) =>
      /^[a-zA-Z0-9_](?:[a-zA-Z0-9_-]*[a-zA-Z0-9_])?$/.test(label);
    if (!labels.every(labelOk)) return null;
  }
  // All-numeric dotted hosts must be a real IPv4 address, not `999.1.1.1`.
  if (/^[\d.]+$/.test(hostname)) {
    const octets = hostname.split('.');
    if (
      octets.length !== 4 ||
      octets.some((o) => o.length === 0 || Number(o) > 255)
    ) {
      return null;
    }
  }

  // Keep a reverse-proxy path prefix, but strip trailing slashes and any
  // trailing `/api` or `/api/v1` suffix (callers append `/api/v1/...`).
  let path = url.pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '');
  for (;;) {
    const stripped = path.replace(/\/(?:api\/v1|api)$/i, '');
    if (stripped === path) break;
    path = stripped.replace(/\/+$/, '');
  }

  // url.host carries the port / IPv6 brackets; credentials, query, and hash
  // are deliberately dropped.
  const host = url.port ? `${hostname}:${url.port}` : hostname;
  const bracketedHost = host.includes(':') && !host.startsWith('[') && url.hostname.includes(':')
    ? url.host
    : host;
  return `${url.protocol}//${bracketedHost}${path}`;
}

/**
 * Normalize `input`, falling back to `fallback` (itself normalized) when the
 * input is empty/garbage. Returns `''` only when neither parses.
 */
export function normalizeBaseUrl(
  input: string | null | undefined,
  fallback?: string | null
): string {
  return parseBaseUrl(input) ?? parseBaseUrl(fallback) ?? '';
}

/**
 * True when `hostOrUrl` is a loopback / private-LAN / link-local /
 * unique-local host (or a single-label / `.local` LAN name) — i.e. the
 * kind of address the demo backend legitimately runs on over plain HTTP.
 * Public DNS names and public IPs return false, as does garbage.
 *
 * Note: Android `usesCleartextTraffic` (app.json) is a GLOBAL cleartext
 * allowance — Expo config cannot scope it to LAN hosts without a native
 * network-security config — so this helper is what lets Settings warn
 * (and require explicit confirmation) before saving a non-private
 * `http://` address. iOS is already scoped via NSAllowsLocalNetworking.
 */
export function isPrivateOrLocalHost(hostOrUrl: unknown): boolean {
  if (typeof hostOrUrl !== 'string') return false;
  let host = hostOrUrl.trim().toLowerCase();
  if (!host) return false;

  const parsed = parseBaseUrl(host);
  if (parsed) {
    try {
      host = new URL(parsed).hostname.toLowerCase();
    } catch {
      return false;
    }
  } else {
    // Bare host[:port][/path] that parseBaseUrl rejected as a base URL
    // (e.g. an IPv6 literal without brackets): strip path/port manually.
    host = host.split('/')[0];
    if (host.startsWith('[') && host.includes(']')) {
      host = host.slice(1, host.indexOf(']'));
    } else if ((host.match(/:/g) || []).length === 1) {
      host = host.split(':')[0];
    }
  }
  host = host.replace(/\.+$/, '').replace(/^\[|\]$/g, '');
  if (!host || !/^[a-z0-9._:-]+$/.test(host)) return false;

  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host.endsWith('.local') || host.endsWith('.lan')) return true;
  // Single-label names only resolve on a local network (mDNS / LAN DNS).
  if (/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(host)) return true;

  // IPv4 (including IPv4-mapped IPv6, handled below by unwrapping).
  const v4 = host.startsWith('::ffff:') ? host.slice('::ffff:'.length) : host;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(v4)) {
    const [a, b] = v4.split('.').map(Number);
    if (a === 127 || a === 10 || a === 0) return true; // loopback/private/this-host
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 169 && b === 254) return true; // link-local
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT / Tailscale
    return false;
  }

  // IPv6 loopback / link-local fe80::/10 / unique-local fc00::/7.
  if (host === '::1' || host === '::') return true;
  if (/^fe[89ab][0-9a-f]?:/.test(host)) return true;
  if (/^f[cd][0-9a-f]{2}:/.test(host)) return true;
  return false;
}

/**
 * True when `input` parses as a plain-HTTP base URL on a NON-private
 * host — the cleartext case Settings must warn about and confirm.
 * HTTPS and private/LAN HTTP (the demo setup) return false.
 */
export function isNonPrivateCleartextUrl(input: unknown): boolean {
  const parsed = parseBaseUrl(input);
  if (!parsed || !parsed.startsWith('http://')) return false;
  return !isPrivateOrLocalHost(parsed);
}
