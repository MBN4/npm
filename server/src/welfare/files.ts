// Private file storage for request documents and donor photos.
// Files are written next to the SQLite database (the Fly.io volume), never into a public
// folder, and are only streamed back through authenticated, permission-checked routes.
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import type Database from 'better-sqlite3';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export function uploadDir(): string {
  const base = process.env.WELFARE_UPLOAD_DIR
    || path.join(path.dirname(path.resolve(process.env.DB_PATH || path.join(process.cwd(), 'data', 'nmp.sqlite'))), 'welfare-uploads');
  if (!fs.existsSync(base)) fs.mkdirSync(base, { recursive: true, mode: 0o700 });
  return base;
}

/** Multer keeps the file in memory; we verify the real content type before anything touches disk. */
export const welfareUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 40, fieldSize: 8 * 1024 }
});

type Kind = 'request_document' | 'donor_photo';

function sniffMime(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buf.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  return null;
}

const ALLOWED: Record<Kind, string[]> = {
  request_document: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
  donor_photo: ['image/jpeg', 'image/png', 'image/webp']
};

export class UploadError extends Error {}

export function storeUpload(db: Database.Database, kind: Kind, file: Express.Multer.File | undefined): number | null {
  if (!file || !file.buffer || file.size === 0) return null;
  const mime = sniffMime(file.buffer);
  if (!mime || !ALLOWED[kind].includes(mime)) {
    throw new UploadError(kind === 'donor_photo'
      ? 'Photo must be a JPG, PNG or WebP image'
      : 'Document must be a PDF, JPG, PNG or WebP file');
  }
  const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'application/pdf': '.pdf' }[mime];
  const storageName = crypto.randomBytes(18).toString('hex') + ext;
  fs.writeFileSync(path.join(uploadDir(), storageName), file.buffer, { mode: 0o600 });
  const sha = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const original = (file.originalname || '').replace(/[^\w.\- ]/g, '_').slice(0, 120);
  const r = db.prepare(
    'INSERT INTO welfare_files (kind, storage_name, original_name, mime_type, size_bytes, sha256) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(kind, storageName, original, mime, file.size, sha);
  return Number(r.lastInsertRowid);
}

export function readStoredFile(db: Database.Database, id: number) {
  const row = db.prepare('SELECT * FROM welfare_files WHERE id = ? AND deleted_at IS NULL').get(id) as
    | { id: number; storage_name: string; original_name: string; mime_type: string; kind: Kind }
    | undefined;
  if (!row) return null;
  const full = path.join(uploadDir(), path.basename(row.storage_name));
  if (!fs.existsSync(full)) return null;
  return { ...row, fullPath: full };
}

export function deleteStoredFile(db: Database.Database, id: number | null | undefined): void {
  if (!id) return;
  const row = db.prepare('SELECT storage_name FROM welfare_files WHERE id = ?').get(id) as { storage_name: string } | undefined;
  if (row) {
    try { fs.unlinkSync(path.join(uploadDir(), path.basename(row.storage_name))); } catch { /* already gone */ }
  }
  db.prepare('UPDATE welfare_files SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?').run(id);
}
