import type { Constant } from '../bytecode.js'
import { makeRng, type Rng } from '../rng.js'

const MBA_FORMS = 4

export interface StringCodec { mod: number; mul: number; add: number; step: number }

let activeStringCodec: StringCodec = { mod: 2147483647, mul: 48271, add: 0, step: 0 }

export function configureStringCodec(seed: number): StringCodec {
  const rng = makeRng(seed).fork('strcodec')
  activeStringCodec = {
    mod: [2147483647, 2147483629, 2147483587, 2147483579][rng.int(4)]!,
    mul: 2 * (8 + rng.int(56)) + 1,
    add: rng.int(65536),
    step: rng.int(65536),
  }
  return activeStringCodec
}

export function stringCodec(): StringCodec {
  return activeStringCodec
}

function streamStep(state: number, mode: number, codec: StringCodec): number {
  if (mode === 0) return (state * codec.mul) % codec.mod
  if (mode === 1) return (state * codec.mul + codec.add) % codec.mod
  if (mode === 2) return (state + codec.step) % codec.mod
  return (state * codec.mul + codec.step) % codec.mod
}

function streamByte(state: number): number {
  return Math.floor(state / 65536) % 256
}

function modeBranches(codec: StringCodec, stateVar: string): string {
  return `if _m==0 then ${stateVar}=(${stateVar}*${codec.mul})%${codec.mod} elseif _m==1 then ${stateVar}=(${stateVar}*${codec.mul}+${codec.add})%${codec.mod} elseif _m==2 then ${stateVar}=(${stateVar}+${codec.step})%${codec.mod} else ${stateVar}=(${stateVar}*${codec.mul}+${codec.step})%${codec.mod} end`
}

export function emitNumber(value: number, rng: Rng): string {
  if (!Number.isFinite(value)) {
    if (value === Infinity) return '(1/0)'
    if (value === -Infinity) return '(-1/0)'
    return '(0/0)'
  }
  if (Object.is(value, -0)) return '(-0.0)'
  if (Number.isInteger(value) && Math.abs(value) <= 1e12) {
    const k1 = rng.int(0xFFFF) + 137
    const k2 = rng.int(0xFFFF) + 251
    if (value >= 0 && value < 1e9) {
      const m1 = 2147483647
      const m2 = 2147483629
      switch (rng.int(MBA_FORMS)) {
        case 0: return `(((${value + k1})%${m1})-${k1})`
        case 1: return `((${k1}+${value})%${m1}-${k1})`
        case 2: return `(((((${value}+${k1})%${m1})-${k1}+${k2})%${m2})-${k2})`
        default: return `(((${value}+${k1 + k2})%${m2})-${k1 + k2})`
      }
    }
    const diff = value - k1 + k2
    switch (rng.int(MBA_FORMS)) {
      case 0: return `((${diff}+${k1})-${k2})`
      case 1: return `((${k1}+${diff})-${k2})`
      case 2: return `((${diff}-${k2})+${k1})`
      default: return `(${k1}+(${diff}-${k2}))`
    }
  }
  const literal = String(value)
  const k1 = rng.int(0xFFFF) + 1
  const k2 = rng.int(0xFFFF) + 1
  switch (rng.int(MBA_FORMS)) {
    case 0: return `(${literal}+((${k1}-${k2})+(${k2}-${k1})))`
    case 1: return `(((${k2}-${k1})+(${k1}-${k2}))+${literal})`
    case 2: return `(${literal}+((${k1}-${k1})+(${k2}-${k2})))`
    default: return `((${k1}-${k2})+(${k2}-${k1})+${literal})`
  }
}

function stringBytes(s: string): number[] {
  const bytes: number[] = []
  for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i) & 0xFF)
  return bytes
}

export function makeStringDecoder(name: string, tableName = 't', keyName = 'k', outputName = 'o', indexName = 'i'): string {
  const codec = activeStringCodec
  return `local function ${name}(${tableName},${keyName},_m) local ${outputName}={} local _j=0 local _st=${keyName}%${codec.mod} for ${indexName}=1,#${tableName},2 do _j=_j+1 local _b1=string.byte(${tableName},${indexName}) local _b2=string.byte(${tableName},${indexName}+1) local _d1=_b1-48 if _d1>=44 then _d1=_d1-1 end local _d2=_b2-48 if _d2>=44 then _d2=_d2-1 end ${modeBranches(codec, '_st')} ${outputName}[_j]=string.char((_d1+_d2*64-math.floor(_st/65536)%256)%256) end return table.concat(${outputName}) end`
}

function encodeBytesToLiteral(encoded: number[]): string {
  let out = '"'
  for (const v of encoded) {
    let rem = v
    for (let k = 0; k < 2; k++) {
      const digit = rem % 64
      rem = Math.floor(rem / 64)
      let ch = 48 + digit
      if (ch >= 92) ch++
      out += String.fromCharCode(ch)
    }
  }
  return out + '"'
}

export function emitString(value: string, rng: Rng, decoderName?: string): string {
  if (value.length === 0) return '""'
  const codec = activeStringCodec
  const bytes = stringBytes(value)
  const mode = rng.int(4)
  const key = 1 + rng.int(codec.mod - 1)
  let state = key % codec.mod
  const encoded = bytes.map(b => {
    state = streamStep(state, mode, codec)
    return (b + streamByte(state)) % 256
  })
  const literal = encodeBytesToLiteral(encoded)
  if (decoderName) return `${decoderName}(${literal},${key},${mode})`
  return `(function(t,k,_m) local o={} local j=0 local st=k%${codec.mod} for i=1,#t,2 do j=j+1 local b1=string.byte(t,i) local b2=string.byte(t,i+1) local d1=b1-48 if d1>=44 then d1=d1-1 end local d2=b2-48 if d2>=44 then d2=d2-1 end ${modeBranches(codec, 'st')} o[j]=string.char((d1+d2*64-math.floor(st/65536)%256)%256) end return table.concat(o) end)(${literal},${key},${mode})`
}

export function emitConstant(value: Constant, rng: Rng, decoderName?: string): string {
  if (value === null || value === undefined) return 'nil'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return emitNumber(value, rng)
  if (typeof value === 'string') return emitString(value, rng, decoderName)
  return 'nil'
}

export function constantFamily(seed: number, index: number): number {
  return makeRng(seed).fork(`kfam:${index}`).int(3)
}

export function familyParams(seed: number): { off0: number; off1: number; tag0: number; tag1: number } {
  const rng = makeRng(seed).fork('kfam-params')
  const tag0 = 6 + rng.int(4)
  return { off0: rng.int(200000), off1: rng.int(200000), tag0, tag1: tag0 + 4 + rng.int(4) }
}

export function constantRng(seed: number, kind: string, index: number): Rng {
  return makeRng(seed ^ 0x9e3779b9).fork(`k:${kind}:${index}`)
}
