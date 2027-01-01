/**
 * The preview kit (D49): what a build publishes for an editor to render the site's
 * documents without Node, in the directory the config's `preview` names, and the manifest
 * that says where it is.
 */

import {
  stagingDirectory,
  type DataInput,
  type Diagnostic,
  type JsonValue,
} from '@limulus/lemmon-core'
import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { dirname, extname, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

import type { PreviewSite } from './engine.ts'
import type { LoadedConfig } from '../config.ts'
import { contentHash } from '../content-hash.ts'
import { FILE_START, hasError } from '../diagnostics.ts'
import { moduleUrl } from '../module-url.ts'
import {
  encoder,
  threw,
  validatePlugins,
  type Plugin,
  type PreviewFactory,
  type PreviewHalf,
  type PreviewHooks,
} from '../plugins.ts'
import { hostFor, type Program } from '../program.ts'
import type { AssetFile } from '../providers.ts'

/**
 * The kit's contract with what opens it: the fields of {@link Manifest} and of what the
 * engine exports. A change either cannot read as it stands takes the next number.
 */
export const FORMAT = 1

/**
 * Where the kit's manifest is on every site, whatever directory holds the rest, so that an
 * editor given a site's address alone finds it (RFC 8615), under a name no other tool has.
 */
export const MANIFEST_URL = '/.well-known/net.limulus.lemmon.json'

/**
 * The manifest, the one file of the kit whose name does not change with its content. Each
 * other is named by url, a path from `/`, with a hash of what it holds.
 */
export interface Manifest {
  format: typeof FORMAT
  /** What built the site: `Lemmon 1.0.0`. */
  generator: string
  /** The ES module that exports `open` and `LivePage`. */
  engine: string
  /** The core's `.wasm`, which `open` takes. */
  core: string
  /** The site, as JSON, which `open` takes parsed. */
  site: string
}

/** What a build hands {@link previewKit}. */
export interface KitInput {
  /** Where the manifest's three files are written: the config's `preview`. */
  directory: string
  config: LoadedConfig
  program: Program
  data: DataInput
  /** The core's version. */
  version: string
  generator: string
  /** The asset manifest the site compiled against. */
  assets: Record<string, string>
}

/** The kit's files, none where an error stopped it, and what went wrong. */
export interface Kit {
  files: AssetFile[]
  diagnostics: Diagnostic[]
}

/**
 * The path the kit gives the shell's own declarations, in place of where this machine
 * holds them: from `/`, as no path the walk finds is.
 */
const AMBIENT = '/@limulus/lemmon-shell/ambient.lem'

/**
 * Makes the kit of a site that built without an error. A binding that loads an environment
 * variable is an error there, since the kit is public and a variable may be a secret; a
 * plugin with no preview half that stands for it, and a half that cannot be bundled for a
 * browser, is one at the config's start.
 */
export async function previewKit(input: KitInput): Promise<Kit> {
  const { config, program, data, directory } = input
  const diagnostics: Diagnostic[] = []
  for (const { name, kind, literal, path, span } of program.sources) {
    if (kind !== 'env') continue
    diagnostics.push({
      path,
      span,
      severity: 'error',
      message:
        `\`${name}\` loads the environment variable \`${literal}\`, which the preview kit ` +
        "would publish: a site with one leaves the config's `preview` out",
      labels: [],
    })
  }
  const failed = (message: string) => {
    const at = { path: config.file, span: FILE_START }
    diagnostics.push({ ...at, severity: 'error', message, labels: [] })
  }
  const halves: PreviewHalf[] = []
  const plugins: PreviewSite['plugins'] = []
  const made = new Map<string, PreviewHooks>()
  const compare = (plugin: Plugin, half: PreviewHooks = {}) => {
    const answered = answers(half)
    const missing = answers(plugin).find((answer) => !answered.includes(answer))
    if (missing === undefined) return
    failed(
      `the \`${plugin.name}\` plugin has ${missing}, and no \`preview\` half with one, so a ` +
        'page would preview without it: give it one that runs in a browser, or leave the ' +
        "config's `preview` out"
    )
  }
  for (const plugin of config.plugins) {
    const { name, preview } = plugin
    if (preview === undefined) {
      compare(plugin)
      continue
    }
    try {
      const data = published(preview.data?.() ?? null)
      // The copy the engine makes too, which leaves a class's methods behind.
      made.set(name, { ...(await loaded(preview.module, data)) })
      halves.push(preview)
      plugins.push({ name, data })
    } catch (error) {
      failed(`the \`${name}\` plugin's \`preview\` failed: ${threw(error)}`)
    }
  }
  if (hasError(diagnostics)) return { files: [], diagnostics }
  try {
    validatePlugins([...made].map(([name, half]) => ({ ...half, name })))
  } catch (error) {
    failed(
      `the plugins' \`preview\` halves do not go together: ${(error as Error).message}`
    )
    return { files: [], diagnostics }
  }
  for (const plugin of config.plugins) compare(plugin, made.get(plugin.name))
  if (hasError(diagnostics)) return { files: [], diagnostics }
  let engine: Uint8Array
  try {
    engine = await bundled(halves, dirname(config.file))
  } catch (error) {
    failed(`the preview engine could not be bundled: ${(error as Error).message}`)
    return { files: [], diagnostics }
  }
  const [ambient, ...templates] = program.inputs.templates
  const site: PreviewSite = {
    version: input.version,
    generator: input.generator,
    inputDir: relative(dirname(config.file), config.input).split(sep).join('/'),
    host: hostFor(config.plugins, input.assets),
    templates: [{ ...ambient, path: AMBIENT }, ...templates],
    pages: program.inputs.pages,
    sources: data.sources!,
    plugins,
  }
  const files: AssetFile[] = []
  const add = (stem: string, extension: string, bytes: Uint8Array): string => {
    const url = `${directory}${stem}.${contentHash(bytes)}.${extension}`
    files.push({ url, bytes })
    return url
  }
  const manifest: Manifest = {
    format: FORMAT,
    generator: input.generator,
    engine: add('engine', 'js', engine),
    core: add('core', 'wasm', await readFile(artifact('lemmon-core_bg.wasm'))),
    site: add('site', 'json', encoder.encode(JSON.stringify(site))),
  }
  // Last, so that a write that stops part way leaves no manifest naming a file not there.
  const bytes = Buffer.from(`${JSON.stringify(manifest, undefined, 2)}\n`)
  files.push({ url: MANIFEST_URL, bytes })
  return { files, diagnostics }
}

/** What `hooks` do for a page, as a message names each: a producer key by key. */
function answers({ transformDocument, marks = [] }: PreviewHooks): string[] {
  const transform = transformDocument === undefined ? [] : ['a `transformDocument`']
  const handlers = marks.flatMap(({ name, keys = [], produce, decorate }) => {
    const roles = [produce && 'producer', decorate && 'decorator'].filter(Boolean)
    const of = keys.length === 0 ? [''] : keys.map((key) => ` for \`${key}\``)
    return roles.flatMap((role) => of.map((key) => `a ${role} of \`${name}\` marks${key}`))
  })
  return [...transform, ...handlers]
}

/** `data` as the site file's JSON gives it back, or a throw where that is not the same. */
function published(data: JsonValue): JsonValue {
  const back = JSON.parse(JSON.stringify(data) ?? 'null') as JsonValue
  if (!isDeepStrictEqual(back, data)) {
    throw new TypeError('its `data` returned what JSON does not hold')
  }
  return back
}

/**
 * The half `module` makes of `data`. It is loaded here, though a browser is where it runs,
 * so that what is wrong with it stops the build and not a preview.
 */
async function loaded(module: URL, data: JsonValue): Promise<PreviewHooks> {
  const { default: factory } = (await import(/* @vite-ignore */ module.href)) as {
    default?: PreviewFactory
  }
  if (typeof factory !== 'function') {
    throw new TypeError('its `module` has no function as its default export')
  }
  return factory(data)
}

/**
 * The export conditions the engine is bundled under, by the extension this module runs
 * with: a checkout's own source, where that is what is running.
 */
const CONDITIONS: Record<string, string[]> = { '.ts': ['source'], '.js': [] }

const artifact = (name: string): URL => new URL(name, stagingDirectory())

/**
 * The engine bundled for a browser with the core's glue and each of `halves`, as one
 * minified ES module, for a project at `root`.
 */
async function bundled(halves: readonly PreviewHalf[], root: string): Promise<Uint8Array> {
  const here = import.meta.url
  const from = (module: URL) => `from ${JSON.stringify(fileURLToPath(module))}`
  const contents = [
    `import { open as opened } ${from(moduleUrl('./engine', here))}`,
    `import * as glue ${from(artifact('lemmon-core.js'))}`,
    ...halves.map(({ module }, i) => `import half${i} ${from(module)}`),
    `export { LivePage } ${from(moduleUrl('./live-page', here))}`,
    `export const open = (options) =>`,
    `  opened(glue, [${halves.map((_, i) => `half${i}`).join(', ')}], options)`,
  ].join('\n')
  // Loaded here, so that only a site that publishes a kit loads esbuild for it.
  const { build } = await import('esbuild')
  const { outputFiles } = await build({
    absWorkingDir: root,
    bundle: true,
    conditions: CONDITIONS[extname(here)],
    format: 'esm',
    logLevel: 'silent',
    minify: true,
    platform: 'browser',
    stdin: { contents, resolveDir: root, sourcefile: 'preview-engine.js' },
    write: false,
  })
  return outputFiles[0].contents
}
