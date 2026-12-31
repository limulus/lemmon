import type {
  CodePayload,
  Core,
  Diagnostic,
  FromBinding,
  HostDecl,
  SourceFileInput,
} from '@limulus/lemmon-core'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { hasError } from './diagnostics.ts'
import { BINDINGS_FILE, collecting, typedAs, type CompiledPage } from './pages.ts'
import { claimsOf, type Plugin } from './plugins.ts'
import type { Site } from './site.ts'

/**
 * The environment the standard shell declares (D30): `site` the bindings of
 * {@link BINDINGS_FILE}, `page` a `Page` and `build` a `Build` — both declared by
 * {@link AMBIENT_FILE} — every page rendered through its `layout` field and placed by
 * its `url`, and a generated page's neighbours filled into its `prev` and `next` where
 * its type declares them (D43). It is the ambient part alone: the mark claims and the
 * asset manifest are a site's plugins', which {@link hostFor} adds.
 */
export const HOST: HostDecl = {
  ambient: { site: { bindingsOf: BINDINGS_FILE }, page: 'Page', build: 'Build' },
  document: 'page',
  entry: 'layout',
  url: 'url',
  neighbours: ['prev', 'next'],
}

/**
 * The declaration a site whose config lists `plugins` compiles under: {@link HOST} with
 * what their handlers claim (D42), and `assets`, the manifest their asset hooks
 * returned (D38, D44). The claims are sent even when there are none, so a site listing
 * no plugins is warned at every mark, which nothing will fill: only a host with no
 * handlers at all — a playground, an editor — omits them, and hears nothing.
 */
export function hostFor(
  plugins: readonly Plugin[],
  assets: Record<string, string> = {}
): HostDecl {
  return { ...HOST, assets, marks: claimsOf(plugins) }
}

/**
 * The shell's own declarations, `Page`, `Build` and `Code` (docs/language.md §Ambient
 * types), compiled with every program. A file rather than a string so that a
 * diagnostic labelled at one of them — a page type redeclaring `url` as a `string` —
 * names a place an author can open.
 *
 * Its path is also the path the core knows it by: absolute, which no file the walk
 * finds can be, so a site's own `ambient.lem` is a template like any other rather than
 * a second file at one path.
 */
export const AMBIENT_FILE = fileURLToPath(new URL('ambient.lem', packageRoot()))

/**
 * This package's directory: the nearest one at or above this module that holds a
 * `package.json`. Searched rather than counted in `../`s because this module runs
 * from `src/lib/` under the source condition and from `dist/esm/lib/` once built.
 */
function packageRoot(): URL {
  let dir = new URL('./', import.meta.url)
  while (!existsSync(new URL('package.json', dir))) dir = new URL('../', dir)
  return dir
}

/**
 * A site that cannot be compiled for a reason no source file can carry a span for,
 * naming the file to blame.
 */
export class SiteError extends Error {
  readonly file: string

  constructor(file: string, message: string) {
    super(`${file}: ${message}`)
    this.name = 'SiteError'
    this.file = file
  }
}

/** A site's program, compiled and resident in the core it was compiled in. */
export interface Program {
  /** Every `from` binding the program declares, as the core reported them. */
  sources: FromBinding[]
  /** Every page, by path, in path order. */
  pages: Map<string, CompiledPage>
  /**
   * Every code block's payload, by the id a render's mark names it with (D42): what a
   * handler is given beside the id. The second compile call reports them all, since a
   * code block is markdown and documents compile only there.
   */
  payloads: Map<string, CodePayload>
  /**
   * What each compile call was given, {@link AMBIENT_FILE} first among the templates, for
   * a preview to compile again (D49).
   */
  inputs: { templates: SourceFileInput[]; pages: SourceFileInput[] }
}

/** What compiling a site found: its program, unless an error stopped it, and why. */
export interface Compiled {
  program?: Program
  diagnostics: Diagnostic[]
}

/**
 * Compiles `site` into `core`, in the two calls a page's record needs (step 3 of the
 * build pipeline). The first compiles {@link AMBIENT_FILE} and every template — those
 * without front matter, {@link BINDINGS_FILE} among them, and the page templates too,
 * with no record, so that what a page template defines is in the index a layout is
 * compiled against — under the declaration {@link hostFor} makes of the config's
 * plugins and `assets`, the manifest their asset hooks returned. It reports the `from`
 * bindings and the record each glob collects. The second compiles every page —
 * documents and page templates — matched against the collecting globs, as its record.
 * An error in the first call stops the second, since no page can be typed without the
 * globs; a warning does not. A page that no `type:` and no glob types is an error, and
 * is left out of the second call (D48): at its `for:` key where it has one (D43), else
 * at its front matter.
 *
 * Documents compile only in the second call, so what a document (`.md`) defines is
 * invisible to every template, with front matter or without: the first call is where
 * a template is checked, and no document is in it.
 *
 * The text of {@link AMBIENT_FILE}, which this reads, is recorded in `texts` by its
 * path, as a build records every text its diagnostics may be placed in.
 *
 * @throws {SiteError} when the input has no {@link BINDINGS_FILE}: the declaration
 *   names it whatever the site holds, and without it no glob matches anything, so
 *   every page would be refused for having no type, far from the cause.
 */
export async function compileSite(
  core: Core,
  site: Site,
  texts: Map<string, string>,
  assets: Record<string, string> = {}
): Promise<Compiled> {
  const templates: SourceFileInput[] = []
  const pageTemplates = new Set<string>()
  for (const entry of site.entries) {
    if (entry.kind !== 'template') continue
    templates.push({ path: entry.path, text: entry.text })
    if (entry.page) pageTemplates.add(entry.path)
  }
  if (!templates.some((t) => t.path === BINDINGS_FILE && !pageTemplates.has(t.path))) {
    throw new SiteError(
      join(site.config.input, BINDINGS_FILE),
      'no bindings file: a site declares its collections and data in a `site.lem` ' +
        'without front matter here, and an empty one declares none'
    )
  }
  const ambient: SourceFileInput = {
    path: AMBIENT_FILE,
    text: await readFile(AMBIENT_FILE, 'utf8'),
  }
  texts.set(ambient.path, ambient.text)
  templates.unshift(ambient)
  const first = core.compile(templates, hostFor(site.config.plugins, assets))
  if (hasError(first.diagnostics)) return { diagnostics: first.diagnostics }
  // A page template compiles again in the second call, as its record, and reports its
  // warnings there; its first, recordless compile would report them twice.
  const diagnostics = first.diagnostics.filter((d) => !pageTemplates.has(d.path))
  const globs = collecting(first.sources)
  const pages = new Map<string, CompiledPage>()
  const files: SourceFileInput[] = []
  for (const entry of site.entries) {
    if (entry.kind !== 'document' && entry.kind !== 'template') continue
    const page = site.pages.get(entry.path)
    if (page === undefined) continue
    const typed = typedAs(entry, page, globs)
    if ('refused' in typed) {
      diagnostics.push(typed.refused)
      continue
    }
    if (typed.page !== undefined) pages.set(entry.path, typed.page)
    files.push(typed.file)
  }
  if (hasError(diagnostics)) return { diagnostics }
  const second = core.compile(files)
  diagnostics.push(...second.diagnostics)
  if (hasError(diagnostics)) return { diagnostics }
  const payloads = new Map(second.payloads.map((payload) => [payload.id, payload]))
  const inputs = { templates, pages: files }
  return { program: { sources: first.sources, pages, payloads, inputs }, diagnostics }
}
