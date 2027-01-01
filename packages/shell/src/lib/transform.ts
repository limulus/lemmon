/**
 * The document transforms a site's plugins run over each document before it compiles
 * (D44). No Node API, since the preview engine runs them in a browser (D49).
 */

import type { Diagnostic } from '@limulus/lemmon-core'

import { pageSpan } from './diagnostics.ts'
import { findFrontMatter, opensFrontMatter, type Block, type Page } from './front-matter.ts'
import { failure, settle, shown, type Plugin } from './plugins.ts'

/** A document's text as the plugins' transforms left it, and what they did wrong. */
export interface Transformed {
  text: string
  diagnostics: Diagnostic[]
}

/**
 * The text of the document at `path` — `text`, whose front matter read as `page` — once
 * each of `plugins`' {@link Plugin.transformDocument} has run over its body, in the
 * order listed, each given the body the one before returned. The front matter is kept
 * byte for byte, so its spans hold, and the core finds the same block: the same YAML,
 * closed by the same line — which, where its `---` ended the file, ends with the line
 * ending the body starts with.
 *
 * A transform that throws, or returns anything but a string the core can be sent, or a
 * body that would make other front matter of the text ({@link moved}), is an error at
 * the document's front matter, or at its start where it has none, and the document
 * keeps the text it had before that transform, which no later transform is given.
 */
export function transformed(
  path: string,
  text: string,
  page: Page,
  plugins: readonly Plugin[]
): Transformed {
  const transforms = plugins.filter((plugin) => plugin.transformDocument !== undefined)
  if (transforms.length === 0) return { text, diagnostics: [] }
  const block = findFrontMatter(text)
  const prefix = text.slice(0, block?.end ?? 0)
  const frontMatter = frozen(structuredClone(page.loaded.value))
  let body = text.slice(prefix.length)
  for (const plugin of transforms) {
    let made: unknown
    const problem = failure(() => {
      made = plugin.transformDocument!.call(plugin, { path, frontMatter, body })
      if (typeof made !== 'string') {
        return `it returned ${shown(made)} rather than the document's body, a string`
      }
      if (/\p{Cs}/u.test(made)) {
        return 'it returned a body holding a lone surrogate, which has no UTF-8 form'
      }
      return moved(text, block, prefix + made)
    })
    if (problem !== undefined) {
      settle(made)
      const diagnostic: Diagnostic = {
        path,
        span: pageSpan(page),
        severity: 'error',
        message:
          `the \`${plugin.name}\` plugin's \`transformDocument\` failed on this ` +
          `document: ${problem}`,
        labels: [],
      }
      return { text: prefix + body, diagnostics: [diagnostic] }
    }
    body = made as string
  }
  return { text: prefix + body, diagnostics: [] }
}

/**
 * Why `next` — `text` with its body replaced — holds other front matter than `text`,
 * whose block is `block`, if it does: the same YAML closed by the same line, or, where
 * `text` closes none, no block and the same first line. A body can change a closed
 * block only where its closing `---` ended the file, by not starting with a newline; a
 * document with no closed block is the body alone.
 */
function moved(text: string, block: Block | undefined, next: string): string | undefined {
  const after = findFrontMatter(next)
  if (block !== undefined) {
    if (after?.inner.end === block.inner.end) return undefined
    return (
      "it returned a body that does not start with a newline, and the front matter's " +
      'closing `---` ends the file, so that line would no longer close it: start the ' +
      'body with a newline'
    )
  }
  const opens = opensFrontMatter(text)
  if (opensFrontMatter(next) === opens && after === undefined) return undefined
  if (!opens) {
    return (
      'it returned a body opening with a `---` line, which would read as front matter ' +
      'the document does not have'
    )
  }
  const how = after === undefined ? 'drops the `---` line opening' : 'closes'
  return (
    `it returned a body that ${how} the front matter the document leaves unclosed, ` +
    'which the core reports as it stands'
  )
}

/**
 * `value` with every object in it frozen, so that writing to any of it throws in
 * strict-mode code, and changes nothing elsewhere.
 */
function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const inner of Object.values(value)) frozen(inner)
    Object.freeze(value)
  }
  return value
}
