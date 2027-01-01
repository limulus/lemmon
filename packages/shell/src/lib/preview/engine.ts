/**
 * The preview engine (D49): a site's program and data, as a build captured them, opened in
 * a browser and rendering one edited document at a time as `lem build` would. It is
 * bundled into the preview kit, so nothing it imports may use a Node API.
 */

import {
  instantiate,
  type Core,
  type DataInput,
  type Diagnostic,
  type HostDecl,
  type JsonValue,
  type LoadedValue,
  type SourceFileInput,
  type WasmBoundary,
} from '@limulus/lemmon-core'

import { assert } from '../assert.ts'
import { hasError, pageSpan } from '../diagnostics.ts'
import { readPage } from '../front-matter.ts'
import { outputFile, unwritable } from '../output-file.ts'
import {
  collecting,
  entryOf,
  typedAs,
  type Collecting,
  type CompiledPage,
} from '../pages.ts'
import { resolvePage, type Plugin, type PreviewFactory } from '../plugins.ts'
import { transformed } from '../transform.ts'

/** What a build captured of its site: the kit's site file, as JSON. */
export interface PreviewSite {
  /** The version of `@limulus/lemmon-core` that built the site. */
  version: string
  /** `build.generator`. */
  generator: string
  /** The input directory's path from the config's, which `inputPath` starts with. */
  inputDir: string
  /** The host declaration the build compiled under. */
  host: HostDecl
  templates: SourceFileInput[]
  /** Every page, each document as the plugins' transforms left it. */
  pages: SourceFileInput[]
  /** What the build loaded of each `from` binding. */
  sources: NonNullable<DataInput['sources']>
  /** Each plugin with a preview half, in the config's order, and that half's data. */
  plugins: { name: string; data: JsonValue }[]
}

/** What the kit's engine opens a preview with. */
export interface OpenOptions {
  /** The kit's `.wasm`. */
  core: BufferSource
  /** The kit's site file, parsed. */
  site: PreviewSite
  /** `build.time`: the current time when omitted. */
  now?: Date
}

/** An edited document rendered, or why it could not be. */
export interface PreviewResult {
  /** The page's url, a path from `/`, wherever the document loaded. */
  url?: string
  /** The page, unless an error stopped it. */
  html?: string
  /**
   * What `lem build` would report of this document but its links, and whether another file
   * is written where its page is, neither of which is checked. A position is in the document's text as the plugins' transforms left it: as it was
   * given, for one that only appends.
   */
  diagnostics: Diagnostic[]
}

const decoder = new TextDecoder('utf-8', { ignoreBOM: true })

/**
 * Opens a preview of `options.site` over the glue of the core it was built with, running
 * the plugins `factories` make, one per entry of the site's `plugins`. The kit's own
 * `open` is this with the kit's glue and factories.
 *
 * It rejects where the site does not open, which no edit causes: a kit whose files are
 * not one build's.
 */
export async function open(
  glue: WasmBoundary,
  factories: readonly PreviewFactory[],
  { core: wasm, site, now = new Date() }: OpenOptions
): Promise<Preview> {
  // The build ran each factory with this data, and checked what it made.
  const plugins = site.plugins.map(({ name, data }, i) => ({ ...factories[i](data), name }))
  // Compiled apart from the instantiation, which is synchronous, since a browser may
  // refuse to compile a module this large on its main thread.
  const module = await WebAssembly.compile(wasm)
  return new Preview(instantiate(glue, module, site.version), plugins, site, now)
}

/** A site open for preview: see {@link open}. */
export class Preview {
  readonly #core: Core
  readonly #plugins: readonly Plugin[]
  readonly #site: PreviewSite
  readonly #build: JsonValue
  readonly #globs: Collecting[]
  /** The document the core holds as edited, if any. */
  #edited?: string

  constructor(core: Core, plugins: readonly Plugin[], site: PreviewSite, now: Date) {
    this.#core = core
    this.#plugins = plugins
    this.#site = site
    this.#build = { time: now.toISOString(), generator: site.generator, bodies: {} }
    const first = core.compile(site.templates, site.host)
    this.#globs = collecting(first.sources)
    const second = core.compile(site.pages)
    const diagnostics = [...first.diagnostics, ...second.diagnostics]
    assert(!hasError(diagnostics), 'the build compiled this site with this core')
  }

