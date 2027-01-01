import { loadCore, type JsonValue } from '@limulus/lemmon-core'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'

import type { OpenOptions, Preview } from './engine.ts'
import { builtPreview, kitOf, NOW, PREVIEWED, signer } from '../../mocks/preview.ts'
import { configOf, project, tree } from '../../mocks/sites.ts'
import { at } from '../../mocks/spans.ts'
import { tempDir } from '../../mocks/temp-dir.ts'
import { build, check } from '../build.ts'
import { bundler } from '../bundler.ts'
import { contentHash } from '../content-hash.ts'
import { FILE_START } from '../diagnostics.ts'
import { highlighter } from '../highlighter.ts'
import type { Plugin } from '../plugins.ts'
import { MANIFEST_URL } from './kit.ts'

/** `signer()` with `preview` as its preview half. */
const halved = (preview: Plugin['preview']): Plugin => ({ ...signer(), preview })

/** The errors that kept a site with `plugins` and `files` from being written. */
async function refused(plugins: Plugin[], files: Record<string, string> = {}) {
  const { dir, result } = await builtPreview(files, plugins)
  expect(existsSync(join(dir, 'dist'))).toBe(false)
  expect(result.assets).toEqual([])
  return result.diagnostics.filter(({ severity }) => severity === 'error')
}

