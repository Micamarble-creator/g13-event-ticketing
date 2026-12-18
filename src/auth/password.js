import crypto from 'node:crypto';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  const raw = String(storedHash || '');
  const parts = raw.split(':');

  if (parts.length === 3 && parts[0] === 'scrypt') {
    const [, salt, keyHex] = parts;
    const derived = crypto.scryptSync(password, salt, 64);
    const keyBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== keyBuf.length) return false;
    return crypto.timingSafeEqual(derived, keyBuf);
  }

  if (parts.length === 2 && parts[0] === 'sha256') {
    const legacySecret = process.env.G13_SECRET || 'g13-addis-cap-secret-2026';
    const legacyDigest = crypto.createHash('sha256').update(password + legacySecret).digest('hex');
    const a = Buffer.from(parts[1], 'hex');
    const b = Buffer.from(legacyDigest, 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  return false;
}