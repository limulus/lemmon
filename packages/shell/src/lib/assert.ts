/**
 * Throws an error saying `message` unless `value` is truthy: `node:assert` for the modules
 * the preview engine runs in a browser (D49), which has none.
 */
export function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message)
}
