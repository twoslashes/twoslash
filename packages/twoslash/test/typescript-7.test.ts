import { afterAll, expect, it } from 'vitest'
import { createTwoslasher, createTwoslasherAsync } from '../src/index'
import { typescriptVersions } from './typescript-versions'

const ts7 = typescriptVersions.find(i => i.id === 'ts7')!
const twoslasher = createTwoslasherAsync(ts7)
afterAll(() => twoslasher.close())

it('points the sync API to the async one', () => {
  expect(() => createTwoslasher(ts7)).toThrow('createTwoslasherAsync')
})

it('runs overlapping calls one after another', async () => {
  const results = await Promise.all([
    twoslasher('const a = 1\n//    ^?\n'),
    twoslasher('const b = "b"\n//    ^?\n'),
  ])
  expect(results.map(i => i.queries[0].text)).toEqual(['const a: 1', 'const b: "b"'])
})

it('applies compiler flags', async () => {
  const code = '// @noImplicitAny: false\nfunction fn(s) {}\n'
  expect((await twoslasher(code)).errors).toEqual([])
  await expect(twoslasher(code.split('\n').slice(1).join('\n'))).rejects.toThrow('7006')
})

it('rejects options TypeScript 7 removed', async () => {
  await expect(twoslasher('// @target: es5\nconst a = 1\n')).rejects.toThrow('Invalid compiler options')
})

it('rejects showEmit', async () => {
  await expect(twoslasher('// @showEmit\nconst a = 1\n')).rejects.toThrow(`Option 'showEmit' is not supported`)
})

it('rejects files in directories that do not exist', async () => {
  await expect(twoslasher('// @filename: missing/a.ts\nexport const a = 1\n')).rejects.toThrow(`Directory`)
})

it('handles JSDoc paragraphs starting with *@ without crashing', async () => {
  const result = await twoslasher('/**\n * Intro\n *\n * *@not-a-tag in italics*\n */\ndeclare const value: number\nvalue\n//^?\n')
  expect(result.queries[0].docs).toContain('*@not-a-tag in italics*')
})

it('waits for in-flight calls on close and allows closing twice', async () => {
  const instance = createTwoslasherAsync(ts7)
  const pending = instance('const x = 42\n//    ^?\n')
  await instance.close()
  await instance.close()
  expect((await pending).queries[0].text).toBe('const x: 42')
})