describe('the preview kit', () => {
  it('should be a manifest naming an engine, a core and a site by their content', async () => {
    const { dir, result, read } = await builtPreview()
    const { manifest, site } = kitOf(read)
    const generator = `Lemmon ${(await loadCore()).version}`

    expect(manifest).toEqual({
      format: 1,
      generator,
      engine: expect.stringMatching(/^\/preview\/engine\.[A-Z2-7]{8}\.js$/) as string,
      core: expect.stringMatching(/^\/preview\/core\.[A-Z2-7]{8}\.wasm$/) as string,
      site: expect.stringMatching(/^\/preview\/site\.[A-Z2-7]{8}\.json$/) as string,
    })
    expect(result.assets).toEqual(
      [
        '/a.HASH.js',
        manifest.engine,
        manifest.core,
        manifest.site,
        '/.well-known/net.limulus.lemmon.json',
      ].map((url) => url.slice(1))
    )
    for (const url of [manifest.engine, manifest.core, manifest.site]) {
      expect(url).toContain(contentHash(readFileSync(join(dir, 'dist', url))))
    }
    expect(site.inputDir).toBe('www')
    expect(site.templates[0].path).toBe('/@limulus/lemmon-shell/ambient.lem')
    expect(JSON.stringify(site)).not.toContain(dir)
    expect(site.plugins).toEqual([
      { name: 'bundler', data: null },
      { name: 'highlighter', data: ['rust'] },
      { name: 'signer', data: { sprite: '<svg></svg>' } },
    ])
  })

  it('should be the same files for the same site, wherever and whenever it is built', async () => {
    const [first, second] = [await builtPreview(), await builtPreview()]

    expect(first.dir).not.toBe(second.dir)
    expect(first.result.assets).toEqual(second.result.assets)
    expect(first.read(MANIFEST_URL)).toBe(second.read(MANIFEST_URL))
  })

  it('should render through the engine it ships', async () => {
    const { dir, read } = await builtPreview()
    const { manifest, site } = kitOf(read)
    const engine = (await import(
      /* @vite-ignore */ pathToFileURL(join(dir, 'dist', manifest.engine)).href
    )) as { open: (options: OpenOptions) => Promise<Preview>; LivePage: unknown }
    const core = readFileSync(join(dir, 'dist', manifest.core))
    const preview = await engine.open({ core, site, now: NOW })
    const text = PREVIEWED['posts/a.md'].replace('Hello', 'Goodbye')
    const { html, diagnostics } = preview.render({ path: 'posts/a.md', text })

    expect(diagnostics).toEqual([])
    expect(html).toContain('<p>Goodbye <em>a</em>.</p>')
    expect(html).toContain('<span class="hljs-keyword">let</span>')
    expect(html).toContain('<svg></svg>')
    expect(html).toContain('<p>Signed.</p>')
    expect(engine.LivePage).toBeTypeOf('function')
    preview.free()
  })

  it('should be left out where the config names no directory for it', async () => {
    const dir = project(PREVIEWED)
    const result = await check(configOf(dir, ['assets/**'], [signer()]), {
      now: NOW,
      env: {},
    })

    expect(result.assets).toEqual(['a.HASH.js'])
  })

  it('should be checked, and not written, by a check', async () => {
    const dir = project(PREVIEWED)
    const config = { ...configOf(dir, ['assets/**'], [signer()]), preview: '/preview/' }
    const result = await check(config, { now: NOW, env: {} })

    expect(result.assets).toHaveLength(5)
    expect(Object.keys(tree(dir))).not.toContain('dist/.well-known/net.limulus.lemmon.json')
  })

  it('should refuse a site that loads an environment variable, at the binding', async () => {
    const source = `${PREVIEWED['site.lem']}<lem-let motto: string from env("MOTTO") />\n`
    const dir = project({ ...PREVIEWED, 'site.lem': source })
    const config = { ...configOf(dir, ['assets/**'], [signer()]), preview: '/preview/' }
    const { diagnostics } = await check(config, { now: NOW, env: { MOTTO: 'hi' } })

    expect(diagnostics.filter(({ severity }) => severity === 'error')).toEqual([
      {
        path: 'site.lem',
        span: at(source, '<lem-let «motto»'),
        severity: 'error',
        message:
          '`motto` loads the environment variable `MOTTO`, which the preview kit would ' +
          "publish: a site with one leaves the config's `preview` out",
        labels: [],
      },
    ])
  })

  it('should refuse a half that does not stand for its plugin, at the config', async () => {
    const module = new URL('../../mocks/signature.ts', import.meta.url)
    const half = (source: string) =>
      pathToFileURL(join(tempDir({ 'half.mjs': source }), 'half.mjs'))
    const why = async (preview: Plugin['preview']) => {
      const [error, ...rest] = await refused([halved(preview)])
      expect(rest).toEqual([])
      expect(error.path).toMatch(/lemmon\.config\.ts$/)
      expect(error.span).toEqual(FILE_START)
      return error.message
    }
    const failed = "the `signer` plugin's `preview` failed: it threw "

    expect(
      await why({
        module,
        data: () => {
          throw new Error('boom')
        },
      })
    ).toBe(`${failed}Error: boom`)
    for (const data of [Promise.resolve(1), new Map(), () => 1, [NaN], { a: undefined }]) {
      expect(await why({ module, data: () => data as unknown as JsonValue })).toBe(
        `${failed}TypeError: its \`data\` returned what JSON does not hold`
      )
    }
    expect(await why({ module: half('export const x = 1') })).toBe(
      `${failed}TypeError: its \`module\` has no function as its default export`
    )
    expect(await why({ module: half("export default () => ({ marks: 'none' })") })).toBe(
      "the plugins' `preview` halves do not go together: `marks` of the plugin `signer` " +
        'must be a list of handlers'
    )
  })

  it('should refuse a half that leaves out what its plugin does for a page', async () => {
    const made = (source: string) =>
      pathToFileURL(join(tempDir({ 'half.mjs': source }), 'half.mjs'))
    const why = async (plugin: Plugin) => {
      const { result } = await builtPreview({}, [bundler(), highlighter(), plugin])
      const errors = result.diagnostics.filter(({ severity }) => severity === 'error')
      return errors.map(({ message }) => message)
    }
    const lacks = (what: string) => [
      `the \`signer\` plugin has ${what}, and no \`preview\` half with one, so a page ` +
        'would preview without it: give it one that runs in a browser, or leave the ' +
        "config's `preview` out",
    ]
    const sprite = (role: string) => `{ name: 'sprite', ${role}: () => [] }`
    const half = (marks: string) => ({
      module: made(
        `export default () => ({ transformDocument: (d) => d.body, marks: [${marks}] })`
      ),
    })

    expect(await why(halved(undefined))).toEqual(lacks('a `transformDocument`'))
    expect(await why(halved(half('')))).toEqual(lacks('a producer of `sprite` marks'))
    expect(await why(halved(half(sprite('decorate'))))).toEqual(
      lacks('a producer of `sprite` marks')
    )
    const assets = signer().assets

    // The engine copies what the factory makes, and a copy has none of a class's methods.
    const transforms = 'class { transformDocument({ body }) { return body } }'
    const instance = { module: made(`export default () => new (${transforms})()`) }
    expect(await why({ ...halved(instance), marks: [] })).toEqual(
      lacks('a `transformDocument`')
    )
    expect(await why({ name: 'files', assets })).toEqual([])

    // A decorator of the languages another plugin's producer keys, and one that lacks one.
    const code = { name: 'code', decorate: () => '' }
    const plugin = (keys: string[]) => ({
      name: 'signer',
      assets,
      marks: [{ ...code, keys }],
    })
    const js = half("{ name: 'code', keys: ['js'], decorate: () => '' }")
    expect(await why({ ...plugin(['js']), preview: js })).toEqual([])
    expect(await why({ ...plugin(['js', 'css']), preview: js })).toEqual(
      lacks('a decorator of `code` marks for `css`')
    )

    // One with no half is to blame before the halves that lean on it.
    const keyed: Plugin = {
      name: 'keyed',
      assets,
      marks: [{ name: 'code', payload: 'Code', keyedBy: 'language', produce: () => [] }],
    }
    const { result } = await builtPreview({}, [
      bundler(),
      keyed,
      { ...plugin(['js']), assets: undefined, preview: js },
    ])
    expect(result.diagnostics.at(-1)!.message).toMatch(/^the `keyed` plugin has a producer/)
  })

  it('should refuse halves that answer one mark twice', async () => {
    const [error, ...rest] = await refused([
      signer(),
      { name: 'twin', preview: signer().preview },
    ])

    expect(rest).toEqual([])
    expect(error.message).toMatch(
      /^the plugins' `preview` halves do not go together: .*sprite/
    )
  })

  it('should refuse a half that uses a Node API, naming what it imports', async () => {
    const dir = tempDir({
      'half.js':
        "import 'node:fs'\nexport { default } from " +
        JSON.stringify(fileURLToPath(new URL('../../mocks/signature.ts', import.meta.url))),
    })
    const [error] = await refused([halved({ module: pathToFileURL(join(dir, 'half.js')) })])

    expect(error.span).toEqual(FILE_START)
    expect(error.message).toMatch(
      /^the preview engine could not be bundled: [^]*half\.js:1:\d+: ERROR: [^]*node:fs/
    )
  })

  it('should refuse a file that stands in its way, at the config', async () => {
    const page = '---\ntype: Memo\nurl: /.well-known/net.limulus.lemmon.json\n---\nMine.\n'
    const [error, ...rest] = await refused([signer()], { 'mine.md': page })

    expect(rest).toEqual([])
    expect(error.message).toBe(
      'the preview kit has a file at `/.well-known/net.limulus.lemmon.json`, and ' +
        '`.well-known/net.limulus.lemmon.json` is written by `mine.md` already'
    )
    expect(error.labels.map(({ path }) => path)).toEqual(['mine.md'])
  })

  it('should be among the files a link is checked against', async () => {
    const text = '---\ntype: Memo\n---\n[x](/.well-known/net.limulus.Lemmon.json)\n'
    const [error, ...rest] = await refused([signer()], { 'mine.md': text })

    expect(rest).toEqual([])
    expect(error.message).toContain(
      'the build writes `.well-known/net.limulus.lemmon.json`'
    )
    expect(error.labels.map(({ path }) => path)).toEqual([
      expect.stringMatching(/lemmon\.config\.ts$/),
    ])
  })

  it('should find a site in any directory, under the path its config gives', async () => {
    const files = Object.entries(PREVIEWED).map(([path, text]) => [`site/${path}`, text])
    const dir = project(Object.fromEntries(files) as Record<string, string>)
    const config = {
      ...configOf(dir, ['assets/**'], [signer()]),
      input: join(dir, 'www', 'site'),
      preview: '/preview/',
    }
    await build(config, { now: NOW, env: {} })
    const { site } = kitOf((url) => readFileSync(join(dir, 'dist', url), 'utf8'))

    expect(site.inputDir).toBe('www/site')
  })
})
