export interface BuildParams {
  seed: number
  xorBase: number
  xorStep: number
  saltShift: number
  shiftMul: number
  rotation: number
  prime: number
  addend: number
  hashRotate: number
  digestInit: number
  poisonSentinel: number[]
  dispatcherCount: number
  dispatcherSeed: number
  dispatchVariants: number[]
  cffStates: number
  cffOpaqueSeed: number
  cffStateVarPrefix: string
  passes: number
  shuffleSeed: number
  numericSalt: number
  numericShift: number
  numericStep: number
  numericDecoderPrefix: string
  stringSboxSeed: number
  stringHelixSeed: number
  stringCascadeSeed: number
  stringSpiralSeed: number
  antiHookOrder: string[]
  traceSignatures: string[]
  decoyCount: number
  proxyStride: number
  proxyMul: number
  proxyAdd: number
  guardInterval: number
  mbaVariant: number
  opaquePool: number[]
  transformOrder: string[]
  cipherFamily: number
  chunkName: string
  layoutSalt: number
  layouts: number[][]
  numericPerm: number[]
  vmPath: 'native' | 'register'
  vmLayerBudget: number
  maxOutputBytes: number
  preferredOutputBytes: number
  maxVerifierBytes: number
  dispatcherRotation: boolean
  dispatcherPerOpcode: boolean
  fakeHandlerCount: number
  handlerNoiseRate: number
  deadProtoCount: number
  cipherChainDepth: number
  digestRotate: number
  digestStride: number
  guardPhase: number
  guardJitter: number
  builtinCheckSet: string[]
  traceDepth: number
  loadStringCheck: boolean
  hookCheckStride: number
  bootstrapSpread: number
  junkFunctionCount: number
  junkVariableCount: number
  opaquePadMin: number
  opaquePadMax: number
  lineSplitLength: number
  inputMaxBytes: number
  sizeTierLarge: number
  sizeTierMedium: number
  progressInterval: number
  maxVmLayers: number
  shuffleCapSmall: number
  shuffleCapLarge: number
  hookMaskBytes: number[]
  numVariantCount: number
  numBaseSmall: number
  numBaseLarge: number
  numPadRange: number
  bootstrapStateMin: number
  bootstrapStateMax: number
  verifierMode: 'register' | 'off'
}

const HOOK_NAMES = ['hookfunction', 'hookfunc', 'hookmetamethod', 'newcclosure', 'islclosure', 'isexecutorclosure', 'checkclosure', 'isourclosure', 'replacecosure', 'replaceclosure', 'setreadonly', 'setrawmetatable']
const SIGNATURES = ['unluac', 'deobfuscator', 'disassembler', 'tracer', 'hookfunction', 'deobf', 'luac', 'bytecode']
const TRANSFORMS = ['strings', 'scramble', 'cff', 'rename', 'numbers', 'deadcode']
const BUILTINS = ['loadstring', 'pcall', 'type', 'string.byte', 'string.sub', 'math.floor', 'table.concat', 'bit32.bxor', 'debug.traceback', 'debug.gethook', 'getfenv']

function rng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6D2B79F5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000
  }
}

function shuffle<T>(arr: T[], next: () => number): T[] {
  const out: T[] = [...arr]
  for (let i = out.length - 1; i > 0; i--) {
    const j: number = Math.floor(next() * (i + 1))
    const tmp: T = out[i]!
    out[i] = out[j]!
    out[j] = tmp
  }
  return out
}

function pick<T>(arr: T[], next: () => number): T { return arr[Math.floor(next() * arr.length)]! }

