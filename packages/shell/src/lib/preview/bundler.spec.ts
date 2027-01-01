import type { Fragment, Mark } from '@limulus/lemmon-core'
import { describe, expect, it } from 'vitest'

import bundlerPreview from './bundler.ts'
import { bundler } from '../bundler.ts'
import { FILE_START } from '../diagnostics.ts'
import { claimsOf } from '../plugins.ts'

/** What the `styles` mark becomes on a page that collected `texts`. */
function styled(texts: string[]): string {
  const { produce } = bundlerPreview().marks!.find(({ name }) => name === 'styles')!
  const at = { path: 'base.lem', span: FILE_START }
  const mark: Mark = { name: 'styles', start: 0, end: 0, ...at }
  const fragments: Fragment[] = texts.map((text) => ({ text, ...at }))
  const page = new Uint8Array()
  const context = { name: 'styles', marks: [mark], fragments, page, body: false }
  const [made] = produce!({
    ...context,
    write: () => {
      throw new Error('a preview has nowhere to serve a file')
    },
  })
  return made as string
}

describe('the preview half of bundler()', () => {
  it('should claim what bundler() claims', () => {
    expect(claimsOf([{ name: 'bundler', ...bundlerPreview() }])).toEqual(
      claimsOf([bundler()])
    )
  })

  it('should write the styles the page collected in the page, and nothing for none', () => {
    expect(styled(['.a {}', '.b {}'])).toBe('<style>.a {}\n.b {}</style>')
    expect(styled([])).toBe('')
  })

  it('should make a url relative to the bundle a path, and keep any other', () => {
    expect(
      styled([
        '@import "x.css"; a { b: url(../f.woff2?v#i) url("it\'s.png") url(#clip) ' +
          'url(/r.png) url(https://e.com/x) }',
      ])
    ).toBe(
      "<style>@import '/assets/immutable/bundle/x.css'; a { b: " +
        "url('/assets/immutable/f.woff2?v#i') " +
        "url('/assets/immutable/bundle/it\\'s.png') url(#clip) " +
        'url(/r.png) url(https://e.com/x) }</style>'
    )
  })

  it('should keep a string holding a closing tag from ending the element', () => {
    expect(styled(['a::after { content: "</STYLE></b>" }'])).toBe(
      '<style>a::after { content: "<\\/STYLE></b>" }</style>'
    )
  })
})
