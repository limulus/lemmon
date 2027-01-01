# D49 — The preview kit

- **Status:** Accepted 2026-12-31, settled while building `∆YWj`; refines D42 and D44
- **Backlog item:** `∆YWj`
- **Normative text:** `docs/shell.md` § The preview kit, and the config's `preview`

## Context

Lemmon Composer, the app limulus.net's posts are written in, is to show a post's page as
it is typed, on an iPhone, an iPad and a Mac. The core runs there as it is, in WebKit, and
its two-call compile and its load are JSON. What does not run there is Node, and so the
shell, esbuild and svg-sprite, whose results every page of the site prints: a script's
hashed url, an inline sprite. Only the site's own build has those, and it has everything
else a page needs too.

A prototype measured on limulus.net on 2026-12-31 rendered an edited article, a new link
post and a new TIL byte for byte as `lem build` did, in a headless Chromium, by keeping a
build's core inputs and running the shell's own front-matter reader, transforms and mark
handlers over them.

## Decision

**A build publishes what a preview needs, where the config's `preview` names a
directory.** The kit is four files: the core's `.wasm`; an engine, one ES module holding
the glue and the shell's own code; the site, as JSON; and a manifest, which names the other
three. Each of the three is named by a hash of its content, in the eight-character form
D45's bundles have, so a CDN caches them forever and an app downloads only what changed.
`build.time` is not in the kit, and the shell's `ambient.lem` goes in it under a fixed
path, so one site makes one kit wherever and whenever it is built.

**The manifest is at `/.well-known/net.limulus.lemmon.json` on every site**, so that an
editor told only a site's address finds the kit. The three files it names go where the site
says, since nothing has to guess them and `/.well-known/` is for finding things, not for
holding megabytes. The name is under a domain Lemmon's author holds, reversed, so that it
cannot be another tool's (Eric, 2026-12-31). It is not in IANA's registry, which RFC 8615
asks for; register it if sites other than limulus.net come to publish one. The core and the
site it names are for the kit's own engine to open, and their form is no contract: an editor
that is to check types gets that from an engine that exports it.

**The engine is the shell's code, not a second shell.** The front-matter reader, the
document transforms, the typing of a page by its glob and the resolving of marks each moved
to, or became, a module with no Node API, and the build and the engine call the same ones.
The core has a `browser` export condition, which leaves out the module that finds the
artifact on disk. A Node import that slips into one of them fails the bundle, and so the
specs.

**A plugin says what stands for it in a browser**: `preview: {module, data?}`, a module
whose default export makes the plugin's `transformDocument` and `marks` from JSON the
build captured after the asset hooks ran. A plugin with either hook and no half is an error
where the site names `preview`, since a page would otherwise preview as the site never
publishes it (invariant 10), and so is a half that answers fewer marks, or fewer keys of one, than its plugin. The
build makes each half in Node to see that, so that a fault in one stops a build, which its
author is watching, and not a preview.
`bundler()`'s half writes the page's styles in a `<style>`, since a preview has nowhere to
serve a stylesheet from.

**A render keeps nothing.** Each starts from the built site, with the one document put in
or replaced, in path order. A draft never shows in another draft's list, as it would not
once either is published. The core holds the units it compiled, so the engine compiles the
site's own document back over the edited one after each render.

**The page is updated in place.** The engine also exports `LivePage`, run in the page
shown, which compares each render with the one before and changes only what differs. Children are
paired by a longest common subsequence, of their markup and then of their names, since one
keystroke can change a page in several places: a footnote's reference and its note. It
never compares a render with the page, because a site's scripts change the page: limulus.net
has a map that appends its canvas to its element, and demos that replace their content.
What stands at the top of the window is held where it is.

**The kit is public, so a site with an `env("…")` binding is refused one**, at the binding.

## Alternatives considered

- **A git checkout in the app, built there.** Rejected: iOS runs no Node, and the script
  hashes and sprites need it.
- **A server that renders.** Rejected: it needs a host, and a preview would need a network.
- **The app calling the core itself.** Rejected: the shell's rules, the front matter's
  derived fields among them, would be written a second time in Swift, and drift.
- **Bundling the engine in the app.** Rejected as the first choice: a site on a newer
  Lemmon than the app's would preview wrongly, or not at all. The kit's core is the one
  that built the site.
- **Freezing every plugin's output.** Rejected: a highlighter and a link-post transform
  depend on the text being typed.
- **Running a site's own plugins as they are.** Rejected: a module that builds an asset
  imports Node, and a bundler cannot leave out half of it.
- **The manifest beside the other three, as `/preview/kit.json`.** Rejected: an editor would
  need each site's directory as well as its address.
- **Reloading the page on each edit.** Rejected: the scroll position moves, and videos,
  maps and demos start again.
- **morphdom, as Eleventy's dev server updates a page.** Rejected: it compares the next
  render with the page itself, so it would undo what the scripts did, a map's canvas
  among them, unless told of every such element.

## Consequences

- `preview: '/lemmon/'` costs limulus.net about 0.3 s a build, `lem dev`'s and
  `lem check`'s among them, for the bundle, and about 1.3 MB gzipped on its host: 748 KB of
  core, 360 KB of engine and 163 KB of site.
- In headless Chromium the site opens in about 95 ms and a document renders in 14 to 20 ms.
  WebKit has not been measured.
- `build.bodies` is empty in a preview, so a document whose own layout reads another's body
  gets a runtime error there. On limulus.net only the feeds read one, and they are no
  documents. Links are not checked.
- A page template (`.lem`) is not previewed: it can define what a layout reads, so an edit
  reaches other files.
- A deploy step that leaves out dot-directories leaves out the manifest, and the site says
  nothing of it. GitHub's `actions/upload-artifact` is one, by default.
- The manifest carries a `format` number, the contract with what opens the kit: a change to
  its fields or to the engine's exports that an older app cannot read takes the next one.