export function deriveParams(seedInput: number): BuildParams {
  const seed = seedInput >>> 0
  const next = rng(seed ^ 0x9E3779B9)
  const byte = () => Math.floor(next() * 256)
  const odd = () => Math.floor(next() * 126) * 2 + 1
  const variants = shuffle([0, 1, 2, 3, 4, 5], next)
  const transformOrder = shuffle(TRANSFORMS, next)
  const order: string[] = []
  for (const t of transformOrder) {
    if (t === 'numbers') continue
    order.push(t)
  }
  order.push('numbers')
  const antiHookOrder = shuffle(HOOK_NAMES, next).slice(0, 6 + Math.floor(next() * 6))
  const signatures = shuffle(SIGNATURES, next).slice(0, 3 + Math.floor(next() * 4))
  return {
    seed,
    xorBase: 1 + Math.floor(next() * 254),
    xorStep: 1 + Math.floor(next() * 254),
    saltShift: byte(),
    shiftMul: odd(),
    rotation: 1 + Math.floor(next() * 31),
    prime: pick([251, 257, 263, 269, 271, 277], next),
    addend: 1 + Math.floor(next() * 65535),
    hashRotate: 1 + Math.floor(next() * 31),
    digestInit: Math.floor(next() * 0xFFFFFFFF) >>> 0,
    poisonSentinel: Array.from({ length: 8 }, () => 32 + Math.floor(next() * 90)),
    dispatcherCount: 2 + Math.floor(next() * 3),
    dispatcherSeed: Math.floor(next() * 0xFFFFFFFF) >>> 0,
    dispatchVariants: variants.slice(0, 4),
    cffStates: 32 + Math.floor(next() * 97),
    cffOpaqueSeed: 2 + Math.floor(next() * 5000),
    cffStateVarPrefix: `_s${Math.floor(next() * 0xFFFF).toString(36)}`,
    passes: 8 + Math.floor(next() * 9),
    shuffleSeed: Math.floor(next() * 0xFFFFFFFF) >>> 0,
    numericSalt: byte(),
    numericShift: byte(),
    numericStep: 1 + Math.floor(next() * 251),
    numericDecoderPrefix: `_n${Math.floor(next() * 0xFFFFFF).toString(36)}`,
    stringSboxSeed: Math.floor(next() * 0xFFFFFFFF) >>> 0,
    stringHelixSeed: byte(),
    stringCascadeSeed: byte(),
    stringSpiralSeed: byte(),
    antiHookOrder,
    traceSignatures: signatures,
    decoyCount: 3 + Math.floor(next() * 8),
    proxyStride: 3 + Math.floor(next() * 30),
    proxyMul: odd(),
    proxyAdd: byte(),
    guardInterval: 32 + Math.floor(next() * 97),
    mbaVariant: Math.floor(next() * 16),
    opaquePool: Array.from({ length: 16 }, () => 2 + Math.floor(next() * 9973)),
    transformOrder: order,
    cipherFamily: Math.floor(next() * 5),
    chunkName: `C${Math.floor(next() * 0xFFFF).toString(36)}`,
    layoutSalt: byte(),
    layouts: [[1, 2, 3], [1, 3, 2], [2, 1, 3], [2, 3, 1], [3, 1, 2], [3, 2, 1]].slice(0, 3).map(() => {
      const p = [1, 2, 3]
      for (let i = 2; i > 0; i--) { const j = Math.floor(next() * (i + 1)); const t = p[i]!; p[i] = p[j]!; p[j] = t }
      return p
    }),
    numericPerm: (() => {
      const a = [0, 1, 2, 3, 4, 5, 6, 7]
      for (let i = 7; i > 0; i--) { const j = Math.floor(next() * (i + 1)); const t = a[i]!; a[i] = a[j]!; a[j] = t }
      return a
    })(),
    ...(() => {
      const opaquePadMin = 1 + Math.floor(next() * 16)
      return {
        vmPath: 'register' as const,
        vmLayerBudget: 1 + Math.floor(next() * 2),
        maxOutputBytes: (6 + Math.floor(next() * 3)) * 1024 * 1024,
        preferredOutputBytes: 44000 + Math.floor(next() * 26000),
        maxVerifierBytes: 48000 + Math.floor(next() * 8000),
        dispatcherRotation: next() > 0.25,
        dispatcherPerOpcode: next() > 0.45,
        fakeHandlerCount: 2 + Math.floor(next() * 5),
        handlerNoiseRate: 0.1 + next() * 0.25,
        deadProtoCount: 1 + Math.floor(next() * 4),
        cipherChainDepth: 1 + Math.floor(next() * 3),
        digestRotate: 3 + Math.floor(next() * 13),
        digestStride: 2 + Math.floor(next() * 6),
        guardPhase: Math.floor(next() * 16),
        guardJitter: Math.floor(next() * 8),
        builtinCheckSet: shuffle(BUILTINS, next).slice(0, 4 + Math.floor(next() * 5)),
        traceDepth: 2 + Math.floor(next() * 4),
        loadStringCheck: next() > 0.2,
        hookCheckStride: 2 + Math.floor(next() * 3),
        bootstrapSpread: 4 + Math.floor(next() * 5),
        junkFunctionCount: 3 + Math.floor(next() * 4),
        junkVariableCount: 4 + Math.floor(next() * 6),
        opaquePadMin,
        opaquePadMax: opaquePadMin + 16 + Math.floor(next() * 64),
        lineSplitLength: 192 + Math.floor(next() * 65),
        inputMaxBytes: (512 + Math.floor(next() * 768)) * 1024,
        sizeTierLarge: (160 + Math.floor(next() * 160)) * 1024,
        sizeTierMedium: (80 + Math.floor(next() * 120)) * 1024,
        progressInterval: 16 + Math.floor(next() * 49),
        maxVmLayers: 1 + Math.floor(next() * 3),
        shuffleCapSmall: 256 + Math.floor(next() * 512),
        shuffleCapLarge: 16 + Math.floor(next() * 48),
        hookMaskBytes: shuffle([99, 108, 114, 67, 76, 82], next),
        numVariantCount: 5 + Math.floor(next() * 3),
        numBaseSmall: 2 + Math.floor(next() * 16),
        numBaseLarge: 100 + Math.floor(next() * 400),
        numPadRange: 8 + Math.floor(next() * 64),
        bootstrapStateMin: 64 + Math.floor(next() * 128),
        bootstrapStateMax: 4096 + Math.floor(next() * 8192),
        verifierMode: 'register' as const,
      }
    })(),
  }
}
