/**
 * The preview engine (D49): a site's program and data, as a build captured them, opened in
 * a browser and rendering one edited document at a time as `lem build` would. It is
 * bundled into the preview kit, so nothing it imports may use a Node API.
 */

import {
  instantiate,
  type CodePayload,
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
import { hasError } from '../diagnostics.ts'
import { readPage } from '../front-matter.ts'
import { collecting, entryOf, typedAs, type Collecting } from '../pages.ts'
import {
  claimsOf,
  resolvePage,
  validatePlugins,
  type Plugin,
  type PreviewFactory,
} from '../plugins.ts'
import { transformed } from '../transform.ts'

/** What a build captured of its site: the kit's site file, as JSON. */
export interface PreviewSite {
  /** The version of `@limulus/lemmon-core` that built the site. */
  version: string
  /** `build.generator`. */
  generator: string
  /** The input directory's path from the config's, which `inputPath` starts with. */
  inputDir: string
  /** The host declaration without its mark claims, which are the {@link plugins}'. */
  host: HostDecl
  templates: SourceFileInput[]
  /** Every page, each document as the plugins' transforms left it. */
  pages: SourceFileInput[]
  /** What the build loaded, without `build`. */
  data: Required<Pick<DataInput, 'sources' | 'pages'>>
  /** Each plugin with a preview half, in the config's order, and that half's data. */
  plugins: { name: string; data: JsonValue }[]
}

/** What the kit's engine opens a preview with. */
export interface OpenOptions {
  /** The kit's `.wasm`: its bytes, or the module they compile to. */
  core: BufferSource | WebAssembly.Module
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
   * What `lem build` would report of this document but its links, which are not checked.
   * A position is in the document's text as the plugins' transforms left it: as it was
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
 * not one build's, or a preview half that is no plugin.
 */
export async function open(
  glue: WasmBoundary,
  factories: readonly PreviewFactory[],
  { core: wasm, site, now = new Date() }: OpenOptions
): Promise<Preview> {
  const plugins = validatePlugins(
    site.plugins.map(({ name, data }, i) => ({ name, ...factories[i](data) }))
  )
  // Compiled apart from the instantiation, which is synchronous, since a browser may
  // refuse to compile a module this large on its main thread.
  const module = wasm instanceof WebAssembly.Module ? wasm : await WebAssembly.compile(wasm)
  return new Preview(instantiate(glue, module, site.version), plugins, site, now)
}

/** A site open for preview: see {@link open}. */
export class Preview {
  readonly #core: Core
  readonly #plugins: readonly Plugin[]
  readonly #site: PreviewSite
  readonly #build: JsonValue
  readonly #globs: Collecting[]
  readonly #payloads = new Map<string, CodePayload>()

  constructor(core: Core, plugins: readonly Plugin[], site: PreviewSite, now: Date) {
    this.#core = core
    this.#plugins = plugins
    this.#site = site
    this.#build = { time: now.toISOString(), generator: site.generator, bodies: {} }
    const host = { ...site.host, marks: claimsOf(plugins) }
    const first = core.compile(site.templates, host)
    this.#globs = collecting(first.sources)
    const second = core.compile(site.pages)
    this.#keep(second.payloads)
    const diagnostics = [...first.diagnostics, ...second.diagnostics]
    const failure = diagnostics.find(({ severity }) => severity === 'error')
    if (failure !== undefined) {
      core.free()
      throw new Error(`the site does not compile: ${failure.path}: ${failure.message}`)
    }
  }

  /**
   * The page of the document at `path`, relative to the input directory
   * (`feed/a-post/index.md`), were its text `text` and the rest of the site as it was
   * built: a document the site has is replaced, and one it does not is added. Nothing is
   * kept of it: the next render starts from the built site again.
   *
   * It throws for a path that is no document's, and where the core trapped, which leaves
   * the whole module unable to run again: the page that loaded it has to be reloaded.
   */
  render({ path, text }: { path: string; text: string }): PreviewResult {
    if (!path.endsWith('.md')) throw new TypeError(`\`${path}\` is no document: no \`.md\``)
    const { page, diagnostics } = readPage(path, text, { inputDir: this.#site.inputDir })
    if (page === undefined) return { diagnostics }
    const { text: body, diagnostics: failed } = transformed(path, text, page, this.#plugins)
    diagnostics.push(...failed)
    if (hasError(diagnostics)) return { diagnostics }
    const typed = typedAs({ kind: 'document', path, text: body }, page, this.#globs)
    if ('refused' in typed) return { diagnostics: [...diagnostics, typed.refused] }
    const compiled = this.#core.compile([typed.file])
    diagnostics.push(...compiled.diagnostics)
    if (hasError(diagnostics)) return { diagnostics }
    this.#keep(compiled.payloads)
    assert(typed.page !== undefined, 'the core refuses a page typed as nothing')
    const data = this.#with(path, typed.page.binding, entryOf(typed.page))
    diagnostics.push(...this.#core.loadData(data))
    if (hasError(diagnostics)) return { diagnostics }
    const url = this.#core.plan().find((planned) => planned.path === path)?.url
    const rendered = this.#core.render({ path })
    diagnostics.push(...rendered.diagnostics)
    if (rendered.html === null) return { url, diagnostics }
    const marks = { path, plugins: this.#plugins, payloads: this.#payloads }
    const resolved = resolvePage(rendered, marks)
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

  /** Keeps each code block's payload, which a render names by an id made of its content. */
  #keep(payloads: readonly CodePayload[]): void {
    for (const payload of payloads) this.#payloads.set(payload.id, payload)
  }

  /**
   * The built site's data with `entry` as the page at `path`, in the collection `binding`
   * names or among the pages no glob holds, in path order, as the walk finds a page.
   */
  #with(path: string, binding: string | undefined, entry: LoadedValue): DataInput {
    const { sources, pages } = this.#site.data
    const placed = (list: readonly LoadedValue[]) =>
      [...list.filter((other) => other.path !== path), entry].sort((a, b) =>
        a.path! < b.path! ? -1 : 1
      )
    const ambient = { build: this.#build }
    if (binding === undefined) return { ambient, sources, pages: placed(pages) }
    const collection = placed(sources[binding] as LoadedValue[])
    return { ambient, sources: { ...sources, [binding]: collection }, pages }
  }
}
