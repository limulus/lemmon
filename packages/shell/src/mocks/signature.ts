import type { JsonValue } from '@limulus/lemmon-core'

import type { PreviewHooks } from '../lib/plugins.ts'

/** The preview half of `signer()` in `preview.ts`. */
export default (data: JsonValue): PreviewHooks => ({
  transformDocument: ({ body }) => `${body}\nSigned.\n`,
  marks: [
    {
      name: 'sprite',
      produce: ({ marks }) => marks.map(() => (data as { sprite: string }).sprite),
    },
  ],
})
