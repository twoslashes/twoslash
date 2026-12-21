import { ModuleKind } from 'typescript'
import { expect, it } from 'vitest'
import { twoslasher } from '../src/index'

it('emits CommonJS', () => {
  const files = `
// @filename: file-with-export.ts
export const helloWorld = "Example string";

// @filename: index.ts
import {helloWorld} from "./file-with-export"
console.log(helloWorld)
`
  const result = twoslasher(files, 'ts', {
    handbookOptions: { showEmit: true },
    compilerOptions: { module: ModuleKind.CommonJS },
  })
  expect(result.errors).toEqual([])
  expect(result.code!).toContain('require("./file-with-export")')
})

it('supports space before @filename', () => {
  const files = `
  // @filename: file-with-export.ts
export const helloWorld = "Example string";

  // @filename: index.ts
import {helloWorld} from "./file-with-export"
console.log(helloWorld)
`
  const result = twoslasher(files, 'ts', {
    handbookOptions: { showEmit: true },
    compilerOptions: { module: ModuleKind.CommonJS },
  })
  expect(result.errors).toEqual([])
  expect(result.code!).toContain('require("./file-with-export")')
})

it('parses JSON object lists in compiler option flags', () => {
  const result = twoslasher(`// @plugins: [{ "name": "@kitajs/ts-html-plugin", "strict": true }]\nconst a = 1\n`, 'ts')
  expect(result.meta.compilerOptions.plugins).toEqual([
    { name: '@kitajs/ts-html-plugin', strict: true },
  ])

  const single = twoslasher(`// @plugins: { "name": "@kitajs/ts-html-plugin" }\nconst a = 1\n`, 'ts')
  expect(single.meta.compilerOptions.plugins).toEqual([
    { name: '@kitajs/ts-html-plugin' },
  ])
})
