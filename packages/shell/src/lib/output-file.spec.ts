import { describe, expect, it } from 'vitest'

import { outputFile } from './output-file.ts'

describe('outputFile()', () => {
  it('should write a url ending in `/` as its directory’s `index.html`', () => {
    expect(outputFile('/')).toBe('index.html')
    expect(outputFile('/feed/the-rebound/')).toBe('feed/the-rebound/index.html')
  })

  it('should write any other url as the file it names', () => {
    expect(outputFile('/feed.xml')).toBe('feed.xml')
    expect(outputFile('/feed/x/index.html')).toBe('feed/x/index.html')
  })

  it('should name the file by what each segment’s percent-encoding stands for', () => {
    expect(outputFile('/notes/a%20b/')).toBe('notes/a b/index.html')
    expect(outputFile('/caf%C3%A9.html')).toBe('café.html')
  })

  it('should name no file for a url that does not stay inside the output', () => {
    for (const url of [
      'feed/',
      'https://limulus.net/',
      '/feed/?page=2',
      '/feed/#top',
      '//',
      '/a//b/',
      '/../x/',
      '/a/./b',
      '/a/%2E%2E/b',
      '/a%2Fb/',
      '/a%5Cb/',
      '/%E0%A4%A/',
    ]) {
      expect(outputFile(url), url).toBeUndefined()
    }
  })
})
