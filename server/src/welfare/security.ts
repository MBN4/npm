// Cryptography, identifiers and abuse protection for the welfare module.
import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';

function deriveKey(label: string): Buffer {
  const base = process.env.WELFARE_DATA_KEY || process.env.JWT_SECRET;
  if (!base) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('WELFARE_DATA_KEY (or JWT_SECRET) must be set in production');
    }
    return crypto.createHash('sha256').update(`nmw-dev-only:${label}`).digest();
  }
  return crypto.createHash('sha256').update(`${base}:${label}`).digest();
}

let encKey: Buffer | null = null;
let macKey: Buffer | null = null;
const getEncKey = () => (encKey ??= deriveKey('welfare-encryption-v1'));
const getMacKey = () => (macKey ??= deriveKey('welfare-hmac-v1'));

/** AES-256-GCM. Output: v1.<iv>.<tag>.<ciphertext> (base64url). */
export function encryptField(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncKey(), iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), ct.toString('base64url')].join('.');
}

export function decryptField(payload: string | null | undefined): string | null {
  if (!payload) return null;
  try {
    const [v, iv, tag, ct] = payload.split('.');
    if (v !== 'v1') return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', getEncKey(), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function keyedHash(value: string): string {
  return crypto.createHmac('sha256', getMacKey()).update(value).digest('hex');
}

/** Human-friendly one-time code without ambiguous characters (no 0/O, 1/I/L). */
export function generateAccessCode(length = 8): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

export function normalizeCode(code: unknown): string {
  return String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function hashAccessCode(code: string): string {
  return keyedHash(`access:${normalizeCode(code)}`);
}

export function verifyAccessCode(code: unknown, hash: string | null | undefined): boolean {
  if (!hash) return false;
  const a = Buffer.from(hashAccessCode(String(code ?? '')), 'hex');
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const requestReference = (id: number) => `NMW-${1000 + id}`;
export const donorCode = (id: number) => `NMW-D-${10000 + id}`;

/** Parses "NMW-1042" (case/space tolerant) back to the row id. */
export function parseRequestReference(ref: unknown): number | null {
  const m = /^\s*NMW-?\s*(\d{4,9})\s*$/i.exec(String(ref ?? ''));
  if (!m) return null;
  const id = Number(m[1]) - 1000;
  return id > 0 ? id : null;
}

export function parseDonorCode(code: unknown): number | null {
  const m = /^\s*NMW-?D-?\s*(\d{5,9})\s*$/i.exec(String(code ?? ''));
  if (!m) return null;
  const id = Number(m[1]) - 10000;
  return id > 0 ? id : null;
}

/** Real client IP behind Vercel's rewrite proxy and Fly's edge. */
export function clientIp(req: Request): string {
  const vercel = req.headers['x-vercel-forwarded-for'];
  const fly = req.headers['fly-client-ip'];
  const pick = (h: string | string[] | undefined) => (Array.isArray(h) ? h[0] : h)?.split(',')[0]?.trim();
  return pick(vercel) || pick(fly) || req.ip || req.socket.remoteAddress || 'unknown';
}

interface Bucket { count: number; resetAt: number }
const buckets = new Map<string, Bucket>();

/**
 * Fixed-window limiter. `perIp` limits each client; `global` is a backstop for the whole
 * endpoint so a botnet rotating addresses still cannot flood the welfare team.
 */
export function rateLimit(name: string, opts: { windowMs: number; perIp: number; global?: number }) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (process.env.WELFARE_DISABLE_RATE_LIMIT === 'true' && process.env.NODE_ENV === 'test') return next();
    const now = Date.now();
    const hit = (key: string, max: number): boolean => {
      const b = buckets.get(key);
      if (!b || now > b.resetAt) {
        buckets.set(key, { count: 1, resetAt: now + opts.windowMs });
        return true;
      }
      if (b.count >= max) return false;
      b.count++;
      return true;
    };
    const ipOk = hit(`${name}:${clientIp(req)}`, opts.perIp);
    const globalOk = opts.global ? hit(`${name}:*`, opts.global) : true;
    if (!ipOk || !globalOk) {
      res.status(429).json({ error: 'Too many attempts. Please wait a few minutes and try again, or call the welfare desk.' });
      return;
    }
    next();
  };
}

export function _resetRateLimits(): void {
  buckets.clear();
}

// Periodically drop expired buckets so the map cannot grow without bound.
setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (now > b.resetAt) buckets.delete(k);
}, 10 * 60 * 1000).unref();
