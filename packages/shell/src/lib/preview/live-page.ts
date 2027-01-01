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
  /** What each script added since wrote with `document.write`. */
  readonly #written = new Map<ChildNode, string>()

  constructor(document: Document, html: string) {
    assertWindow(document.defaultView)
    this.#document = document
    this.#window = document.defaultView
    this.#shown = this.#parsed(html)
    this.#keepWritten(document)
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
    this.#patch(
      this.#document.documentElement,
      this.#shown.documentElement,
      next.documentElement
    )
    this.#placeWritten()
    this.#shown = next
    const anchor = anchors.find(({ element }) => element.isConnected)
    if (anchor === undefined) return
    const moved = anchor.element.getBoundingClientRect().top - anchor.top
    if (moved !== 0) this.#window.scrollBy({ top: moved, behavior: 'instant' })
  }

  #parsed(html: string): Document {
    return new this.#window.DOMParser().parseFromString(
      html.replace(NOSCRIPT, emptied),
      'text/html'
    )
  }

  /**
   * Has `document.write` keep what a script writes for {@link #placeWritten}: of a page that
   * has loaded, the browser's own erases all there is.
   */
  #keepWritten(document: Document): void {
    document.write = (...html: string[]) => {
      const script = document.currentScript
      if (script === null) return
      // For a script from a file, which runs once an update is over.
      if (this.#written.size === 0)
        queueMicrotask(() => {
          this.#placeWritten()
        })
      this.#written.set(script, (this.#written.get(script) ?? '') + html.join(''))
    }
    document.writeln = (...html: string[]) => {
      document.write(...html, '\n')
    }
  }

  /** Places what each script wrote after that script, as the parser would. */
  #placeWritten(): void {
    // A script written here may write too, which adds it to those this goes through.
    for (const [script, html] of this.#written) {
      script.after(this.#ready(this.#document.createRange().createContextualFragment(html)))
    }
    this.#written.clear()
  }

  /** Makes of `live`, which was `shown` before any script ran, what `next` is. */
  #patch(live: Element, shown: Element, next: Element): void {
    for (const { name } of [...shown.attributes, ...next.attributes]) {
      const to = next.getAttributeNode(name)
      if (to?.value === shown.getAttributeNode(name)?.value) continue
      if (to === null) live.removeAttribute(name)
      else live.setAttributeNode(this.#document.importNode(to))
    }
    const before = [...shown.childNodes]
    const after = [...next.childNodes]
    const nodes = standing(live, before)
    const pairs = paired(before, after)
    const untouched = new Set<number>()
    for (const [i, from] of pairs) {
      if (markup(before[from]) === markup(after[i])) untouched.add(from)
    }
    const lost = before.filter((_, i) => nodes[i] === undefined && !untouched.has(i))
    if (
      lost.length > 0 ||
      (nodes.length > 0 && nodes.every((node) => node === undefined))
    ) {
      // A script took away what is to change, or made this element's content its own.
      if (shown.innerHTML === next.innerHTML) return
      live.replaceChildren(...after.map((node) => this.#made(node)))
      return
    }
    // What comes goes before the next child there was, at the end after them all, or, where a
    // script took that next one, after the last so far that is still here.
    let at = 0
    let last: ChildNode | undefined
    after.forEach((to, i) => {
      const from = pairs.get(i)
      let placed: ChildNode | undefined
      if (from === undefined) {
        const made = this.#made(to)
        const next = nodes[at]
        placed = made.lastChild!
        if (at === nodes.length) live.append(made)
        else if (next?.parentNode === live) next.before(made)
        else if (last === undefined) live.prepend(made)
        else last.after(made)
      } else {
        at = from + 1
        placed = nodes[from]
        if (!untouched.has(from)) placed = this.#replace(placed!, before[from], to)
      }
      if (placed?.parentNode === live) last = placed
    })
    const kept = new Set(pairs.values())
    nodes.forEach((node, i) => {
      if (!kept.has(i)) node?.remove()
    })
  }

  /**
   * Makes of `node`, which was `shown`, what `to` is, a node of the same name: in place
   * where that is safe.
   */
  #replace(node: ChildNode, shown: ChildNode, to: ChildNode): ChildNode {
    if (isElement(to) && RUNS.test(to.localName)) {
      const made = this.#made(to)
      const placed = made.lastChild!
      node.replaceWith(made)
      return placed
    }
    if (isElement(to)) this.#patch(node as Element, shown as Element, to)
    else node.nodeValue = to.nodeValue
    return node
  }

  /** `node` as the page's own, ready to be placed. */
  #made(node: ChildNode): DocumentFragment {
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
    for (const script of fragment.querySelectorAll('script')) {
      script.replaceWith(this.#script(script))
    }
    return fragment
  }

  #script(from: Element): HTMLScriptElement {
    const script = this.#document.createElement('script')
    // As nodes, since a parser takes names that `setAttribute` refuses, and gives an SVG
    // element's their namespace.
    for (const attribute of from.attributes) {
      script.setAttributeNode(this.#document.importNode(attribute))
    }
    // A script made so is async unless told, and would run before those written above it.
    script.async = from.hasAttribute('async')
    script.textContent = from.textContent
    return script
  }

  /**
   * What the window's top edge falls on, innermost first, each with where it stands: none
   * where the page is scrolled to its top, which it stays at.
   */
  #anchors(): Anchor[] {
    return this.#window.scrollY <= 0 ? [] : this.#edge(this.#document.body.children)
  }

  /**
   * What of `children` the top edge falls on, or the first below it. What is out of the
   * flow says nothing of where the page is, and what crosses the edge with all it holds
   * above it, as the shorter of two columns does, says less than what stands beside it.
   */
  #edge(children: Iterable<Element>): Anchor[] {
    let crossing: Anchor[] = []
    for (const element of children) {
      const { position, display, overflowY } = this.#window.getComputedStyle(element)
      if (/absolute|fixed|sticky/.test(position)) continue
      const { top, bottom: end } = element.getBoundingClientRect()
      // What it holds may run past its own box, where that has a height set, or floats.
      const runs = overflowY === 'visible' ? element.scrollHeight : 0
      const bottom = Math.max(end, top + runs)
      const boxless = display === 'contents'
      if (!boxless && bottom <= 0) continue
      if (!boxless && top >= 0) return crossing.length > 0 ? crossing : [{ element, top }]
      const inner = this.#edge(element.children)
      if (boxless) {
        if (inner.length > 0) return inner
      } else if (inner.length > 0 || element.childElementCount === 0) {
        return [...inner, { element, top }]
      } else if (crossing.length === 0) crossing = [{ element, top }]
    }
    return crossing
  }
}

