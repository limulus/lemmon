import type { HLJSApi, Language } from 'highlight.js'

import type { PluginHandler } from '../plugins.ts'

/** Every language `hljs` has, by name and by alias. */
export function languagesOf(hljs: HLJSApi): Set<string> {
  return new Set(
    hljs
      .listLanguages()
      .flatMap((name) => [name, ...((hljs.getLanguage(name) as Language).aliases ?? [])])
  )
}

/** The producer of `code` in every language `hljs` has but those `exclude` lists. */
export function codeHandler(hljs: HLJSApi, exclude: readonly string[]): PluginHandler {
  return {
    name: 'code',
    keys: [...languagesOf(hljs)].filter((key) => !exclude.includes(key)),
    payload: 'Code',
    keyedBy: 'language',
    produce: ({ marks }) =>
      marks.map(({ key, payload }) => {
        const { code } = payload as { code: string }
        // A producer listing keys is given only the marks carrying one of them.
        const { value } = hljs.highlight(code, {
          language: key as string,
          ignoreIllegals: true,
        })
        return `<pre><code class="hljs">${value}</code></pre>`
      }),
  }
}
