import { createHash } from 'node:crypto'

/** RFC 4648's base32 alphabet, each character's index its value. */
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

/**
 * What names a file by what it holds, as limulus.net's Eleventy build names a bundle: the
 * first eight characters of the base32 of the SHA-256 of `contents`, one after another, a
 * string as UTF-8 — the digest's first 40 bits, five to a character.
 */
export function contentHash(...contents: (string | Uint8Array)[]): string {
  const sha256 = createHash('sha256')
  for (const content of contents) sha256.update(content)
  const digits = sha256.digest().readUIntBE(0, 5).toString(32).padStart(8, '0')
  return [...digits].map((digit) => BASE32[parseInt(digit, 32)]).join('')
}