/** An element, and how far below the top of the window it stands. */
interface Anchor {
  element: Element
  top: number
}

/**
 * A `<noscript>` with what it holds, past any script. Emptied before a render is parsed,
 * since it shows nothing where scripts run, and a parser that runs none ends the `<head>` at
 * an image in one.
 */
const NOSCRIPT = /<script\b[^]*?<\/script>|(<noscript\b[^>]*>)[^]*?(?=<\/noscript>)/gi

const emptied = (all: string, noscript?: string): string => noscript ?? all

/**
 * Elements that run, play, or that a script defines, and so are never changed in place, and
 * a template, whose children are not what it holds.
 */
const RUNS = /^(?:script|video|audio|template)$|-/

function assertWindow(window: unknown): asserts window is Window & typeof globalThis {
  if (window === null) throw new TypeError('the document is open in no window')
}

const isElement = (node: Node): node is Element => node.nodeType === 1

/** What `node` is written as: two of one name are the same where this is. */
const markup = (node: ChildNode): string =>
  isElement(node) ? node.outerHTML : `${node.nodeName} ${node.nodeValue}`

/**
 * What tells one child from another, the surest first: its markup, its name and id, and its
 * name alone, since a script may give an element an id.
 */
const KEYS: readonly ((node: ChildNode) => string)[] = [
  markup,
  (node) => (isElement(node) ? `${node.localName} ${node.id}` : node.nodeName),
  (node) => node.nodeName,
]

/**
 * The child of `live` that each of `shown`, its children before any script ran, stands as,
 * past any a script added; or `undefined` for one a script took away, and for one of the same
 * name that it changed, since there is no telling which of them that is.
 */
function standing(live: Element, shown: readonly ChildNode[]): (ChildNode | undefined)[] {
  const children = [...live.childNodes]
  const pairs = paired(children, shown)
  const found = shown.map((_, i) => children[pairs.get(i) ?? -1])
  const taken = new Set(shown.filter((_, i) => !pairs.has(i)).map((node) => node.nodeName))
  return found.map((node, i) => {
    const sure =
      !taken.has(shown[i].nodeName) || (node && markup(node) === markup(shown[i]))
    return sure ? node : undefined
  })
}

/**
 * Which of `before` each of `after` is, by their indexes, both in order: as many as can be
 * by the first of `keys`, and between those as many as can be by the next.
 */
function paired(
  before: readonly ChildNode[],
  after: readonly ChildNode[],
  [key, ...keys] = KEYS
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
