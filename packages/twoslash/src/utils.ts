import type { createPositionConverter, Range } from 'twoslash-protocol'
import type { CompilerOptions } from 'typescript'
import type { IdentifierSpan } from './pipeline'
import type { CompilerOptionDeclaration, ParsedFlagNotation, TwoslashReturnMeta, VirtualFile } from './types'
import { hash as objectHash } from 'ohash'
import { defaultHandbookOptions } from './defaults'
import { TwoslashError } from './error'
import { reAnnonateMarkers, reConfigBoolean, reConfigValue, reCutAfter, reCutBefore, reCutEnd, reCutStart, reFilenamesMakers } from './regexp'

export function getObjectHash(obj: any): string {
  return objectHash(obj)
}

export function parsePrimitive(value: string, type: string): any {
  // eslint-disable-next-line valid-typeof
  if (typeof value === type)
    return value
  switch (type) {
    case 'number':
      return +value
    case 'string':
      return value
    case 'boolean':
      return value.toLowerCase() === 'true' || value.length === 0
  }

  throw new TwoslashError(
    `Unknown primitive value in compiler flag`,
    `The only recognized primitives are number, string and boolean. Got ${type} with ${value}.`,
    `This is likely a typo.`,
  )
}

export function typesToExtension(types: string) {
  const map: Record<string, string> = {
    js: 'js',
    javascript: 'js',
    ts: 'ts',
    typescript: 'ts',
    tsx: 'tsx',
    jsx: 'jsx',
    json: 'json',
    jsn: 'json',
    map: 'json',
    mts: 'ts',
    cts: 'ts',
    mjs: 'js',
    cjs: 'js',
  }

  if (map[types])
    return map[types]

  throw new TwoslashError(
    `Unknown TypeScript extension given to Twoslash`,
    `Received ${types} but Twoslash only accepts: ${Object.keys(map)} `,
    ``,
  )
}

/** The subset of a syntax node shared by the TypeScript 5/6 and 7 ASTs */
export interface SyntaxNode {
  kind: number
  forEachChild: <T>(cb: (node: SyntaxNode) => T) => T | undefined
  getStart: () => number
  getText: () => string
}

export function getIdentifierTextSpans(sourceFile: SyntaxNode, identifierKind: number, fileOffset: number) {
  const textSpans: IdentifierSpan[] = []
  checkChildren(sourceFile)
  return textSpans

  function checkChildren(node: SyntaxNode) {
    node.forEachChild((child) => {
      if (child.kind === identifierKind) {
        const text = child.getText()
        const start = child.getStart() + fileOffset
        const end = start + text.length
        textSpans.push([start, end, text])
      }

      checkChildren(child)
    })
  }
}

export function getOptionValueFromMap(name: string, key: string, optMap: Map<string, string>) {
  const result = optMap.get(key.toLowerCase())
  if (result === undefined) {
    const keys = Array.from(optMap.keys() as any)

    throw new TwoslashError(
      `Invalid inline compiler value`,
      `Got ${key} for ${name} but it is not a supported value by the TS compiler.`,
      `Allowed values: ${keys.join(',')}`,
    )
  }
  return result
}

export function splitFiles(code: string, defaultFileName: string, root: string) {
  const matches = Array.from(code.matchAll(reFilenamesMakers))
  const allFilenames = matches.map(match => match[1].trimEnd())
  let currentFileName = allFilenames.includes(defaultFileName)
    ? '__index__.ts'
    : defaultFileName
  const files: VirtualFile[] = []

  let index = 0
  for (const match of matches) {
    const offset = match.index!
    const content = code.slice(index, offset)
    if (content) {
      files.push({
        offset: index,
        filename: currentFileName,
        filepath: root + currentFileName,
        content,
        extension: getExtension(currentFileName),
      })
    }
    currentFileName = match[1].trimEnd()
    index = offset
  }

  if (index < code.length) {
    const content = code.slice(index)
    files.push({
      offset: index,
      filename: currentFileName,
      filepath: root + currentFileName,
      content,
      extension: getExtension(currentFileName),
    })
  }

  return files
}

export function getExtension(fileName: string) {
  return fileName.split('.').pop()!
}

