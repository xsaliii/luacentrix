import type { BuildParams } from './params.js'
import type { SandboxPolicy } from './anti-sandbox.js'

export type RegVMLevel = 'debug' | 'normal' | 'max'

export type RegFeatureFlag =
  | 'opcodeShuffle'
  | 'stringEncoding'
  | 'constantFolding'
  | 'minification'
  | 'fakeHandlers'
  | 'handlerNoise'
  | 'antiDebug'
  | 'antiTamper'
  | 'controlFlowFlattening'
  | 'opcodeFusion'
  | 'deadCodeInjection'
  | 'syntaxInterpreter'
  | 'customCipher'
  | 'stubCompression'
  | 'vmNesting'

export interface RegVMGenOptions {
  level?: RegVMLevel
  executorGlobals?: boolean
  polymorphicSeed?: number
  disableFeatures?: RegFeatureFlag[]
  forceFeatures?: RegFeatureFlag[]
  debugTrace?: boolean
  _noWatermark?: boolean
  target?: string
  rawByteStrings?: boolean
  selfModifyingCode?: boolean
  rollingKey?: boolean
  dispatchVariant?: number
  dispatcherCount?: number
  dispatcherSeed?: number
  loadTimeDecode?: boolean
  optimizeIR?: boolean
  fastOwned?: boolean
  sandboxPolicy?: SandboxPolicy
}

export interface NameMap {
  run: string; env: string; genv: string; R: string; K: string; code: string; protos: string
  ip: string; upvalues: string; varargs: string; vaCount: string; maxRegs: string; nParams: string
  handlers: string; openUVs: string; RK: string; top: string; retFlag: string; retVals: string
  tPack: string; tUnpack: string; ic: string
  bPcall: string; bXpcall: string; bSelect: string; bType: string; bTconcat: string; bTcreate: string
  bMfloor: string; bIpairs: string; bTostring: string; bRawget: string; bSetmeta: string
  bBxor: string; bBand: string; bGetmeta: string; bNext: string
  s1: string; s2: string; s3: string; owned: string
}

export interface BuildCtx {
  level: RegVMLevel
  seed: number
  names: NameMap
  opcodeEncode: number[]
  opcodeEncode2: number[]
  opcodeDecode: number[]
  doShuffle: boolean
  encodeStrings: boolean
  xorKey: number
  xorStep: number
  includeExecutor: boolean
  protoKeys: { pK: string; pC: string; pP: string; pU: string; pN: string }
  debugTrace: boolean
  rawByteStrings: boolean
  selfModifyingCode: boolean
  loadTimeDecode: boolean
  rootDigest: number
  optimizeIR: boolean
  fastOwned: boolean
  opcodeFreq: Map<number, number>
  dispatcherCount: number
  dispatcherSeed: number
  sandboxPolicy: SandboxPolicy
  params: BuildParams
  sbox: number[]
  sboxInverse: number[]
  helixSeed: number
  helixMul: number
  cascadeKey: number
  cascadeMul: number
  checkKeyA: number
  checkKeyB: number
  checkStepA: number
  checkStepB: number
  spiralPrime: number
  spiralOffset: number
  layerVariants: number[]
  dispatchVariant: number
  dispatchMask: number
  rotSeed: number
  rotStep: number
  rotStep2: number
  usedOps?: Set<number>
  argPerm: number[][]
}

export interface Fragment { code: string; layer: number }

export type HandlerGen = (n: NameMap, ctx: BuildCtx) => string

export interface FusionPattern {
  id: number
  name: string
  slots: number
  match: (code: number[], i: number) => boolean
}
