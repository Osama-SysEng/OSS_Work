/**
 * Nightly encrypted state export (brief 12.x backups).
 *
 * The core exports its own state every night, encrypted, so the user keeps a
 * copy they control. Two privacy rules are hard:
 *
 *   1. The backup key (BACKUP_KEY) is separate from the provider-key vault key.
 *      A leaked backup key must not unlock stored provider keys, and vice versa.
 *   2. The export never contains key material. It carries project metadata,
 *      specs and knowledge entries only ΓÇö provider keys live encrypted inside
 *      the account Durable Objects and are not part of any export.
 *
 * When BACKUP_KEY is absent the export refuses to run (it never writes
 * plaintext), and the failure is recorded honestly.
 */

import type { Env } from '../env.ts';

/** Envelope format: v1.<iv b64>.<ciphertext b64> ΓÇö same shape as the vault. */
const BACKUP_PREFIX = 'v1';
const RETENTION_DAYS = 14;

export class BackupKeyMissingError extends Error {
  constructor() {
    super('BACKUP_KEY is not configured; refusing to write an unencrypted backup');
    this.name = 'BackupKeyMissingError';
  }
}

function b64encode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function b64decode(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export interface BackupSnapshot {
  version: 1;
  generated_at: string;
  /** Row counts per exported table, for an honest manifest. */
  manifest: Record<string, number>;
  data: Record<string, unknown[]>;
}

/**
 * Builds the export snapshot from D1. Only metadata tables are included; the
 * query is bounded so a huge database cannot blow the export.
 */
export async function buildBackupSnapshot(env: Env, now: Date = new Date()): Promise<BackupSnapshot> {
  const tables = ['projects', 'specs', 'knowledge_entries'] as const;
  const data: Record<string, unknown[]> = {};
  const manifest: Record<string, number> = {};
  for (const table of tables) {
    const { results } = await env.DB.prepare(`SELECT * FROM ${table} LIMIT 5000`).all();
    data[table] = results ?? [];
    manifest[table] = (results ?? []).length;
  }
  return { version: 1, generated_at: now.toISOString(), manifest, data };
}

/** Encrypts a snapshot with AES-256-GCM under BACKUP_KEY. */
export async function encryptBackup(env: Env, snapshot: BackupSnapshot): Promise<string> {
  const keyBytes = await deriveBackupKey(env);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await importCryptoKey(keyBytes);
  const plaintext = new TextEncoder().encode(JSON.stringify(snapshot));
  const ciphertext = await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  return `${BACKUP_PREFIX}.${b64encode(iv)}.${b64encode(new Uint8Array(ciphertext))}`;
}

/** Decrypts a backup envelope. Used by restore tooling and tests. */
export async function decryptBackup(env: Env, envelope: string): Promise<BackupSnapshot> {
  const [prefix, ivPart, ctPart] = envelope.split('.');
  if (prefix !== BACKUP_PREFIX || !ivPart || !ctPart) {
    throw new Error('malformed backup envelope');
  }
  const keyBytes = await deriveBackupKey(env);
  const key = await importCryptoKey(keyBytes);
  const plaintext = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64decode(ivPart) },
    key,
    b64decode(ctPart),
  );
  return JSON.parse(new TextDecoder().decode(plaintext)) as BackupSnapshot;
}

async function deriveBackupKey(env: Env): Promise<ArrayBuffer> {
  const raw = env.BACKUP_KEY;
  if (!raw) throw new BackupKeyMissingError();
  // SHA-256 so an arbitrary secret still yields a 256-bit key (same principle
  // as the provider-key vault, but with its own separate key).
  return globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
}

async function importCryptoKey(keyBytes: ArrayBuffer): Promise<CryptoKey> {
  return globalThis.crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

export interface BackupResult {
  stored: boolean;
  key: string | null;
  size_bytes: number;
  manifest: Record<string, number>;
  /** How many backups past retention were deleted by this run. */
  pruned_count?: number;
  error?: string;
}

/**
 * The nightly routine: snapshot, encrypt, store in R2 under backups/, and
 * prune beyond the retention window. Never throws ΓÇö a failed backup is
 * recorded, because a failed backup must not take the cron down silently.
 */
export async function runNightlyBackup(env: Env, now: Date = new Date()): Promise<BackupResult> {
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  try {
    const snapshot = await buildBackupSnapshot(env, now);
    const envelope = await encryptBackup(env, snapshot);
    const key = `backups/backup-${stamp}.enc`;
    await env.ARTIFACTS_BUCKET.put(key, envelope, {
      customMetadata: { generated_at: now.toISOString(), version: '1' },
    });
    const pruned = await pruneOldBackups(env, now);
    return {
      stored: true,
      key,
      size_bytes: envelope.length,
      manifest: snapshot.manifest,
      pruned_count: pruned.length,
    };
  } catch (error) {
    return {
      stored: false,
      key: null,
      size_bytes: 0,
      manifest: {},
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Deletes backups older than the retention window; returns deleted keys. */
async function pruneOldBackups(env: Env, now: Date): Promise<string[]> {
  const cutoff = now.getTime() - RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const deleted: string[] = [];
  let cursor: string | undefined;
  do {
    const listing = await env.ARTIFACTS_BUCKET.list({ prefix: 'backups/', cursor, limit: 1000 });
    for (const object of listing.objects) {
      const uploaded = object.uploaded instanceof Date ? object.uploaded.getTime() : Date.parse(String(object.uploaded));
      if (uploaded < cutoff) {
        await env.ARTIFACTS_BUCKET.delete(object.key);
        deleted.push(object.key);
      }
    }
    cursor = listing.truncated ? listing.cursor : undefined;
  } while (cursor);
  return deleted;
}
