// The package under the `browser` condition: everything but `lib/load.ts`, which finds the
// artifact set with Node's file system. A browser is handed the set, and loads the core
// with `instantiate`.
export * from './lib/boundary.ts'
export * from './lib/core.ts'
export * from './lib/instantiate.ts'
export * from './lib/marks.ts'
export * from './lib/types.ts'
