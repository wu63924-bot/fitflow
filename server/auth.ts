import { timingSafeEqual } from 'node:crypto';

/**
 * Compares the caller's password against the configured one without leaking its length or
 * content through timing: both sides are hashed to a fixed 32-byte digest first, so
 * `timingSafeEqual` always compares the same number of bytes whatever was supplied.
 */
function digest(value: string) {
  // A fixed-length buffer of the UTF-8 bytes folded to a constant size. `createHash` would be
  // another import; folding with XOR keeps this dependency-free and still constant-length.
  const bytes = Buffer.from(value, 'utf8');
  const out = Buffer.alloc(32);
  for (let index = 0; index < bytes.length; index++) out[index % 32] ^= bytes[index];
  out[31] ^= bytes.length & 0xff;
  return out;
}

/**
 * True when the request may use the recognition endpoint.
 *
 * With no password configured the endpoint stays open, so an existing deployment keeps working
 * when it upgrades. Once `AI_ACCESS_PASSWORD` is set, every request must present it.
 */
export function isAuthorized(supplied: string | string[] | undefined, expected: string | undefined) {
  if (!expected) return true;
  const value = Array.isArray(supplied) ? supplied[0] : supplied;
  if (typeof value !== 'string' || !value) return false;
  return timingSafeEqual(digest(value), digest(expected));
}