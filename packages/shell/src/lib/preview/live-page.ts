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
   * element, a script and a video are replaced whole, so that they start
   * again, and anything else is changed in place. A `type="module"` script with a `src` the
   * page has loaded is the exception: a browser runs one once, however often it is placed.
   *
   * What stands at the top of the window stays where it is, though what is above it grew
   * or shrank, which WebKit does not see to itself.
   *
   * It is for a page that has finished loading: the parser would add the rest of one that
   * has not to what is made of it here.
   */
  update(html: string): void {
    const next = this.#parsed(html)
    const anchors = this.#anchors()
    this.#writing(() => {
      this.#patch(
        this.#document.documentElement,
        this.#shown.documentElement,
        next.documentElement
      )
    })
    this.#shown = next
    const anchor = anchors.find(({ element }) => element.isConnected)
    if (anchor === undefined) return
    const moved = anchor.element.getBoundingClientRect().top - anchor.top
    if (moved !== 0) this.#window.scrollBy({ top: moved, behavior: 'instant' })
  }

  #parsed(html: string): Document {
    return new this.#window.DOMParser().parseFromString(html, 'text/html')
  }

  /**
   * Runs `patch`, placing what each script it adds writes with `document.write` after that
   * script, as the parser would: of a page that has loaded, a write erases all there is.
   */
  #writing(patch: () => void): void {
    const document = this.#document
    const written = new Map<ChildNode, string>()
    document.write = (...html: string[]) => {
      const script = document.currentScript
      if (script === null) return
      written.set(script, (written.get(script) ?? '') + html.join(''))
    }
    document.writeln = (...html: string[]) => {
      document.write(...html, '\n')
    }
    try {
      patch()
      // A script written here may write too, which adds it to those this goes through.
      for (const [script, html] of written) {
        script.after(this.#ready(document.createRange().createContextualFragment(html)))
      }
    } finally {
      // What the document has of its own, over the prototype's.
      Reflect.deleteProperty(document, 'write')
      Reflect.deleteProperty(document, 'writeln')
    }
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
      if (shown.innerHTML === next.innerHTML) return
      live.replaceChildren(...after.map((node) => this.#made(node)))
      return
    }
    const pairs = paired(before, after)
    // What comes is placed before what goes, so that `at` is in the page to place it by.
    let at = 0
    after.forEach((to, i) => {
      const from = pairs.get(i)
      if (from === undefined) {
        live.insertBefore(this.#made(to), (nodes[at] as ChildNode | undefined) ?? null)
        return
      }
      if (markup(before[from]) !== markup(to)) this.#replace(nodes[from], before[from], to)
      at = from + 1
    })
    const kept = new Set(pairs.values())
    nodes
      .filter((_, i) => !kept.has(i))
      .forEach((node) => {
        node.remove()
      })
  }

  /**
   * Makes of `node`, which was `shown`, what `to` is, a node of the same name: in place
   * where that is safe.
   */
  #replace(node: ChildNode, shown: ChildNode, to: ChildNode): void {
    if (!isElement(to)) node.nodeValue = to.nodeValue
    else if (RUNS.test(to.localName)) node.replaceWith(this.#made(to))
    else this.#patch(node as Element, shown as Element, to)
  }

  /** `node` as the page's own, ready to be placed. */
  #made(node: ChildNode): Node {
    const fragment = this.#document.createDocumentFragment()
    fragment.append(this.#document.importNode(node, true))
    return this.#ready(fragment)
  }

  /**
   * `fragment`, as parsed, ready to be placed in the page: its scripts made anew, since one
   * the parser made for a document that runs none never runs, and what a `<noscript>` holds
   * as the text it is where they do.
   */
  #ready(fragment: DocumentFragment): DocumentFragment {
    for (const element of fragment.querySelectorAll('noscript')) {
      element.textContent = element.innerHTML
    }
    for (const script of fragment.querySelectorAll('script')) {
      script.replaceWith(this.#script(script))
    }
    return fragment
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

/**
 * Elements that run, play, or that a script defines, and so are never changed in place, with
 * those whose children are not what they show.
 */
const RUNS = /^(?:script|video|audio|template|noscript)$|-/

function assertWindow(window: unknown): asserts window is Window & typeof globalThis {
  if (window === null) throw new TypeError('the document is open in no window')
}

const isElement = (node: Node): node is Element => node.nodeType === 1

/** What `node` is written as: two of one name are the same where this is. */
const markup = (node: ChildNode): string =>
  isElement(node) ? node.outerHTML : `${node.nodeName} ${node.nodeValue}`

const named = (node: ChildNode): string =>
  isElement(node) ? `${node.localName} ${node.id}` : node.nodeName

/**
 * The child of `live` that each of `shown`, its children before any script ran, stands as,
 * past any a script added; or `undefined` where one of them cannot be found.
 */
function standing(live: Element, shown: readonly ChildNode[]): ChildNode[] | undefined {
  const pairs = paired([...live.childNodes], shown, [markup, named])
  if (pairs.size < shown.length) return undefined
  return shown.map((_, i) => live.childNodes[pairs.get(i)!])
}

/**
 * Which of `before` each of `after` is, by their indexes, both in order: as many as can be
 * of the same markup, and between those as many as can be of the same name, or whatever
 * else `keys` say in turn.
 */
function paired(
  before: readonly ChildNode[],
  after: readonly ChildNode[],
  [key, ...keys]: ((node: ChildNode) => string)[] = [markup, (node) => node.nodeName]
): Map<number, number> {
  const pairs = new Map<number, number>()
  const common = longestCommon(before.map(key), after.map(key))
  let [i, j] = [0, 0]
  for (const [nextI, nextJ] of [...common, [before.length, after.length]]) {
    if (keys.length > 0 && nextI > i && nextJ > j) {
      const between = paired(before.slice(i, nextI), after.slice(j, nextJ), keys)
      for (const [b, a] of between) pairs.set(j + b, i + a)
    }
    if (nextI < before.length) pairs.set(nextJ, nextI)
    ;[i, j] = [nextI + 1, nextJ + 1]
  }
  return pairs
}

/** The most cells {@link longestCommon} fills: a thousand changed children by a thousand. */
const CELLS = 1_000_000

/**
 * The longest common subsequence of `a` and `b`, as the pairs of indexes it is at, or only
 * what they start and end with alike where what is between is too long to compare.
 */
function longestCommon(a: readonly string[], b: readonly string[]): [number, number][] {
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let [m, n] = [a.length, b.length]
  while (m > start && n > start && a[m - 1] === b[n - 1]) [m, n] = [m - 1, n - 1]
  const pairs = a.slice(0, start).map((_, i): [number, number] => [i, i])
  const width = n - start + 1
  if ((m - start) * (n - start) <= CELLS) {
    // `lengths[i * width + j]` is the length for what follows `start + i` and `start + j`.
    const lengths = new Uint32Array((m - start + 1) * width)
    for (let i = m - start - 1; i >= 0; i--) {
      for (let j = n - start - 1; j >= 0; j--) {
        const at = i * width + j
        lengths[at] =
          a[start + i] === b[start + j]
            ? lengths[at + width + 1] + 1
            : Math.max(lengths[at + width], lengths[at + 1])
      }
    }
    let [i, j] = [0, 0]
    while (lengths[i * width + j] > 0) {
      const at = i * width + j
      if (a[start + i] === b[start + j]) pairs.push([start + i++, start + j++])
      else if (lengths[at + width] >= lengths[at + 1]) i++
      else j++
    }
  }
  for (let i = m; i < a.length; i++) pairs.push([i, n + i - m])
  return pairs
}