export function parseFlag(
  name: string,
  value: any,
  start: number,
  end: number,
  customTags: string[],
  tsOptionDeclarations: CompilerOptionDeclaration[],
): ParsedFlagNotation {
  if (customTags.includes(name)) {
    return {
      type: 'tag',
      name,
      value,
      start,
      end,
    }
  }

  const compilerDecl = tsOptionDeclarations.find(d => d.name.toLocaleLowerCase() === name.toLocaleLowerCase())
  // if it's compilerOptions
  if (compilerDecl) {
    switch (compilerDecl.type) {
      case 'number':
      case 'string':
      case 'boolean':
        return {
          type: 'compilerOptions',
          name: compilerDecl.name,
          value: parsePrimitive(value, compilerDecl.type),
          start,
          end,
        }
      case 'list': {
        const elementType = compilerDecl.element!.type
        if (elementType === 'object') {
          const parsed = JSON.parse(value)
          return {
            type: 'compilerOptions',
            name: compilerDecl.name,
            value: Array.isArray(parsed) ? parsed : [parsed],
            start,
            end,
          }
        }
        const strings = value.split(',') as string[]
        const resolved = typeof elementType === 'string'
          ? strings.map(v => parsePrimitive(v, elementType))
          : strings.map(v => getOptionValueFromMap(compilerDecl.name, v, elementType as Map<string, string>))
        return {
          type: 'compilerOptions',
          name: compilerDecl.name,
          value: resolved,
          start,
          end,
        }
      }
      case 'object':
        return {
          type: 'compilerOptions',
          name: compilerDecl.name,
          value: JSON.parse(value),
          start,
          end,
        }
      default: {
        // It's a map
        return {
          type: 'compilerOptions',
          name: compilerDecl.name,
          value: getOptionValueFromMap(compilerDecl.name, value, compilerDecl.type),
          start,
          end,
        }
      }
    }
  }

  // if it's handbookOptions
  if (Object.keys(defaultHandbookOptions).includes(name)) {
    // "errors" is a list of numbers
    if (name === 'errors' && typeof value === 'string')
      value = value.split(' ').map(Number)

    // "noErrors" can be a boolean or a list of numbers
    if (name === 'noErrors' && typeof value === 'string') {
      if (value === 'true')
        value = true
      else if (value === 'false')
        value = false
      else
        value = value.split(' ').map(Number)
    }

    return {
      type: 'handbookOptions',
      name,
      value,
      start,
      end,
    }
  }

  // unknown compiler flag
  return {
    type: 'unknown',
    name,
    value,
    start,
    end,
  }
}

export function findFlagNotations(code: string, customTags: string[], tsOptionDeclarations: CompilerOptionDeclaration[]) {
  const flagNotations: ParsedFlagNotation[] = []

  // #extract compiler options
  Array.from(code.matchAll(reConfigBoolean)).forEach((match) => {
    const index = match.index!
    const name = match[1]
    flagNotations.push(
      parseFlag(name, true, index, index + match[0].length + 1, customTags, tsOptionDeclarations),
    )
  })
  Array.from(code.matchAll(reConfigValue)).forEach((match) => {
    const name = match[1]
    if (name === 'filename')
      return
    const index = match.index!
    const value = match[2]
    flagNotations.push(
      parseFlag(name, value, index, index + match[0].length + 1, customTags, tsOptionDeclarations),
    )
  })
  return flagNotations
}

export interface FindCutNotationsOptions {
  reCutBefore?: RegExp
  reCutAfter?: RegExp
  reCutStart?: RegExp
  reCutEnd?: RegExp
}

