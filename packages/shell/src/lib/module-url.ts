import { extname } from 'node:path'

/**
 * The module at `path`, relative to the one at `from` and named without its extension, as
 * the file it is where `from` runs: `.ts` in a checkout's source, `.js` once built. The
 * build rewrites the extension of an import, and of no other string.
 */
export function moduleUrl(path: string, from: string): URL {
  return new URL(`${path}${extname(from)}`, from)
}
