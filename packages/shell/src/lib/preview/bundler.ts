/** `bundler()`'s preview half (D49), and the handlers its two halves share. */

import { cssLinks, cssUrl } from '../css-links.ts'
import type { PluginHandler, PreviewHooks } from '../plugins.ts'

/**
 * The url path the `styles` bundles are written under: inside `/assets/immutable/`,
 * which a CDN may cache forever, since a bundle's name changes whenever its bytes do.
 */
export const BUNDLES = '/assets/immutable/bundle/'

export const scripts: PluginHandler = {
  name: 'scripts',
  produce: ({ marks, fragments }) => {
    // A fragment is the URL as `<lem.…>` prints one, escaped for an attribute already.
    const html = fragments
      .map((fragment) => `<script type="module" src="${fragment.text}"></script>`)
      .join('\n')
    return marks.map(() => html)
  },
}

export const head: PluginHandler = {
  name: 'head',
  produce: ({ marks, fragments }) => {
    const html = fragments.map((fragment) => fragment.text).join('\n')
    return marks.map(() => html)
  },
}

/**
 * The `styles` producer of a preview, which has nowhere to serve a stylesheet from: every
 * `styles` mark becomes a `<style>` holding what the bundle would, and nothing where the
 * page collected no styles.
 */
const styles: PluginHandler = {
  name: 'styles',
  produce: ({ marks, fragments }) => {
    if (fragments.length === 0) return marks.map(() => '')
    const html = `<style>${inlined(fragments.map(({ text }) => text).join('\n'))}</style>`
    return marks.map(() => html)
  },
}

/** An origin no stylesheet names, to resolve a relative url against and drop. */
const ORIGIN = 'http://bundle.invalid'

/**
 * `css` as a page's `<style>` holds what the bundle at {@link BUNDLES} would: each url
 * relative to the bundle made a path from `/`, since the page is elsewhere, and a
 * `</style`, which would end the element, escaped as CSS strings and urls read it.
 */
function inlined(css: string): string {
  let text = ''
  let from = 0
  for (const { url, start, end, token } of cssLinks(css)) {
    if (/^[/#]/.test(url) || URL.canParse(url)) continue
    const { pathname, search, hash } = new URL(url, ORIGIN + BUNDLES)
    text += css.slice(from, start) + cssUrl(pathname + search + hash, token)
    from = end
  }
  return (text + css.slice(from)).replace(/<\/(?=style)/gi, '<\\/')
}

export default (): PreviewHooks => ({ marks: [styles, scripts, head] })
