/**
 * What every step of the shell shares about diagnostics: the one test of a list the shell
 * stops on, whether it holds an error, and where one with nothing better to point at
 * stands. No Node API, since the preview engine runs it in a browser (D49).
 */

import type { Diagnostic, Span } from '@limulus/lemmon-core'

import type { Page } from './front-matter.ts'

/** Whether any of `diagnostics` is an error. */
export function hasError(diagnostics: Diagnostic[]): boolean {
  return diagnostics.some((diagnostic) => diagnostic.severity === 'error')
}

/**
 * Where a diagnostic about a page as a whole points: its front matter, or the start of
 * the file where it has none.
 */
export function pageSpan(page: Page): Span {
  return page.loaded.spans[''] ?? FILE_START
}

/** The start of a file, as an empty span: where a file with nothing to point at is placed. */
export const FILE_START: Span = {
  start: 0,
  end: 0,
  range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
}
