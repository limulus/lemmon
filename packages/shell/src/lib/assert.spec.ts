import { describe, expect, it } from 'vitest'

import { assert } from './assert.ts'

describe('assert()', () => {
  it('should throw what it is told of a value that is not so, and pass one that is', () => {
    expect(() => {
      assert(undefined, 'it was there')
    }).toThrow(new Error('it was there'))
    expect(() => {
      assert('yes', 'it was there')
    }).not.toThrow()
  })
})
