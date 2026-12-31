import { stagingDirectory, type WasmBoundary } from '@limulus/lemmon-core'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import bundlerPreview from './bundler.ts'
import { open, type Preview, type PreviewSite } from './engine.ts'
import highlighterPreview from './highlighter.ts'
import { builtPreview, kitOf, NOW, PREVIEWED } from '../../mocks/preview.ts'
import signature from '../../mocks/signature.ts'
import { at } from '../../mocks/spans.ts'
import type { PreviewFactory } from '../plugins.ts'

const glue = (await import(
  new URL('lemmon-core.js', stagingDirectory()).href
)) as WasmBoundary
const core = readFileSync(new URL('lemmon-core_bg.wasm', stagingDirectory()))
const FACTORIES: PreviewFactory[] = [bundlerPreview, highlighterPreview, signature]

/** The site file of a kit, built once, by the first test that asks. */
let built: PreviewSite | undefined
const siteFile = async (): Promise<PreviewSite> =>
  (built ??= kitOf((await builtPreview()).read).site)

/** That site open for preview, through `factories`. */
const opened = async (factories = FACTORIES): Promise<Preview> =>
  await open(glue, factories, { core, site: await siteFile(), now: NOW })

/**
 * The page a build of the site with `files` over it writes at `url`, its stylesheet link
 * as the preview writes it: in the page, the bundle's relative url made a path.
 */
async function published(files: Record<string, string>, url: string): Promise<string> {
  const { read, result } = await builtPreview(files)
  expect(result.diagnostics).toEqual([])
  return read(`${url}index.html`).replace(
    /<link rel="stylesheet" href="[^"]+">/,
    "<style>b { background: url('/assets/immutable/bundle/b.png') }</style>"
  )
}

describe('open()', () => {
  it('should take a compiled module as it takes bytes, and the time now by default', async () => {
    const module = await WebAssembly.compile(core)
    const preview = await open(glue, FACTORIES, {
      core: module,
      site: await siteFile(),
    })
    const text = '---\ntype: Memo\ntitle: T\n---\n<lem.build.time.year()>\n'

    expect(preview.render({ path: 'x.md', text }).html).toContain(
      String(new Date().getUTCFullYear())
    )
    preview.free()
  })

  it('should reject a site that does not compile, naming why', async () => {
    const site = await siteFile()
    const templates = [...site.templates, { path: 'x.lem', text: '<lem.nope>' }]
    const options = { core, site: { ...site, templates } }

    await expect(open(glue, FACTORIES, options)).rejects.toThrow(
      /^the site does not compile: x\.lem: .*nope/
    )
  })

  it('should reject a preview half that is no plugin', async () => {
    const wrong = (() => ({ marks: 'none' })) as unknown as PreviewFactory

    await expect(opened([bundlerPreview, highlighterPreview, wrong])).rejects.toThrow(
      '`marks` of the plugin `signer` must be a list of handlers'
    )
  })
})

