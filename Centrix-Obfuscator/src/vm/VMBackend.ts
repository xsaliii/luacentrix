import { generateVM2, nestedVM2, type VM2Level, type VM2Options } from './vm2/generator.js'
import type { RegBytecodeChunk } from './bytecode.js'
import { serializeRegChunk, deserializeRegChunk, REG_BYTECODE_FORMAT_VERSION } from './BytecodeSerializer.js'
import { lowerRegisterChunkToSemanticIR, validateSemanticIR, type SemanticIR } from './SemanticIR.js'

export type RegisterVMBackendOptions = {
  seed?: number
  level?: VM2Level
  layers?: number
  options?: Omit<VM2Options, 'seed' | 'level'>
}

export type RegisterVMCompilation = {
  chunk: RegBytecodeChunk
  serialized: Uint8Array
  output: string
  layers: number
  formatVersion: number
  seed: number
  semanticIR: SemanticIR
}

export function compileRegisterVM(chunk: RegBytecodeChunk, options: RegisterVMBackendOptions = {}): RegisterVMCompilation {
  const seed = (options.seed ?? 0x9e3779b9) >>> 0
  const layersInput = options.layers ?? 1
  if (!Number.isInteger(layersInput) || layersInput < 1 || layersInput > 2) throw new Error('layers must be an integer between 1 and 2')
  const serialized = serializeRegChunk(chunk)
  const restored = deserializeRegChunk(serialized)
  const semanticIR = validateSemanticIR(lowerRegisterChunkToSemanticIR(restored))
  const level = options.level ?? 'normal'
  const output = layersInput === 1
    ? generateVM2(restored, { ...options.options, seed, level })
    : nestedVM2(
        restored,
        seed,
        ((seed + 0x9e3779b9) >>> 0) || 1,
        ((seed ^ 0x85ebca6b) >>> 0) || 1,
      )
  return {
    chunk: restored,
    serialized,
    output,
    layers: layersInput,
    formatVersion: REG_BYTECODE_FORMAT_VERSION,
    seed,
    semanticIR,
  }
}

export class VMBackend {
  compile(chunk: RegBytecodeChunk, options: RegisterVMBackendOptions = {}): RegisterVMCompilation {
    return compileRegisterVM(chunk, options)
  }
}
