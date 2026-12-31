/**
 * The preview kit (D49): what a build publishes for an editor to render the site's
 * documents without Node, in the directory the config's `preview` names, and the manifest
 * that says where it is.
 */

import { stagingDirectory, type DataInput, type Diagnostic } from '@limulus/lemmon-core'
import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { dirname, extname, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { PreviewSite } from './engine.ts'
import type { LoadedConfig } from '../config.ts'
import { contentHash } from '../content-hash.ts'
import { FILE_START, hasError } from '../diagnostics.ts'
import { moduleUrl } from '../module-url.ts'
import { encoder, threw, type PreviewHalf } from '../plugins.ts'
import { HOST, type Program } from '../program.ts'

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

/** A file of the kit, by its url. */
export interface KitFile {
  url: string
  bytes: Uint8Array
}

/** The kit's files, none where an error stopped it, and what went wrong. */
export interface Kit {
  files: KitFile[]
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
 * preview half whose data fails, or that cannot be bundled for a browser, is one at the
 * config's start.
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
  for (const { name, preview } of config.plugins) {
    if (preview === undefined) continue
    halves.push(preview)
    try {
      plugins.push({ name, data: preview.data?.() ?? null })
    } catch (error) {
      failed(`the \`${name}\` plugin's \`preview.data\` failed: ${threw(error)}`)
    }
  }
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
    host: { ...HOST, assets: input.assets },
    templates: [{ ...ambient, path: AMBIENT }, ...templates],
    pages: program.inputs.pages,
    data: { sources: data.sources!, pages: data.pages! },
    plugins,
  }
  const files: KitFile[] = []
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
  const from = (module: string | URL) =>
    `from ${JSON.stringify(module instanceof URL ? fileURLToPath(module) : module)}`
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
