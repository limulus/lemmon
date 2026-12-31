import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { configOf, MEMO_LEM, project } from './sites.ts'
import { build, type BuildResult } from '../lib/build.ts'
import { bundler } from '../lib/bundler.ts'
import { highlighter } from '../lib/highlighter.ts'
import type { Plugin } from '../lib/plugins.ts'
import type { PreviewSite } from '../lib/preview/engine.ts'
import { MANIFEST_URL, type Manifest } from '../lib/preview/kit.ts'

/** The module {@link signer}'s preview half is: this directory's `signature.ts`. */
const SIGNATURE = new URL('signature.ts', import.meta.url)

/**
 * A plugin whose document transform signs every body, and whose producer places what its
 * asset hook built, so that its preview half needs data only a build has.
 */
export function signer(): Plugin {
  let sprite = ''
  return {
    name: 'signer',
    transformDocument: ({ body }) => `${body}\nSigned.\n`,
    assets: () => {
      sprite = '<svg></svg>'
      return { manifest: { '/a.js': '/a.HASH.js' }, files: { '/a.HASH.js': '//' } }
    },
    marks: [{ name: 'sprite', produce: ({ marks }) => marks.map(() => sprite) }],
    preview: { module: SIGNATURE, data: () => ({ sprite }) },
  }
}

/**
 * A site whose posts a glob collects, each listed on every other, with styles, a code
 * block, an asset, a mark {@link signer} fills, and a memo no glob holds.
 */
export const PREVIEWED: Record<string, string> = {
  'site.lem': `${MEMO_LEM}
<lem-type Post extends Page>
  title: string
  layout: (Post, html): html = post
</lem-type>
<lem-let posts: [Post] from "posts/*.md" />
`,
  'layouts.lem': `<lem-fn post(p: Post, body: html)>
  <html><head><title><lem.p.title></title><lem.mark("styles")></head>
  <body><lem.mark("sprite")><script src="<lem.asset("/a.js")>"></script>
  <lem-for other in site.posts><a href="<lem.other.url>"><lem.other.title></a></lem-for>
  <lem.body><i><lem.p.inputPath> <lem.build.generator></i></body></html>
  <lem-style>b { background: url(b.png) }</lem-style>
</lem-fn>
`,
  'posts/a.md': '---\ntitle: A\n---\nHello *a*.\n\n```ts\nlet a = 1\n```\n',
  'posts/b.md': '---\ntitle: B\n---\nHello b.\n',
  'about.md': '---\ntype: Memo\ntitle: About\n---\nAbout.\n',
  'assets/immutable/bundle/b.png': '',
}

export const NOW = new Date('2026-12-31T12:00:00Z')

/** {@link PREVIEWED}, with `files` over it, built with its kit under `/preview/`. */
export async function builtPreview(
  files: Record<string, string> = {},
  plugins: Plugin[] = [bundler(), highlighter({ exclude: ['rust'] }), signer()]
): Promise<{ dir: string; result: BuildResult; read: (url: string) => string }> {
  const passthrough = ['assets/**']
  const dir = project({ ...PREVIEWED, ...files }, passthrough)
  const config = { ...configOf(dir, passthrough, plugins), preview: '/preview/' }
  const result = await build(config, { now: NOW, env: {} })
  return { dir, result, read: (url) => readFileSync(join(dir, 'dist', url), 'utf8') }
}

/** The kit's manifest and site file, as `read` finds them in a build's output. */
export function kitOf(read: (url: string) => string): {
  manifest: Manifest
  site: PreviewSite
} {
  const manifest = JSON.parse(read(MANIFEST_URL)) as Manifest
  return { manifest, site: JSON.parse(read(manifest.site)) as PreviewSite }
}