export function findCutNotations(code: string, meta: Pick<TwoslashReturnMeta, 'removals'>, options: FindCutNotationsOptions = {}) {
  const mergedReCutBefore = options.reCutBefore || reCutBefore
  const mergedReCutAfter = options.reCutAfter || reCutAfter
  const mergedReCutStart = options.reCutStart || reCutStart
  const mergedReCutEnd = options.reCutEnd || reCutEnd

  let removals: Range[] = []
  const lines = code.split('\n')
  const cutStarts: Array<{ idx: number, line: number }> = []
  // start character after \n
  let idx = 0
  let lineIndex = 0

  for (const line of lines) {
    const comment = line.trim()

    if (comment.match(mergedReCutBefore)) {
      removals = [[0, idx + line.length + 1]]
    }
    else if (comment.match(mergedReCutAfter)) {
      removals.push([idx, code.length])
      break
    }
    else if (comment.match(mergedReCutStart)) {
      cutStarts.push({ idx, line: lineIndex })
    }
    else if (comment.match(mergedReCutEnd)) {
      const start = cutStarts.pop()

      if (start === undefined) {
        const startLine = lines.findIndex((l, i) => i > lineIndex && l.trim().match(mergedReCutStart))

        if (startLine === -1) {
          throw new TwoslashError(
            `Mismatched cut markers`,
            `You have an unclosed cut-end at line ${lineIndex + 1}`,
            `Add a cut-start before line ${lineIndex + 1}.`,
          )
        }

        throw new TwoslashError(
          `Mismatched cut markers`,
          `You have a cut-start at line ${startLine + 1} which is after the cut-end at line ${lineIndex + 1}`,
          `Move the cut-start to before line ${lineIndex + 1}.`,
        )
      }

      removals.push([start.idx, idx + line.length + 1])
    }

    lineIndex++
    idx += line.length + 1
  }

  if (cutStarts.length > 0) {
    throw new TwoslashError(
      `Mismatched cut markers`,
      `You have unclosed cut-starts at line(s) ${cutStarts.map(s => s.line + 1).join(', ')}`,
      `Add a cut-end after each cut-start.`,
    )
  }

  if (meta)
    meta.removals.push(...removals)

  return removals
}

export function findQueryMarkers(
  code: string,
  meta: Pick<TwoslashReturnMeta, 'positionQueries' | 'positionCompletions' | 'positionHighlights' | 'removals'>,
  pc: ReturnType<typeof createPositionConverter>,
) {
  if (code.includes('//')) {
    const linesQuery = new Set<number>()
    Array.from(code.matchAll(reAnnonateMarkers)).forEach((match) => {
      const type = match[1] as '?' | '|' | '^^'
      const index = match.index!
      meta.removals.push([index, index + match[0].length + 1])
      const markerIndex = match[0].indexOf('^')

      const pos = pc.indexToPos(index + markerIndex)
      let targetLine = pos.line - 1
      while (linesQuery.has(targetLine) && targetLine >= 0)
        targetLine -= 1

      const targetIndex = pc.posToIndex(targetLine, pos.character)
      if (type === '?') {
        meta.positionQueries.push(targetIndex)
      }
      else if (type === '|') {
        meta.positionCompletions.push(targetIndex)
      }
      else {
        const markerLength = match[0].lastIndexOf('^') - markerIndex + 1
        meta.positionHighlights.push([
          targetIndex,
          targetIndex + markerLength,
          match[2]?.trim(),
        ])
      }
      linesQuery.add(pos.line)
    })
  }
  return meta
}

/** De-extension a filename, used for going from an output file to the source */
export function removeTsExtension(filename: string) {
  // originally, .replace(".jsx", "").replace(".js", "").replace(".d.ts", "").replace(".map", "")
  const sansMapOrDTS = filename
    .replace(/\.map$/, '')
    .replace(/\.d\.ts$/, '.ts')
    .replace(/\.map$/, '')
  return sansMapOrDTS.replace(/\.[^/.]+$/, '')
}

type CompilerOptionValue = CompilerOptions[string]

/**
 * Convert compiler options in their TS API representation (numeric enums, lib file names) back to tsconfig values
 */
export function toTsconfigOptions(compilerOptions: CompilerOptions, declarations: CompilerOptionDeclaration[]) {
  const toJson = (value: CompilerOptionValue | Extract<CompilerOptionValue, unknown[]>[number], declaration?: CompilerOptionDeclaration) => {
    if (!declaration || typeof declaration.type === 'string')
      return value
    for (const [key, mapped] of declaration.type) {
      if (mapped === value)
        return key
    }
    return value
  }
  return Object.fromEntries(Object.entries(compilerOptions).map(([name, value]) => {
    const declaration = declarations.find(i => i.name === name)
    return [name, Array.isArray(value) ? value.map(i => toJson(i, declaration?.element)) : toJson(value, declaration)]
  }))
}
