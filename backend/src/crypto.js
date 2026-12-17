import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

let warned = false;

function getKey() {
  const raw = process.env.ENCRYPTION_KEY;
  if (!raw) return null;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
  const b64 = Buffer.from(raw, 'base64');
  if (b64.length === 32) return b64;
  // Any other passphrase: derive a stable 32-byte key.
  return createHash('sha256').update(raw).digest();
}

/** Encrypts a sessionid before it is stored. Never store it in plain text in production. */
export function encryptSecret(plain) {
  const key = getKey();
  if (!key) {
    if (!warned) {
      warned = true;
      console.warn('[crypto] ENCRYPTION_KEY is not set — storing session in plain text (DEV ONLY). Set ENCRYPTION_KEY in production.');
    }
    return 'plain:' + Buffer.from(String(plain)).toString('base64');
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

export function decryptSecret(stored) {
  if (!stored) return '';
  if (stored.startsWith('plain:')) {
    return Buffer.from(stored.slice('plain:'.length), 'base64').toString('utf8');
  }
  const key = getKey();
  if (!key) throw new Error('ENCRYPTION_KEY is required to decrypt a stored session.');
  const [, ivHex, tagHex, dataHex] = stored.split(':');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]).toString('utf8');
}
