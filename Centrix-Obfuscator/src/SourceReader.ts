import { readFile } from 'node:fs/promises'

export type SourceDocument = {
  sourceName: string
  source: string
  byteLength: number
}

export type SourceReaderOptions = {
  maxBytes?: number
  sourceName?: string
}

export function sourceByteLength(source: string): number {
  return new TextEncoder().encode(source).length
}

export function readSourceText(source: string, sourceName = '<memory>', maxBytes = 1024 * 1024): SourceDocument {
  if (typeof source !== 'string') throw new Error('source must be a string')
  if (!Number.isInteger(maxBytes) || maxBytes < 1) throw new Error('maxBytes must be a positive integer')
  const byteLength = sourceByteLength(source)
  if (byteLength > maxBytes) throw new Error(`source exceeds maxBytes (${byteLength} > ${maxBytes})`)
  return { sourceName, source, byteLength }
}

export async function readSourceFile(filePath: string, options: SourceReaderOptions = {}): Promise<SourceDocument> {
  if (typeof filePath !== 'string' || filePath.length === 0) throw new Error('filePath must be a non-empty string')
  const maxBytes = options.maxBytes ?? 1024 * 1024
  if (!Number.isInteger(maxBytes) || maxBytes < 1) throw new Error('maxBytes must be a positive integer')
  const raw = await readFile(filePath)
  if (raw.byteLength > maxBytes) throw new Error(`source exceeds maxBytes (${raw.byteLength} > ${maxBytes})`)
  let source: string
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(raw)
  } catch (error) {
    throw new Error(`source is not valid UTF-8: ${error instanceof Error ? error.message : String(error)}`)
  }
  return readSourceText(source, options.sourceName ?? filePath, maxBytes)
}

export class SourceReader {
  readText(source: string, sourceName = '<memory>', maxBytes = 1024 * 1024): SourceDocument {
    return readSourceText(source, sourceName, maxBytes)
  }

  readFile(filePath: string, options: SourceReaderOptions = {}): Promise<SourceDocument> {
    return readSourceFile(filePath, options)
  }
}
