import type { WasmBoundary } from './boundary.ts'
import { Core } from './core.ts'

/**
 * Instantiates the glue over the given bytes (or compiled module) and returns a fresh
 * {@link Core} that names itself `version`, the release of this package `glue` and `wasm`
 * came from. Instantiation is per glue module and idempotent, so every call after the
 * first reuses the instance and just constructs another resident core.
 *
 * It uses no Node API, so a browser that was handed the artifact set loads the core with
 * it, where a Node host calls `loadCore`, which finds the set and its version on disk.
 */
export function instantiate(
  glue: WasmBoundary,
  wasm: BufferSource | WebAssembly.Module,
  version: string
): Core {
  glue.initSync({ module: wasm })
  // Asked before a core is constructed, as the cheapest call there is: in an instance an
  // earlier call trapped, it is the first to trap again, and a core constructed before it
  // would be left for the glue's finalizer to free in that instance, a throw no caller
  // could catch. What it answers is the crates' version, which no release changes.
  glue.version()
  return new Core(new glue.Core(), version)
}
