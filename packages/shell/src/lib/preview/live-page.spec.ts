import { JSDOM } from 'jsdom'
import { describe, expect, it, vi } from 'vitest'

import { LivePage } from './live-page.ts'

const page = (body: string, head = '') =>
  `<!doctype html><html lang="en"><head>${head}</head><body>${body}</body></html>`

/** `html` loaded in a window that runs its scripts, and the live page over it. */
function loaded(html: string) {
  const { window } = new JSDOM(html, { runScripts: 'dangerously' })
  const { document } = window
  const $ = (selector: string) => document.querySelector(selector)!
  return { window, document, $, live: new LivePage(document, html) }
}

describe('LivePage', () => {
  it('should make the page the next render, keeping each element that did not change', () => {
    const { document, $, live } = loaded(page('<h1>T</h1><p id="a">a</p><p id="b">b</p>'))
    const [h1, a, b] = [$('h1'), $('#a'), $('#b')]

    live.update(page('<h1>U</h1><p id="a">a</p><p id="b">c</p>'))
    expect([$('h1').textContent, $('#b').textContent]).toEqual(['U', 'c'])
    live.update(page('<h1>T</h1><p id="a">a</p><p id="b">b</p>'))

    live.update(page('<h1>T</h1><p id="a">a <em>more</em></p><p>new</p><p id="b">b</p>'))
    expect(document.body.innerHTML).toBe(
      '<h1>T</h1><p id="a">a <em>more</em></p><p>new</p><p id="b">b</p>'
    )
    expect([$('h1'), $('#a'), $('#b')]).toEqual([h1, a, b])

    live.update(page('<h1>T</h1><p id="b">b</p>'))
    expect(document.body.innerHTML).toBe('<h1>T</h1><p id="b">b</p>')
    expect($('#b')).toBe(b)

    live.update(page('<h1>T</h1><!-- x -->'))
    live.update(page('<h1>T</h1><!-- y --><hr>'))
    expect(document.body.innerHTML).toBe('<h1>T</h1><!-- y --><hr>')

    live.update(page('text'))
    expect(document.body.innerHTML).toBe('text')
  })

  it('should keep each element where two places change at once', () => {
    const parts = (...middle: string[]) => page(['<p>1</p>', ...middle].join('\n'))
    const { document, $, live } = loaded(parts('<p>2</p>', '<x-v></x-v>', '<p>4</p>'))
    const video = $('x-v')
    const last = $('p:last-child')
    const shows = (html: string) => {
      live.update(html)
      expect(document.documentElement.outerHTML).toBe(html.replace('<!doctype html>', ''))
      expect($('x-v')).toBe(video)
      expect($('p:last-child')).toBe(last)
    }

    // One before it goes and one after it changes; then one comes, and one changes back.
    shows(parts('<x-v></x-v>', '<p>4 more</p>'))
    shows(parts('<h2>new</h2>', '<p>2</p>', '<x-v></x-v>', '<p>4</p>'))
    shows(page('<p>one</p><hr>\n<x-v></x-v>\n\n<i>i</i><p>four</p>'))
  })

  it('should make the page of what is too long to compare', () => {
    const list = (count: number, text: string) =>
      page(
        `<b>a</b>${Array.from({ length: count }, (_, i) => `<i>${text}${i}</i>`).join('')}`
      )
    const { document, $, live } = loaded(list(1001, 'x'))
    const first = $('b')

    live.update(list(1000, 'y'))
    expect(document.documentElement.outerHTML).toBe(
      list(1000, 'y').replace('<!doctype html>', '')
    )
    expect($('b')).toBe(first)
  })

  it('should set, change and remove attributes, and leave a script’s own', () => {
    const { document, $, live } = loaded(page('<p class="a" title="t">x</p>'))
    const p = $('p')
    p.setAttribute('data-ready', '')

    live.update(page('<p class="b" lang="fr">x</p>'))
    expect(document.body.innerHTML).toBe('<p class="b" data-ready="" lang="fr">x</p>')
    expect($('p')).toBe(p)
  })

  it('should set an attribute by a name only a parser takes, and in its namespace', () => {
    const svg = (href: string) => page(`<p>a</p><svg><use ${href}></use></svg>`)
    const { $, live } = loaded(svg(''))

    live.update(svg('xlink:href="#i"').replace('<p>', '<p =x @click="y">'))
    expect($('use').getAttributeNS('http://www.w3.org/1999/xlink', 'href')).toBe('#i')
    expect($('p').outerHTML).toBe('<p =x="" @click="y">a</p>')
  })

  it('should leave a script’s value for an attribute no edit changed', () => {
    const { $, live } = loaded(page('<p class="a">x</p>'))
    $('p').className = 'a open'

    live.update(page('<p class="a" lang="fr">x</p>'))
    expect($('p').className).toBe('a open')
  })

  it('should leave what a script made of a part that did not change', () => {
    const { document, $, live } = loaded(
      page('<nav></nav><x-map></x-map><p>a</p><x-demo><i>loading</i></x-demo>')
    )
    // An element of its own among the page's, content added, and content replaced.
    $('nav').before(document.createElement('dialog'))
    $('p').before(document.createElement('p'))
    $('p + p').after(document.createElement('p'))
    $('x-map').append(document.createElement('canvas'))
    $('x-demo').replaceChildren(document.createElement('canvas'))

    live.update(page('<nav></nav><x-map></x-map><p>b</p><x-demo><i>loading</i></x-demo>'))
    expect(document.body.innerHTML).toBe(
      '<dialog></dialog><nav></nav><x-map><canvas></canvas></x-map><p></p><p>b</p><p></p>' +
        '<x-demo><canvas></canvas></x-demo>'
    )
  })

  it('should find a part whose text a script changed, and leave that', () => {
    const { $, live } = loaded(page('<p>1 view</p>'))
    $('p').firstChild!.nodeValue = '9 views'

    live.update(page('<p>1 view<b>!</b></p>'))
    expect($('p').innerHTML).toBe('9 views<b>!</b>')
  })

  it('should replace a custom element that changed, so that it starts again', () => {
    const { $, live } = loaded(page('<x-map lat="1"></x-map>'))
    const map = $('x-map')
    map.append('drawn')

    live.update(page('<x-map lat="2"></x-map>'))
    expect($('x-map')).not.toBe(map)
    expect($('x-map').outerHTML).toBe('<x-map lat="2"></x-map>')
  })

  it('should rebuild an element whose content a script made its own', () => {
    const { $, live } = loaded(page('<div><i>a</i><b>c</b></div><p>x</p>'))
    $('div').innerHTML = '<u>mine</u>'

    live.update(page('<div><i>a</i><b>c</b></div><p>y</p>'))
    expect($('div').innerHTML).toBe('<u>mine</u>')
    live.update(page('<div class="k"><i>a</i><b>c</b></div><p>y</p>'))
    expect($('div').outerHTML).toBe('<div class="k"><u>mine</u></div>')
    live.update(page('<div class="k"><i>a</i><b>d</b></div><p>y</p>'))
    expect($('div').innerHTML).toBe('<i>a</i><b>d</b>')
  })

  it('should run a script that is new or changed, and no other', () => {
    const count = (name: string) =>
      `<script>window.${name} = (window.${name} ?? 0) + 1</script>`
    const { window, document, live } = loaded(page(count('a')))
    const ran = window as unknown as { a: number; b?: number; c?: number }

    live.update(page(`${count('a')}<div>${count('b')}</div>`))
    expect([ran.a, ran.b]).toEqual([1, 1])
    live.update(page(`${count('c')}<div>${count('b')}</div>`))
    expect([ran.a, ran.b, ran.c]).toEqual([1, 1, 1])

    live.update(page('<script type="text/plain" id="d">d</script>'))
    expect(document.body.innerHTML).toBe('<script type="text/plain" id="d">d</script>')
  })

  it('should place what a new script writes after it, as the parser would', () => {
    const { window, document, live } = loaded(page('<p>a</p>'))
    const inner = '<script>document.write("<i>two</i>")<\\/script>'
    const outer = `<script>document.write('<b>o'); document.writeln('ne</b>', '${inner}')</script>`

    live.update(page(`<div>${outer}<u>u</u></div><p>a</p>`))
    live.update(page(`<div>${outer}<u>u</u></div><p>b</p>`))
    for (const script of document.querySelectorAll('script')) script.remove()
    expect(document.body.innerHTML).toBe(
      '<div><b>one</b><i>two</i>\n<u>u</u></div><p>b</p>'
    )

    // A custom element that writes as it is placed is no script, so nowhere is said.
    class Writes extends window.HTMLElement {
      connectedCallback() {
        document.write('<b>lost</b>')
      }
    }
    window.customElements.define('x-writes', Writes)
    live.update(page('<x-writes></x-writes>'))
    expect(document.body.innerHTML).toBe('<x-writes></x-writes>')
  })

  it('should start what plays again where it changed', () => {
    const media = (n: number) =>
      page(`<video><source src="/${n}"></video><audio><source src="/${n}"></audio>`)
    const { $, live } = loaded(media(1))
    const played = [$('video'), $('audio')]

    live.update(media(1))
    expect([$('video'), $('audio')]).toEqual(played)
    live.update(media(2))
    expect($('video')).not.toBe(played[0])
    expect($('audio')).not.toBe(played[1])
    expect($('audio').innerHTML).toBe('<source src="/2">')
  })

  it('should see past a `<noscript>`, which shows nothing where scripts run', () => {
    const with_ = (title: string, body: string) =>
      page(body, `<noscript><img src="/p"></noscript><title>${title}</title>`)
    const quoted = '<script>window.s = "<noscript>kept</noscript>"</script>'
    const { window, document, $, live } = loaded(with_('A', '<video></video><p>a</p>'))
    const video = $('video')

    live.update(with_('B', `<video></video><p>b</p><noscript><img></noscript>${quoted}`))
    expect(document.title).toBe('B')
    expect($('video')).toBe(video)
    expect($('body noscript').childNodes).toHaveLength(0)
    expect((window as unknown as { s: string }).s).toBe('<noscript>kept</noscript>')
  })

  it('should keep the rest where a script took, moved, wrapped or named a part', () => {
    const parts = (last: string, code = 'c') =>
      page(
        `<main><h2>T</h2><pre>${code}</pre><dialog></dialog><x-map></x-map><p>${last}</p></main>`
      )
    const { document, $, live } = loaded(parts('a'))
    const map = $('x-map')
    map.append('drawn')
    $('h2').id = 't'
    const wrapper = document.createElement('div')
    $('pre').replaceWith(wrapper)
    wrapper.innerHTML = '<pre>c</pre><button>Copy</button>'
    document.body.append($('dialog'))

    live.update(parts('b'))
    live.update(parts('b</p><p>new'))
    expect(document.body.innerHTML).toBe(
      '<main><h2 id="t">T</h2><div><pre>c</pre><button>Copy</button></div>' +
        '<x-map>drawn</x-map><p>b</p><p>new</p></main><dialog></dialog>'
    )
    expect($('x-map')).toBe(map)

    // What the edit changes is what the script wrapped, so there is no telling where it is.
    live.update(parts('b</p><p>new', 'd'))
    expect($('main').innerHTML).toBe(
      '<h2>T</h2><pre>d</pre><dialog></dialog><x-map></x-map><p>b</p><p>new</p>'
    )
  })

  it('should place what comes above a part a script wrapped there, and not below it', () => {
    const code = (first: string, before: string) =>
      page(
        `<main>${first}<pre>c</pre><p>two</p></main><div>${before}<pre>d</pre><hr></div>`
      )
    const { document, $, live } = loaded(code('<p>one</p>', ''))
    for (const pre of document.querySelectorAll('pre')) {
      const wrapper = document.createElement('figure')
      pre.replaceWith(wrapper)
      wrapper.append(pre)
    }

    live.update(code('<p>one</p><p>new</p>', '<p>first</p>'))
    expect($('main').innerHTML).toBe(
      '<p>one</p><p>new</p><figure><pre>c</pre></figure><p>two</p>'
    )
    expect($('div').innerHTML).toBe('<p>first</p><figure><pre>d</pre></figure><hr>')

    // And what comes below one goes there, where the next child says so.
    live.update(
      code('<p>one</p><p>new</p>', '<p>first</p>')
        .replace('</pre><p>', '</pre><h2>h</h2><p>')
        .replace('<hr>', '<hr><i>last</i>')
    )
    expect($('main').innerHTML).toBe(
      '<p>one</p><p>new</p><figure><pre>c</pre></figure><h2>h</h2><p>two</p>'
    )
    expect($('div').lastElementChild!.outerHTML).toBe('<i>last</i>')
  })

  it('should place what follows a new script after what that made of itself', () => {
    const { $, live } = loaded(page('<p>a</p>'))
    const embed =
      '<script>document.currentScript.replaceWith(document.createElement("figure"))</script>'

    live.update(page(`<p>a</p>${embed}<p>after</p>`))
    expect($('body').innerHTML).toBe('<p>a</p><figure></figure><p>after</p>')
  })

  it('should rebuild where a script took one of a name and changed the others', () => {
    const list = (c: string) => page(`<ul><li>a</li><li>b</li><li>${c}</li><li>d</li></ul>`)
    const { document, $, live } = loaded(list('c'))
    $('li:nth-child(2)').remove()
    for (const item of document.querySelectorAll('li')) item.append(' *')

    live.update(list('c2'))
    expect($('ul').innerHTML).toBe('<li>a</li><li>b</li><li>c2</li><li>d</li>')
  })

  it('should place what a script from a file writes once it comes', async () => {
    const { document, live } = loaded(page('<p>a</p>'))
    live.update(page('<p>a</p><script type="x"></script><p>b</p>'))
    // jsdom loads no file, so the script stands as the browser says one that runs does.
    const script = document.scripts[0]
    Object.defineProperty(document, 'currentScript', { value: script })
    document.write('<b>gi')
    document.write('st</b>')
    await Promise.resolve()

    expect(script.nextElementSibling!.outerHTML).toBe('<b>gist</b>')
  })

  it('should place what comes last where a script took what was', () => {
    const own = '<script>document.currentScript.remove()</script>'
    const { $, live } = loaded(page(`<p>a</p>${own}`))
    const p = $('p')

    live.update(page(`<p>a</p>${own}<hr>`))
    expect($('body').innerHTML).toBe('<p>a</p><hr>')
    live.update(page(`<p>a</p>${own}<hr>${own}<b>b</b>`))
    expect($('body').innerHTML).toBe('<p>a</p><hr><b>b</b>')
    expect($('p')).toBe(p)
  })

  it('should run the scripts it adds in the order written, as the parser would', () => {
    const { document, live } = loaded(page(''))

    live.update(page('<script src="/a.js"></script><script async src="/b.js"></script>'))
    expect([...document.scripts].map(({ async }) => async)).toEqual([false, true])
  })

  it('should change a stylesheet, and see into a template', () => {
    const head = (css: string) => `<style>${css}</style>`
    const body = (text: string) => `<div><template><p>${text}</p></template></div>`
    const { document, $, live } = loaded(page(body('a'), head('a {}')))
    const div = $('div')

    live.update(page(body('b'), head('b {}')))
    expect(document.head.innerHTML).toBe('<style>b {}</style>')
    expect($('template').innerHTML).toBe('<p>b</p>')
    expect($('div')).toBe(div)
    const template = $('template')
    live.update(page(`${body('b')}!`, head('b {}')))
    expect($('template')).toBe(template)
  })

  it('should refuse a document no window shows', () => {
    const { window } = new JSDOM('')
    const loose = new window.DOMParser().parseFromString('', 'text/html')

    expect(() => new LivePage(loose, '')).toThrow('the document is open in no window')
  })

  describe('the scroll position', () => {
    const article = (above: string, top = '<p id="top">t</p>') =>
      page(
        `<nav id="nav" style="position: sticky"></nav><p id="gone">${above}</p>` +
          `<main id="main"><p id="above"></p>${top}</main>`
      )

    /**
     * {@link article} scrolled to `y`, laid out as jsdom lays nothing out: `#top` stands
     * 10 pixels below the top of the window, further by one for each character of the
     * paragraph out of sight above it.
     */
    function scrolled(y: number, html = article('')) {
      const of = loaded(html)
      const { window, $ } = of
      Object.defineProperty(window, 'scrollY', { value: y })
      const scrollBy = vi.fn()
      window.scrollBy = scrollBy as typeof window.scrollBy
      window.Element.prototype.getBoundingClientRect = function (this: Element) {
        const pushed = $('#gone').textContent.length
        const boxes: Record<string, [number, number]> = {
          nav: [0, 40],
          aside: [-300, 900],
          contents: this.getAttribute('style') ? [0, 0] : [-300, 900],
          // Half of what is above `#top` is inside it.
          main: [pushed / 2 - 300, pushed + 900],
          top: [pushed + 10, pushed + 60],
          in: [20 * this.parentElement!.textContent.length, 999],
        }
        const [top, bottom] = boxes[this.id] ?? [-99, -9]
        return { top, bottom } as DOMRect
      }
      return { ...of, scrollBy }
    }

    it('should follow what is at the top of the window as what is above it grows', () => {
      const { live, scrollBy } = scrolled(500)

      live.update(article('four'))
      expect(scrollBy.mock.calls).toEqual([[{ top: 4, behavior: 'instant' }]])
      live.update(article('two!', '<p id="top">edited</p>'))
      expect(scrollBy).toHaveBeenCalledTimes(1)
    })

    it('should follow what moves with the text, past what stands beside or behind it', () => {
      for (const [aside, main] of [
        ['', ''],
        ['position: absolute', ''],
        ['', 'display: contents'],
      ]) {
        const beside = (above: string) =>
          page(
            `<p id="gone">${above}</p><aside id="aside" style="${aside}">${aside === '' ? '<b></b>' : ''}</aside><div style="display: contents"></div><section id="aside"><b></b></section>` +
              `<main id="contents" style="${main}"><p id="above"></p><p id="top">t</p></main>`
          )
        const { live, scrollBy } = scrolled(500, beside(''))

        live.update(beside('four'))
        expect(scrollBy.mock.calls).toEqual([[{ top: 4, behavior: 'instant' }]])
      }
    })

    it('should follow what crosses the top with nothing in it there, not what is below', () => {
      const gap = (above: string) =>
        page(
          `<p id="gone">${above}</p><main id="main"><p id="above"></p></main><p id="in"></p>`
        )
      const { live, scrollBy } = scrolled(500, gap(''))

      live.update(gap('four'))
      expect(scrollBy.mock.calls).toEqual([[{ top: 2, behavior: 'instant' }]])
    })

    it('should look inside what ends above the top where what it holds does not', () => {
      const { $, live, scrollBy } = scrolled(500)
      const main = $('#main')
      main.id = 'app'
      Object.defineProperty(main, 'scrollHeight', { value: 999 })

      live.update(article('four'))
      expect(scrollBy.mock.calls).toEqual([[{ top: 4, behavior: 'instant' }]])

      // One that clips or scrolls it shows none of it there.
      main.setAttribute('style', 'overflow-y: auto')
      live.update(article('fourth'))
      expect(scrollBy).toHaveBeenCalledTimes(1)
    })

    it('should follow it where something changes above it and below it at once', () => {
      const { $, live, scrollBy } = scrolled(500)
      const top = $('#top')

      live.update(article('six...', '<p>new</p><p id="top">t</p><p>below</p>'))
      expect($('#top')).toBe(top)
      expect(scrollBy.mock.calls).toEqual([[{ top: 6, behavior: 'instant' }]])
    })

    it('should follow no part of what is in sight whole, nor what is fixed there', () => {
      const { $, live, scrollBy } = scrolled(500)
      $('#nav').setAttribute('style', 'position: fixed')

      live.update(article('', '<p id="top">t<i id="in">i</i></p>'))
      live.update(article('four', '<p id="top">typed<i id="in">i</i></p>'))
      expect(scrollBy.mock.calls).toEqual([[{ top: 4, behavior: 'instant' }]])
    })

    it('should follow what holds it where an edit replaced it', () => {
      const { live, scrollBy } = scrolled(500)

      live.update(article('six...', '<hr>'))
      expect(scrollBy.mock.calls).toEqual([[{ top: 3, behavior: 'instant' }]])
    })

    it('should leave a page at its top there, and one scrolled past all it holds', () => {
      const top = scrolled(0)
      top.live.update(article('four'))
      expect(top.scrollBy).not.toHaveBeenCalled()

      const past = scrolled(500)
      past.$('#nav').remove()
      past.$('#main').remove()
      past.live.update(article('four'))
      expect(past.scrollBy).not.toHaveBeenCalled()
    })
  })
})
