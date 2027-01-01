import type { Diagnostic } from '@limulus/lemmon-core'
import { dirname } from 'node:path'

import { isPlainObject, type LoadedConfig } from './config.ts'
import { FILE_START } from './diagnostics.ts'
import {
  encoder,
  fields,
  isContent,
  isName,
  shown,
  threw,
  type Assets,
  type AssetsContext,
} from './plugins.ts'

/** A file an {@link Plugin.assets} hook built, or the preview kit's, to claim and write. */
export interface AssetFile {
  /** The url the hook named, as it named it. */
  url: string
  bytes: Uint8Array
  /** The plugin whose hook built it: none for the kit's. */
  plugin?: string
}

/** What the plugins' asset hooks built: the manifest and files, and what went wrong. */
export interface Provided {
  /** Every plugin's manifest, merged in the order the plugins are listed. */
  manifest: Record<string, string>
  /** The plugin that mapped each logical path of {@link manifest}, by that path. */
  mappedBy: ReadonlyMap<string, string>
  /** Every plugin's files, in the order the plugins and their files are listed. */
  files: AssetFile[]
  diagnostics: Diagnostic[]
}

const ASSETS_FIELDS: readonly string[] = ['manifest', 'files'] satisfies (keyof Assets)[]

/**
 * Calls each of the config's plugins' {@link Plugin.assets} hooks, in the order listed,
 * awaiting each, and merges what they built — for a build that `writes` its output, or
 * for a check that does not, in the environment `env`, which the hooks are given as one
 * frozen copy.
 *
 * Each failure is an error at the start of the config file, which lists the plugin:
 * a hook that throws or rejects, or returns anything but {@link Assets} — a manifest
 * that does not map non-empty strings to non-empty strings, files that are not a string
 * or bytes by url, a field it does not have — and a logical path two plugins both map,
 * naming both. A hook that fails adds nothing, and the others still run.
 */
export async function provided(
  config: LoadedConfig,
  { writes, env }: Pick<AssetsContext, 'writes' | 'env'>
): Promise<Provided> {
  const mappedBy = new Map<string, string>()
  const result: Provided = { manifest: {}, mappedBy, files: [], diagnostics: [] }
  const frozenEnv = Object.freeze({ ...env })
  const at = (message: string) => {
    result.diagnostics.push({
      path: config.file,
      span: FILE_START,
      severity: 'error',
      message,
      labels: [],
    })
  }
  for (const plugin of config.plugins) {
    if (plugin.assets === undefined) continue
    const failed = `the \`${plugin.name}\` plugin's \`assets\` hook failed`
    const { input, output } = config
    const context = { root: dirname(config.file), input, output, writes, env: frozenEnv }
    let made: unknown
    try {
      made = await plugin.assets.call(plugin, context)
    } catch (error) {
      at(`${failed}: ${threw(error)}`)
      continue
    }
    const problem = unbuilt(made)
    if (problem !== undefined) {
      at(`${failed}: ${problem}`)
      continue
    }
    const { manifest = {}, files = {} } = made as Assets
    for (const [path, url] of Object.entries(manifest)) {
      const first = mappedBy.get(path)
      if (first === undefined) {
        mappedBy.set(path, plugin.name)
        result.manifest[path] = url
        continue
      }
      at(
        `the plugins \`${first}\` and \`${plugin.name}\` both map the asset \`${path}\`; ` +
          'an asset ships at one URL'
      )
    }
    for (const [url, content] of Object.entries(files)) {
      const bytes = typeof content === 'string' ? encoder.encode(content) : content
      result.files.push({ url, bytes, plugin: plugin.name })
    }
  }
  return result
}

/** What is wrong with `made` as an asset hook's result, if anything. */
function unbuilt(made: unknown): string | undefined {
  if (!isPlainObject(made)) {
    return `it returned ${shown(made)} rather than a plain object, \`{manifest?, files?}\``
  }
  for (const field of Object.keys(made)) {
    if (!ASSETS_FIELDS.includes(field)) {
      return (
        `it returned \`${field}\`, which this shell does not read; it returns ` +
        fields(ASSETS_FIELDS)
      )
    }
  }
  const { manifest, files } = made
  for (const [field, value, of] of [
    ['manifest', manifest, 'logical paths and URLs'],
    ['files', files, 'urls and contents'],
  ] as const) {
    if (value !== undefined && !isPlainObject(value)) {
      return (
        `its \`${field}\` is ${shown(value)} rather than a plain object, \`{…}\`, ` +
        `of ${of}`
      )
    }
  }
  for (const [path, url] of Object.entries(manifest ?? {})) {
    if (!isName(path)) {
      return (
        `its \`manifest\` names the logical path ${JSON.stringify(path)}, where a ` +
        'path is a non-empty string with a UTF-8 form'
      )
    }
    if (!isName(url)) {
      const what = typeof url === 'string' ? JSON.stringify(url) : shown(url)
      return (
        `its \`manifest\` maps \`${path}\` to ${what}, where it maps a path to the URL ` +
        'the asset ships at, a non-empty string with a UTF-8 form'
      )
    }
  }
  for (const [url, content] of Object.entries(files ?? {})) {
    if (!isContent(content)) {
      return (
        `its \`files\` holds ${shown(content)} at \`${url}\`, where a file is a string ` +
        'or bytes'
      )
    }
  }
  return undefined
}
