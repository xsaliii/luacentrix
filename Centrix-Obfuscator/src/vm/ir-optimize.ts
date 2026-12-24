import { RegOp, type RegBytecodeChunk } from './bytecode.js'

function optimizeChunk(chunk: RegBytecodeChunk): number {
  const code = chunk.code
  const out: number[] = []
  let removed = 0
  let i = 0
  while (i < code.length) {
    const op = code[i]!
    const size = 4
    const a = code[i + 1] ?? 0
    const b = code[i + 2] ?? 0
    const c = code[i + 3] ?? 0
    if (op === RegOp.MOVE && a === b) { removed++; i += size; continue }
    if (op === RegOp.LOADNIL && b === 0) { removed++; i += size; continue }
    out.push(op, a, b, c)
    i += size
  }
  if (removed) chunk.code = out
  for (const proto of chunk.protos ?? []) removed += optimizeChunk(proto)
  return removed
}

export function optimizeRegIR(chunk: RegBytecodeChunk): number {
  return optimizeChunk(chunk)
}
