/**
 * A previewed page kept open while its document is edited (D49). Each render changes only
 * what differs from the one before, so the page keeps its scroll position, and what its
 * scripts made of the rest of it: a map, a video being played, a demo's canvas.
 */

/**
 * The page in `document`, loaded from `html`, a preview's render. The kit's engine is
 * imported in the page itself for it, apart from where the site is open for rendering.
 */
export class LivePage {
  readonly #document: Document
  readonly #window: Window & typeof globalThis
  /** The render the page shows, as parsed: what the page was before its scripts ran. */
  #shown: Document

  constructor(document: Document, html: string) {
    assertWindow(document.defaultView)
    this.#document = document
    this.#window = document.defaultView
    this.#shown = this.#parsed(html)
  }

  /**
   * Shows `html`, the page's next render. The render shown and the next are compared with
   * each other, never with the page, whose scripts have changed it since: a part the two
   * agree on is not touched, whatever a script made of it. Where they differ, a custom
   * element, a script and a stylesheet are replaced whole, so that they run again, and
   * anything else is changed in place.
   *
   * What stands at the top of the window stays where it is, though what is above it grew
   * or shrank, which WebKit does not see to itself.
   */
  update(html: string): void {
    const next = this.#parsed(html)
    const anchors = this.#anchors()
    this.#patch(
      this.#document.documentElement,
      this.#shown.documentElement,
      next.documentElement
    )
    this.#shown = next
    const anchor = anchors.find(({ element }) => element.isConnected)
    if (anchor === undefined) return
    const moved = anchor.element.getBoundingClientRect().top - anchor.top
    if (moved !== 0) this.#window.scrollBy({ top: moved, behavior: 'instant' })
  }

  #parsed(html: string): Document {
    return new this.#window.DOMParser().parseFromString(html, 'text/html')
  }

  /** Makes of `live`, which was `shown` before any script ran, what `next` is. */
  #patch(live: Element, shown: Element, next: Element): void {
    for (const { name } of [...shown.attributes, ...next.attributes]) {
      const value = next.getAttribute(name)
      if (value === shown.getAttribute(name)) continue
      if (value === null) live.removeAttribute(name)
      else live.setAttribute(name, value)
    }
    const before = [...shown.childNodes]
    const after = [...next.childNodes]
    const nodes = standing(live, before)
    if (nodes === undefined) {
      // A script made this element's content its own, so no part of it can be told apart.
      if (!alike(before, after)) live.replaceChildren(...after.map((n) => this.#made(n)))
      return
    }
    let start = 0
    while (start < before.length && start < after.length) {
      if (!same(before[start], after[start])) break
      start++
    }
    let end = 0
    while (end < before.length - start && end < after.length - start) {
      if (!same(before[before.length - 1 - end], after[after.length - 1 - end])) break
      end++
    }
    const gone = nodes.slice(start, before.length - end)
    const come = after.slice(start, after.length - end)
    const rest = nodes[before.length - end] as ChildNode | undefined
    come.forEach((to, i) => {
      const node = gone[i] as ChildNode | undefined
      if (node === undefined) live.insertBefore(this.#made(to), rest ?? null)
      else this.#replace(node, before[start + i], to)
    })
    for (const node of gone.slice(come.length)) node.remove()
  }

  /** Makes of `node`, which was `shown`, what `to` is: in place where that is safe. */
  #replace(node: ChildNode, shown: ChildNode, to: ChildNode): void {
    if (same(shown, to)) return
    if (isElement(node) && isElement(shown) && isElement(to)) {
      if (shown.localName === to.localName && !RUNS.test(to.localName)) {
        this.#patch(node, shown, to)
        return
      }
    } else if (shown.nodeType === to.nodeType) {
      node.nodeValue = to.nodeValue
      return
    }
    node.replaceWith(this.#made(to))
  }

  /**
   * `node` as the page's own, its scripts made anew, since one the parser made for a
   * document that runs none never runs.
   */
  #made(node: ChildNode): Node {
    const made = this.#document.importNode(node, true)
    if (!isElement(made)) return made
    if (made.localName === 'script') return this.#script(made)
    for (const script of made.querySelectorAll('script')) {
      script.replaceWith(this.#script(script))
    }
    return made
  }

  #script(from: Element): HTMLScriptElement {
    const script = this.#document.createElement('script')
    for (const { name, value } of from.attributes) script.setAttribute(name, value)
    script.textContent = from.textContent
    return script
  }

  /**
   * What the window's top edge falls on, innermost first, each with where it stands: none
   * where the page is scrolled to its top, which it stays at. What is fixed or sticks
   * there says nothing of where the page is.
   */
  #anchors(): { element: Element; top: number }[] {
    if (this.#window.scrollY <= 0) return []
    const anchors: { element: Element; top: number }[] = []
    let children = this.#document.body.children
    for (;;) {
      const element = [...children].find(
        (child) =>
          child.getBoundingClientRect().bottom > 0 &&
          !/fixed|sticky/.test(this.#window.getComputedStyle(child).position)
      )
      if (element === undefined) return anchors
      const { top } = element.getBoundingClientRect()
      anchors.unshift({ element, top })
      if (top >= 0) return anchors
      children = element.children
    }
  }
}

/** Elements that run, or that a script defines, and so are never changed in place. */
const RUNS = /^(?:script|style|link|template)$|-/

function assertWindow(window: unknown): asserts window is Window & typeof globalThis {
  if (window === null) throw new TypeError('the document is open in no window')
}

const isElement = (node: Node): node is Element => node.nodeType === 1

/**
 * Whether two parsed nodes are the same markup. `isEqualNode` does not look inside a
 * `<template>`, so one that holds any is compared as text too.
 */
function same(a: Node, b: Node): boolean {
  if (!a.isEqualNode(b)) return false
  if (!isElement(a) || !(a.localName === 'template' || a.querySelector('template'))) {
    return true
  }
  return a.outerHTML === (b as Element).outerHTML
}

const alike = (a: readonly Node[], b: readonly Node[]): boolean =>
  a.length === b.length && a.every((node, i) => same(node, b[i]))

/**
 * The child of `live` that each of `shown`, its children before any script ran, stands as,
 * past any a script added; or `undefined` where one of them cannot be found.
 */
function standing(live: Element, shown: readonly ChildNode[]): ChildNode[] | undefined {
  const nodes: ChildNode[] = []
  let at = live.firstChild
  for (const node of shown) {
    while (at !== null && !(at.nodeName === node.nodeName && idOf(at) === idOf(node))) {
      at = at.nextSibling
    }
    if (at === null) return undefined
    nodes.push(at)
    at = at.nextSibling
  }
  return nodes
}

const idOf = (node: Node): string => (isElement(node) ? node.id : '')