  /**
   * The page of the document at `path`, relative to the input directory
   * (`feed/a-post/index.md`), were its text `text` and the rest of the site as it was
   * built: a document the site has is replaced, and one it does not is added. Nothing is
   * kept of it: the next render starts from the built site again.
   *
   * It throws for a path that is no document's, and where the core fails, as on front
   * matter nested deeper than it reads: a trap leaves the whole module unable to run
   * again, so the page that loaded it has to be reloaded.
   */
  render(document: { path: string; text: string }): PreviewResult {
    const { path } = document
    if (!path.endsWith('.md')) throw new TypeError(`\`${path}\` is no document: no \`.md\``)
    // As the file would hold it: half a surrogate pair has no UTF-8 form.
    const text = document.text.replace(/\p{Cs}/gu, '\uFFFD')
    const { page, diagnostics } = readPage(path, text, { inputDir: this.#site.inputDir })
    if (page === undefined) return { diagnostics }
    const { text: body, diagnostics: failed } = transformed(path, text, page, this.#plugins)
    diagnostics.push(...failed)
    if (hasError(diagnostics)) return { diagnostics }
    const typed = typedAs({ kind: 'document', path, text: body }, page, this.#globs)
    if ('refused' in typed) return { diagnostics: [...diagnostics, typed.refused] }
    const { url, html, diagnostics: found } = this.#rendered(typed)
    return { url, html, diagnostics: [...diagnostics, ...found] }
  }

  /**
   * Puts back the document an earlier render edited, unless it is the one at `path`, which
   * is about to be compiled over. The core holds the edited one until then, and would read
   * the rest of the site through it: the site's own goes back, or nothing where it has none.
   */
  #restore(path: string): void {
    const edited = this.#edited
    this.#edited = path
    if (edited === undefined || edited === path) return
    const built = this.#site.pages.find((file) => file.path === edited)
    this.#core.compile([built ?? { path: edited, text: '' }])
  }

  /** Renders the document `file`, typed as `page`, in the site as it was built. */
  #rendered({ file, page }: { file: SourceFileInput; page?: CompiledPage }): PreviewResult {
    const { path } = file
    this.#restore(path)
    const { diagnostics, payloads } = this.#core.compile([file])
    if (hasError(diagnostics)) return { diagnostics }
    assert(page !== undefined, 'the core refuses a page typed as nothing')
    const data = this.#with(path, page.binding, entryOf(page))
    diagnostics.push(...this.#core.loadData(data))
    if (hasError(diagnostics)) return { diagnostics }
    const url = this.#core.plan().find((planned) => planned.path === path)?.url
    assert(url !== undefined, 'the document loaded, and the host names the url field')
    if (outputFile(url) === undefined) {
      const span = page.page.loaded.spans.url ?? pageSpan(page.page)
      return { url, diagnostics: [...diagnostics, unwritable(path, span, url)] }
    }
    const rendered = this.#core.render({ path })
    diagnostics.push(...rendered.diagnostics)
    if (rendered.html === null) return { url, diagnostics }
    const resolved = resolvePage(rendered, {
      path,
      plugins: this.#plugins,
      payloads: new Map(payloads.map((payload) => [payload.id, payload])),
    })
    diagnostics.push(...resolved.diagnostics)
    for (const { url: file, plugin, mark } of resolved.files) {
      diagnostics.push({
        path: mark.path,
        span: mark.span,
        severity: 'warning',
        message:
          `the \`${plugin}\` plugin writes the file ${JSON.stringify(file)} in a preview, ` +
          'which has nowhere to serve it, so the page is shown without it',
        labels: [],
      })
    }
    return { url, html: decoder.decode(resolved.bytes), diagnostics }
  }

  /** Releases the site's memory, as `Core.free()` does: nothing renders after it. */
  free(): void {
    this.#core.free()
  }

  /**
   * The built site's data with `entry` as the page at `path`: in the collection `binding`
   * names, in path order, as the walk finds a page; or alone where no glob holds it, since
   * no page can read another that none does.
   */
  #with(path: string, binding: string | undefined, entry: LoadedValue): DataInput {
    const { sources } = this.#site
    const ambient = { build: this.#build }
    if (binding === undefined) return { ambient, sources, pages: [entry] }
    const others = (sources[binding] as LoadedValue[]).filter((page) => page.path !== path)
    const collection = [...others, entry].sort((a, b) => (a.path! < b.path! ? -1 : 1))
    return { ambient, sources: { ...sources, [binding]: collection } }
  }
}
