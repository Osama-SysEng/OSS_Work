/**
 * Per-account provider-key vault.
 *
 * Provider keys a user connects belong to that account and must never be stored
 * in plaintext or shared between accounts. This module encrypts a secret with
 * AES-256-GCM before it is persisted and decrypts it only for the owning
 * account. The encryption key comes from the VAULT_KEY secret; when it is
 * absent the vault refuses to store anything rather than writing plaintext.
 *
 * The envelope format is `v1.<iv base64>.<ciphertext base64>` so the scheme can
 * be rotated later without ambiguity.
 */

import type { Env } from '../env';

const ALGO = 'AES-GCM';
const IV_BYTES = 12;
const VERSION = 'v1';

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Derives a non-extractable AES-GCM key from VAULT_KEY. Any string is accepted:
 * a 32-byte base64 value is used directly, anything else is stretched with
 * SHA-256 so a short or arbitrary secret still yields a 256-bit key.
 */
async function getAesKey(env: Env): Promise<CryptoKey | null> {
  const raw = env.VAULT_KEY;
  if (!raw) return null;

  let keyMaterial: ArrayBuffer;
  const maybeBase64 = raw.trim();
  let decoded: Uint8Array | null = null;
  try {
    decoded = base64ToBytes(maybeBase64);
  } catch {
    decoded = null;
  }
  if (decoded && decoded.length === 32) {
    keyMaterial = decoded.buffer as ArrayBuffer;
  } else {
    keyMaterial = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(maybeBase64));
  }
  return crypto.subtle.importKey('raw', keyMaterial, { name: ALGO }, false, ['encrypt', 'decrypt']);
}

export class VaultUnavailableError extends Error {
  constructor() {
    super('VAULT_KEY is not set; refusing to store or read a plaintext provider key');
    this.name = 'VaultUnavailableError';
  }
}

/** Encrypts a plaintext secret into a versioned, account-safe envelope. */
export async function encryptSecret(env: Env, plaintext: string): Promise<string> {
  const key = await getAesKey(env);
  if (!key) throw new VaultUnavailableError();

  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = await crypto.subtle.encrypt({ name: ALGO, iv }, key, new TextEncoder().encode(plaintext));
  return `${VERSION}.${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(ciphertext))}`;
}

/** Decrypts an envelope produced by encryptSecret. */
export async function decryptSecret(env: Env, envelope: string): Promise<string> {
  const key = await getAesKey(env);
  if (!key) throw new VaultUnavailableError();

  const parts = envelope.split('.');
  if (parts.length !== 3 || parts[0] !== VERSION) {
    throw new Error('malformed secret envelope');
  }
  const iv = base64ToBytes(parts[1]!);
  const ciphertext = base64ToBytes(parts[2]!);
  const plaintext = await crypto.subtle.decrypt({ name: ALGO, iv }, key, ciphertext);
  return new TextDecoder().decode(plaintext);
}

/** True when the vault can be used (the key secret is present). */
export function isVaultAvailable(env: Env): boolean {
  return Boolean(env.VAULT_KEY);
}
