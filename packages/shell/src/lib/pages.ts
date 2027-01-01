/**
 * What makes a page of the site of a document or a page template: the glob that collects
 * it, the record it compiles as, and its entry in the envelope a load takes. No Node API,
 * since the preview engine types an edited document by it in a browser (D49).
 */

import type {
  Diagnostic,
  FromBinding,
  LoadedValue,
  SourceFileInput,
} from '@limulus/lemmon-core'
import picomatch from 'picomatch'

import { pageSpan } from './diagnostics.ts'
import { findFrontMatter, opensFrontMatter, type Page } from './front-matter.ts'
import type { DocumentEntry, TemplateEntry } from './walk.ts'

/**
 * The file whose top-level bindings are `site` (D30, D36): every collection, data file
 * and environment value a site loads is declared there, relative to the input.
 */
export const BINDINGS_FILE = 'site.lem'

/** A page as it was compiled: the record it is, and the glob that holds it. */
export interface CompiledPage {
  page: Page
  /**
   * The record the page was compiled as: the one its own `type:` named, else the one
   * the glob that holds it collects. Every page has one, since the shell refuses a page
   * with neither (D48).
   */
  record: string
  /** The `from` binding whose glob holds the page, if one does. */
  binding?: string
}

/** A `from` binding whose glob collects pages, and what tells that it holds a path. */
export interface Collecting {
  source: FromBinding
  matches: (path: string) => boolean
}

/** The bindings of `sources` that collect pages, in order. */
export function collecting(sources: readonly FromBinding[]): Collecting[] {
  return sources
    .filter((source) => source.collects !== undefined)
    .map((source) => ({
      source,
      // The walk matches passthrough globs case-insensitively, as Eleventy does, and a
      // case-insensitive file system cannot tell `Posts/` from `posts/`: a collection
      // glob matches the same way, or one spelling of a directory would collect and
      // the other be refused as untyped.
      matches: picomatch(source.literal, { dot: true, nocase: true }),
    }))
}

/**
 * A page as the core compiles it, with what it was compiled as — which one whose front
 * matter never closes has none of, since the core refuses it — or why it has no type.
 */
export type TypedPage =
  { file: SourceFileInput; page?: CompiledPage } | { refused: Diagnostic }

/**
 * The page `entry`, whose front matter read as `page`, as the second compile call takes
 * it: as the record its own `type:` names, else the one the glob of `globs` holding it
 * collects. A page two globs hold, and one with no record (D48), is refused.
 */
export function typedAs(
  entry: DocumentEntry | TemplateEntry,
  page: Page,
  globs: readonly Collecting[]
): TypedPage {
  const { path, text } = entry
  const holders = globs.filter(({ matches }) => matches(path))
  if (holders.length > 1) {
    return {
      refused: heldTwice(
        path,
        page,
        holders.map(({ source }) => source)
      ),
    }
  }
  const binding = holders.at(0)?.source
  const record = page.record?.name ?? binding?.collects
  if (record === undefined) {
    // A document whose front matter never closes reads as having none, and the core
    // refuses it in its own words once it has the text; refused here as untyped, it
    // would be told to add the `type:` it may already have.
    if (opensFrontMatter(text) && findFrontMatter(text) === undefined) {
      return { file: { path, text } }
    }
    return { refused: untyped(path, entry.kind, page) }
  }
  const file: SourceFileInput = { path, text, record }
  if (page.record !== undefined) {
    const { start, end } = page.record.span
    file.recordSpan = { start, end }
  }
  return { file, page: { page, record, binding: binding?.name } }
}

/**
 * A compiled page's entry in the envelope: its front matter as loaded, with its `for:`
 * key beside it where it has one (D43) — a glob's member too, which the core refuses at
 * the key, since no glob can hold a generator.
 */
export function entryOf({ page }: CompiledPage): LoadedValue {
  return page.for === undefined ? page.loaded : { ...page.loaded, for: page.for }
}

/**
 * A page two collecting globs match. The core loads a page once, since one path is one
 * render, so the shell refuses it at the page — at its `type:` where it has one, else
 * at its front matter — with a label at each binding.
 */
function heldTwice(path: string, page: Page, holders: FromBinding[]): Diagnostic {
  const names = LIST.format(holders.map((source) => `\`${source.name}\``))
  return {
    path,
    span: page.record?.span ?? pageSpan(page),
    severity: 'error',
    message:
      `the globs of ${names} each match this page, ` +
      'and a page belongs to one collection',
    labels: holders.map((source) => ({
      path: source.path,
      span: source.span,
      message: `\`${source.literal}\` matches it`,
    })),
  }
}

/** How a message lists names: `a and b`, `a, b, and c`. */
export const LIST = new Intl.ListFormat('en', { type: 'conjunction' })

/**
 * The refusal of a page no `type:` and no glob types (D48): it has no schema to check
 * its front matter and no layout to render it through, so the second call never has it.
 * One with a `for:` key is refused at the key instead, in D43's words, since a
 * generator with no type has none to make its pages of — and a document is no generator
 * at all, said in the core's words for a document it is given with the key, as the
 * mistake is the same whether or not the page has a type. A generator with a record
 * goes to the core, which checks the key at load and refuses one a glob holds.
 */
function untyped(path: string, kind: 'document' | 'template', page: Page): Diagnostic {
  if (page.for !== undefined) {
    return {
      path,
      span: page.for.spans[''],
      severity: 'error',
      message:
        kind === 'document'
          ? 'a document is one page, of its own prose, so it takes no `for:` key: a ' +
            'generator is a page template'
          : '`for:` makes this page a generator, and a generator names the type of its ' +
            'pages with `type:`',
      labels: [],
    }
  }
  return {
    path,
    span: pageSpan(page),
    severity: 'error',
    message:
      `no glob in \`${BINDINGS_FILE}\` collects this page, and it names no \`type:\`, so ` +
      'nothing checks its front matter or gives it a layout: give it a `type:`, or add a ' +
      `glob to \`${BINDINGS_FILE}\` that collects it`,
    labels: [],
  }
}
