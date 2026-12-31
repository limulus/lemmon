/** `highlighter()`'s preview half (D49): the same producer over the same highlight.js. */

import type { JsonValue } from '@limulus/lemmon-core'
import hljs from 'highlight.js'

import { codeHandler } from './code.ts'
import type { PreviewHooks } from '../plugins.ts'

export default (exclude: JsonValue): PreviewHooks => ({
  marks: [codeHandler(hljs, exclude as string[])],
})
