---
id: ∆YWj
completed: 2026-12-31 17:56:07 -07:00
---

## Backlog item

> - `∆YWj` A preview kit for the app
>   - `lem build` publishes the core, a browser engine and the site's inputs, so that the app
>     shows a post's page as it is typed (D49)

## Planning

Lemmon Composer, the app limulus.net's posts are written in, was to show a post's page
beside its text. Eric asked for the plan on 2026-12-31, thinking that limulus.net would
host the `.wasm`, or that it would go in the git repository, and that the app might have to
manage a git checkout. The plan answered that hosting on the site is right, that the core
alone is not enough, since every page prints what only a Node build knows (the scripts'
hashed urls, the sprites), and that previews need no checkout. A prototype rendered three
of limulus.net's documents byte for byte as `lem build` did before the item was written.

Eric decided, the same day:

- The preview updates as the post is typed, and its scroll position stays where it is. He
  asked whether the page could be updated incrementally, as Eleventy's dev server does.
- The kit is found under `/.well-known/`, at a name under a reversed domain:
  `/.well-known/net.limulus.lemmon.json`.
- Type checking in the app will use the same core later, and is no part of this.

## Refinement

`docs/decisions/D49-the-preview-kit.md` records the design. It landed on 2026-12-31 as
`8d77cae`, squashed from PR 1, and was released as 1.1.0, with `preview` in the config and
on a plugin, a `browser` export condition and `instantiate` in the core, and the engine's
`open` and `LivePage`.

Eric asked for a multi-agent review, with one reviewer to answer "Are you confident the
implementation has been reduced to its inherent complexity?". Two rounds and their
rechecks found these, all fixed before the release:

- The edited unit stayed in the resident core, so one post's edit could break the next
  post's preview. The site's own document is compiled back after each render.
- `LivePage` paired children by position, so an edit in two places at once (a footnote's
  reference and its note) replaced what stood between them. It pairs them by a longest
  common subsequence.
- A script that calls `document.write` erased the page.
- A plugin's browser half was trusted to answer what its plugin does. The build now runs
  each half in Node and checks it.
- Two of the fixes brought regressions of their own, in where an insertion is placed and in
  measuring boxes that clip, which the recheck caught.

The complexity reviewer answered "partly" both times: the design is at its inherent
complexity, and a little of the code could go. The cuts that cost nothing were taken. The
cap and the trimming on the longest common subsequence stayed, since without them a very
long code block costs too much memory.

The evidence:

- 28 of limulus.net's documents rendered by the kit equal `lem build`'s pages, apart from
  the stylesheet, which a preview holds inline.
- On limulus.net, which took 1.1.0 as `528fe4b`, the full `npm run verify` and the build
  passed in a fresh clone on Eric's Mac. CD run 53062740718 deployed it, and the manifest
  and the three files it names were fetched from the live site. The engine and the core
  have the names that the Mac's build gave them. The site file's name differs.

Not checked: WebKit. Everything in a browser was run in Chromium, and the app's first brief
(`∆WHE` in lemmon-app) starts by proving the kit in a `WKWebView`. `docs/shell.md` lists
the layouts in which the scroll position is not held.

## Retrospective

Each bug of the first review passed a suite with full coverage, and the two regressions
passed the same suite again. What found them was driving the kit as an app would: one
document after another through one `Preview`, and edits in two places of one page, in a real
browser. A resident object needs a test that uses it twice.
