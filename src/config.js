import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const currentFile = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(currentFile), '..');

function loadEnvironmentFile() {
  const environmentPath = path.join(rootDir, '.env');
  if (!fs.existsSync(environmentPath)) return;
  const content = fs.readFileSync(environmentPath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator <= 0) continue;
    const key = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).trim().replace(/^['\"]|['\"]$/g, '');
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadEnvironmentFile();

function readNumber(name, fallback) {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const configuredSecret = process.env.JWT_SECRET?.trim();
const developmentSecret = crypto.createHash('sha256').update(`${rootDir}:grade-viva-dev`).digest('hex');

export const config = Object.freeze({
  rootDir,
  publicDir: path.join(rootDir, 'public'),
  databasePath: path.resolve(rootDir, process.env.DATABASE_PATH || './data/grade-viva.sqlite'),
  host: process.env.HOST || '127.0.0.1',
  port: readNumber('PORT', 3333),
  jwtSecret: configuredSecret && configuredSecret.length >= 32 ? configuredSecret : developmentSecret,
  usingDevelopmentSecret: !(configuredSecret && configuredSecret.length >= 32),
  accessTokenMinutes: readNumber('ACCESS_TOKEN_MINUTES', 15),
  refreshTokenDays: readNumber('REFRESH_TOKEN_DAYS', 7),
  cookieSecure: String(process.env.COOKIE_SECURE || 'false').toLowerCase() === 'true',
  bodyLimitBytes: 1024 * 1024
});