describe('Preview', () => {
  describe('render()', () => {
    it('should render an edited document as the build would publish it', async () => {
      const text = `${PREVIEWED['posts/a.md']}\nMore, and \`\`\`code\`\`\`.\n\n~~~ts\nlet b\n~~~\n`
      const preview = await opened()

      expect(preview.render({ path: 'posts/a.md', text })).toEqual({
        url: '/posts/a/',
        html: await published({ 'posts/a.md': text }, '/posts/a/'),
        diagnostics: [],
      })
      preview.free()
    })

    it('should render a document the site does not have yet, in its place', async () => {
      // Between the two posts there are, so the list on the page shows where it went.
      const text = '---\ntitle: New\n---\nNew.\n'
      const preview = await opened()

      expect(preview.render({ path: 'posts/aa.md', text })).toEqual({
        url: '/posts/aa/',
        html: await published({ 'posts/aa.md': text }, '/posts/aa/'),
        diagnostics: [],
      })
      preview.free()
    })

    it('should render a document its own `type:` names', async () => {
      const text = '---\ntype: Memo\ntitle: About\n---\nEdited.\n'
      const preview = await opened()

      expect(preview.render({ path: 'about.md', text })).toEqual({
        url: '/about/',
        html: await published({ 'about.md': text }, '/about/'),
        diagnostics: [],
      })
      preview.free()
    })

    it('should keep nothing of one render in the next', async () => {
      const preview = await opened()
      const b = { path: 'posts/b.md', text: PREVIEWED['posts/b.md'] }
      const before = preview.render(b)
      preview.render({ path: 'posts/a.md', text: '---\ntitle: Renamed\n---\n' })
      preview.render({ path: 'posts/c.md', text: '---\ntitle: C\n---\n' })
      preview.render({ path: 'posts/a.md', text: '---\ntitle: A\nurl: 3\n---\n' })
      preview.render({ path: 'posts/a.md', text: '---\ntitle: A\n---\n<lem.nope>' })

      expect(preview.render(b)).toEqual(before)
      preview.free()
    })

    it('should report what stops a document at each step, where it stands', async () => {
      const preview = await opened()
      const why = (text: string, path = 'posts/a.md') => {
        const { html, diagnostics } = preview.render({ path, text })
        expect(html).toBeUndefined()
        return diagnostics.map(({ span, message }) => [span, message])
      }

      const yaml = '---\ntitle: [\n---\n'
      expect(why(yaml)).toHaveLength(1)
      const compile = '---\ntitle: A\n---\n<lem.nope>\n'
      expect(why(compile)).toEqual([
        [at(compile, '<lem.«nope»>'), expect.stringContaining('nope')],
      ])
      const load = '---\ntitle: A\nbogus: 1\n---\n'
      expect(why(load)).toEqual([
        [at(load, 'bogus: 1'), expect.stringContaining('`Post` has no field `bogus`')],
      ])
      const render = '---\ntitle: A\n---\n<lem.site.posts[9].title>\n'
      expect(why(render)).toHaveLength(1)
      const untyped = '---\ntitle: A\n---\n'
      expect(why(untyped, 'loose.md')).toEqual([
        [at(untyped, 'title: A'), expect.stringContaining('no glob in `site.lem`')],
      ])
      const unclosed = '---\ntitle: A\n'
      expect(why(unclosed, 'loose.md')).toHaveLength(1)
      preview.free()
    })

    it('should report a transform that fails', async () => {
      const failing: PreviewFactory = (data) => ({
        ...signature(data),
        transformDocument: () => {
          throw new Error('boom')
        },
      })
      const preview = await opened([bundlerPreview, highlighterPreview, failing])
      const { html, diagnostics } = preview.render({ path: 'posts/a.md', text: 'x' })

      expect(html).toBeUndefined()
      expect(diagnostics.map(({ message }) => message)).toEqual([
        expect.stringContaining("`signer` plugin's `transformDocument` failed"),
      ])
      preview.free()
    })

    it('should show the page and warn where a half writes a file', async () => {
      const writing: PreviewFactory = () => ({
        marks: [
          {
            name: 'sprite',
            produce: ({ marks, write }) => {
              write('/x.svg', '')
              return marks.map(() => '')
            },
          },
        ],
      })
      const preview = await opened([bundlerPreview, highlighterPreview, writing])
      const { html, diagnostics } = preview.render({
        path: 'posts/b.md',
        text: PREVIEWED['posts/b.md'],
      })

      expect(html).toContain('Hello b.')
      expect(diagnostics).toEqual([
        {
          path: 'layouts.lem',
          span: at(PREVIEWED['layouts.lem'], '<lem.«mark("sprite")»>'),
          severity: 'warning',
          message:
            'the `signer` plugin writes the file "/x.svg" in a preview, which has ' +
            'nowhere to serve it, so the page is shown without it',
          labels: [],
        },
      ])
      preview.free()
    })

    it('should refuse a path that is no document’s', async () => {
      const preview = await opened()

      expect(() => preview.render({ path: 'index.lem', text: '' })).toThrow(
        new TypeError('`index.lem` is no document: no `.md`')
      )
      preview.free()
    })
  })
})
