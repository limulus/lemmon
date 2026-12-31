/**
 * The urls a stylesheet names, and how one is written over another. No Node API, since the
 * preview engine reads a page's styles in a browser (D49).
 */

import { tokenize, TokenType, type CSSToken } from '@csstools/css-tokenizer'

import type { Located } from './links.ts'

/** How CSS wrote a url: a bare `url(…)`, which is one token, or a string. */
export type CssToken = 'url' | 'string'

/** A url in CSS, where it stands, and the token that holds it, which its offsets span. */
export interface CssLink extends Located {
  /** `url()` or `@import`. */
  at: string
  token: CssToken
}

/**
 * The urls `css` names, each with where it stands: as CSS Syntax tokenizes it, a `url()`
 * written bare or with a string, `src()` with a string, and `@import`'s string or url —
 * so the `url(%23clip)` inside an SVG `data:` URI held in a string is no url of its own.
 * Each stands at `url()` or `@import`, and spans its token, quotes or `url(` and all.
 */
export function cssLinks(css: string): CssLink[] {
  const tokens = tokenize({ css }).filter(
    (token) => token[0] !== TokenType.Whitespace && token[0] !== TokenType.Comment
  )
  const links: CssLink[] = []
  // A token's end is the offset of its last character, where a `Located`'s is past it.
  const link = (token: CSSToken, at: string, kind: CssToken, url: string): CssLink => ({
    url,
    at,
    start: token[2],
    end: token[3] + 1,
    token: kind,
  })
  tokens.forEach((token, i) => {
    const at = imported(tokens[i - 1]) ? '@import' : 'url()'
    if (token[0] === TokenType.URL) links.push(link(token, at, 'url', token[4].value))
    const next = tokens[i + 1] as CSSToken | undefined
    if (next?.[0] !== TokenType.String) return
    if (token[0] === TokenType.Function && /^(?:url|src)$/i.test(token[4].value)) {
      links.push(link(next, at, 'string', next[4].value))
    }
    if (imported(token)) links.push(link(next, '@import', 'string', next[4].value))
  })
  return links
}

/** Whether `token` is `@import`, which a url or a string follows. */
function imported(token: CSSToken | undefined): boolean {
  return token?.[0] === TokenType.AtKeyword && token[4].value.toLowerCase() === 'import'
}

/**
 * `url` as CSS holds it over a url that stood in `token`: as a string, inside `url()`
 * where the url was bare — single-quoted, so that a `style` attribute's double quotes need
 * no escaping, with `'` and `\` escaped, and a newline by its code point, since one would
 * end the string.
 */
export function cssUrl(url: string, token: CssToken): string {
  const string = url
    .replace(/['\\]/g, '\\$&')
    .replace(/[\n\f\r]/g, (newline) => `\\${newline.charCodeAt(0).toString(16)} `)
  return token === 'url' ? `url('${string}')` : `'${string}'`
}
