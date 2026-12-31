/**
 * The file each url of a site is written to. No Node API, since the preview engine refuses
 * a page the build could not write (D49).
 */

import type { Diagnostic, Span } from '@limulus/lemmon-core'

/**
 * The file a page at `url` is written to, relative to the output directory and with
 * `/` separators — a url ending in `/` is a directory, written as its `index.html`
 * (`/feed/the-rebound/` → `feed/the-rebound/index.html`, `/` → `index.html`), and any
 * other names its file (`/feed.xml` → `feed.xml`) — or `undefined` where the url names
 * no file inside the output: not a path from `/`, a query or a fragment, a `.` or `..`
 * or empty segment, or a segment whose percent-decoding holds a separator.
 *
 * Each segment is percent-decoded, since a `url` value is encoded — a space as `%20`,
 * non-ASCII as its UTF-8 bytes — and a file is named by what the encoding stands for,
 * as a server maps a request back to one.
 */
export function outputFile(url: string): string | undefined {
  if (!url.startsWith('/') || /[?#]/.test(url)) return undefined
  const segments = url.slice(1).split('/')
  if (url.endsWith('/')) segments[segments.length - 1] = 'index.html'
  const decoded: string[] = []
  for (const segment of segments) {
    let name: string
    try {
      name = decodeURIComponent(segment)
    } catch {
      return undefined
    }
    if (name === '' || name === '.' || name === '..' || /[/\\]/.test(name)) {
      return undefined
    }
    decoded.push(name)
  }
  return decoded.join('/')
}

/** What a url must be to name a file in the output directory. */
export const URL_RULE =
  'is a path from `/`, without an empty, `.` or `..` segment, a percent-encoded `/` or ' +
  '`\\`, a query, or a fragment'

/**
 * The refusal of the page at `path` whose `url`, given at `span`, names no file: the page
 * is `of` its generator's, as a message says it, where one made it.
 */
export function unwritable(path: string, span: Span, url: string, of = ''): Diagnostic {
  return {
    path,
    span,
    severity: 'error',
    message:
      `the url ${JSON.stringify(url)}${of} names no file in the output directory: ` +
      `a page's url ${URL_RULE}`,
    labels: [],
  }
}
