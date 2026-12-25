import { randomBytes, timingSafeEqual } from 'node:crypto';

export const BIND_HOST = '127.0.0.1';

const ALLOWED_HOSTNAMES = ['127.0.0.1', 'localhost'];

export function cookieName(port: number): string {
  return `difftab_token_${port}`;
}

export function createSecret(): string {
  return randomBytes(32).toString('base64url');
}

export function composeToken(port: number, secret: string): string {
  return `${port}.${secret}`;
}

export function sessionUrl(port: number, token: string): string {
  return `http://${BIND_HOST}:${port}/?token=${encodeURIComponent(token)}`;
}

export function isHostAllowed(host: string | undefined, port: number): boolean {
  if (!host) return false;
  return ALLOWED_HOSTNAMES.some((name) => host === `${name}:${port}`);
}

export function isOriginAllowed(origin: string | undefined, port: number): boolean {
  if (!origin) return true;
  return ALLOWED_HOSTNAMES.some((name) => origin === `http://${name}:${port}`);
}

export function readCookieToken(header: string | undefined, port: number): string | null {
  if (!header) return null;
  const wanted = cookieName(port);
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === wanted) return part.slice(eq + 1).trim();
  }
  return null;
}

export function tokensMatch(presented: string | null | undefined, expected: string): boolean {
  if (!presented) return false;
  const a = Buffer.from(presented, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "connect-src 'self'",
    "img-src 'self' data:",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; '),
};

export const SVG_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

export function tokenCookie(port: number, token: string): string {
  return `${cookieName(port)}=${token}; Path=/; HttpOnly; SameSite=Strict`;
}
