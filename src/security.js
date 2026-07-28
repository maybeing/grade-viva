import crypto from 'node:crypto';
import { config } from './config.js';

function encodeBase64Url(value) {
  return Buffer.from(value).toString('base64url');
}

function decodeBase64Url(value) {
  return Buffer.from(value, 'base64url').toString('utf8');
}

export function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

export function validatePassword(password) {
  const value = String(password || '');
  if (value.length < 8) return 'A senha deve possuir pelo menos 8 caracteres.';
  if (!/[a-z]/.test(value)) return 'A senha deve possuir uma letra minúscula.';
  if (!/[A-Z]/.test(value)) return 'A senha deve possuir uma letra maiúscula.';
  if (!/[0-9]/.test(value)) return 'A senha deve possuir um número.';
  return null;
}

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { salt, hash: derived };
}

export function verifyPassword(password, salt, expectedHash) {
  const actual = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export function createAccessToken(user) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    sub: user.id,
    org: user.organizationId,
    role: user.roleId,
    iat: now,
    exp: now + config.accessTokenMinutes * 60,
    typ: 'access'
  };
  const header = { alg: 'HS256', typ: 'JWT' };
  const encodedHeader = encodeBase64Url(JSON.stringify(header));
  const encodedPayload = encodeBase64Url(JSON.stringify(payload));
  const signature = crypto.createHmac('sha256', config.jwtSecret)
    .update(`${encodedHeader}.${encodedPayload}`)
    .digest('base64url');
  return `${encodedHeader}.${encodedPayload}.${signature}`;
}

export function verifyAccessToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  const expected = crypto.createHmac('sha256', config.jwtSecret)
    .update(`${header}.${payload}`)
    .digest();
  let actual;
  try {
    actual = Buffer.from(signature, 'base64url');
  } catch {
    return null;
  }
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
  try {
    const parsed = JSON.parse(decodeBase64Url(payload));
    const now = Math.floor(Date.now() / 1000);
    if (parsed.typ !== 'access' || !parsed.sub || parsed.exp <= now) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function createRefreshToken() {
  return crypto.randomBytes(48).toString('base64url');
}

export function hashRefreshToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

export function parseCookies(header) {
  const cookies = {};
  String(header || '').split(';').forEach(part => {
    const index = part.indexOf('=');
    if (index <= 0) return;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    cookies[key] = decodeURIComponent(value);
  });
  return cookies;
}

export function refreshCookie(token) {
  const maxAge = config.refreshTokenDays * 24 * 60 * 60;
  return [
    `gv_refresh=${encodeURIComponent(token)}`,
    'Path=/api/auth',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAge}`,
    config.cookieSecure ? 'Secure' : null
  ].filter(Boolean).join('; ');
}

export function clearRefreshCookie() {
  return [
    'gv_refresh=',
    'Path=/api/auth',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=0',
    config.cookieSecure ? 'Secure' : null
  ].filter(Boolean).join('; ');
}
