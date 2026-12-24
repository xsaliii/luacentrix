import { RegOp, REG_OPCODE_COUNT } from '../bytecode.js'
import { regInstructionContract } from '../VMInstructionModel.js'
import type { RegBytecodeChunk, Constant } from '../bytecode.js'
import { lex } from '../../lexer/Lexer.js'
import type { Token } from '../../tokens.js'
import { makeRng, type Rng } from '../rng.js'
import { emitConstant, emitNumber, emitString, constantRng, constantFamily, familyParams, makeStringDecoder, configureStringCodec } from './constants.js'

/**
 * VM v2: flat four-word container, three permutation layers, build-time
 * superblocks and arity-specialised calls. Plain Luau, no loader, no wrapper.
 */

export type VM2Level = 'debug' | 'normal' | 'max'

export interface VM2Options {
  level?: VM2Level
  seed?: number
  superblockMax?: number
  minRun?: number
  hotChain?: boolean
  fold?: boolean
  shuffle?: boolean
  checkScale?: number
  lua51?: boolean
  verifier?: RegBytecodeChunk
  hotCount?: number
  hybridNative?: boolean
  hybridThreshold?: number
  nativeBudget?: number
  nativeLoops?: boolean | 'opaque'
}

const SYN = {
  CALL1: REG_OPCODE_COUNT,
  CALL2: REG_OPCODE_COUNT + 1,
  CALL3: REG_OPCODE_COUNT + 2,
  CALLN: REG_OPCODE_COUNT + 3,
  RET0: REG_OPCODE_COUNT + 4,
  RET1: REG_OPCODE_COUNT + 5,
  RETN: REG_OPCODE_COUNT + 6,
  FORLOOP1: REG_OPCODE_COUNT + 7,
  SQRT3: REG_OPCODE_COUNT + 8,
  SQRT2: REG_OPCODE_COUNT + 9,
} as const

const OP_COUNT = REG_OPCODE_COUNT + 10

const BXOR_EXPR = `bit32 and bit32.bxor or (type(bit)=="table" and bit.bxor) or function(a,b)local r=0;local p=1;for _i=0,31 do local x=a%2;local y=b%2;if x~=y then r=r+p end;a=(a-x)/2;b=(b-y)/2;p=p*2 end;return r end`

const BXOR_FALLBACK = `function(a,b)local r=0;local p=1;for _q=0,31 do local x=a%2;local y=b%2;if x~=y then r=r+p end;a=(a-x)/2;b=(b-y)/2;p=p*2 end;return r end`

const ARITH_SYMS = ['+', '-', '*', '/', '%', '^', '//']

function splitCallArgs(s: string, openIdx: number): { args: string[]; end: number } | null {
  let depth = 0
  let cur = ''
  const args: string[] = []
  let inStr = false
  let esc = false
  for (let i = openIdx; i < s.length; i++) {
    const ch = s[i]!
    if (inStr) {
      cur += ch
      if (esc) esc = false
      else if (ch === '\\') esc = true
      else if (ch === '"') inStr = false
      continue
    }
    if (ch === '"') { inStr = true; cur += ch; continue }
    if (ch === '(') { depth++; if (depth > 1) cur += ch; continue }
    if (ch === ')') {
      depth--
      if (depth === 0) { args.push(cur); return { args, end: i } }
      cur += ch
      continue
    }
    if (ch === ',' && depth === 1) { args.push(cur); cur = ''; continue }
    cur += ch
  }
  return null
}

function replaceCallSites(text: string, name: string, indexed: boolean, render: (idx: number, args: string[]) => string | null): string {
  let out = ''
  let i = 0
  let inStr = false
  let esc = false
  while (i < text.length) {
    const ch = text[i]!
    if (inStr) {
      out += ch
      if (esc) esc = false
      else if (ch === '\\') esc = true
      else if (ch === '"') inStr = false
      i++
      continue
    }
    if (ch === '"') { inStr = true; out += ch; i++; continue }
    if (text.startsWith(name, i)) {
      const rest = text.slice(i + name.length)
      const m = indexed ? /^\[(\d+)\]\(/.exec(rest) : /^\(/.exec(rest)
      if (m) {
        const before = text.slice(Math.max(0, i - 10), i)
        if (!/function\s$/.test(before)) {
          const openIdx = i + name.length + m[0].length - 1
          const parsed = splitCallArgs(text, openIdx)
          if (parsed) {
            const rendered = render(indexed ? Number(m[1]) : 0, parsed.args)
            if (rendered !== null) {
              out += rendered
              i = parsed.end + 1
              continue
            }
          }
        }
      }
    }
    out += ch
    i++
  }
  return out
}

function remapModeRefs(text: string, name: string, slot: number[]): string {
  return text.replace(new RegExp(`${name}\\[(\\d+)\\]`, 'g'), (_m, d: string) => `${name}[${slot[Number(d) - 1]! + 1}]`)
}

function inlineTableCalls(text: string): string {
  let out = text
  const simpleAtom = (expr: string): string | null => {
    const t = expr.trim()
    if (/^[A-Za-z_][\w]*(\.[A-Za-z_][\w]*|\[[^\]]*\])*$/.test(t) || /^\d+\.?\d*$/.test(t) || t === 'nil' || t === 'true' || t === 'false') return t
    if (t.startsWith('(') && t.endsWith(')')) {
      let depth = 0
      let wraps = true
      for (let i = 0; i < t.length; i++) {
        if (t[i] === '(') depth++
        else if (t[i] === ')') { depth--; if (depth === 0 && i < t.length - 1) { wraps = false; break } }
      }
      if (wraps) return simpleAtom(t.slice(1, -1))
    }
    return null
  }
  const arithText = (sym: string, a: string, b: string): string => {
    const sa = simpleAtom(a)
    const sb = simpleAtom(b)
    return sa !== null && sb !== null ? `${sa}${sym}${sb}` : `((${a})${sym}(${b}))`
  }
  out = replaceCallSites(out, '_arithT', true, (k, args) => {
    if (k >= 1 && k <= 7) return args.length >= 2 ? arithText(ARITH_SYMS[k - 1]!, args[0]!, args[1]!) : null
    if (k === 8) return `-(${args[0]})`
    if (k === 9) return `(not (${args[0]}))`
    if (k === 10) return `#(${args[0]})`
    return null
  })
  out = replaceCallSites(out, '_cmpT', true, (k, args) => {
    const sym = k === 1 ? '==' : k === 2 ? '<' : k === 3 ? '<=' : null
    return sym !== null && args.length >= 2 ? `((${args[0]})${sym}(${args[1]}))` : null
  })
  out = replaceCallSites(out, '_get', false, (_k, args) => (args.length >= 2 ? `(${args[0]})[${args[1]}]` : null))
  out = replaceCallSites(out, '_set', false, (_k, args) => {
    if (args.length < 3) return null
    const lhs = args[0]!.trim()
    return /^[A-Za-z_][\w]*(\.[A-Za-z_][\w]*|\[[^\]]*\])*$/.test(lhs) ? `${lhs}[${args[1]}]=${args[2]}` : `(${args[0]})[${args[1]}]=${args[2]}`
  })
  out = replaceCallSites(out, '_cmp', false, (_k, args) => {
    if (args.length < 3) return null
    const sym = args[2]!.trim() === '0' ? '==' : args[2]!.trim() === '1' ? '<' : args[2]!.trim() === '2' ? '<=' : null
    return sym !== null ? `((${args[0]})${sym}(${args[1]}))` : null
  })
  out = replaceCallSites(out, '_arith', false, (_k, args) => {
    if (args.length < 3) return null
    const idx = Number(args[2]!.trim())
    if (!Number.isInteger(idx) || idx < 0 || idx > 9) return null
    if (idx <= 6) return arithText(ARITH_SYMS[idx]!, args[0]!, args[1]!)
    if (idx === 7) return `-(${args[0]})`
    if (idx === 8) return `(not (${args[0]}))`
    return `#(${args[0]})`
  })
  const arithDef = /local _arithT=\{function\(_a,_b\)[^;]*;local function _arith\(_a,_b,_k\) return _arithT\[_k\+1\]\(_a,_b\) end/
  if (arithDef.test(out)) {
    const stripped = out.replace(arithDef, '')
    if (!/_arithT\[\d+\]\(/.test(stripped) && !/_arith\(/.test(stripped)) out = stripped
  }
  const cmpDef = /local _cmpT=\{function\(_a,_b\)[^;]*;local function _cmp\(_a,_b,_k\) return _cmpT\[_k\+1\]\(_a,_b\) end/
  if (cmpDef.test(out)) {
    const stripped = out.replace(cmpDef, '')
    if (!/_cmpT\[\d+\]\(/.test(stripped) && !/_cmp\(/.test(stripped)) out = stripped
  }
  const getDef = /local function _get\(_t,_k\) return _t\[_k\] end;?/
  if (getDef.test(out)) {
    const stripped = out.replace(getDef, '')
    if (!/_get\(/.test(stripped)) out = stripped
  }
  const setDef = /local function _set\(_t,_k,_v\) _t\[_k\]=_v end;?/
  if (setDef.test(out)) {
    const stripped = out.replace(setDef, '')
    if (!/_set\(/.test(stripped)) out = stripped
  }
  out = pruneFamilyTables(out)
  return out
}

const FAMILY_TABLES: Array<[string, string]> = [
  ['_brmT', '_brm'], ['_setmT', '_setm'], ['_getmT', '_getm'], ['_retmT', '_retm'],
  ['_loadmT', '_loadm'], ['_newmT', '_newm'], ['_formT', '_form'], ['_auxmT', '_auxm'],
  ['_specmT', '_specm'], ['_callmT', '_callm'],
]

function pruneFamilyTables(text: string): string {
  let out = text
  for (const [table, fn] of FAMILY_TABLES) {
    const used = new Set<number>()
    const re = new RegExp(`${fn}\\((?:[A-Za-z_][A-Za-z0-9_]*,)?(\\d+),`, 'g')
    let m: RegExpExecArray | null
    while ((m = re.exec(out)) !== null) used.add(Number(m[1]))
    const defAt = out.indexOf(`local ${table}={`)
    if (defAt < 0) continue
    const openBrace = out.indexOf('{', defAt)
    let braceDepth = 0
    let blockDepth = 0
    let inStr = false
    let esc = false
    let endIdx = -1
    const entries: string[] = []
    let cur = ''
    let pendingDo = false
    for (let i = openBrace; i < out.length; i++) {
      const ch = out[i]!
      if (inStr) {
        cur += ch
        if (esc) esc = false
        else if (ch === '\\') esc = true
        else if (ch === '"') inStr = false
        continue
      }
      if (ch === '"') { inStr = true; cur += ch; continue }
      if (ch === '{') { braceDepth++; if (braceDepth > 1) cur += ch; continue }
      if (ch === '}') {
        braceDepth--
        if (braceDepth === 0) { entries.push(cur); endIdx = i; break }
        cur += ch
        continue
      }
      if (ch === ',' && braceDepth === 1 && blockDepth === 0) { entries.push(cur); cur = ''; continue }
      if (/[A-Za-z_]/.test(ch)) {
        let j = i
        while (j < out.length && /[A-Za-z0-9_]/.test(out[j]!)) j++
        const word = out.slice(i, j)
        cur += word
        if (word === 'for' || word === 'while') { blockDepth++; pendingDo = true }
        else if (word === 'do') { if (pendingDo) pendingDo = false; else blockDepth++ }
        else if (word === 'function' || word === 'if' || word === 'repeat') blockDepth++
        else if (word === 'end' || word === 'until') blockDepth--
        i = j - 1
        continue
      }
      cur += ch
    }
    if (endIdx < 0 || entries.length === 0) continue
    if (!entries.every(e => e.trim().startsWith('function'))) continue
    if (entries.every((_e, idx) => used.has(idx))) continue
    const pruned = entries.map((e, idx) => (used.has(idx) ? e : '0')).join(',')
    out = out.slice(0, openBrace + 1) + pruned + out.slice(endIdx)
  }
  return out
}

let codeArithUsed = false
let poolArithUsed = false

function encodeArithCodeString(words: number[]): string | null {
  const M = 131072
  const syms: number[] = []
  for (const w of words) {
    const z = w >= 0 ? w * 2 : -w * 2 - 1
    if (z >= M) return encodeCodeString(words)
    syms.push(z)
  }
  const bytes: number[] = []
  let low = 0
  let range = 4294967296
  const emitSym = (sym: number): void => {
    range = Math.floor(range / M)
    low = (low + range * sym) % 4294967296
    while (range < 16777216) {
      bytes.push(Math.floor(low / 16777216))
      low = (low % 16777216) * 256
      range *= 256
    }
  }
  emitSym(words.length)
  for (const z of syms) emitSym(z)
  for (let i = 0; i < 4; i++) {
    bytes.push(Math.floor(low / 16777216))
    low = (low % 16777216) * 256
  }
  codeArithUsed = true
  const dig = (d: number): string => String.fromCharCode(d === 0 ? 33 : d <= 57 ? d + 34 : d + 35)
  let out = '" '
  for (let i = 0; i < bytes.length; i += 4) {
    const rem = bytes.length - i
    if (rem >= 4) {
      let v = ((bytes[i]! * 256 + bytes[i + 1]!) * 256 + bytes[i + 2]!) * 256 + bytes[i + 3]!
      for (let j = 0; j < 5; j++) { const d = v % 92; out += dig(d); v = (v - d) / 92 }
    } else {
      let v = 0
      for (let j = rem - 1; j >= 0; j--) v = v * 256 + bytes[i + j]!
      const cnt = rem + 1
      for (let j = 0; j < cnt; j++) { const d = v % 92; out += dig(d); v = (v - d) / 92 }
    }
  }
  return out + '"'
}

function encodeArithCode(words: number[]): string | null {
  if (words.length <= 120) return encodeCodeString(words)
  return encodeArithCodeString(words)
}

function arithDecoderLua(name: string): string {
  return `local function ${name}(s) local pool=string.byte(s,2)==32 local M=pool and 262144 or 131072 local function _dg(x) return x==33 and 0 or (x<=91 and x-34 or x-35) end local bytes={} local nb=0 local i=pool and 3 or 2 local L=#s while i<=L do local rem=L-i+1 local cnt=rem>=5 and 5 or rem local v=0 local mult=1 for _j=0,cnt-1 do v=v+_dg(string.byte(s,i+_j))*mult mult=mult*92 end i=i+cnt local nb2=cnt==5 and 4 or cnt-1 for _j=nb2-1,0,-1 do nb=nb+1 bytes[nb]=math.floor(v/256^_j)%256 end end local range=4294967296 local value=0 for _j=1,4 do value=value*256+(bytes[_j] or 0) end local bidx=5 local t={} local function _next() local unit=math.floor(range/M) local sym=math.floor(value/unit) value=value-unit*sym range=unit while range<16777216 do value=value*256+(bytes[bidx] or 0) bidx=bidx+1 range=range*256 end return sym end local count=_next() for _j=1,count do local z=_next() t[_j]=pool and z or (z%2==0 and math.floor(z/2) or -(math.floor(z/2))-1) end return t end`
}

function encodePoolString(enc: number[]): string | null {
  if (enc.length <= 120 || enc.length >= 262144) return encodeCodeString(enc)
  const M = 262144
  for (const v of enc) if (v < 0 || v >= M) return encodeCodeString(enc)
  const bytes: number[] = []
  let low = 0
  let range = 4294967296
  const emitSym = (sym: number): void => {
    range = Math.floor(range / M)
    low = (low + range * sym) % 4294967296
    while (range < 16777216) {
      bytes.push(Math.floor(low / 16777216))
      low = (low % 16777216) * 256
      range *= 256
    }
  }
  emitSym(enc.length)
  for (const v of enc) emitSym(v)
  for (let i = 0; i < 4; i++) {
    bytes.push(Math.floor(low / 16777216))
    low = (low % 16777216) * 256
  }
  poolArithUsed = true
  const dig = (d: number): string => String.fromCharCode(d === 0 ? 33 : d <= 57 ? d + 34 : d + 35)
  let out = '"  '
  for (let i = 0; i < bytes.length; i += 4) {
    const rem = bytes.length - i
    if (rem >= 4) {
      let v = ((bytes[i]! * 256 + bytes[i + 1]!) * 256 + bytes[i + 2]!) * 256 + bytes[i + 3]!
      for (let j = 0; j < 5; j++) { const d = v % 92; out += dig(d); v = (v - d) / 92 }
    } else {
      let v = 0
      for (let j = rem - 1; j >= 0; j--) v = v * 256 + bytes[i + j]!
      const cnt = rem + 1
      for (let j = 0; j < cnt; j++) { const d = v % 92; out += dig(d); v = (v - d) / 92 }
    }
  }
  return out + '"'
}

function encodeCodeString(code: number[]): string | null {
  const dig = (d: number): string => String.fromCharCode(d === 0 ? 33 : d <= 57 ? d + 34 : d + 35)
  let out = '"'
  for (const v of code) {
    const z = v >= 0 ? v * 2 : -v * 2 - 1
    if (z > 526617) return null
    if (z < 10) {
      out += dig(z)
    } else if (z < 1850) {
      const r = z - 10
      out += dig(10 + Math.floor(r / 92)) + dig(r % 92)
    } else {
      const r = z - 1850
      out += dig(30 + Math.floor(r / 8464)) + dig(Math.floor(r / 92) % 92) + dig(r % 92)
    }
  }
  return out + '"'
}

const POOL_MOD = 160224

function seedSpaceFor(seed: number): number {
  return 65536 + makeRng(seed).fork('seedspace').int(100000)
}

function poolMul(seed: number): number {
  return (((seed ^ 0x5bd1e995) >>> 0) % 30000) * 2 + 10243
}

function poolAdd(seed: number): number {
  return (((seed ^ 0x1b873593) >>> 0) % 127) + 17
}

function poolSeed(seed: number, pid: number): number {
  return ((seed % POOL_MOD) + pid * 7919) % POOL_MOD
}

function encryptStream(stream: number[], seed: number, bk: number[], buildSeed = seed, mod = POOL_MOD): number[] | null {
  if (bk.length === 0) return null
  for (const v of stream) if (v < 0 || v > mod - 1) return null
  let st = ((seed % mod) + mod) % mod
  const mul = poolMul(buildSeed)
  const add = poolAdd(buildSeed)
  return stream.map((v, i) => {
    st = (st * mul + bk[i % bk.length]! + i * add) % mod
    return (v + st) % mod
  })
}

const POOL_TAGS = 6
const RESERVED_REGS = 5
const RESERVED_ARG_OFFSET = 8

function poolModCandidates(seed: number): number[] {
  const r = makeRng(seed).fork('poolmods')
  const base = 160224 + r.int(2048)
  const ladder = [base]
  let v = base
  while (v < 1073741824) { v = v * 2 + 1; ladder.push(v) }
  ladder.push(2147483629)
  return ladder
}

function tagMapFor(seed: number): number[] {
  return makeRng(seed).fork('tags').shuffle(Array.from({ length: POOL_TAGS }, (_, i) => i))
}

function constantStream(K: Constant[], tm: number[], seed?: number): number[] {
  const fp = seed === undefined ? null : familyParams(seed)
  const stream: number[] = []
  for (let index = 0; index < K.length; index++) {
    const c = K[index]
    if (c === null || c === undefined) { stream.push(tm[0]!); continue }
    if (c === false) { stream.push(tm[1]!); continue }
    if (c === true) { stream.push(tm[2]!); continue }
    if (typeof c === 'number') {
      if (Number.isInteger(c) && Math.abs(c) <= 160000) {
        const z = c >= 0 ? c * 2 : -c * 2 - 1
        const family = fp === null ? 0 : constantFamily(seed!, index)
        if (family === 1) stream.push(fp!.tag0, (z + fp!.off0) % 400000)
        else if (family === 2) stream.push(fp!.tag1, (z + fp!.off1) % 400000)
        else stream.push(tm[3]!, z)
      }
      else {
        const s = String(c)
        stream.push(tm[5]!, s.length)
        for (let i = 0; i < s.length; i++) stream.push(s.charCodeAt(i) & 0xFF)
      }
      continue
    }
    if (typeof c === 'string') {
      const bytes: number[] = []
      for (let i = 0; i < c.length; i++) bytes.push(c.charCodeAt(i) & 0xFF)
      stream.push(tm[4]!, bytes.length, ...bytes)
      continue
    }
  }
  return stream
}

function poolModFor(seed: number, K: Constant[]): number {
  const stream = constantStream(K, tagMapFor(seed), seed)
  let maxV = 0
  for (const v of stream) if (v > maxV) maxV = v
  for (const mod of poolModCandidates(seed)) if (mod > maxV) return mod
  return POOL_MOD
}

function encodeConstPool(K: Constant[], seed?: number, bk?: number[], buildSeed?: number, mod = POOL_MOD): string | null {
  const tm = seed !== undefined ? tagMapFor(buildSeed ?? seed) : Array.from({ length: POOL_TAGS }, (_, i) => i)
  const stream = constantStream(K, tm, seed === undefined ? undefined : (buildSeed ?? seed))
  if (seed !== undefined && bk !== undefined) {
    let enc = encryptStream(stream, seed, bk, buildSeed ?? seed, mod)
    if (enc === null) return null
    let text = encodePoolString(enc)
    if (text === null) return null
    if ((text.length - 2) % 2 !== 0) {
      stream.push(tm[0]!)
      enc = encryptStream(stream, seed, bk, buildSeed ?? seed, mod)
      if (enc === null) return null
      text = encodePoolString(enc)
      if (text === null) return null
    }
    return text
  }
  return encodeCodeString(stream)
}

function constPoolDecoderLua(name: string, codeDec: string, mul: number, add: number, tagMap: number[] = [0, 1, 2, 3, 4, 5, 6, 7], mod = POOL_MOD, familySeed = 0): string {
  const fp = familyParams(familySeed)
  const th = [
    `[${tagMap[0]! + 1}]=function(t,i) return nil,i end`,
    `[${tagMap[1]! + 1}]=function(t,i) return false,i end`,
    `[${tagMap[2]! + 1}]=function(t,i) return true,i end`,
    `[${tagMap[3]! + 1}]=function(t,i) local z=t[i] return (z%2==0 and math.floor(z/2) or -(math.floor(z/2))-1),i+1 end`,
    `[${fp.tag0 + 1}]=function(t,i) local z=(t[i]-${fp.off0})%400000 return (z%2==0 and math.floor(z/2) or -(math.floor(z/2))-1),i+1 end`,
    `[${fp.tag1 + 1}]=function(t,i) local z=(t[i]-${fp.off1})%400000 return (z%2==0 and math.floor(z/2) or -(math.floor(z/2))-1),i+1 end`,
  ].join(',')
  const intsName = `${name}_i`
  const partName = `${name}_p`
  return `local _tn={[${tagMap[5]!}]=true};local _th={${th}} local function ${intsName}(s,seed,bk,pmod) local _md=pmod or ${mod};local ints=${codeDec}(s) if bk and #bk>0 then local st=(seed or 0)%_md;local bl=#bk;for j=1,#ints do st=(st*${mul}+bk[(j-1)%bl+1]+(j-1)*${add})%_md;ints[j]=(ints[j]-st)%_md end end return ints end local function ${partName}(ints,i) local tag=ints[i];i=i+1;local _h=_th[tag+1];if _h then return _h(ints,i) end local len=ints[i];i=i+1;local bytes={};for j=1,len do bytes[j]=string.char(ints[i]);i=i+1 end local str=table.concat(bytes);return (_tn[tag] and tonumber(str) or str),i end local function ${name}(s,seed,bk,pmod) local ints=${intsName}(s,seed,bk,pmod);local t={};local i=1;local n=0;while i<=#ints do local v;v,i=${partName}(ints,i);n=n+1;t[n]=v end;return t end`
}

function codeDecoderLua(name: string, useArith: boolean): string {
  return `local function ${name}(s) ${useArith ? 'if string.byte(s,1)==32 then return _adec(s) end;' : ''}local function _dg(x) return x==33 and 0 or (x<=91 and x-34 or x-35) end local t={} local n=0 local i=1 local L=#s while i<=L do local d0=_dg(string.byte(s,i)) local z if d0<10 then z=d0 i=i+1 elseif d0<30 then z=10+(d0-10)*92+_dg(string.byte(s,i+1)) i=i+2 else z=1850+(d0-30)*8464+_dg(string.byte(s,i+1))*92+_dg(string.byte(s,i+2)) i=i+3 end n=n+1 t[n]=z%2==0 and math.floor(z/2) or -(math.floor(z/2))-1 end return t end`
}

const GENERATED_LOCALS = new Set([
  '_', 'k', 'v', 'g', '_i', '_s', '_l', '_k', '_v', '_t', '_b', '_f', '_r', '_n', '_x',
  '_p', '_nu', '_ud', '_ui', '_d', '_oi', '_o1', '_o2', '_o3', '_raw',
  '_op', '_bi', '_h', '_sb', '_ex', '_vc', '_it', '_ok', '_mt', '_e',
  '_base', '_m', '_a', '_c', '_u', '_w', '_y', '_z', '_x1', '_x2',
  '_x3', '_x4', '_x5', '_rv', '_tk1', '_tk2', '_tk3', '_tk4',
  '_probe', '_keepers', '_bad', '_pok', '_pres', '_rok', '_decw', '_ch', '_S',
  '_st', '_borc', '_bcap', '_gp', '_si', '_sv', '_so', '_sj',
])

const RESERVED_LOCALS = new Set([...GENERATED_LOCALS,
  ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ',
  'U', 'va', 'vac', 'top', 'state', 'open', 'env', 'st', 'nu', 'cap', 'POISON',
  '_arith', '_arithT', '_auxm', '_auxmT', '_b2', '_bb', '_bk2', '_bk3', '_blk', '_brm', '_brmT', '_bs', '_bs2', '_bsh', '_bx', '_call', '_callT', '_callm', '_callmT', '_cb', '_cb2', '_cb3', '_cbh', '_cc', '_cd', '_cmp', '_cmpT', '_dbg', '_e1', '_e2', '_e3', '_eff', '_eff2', '_eff3', '_effh', '_ex', '_form', '_formT', '_found', '_fp', '_get', '_getm', '_getmT', '_gk', '_gk2', '_gk3', '_hb', '_hc', '_hc1', '_hct', '_hfm', '_hookBad', '_hr', '_hs', '_hsb', '_hup', '_k2d', '_k2p', '_k2r', '_k2t', '_kc', '_kix', '_kk', '_kk0', '_kk2', '_kmrg', '_ks', '_kv', '_l0', '_l1', '_l2', '_layId', '_layT', '_live', '_loadm', '_loadmT', '_lop2', '_lt', '_madd', '_mband', '_newm', '_newmT', '_nf', '_nfn0', '_nfnI', '_nfnL', '_oa', '_oc', '_oe', '_oe2', '_oe3', '_oeh', '_ok', '_open', '_pn', '_pok', '_pp', '_pt', '_pxSrc', '_regs', '_retm', '_retmT', '_rfT', '_ri', '_rkv', '_rok', '_rr', '_sb', '_sb0', '_sb0T', '_sbT', '_sbi', '_set', '_setm', '_setmT', '_sk', '_sk2', '_specm', '_specmT', '_sr', '_st2', '_st3', '_th', '_tn', '_tw', '_vcd', '_vd', '_vdc', '_vdcList', '_vdh', '_vdi', '_vh', '_vh2', '_vinit', '_vt', '_vw3', '_wn', '_wt', '_xt', '_yc', '_yt', '_yv',
  '_S', '_b', '_bad', '_base', '_bcap', '_c', '_di', '_dop', '_e', '_f', '_fchk', '_fcn', '_fi', '_fj', '_fnd', '_ft', '_ftl', '_fz', '_gp', '_h', '_hok', '_hpk', '_hpk2', '_i', '_it', '_j', '_k', '_kb', '_kload', '_l', '_lc', '_lj', '_lk', '_n', '_nu', '_oi', '_op', '_p', '_pf', '_probe', '_q', '_r', '_rc', '_rev', '_rk2', '_rkx', '_s', '_si', '_sin', '_sj', '_so', '_sout', '_st', '_sv', '_t', '_tk1', '_tk2', '_tk3', '_tk4', '_tv', '_u', '_ubx', '_ud', '_ui', '_v', '_vc', '_wi', '_x', '_y', '_z',
])

interface Names {
  run: string; R: string; K: string; code: string; C: string; P: string; U: string
  ip: string; A: string; B: string; Cv: string; top: string; rf: string
  rv1: string; rv2: string; rv3: string; rv: string; open: string; ic: string
  H: string; SB: string; SBS: string; BK: string; rk: string; kl: string; kmax: string
  pacc: string; genv: string; env: string; unpack: string; pack: string
  create: string; pcall: string; xpcall: string; select: string; type: string
  concat: string; floor: string; ipairs: string; tostring: string
  rawget: string; setmeta: string; getmeta: string; next: string
  bxor: string; substr: string; va: string; vac: string; mr: string; np: string
  sball: string; pid: string; poison: string; POISON: string; sd: string; nn: string; ck: string
  nnum: string; decoderTable: string; decoderKey: string; decoderOutput: string; decoderIndex: string
  nfn: string; codeDec: string; bkT: string; hostT: string; kdec: string; genvTop: string
}

interface Ctx {
  names: Names
  seed: number
  level: VM2Level
  rkOffset: number
  params: { fold: boolean; hotChain: boolean; shuffle: boolean; superblockMax: number; prime: number; checkEvery: number; hotOps: number[]; lua51?: boolean; nativeLoops?: boolean | 'opaque' }
  opaqueNative?: boolean
  hybrid?: { nativeFns: Map<number, string>; lines: string[] }
  verifier?: RegBytecodeChunk
  minRun: number
  layout: number[]
  slots: Record<Slot, number>
  slotNames: Record<Slot, string>
  encodedConstants?: boolean
  decoderName?: string
  constantPool?: string
  protoId?: number
  capturedRegs?: number[]
  hostKeys?: Map<string, number>
  hoistedUpvalues?: Set<number>
  boxResolved?: Set<number>
  upvalueCache?: Set<number>
  upvalueCacheByProto?: Map<number, Set<number>>
  constantLocals?: Map<number, string>
  parentById?: Map<number, ProtoPlan>
  topStatic?: boolean
  sbBudget?: number
  foldMul: number
  foldAdd: number
  arithSlot?: number[]
  cmpSlot?: number[]
  flatIndex?: Map<number, number>
  childMask?: number
}

function topIsStatic(p: ProtoPlan): boolean {
  for (let i = 0; i < p.raw.length; i += 4) {
    const op = p.raw[i]!
    if (op === (RegOp.VARARG as number) && p.raw[i + 2] === 0) return false
    if ((op === SYN.CALL1 || op === SYN.CALL2 || op === SYN.CALL3 || op === SYN.CALLN || op === (RegOp.CALL as number) || op === (RegOp.CALL1 as number) || op === (RegOp.CALL2 as number) || op === (RegOp.CALL3 as number)) && p.raw[i + 3] === 0) return false
  }
  return true
}

function renameRegisters(text: string, p: ProtoPlan, ctx: Ctx): string {
  if (ctx.level === 'debug') return text
  const declared = Math.max(p.maxRegs + 1, 8)
  const used = new Set(text.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [])
  const rng = makeRng(ctx.seed ^ (p.id * 0x9e3779b9)).fork('regs')
  const pool = 'abcdefghjklmnpqrstuvwxyzACDEFGHJKLMNPQRSTUVWXYZ'
  const map = new Map<string, string>()
  const taken = new Set<string>()
  for (let i = 0; i < declared; i++) {
    let name = ''
    let attempt = 0
    do {
      attempt++
      name = '_'
      const len = attempt > 40 ? 2 + rng.int(2) : declared > 24 ? 1 + rng.int(2) : rng.int(2)
      for (let k = 0; k < len; k++) name += pool[rng.int(pool.length)]
    } while (used.has(name) || taken.has(name))
    taken.add(name)
    map.set(`r${i}`, name)
  }
  return text.replace(/\br(\d+)\b/g, (m, d: string) => map.get(m) ?? m)
}

const FUSABLE = new Set<number>([
  RegOp.MOVE, RegOp.LOADK, RegOp.ADD, RegOp.SUB, RegOp.MUL, RegOp.DIV,
  RegOp.MOD, RegOp.POW, RegOp.IDIV, RegOp.UNM, RegOp.NOT, RegOp.LEN,
  RegOp.GETTABLE, RegOp.SETTABLE, RegOp.GETUPVAL, RegOp.SETUPVAL,
  RegOp.GETGLOBAL, RegOp.SETGLOBAL, SYN.SQRT3, SYN.SQRT2, RegOp.LOADK_IDX,
  RegOp.LOADBOOL, RegOp.TEST, RegOp.TESTSET, RegOp.EQ, RegOp.LT, RegOp.LE,
  RegOp.JMP, RegOp.FORLOOP, SYN.FORLOOP1,
])

const BRANCH_TERMS = new Set<number>([
  RegOp.JMP, RegOp.FORLOOP, SYN.FORLOOP1, RegOp.EQ, RegOp.LT, RegOp.LE,
  RegOp.TEST, RegOp.TESTSET,
])

const COND_BRANCHES = new Set<number>([RegOp.EQ, RegOp.LT, RegOp.LE, RegOp.TEST, RegOp.TESTSET])

const FUSED_JMP_OPS = new Set<number>([RegOp.FUSED_TEST_JMP, RegOp.FUSED_EQ_JMP, RegOp.FUSED_LT_JMP, RegOp.FUSED_LE_JMP, RegOp.FUSED_TESTSET_JMP])

const NATIVE_NUMERIC_OPS = new Set<number>([
  RegOp.NOP, RegOp.LOADK, RegOp.MOVE,
  RegOp.ADD, RegOp.SUB, RegOp.MUL, RegOp.DIV,
  RegOp.MOD, RegOp.POW, RegOp.IDIV, RegOp.UNM, RegOp.GETTABLE, RegOp.SETTABLE, RegOp.LOADK_IDX,
  RegOp.CALL1, RegOp.CALL2, RegOp.CALL3, SYN.CALL1, SYN.CALL2, SYN.CALL3,
])

const NONFALLTHROUGH = new Set<number>([
  RegOp.JMP, RegOp.RETURN, RegOp.TAILCALL, RegOp.FORPREP, RegOp.FORLOOP, SYN.FORLOOP1,
  RegOp.CALL, RegOp.CALL1, RegOp.CALL2, RegOp.CALL3, RegOp.PCALL, RegOp.XPCALL, RegOp.CLOSURE, RegOp.VARARG,
  RegOp.CONCAT, RegOp.SETLIST, RegOp.LOADKX, RegOp.LOADBOOL,
  RegOp.FUSED_TEST_JMP, RegOp.FUSED_EQ_JMP, RegOp.FUSED_LT_JMP,
  RegOp.FUSED_LE_JMP, RegOp.FUSED_TESTSET_JMP, RegOp.FUSED_GGET,
  RegOp.FUSED_LOADKK, RegOp.FUSED_MOVE_MOVE, RegOp.FUSED_SELF_CALL,
  RegOp.FUSED_GGET_CALL, RegOp.FUSED_LOADK_RET, RegOp.FUSED_MOVE_RET,
])

function makeNames(level: VM2Level, rng: Rng): Names {
  const used = new Set<string>(level === 'debug' ? [] : RESERVED_LOCALS)
  const fresh = (): string => {
    if (level === 'debug') {
      let s = `v${used.size}`
      used.add(s)
      return s
    }
    let s = ''
    let attempt = 0
    do {
      attempt++
      s = rng.bool(0.15) ? '_' : ''
      const len = attempt > 40 ? 2 + rng.int(2) : rng.int(2)
      const pool = 'abcdefghjklmnpqrstuvwxyzACDEFGHJKLMNPQRSTUVWXYZ'
      for (let i = 0; i < len; i++) s += pool[rng.int(pool.length)]
      if (s === '') s = '_'
    } while (used.has(s))
    used.add(s)
    return s
  }
  const __names = {
    run: fresh(), R: fresh(), K: fresh(), code: fresh(), C: fresh(), P: fresh(), U: fresh(),
    ip: fresh(), A: fresh(), B: fresh(), Cv: fresh(), top: fresh(), rf: fresh(),
    rv1: fresh(), rv2: fresh(), rv3: fresh(), rv: fresh(), open: fresh(), ic: fresh(),
    H: fresh(), SB: fresh(), SBS: fresh(), BK: fresh(), rk: fresh(), kl: fresh(), kmax: fresh(),
    pacc: fresh(), genv: fresh(), env: fresh(), unpack: fresh(), pack: fresh(),
    create: fresh(), pcall: fresh(), xpcall: fresh(), select: fresh(), type: fresh(),
    concat: fresh(), floor: fresh(), ipairs: fresh(), tostring: fresh(),
    rawget: fresh(), setmeta: fresh(), getmeta: fresh(), next: fresh(),
    bxor: fresh(), substr: fresh(), va: fresh(), vac: fresh(), mr: fresh(), np: fresh(),
    sball: fresh(), pid: fresh(), poison: fresh(), POISON: fresh(), sd: fresh(), nnum: fresh(), nn: fresh(), ck: fresh(), nfn: fresh(),
    decoderTable: fresh(), decoderKey: fresh(), decoderOutput: fresh(), decoderIndex: fresh(),
    codeDec: fresh(), bkT: fresh(), hostT: fresh(), kdec: fresh(), genvTop: fresh(),
  }
  return __names
}

function constantLiteral(v: Constant): string {
  if (v === null || v === undefined) return 'nil'
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return v > 0 ? '(1/0)' : v < 0 ? '(-1/0)' : '(0/0)'
    return String(v)
  }
  if (typeof v === 'string') {
    let out = '"'
    for (let i = 0; i < v.length; i++) {
      const c = v.charCodeAt(i)
      if (c === 34) out += '\\"'
      else if (c === 92) out += '\\\\'
      else if (c === 10) out += '\\n'
      else if (c === 13) out += '\\r'
      else if (c === 0) out += '\\000'
      else if (c < 32 || c > 126) out += `\\${c.toString().padStart(3, '0')}`
      else out += v[i]
    }
    return out + '"'
  }
  return 'nil'
}

function writesRegister(op: number, a: number, b: number, reg: number): boolean {
  switch (op) {
    case RegOp.NOP:
    case RegOp.SETGLOBAL:
    case RegOp.SETTABLE:
    case RegOp.JMP:
    case RegOp.EQ:
    case RegOp.LT:
    case RegOp.LE:
    case RegOp.TEST:
    case RegOp.RETURN:
    case RegOp.SETLIST:
    case RegOp.SETUPVAL:
    case RegOp.CLOSEUPVAL:
    case RegOp.EXTRAARG:
      return false
    case RegOp.LOADK:
    case RegOp.LOADBOOL:
    case RegOp.MOVE:
    case RegOp.GETGLOBAL:
    case RegOp.GETTABLE:
    case RegOp.NEWTABLE:
    case RegOp.ADD:
    case RegOp.SUB:
    case RegOp.MUL:
    case RegOp.DIV:
    case RegOp.MOD:
    case RegOp.POW:
    case RegOp.IDIV:
    case RegOp.UNM:
    case RegOp.NOT:
    case RegOp.LEN:
    case RegOp.CONCAT:
    case RegOp.TESTSET:
    case RegOp.DOT3:
    case RegOp.SDF_R:
    case RegOp.LOADK_IDX:
    case RegOp.CLOSURE:
    case RegOp.GETUPVAL:
    case RegOp.LOADKX:
      return reg === a
    case RegOp.LOADNIL: return reg >= a && reg <= a + b
    case RegOp.FORPREP: return reg === a
    case RegOp.FORLOOP: return reg === a || reg === a + 3
    case RegOp.TFORLOOP: return true
    case RegOp.VARARG: return b === 0 ? reg >= a : reg >= a && reg < a + b
    case RegOp.SELF: return reg === a || reg === a + 1
    case RegOp.CALL:
    case RegOp.CALL1:
    case RegOp.CALL2:
    case RegOp.CALL3:
    case RegOp.PCALL:
    case RegOp.XPCALL:
      return reg >= a
    default: return true
  }
}

function hasStepOnePrefix(code: number[], constants: Constant[], forprepPos: number, stepReg: number): boolean {
  const prevPos = forprepPos - 4
  if (prevPos < 0) return false
  if (code[prevPos] !== (RegOp.LOADK as number)) return false
  if (code[prevPos + 1] !== stepReg) return false
  const kIndex = code[prevPos + 2] ?? -1
  return constants[kIndex] === 1
}

function numericForStepOne(code: number[], constants: Constant[], forloopPos: number): boolean {
  const b = code[forloopPos + 2] ?? 0
  const forprepPos = forloopPos + b * 4
  if (forprepPos < 0 || forprepPos + 4 > forloopPos) return false
  if (code[forprepPos] !== (RegOp.FORPREP as number)) return false
  const a = code[forloopPos + 1] ?? -1
  if (code[forprepPos + 1] !== a || a < 0) return false
  if (!hasStepOnePrefix(code, constants, forprepPos, a + 2)) return false
  for (let p = forprepPos + 4; p < forloopPos; p += 4) {
    const op = code[p]!
    if (writesRegister(op, code[p + 1] ?? -1, code[p + 2] ?? 0, a + 2)) return false
  }
  return true
}

function specialize(code: number[], constants: Constant[], forLoop1 = true): number[] {
  const out = code.slice()
  for (let i = 0; i < out.length; i += 4) {
    const op = out[i]!
    if (op === (RegOp.CALL as number)) {
      const b = out[i + 2]!
      out[i] = b === 1 ? SYN.CALL1 : b === 2 ? SYN.CALL2 : b === 3 ? SYN.CALL3 : SYN.CALLN
    } else if (op === (RegOp.RETURN as number)) {
      const b = out[i + 2]!
      out[i] = b === 1 ? SYN.RET0 : b === 2 ? SYN.RET1 : SYN.RETN
    } else if (op === (RegOp.FORLOOP as number) && forLoop1 && numericForStepOne(code, constants, i)) {
      out[i] = SYN.FORLOOP1
    }
  }
  return out
}

type OperandKind = 'reg' | 'rk' | 'k' | 'other'

const OPERAND_KINDS: Partial<Record<number, [OperandKind, OperandKind, OperandKind]>> = {
  [RegOp.LOADK as number]: ['reg', 'k', 'other'],
  [RegOp.LOADNIL as number]: ['reg', 'other', 'other'],
  [RegOp.LOADBOOL as number]: ['reg', 'other', 'other'],
  [RegOp.MOVE as number]: ['reg', 'reg', 'other'],
  [RegOp.GETGLOBAL as number]: ['reg', 'k', 'other'],
  [RegOp.SETGLOBAL as number]: ['reg', 'k', 'other'],
  [RegOp.GETTABLE as number]: ['reg', 'reg', 'rk'],
  [RegOp.SETTABLE as number]: ['reg', 'rk', 'rk'],
  [RegOp.NEWTABLE as number]: ['reg', 'other', 'other'],
  [RegOp.ADD as number]: ['reg', 'rk', 'rk'],
  [RegOp.SUB as number]: ['reg', 'rk', 'rk'],
  [RegOp.MUL as number]: ['reg', 'rk', 'rk'],
  [RegOp.DIV as number]: ['reg', 'rk', 'rk'],
  [RegOp.MOD as number]: ['reg', 'rk', 'rk'],
  [RegOp.POW as number]: ['reg', 'rk', 'rk'],
  [RegOp.IDIV as number]: ['reg', 'rk', 'rk'],
  [RegOp.UNM as number]: ['reg', 'reg', 'other'],
  [RegOp.NOT as number]: ['reg', 'reg', 'other'],
  [RegOp.LEN as number]: ['reg', 'reg', 'other'],
  [RegOp.CONCAT as number]: ['reg', 'reg', 'reg'],
  [RegOp.JMP as number]: ['other', 'other', 'other'],
  [RegOp.EQ as number]: ['other', 'rk', 'rk'],
  [RegOp.LT as number]: ['other', 'rk', 'rk'],
  [RegOp.LE as number]: ['other', 'rk', 'rk'],
  [RegOp.TEST as number]: ['reg', 'other', 'other'],
  [RegOp.TESTSET as number]: ['reg', 'reg', 'other'],
  [RegOp.CALL as number]: ['reg', 'other', 'other'],
  [RegOp.TAILCALL as number]: ['reg', 'other', 'other'],
  [RegOp.RETURN as number]: ['reg', 'other', 'other'],
  [RegOp.FORPREP as number]: ['reg', 'other', 'other'],
  [RegOp.FORLOOP as number]: ['reg', 'other', 'other'],
  [RegOp.TFORLOOP as number]: ['reg', 'other', 'other'],
  [RegOp.SETLIST as number]: ['reg', 'other', 'other'],
  [RegOp.CLOSURE as number]: ['reg', 'other', 'other'],
  [RegOp.VARARG as number]: ['reg', 'other', 'other'],
  [RegOp.SELF as number]: ['reg', 'reg', 'rk'],
  [RegOp.GETUPVAL as number]: ['reg', 'other', 'other'],
  [RegOp.SETUPVAL as number]: ['reg', 'other', 'other'],
  [RegOp.CLOSEUPVAL as number]: ['reg', 'other', 'other'],
  [RegOp.PCALL as number]: ['reg', 'other', 'other'],
  [RegOp.XPCALL as number]: ['reg', 'other', 'other'],
  [RegOp.ITERPREP as number]: ['reg', 'other', 'other'],
  [RegOp.LOADKX as number]: ['reg', 'other', 'other'],
  [RegOp.EXTRAARG as number]: ['k', 'other', 'other'],
  [RegOp.FUSED_TEST_JMP as number]: ['reg', 'other', 'other'],
  [RegOp.FUSED_EQ_JMP as number]: ['other', 'rk', 'rk'],
  [RegOp.FUSED_LT_JMP as number]: ['other', 'rk', 'rk'],
  [RegOp.FUSED_LE_JMP as number]: ['other', 'rk', 'rk'],
  [RegOp.FUSED_TESTSET_JMP as number]: ['reg', 'reg', 'other'],
  [RegOp.DOT3 as number]: ['reg', 'rk', 'rk'],
  [RegOp.SDF_R as number]: ['reg', 'rk', 'rk'],
  [RegOp.LOADK_IDX as number]: ['reg', 'k', 'rk'],
  [RegOp.CALL1 as number]: ['reg', 'other', 'other'],
  [RegOp.CALL2 as number]: ['reg', 'other', 'other'],
  [RegOp.CALL3 as number]: ['reg', 'other', 'other'],
  [SYN.CALL1]: ['reg', 'other', 'other'],
  [SYN.CALL2]: ['reg', 'other', 'other'],
  [SYN.CALL3]: ['reg', 'other', 'other'],
  [SYN.CALLN]: ['reg', 'other', 'other'],
  [SYN.RET0]: ['other', 'other', 'other'],
  [SYN.RET1]: ['reg', 'other', 'other'],
  [SYN.RETN]: ['reg', 'other', 'other'],
  [SYN.FORLOOP1]: ['reg', 'other', 'other'],
}

function isRKSlot(op: number, slot: 1 | 2): boolean {
  const kinds = OPERAND_KINDS[op]
  if (!kinds) return isRKOp(op)
  return kinds[slot] === 'rk'
}

function isRKOp(op: number): boolean {
  return (op >= (RegOp.ADD as number) && op <= (RegOp.IDIV as number)) ||
    op === (RegOp.GETTABLE as number) || op === (RegOp.SETTABLE as number) ||
    op === (RegOp.EQ as number) || op === (RegOp.LT as number) ||
    op === (RegOp.LE as number) || op === (RegOp.SELF as number) ||
    op === (RegOp.FUSED_EQ_JMP as number) || op === (RegOp.FUSED_LT_JMP as number) ||
    op === (RegOp.FUSED_LE_JMP as number) || op === (RegOp.DOT3 as number) || op === (RegOp.SDF_R as number)
}

export function remapRK(code: number[], to: number): number[] {
  const out = code.slice()
  for (let i = 0; i < out.length; i += 4) {
    const op = out[i]!
    const isRK = isRKOp(op)
    if (isRK) for (const k of [i + 2, i + 3]) if (isRKSlot(op, k === i + 2 ? 1 : 2) && out[k]! >= 256) out[k] = out[k]! - 256 + to
    if (op === (RegOp.LOADK_IDX as number) && out[i + 3]! >= 256) out[i + 3] = out[i + 3]! - 256 + to
    if (op === (RegOp.DOT3 as number)) for (const k of [i + 5, i + 6, i + 7, i + 9]) if (out[k] !== undefined && out[k]! >= 256) out[k] = out[k]! - 256 + to
    if (op === (RegOp.SDF_R as number)) for (const k of [i + 5, i + 6]) if (out[k] !== undefined && out[k]! >= 256) out[k] = out[k]! - 256 + to
  }
  return out
}

function remapConstantRefs(code: number[], slot: number[], rkOffset: number): number[] {
  const out = code.slice()
  const mapRK = (v: number): number => v >= rkOffset ? rkOffset + (slot[v - rkOffset] ?? v - rkOffset) : v
  for (let i = 0; i < out.length; i += 4) {
    const op = out[i]!
    if (isRKOp(op)) { out[i + 2] = mapRK(out[i + 2]!); out[i + 3] = mapRK(out[i + 3]!) }
    if (op === (RegOp.LOADK_IDX as number)) { out[i + 2] = slot[out[i + 2]!]!; out[i + 3] = mapRK(out[i + 3]!) }
    if (op === (RegOp.DOT3 as number)) for (const k of [i + 5, i + 6, i + 7, i + 9]) if (out[k] !== undefined) out[k] = mapRK(out[k]!)
    if (op === (RegOp.SDF_R as number)) for (const k of [i + 5, i + 6]) if (out[k] !== undefined) out[k] = mapRK(out[k]!)
    if (op === (RegOp.LOADK as number) || op === (RegOp.GETGLOBAL as number) || op === (RegOp.SETGLOBAL as number)) out[i + 2] = slot[out[i + 2]!]!
    if (op === (RegOp.LOADKX as number)) out[i + 5] = slot[out[i + 5]!]!
  }
  return out
}

function maskOpcodeWords(code: number[], pid: number, bk: number[], ctx: Ctx): void {
  const mask = 1 + ((pid * 131 + (bk[0] ?? 1)) % 251)
  const slot = layoutForPid(ctx, pid)[3]!
  for (let i = 0; i < code.length; i += 4) code[i + slot] = (code[i + slot]! ^ mask) >>> 0
}

function shiftRegisters(code: number[], base: number, rkOffset: number): number[] {
  const out = code.slice()
  for (let i = 0; i < out.length; i += 4) {
    const op = out[i]!
    const kinds = OPERAND_KINDS[op]
    if (kinds) {
      for (let s = 0; s < 3; s++) {
        const at = i + 1 + s
        const v = out[at]!
        if (kinds[s] === 'reg') out[at] = v + base
        else if (kinds[s] === 'rk' && v < rkOffset) out[at] = v + base
      }
    }
    if (op === (RegOp.DOT3 as number)) {
      for (const k of [i + 5, i + 6, i + 7, i + 9]) { const v = out[k]; if (v !== undefined && v < rkOffset) out[k] = v + base }
      i += 8
    }
    if (op === (RegOp.SDF_R as number)) {
      for (const k of [i + 5, i + 6]) { const v = out[k]; if (v !== undefined && v < rkOffset) out[k] = v + base }
      if (out[i + 7] !== undefined) out[i + 7] = out[i + 7]! + base
      i += 8
    }
  }
  return out
}

function bcapFor(seed: number): { mod: number; kmod: number; mul: number; pmul: number; smul: number; smod: number } {
  const r = makeRng(seed).fork('bcap')
  return {
    mod: [65521, 65519, 65497, 65479][r.int(4)]!,
    kmod: 65535 - r.int(64),
    mul: 2 * (64 + r.int(64)) + 1,
    pmul: 2 * (64 + r.int(64)) + 1,
    smul: 2 * (8 + r.int(56)) + 1,
    smod: [2147483647, 2147483629, 2147483587][r.int(3)]!,
  }
}

function kHashParams(seed: number): { idx: number; mul: number; mod: number } {
  const r = makeRng(seed).fork('khash')
  return { idx: 2 * (8 + r.int(56)) + 1, mul: 2 * (8 + r.int(56)) + 1, mod: [2147483647, 2147483629, 2147483587][r.int(3)]! }
}

function kHashFor(K: Constant[], seed: number): number {
  const { idx, mul, mod } = kHashParams(seed)
  let h = 0
  for (let i = 0; i < K.length; i++) {
    const v = K[i]
    let c = 0
    if (typeof v === 'number') { const sv = v > 2e9 ? 2e9 : v < -2e9 ? -2e9 : v; c = ((Math.floor(sv * 1000) % mod) + mod) % mod }
    else if (typeof v === 'string') { let s = 0; for (let j = 0; j < v.length; j++) s = (s * mul + (v.charCodeAt(j) & 0xff)) % mod; c = s }
    else if (typeof v === 'boolean') c = v ? 1 : 0
    h = (h + (i + 1) * (c + 1) * idx) % mod
  }
  return h
}

function maxRegister(chunk: RegBytecodeChunk): number {
  let m = chunk.maxRegs ?? 0
  const walk = (c: RegBytecodeChunk): void => {
    for (let i = 0; i < c.code.length; i++) {
      const v = c.code[i]!
      if (v > m && v < 1073741824) m = v
    }
    for (const p of c.protos ?? []) walk(p)
  }
  walk(chunk)
  return m
}

function maxConstants(chunk: RegBytecodeChunk): number {
  let m = chunk.K.length
  for (const p of chunk.protos ?? []) m = Math.max(m, maxConstants(p))
  return m
}

function buildEncodings(rng: Rng, shuffle: boolean, level: VM2Level): { enc: number[]; enc2: number[]; enc3: number[] } {
  const enc: number[] = []
  const enc2: number[] = []
  const enc3: number[] = []
  for (let i = 0; i < OP_COUNT; i++) { enc[i] = i + 1; enc2[i] = OP_COUNT + i + 1; enc3[i] = OP_COUNT * 2 + i + 1 }
  if (shuffle && level !== 'debug') {
    const primary = rng.shuffle(Array.from({ length: OP_COUNT }, (_, i) => i + 1))
    const secondary = rng.shuffle(Array.from({ length: OP_COUNT }, (_, i) => OP_COUNT + i + 1))
    const tertiary = rng.shuffle(Array.from({ length: OP_COUNT }, (_, i) => OP_COUNT * 2 + i + 1))
    for (let i = 0; i < OP_COUNT; i++) { enc[i] = primary[i]!; enc2[i] = secondary[i]!; enc3[i] = tertiary[i]! }
  }
  return { enc, enc2, enc3 }
}

function encodeCode(code: number[], enc: number[], enc2: number[], enc3: number[], layout: number[], salt: number, bk: number[], fold: boolean, aliasCount = 3, foldMulVal = 40503, foldAddVal = 97): number[] {
  const out = code.slice()
  const tables = [enc, enc2, enc3].slice(0, aliasCount)
  let eff = 0
  let eff2 = 0
  let curBlock = -1
  for (let i = 0; i < out.length; i += 4) {
    const real = out[i]!
    const alias = (((i >>> 2) + salt) % aliasCount + aliasCount) % aliasCount
    const a = out[i + 1]!, b = out[i + 2]!, c = out[i + 3]!
    const encoded = tables[alias]![real] ?? real
    const blk = Math.floor(i / 64)
    if (blk !== curBlock) {
      curBlock = blk
      eff = (eff ^ bk[blk % bk.length]!) >>> 0
      eff2 = fold ? (eff * foldMulVal) % 65536 : 0
    }
    const addI = fold ? (i * foldMulVal) % 65536 : 0
    const eff2i = (eff2 + i * foldAddVal) % 65536
    out[i + layout[3]!] = fold ? ((encoded ^ eff ^ addI) >>> 0) : encoded
    const vals: Record<number, number> = { 1: a, 2: b, 3: c }
    out[i + layout[0]!] = vals[1]! >= 0 ? (vals[1]! ^ eff2i) >>> 0 : vals[1]!
    out[i + layout[1]!] = vals[2]! >= 0 ? (vals[2]! ^ eff2i) >>> 0 : vals[2]!
    out[i + layout[2]!] = vals[3]! >= 0 ? (vals[3]! ^ eff2i) >>> 0 : vals[3]!
  }
  return out
}

function jumpTargets(code: number[]): Set<number> {
  const t = new Set<number>([0])
  for (let i = 0; i < code.length; i += 4) {
    const op = code[i]!
    if (op === (RegOp.JMP as number) || op === (RegOp.FORPREP as number) || op === (RegOp.FORLOOP as number) || op === SYN.FORLOOP1) {
      const target = i + 4 + code[i + 2]! * 4
      if (target >= 0 && target < code.length) t.add(target)
    }
    if (NONFALLTHROUGH.has(op) && op !== (RegOp.LOADBOOL as number) && !COND_BRANCHES.has(op)) t.add(i + 4)
    if (op === (RegOp.TFORLOOP as number)) t.add(i + 4)
  }
  return t
}

function findSuperblocks(code: number[], maxLen: number, minLen: number): Map<number, number> {
  const targets = jumpTargets(code)
  const loopRanges: Array<[number, number]> = []
  for (let i = 0; i < code.length; i += 4) {
    const op = code[i]!
    if (op === (RegOp.JMP as number) || op === (RegOp.FORLOOP as number) || op === SYN.FORLOOP1) {
      const target = i + 4 + code[i + 2]! * 4
      if (target >= 0 && target < i) loopRanges.push([target, i])
    }
  }
  const inLoop = (pos: number): boolean => loopRanges.some(([lo, hi]) => pos >= lo && pos < hi)
  const result = new Map<number, number>()
  let i = 0
  while (i < code.length) {
    if (i >= 4 && FUSED_JMP_OPS.has(code[i - 4]!)) { i += 4; continue }
    if (!FUSABLE.has(code[i]!)) { i += 4; continue }
    let len = 1
    while (len < maxLen && i + 4 * len < code.length) {
      const p = i + 4 * len
      if (!FUSABLE.has(code[p]!) || targets.has(p) || BRANCH_TERMS.has(code[p]!)) break
      len++
    }
    const term = i + 4 * len
    if (len < maxLen && term < code.length && BRANCH_TERMS.has(code[term]!) && code[term + 1]! >= 0 && code[term + 1]! < 512) {
      const b = code[term + 2]!
      const target = term + 4 + b * 4
      if (!(target > i && target < term) && !targets.has(term)) len++
    } else if (len + 2 <= maxLen + 1 && term + 8 <= code.length && FUSED_JMP_OPS.has(code[term]!) && code[term + 4] === (RegOp.JMP as number)) {
      const jmpB = code[term + 6]!
      const target = term + 8 + jmpB * 4
      if (!(target > i && target < term + 8) && !targets.has(term)) len += 2
    }
    if (len >= minLen && inLoop(i)) result.set(i, len)
    i += 4 * len
  }
  return result
}

function operand(v: number, ctx: Ctx): string {
  return v >= ctx.rkOffset ? `st.K[${v - ctx.rkOffset + 1}]` : `r${v + 1}`
}

const SB_ARITH_K: Record<number, number> = { [RegOp.ADD as number]: 0, [RegOp.SUB as number]: 1, [RegOp.MUL as number]: 2, [RegOp.DIV as number]: 3, [RegOp.MOD as number]: 4, [RegOp.POW as number]: 5, [RegOp.IDIV as number]: 6, [RegOp.UNM as number]: 7, [RegOp.NOT as number]: 8, [RegOp.LEN as number]: 9 }

function fusedOp(op: number, a: number, b: number, c: number, ctx: Ctx): string {
  const n = ctx.names
  const ra = `r${a + 1}`
  const arithK = SB_ARITH_K[op]
  if (arithK !== undefined && op >= (RegOp.ADD as number) && op <= (RegOp.IDIV as number)) {
    return `${ra}=_arithT[${arithK + 1}](${operand(b, ctx)},${operand(c, ctx)})`
  }
  switch (op) {
    case RegOp.MOVE: return `do local _t=r${b + 1};${ra}=_t end`
    case RegOp.LOADK: return `do local _t=st.K[${b + 1}];${ra}=_t end`
    case RegOp.UNM: return `${ra}=_arithT[8](r${b + 1},0)`
    case RegOp.NOT: return `${ra}=_arithT[9](r${b + 1},0)`
    case RegOp.LEN: return `${ra}=_arithT[10](r${b + 1},0)`
    case RegOp.GETTABLE: return `${ra}=_get(${operand(b, ctx)},${operand(c, ctx)})`
    case RegOp.LOADK_IDX: return `${ra}=_get(st.K[${b + 1}],${operand(c, ctx)})`
    case RegOp.SETTABLE: return `do local _t=r${a + 1};_t[${operand(b, ctx)}]=${operand(c, ctx)} end`
    case RegOp.GETGLOBAL: return `${ra}=_getm(st,2,${a},${b},${c})`
    case RegOp.SETGLOBAL: return `do st.R[${a + 1}]=${ra};local _s=_setm(st,1,${a},${b},${c}) end`
    case RegOp.GETUPVAL: return `${ra}=_getm(st,3,${a},${b},${c})`
    case RegOp.SETUPVAL: return `do st.R[${a + 1}]=${ra};local _s=_setm(st,2,${a},${b},${c}) end`
    case SYN.SQRT3: {
      const y = Math.floor(c / 512), z = c % 512
      return `${ra}=_arithT[1](_arithT[1](_arithT[3](r${b + 1},r${b + 1}),_arithT[3](r${y + 1},r${y + 1})),_arithT[3](r${z + 1},r${z + 1}));r${a}=r${a}(${ra})`
    }
    case SYN.SQRT2: {
      return `${ra}=_arithT[1](_arithT[3](r${b + 1},r${b + 1}),_arithT[3](r${c + 1},r${c + 1}));r${a}=r${a}(${ra})`
    }
    default: return ''
  }
}

function fusedBranch(op: number, a: number, b: number, c: number, ctx: Ctx): string {
  const ip = 'st.ip'
  switch (op) {
    case RegOp.JMP: return `${ip}=${ip}+(${b})*4`
    case RegOp.FORLOOP:
      return `do local _s=r${a + 3};local _i=_arithT[1](r${a + 1},_s);r${a + 1}=_i;local _l=r${a + 2};if ((0)<(_s)) then if ((_i)<=(_l)) then ${ip}=${ip}+(${b})*4;r${a + 4}=_i end elseif ((_l)<=(_i)) then ${ip}=${ip}+(${b})*4;r${a + 4}=_i end end`
    case SYN.FORLOOP1:
      return `do local _i=_arithT[1](r${a + 1},1);r${a + 1}=_i;local _l=r${a + 2};if ((_i)<=(_l)) then ${ip}=${ip}+(${b})*4;r${a + 4}=_i end end`
    case RegOp.EQ: return `do local _t=((${operand(b, ctx)})==(${operand(c, ctx)}));if _t~=(${a}~=0) then ${ip}=${ip}+4 end end`
    case RegOp.LT: return `do local _t=((${operand(b, ctx)})<(${operand(c, ctx)}));if _t~=(${a}~=0) then ${ip}=${ip}+4 end end`
    case RegOp.LE: return `do local _t=((${operand(b, ctx)})<=(${operand(c, ctx)}));if _t~=(${a}~=0) then ${ip}=${ip}+4 end end`
    case RegOp.TEST: return `if ((not r${a + 1})==(${c}~=0)) then ${ip}=${ip}+4 end`
    case RegOp.TESTSET: return `if ((not r${b + 1})==(${c}~=0)) then ${ip}=${ip}+4 else r${a + 1}=r${b + 1} end`
    default: return ''
  }
}

function fusedJmp(b: number, ctx: Ctx): string {
  return `st.ip=st.ip+(${b - 1})*4`
}

function fusedCondJump(op: number, a: number, b: number, c: number, jmpB: number, ctx: Ctx): string {
  const ip = 'st.ip'
  const cmpK = op === (RegOp.EQ as number) ? 0 : op === (RegOp.LT as number) ? 1 : op === (RegOp.LE as number) ? 2 : -1
  if (cmpK >= 0) return `do local _t=_cmpT[${cmpK + 1}](${operand(b, ctx)},${operand(c, ctx)});if _t~=(${a}~=0) then ${ip}=${ip} else ${ip}=${ip}+(${jmpB - 1})*4 end end`
  let test: string
  switch (op) {
    case RegOp.TEST: test = `not ((not r${a + 1})==(${c}~=0))`; break
    case RegOp.TESTSET: test = `not ((not r${b + 1})==(${c}~=0))`; break
    default: return fusedBranch(op, a, b, c, ctx)
  }
  const move = op === RegOp.TESTSET ? `r${a + 1}=r${b + 1};` : ''
  return `if ${test} then ${ip}=${ip} else ${move}${ip}=${ip}+(${jmpB - 1})*4 end`
}

function fusedTermSB(op: number, a: number, b: number, c: number, jmpB: number, ctx: Ctx): string {
  const ip = 'st.ip'
  const cmpK = op === (RegOp.FUSED_EQ_JMP as number) ? 0 : op === (RegOp.FUSED_LT_JMP as number) ? 1 : op === (RegOp.FUSED_LE_JMP as number) ? 2 : -1
  if (cmpK >= 0) return `do local _t=_cmpT[${cmpK + 1}](${operand(b, ctx)},${operand(c, ctx)});if _t~=(${a}~=0) then ${ip}=${ip} else ${ip}=${ip}+(${jmpB})*4 end end`
  let test: string
  switch (op) {
    case RegOp.FUSED_TEST_JMP: test = `((not r${a + 1})==(${c}~=0))`; break
    case RegOp.FUSED_TESTSET_JMP: test = `((not r${b + 1})==(${c}~=0))`; break
    default: return ''
  }
  const move = op === RegOp.FUSED_TESTSET_JMP ? `r${a + 1}=r${b + 1};` : ''
  return `if ${test} then ${ip}=${ip} else ${move}${ip}=${ip}+(${jmpB})*4 end`
}

interface FusionSite { start: number; end: number; dest: number; x: number; y: number; z: number }

function findSqrt3Sites(code: number[], targets: Set<number>, ctx: Ctx): FusionSite[] {
  const sites: FusionSite[] = []
  const rk = ctx.rkOffset
  for (let i = 0; i + 24 <= code.length; i += 4) {
    const op = (p: number): number => code[p]!
    const a = (p: number): number => code[p + 1]!
    const b = (p: number): number => code[p + 2]!
    const c = (p: number): number => code[p + 3]!
    let ok = true
    for (let k = 1; k <= 5; k++) if (targets.has(i + 4 * k)) { ok = false; break }
    if (!ok) continue
    if (op(i) !== (RegOp.MUL as number) || op(i + 4) !== (RegOp.MUL as number) || op(i + 8) !== (RegOp.ADD as number) ||
        op(i + 12) !== (RegOp.MUL as number) || op(i + 16) !== (RegOp.ADD as number) || op(i + 20) !== SYN.CALL2) continue
    const t1 = a(i), x = b(i), t2 = a(i + 4), y = b(i + 4), t3 = a(i + 8), t4 = a(i + 12), z = b(i + 12), dest = a(i + 16)
    if (c(i) !== x || c(i + 4) !== y || c(i + 12) !== z) continue
    if (b(i + 8) !== t1 || c(i + 8) !== t2 || b(i + 16) !== t3 || c(i + 16) !== t4) continue
    if (i < 4) continue
    if (op(i - 4) !== (RegOp.GETUPVAL as number) || a(i - 4) !== dest - 1) continue
    if (op(i + 20) !== SYN.CALL2 || b(i + 20) !== 2 || c(i + 20) !== 2 || a(i + 20) !== dest - 1) continue
    const inputs = [x, y, z, dest, dest - 1]
    const temps = [t1, t2, t3, t4]
    if (new Set(inputs).size !== inputs.length || temps.some(t => inputs.includes(t))) continue
    if ([...inputs, ...temps].some(v => v < 0 || v >= 512)) continue
    sites.push({ start: i, end: i + 24, dest, x, y, z })
    i += 20
  }
  return sites
}

function findSqrt2Sites(code: number[], targets: Set<number>, ctx: Ctx): FusionSite[] {
  const sites: FusionSite[] = []
  for (let i = 0; i + 16 <= code.length; i += 4) {
    const op = (p: number): number => code[p]!
    const a = (p: number): number => code[p + 1]!
    const b = (p: number): number => code[p + 2]!
    const c = (p: number): number => code[p + 3]!
    let ok = true
    for (let k = 1; k <= 3; k++) if (targets.has(i + 4 * k)) { ok = false; break }
    if (!ok) continue
    if (op(i) !== (RegOp.MUL as number) || op(i + 4) !== (RegOp.MUL as number) || op(i + 8) !== (RegOp.ADD as number) || op(i + 12) !== SYN.CALL2) continue
    const t1 = a(i), x = b(i), t2 = a(i + 4), y = b(i + 4), dest = a(i + 8)
    if (c(i) !== x || c(i + 4) !== y) continue
    if (b(i + 8) !== t1 || c(i + 8) !== t2) continue
    if (i < 4) continue
    if (op(i - 4) !== (RegOp.GETUPVAL as number) || a(i - 4) !== dest - 1) continue
    if (b(i + 12) !== 2 || c(i + 12) !== 2 || a(i + 12) !== dest - 1) continue
    const inputs = [x, y, dest, dest - 1]
    const temps = [t1, t2]
    if (new Set(inputs).size !== inputs.length || temps.some(t => inputs.includes(t))) continue
    if ([...inputs, ...temps].some(v => v < 0 || v >= 512)) continue
    sites.push({ start: i, end: i + 16, dest, x, y, z: -1 })
    i += 12
  }
  return sites
}

function fuseBytecode(raw: number[], ctx: Ctx): number[] {
  const targets = jumpTargets(raw)
  const sites = [...findSqrt3Sites(raw, targets, ctx), ...findSqrt2Sites(raw, targets, ctx)].sort((x, y) => x.start - y.start)
  if (sites.length === 0) return raw
  const remap = new Map<number, number>()
  let removed = 0
  for (let i = 0; i < raw.length; i += 4) {
    remap.set(i, i - 4 * removed)
    const siteAt = sites.find(s => s.start === i)
    if (siteAt) removed += (siteAt.end - siteAt.start) / 4 - 1
  }
  remap.set(raw.length, raw.length - 4 * removed)
  const out: number[] = []
  for (let i = 0; i < raw.length; i += 4) {
    const site = sites.find(s => s.start === i)
    if (site) {
      if (site.end - site.start === 24) out.push(SYN.SQRT3, site.dest, site.x, site.y * 512 + site.z)
      else out.push(SYN.SQRT2, site.dest, site.x, site.y)
      continue
    }
    if (sites.some(s => i > s.start && i < s.end)) continue
    const op = raw[i]!
    const word = out.length
    out.push(op, raw[i + 1]!, raw[i + 2]!, raw[i + 3]!)
    if (op === (RegOp.JMP as number) || op === (RegOp.FORPREP as number) || op === (RegOp.FORLOOP as number) || op === SYN.FORLOOP1) {
      const oldTarget = i + 4 + raw[i + 2]! * 4
      const mapped = remap.get(oldTarget)
      if (mapped === undefined || mapped % 4 !== 0) continue
      out[word + 2] = (mapped - (word + 4)) / 4
    }
  }
  return out
}

function fusedRegisters(code: number[], start: number, len: number, ctx: Ctx): number[] {
  const regs = new Set<number>()
  for (let j = 0; j < len; j++) {
    const p = start + j * 4
    const op = code[p]!
    const a = code[p + 1]!, b = code[p + 2]!, c = code[p + 3]!
    regs.add(a)
    if (op === SYN.SQRT3) {
      regs.add(a); regs.add(a - 1); regs.add(b)
      regs.add(Math.floor(c / 512)); regs.add(c % 512)
      continue
    }
    if (op === SYN.SQRT2) {
      regs.add(a); regs.add(a - 1); regs.add(b); regs.add(c)
      continue
    }
    if (op === (RegOp.LOADK_IDX as number)) {
      regs.add(a)
      if (c < ctx.rkOffset) regs.add(c)
      continue
    }
    if (b < ctx.rkOffset && op !== (RegOp.LOADK as number)) regs.add(b)
    if (c < ctx.rkOffset && op !== (RegOp.LOADK as number)) regs.add(c)
    if (BRANCH_TERMS.has(op) && op !== (RegOp.JMP as number)) {
      for (let k = 0; k <= 4; k++) regs.add(a + k)
      if (b < ctx.rkOffset) regs.add(b)
      if (c < ctx.rkOffset) regs.add(c)
    }
  }
  return [...regs].filter(r => r >= 0 && r < 1024).sort((x, y) => x - y)
}

function emitOpBody(op: number, ctx: Ctx, variant = 0): string {
  const n = ctx.names
  const R = n.R
  const rk = (x: string) => `_rkx(${x})`
  const store = (from: string, count: string, dynamic: string) =>
    `if ${count}>0 then for _i=1,${count}-1 do ${R}[${from}+_i]=_r[_i] end else for _i=1,${dynamic} do ${R}[${from}+_i]=_r[_i] end;${n.top}=${from}+${dynamic} end`
  switch (op) {
    case RegOp.NOP: return ''
    case RegOp.LOADK: return variant === 1 ? `do local _t=${n.K}[${n.B}+1];${R}[${n.A}+1]=_t end` : variant === 2 ? `do local _t=${R}[${n.A}+1];_t=${n.K}[${n.B}+1];${R}[${n.A}+1]=_t end` : `${R}[${n.A}+1]=${n.K}[${n.B}+1]`
    case RegOp.LOADNIL: return variant === 2 ? `do local _t=_loadm(_st,0,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _t=nil;for _i=${n.A},${n.A}+${n.B} do ${R}[_i+1]=_t end end` : `for _i=${n.A},${n.A}+${n.B} do ${R}[_i+1]=nil end`
    case RegOp.LOADBOOL: return variant === 2 ? `do local _t=_loadm(_st,1,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _t=(${n.B}~=0);${R}[${n.A}+1]=_t;if ${n.Cv}~=0 then ${n.ip}=${n.ip}+4 end end` : `${R}[${n.A}+1]=(${n.B}~=0);if ${n.Cv}~=0 then ${n.ip}=${n.ip}+4 end`
    case RegOp.MOVE: return variant === 1 ? `do local _t=${R}[${n.B}+1];${R}[${n.A}+1]=_t end` : variant === 2 ? `do local _t=${R}[${n.A}+1];_t=${R}[${n.B}+1];${R}[${n.A}+1]=_t end` : `${R}[${n.A}+1]=${R}[${n.B}+1]`
    case RegOp.GETGLOBAL:
      return variant === 2 ? `do local _t=_getm(_st,2,${n.A},${n.B},${n.Cv});${R}[${n.A}+1]=_t end` : variant === 1 ? `do local _k=${n.K}[${n.B}+1];local _t;if ${n.ic}[1]==_k then _t=${n.ic}[2] else _t=${n.env}[_k];${n.ic}[1]=_k;${n.ic}[2]=_t end;${R}[${n.A}+1]=_t end` : `do local _k=${n.K}[${n.B}+1];if ${n.ic}[1]==_k then ${R}[${n.A}+1]=${n.ic}[2] else local _v=${n.env}[_k];${R}[${n.A}+1]=_v;${n.ic}[1]=_k;${n.ic}[2]=_v end end`
    case RegOp.SETGLOBAL: return variant === 2 ? `do local _t=_setm(_st,1,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _t=${R}[${n.A}+1];${n.env}[${n.K}[${n.B}+1]]=_t;${n.ic}[1]=nil end` : `do ${n.env}[${n.K}[${n.B}+1]]=${R}[${n.A}+1];${n.ic}[1]=nil end`
    case RegOp.GETTABLE: return variant === 1 ? `do local _t=${R}[${n.B}+1];${R}[${n.A}+1]=_t[${rk(n.Cv)}] end` : variant === 2 ? `do local _t=_getm(_st,0,${n.A},${n.B},${n.Cv});${R}[${n.A}+1]=_t end` : `${R}[${n.A}+1]=${R}[${n.B}+1][${rk(n.Cv)}]`
    case RegOp.LOADK_IDX: return variant === 1 ? `do local _t=${n.K}[${n.B}+1];${R}[${n.A}+1]=_t[${rk(n.Cv)}] end` : variant === 2 ? `do local _t=_getm(_st,1,${n.A},${n.B},${n.Cv});${R}[${n.A}+1]=_t end` : `${R}[${n.A}+1]=${n.K}[${n.B}+1][${rk(n.Cv)}]`
    case RegOp.SETTABLE: return variant === 2 ? `do local _t=_setm(_st,0,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _t=${R}[${n.A}+1];local _k=${rk(n.B)};_t[_k]=${rk(n.Cv)} end` : `${R}[${n.A}+1][${rk(n.B)}]=${rk(n.Cv)}`
    case RegOp.NEWTABLE: return variant === 2 ? `do local _t=_newm(_st,0,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _t={};${R}[${n.A}+1]=_t end` : `${R}[${n.A}+1]={}`
    case RegOp.SETLIST:
      return variant === 2 ? `do local _t=_auxm(_st,3,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _t=${R}[${n.A}+1];local _b=${n.B};if _b==0 then _b=${n.top}-(${n.A}+1) end;local _base=${n.Cv}-1;local _u=_t;for _i=1,_b do _u[_base+_i]=${R}[${n.A}+1+_i] end end` : `do local _t=${R}[${n.A}+1];local _b=${n.B};if _b==0 then _b=${n.top}-(${n.A}+1) end;local _base=${n.Cv}-1;for _i=1,_b do _t[_base+_i]=${R}[${n.A}+1+_i] end end`
    case RegOp.SELF: return variant === 2 ? `do local _t=_newm(_st,1,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _t=${R}[${n.B}+1];${R}[${n.A}+2]=_t;${R}[${n.A}+1]=_t[${rk(n.Cv)}] end` : `${R}[${n.A}+2]=${R}[${n.B}+1];${R}[${n.A}+1]=${R}[${n.B}+1][${rk(n.Cv)}]`
    case RegOp.ADD: return variant === 1 ? `do local _t=${rk(n.B)};_t=_t+${rk(n.Cv)};${R}[${n.A}+1]=_t end` : variant === 2 ? `do local _t=_arith(${rk(n.B)},${rk(n.Cv)},0);${R}[${n.A}+1]=_t end` : `${R}[${n.A}+1]=${rk(n.B)}+${rk(n.Cv)}`
    case RegOp.SUB: return variant === 1 ? `do local _t=${rk(n.B)};_t=_t-${rk(n.Cv)};${R}[${n.A}+1]=_t end` : variant === 2 ? `do local _t=_arith(${rk(n.B)},${rk(n.Cv)},1);${R}[${n.A}+1]=_t end` : `${R}[${n.A}+1]=${rk(n.B)}-${rk(n.Cv)}`
    case RegOp.MUL: return variant === 1 ? `do local _t=${rk(n.B)};_t=_t*${rk(n.Cv)};${R}[${n.A}+1]=_t end` : variant === 2 ? `do local _t=_arith(${rk(n.B)},${rk(n.Cv)},2);${R}[${n.A}+1]=_t end` : `${R}[${n.A}+1]=${rk(n.B)}*${rk(n.Cv)}`
    case RegOp.DIV: return variant === 1 ? `do local _t=${rk(n.B)};_t=_t/${rk(n.Cv)};${R}[${n.A}+1]=_t end` : variant === 2 ? `do local _t=_arith(${rk(n.B)},${rk(n.Cv)},3);${R}[${n.A}+1]=_t end` : `${R}[${n.A}+1]=${rk(n.B)}/${rk(n.Cv)}`
    case RegOp.MOD: return variant === 1 ? `do local _t=${rk(n.B)};_t=_t%${rk(n.Cv)};${R}[${n.A}+1]=_t end` : variant === 2 ? `do local _t=_arith(${rk(n.B)},${rk(n.Cv)},4);${R}[${n.A}+1]=_t end` : `${R}[${n.A}+1]=${rk(n.B)}%${rk(n.Cv)}`
    case RegOp.POW: return variant === 1 ? `do local _t=${rk(n.B)};_t=_t^${rk(n.Cv)};${R}[${n.A}+1]=_t end` : variant === 2 ? `do local _t=_arith(${rk(n.B)},${rk(n.Cv)},5);${R}[${n.A}+1]=_t end` : `${R}[${n.A}+1]=${rk(n.B)}^${rk(n.Cv)}`
    case RegOp.IDIV: return variant === 1 ? (ctx.params.lua51 ? `do local _t=${rk(n.B)};_t=${n.floor}(_t/${rk(n.Cv)});${R}[${n.A}+1]=_t end` : `do local _t=${rk(n.B)};_t=_t//${rk(n.Cv)};${R}[${n.A}+1]=_t end`) : variant === 2 ? `do local _t=_arith(${rk(n.B)},${rk(n.Cv)},6);${R}[${n.A}+1]=_t end` : ctx.params.lua51 ? `${R}[${n.A}+1]=${n.floor}((${rk(n.B)})/(${rk(n.Cv)}))` : `${R}[${n.A}+1]=(${rk(n.B)}//${rk(n.Cv)})`
    case RegOp.UNM: return variant === 2 ? `do local _t=_arith(${R}[${n.B}+1],0,7);${R}[${n.A}+1]=_t end` : `${R}[${n.A}+1]=-${R}[${n.B}+1]`
    case RegOp.NOT: return variant === 2 ? `do local _t=_arith(${R}[${n.B}+1],0,8);${R}[${n.A}+1]=_t end` : `${R}[${n.A}+1]=not ${R}[${n.B}+1]`
    case RegOp.LEN: return variant === 2 ? `do local _t=_arith(${R}[${n.B}+1],0,9);${R}[${n.A}+1]=_t end` : `${R}[${n.A}+1]=#${R}[${n.B}+1]`
    case RegOp.CONCAT:
      return variant === 2 ? `do local _t=_newm(_st,2,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _t;if ${n.Cv}-${n.B}<=1 then _t=${R}[${n.B}+1]..${R}[${n.Cv}+1] else local _u={};for _i=${n.B},${n.Cv} do _u[#_u+1]=${R}[_i+1] end;_t=${n.concat}(_u) end;${R}[${n.A}+1]=_t end` : `do if ${n.Cv}-${n.B}<=1 then ${R}[${n.A}+1]=${R}[${n.B}+1]..${R}[${n.Cv}+1] else local _t={};for _i=${n.B},${n.Cv} do _t[#_t+1]=${R}[_i+1] end;${R}[${n.A}+1]=${n.concat}(_t) end end`
    case RegOp.JMP: return variant === 2 ? `do local _t=_brm(_st,8,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _t=${n.B}*4;${n.ip}=${n.ip}+_t end` : `${n.ip}=${n.ip}+${n.B}*4`
    case RegOp.EQ: return variant === 2 ? `do local _t=_brm(_st,0,${n.A},${n.B},${n.Cv}) end` : `if (${rk(n.B)}==${rk(n.Cv)})~=(${n.A}~=0) then ${n.ip}=${n.ip}+4 end`
    case RegOp.LT: return variant === 2 ? `do local _t=_brm(_st,1,${n.A},${n.B},${n.Cv}) end` : `if (${rk(n.B)}<${rk(n.Cv)})~=(${n.A}~=0) then ${n.ip}=${n.ip}+4 end`
    case RegOp.LE: return variant === 2 ? `do local _t=_brm(_st,2,${n.A},${n.B},${n.Cv}) end` : `if (${rk(n.B)}<=${rk(n.Cv)})~=(${n.A}~=0) then ${n.ip}=${n.ip}+4 end`
    case RegOp.TEST: return variant === 2 ? `do local _t=_brm(_st,9,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _t=not ${R}[${n.A}+1];if _t==(${n.Cv}~=0) then ${n.ip}=${n.ip}+4 end end` : `if (not ${R}[${n.A}+1])==(${n.Cv}~=0) then ${n.ip}=${n.ip}+4 end`
    case RegOp.TESTSET: return variant === 2 ? `do local _t=_brm(_st,10,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _t=not ${R}[${n.B}+1];if _t==(${n.Cv}~=0) then ${n.ip}=${n.ip}+4 else ${R}[${n.A}+1]=${R}[${n.B}+1] end end` : `if (not ${R}[${n.B}+1])==(${n.Cv}~=0) then ${n.ip}=${n.ip}+4 else ${R}[${n.A}+1]=${R}[${n.B}+1] end`
    case RegOp.FUSED_EQ_JMP: return variant === 2 ? `do local _t=_brm(_st,3,${n.A},${n.B},${n.Cv}) end` : `if (${rk(n.B)}==${rk(n.Cv)})~=(${n.A}~=0) then ${n.ip}=${n.ip}+4 else ${n.ip}=${n.ip}+4+${n.code}[${n.ip}+_l1-1]*4 end`
    case RegOp.FUSED_LT_JMP: return variant === 2 ? `do local _t=_brm(_st,4,${n.A},${n.B},${n.Cv}) end` : `if (${rk(n.B)}<${rk(n.Cv)})~=(${n.A}~=0) then ${n.ip}=${n.ip}+4 else ${n.ip}=${n.ip}+4+${n.code}[${n.ip}+_l1-1]*4 end`
    case RegOp.FUSED_LE_JMP: return variant === 2 ? `do local _t=_brm(_st,5,${n.A},${n.B},${n.Cv}) end` : `if (${rk(n.B)}<=${rk(n.Cv)})~=(${n.A}~=0) then ${n.ip}=${n.ip}+4 else ${n.ip}=${n.ip}+4+${n.code}[${n.ip}+_l1-1]*4 end`
    case RegOp.FUSED_TEST_JMP: return variant === 2 ? `do local _t=_brm(_st,6,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _t=not ${R}[${n.A}+1];if _t==(${n.Cv}~=0) then ${n.ip}=${n.ip}+4 else ${n.ip}=${n.ip}+4+${n.code}[${n.ip}+_l1-1]*4 end end` : `if (not ${R}[${n.A}+1])==(${n.Cv}~=0) then ${n.ip}=${n.ip}+4 else ${n.ip}=${n.ip}+4+${n.code}[${n.ip}+_l1-1]*4 end`
    case RegOp.FUSED_TESTSET_JMP: return variant === 2 ? `do local _t=_brm(_st,7,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _t=not ${R}[${n.B}+1];if _t==(${n.Cv}~=0) then ${n.ip}=${n.ip}+4 else ${R}[${n.A}+1]=${R}[${n.B}+1];${n.ip}=${n.ip}+4+${n.code}[${n.ip}+_l1-1]*4 end end` : `if (not ${R}[${n.B}+1])==(${n.Cv}~=0) then ${n.ip}=${n.ip}+4 else ${R}[${n.A}+1]=${R}[${n.B}+1];${n.ip}=${n.ip}+4+${n.code}[${n.ip}+_l1-1]*4 end`
    case RegOp.CALL1:
    case SYN.CALL1:
      return variant === 2 ? `do local _r=_call(${R},${R}[${n.A}+1],${n.A},${n.B},${n.top},${n.pack},${n.unpack});if ${n.Cv}==2 then ${R}[${n.A}+1]=_r[1] else ${store(n.A, n.Cv, '_r.n')} end end` : `do local _f=${R}[${n.A}+1];if ${n.Cv}==2 then ${R}[${n.A}+1]=_f() else local _r=${n.pack}(_f());${store(n.A, n.Cv, '_r.n')} end end`
    case RegOp.CALL2:
    case SYN.CALL2:
      return variant === 2 ? `do local _r=_call(${R},${R}[${n.A}+1],${n.A},${n.B},${n.top},${n.pack},${n.unpack});if ${n.Cv}==2 then ${R}[${n.A}+1]=_r[1] else ${store(n.A, n.Cv, '_r.n')} end end` : `do local _f=${R}[${n.A}+1];if ${n.Cv}==2 then ${R}[${n.A}+1]=_f(${R}[${n.A}+2]) else local _r=${n.pack}(_f(${R}[${n.A}+2]));${store(n.A, n.Cv, '_r.n')} end end`
    case RegOp.CALL3:
    case SYN.CALL3:
      return variant === 2 ? `do local _r=_call(${R},${R}[${n.A}+1],${n.A},${n.B},${n.top},${n.pack},${n.unpack});if ${n.Cv}==2 then ${R}[${n.A}+1]=_r[1] else ${store(n.A, n.Cv, '_r.n')} end end` : `do local _f=${R}[${n.A}+1];if ${n.Cv}==2 then ${R}[${n.A}+1]=_f(${R}[${n.A}+2],${R}[${n.A}+3]) else local _r=${n.pack}(_f(${R}[${n.A}+2],${R}[${n.A}+3]));${store(n.A, n.Cv, '_r.n')} end end`
    case SYN.CALLN:
      return variant === 2 ? `do local _r=_call(${R},${R}[${n.A}+1],${n.A},${n.B},${n.top},${n.pack},${n.unpack});if ${n.Cv}==2 then ${R}[${n.A}+1]=_r[1] else ${store(n.A, n.Cv, '_r.n')} end end` : `do local _f=${R}[${n.A}+1];local _r=${n.pack}(_f(${n.unpack}(${R},${n.A}+2,${n.B}==0 and ${n.top} or ${n.A}+${n.B})));${store(n.A, n.Cv, '_r.n')} end`
    case RegOp.TAILCALL:
      return variant === 2 ? `do local _t=_callm(_st,2,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _r=${n.pack}(${R}[${n.A}+1](${n.unpack}(${R},${n.A}+2,${n.B}==0 and ${n.top} or ${n.A}+${n.B})));${n.rv}=_r;${n.rf}=5 end` : `do local _f=${R}[${n.A}+1];local _r=${n.pack}(_f(${n.unpack}(${R},${n.A}+2,${n.B}==0 and ${n.top} or ${n.A}+${n.B})));${n.rv}=_r;${n.rf}=5 end`
    case SYN.RET0: return variant === 2 ? `do local _t=_retm(_st,0,${n.A},${n.B}) end` : variant === 1 ? `do local _t=1;${n.rf}=_t end` : `${n.rf}=1`
    case SYN.RET1: return variant === 2 ? `do local _t=_retm(_st,1,${n.A},${n.B}) end` : variant === 1 ? `do local _t=${R}[${n.A}+1];${n.rv1}=_t;${n.rf}=2 end` : `do ${n.rv1}=${R}[${n.A}+1];${n.rf}=2 end`
    case SYN.RETN: return variant === 2 ? `do local _t=_retm(_st,2,${n.A},${n.B}) end` : variant === 1 ? `do local _t=${n.pack}(${n.unpack}(${R},${n.A}+1,${n.B}==0 and ${n.top} or ${n.A}+${n.B}-1));${n.rv}=_t;${n.rf}=5 end` : `do ${n.rv}=${n.pack}(${n.unpack}(${R},${n.A}+1,${n.B}==0 and ${n.top} or ${n.A}+${n.B}-1));${n.rf}=5 end`
    case RegOp.FORPREP: return variant === 2 ? `do local _t=_form(_st,0,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _t=${R}[${n.A}+1]-${R}[${n.A}+3];${R}[${n.A}+1]=_t;${n.ip}=${n.ip}+${n.B}*4 end` : `${R}[${n.A}+1]=${R}[${n.A}+1]-${R}[${n.A}+3];${n.ip}=${n.ip}+${n.B}*4`
    case RegOp.FORLOOP:
      return variant === 2 ? `do local _t=_form(_st,1,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _s=${R}[${n.A}+3];local _i=${R}[${n.A}+1]+_s;${R}[${n.A}+1]=_i;local _l=${R}[${n.A}+2];local _t=_s>0 and _i<=_l or _s<=0 and _i>=_l;if _t then ${n.ip}=${n.ip}+${n.B}*4;${R}[${n.A}+4]=_i end end` : `do local _s=${R}[${n.A}+3];local _i=${R}[${n.A}+1]+_s;${R}[${n.A}+1]=_i;local _l=${R}[${n.A}+2];if ((0)<(_s)) then if ((_i)<=(_l)) then ${n.ip}=${n.ip}+${n.B}*4;${R}[${n.A}+4]=_i end elseif ((_l)<=(_i)) then ${n.ip}=${n.ip}+${n.B}*4;${R}[${n.A}+4]=_i end end`
    case SYN.FORLOOP1:
      return variant === 2 ? `do local _t=_form(_st,2,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _i=${R}[${n.A}+1]+1;${R}[${n.A}+1]=_i;local _l=${R}[${n.A}+2];local _t=_i<=_l;if _t then ${n.ip}=${n.ip}+${n.B}*4;${R}[${n.A}+4]=_i end end` : `do local _i=${R}[${n.A}+1]+1;${R}[${n.A}+1]=_i;local _l=${R}[${n.A}+2];if _i<=_l then ${n.ip}=${n.ip}+${n.B}*4;${R}[${n.A}+4]=_i end end`
    case RegOp.TFORLOOP:
      return variant === 2 ? `do local _t=_auxm(_st,2,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _f=${R}[${n.A}+1];local _t=_f;local _s=${R}[${n.A}+2];local _v=${R}[${n.A}+3];local _r={_t(_s,_v)};for _i=1,${n.Cv} do ${R}[${n.A}+3+_i]=_r[_i] end;if not ((_r[1])==(nil)) then ${R}[${n.A}+3]=_r[1];${n.ip}=${n.ip}+4 end end` : `do local _f=${R}[${n.A}+1];local _s=${R}[${n.A}+2];local _v=${R}[${n.A}+3];local _r={_f(_s,_v)};for _i=1,${n.Cv} do ${R}[${n.A}+3+_i]=_r[_i] end;if not ((_r[1])==(nil)) then ${R}[${n.A}+3]=_r[1];${n.ip}=${n.ip}+4 end end`
    case RegOp.ITERPREP:
      return variant === 2 ? `do local _t=_auxm(_st,0,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _it=${R}[${n.A}+1];local _t=_it;if ${n.type}(_t)=="table" then local _ok,_mt=${n.pcall}(${n.getmeta},_t);if _ok and ${n.type}(_mt)=="table" and _mt.__iter then ${R}[${n.A}+1],${R}[${n.A}+2],${R}[${n.A}+3]=_mt.__iter(_t) else ${R}[${n.A}+1]=${n.next};${R}[${n.A}+2]=_t;${R}[${n.A}+3]=nil end end end` : `do local _it=${R}[${n.A}+1];if ${n.type}(_it)=="table" then local _ok,_mt=${n.pcall}(${n.getmeta},_it);if _ok and ${n.type}(_mt)=="table" and _mt.__iter then ${R}[${n.A}+1],${R}[${n.A}+2],${R}[${n.A}+3]=_mt.__iter(_it) else ${R}[${n.A}+1]=${n.next};${R}[${n.A}+2]=_it;${R}[${n.A}+3]=nil end end end`
    case RegOp.GETUPVAL: return variant === 2 ? `do local _t=_getm(_st,3,${n.A},${n.B},${n.Cv});${R}[${n.A}+1]=_t end` : variant === 1 ? `do local _b=${n.U}[${n.B}+1];local _t;if _b[2] then _t=_b[1][_b[2]] else _t=_b[1] end;${R}[${n.A}+1]=_t end` : `do local _b=${n.U}[${n.B}+1];if _b[2] then ${R}[${n.A}+1]=_b[1][_b[2]] else ${R}[${n.A}+1]=_b[1] end end`
    case RegOp.SETUPVAL: return variant === 2 ? `do local _t=_setm(_st,2,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _b=${n.U}[${n.B}+1];local _t=${R}[${n.A}+1];if _b[2] then _b[1][_b[2]]=_t else _b[1]=_t end end` : `do local _b=${n.U}[${n.B}+1];if _b[2] then _b[1][_b[2]]=${R}[${n.A}+1] else _b[1]=${R}[${n.A}+1] end end`
    case SYN.SQRT3:
      return variant === 2 ? `do local _t=_specm(_st,2,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _y=math.floor(${n.Cv}/512);local _z=${n.Cv}%512;local _t=${R}[${n.B}+1]*${R}[${n.B}+1]+${R}[_y+1]*${R}[_y+1]+${R}[_z+1]*${R}[_z+1];${R}[${n.A}+1]=_t;${R}[${n.A}]=${R}[${n.A}](_t) end` : `do local _y=math.floor(${n.Cv}/512);local _z=${n.Cv}%512;${R}[${n.A}+1]=${R}[${n.B}+1]*${R}[${n.B}+1]+${R}[_y+1]*${R}[_y+1]+${R}[_z+1]*${R}[_z+1];${R}[${n.A}]=${R}[${n.A}](${R}[${n.A}+1]) end`
    case SYN.SQRT2:
      return variant === 2 ? `do local _t=_specm(_st,3,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _t=${R}[${n.B}+1]*${R}[${n.B}+1]+${R}[${n.Cv}+1]*${R}[${n.Cv}+1];${R}[${n.A}+1]=_t;${R}[${n.A}]=${R}[${n.A}](_t) end` : `do ${R}[${n.A}+1]=${R}[${n.B}+1]*${R}[${n.B}+1]+${R}[${n.Cv}+1]*${R}[${n.Cv}+1];${R}[${n.A}]=${R}[${n.A}](${R}[${n.A}+1]) end`
    case RegOp.DOT3: {
      const x2 = `${n.code}[${n.ip}+_l0-1]`
      const y2 = `${n.code}[${n.ip}+_l1-1]`
      const x3 = `${n.code}[${n.ip}+_l2-1]`
      const y3 = `${n.code}[${n.ip}+4+_l0-1]`
      return variant === 2 ? `do local _t=_specm(_st,0,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _t=${rk(n.B)}*${rk(n.Cv)};_t=_t+${rk(x2)}*${rk(y2)};_t=_t+${rk(x3)}*${rk(y3)};${R}[${n.A}+1]=_t end;${n.ip}=${n.ip}+8` : `${R}[${n.A}+1]=${rk(n.B)}*${rk(n.Cv)}+${rk(x2)}*${rk(y2)}+${rk(x3)}*${rk(y3)};${n.ip}=${n.ip}+8`
    }
    case RegOp.SDF_R: {
      const z = `${n.code}[${n.ip}+_l0-1]`
      const r = `${n.code}[${n.ip}+_l1-1]`
      const sqrtReg = `${n.code}[${n.ip}+_l2-1]`
      const hasR = `${n.code}[${n.ip}+4+_l0-1]`
      return variant === 2 ? `do local _t=_specm(_st,1,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _v=${R}[${sqrtReg}+1](${rk(n.B)}*${rk(n.B)}+${rk(n.Cv)}*${rk(n.Cv)}+${rk(z)}*${rk(z)});local _t=_v;${R}[${n.A}+1]=${hasR}~=0 and _t-${rk(r)} or _t end;${n.ip}=${n.ip}+8` : `do local _v=${R}[${sqrtReg}+1](${rk(n.B)}*${rk(n.B)}+${rk(n.Cv)}*${rk(n.Cv)}+${rk(z)}*${rk(z)});${R}[${n.A}+1]=${hasR}~=0 and _v-${rk(r)} or _v end;${n.ip}=${n.ip}+8`
    }
    case RegOp.CLOSEUPVAL:
      return `if ((#st.open)==(0)) then return end do local _n=0;for _i=1,#st.open do local _b=st.open[_i];if ((st.A+1)<=(_b[2])) then _b[1]=_b[1][_b[2]];_b[2]=nil else _n=_n+1;st.open[_n]=_b end end;for _i=_n+1,#st.open do st.open[_i]=nil end end`
    case RegOp.VARARG:
      return variant === 2 ? `do local _t=_auxm(_st,1,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _vc=${n.vac}-${n.np};if ((_vc)<(0)) then _vc=0 end;local _t=_vc;if ${n.B}==0 then for _i=1,_t do ${R}[${n.A}+_i]=${n.va}[${n.np}+_i] end;${n.top}=${n.A}+_t else for _i=1,${n.B}-1 do ${R}[${n.A}+_i]=${n.va}[${n.np}+_i] end end end` : `do local _vc=${n.vac}-${n.np};if ((_vc)<(0)) then _vc=0 end;if ${n.B}==0 then for _i=1,_vc do ${R}[${n.A}+_i]=${n.va}[${n.np}+_i] end;${n.top}=${n.A}+_vc else for _i=1,${n.B}-1 do ${R}[${n.A}+_i]=${n.va}[${n.np}+_i] end end end`
    case RegOp.LOADKX: return variant === 2 ? `do local _t=_loadm(_st,2,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _ex=${n.code}[${n.ip}+_l0-1];local _t=${n.K}[_ex+1];${R}[${n.A}+1]=_t;${n.ip}=${n.ip}+4 end` : `do local _ex=${n.code}[${n.ip}+_l0-1];${R}[${n.A}+1]=${n.K}[_ex+1];${n.ip}=${n.ip}+4 end`
    case RegOp.EXTRAARG: return ''
    case RegOp.CLOSURE: {
      const childProtoId = -1
      void childProtoId
      return `do local _p=${n.P}[${n.B}+1];if _p then local _nu={};local _ud=_p[${ctx.slotNames.U}];if _ud then for _ui,_d in ${n.ipairs}(_ud) do if _d[1]==1 then local _b;for _oi=1,#${n.open} do if ${n.open}[_oi][2]==_d[2]+1 then _b=${n.open}[_oi];break end end;if not _b then _b={${n.R},_d[2]+1};${n.open}[#${n.open}+1]=_b end;_nu[_ui]=_b else _nu[_ui]=${n.U}[_d[2]+1] end end end;` +
        `local _nf=${n.nfn} and ${n.nfn}[_p[${ctx.slotNames.ID}]];${R}[${n.A}+1]=function(...) if _nf then return _nf(_nu,...) end;local _id=_p[${ctx.slotNames.ID}];if _leafK[_id] then local _n=(_leafN[_id] or 0)+1;_leafN[_id]=_n;if _n%${Math.max(32, Math.floor(ctx.params.checkEvery / 4))}~=0 then if POISON.n~=0 then error("integrity",0) end;local _f=_leafP[_id][6];if _f then return _f(_leafK[_id],_nu,...) end;return _lrun(_id,_nu,...) end;_leafK[_id]=nil;_leafP[_id][5]=nil;_leafP[_id][6]=nil end;return ${n.run}(_p[${ctx.slotNames.C}],_p[${ctx.slotNames.K}],_p[${ctx.slotNames.P}],_nu,{...},select("#",...),_p[${ctx.slotNames.MR}],_p[${ctx.slotNames.N}],_p[${ctx.slotNames.BK}],_p[${ctx.slotNames.ID}]) end end end`
    }
    case RegOp.PCALL:
      return variant === 2 ? `do local _t=_callm(_st,0,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _f=${R}[${n.A}+1];local _t=_f;local _r;if ${n.B}==1 then _r=${n.pack}(${n.pcall}(_t)) elseif ${n.B}==2 then _r=${n.pack}(${n.pcall}(_t,${R}[${n.A}+2])) elseif ${n.B}==3 then _r=${n.pack}(${n.pcall}(_t,${R}[${n.A}+2],${R}[${n.A}+3])) else _r=${n.pack}(${n.pcall}(_t,${n.unpack}(${R},${n.A}+2,${n.A}+${n.B}))) end;${store(n.A, n.Cv, '_r.n')} end` : `do local _f=${R}[${n.A}+1];local _r;if ${n.B}==1 then _r=${n.pack}(${n.pcall}(_f)) elseif ${n.B}==2 then _r=${n.pack}(${n.pcall}(_f,${R}[${n.A}+2])) elseif ${n.B}==3 then _r=${n.pack}(${n.pcall}(_f,${R}[${n.A}+2],${R}[${n.A}+3])) else _r=${n.pack}(${n.pcall}(_f,${n.unpack}(${R},${n.A}+2,${n.A}+${n.B}))) end;${store(n.A, n.Cv, '_r.n')} end`
    case RegOp.XPCALL:
      return variant === 2 ? `do local _t=_callm(_st,1,${n.A},${n.B},${n.Cv}) end` : variant === 1 ? `do local _f=${R}[${n.A}+1];local _t=_f;local _e=${R}[${n.A}+2];local _r;if ${n.B}<=2 then _r=${n.pack}(${n.xpcall}(_t,_e)) elseif ${n.B}==3 then _r=${n.pack}(${n.xpcall}(_t,_e,${R}[${n.A}+3])) else _r=${n.pack}(${n.xpcall}(_t,_e,${n.unpack}(${R},${n.A}+3,${n.A}+${n.B}))) end;${store(n.A, n.Cv, '_r.n')} end` : `do local _f=${R}[${n.A}+1];local _e=${R}[${n.A}+2];local _r;if ${n.B}<=2 then _r=${n.pack}(${n.xpcall}(_f,_e)) elseif ${n.B}==3 then _r=${n.pack}(${n.xpcall}(_f,_e,${R}[${n.A}+3])) else _r=${n.pack}(${n.xpcall}(_f,_e,${n.unpack}(${R},${n.A}+3,${n.A}+${n.B}))) end;${store(n.A, n.Cv, '_r.n')} end`
    default: return ''
  }
}

function groupTemplate(op: number, ctx: Ctx): string | null {
  const n = ctx.names
  const R = n.R
  const rk2 = (x: string): string => `_rkx(${x})`
  const store2 = `local _st3={function() ${R}[${n.A}+1]=_r[1] end,function() for _i=1,_r.n do ${R}[${n.A}+_i]=_r[_i] end;${n.top}=${n.A}+_r.n end,function() for _i=1,${n.Cv}-1 do ${R}[${n.A}+_i]=_r[_i] end end}`
  const fam = (name: string, mode: number): string => `do _st.ip=${n.ip};_st.top=${n.top};local _t=_${name}(_st,${mode},${n.A},${n.B},${n.Cv});${n.ip}=_st.ip;${n.top}=_st.top;${n.rf}=_st.rf;${n.rv}=_st.rv;${n.rv1}=_st.rv1;${n.rv2}=_st.rv2;${n.rv3}=_st.rv3 end`
  const arithBin = (k: number): string => `do local _t=_arithT[${k + 1}](${rk2(n.B)},${rk2(n.Cv)});${R}[${n.A}+1]=_t end`
  const arithUn = (k: number): string => `do local _t=_arithT[${k + 1}](${R}[${n.B}+1],0);${R}[${n.A}+1]=_t end`
  switch (op) {
    case RegOp.ADD as number: return arithBin(0)
    case RegOp.SUB as number: return arithBin(1)
    case RegOp.MUL as number: return arithBin(2)
    case RegOp.DIV as number: return arithBin(3)
    case RegOp.MOD as number: return arithBin(4)
    case RegOp.POW as number: return arithBin(5)
    case RegOp.IDIV as number: return arithBin(6)
    case RegOp.UNM as number: return arithUn(7)
    case RegOp.NOT as number: return arithUn(8)
    case RegOp.LEN as number: return arithUn(9)
    case RegOp.SETTABLE as number: return fam('setm', 0)
    case RegOp.SETGLOBAL as number: return fam('setm', 1)
    case RegOp.SETUPVAL as number: return fam('setm', 2)
    case RegOp.GETTABLE as number: return `do local _t=_getm(_st,0,${n.A},${n.B},${n.Cv});${R}[${n.A}+1]=_t end`
    case RegOp.LOADK_IDX as number: return `do local _t=_getm(_st,1,${n.A},${n.B},${n.Cv});${R}[${n.A}+1]=_t end`
    case RegOp.GETGLOBAL as number: return `do local _t=_getm(_st,2,${n.A},${n.B},${n.Cv});${R}[${n.A}+1]=_t end`
    case RegOp.GETUPVAL as number: return `do local _t=_getm(_st,3,${n.A},${n.B},${n.Cv});${R}[${n.A}+1]=_t end`
    case SYN.RET0: return fam('retm', 0)
    case SYN.RET1: return fam('retm', 1)
    case SYN.RETN: return fam('retm', 2)
    case RegOp.LOADNIL as number: return fam('loadm', 0)
    case RegOp.LOADBOOL as number: return fam('loadm', 1)
    case RegOp.LOADKX as number: return fam('loadm', 2)
    case RegOp.NEWTABLE as number: return fam('newm', 0)
    case RegOp.SELF as number: return fam('newm', 1)
    case RegOp.CONCAT as number: return fam('newm', 2)
    case RegOp.FORPREP as number: return fam('form', 0)
    case RegOp.FORLOOP as number: return fam('form', 1)
    case SYN.FORLOOP1: return fam('form', 2)
    case RegOp.ITERPREP as number: return fam('auxm', 0)
    case RegOp.VARARG as number: return fam('auxm', 1)
    case RegOp.TFORLOOP as number: return fam('auxm', 2)
    case RegOp.SETLIST as number: return fam('auxm', 3)
    case RegOp.EQ as number: return fam('brm', 0)
    case RegOp.LT as number: return fam('brm', 1)
    case RegOp.LE as number: return fam('brm', 2)
    case RegOp.FUSED_EQ_JMP as number: return fam('brm', 3)
    case RegOp.FUSED_LT_JMP as number: return fam('brm', 4)
    case RegOp.FUSED_LE_JMP as number: return fam('brm', 5)
    case RegOp.FUSED_TEST_JMP as number: return fam('brm', 6)
    case RegOp.FUSED_TESTSET_JMP as number: return fam('brm', 7)
    case RegOp.JMP as number: return fam('brm', 8)
    case RegOp.TEST as number: return fam('brm', 9)
    case RegOp.TESTSET as number: return fam('brm', 10)
    case RegOp.DOT3 as number: return fam('specm', 0)
    case RegOp.SDF_R as number: return fam('specm', 1)
    case SYN.SQRT3: return fam('specm', 2)
    case SYN.SQRT2: return fam('specm', 3)
    case RegOp.PCALL as number: return fam('callm', 0)
    case RegOp.XPCALL as number: return fam('callm', 1)
    case RegOp.TAILCALL as number: return fam('callm', 2)
    case RegOp.CLOSURE as number: return fam('callm', 3)
    case RegOp.CALL1 as number: case SYN.CALL1: case RegOp.CALL2 as number: case SYN.CALL2: case RegOp.CALL3 as number: case SYN.CALL3: case SYN.CALLN:
      return `do local _r=_call(${R},${R}[${n.A}+1],${n.A},${n.B},${n.top},${n.pack},${n.unpack});${store2};_st3[${n.Cv}>1 and (${n.Cv}>2 and 3 or 1) or (${n.Cv}>0 and 3 or 2)]() end`
    default: return null
  }
}

const binarySymbols = new Map<number, string>([
  [RegOp.ADD, '+'], [RegOp.SUB, '-'], [RegOp.MUL, '*'],
  [RegOp.DIV, '/'], [RegOp.MOD, '%'], [RegOp.POW, '^'], [RegOp.IDIV, '//'],
])

function emitOp(op: number, ctx: Ctx, variant = 0): string {
  const symbol = op === RegOp.IDIV && ctx.params.lua51 ? undefined : binarySymbols.get(op)
  if (variant === 0 && symbol) {
    const n = ctx.names
    const offset = ctx.rkOffset
    return `if ${n.B}<${offset} and ${n.Cv}<${offset} then ${n.R}[${n.A}+1]=${n.R}[${n.B}+1]${symbol}${n.R}[${n.Cv}+1] else local _xb,_xc;if ${n.B}<${offset} then _xb=${n.R}[${n.B}+1] else _xb=${n.K}[${n.B}-${offset - 1}] end;if ${n.Cv}<${offset} then _xc=${n.R}[${n.Cv}+1] else _xc=${n.K}[${n.Cv}-${offset - 1}] end;${n.R}[${n.A}+1]=_xb${symbol}_xc end`
  }
  if (variant === 2) {
    const grouped = groupTemplate(op, ctx)
    if (grouped !== null) return grouped
    const direct = emitOpBody(op, ctx, 0)
    if (direct) return direct
  }
  const body = emitOpBody(op, ctx, variant)
  if (!body || variant === 0) return body
  if (op === (RegOp.ADD as number) || op === (RegOp.SUB as number) || op === (RegOp.MUL as number) || op === (RegOp.DIV as number) || op === (RegOp.MOD as number) || op === (RegOp.POW as number) || op === (RegOp.IDIV as number) || op === (RegOp.UNM as number) || op === (RegOp.NOT as number) || op === (RegOp.LEN as number) || op === (RegOp.MOVE as number) || op === (RegOp.LOADK as number) || op === (RegOp.GETTABLE as number) || op === (RegOp.LOADK_IDX as number) || op === (RegOp.EQ as number) || op === (RegOp.LT as number) || op === (RegOp.LE as number) || op === (RegOp.FUSED_EQ_JMP as number) || op === (RegOp.FUSED_LT_JMP as number) || op === (RegOp.FUSED_LE_JMP as number) || op === (RegOp.CALL1 as number) || op === (RegOp.CALL2 as number) || op === (RegOp.CALL3 as number) || op === SYN.CALL1 || op === SYN.CALL2 || op === SYN.CALL3 || op === SYN.CALLN || op === (RegOp.GETGLOBAL as number) || op === (RegOp.SETGLOBAL as number) || op === (RegOp.GETUPVAL as number) || op === (RegOp.SETUPVAL as number) || op === (RegOp.SETTABLE as number) || op === SYN.RET0 || op === SYN.RET1 || op === SYN.RETN || op === (RegOp.LOADNIL as number) || op === (RegOp.LOADBOOL as number) || op === (RegOp.LOADKX as number) || op === (RegOp.NEWTABLE as number) || op === (RegOp.SETLIST as number) || op === (RegOp.SELF as number) || op === (RegOp.CONCAT as number) || op === (RegOp.JMP as number) || op === (RegOp.TEST as number) || op === (RegOp.TESTSET as number) || op === (RegOp.FUSED_TEST_JMP as number) || op === (RegOp.FUSED_TESTSET_JMP as number) || op === (RegOp.TAILCALL as number) || op === (RegOp.PCALL as number) || op === (RegOp.XPCALL as number) || op === (RegOp.FORPREP as number) || op === (RegOp.FORLOOP as number) || op === SYN.FORLOOP1 || op === (RegOp.TFORLOOP as number) || op === (RegOp.ITERPREP as number) || op === (RegOp.VARARG as number) || op === (RegOp.DOT3 as number) || op === (RegOp.SDF_R as number) || op === SYN.SQRT2 || op === SYN.SQRT3) return body
  return variant === 1 ? `do ${body} end` : `if true then ${body} end`
}

function leafRuntime(ctx: Ctx, protos: ProtoPlan[]): string[] {
  const ops: number[] = [
    RegOp.LOADK, RegOp.MOVE, RegOp.ADD, RegOp.SUB, RegOp.MUL, RegOp.DIV,
    RegOp.MOD, RegOp.POW, RegOp.IDIV, RegOp.UNM, RegOp.GETUPVAL,
    RegOp.SETUPVAL, SYN.RET0, SYN.RET1, SYN.RETN, RegOp.VARARG,
  ]
  const rng = makeRng(ctx.seed).fork('leaf-vm')
  const slots = rng.shuffle(ops.map((_, i) => i + 1))
  const slot = new Map(ops.map((op, i) => [op, slots[i]!]))
  const mul = 33 + 2 * rng.int(40)
  const init = rng.int(1000000) + 1
  const plans: string[] = []
  if (ctx.level !== 'debug') for (const p of protos) {
    if (p.nParams > 4 || p.raw.length < 8 || p.raw.length > 64) continue
    const mask = 1 + rng.fork(`opcode-mask:${p.id}`).int(ops.length - 1)
    const data: number[] = []
    let valid = true
    for (let i = 0; i < p.raw.length; i += 4) {
      const op = p.raw[i]!, s = slot.get(op)
      const ret = op === SYN.RET0 || op === SYN.RET1 || op === SYN.RETN
      const forward = p.isVararg && p.raw.length === 8 && p.raw[0] === RegOp.VARARG &&
        p.raw[2] === 0 && p.raw[4] === SYN.RETN && p.raw[1] === p.raw[5] && p.raw[6] === 0
      if (s === undefined || (ret && i !== p.raw.length - 4) || (op === SYN.RETN && !forward && (p.raw[i + 2]! < 2 || p.raw[i + 2]! > 5)) ||
        (op === RegOp.VARARG && (!p.isVararg || (!forward && (p.raw[i + 2]! < 2 || p.raw[i + 2]! > 5))))) { valid = false; break }
      data.push((s - 1 + mask) % ops.length + 1, p.raw[i + 1]!, p.raw[i + 2]!, p.raw[i + 3]!)
    }
    if (!valid || ![SYN.RET0, SYN.RET1, SYN.RETN].includes(p.raw[p.raw.length - 4]!)) continue
    const encoded = encodeCodeString(data)
    if (!encoded) continue
    let hash = init + mask
    for (const x of data) hash = (hash * mul + x) % 2147483647
    plans.push(`[${p.id}]={${encoded},${emitNumber(hash, rng.fork(`hash:${p.id}`))},${p.regBase ?? 0},${p.nParams},nil,nil,${emitNumber(mask, rng.fork(`mask:${p.id}`))}}`)
  }
  if (plans.length === 0) return ['local _leafP={};local _leafK={};local _leafN={};local _lrun']
  const bodies = [
    'r[a+1]=K[b+1]', 'r[a+1]=r[b+1]',
    ...['+', '-', '*', '/', '%', '^', '//'].map(op => `local x,y;if b>=${ctx.rkOffset} then x=K[b-${ctx.rkOffset - 1}] else x=r[b+1] end;if c>=${ctx.rkOffset} then y=K[c-${ctx.rkOffset - 1}] else y=r[c+1] end;r[a+1]=x${op === '//' && ctx.params.lua51 ? '' : op}y`),
    'r[a+1]=-r[b+1]',
    'local u=U[b+1];if u[2] then r[a+1]=u[1][u[2]] else r[a+1]=u[1] end',
    'local u=U[b+1];if u[2] then u[1][u[2]]=r[a+1] else u[1]=r[a+1] end',
    'return', 'return r[a+1]', `return ${ctx.names.unpack}(r,a+1,a+b-1)`,
    'local v1,v2,v3,v4=select(n+1,...);r[a+1]=v1;if b>2 then r[a+2]=v2 end;if b>3 then r[a+3]=v3 end;if b>4 then r[a+4]=v4 end',
  ]
  if (ctx.params.lua51) bodies[8] = 'local x,y;if b>=' + ctx.rkOffset + ' then x=K[b-' + (ctx.rkOffset - 1) + '] else x=r[b+1] end;if c>=' + ctx.rkOffset + ' then y=K[c-' + (ctx.rkOffset - 1) + '] else y=r[c+1] end;r[a+1]=math.floor(x/y)'
  const dispatch = rng.shuffle(ops.map((_, i) => i)).map((i, j) =>
    `${j === 0 ? 'if' : 'elseif'} op==${slots[i]} then ${bodies[i]}`).join(' ')
  const operand = (name: string, v: string): string =>
    `if ${v}>=${ctx.rkOffset} then ${name}=K[${v}-${ctx.rkOffset - 1}] elseif ${v}==base then ${name}=v1 elseif ${v}==base+1 then ${name}=v2 elseif ${v}==base+2 then ${name}=v3 else ${name}=v4 end`
  const upOperand = (name: string, v: string): string => `if ${v}==g then ${name}=z else ${operand(name, v)} end`
  const binary = ['+', '-', '*', '/', '%', '^', ctx.params.lua51 ? null : '//'].map((op, i) => {
    const result = op ? `x${op}y` : 'math.floor(x/y)'
    const expression = (x: string, y: string): string => op ? `${x}${op}${y}` : `math.floor(${x}/${y})`
    const plain = `function(K,U,...) local v1,v2,v3,v4=...;local x,y;${operand('x', 'b')};${operand('y', 'c')};return ${result} end`
    const up = `function(K,U,...) local u=U[up+1];local z;if u[2] then z=u[1][u[2]] else z=u[1] end;local v1,v2,v3,v4=...;local x,y;${upOperand('x', 'b')};${upOperand('y', 'c')};local result=${result};if u[2] then u[1][u[2]]=result else u[1]=result end;return result end`
    const update = (x: string, y: string): string =>
      `function(K,U,v1) local u=U[up+1];local z;if u[2] then z=u[1][u[2]] else z=u[1] end;local result=${expression(x, y)};if u[2] then u[1][u[2]]=result else u[1]=result end;return result end`
    const constant = (v: string): string => `K[${v}-${ctx.rkOffset - 1}]`
    const direct = `if b==base and c==base+1 then return function(K,U,v1,v2) return ${expression('v1', 'v2')} end elseif b==base and c>=${ctx.rkOffset} then return function(K,U,v1) return ${expression('v1', constant('c'))} end elseif c==base and b>=${ctx.rkOffset} then return function(K,U,v1) return ${expression(constant('b'), 'v1')} end end`
    const directUp = `if b==g and c==base then return ${update('z', 'v1')} elseif c==g and b==base then return ${update('v1', 'z')} end`
    return `[${slots[i + 2]}]=function(b,c,base,g,up) if up then ${directUp};return ${up} else ${direct};return ${plain} end end`
  }).join(',')
  const fast = `local _lops={${binary}};local function _lup(code,base,n) if (#code~=16 and #code~=20) or code[1]~=${slots[10]} or code[9]~=${slots[11]} or code[6]~=code[10] or code[3]~=code[11] or code[#code-3]~=${slots[13]} then return nil end;local g,up=code[2],code[3];if #code==16 then if code[14]~=code[6] then return nil end else if code[13]~=${slots[10]} or code[15]~=up or code[18]~=code[14] then return nil end end;local f=_lops[code[5]];local b,c=code[7],code[8];if not f or (b~=g and b<${ctx.rkOffset} and (b<base or b>=base+n)) or (c~=g and c<${ctx.rkOffset} and (c<base or c>=base+n)) then return nil end;return f(b,c,base,g,up) end;local function _lmake(code,base,n) if #code==8 and code[1]==${slots[15]} and code[3]==0 and code[5]==${slots[14]} and code[2]==code[6] and code[7]==0 then return function(K,U,...) return select(n+1,...) end end;local u=_lup(code,base,n);if u then return u end;if #code~=8 or code[5]~=${slots[13]} or code[2]~=code[6] then return nil end;local f=_lops[code[1]];local b,c=code[3],code[4];if not f or (b<${ctx.rkOffset} and (b<base or b>=base+n)) or (c<${ctx.rkOffset} and (c<base or c>=base+n)) then return nil end;return f(b,c,base) end`
  return [
    `local _leafP={${rng.shuffle(plans).join(',')}};local _leafK={};local _leafN={}`,
    fast,
    `local function _lrun(id,U,...) if POISON.n~=0 then error("integrity",0) end;local p=_leafP[id];local code=p[5];if not code then code=${ctx.names.codeDec}(p[1]);local h=${init}+p[7];for i=1,#code do h=(h*${mul}+code[i])%2147483647 end;if h~=p[2] then error("integrity",0) end;for i=1,#code,4 do code[i]=(code[i]-1-p[7])%${ops.length}+1 end;p[5]=code;p[6]=_lmake(code,p[3],p[4]) end;local K=_leafK[id];if p[6] then return p[6](K,U,...) end;local r={};local base=p[3];local n=p[4];if n>0 then local a,b,c,d=...;r[base+1]=a;if n>1 then r[base+2]=b end;if n>2 then r[base+3]=c end;if n>3 then r[base+4]=d end end;for i=1,#code,4 do local op,a,b,c=code[i],code[i+1],code[i+2],code[i+3];${dispatch} else error("integrity",0) end end end`,
  ]
}

function buildHandlers(ctx: Ctx, enc: number[], enc2: number[], enc3: number[], protos: ProtoPlan[]): string {
  const n = ctx.names
  const lines: string[] = [`local ${n.H}={}`, `local ${n.H}_d={}`]
  lines.push(...leafRuntime(ctx, protos))
  const closeupval = RegOp.CLOSEUPVAL as number
  const body0 = emitOp(closeupval, ctx)
  const body1 = `do local _SA=st.A;${body0.split('st.A').join('_SA')} end`
  lines.push(`${n.H}[_e1[${closeupval}+1]]=function(st) ${body0} end`)
  lines.push(`${n.H}_d[_e1[${closeupval}+1]]=function(st) ${body1} end`)
  lines.push(`${n.H}[_e2[${closeupval}+1]]=function(st) ${body1} end`)
  lines.push(`${n.H}_d[_e2[${closeupval}+1]]=function(st) ${body0} end`)
  if (ctx.level === 'max') {
    lines.push(`${n.H}[_e3[${closeupval}+1]]=function(st) ${body0} end`)
    lines.push(`${n.H}_d[_e3[${closeupval}+1]]=function(st) ${body1} end`)
  }
  const fakeKeys = makeRng(ctx.seed).fork('fakehandlers').shuffle(Array.from({ length: 24 }, (_, i) => OP_COUNT * 3 + i + 1)).slice(0, 6)
  for (const key of fakeKeys) lines.push(`${n.H}[${key}]=function(st) local _x=st.R[st.A+1];if _x then _x=st.R[st.B+1] end end`)
  const fakeKeys2 = makeRng(ctx.seed).fork('fakehandlers2').shuffle(Array.from({ length: 24 }, (_, i) => OP_COUNT * 3 + i + 1)).slice(0, 6)
  for (const key of fakeKeys2) lines.push(`${n.H}_d[${key}]=function(st) local _x=st.R[st.B+1];if _x then _x=st.R[st.A+1] end end`)
  return lines.join('\n')
}

interface ProtoPlan {
  id: number
  raw: number[]
  code: number[]
  K: Constant[]
  P: ProtoPlan[]
  U: [number, number][]
  nParams: number
  maxRegs: number
  isVararg: boolean
  bk: number[]
  superblocks: Map<number, number>
  decoy?: boolean
  regBase?: number
}

const SPLIT_ALLOWED = new Set<number>([
  RegOp.MOVE as number, RegOp.LOADK as number, RegOp.LOADBOOL as number,
  RegOp.ADD as number, RegOp.SUB as number, RegOp.MUL as number, RegOp.DIV as number,
  RegOp.MOD as number, RegOp.POW as number, RegOp.IDIV as number, RegOp.UNM as number,
  RegOp.NOT as number, RegOp.LEN as number, RegOp.GETTABLE as number, RegOp.SETTABLE as number,
  RegOp.GETGLOBAL as number, RegOp.SETGLOBAL as number, RegOp.GETUPVAL as number, RegOp.SETUPVAL as number,
  RegOp.NEWTABLE as number, RegOp.EQ as number, RegOp.LT as number, RegOp.LE as number,
  RegOp.TEST as number, RegOp.JMP as number, RegOp.LOADK_IDX as number, RegOp.RETURN as number,
])

function trySplitRaw(raw: number[], chunk: RegBytecodeChunk, rkOffset: number, regBase = 0): { at: number; contRaw: number[]; contU: Array<[number, number]>; contMaxRegs: number } | null {
  const nSlots = Math.floor(raw.length / 4)
  if (typeof process !== 'undefined' && process.env?.VM2_SPLIT_DIAG) console.error(`trySplit nSlots=${nSlots} maxRegs=${chunk.maxRegs}`)
  if (nSlots < 24) return null
  const targets = jumpTargets(raw)
  const jumpOps = new Set<number>([RegOp.JMP as number, RegOp.FORPREP as number, RegOp.FORLOOP as number, SYN.FORLOOP1, RegOp.FUSED_TEST_JMP as number, RegOp.FUSED_EQ_JMP as number, RegOp.FUSED_LT_JMP as number, RegOp.FUSED_LE_JMP as number, RegOp.FUSED_TESTSET_JMP as number])
  const crosses = (kb: number): boolean => {
    for (let p = 0; p < raw.length; p += 4) {
      const op = raw[p]!
      if (FUSED_JMP_OPS.has(op)) {
        const t = p + 8 + (raw[p + 6] ?? 0) * 4
        if ((p < kb && t >= kb) || (p >= kb && t < kb)) return true
      } else if (jumpOps.has(op)) {
        const t = p + 4 + (raw[p + 2] ?? 0) * 4
        if ((p < kb && t >= kb) || (p >= kb && t < kb)) return true
      }
    }
    return false
  }
  const diag = typeof process !== 'undefined' && process.env?.VM2_SPLIT_DIAG ? { target: 0, prev: 0, extra: 0, cross: 0, ineligible: 0, live: 0 } : null
  for (let k = nSlots - 1; k >= 8; k--) {
    if (nSlots - k < 6) continue
    const kb = k * 4
    void targets
    const prevOp = raw[kb - 4]!
    if (prevOp === (RegOp.DOT3 as number) || prevOp === (RegOp.SDF_R as number) || prevOp === (RegOp.LOADKX as number) || FUSED_JMP_OPS.has(prevOp)) { if (diag) diag.prev++; continue }
    if (raw[kb] === (RegOp.EXTRAARG as number)) { if (diag) diag.extra++; continue }
    if (crosses(kb)) { if (diag) diag.cross++; continue }
    let eligible = true
    for (let p = kb; p < raw.length && eligible; p += 4) {
      const op = raw[p]!
      const isFixedCall = (op === (RegOp.CALL1 as number) && raw[p + 2] === 1) || (op === (RegOp.CALL2 as number) && raw[p + 2] === 2) || (op === (RegOp.CALL3 as number) && raw[p + 2] === 3) || (op === SYN.CALL1 && raw[p + 2] === 1) || (op === SYN.CALL2 && raw[p + 2] === 2) || (op === SYN.CALL3 && raw[p + 2] === 3)
      const isSynRet = op === SYN.RET0 || op === SYN.RET1 || op === SYN.RETN
      if (!SPLIT_ALLOWED.has(op) && !isFixedCall && !isSynRet) { eligible = false; break }
      if (isFixedCall && raw[p + 3] === 0) eligible = false
      if (op === (RegOp.LOADBOOL as number) && raw[p + 3] !== 0) eligible = false
      if (op === (RegOp.RETURN as number) && raw[p + 2] === 0) eligible = false
      if (op === SYN.RETN && raw[p + 2] === 0) eligible = false
    }
    if (!eligible) { if (diag) diag.ineligible++; continue }
    if (diag && k === nSlots - 1) console.error(`split candidate ok k=${k} prevOp=${prevOp}`)
    const live = new Set<number>()
    const written = new Set<number>()
    const operandAt = (p: number, letter: string): number => letter === 'A' ? raw[p + 1]! : letter === 'B' ? raw[p + 2]! : raw[p + 3]!
    const markReads = (p: number): void => {
      const op = raw[p]!
      if (op === (RegOp.CALL1 as number) || op === (RegOp.CALL2 as number) || op === (RegOp.CALL3 as number) || op === SYN.CALL1 || op === SYN.CALL2 || op === SYN.CALL3) {
        const a = raw[p + 1]!
        const b = raw[p + 2]!
        for (let r = a; r < a + b; r++) if (!written.has(r)) live.add(r)
        return
      }
      if (op === SYN.RET0) return
      if (op === SYN.RET1) {
        const a = raw[p + 1]!
        if (!written.has(a)) live.add(a)
        return
      }
      if (op === (RegOp.RETURN as number) || op === SYN.RETN) {
        const a = raw[p + 1]!
        const b = raw[p + 2]!
        for (let r = a; r < a + b - 1; r++) if (!written.has(r)) live.add(r)
        return
      }
      const contract = regInstructionContract(op as RegOp)
      const kinds: Record<string, string> = { A: contract.a, B: contract.b, C: contract.c }
      for (const letter of ['A', 'B', 'C']) {
        const kind = kinds[letter]!
        if (kind !== 'register' && kind !== 'register-or-constant') continue
        if (!contract.reads.some(r => r === letter || r.startsWith(letter + '+') || r.startsWith(letter + '-'))) continue
        const v = operandAt(p, letter)
        if (v < rkOffset && !written.has(v)) live.add(v)
      }
    }
    for (let p = kb; p < raw.length; p += 4) {
      markReads(p)
      const op = raw[p]!
      if (op === (RegOp.CALL1 as number) || op === (RegOp.CALL2 as number) || op === (RegOp.CALL3 as number) || op === SYN.CALL1 || op === SYN.CALL2 || op === SYN.CALL3) {
        const a = raw[p + 1]!
        const c = raw[p + 3]!
        for (let r = a; r < a + Math.max(0, c - 1); r++) written.add(r)
        continue
      }
      if (op >= REG_OPCODE_COUNT) continue
      const contract = regInstructionContract(op as RegOp)
      if ((contract.a === 'register' || contract.a === 'register-or-constant') && contract.writes.includes('A')) written.add(raw[p + 1]!)
    }
    if (live.size > 32) { if (diag) diag.live++; continue }
    const liveRegs = [...live].sort((x, y) => x - y)
    const upOf = new Map(liveRegs.map((r, i) => [r, i]))
    let nextTemp = (chunk.maxRegs ?? 0) + regBase
    const contRaw: number[] = []
    for (let p = kb; p < raw.length; p += 4) {
      const op = raw[p]!
      const a0 = raw[p + 1]!, b0 = raw[p + 2]!, c0 = raw[p + 3]!
      if (op === SYN.RET0) {
        contRaw.push(op, a0, b0, c0)
        continue
      }
      if (op === (RegOp.RETURN as number) || op === SYN.RETN || op === SYN.RET1) {
        const retCount = op === SYN.RET1 ? 2 : b0
        let base = a0
        let needsCopy = false
        for (let r = a0; r < a0 + retCount - 1; r++) if (upOf.has(r)) { needsCopy = true; break }
        if (needsCopy) {
          base = nextTemp
          nextTemp += retCount - 1
          for (let r = a0; r < a0 + retCount - 1; r++) {
            const dest = base + (r - a0)
            if (upOf.has(r)) contRaw.push(RegOp.GETUPVAL as number, dest, upOf.get(r)!, 0)
            else if (dest !== r) contRaw.push(RegOp.MOVE as number, dest, r, 0)
          }
        }
        contRaw.push(op, base, b0, c0)
        continue
      }
      if (op === (RegOp.CALL1 as number) || op === (RegOp.CALL2 as number) || op === (RegOp.CALL3 as number) || op === SYN.CALL1 || op === SYN.CALL2 || op === SYN.CALL3) {
        let anyLiveRead = false
        for (let r = a0; r < a0 + b0; r++) if (upOf.has(r)) { anyLiveRead = true; break }
        let base = a0
        if (anyLiveRead) {
          base = nextTemp
          nextTemp += b0
          for (let j = 0; j < b0; j++) {
            const r = a0 + j
            if (upOf.has(r)) contRaw.push(RegOp.GETUPVAL as number, base + j, upOf.get(r)!, 0)
            else contRaw.push(RegOp.MOVE as number, base + j, r, 0)
          }
        }
        contRaw.push(op, base, b0, c0)
        for (let j = 0; j < Math.max(0, c0 - 1); j++) {
          const r = a0 + j
          if (upOf.has(r)) contRaw.push(RegOp.SETUPVAL as number, base + j, upOf.get(r)!, 0)
        }
        continue
      }
      const contract = regInstructionContract(op as RegOp)
      const kinds: Record<string, string> = { A: contract.a, B: contract.b, C: contract.c }
      const vals: Record<string, number> = { A: a0, B: b0, C: c0 }
      const readTemps = new Map<number, number>()
      for (const letter of ['A', 'B', 'C']) {
        const kind = kinds[letter]!
        if (kind !== 'register' && kind !== 'register-or-constant') continue
        if (!contract.reads.some(r => r === letter || r.startsWith(letter + '+') || r.startsWith(letter + '-'))) continue
        const v = vals[letter]!
        if (v >= rkOffset || !upOf.has(v)) continue
        let t = readTemps.get(v)
        if (t === undefined) {
          t = nextTemp++
          readTemps.set(v, t)
          contRaw.push(RegOp.GETUPVAL as number, t, upOf.get(v)!, 0)
        }
        vals[letter] = t
      }
      let destTemp = -1
      if ((contract.a === 'register' || contract.a === 'register-or-constant') && contract.writes.includes('A') && upOf.has(a0)) {
        destTemp = nextTemp++
        vals.A = destTemp
      }
      if (contract.b === 'upvalue') vals.B = b0 + liveRegs.length
      contRaw.push(op, vals.A!, vals.B!, vals.C!)
      if (destTemp >= 0) contRaw.push(RegOp.SETUPVAL as number, destTemp, upOf.get(a0)!, 0)
    }
    const contU: Array<[number, number]> = liveRegs.map(r => [1, r + regBase] as [number, number])
    for (const u of chunk.upvalues ?? []) contU.push([u[0], u[1]])
    if (typeof process !== 'undefined' && process.env?.VM2_SPLIT_DIAG) console.error(`split at ${k}/${nSlots} live=${liveRegs.length} contSlots=${contRaw.length / 4}`)
    return { at: k, contRaw, contU, contMaxRegs: nextTemp }
  }
  if (diag) console.error(`split rejected nSlots=${nSlots} ${JSON.stringify(diag)}`)
  return null
}

const INLINE_BETWEEN_ALLOWED = new Set<number>([
  RegOp.MOVE as number, RegOp.LOADK as number, RegOp.LOADBOOL as number, RegOp.LOADNIL as number,
  RegOp.ADD as number, RegOp.SUB as number, RegOp.MUL as number, RegOp.DIV as number,
  RegOp.MOD as number, RegOp.POW as number, RegOp.IDIV as number, RegOp.UNM as number,
  RegOp.NOT as number, RegOp.LEN as number, RegOp.GETTABLE as number, RegOp.GETGLOBAL as number,
  RegOp.GETUPVAL as number, RegOp.NEWTABLE as number, RegOp.LOADK_IDX as number,
])

function tryInlineCallSites(rawIn: number[], childPlans: ProtoPlan[], rkOffset: number, parentMaxRegsIn: number, parentK: Constant[]): { raw: number[]; parentMaxRegs: number; inlined: number; mergedK: Constant[] } {
  let raw = rawIn.slice()
  let parentMaxRegs = parentMaxRegsIn
  let inlined = 0
  const mergedK = parentK.slice()
  const isCallOp = (op: number): number => {
    if (op === (RegOp.CALL1 as number) || op === SYN.CALL1) return 1
    if (op === (RegOp.CALL2 as number) || op === SYN.CALL2) return 2
    if (op === (RegOp.CALL3 as number) || op === SYN.CALL3) return 3
    return 0
  }
  const eligibleChild = (child: ProtoPlan): boolean => {
    if ((child.regBase ?? 0) > 0) return false
    if (child.P.length > 0 || child.U.length > 0 || child.isVararg || child.nParams > 2 || child.maxRegs > 16) return false
    for (let i = 0; i < child.raw.length; i += 4) {
      const op = child.raw[i]!
      if (op === SYN.RET0 || op === SYN.RET1) continue
      if (op === SYN.RETN || op === (RegOp.RETURN as number)) {
        if (child.raw[i + 2] === 0) return false
        continue
      }
      if (isCallOp(op) > 0) {
        if (child.raw[i + 3] === 0) return false
        continue
      }
      if (!SPLIT_ALLOWED.has(op)) return false
    }
    return true
  }
  for (let callPos = raw.length - 4; callPos >= 0; callPos -= 4) {
    const op = raw[callPos]!
    let bCount = isCallOp(op)
    if (bCount === 0) {
      if (op !== (RegOp.CALL as number)) continue
      bCount = raw[callPos + 2]!
      if (bCount < 1 || bCount > 3) continue
    } else if (raw[callPos + 2] !== bCount) {
      continue
    }
    const base = raw[callPos + 1]!
    const cResults = raw[callPos + 3]!
    if (cResults === 0) continue
    let closurePos = -1
    let childIdx = -1
    let blocked = false
    for (let p = callPos - 4; p >= Math.max(0, callPos - 64); p -= 4) {
      const pop = raw[p]!
      if (pop === (RegOp.CLOSURE as number) && raw[p + 1] === base) {
        closurePos = p
        childIdx = raw[p + 2]!
        break
      }
      const betweenCall = pop === (RegOp.CALL1 as number) || pop === (RegOp.CALL2 as number) || pop === (RegOp.CALL3 as number) || pop === SYN.CALL1 || pop === SYN.CALL2 || pop === SYN.CALL3 || pop === SYN.CALLN || pop === (RegOp.CALL as number)
      if (betweenCall) {
        const bc = raw[p + 3]!
        const bb = raw[p + 2]!
        if (bc === 0 || bb === 0) { blocked = true; break }
        const ba = raw[p + 1]!
        for (let r = ba; r < ba + bb; r++) if (r === base) { blocked = true; break }
        if (!blocked) for (let r = ba; r < ba + Math.max(0, bc - 1); r++) if (r === base) { blocked = true; break }
        if (blocked) break
        continue
      }
      if (pop === (RegOp.JMP as number) || pop === (RegOp.FORPREP as number) || pop === (RegOp.FORLOOP as number) || pop === SYN.FORLOOP1 || pop === (RegOp.TFORLOOP as number) || pop === (RegOp.EQ as number) || pop === (RegOp.LT as number) || pop === (RegOp.LE as number) || pop === (RegOp.TEST as number) || pop === (RegOp.TESTSET as number) || pop === (RegOp.RETURN as number) || pop === SYN.RET0 || pop === SYN.RET1 || pop === SYN.RETN || pop === (RegOp.TAILCALL as number) || pop === (RegOp.CLOSEUPVAL as number) || pop === (RegOp.ITERPREP as number) || FUSED_JMP_OPS.has(pop)) { blocked = true; break }
      if (!INLINE_BETWEEN_ALLOWED.has(pop) && pop !== (RegOp.DOT3 as number) && pop !== (RegOp.SDF_R as number)) { blocked = true; break }
      let contract: ReturnType<typeof regInstructionContract> | null = null
      try { contract = regInstructionContract(pop as RegOp) } catch { blocked = true; break }
      const kinds: Record<string, string> = { A: contract.a, B: contract.b, C: contract.c }
      const vals: Record<string, number> = { A: raw[p + 1]!, B: raw[p + 2]!, C: raw[p + 3]! }
      for (const letter of ['A', 'B', 'C']) {
        const kind = kinds[letter]!
        if (kind !== 'register' && kind !== 'register-or-constant') continue
        if (vals[letter] !== base) continue
        const isRead = contract.reads.some(r => r === letter || r.startsWith(letter + '+') || r.startsWith(letter + '-'))
        const isWrite = letter === 'A' && contract.writes.includes('A')
        if (isRead || isWrite) { blocked = true; break }
      }
      if (blocked) break
    }
    if (blocked || closurePos < 0) continue
    const child = childPlans[childIdx]
    if (!child || !eligibleChild(child)) continue
    const frameBase = parentMaxRegs
    parentMaxRegs += Math.max(1, child.maxRegs)
    const constMap = new Map<number, number>()
    for (let ci = 0; ci < child.K.length; ci++) {
      let mi = mergedK.indexOf(child.K[ci]!)
      if (mi < 0) { mi = mergedK.length; mergedK.push(child.K[ci]!) }
      constMap.set(ci, mi)
    }
    const seg: number[] = []
    const argMoves = Math.min(bCount - 1, child.nParams)
    for (let j = 0; j < argMoves; j++) seg.push(RegOp.MOVE as number, frameBase + j, base + 1 + j, 0)
    const jmpHoles: number[] = []
    for (let i = 0; i < child.raw.length; i += 4) {
      const cop = child.raw[i]!
      const ca = child.raw[i + 1]!, cb = child.raw[i + 2]!, cc = child.raw[i + 3]!
      if (cop === SYN.RET0) {
        jmpHoles.push(seg.length / 4)
        seg.push(RegOp.JMP as number, 0, 0, 0)
        continue
      }
      if (cop === (RegOp.RETURN as number) || cop === SYN.RETN || cop === SYN.RET1) {
        const count = cop === SYN.RET1 ? 1 : cb - 1
        for (let j = 0; j < count; j++) {
          const src = frameBase + ca + j
          if (src !== base + j) seg.push(RegOp.MOVE as number, base + j, src, 0)
        }
        jmpHoles.push(seg.length / 4)
        seg.push(RegOp.JMP as number, 0, 0, 0)
        continue
      }
      const out = [cop, ca, cb, cc]
      if (isCallOp(cop) > 0 || cop === (RegOp.CALL as number)) {
        out[1] = ca + frameBase
      } else {
        const contract = regInstructionContract(cop as RegOp)
        const kinds: Record<string, string> = { A: contract.a, B: contract.b, C: contract.c }
        const vals: Record<string, number> = { A: ca, B: cb, C: cc }
        for (const letter of ['A', 'B', 'C']) {
          const kind = kinds[letter]!
          const v = vals[letter]!
          if (kind === 'constant') {
            const mapped = constMap.get(v)
            if (mapped !== undefined) vals[letter] = mapped
          } else if (kind === 'register-or-constant' && v >= rkOffset) {
            const mapped = constMap.get(v - rkOffset)
            if (mapped !== undefined) vals[letter] = rkOffset + mapped
          } else if ((kind === 'register' || kind === 'register-or-constant') && v < rkOffset) {
            vals[letter] = v + frameBase
          }
        }
        out[1] = vals.A!
        out[2] = vals.B!
        out[3] = vals.C!
      }
      seg.push(out[0]!, out[1]!, out[2]!, out[3]!)
    }
    const segSlots = seg.length / 4
    for (const hole of jmpHoles) seg[hole * 4 + 2] = segSlots - hole - 1
    raw[closurePos] = RegOp.NOP as number
    raw[closurePos + 1] = 0
    raw[closurePos + 2] = 0
    raw[closurePos + 3] = 0
    raw.splice(callPos, 4, ...seg)
    const delta = segSlots - 1
    if (delta !== 0) {
      for (let p = 0; p < raw.length; p += 4) {
        const jop = raw[p]!
        if (FUSED_JMP_OPS.has(jop)) {
          const t = p + 8 + (raw[p + 6] ?? 0) * 4
          if (p < callPos && t > callPos) raw[p + 6] = raw[p + 6]! + delta
        } else if (jop === (RegOp.JMP as number) || jop === (RegOp.FORPREP as number) || jop === (RegOp.FORLOOP as number) || jop === SYN.FORLOOP1) {
          const t = p + 4 + (raw[p + 2] ?? 0) * 4
          if (p < callPos && t > callPos) raw[p + 2] = raw[p + 2]! + delta
        }
      }
    }
    inlined++
    if (typeof process !== 'undefined' && process.env?.VM2_MERGE_DIAG) console.error(`inlined child ${childIdx} at ${callPos} segSlots=${segSlots} seg=${JSON.stringify(seg)} frameBase=${frameBase} base=${base}`)
  }
  return { raw, parentMaxRegs, inlined, mergedK }
}

const LAYOUT_PERMS: number[][] = []
for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) for (let c = 0; c < 4; c++) for (let o = 0; o < 4; o++) if (a !== b && a !== c && a !== o && b !== c && b !== o && c !== o) LAYOUT_PERMS.push([a, b, c, o])

function layoutMul(seed: number): number {
  return 2 * (8 + makeRng(seed).fork('laymul').int(56)) + 1
}

function layoutOff(seed: number): number {
  return makeRng(seed).fork('layoff').int(100000)
}

function layoutForPid(ctx: Ctx, pid: number): number[] {
  if (!ctx.params.shuffle || ctx.level === 'debug') return [1, 2, 3, 0]
  const id = (((pid * layoutMul(ctx.seed)) + layoutOff(ctx.seed)) % 24 + 24) % 24
  return LAYOUT_PERMS[id]!
}

function planProto(chunk: RegBytecodeChunk, ctx: Ctx, enc: number[], enc2: number[], enc3: number[], rng: Rng, ids: { next: number; first?: number }, forLoop1 = true, parentBase = 0): ProtoPlan {
  const id = ids.next++
  if (ids.first === undefined) ids.first = id
  let raw = fuseBytecode(remapRK(specialize(chunk.code, chunk.K, forLoop1), ctx.rkOffset), ctx)
  const bk: number[] = []
  for (let i = 0; i < Math.ceil(raw.length / 64); i++) bk.push(1 + rng.int(0xFFFE))
  const regBase = raw.every((v, i) => i % 4 !== 0 || OPERAND_KINDS[v] !== undefined) ? makeRng(ctx.seed).fork(`rbase:${id}`).int(16) : 0
  const childPlans = (chunk.protos ?? []).map(p => planProto(p, ctx, enc, enc2, enc3, rng, ids, forLoop1, regBase))
  let parentMaxRegs = chunk.maxRegs ?? 0
  let parentK: Constant[] = chunk.K
  const merged = tryInlineCallSites(raw, childPlans, ctx.rkOffset, parentMaxRegs, chunk.K)
  raw = merged.raw
  parentMaxRegs = merged.parentMaxRegs
  parentK = merged.mergedK
  let contPlan: ProtoPlan | null = null
  const split = trySplitRaw(raw, chunk, ctx.rkOffset, regBase)
  if (split) {
    const contBk: number[] = []
    for (let i = 0; i < Math.ceil(split.contRaw.length / 64); i++) contBk.push(1 + rng.int(0xFFFE))
    const contId = ids.next++
    const contBase = split.contRaw.every((v, i) => i % 4 !== 0 || OPERAND_KINDS[v] !== undefined) ? contId % 16 : 0
    const contRaw = contBase > 0 ? shiftRegisters(split.contRaw, contBase, ctx.rkOffset) : split.contRaw
    contPlan = { id: contId, raw: contRaw, code: contRaw.slice(), K: parentK, P: [], U: split.contU, nParams: 0, maxRegs: split.contMaxRegs, isVararg: false, bk: contBk, superblocks: new Map(), regBase: contBase }
    const contIdx = childPlans.length
    childPlans.push(contPlan)
    const tempReg = parentMaxRegs
    raw = raw.slice(0, split.at * 4).concat([RegOp.CLOSURE as number, tempReg, contIdx, 0, RegOp.CALL1 as number, tempReg, 1, 0, SYN.RETN, tempReg, 0, 0])
    parentMaxRegs = tempReg + 1
  }
  let verifierPlan: ProtoPlan | null = null
  if (ids.first === id && ctx.level !== 'debug' && ctx.verifier) {
    verifierPlan = planProto(ctx.verifier, ctx, enc, enc2, enc3, rng, ids, true, 0)
    childPlans.push(verifierPlan)
  }
  const shuffledChildren = rng.shuffle(childPlans.slice())
  const decoyCount = childPlans.length >= 4 ? rng.int(3) : 0
  for (let d = 0; d < decoyCount; d++) {
    const decoyOps = [RegOp.MOVE, RegOp.NEWTABLE, RegOp.LOADNIL]
    const decoyLen = 3 + rng.int(5)
    const decoyRaw: number[] = [RegOp.NEWTABLE as number, 0, 0, 0]
    for (let j = 0; j < decoyLen; j++) {
      const op = decoyOps[rng.int(decoyOps.length)]!
      const a = rng.int(6)
      decoyRaw.push(op as number, a, 0, 0)
    }
    decoyRaw.push(RegOp.RETURN as number, 0, 1, 0)
    const decoyId = ids.next++
    const decoyBk = [1 + rng.int(0xFFFE)]
    const decoyCode = encodeCode(decoyRaw, enc, enc2, enc3, layoutForPid(ctx, decoyId), rng.int(3), decoyBk, ctx.params.fold, ctx.level === 'max' ? 3 : 2, ctx.foldMul, ctx.foldAdd)
    const decoy: ProtoPlan = { id: decoyId, raw: decoyRaw, code: decoyCode, K: [], P: [], U: [], nParams: 0, maxRegs: 8, isVararg: false, bk: decoyBk, superblocks: new Map() }
    shuffledChildren.splice(rng.int(shuffledChildren.length + 1), 0, decoy)
  }
  const finalIndex = new Map<ProtoPlan, number>()
  shuffledChildren.forEach((p, idx) => finalIndex.set(p, idx))
  for (let i = 0; i < raw.length; i += 4) {
    if (raw[i] === (RegOp.CLOSURE as number)) {
      const target = childPlans[raw[i + 2]!]
      if (target) raw[i + 2] = finalIndex.get(target)!
    }
  }
  if (contPlan) {
    for (let i = 0; i < contPlan.raw.length; i += 4) {
      if (contPlan.raw[i] === (RegOp.CLOSURE as number)) {
        const target = childPlans[contPlan.raw[i + 2]!]
        if (target) contPlan.raw[i + 2] = finalIndex.get(target)!
      }
    }
  }
  if (parentK.length > 0) {
    const kRng = rng.fork(`kperm:${id}`)
    const kOrder = kRng.shuffle(parentK.map((_, i) => i))
    const kSlot: number[] = new Array(parentK.length)
    kOrder.forEach((orig, pos) => { kSlot[orig] = pos })
    raw = remapConstantRefs(raw, kSlot, ctx.rkOffset)
    parentK = kOrder.map(orig => parentK[orig]!)
  }
  if (verifierPlan !== null) {
    const verifierIndex = finalIndex.get(verifierPlan)!
    const callBase = parentMaxRegs
    const argBase = callBase + RESERVED_ARG_OFFSET
    raw = [
      RegOp.CLOSURE as number, callBase, verifierIndex, 0,
      RegOp.CALL1 as number, callBase, 1, 2,
      RegOp.MOVE as number, callBase + 2, argBase, 0,
      RegOp.MOVE as number, callBase + 3, argBase + 1, 0,
      RegOp.MOVE as number, callBase + 4, argBase + 2, 0,
      RegOp.MOVE as number, callBase + 5, argBase + 3, 0,
      RegOp.MOVE as number, callBase + 6, argBase + 4, 0,
      RegOp.CALL as number, callBase, 6, 1,
      ...raw,
    ]
  }
  if (regBase > 0) raw = shiftRegisters(raw, regBase, ctx.rkOffset)
  let code: number[]
  if (ctx.params.shuffle && ctx.level !== 'debug') {
    code = encodeCode(raw, enc, enc2, enc3, layoutForPid(ctx, id), rng.int(3), bk, ctx.params.fold, ctx.level === 'max' ? 3 : 2, ctx.foldMul, ctx.foldAdd)
  } else {
    code = []
    let eff = 0
    let curBlock = -1
    for (let i = 0; i < raw.length; i++) {
      if (i % 4 === 0) {
        const blk = Math.floor(i / 64)
        if (blk !== curBlock) { curBlock = blk; eff = (eff ^ bk[blk % bk.length]!) >>> 0 }
        code.push(((enc[raw[i]!] ?? raw[i]!) ^ (ctx.params.fold ? eff : 0)) >>> 0)
      } else {
        code.push(raw[i]!)
      }
    }
  }
  if (contPlan) {
    if (ctx.params.shuffle && ctx.level !== 'debug') {
      contPlan.code = encodeCode(contPlan.raw, enc, enc2, enc3, layoutForPid(ctx, contPlan.id), rng.int(3), contPlan.bk, ctx.params.fold, ctx.level === 'max' ? 3 : 2, ctx.foldMul, ctx.foldAdd)
    } else {
      const out: number[] = []
      let eff = 0
      let curBlock = -1
      for (let i = 0; i < contPlan.raw.length; i++) {
        if (i % 4 === 0) {
          const blk = Math.floor(i / 64)
          if (blk !== curBlock) { curBlock = blk; eff = (eff ^ contPlan.bk[blk % contPlan.bk.length]!) >>> 0 }
          out.push(((enc[contPlan.raw[i]!] ?? contPlan.raw[i]!) ^ (ctx.params.fold ? eff : 0)) >>> 0)
        } else {
          out.push(contPlan.raw[i]!)
        }
      }
      contPlan.code = out
    }
    maskOpcodeWords(contPlan.code, contPlan.id, contPlan.bk, ctx)
  }
  maskOpcodeWords(code, id, bk, ctx)
  return {
    id, raw, code,
    K: parentK,
    P: shuffledChildren,
    U: (chunk.upvalues ?? []).map(([kind, index]) => [kind, kind === 1 ? index + parentBase : index] as [number, number]),
    nParams: chunk.nParams ?? 0,
    maxRegs: parentMaxRegs,
    isVararg: chunk.isVararg ?? false,
    bk,
    superblocks: ctx.params.superblockMax > 0 && raw.length <= 8000 ? findSuperblocks(raw, ctx.params.superblockMax, ctx.minRun) : new Map(),
    regBase,
  }
}

const SLOTS = ['K', 'C', 'P', 'U', 'N', 'MR', 'BK', 'ID'] as const
type Slot = typeof SLOTS[number]

function makeSlots(rng: Rng): Record<Slot, number> {
  const order = rng.shuffle([...SLOTS])
  const out = {} as Record<Slot, number>
  for (let i = 0; i < order.length; i++) out[order[i]!] = i
  return out
}

function makeSlotNames(rng: Rng, reserved: string[]): Record<Slot, string> {
  const used = new Set([...reserved, ...RESERVED_LOCALS])
  const pool = 'abcdefghjklmnpqrstuvwxyzACDEFGHJKLMNPQRSTUVWXYZ'
  const out = {} as Record<Slot, string>
  for (const slot of SLOTS) {
    let name = ''
    let attempt = 0
    do {
      attempt++
      name = rng.bool(0.15) ? '_' : ''
      const len = attempt > 40 ? 2 + rng.int(2) : rng.int(2)
      for (let i = 0; i < len; i++) name += pool[rng.int(pool.length)]
      if (name === '') name = '_'
    } while (used.has(name))
    used.add(name)
    out[slot] = name
  }
  return out
}

function directOperand(v: number, ctx: Ctx, iReg = -1): string {
  const n = ctx.names
  if (v === iReg) return '_i'
  return v >= ctx.rkOffset ? `st.K[${v - ctx.rkOffset + 1}]` : `st.R[${v + 1}]`
}

function arithInline(k: number, a: string, b: string, lua51 = false): string {
  switch (k) {
    case 0: return `(${a})+(${b})`
    case 1: return `(${a})-(${b})`
    case 2: return `(${a})*(${b})`
    case 3: return `(${a})/(${b})`
    case 4: return `(${a})%(${b})`
    case 5: return `(${a})^(${b})`
    case 6: return lua51 ? `math.floor((${a})/(${b}))` : `(${a})//(${b})`
    case 7: return `-(${a})`
    case 8: return `not (${a})`
    default: return `#(${a})`
  }
}

function nativeArithmeticOrder(ctx: Ctx): number[] {
  return makeRng(ctx.seed).fork('native-arithmetic-order').shuffle([0, 1, 2, 3, 4, 5, 6, 7])
}

function nativeArithmetic(ctx: Ctx, k: number, a: string, b: string, lua51 = false): string {
  if (!ctx.opaqueNative) return arithInline(k, a, b, lua51)
  const slot = nativeArithmeticOrder(ctx).indexOf(k) + 1
  if (slot < 1) return arithInline(k, a, b, lua51)
  return `_n${slot}(${a},${b})`
}

function nativeArithmeticTable(ctx: Ctx): string {
  const order = nativeArithmeticOrder(ctx)
  return `local ${order.map((_, i) => `_n${i + 1}`).join(',')}=${order.map(k => `function(a,b) return ${arithInline(k, 'a', 'b', ctx.params.lua51)} end`).join(',')};`
}

function renderDirectOp(op: number, a: number, b: number, c: number, ctx: Ctx, iReg = -1): string {
  const arithInline = (k: number, a: string, b: string, lua51 = false): string => nativeArithmetic(ctx, k, a, b, lua51)
  if (op === RegOp.NOP) return ''
  const n = ctx.names
  const dest = `st.R[${a + 1}]`
  const srcB = b === iReg ? '_i' : `st.R[${b + 1}]`
  if (op === RegOp.LOADK) return `${dest}=st.K[${b + 1}]`
  if (op === RegOp.MOVE) return a === b ? '' : `${dest}=${srcB}`
  if (op === RegOp.UNM) return `${dest}=${arithInline(7, srcB, '0')}`
  if (op === RegOp.GETTABLE) return `${dest}=st.R[${b + 1}][${directOperand(c, ctx, iReg)}]`
  if (op === RegOp.LOADK_IDX) return `${dest}=st.K[${b + 1}][${directOperand(c, ctx, iReg)}]`
  if (op === RegOp.SETTABLE) return `st.R[${a + 1}][${directOperand(b, ctx, iReg)}]=${directOperand(c, ctx, iReg)}`
  if (c === 2 && (op === RegOp.CALL1 || op === SYN.CALL1)) return `${dest}=st.R[${a + 1}]()`
  if (c === 2 && (op === RegOp.CALL2 || op === SYN.CALL2)) return `${dest}=st.R[${a + 1}](${directOperand(a + 1, ctx, iReg)})`
  if (c === 2 && (op === RegOp.CALL3 || op === SYN.CALL3)) return `${dest}=st.R[${a + 1}](${directOperand(a + 1, ctx, iReg)},${directOperand(a + 2, ctx, iReg)})`
  const left = directOperand(b, ctx, iReg)
  const right = directOperand(c, ctx, iReg)
  switch (op) {
    case RegOp.ADD: return `${dest}=${arithInline(0, left, right)}`
    case RegOp.SUB: return `${dest}=${arithInline(1, left, right)}`
    case RegOp.MUL: return `${dest}=${arithInline(2, left, right)}`
    case RegOp.DIV: return `${dest}=${arithInline(3, left, right)}`
    case RegOp.MOD: return `${dest}=${arithInline(4, left, right)}`
    case RegOp.POW: return `${dest}=${arithInline(5, left, right)}`
    case RegOp.IDIV: return `${dest}=${arithInline(6, left, right, ctx.params.lua51)}`
    default: return ''
  }
}

function readsHiddenReg(v: number, ctx: Ctx, hidden: number[]): boolean {
  return v < ctx.rkOffset && hidden.includes(v)
}

function readsRegister(op: number, b: number, c: number, reg: number, rkOffset: number): boolean {
  if (op === RegOp.MOVE || op === RegOp.UNM) return b === reg
  if (op === RegOp.NOP || op === RegOp.LOADK) return false
  return (b < rkOffset && b === reg) || (c < rkOffset && c === reg)
}

function readsRegConservative(op: number, a: number, b: number, c: number, reg: number, rkOffset: number): boolean {
  if (op === RegOp.NOP || op === RegOp.LOADK || op === RegOp.JMP) return false
  if (op === RegOp.MOVE || op === RegOp.UNM) return b === reg
  if (op === RegOp.FORPREP) return reg === a || reg === a + 1 || reg === a + 2
  if (op === RegOp.FORLOOP || op === SYN.FORLOOP1) return reg === a || reg === a + 1 || reg === a + 2
  if (op === RegOp.SETGLOBAL) return reg === a
  if (op === RegOp.SETTABLE) return reg === a || (b < rkOffset && b === reg) || (c < rkOffset && c === reg)
  if (op === RegOp.GETTABLE) return (b < rkOffset && b === reg) || (c < rkOffset && c === reg)
  if (op === RegOp.GETGLOBAL || op === RegOp.LOADBOOL || op === RegOp.LOADNIL || op === RegOp.NEWTABLE || op === RegOp.CLOSURE || op === RegOp.LOADKX) return false
  if (op === RegOp.ADD || op === RegOp.SUB || op === RegOp.MUL || op === RegOp.DIV || op === RegOp.MOD || op === RegOp.POW || op === RegOp.IDIV) {
    return (b < rkOffset && b === reg) || (c < rkOffset && c === reg)
  }
  if (op === RegOp.DOT3 || op === RegOp.SDF_R) return true
  if (op === RegOp.LOADK_IDX) return c < rkOffset && c === reg
  if (op === RegOp.EQ || op === RegOp.LT || op === RegOp.LE) return (b < rkOffset && b === reg) || (c < rkOffset && c === reg)
  if (op === RegOp.TEST) return a === reg
  if (op === RegOp.TESTSET) return b === reg
  if (op === SYN.RET0) return false
  if (op === SYN.RET1) return a === reg
  if (op === SYN.RETN || op === RegOp.RETURN) {
    if (b === 1) return false
    if (b === 0) return true
    if (reg < a) return false
    return reg < a + b - 1
  }
  return true
}

function renderOptimizedDirectOp(instructions: number[][], p: ProtoPlan, ctx: Ctx, iReg: number): string[] {
  const arithInline = (k: number, a: string, b: string, lua51 = false): string => nativeArithmetic(ctx, k, a, b, lua51)
  const n = ctx.names
  const R = 'st.R'
  const out: string[] = []
  let i = 0
  while (i < instructions.length) {
    const current = instructions[i]!
    const next = instructions[i + 1]
    if (iReg >= 0 && current[0] === RegOp.MUL && next?.[0] === RegOp.ADD) {
      const temp = current[1] ?? -1
      const dest = next[1] ?? -1
      const k1 = current[3] ?? -1
      const k2 = next[3] ?? -1
      const numericConst = (v: number): boolean => v >= ctx.rkOffset && typeof p.K[v - ctx.rkOffset] === 'number'
      if (current[2] === iReg && current[1] !== iReg && dest !== iReg && dest !== temp && temp !== iReg &&
          numericConst(k1) && numericConst(k2) && next[2] === temp && next[1] !== temp) {
        let laterRead = false
        for (let j = i + 2; j < instructions.length; j++) {
          const rest = instructions[j]!
          if (readsRegister(rest[0]!, rest[2] ?? 0, rest[3] ?? 0, temp, ctx.rkOffset)) { laterRead = true; break }
          if (writesRegister(rest[0]!, rest[1] ?? -1, rest[2] ?? 0, temp)) break
        }
        if (!laterRead) {
          const left = `st.K[${k1 - ctx.rkOffset + 1}]`
          const right = `st.K[${k2 - ctx.rkOffset + 1}]`
          out.push(`${R}[${dest + 1}]=${arithInline(0, arithInline(2, '_i', left), right)}`)
          i += 2
          continue
        }
      }
    }
    if (iReg >= 0 && current[0] === RegOp.MOD && next?.[0] === RegOp.SUB) {
      const temp = current[1] ?? -1
      const dest = next[1] ?? -1
      const source = next[2] ?? -1
      const k1 = current[3] ?? -1
      if (current[2] === iReg && current[1] !== iReg && dest !== iReg && dest !== temp && temp !== iReg &&
          source !== temp && k1 >= ctx.rkOffset && typeof p.K[k1 - ctx.rkOffset] === 'number' &&
          current[1] !== source && next[3] === temp) {
        let laterRead = false
        for (let j = i + 2; j < instructions.length; j++) {
          const rest = instructions[j]!
          if (readsRegister(rest[0]!, rest[2] ?? 0, rest[3] ?? 0, temp, ctx.rkOffset)) { laterRead = true; break }
          if (writesRegister(rest[0]!, rest[1] ?? -1, rest[2] ?? 0, temp)) break
        }
        if (!laterRead) {
          const renderedSource = source >= ctx.rkOffset ? `st.K[${source - ctx.rkOffset + 1}]` : `${R}[${source + 1}]`
          const k1Name = `st.K[${k1 - ctx.rkOffset + 1}]`
          out.push(`${R}[${dest + 1}]=${arithInline(1, renderedSource, arithInline(4, '_i', k1Name))}`)
          i += 2
          continue
        }
      }
    }
    if (current[0] === RegOp.MUL && next?.[0] === RegOp.SUB && next[2] === current[1]) {
      const temp = current[1] ?? -1
      const dest = next[1] ?? -1
      if (dest !== temp && next[3] !== temp) {
        let laterRead = false
        for (let j = i + 2; j < instructions.length; j++) {
          const rest = instructions[j]!
          if (readsRegister(rest[0]!, rest[2] ?? 0, rest[3] ?? 0, temp, ctx.rkOffset)) { laterRead = true; break }
          if (writesRegister(rest[0]!, rest[1] ?? -1, rest[2] ?? 0, temp)) break
        }
        if (!laterRead) {
          const renderSource = (v: number): string => v >= ctx.rkOffset ? `st.K[${v - ctx.rkOffset + 1}]` : `${R}[${v + 1}]`
          const leftA = renderSource(current[2] ?? -1)
          const leftB = renderSource(current[3] ?? -1)
          const right = renderSource(next[3] ?? -1)
          out.push(`${R}[${dest + 1}]=${arithInline(1, arithInline(2, leftA, leftB), right)}`)
          i += 2
          continue
        }
      }
    }
    const producerOps = new Set<number>([
      RegOp.LOADK, RegOp.MOVE, RegOp.ADD, RegOp.SUB, RegOp.MUL, RegOp.DIV,
      RegOp.MOD, RegOp.POW, RegOp.IDIV, RegOp.UNM,
    ])
    const consumerOps = new Set<number>([
      RegOp.MOVE, RegOp.ADD, RegOp.SUB, RegOp.MUL, RegOp.DIV,
      RegOp.MOD, RegOp.POW, RegOp.IDIV, RegOp.UNM,
    ])
    const next2 = instructions[i + 2]
    const next3 = instructions[i + 3]
    if (current[0] === RegOp.MUL &&
        next?.[0] === RegOp.ADD &&
        next2?.[0] === RegOp.MUL &&
        next3?.[0] === RegOp.SUB &&
        current[1] !== next[1] &&
        current[1] !== iReg &&
        next[3] === current[1] &&
        next[1] === next3[2] &&
        next3[3] === next2[1] &&
        current[1] === next2[1] &&
        next2[1] !== next[1] &&
        next[2] !== current[1]) {
      const temp1 = current[1] ?? -1
      const temp2 = next[1] ?? -1
      const dest = next3[1] ?? -1
      const liveAfter = (temp: number): boolean => {
        for (let rest = i + 4; rest < instructions.length; rest++) {
          const ins = instructions[rest]!
          if (readsRegister(ins[0]!, ins[2] ?? 0, ins[3] ?? 0, temp, ctx.rkOffset)) return true
          if (writesRegister(ins[0]!, ins[1] ?? -1, ins[2] ?? 0, temp)) break
        }
        return false
      }
      if (dest !== temp1 && dest !== temp2 && dest !== iReg && !liveAfter(temp1) && !liveAfter(temp2)) {
        const source3 = directOperand(next[2] ?? -1, ctx, iReg)
        const sourceA = directOperand(current[2] ?? -1, ctx, iReg)
        const sourceB = directOperand(next2[2] ?? -1, ctx, iReg)
        const k1 = directOperand(current[3] ?? -1, ctx, iReg)
        const k2 = directOperand(next2[3] ?? -1, ctx, iReg)
        out.push(`${R}[${dest + 1}]=${arithInline(1, arithInline(0, source3, arithInline(2, sourceA, k1)), arithInline(2, sourceB, k2))}`)
        i += 4
        continue
      }
    }
    if (producerOps.has(current[0]!) && next && consumerOps.has(next[0]!) && next[0] !== RegOp.MOVE && next[2] === current[1]) {
      const temp = current[1] ?? -1
      const dest = next[1] ?? -1
      if (dest !== temp && next[3] !== temp) {
        let laterRead = false
        for (let j = i + 2; j < instructions.length; j++) {
          const rest = instructions[j]!
          if (readsRegister(rest[0]!, rest[2] ?? 0, rest[3] ?? 0, temp, ctx.rkOffset)) { laterRead = true; break }
          if (writesRegister(rest[0]!, rest[1] ?? -1, rest[2] ?? 0, temp)) break
        }
        if (!laterRead) {
          const producerRendered = renderDirectOp(current[0]!, current[1]!, current[2] ?? 0, current[3] ?? 0, ctx, iReg)
          const expression = producerRendered.slice(producerRendered.indexOf('=') + 1)
          const consumerRendered = renderDirectOp(next[0]!, next[1] ?? -1, next[2] ?? 0, next[3] ?? 0, ctx, iReg)
          const tempReference = `${R}[${temp + 1}]`
          const renamedConsumer = consumerRendered.split(tempReference).join(`(${expression})`)
          out.push(renamedConsumer)
          i += 2
          continue
        }
      }
    }
    if (current[0] === RegOp.UNM && next && consumerOps.has(next[0]!) && next[0] !== RegOp.MOVE && next[0] !== RegOp.UNM && next[2] === current[1]) {
      const temp = current[1] ?? -1
      const dest = next[1] ?? -1
      if (dest !== temp && next[3] !== temp) {
        let laterRead = false
        for (let j = i + 2; j < instructions.length; j++) {
          const rest = instructions[j]!
          if (readsRegister(rest[0]!, rest[2] ?? 0, rest[3] ?? 0, temp, ctx.rkOffset)) { laterRead = true; break }
          if (writesRegister(rest[0]!, rest[1] ?? -1, rest[2] ?? 0, temp)) break
        }
        if (!laterRead) {
          const consumerRendered = renderDirectOp(next[0]!, next[1] ?? -1, next[2] ?? 0, next[3] ?? 0, ctx, iReg)
          const tempReference = `${R}[${temp + 1}]`
          const sourceExpression = arithInline(7, directOperand(current[2] ?? -1, ctx, iReg), '0')
          const renamedConsumer = consumerRendered.split(tempReference).join(sourceExpression)
          out.push(renamedConsumer)
          i += 2
          continue
        }
      }
    }
    if (producerOps.has(current[0]!) && next?.[0] === RegOp.UNM && next[2] === current[1]) {
      const temp = current[1] ?? -1
      const dest = next[1] ?? -1
      if (dest !== temp) {
        let laterRead = false
        for (let j = i + 2; j < instructions.length; j++) {
          const rest = instructions[j]!
          if (readsRegister(rest[0]!, rest[2] ?? 0, rest[3] ?? 0, temp, ctx.rkOffset)) { laterRead = true; break }
          if (writesRegister(rest[0]!, rest[1] ?? -1, rest[2] ?? 0, temp)) break
        }
        if (!laterRead) {
          const producerRendered = renderDirectOp(current[0]!, current[1]!, current[2] ?? 0, current[3] ?? 0, ctx, iReg)
          const expression = producerRendered.slice(producerRendered.indexOf('=') + 1)
          out.push(`${R}[${dest + 1}]=${arithInline(7, expression, '0')}`)
          i += 2
          continue
        }
      }
    }
    if (producerOps.has(current[0]!) && next && consumerOps.has(next[0]!)) {
      const temp = current[1] ?? -1
      const dest = next[1] ?? -1
      if (dest !== temp && readsRegister(next[0]!, next[2] ?? 0, next[3] ?? 0, temp, ctx.rkOffset)) {
        let laterRead = false
        for (let j = i + 2; j < instructions.length; j++) {
          const rest = instructions[j]!
          if (readsRegister(rest[0]!, rest[2] ?? 0, rest[3] ?? 0, temp, ctx.rkOffset)) { laterRead = true; break }
          if (writesRegister(rest[0]!, rest[1] ?? -1, rest[2] ?? 0, temp)) break
        }
        if (!laterRead) {
          const producerRendered = renderDirectOp(current[0]!, current[1]!, current[2] ?? 0, current[3] ?? 0, ctx, iReg)
          const expression = producerRendered.slice(producerRendered.indexOf('=') + 1)
          const consumerRendered = renderDirectOp(next[0]!, next[1] ?? -1, next[2] ?? 0, next[3] ?? 0, ctx, iReg)
          const tempReference = `${R}[${temp + 1}]`
          const renamedConsumer = consumerRendered.split(tempReference).join('_x')
          out.push(`do local _x=${expression};${renamedConsumer} end`)
          i += 2
          continue
        }
      }
    }
    const rendered = renderDirectOp(current[0]!, current[1]!, current[2]!, current[3]!, ctx, iReg)
    if (rendered) out.push(rendered)
    i++
  }
  return out
}

function combineProducerMove(instructions: number[][], ctx: Ctx): number[][] {
  const producerOps = new Set<number>([
    RegOp.LOADK, RegOp.MOVE, RegOp.ADD, RegOp.SUB, RegOp.MUL, RegOp.DIV,
    RegOp.MOD, RegOp.POW, RegOp.IDIV, RegOp.UNM,
  ])
  const out: number[][] = []
  let i = 0
  while (i < instructions.length) {
    const current = instructions[i]!.slice()
    const next = instructions[i + 1]
    if (producerOps.has(current[0]!) &&
        next?.[0] === RegOp.MOVE &&
        next[1] !== current[1] &&
        next[2] === current[1]) {
      const temp = current[1]!
      const dest = next[1]!
      let laterRead = false
      for (let j = i + 2; j < instructions.length; j++) {
        const rest = instructions[j]!
        if (readsRegister(rest[0]!, rest[2] ?? 0, rest[3] ?? 0, temp, ctx.rkOffset)) {
          laterRead = true
          break
        }
        if (writesRegister(rest[0]!, rest[1] ?? -1, rest[2] ?? 0, temp)) break
      }
      if (!laterRead) {
        current[1] = dest
        out.push(current)
        i += 2
        continue
      }
    }
    out.push(current)
    i++
  }
  return out
}

function buildNativeWhileLoops(p: ProtoPlan, ctx: Ctx): string[] {
  const entries: string[] = []
  const targets = jumpTargets(p.raw)
  const fusedCmp = (op: number): string | null => op === (RegOp.FUSED_LT_JMP as number) ? '<' : op === (RegOp.FUSED_LE_JMP as number) ? '<=' : op === (RegOp.FUSED_EQ_JMP as number) ? '==' : null
  const tryBody = (from: number, to: number): { stmts: string[]; instructions: number[][] } | null => {
    const instructions: number[][] = []
    for (let q = from; q < to; q += 4) {
      const op = p.raw[q]!
      if (op === (RegOp.NOP as number)) continue
      if (!NATIVE_NUMERIC_OPS.has(op)) return null
      if ((op === RegOp.CALL1 || op === SYN.CALL1 || op === RegOp.CALL2 || op === SYN.CALL2 || op === RegOp.CALL3 || op === SYN.CALL3) && p.raw[q + 3] !== 2) return null
      if (q > from && targets.has(q)) return null
      instructions.push([op, p.raw[q + 1]!, p.raw[q + 2]!, p.raw[q + 3]!])
    }
    if (instructions.length === 0) return null
    const rendered = instructions.map(ins => renderDirectOp(ins[0]!, ins[1]!, ins[2]!, ins[3]!, ctx, -1)).filter(s => s.length > 0)
    return rendered.length > 0 ? { stmts: rendered, instructions } : null
  }
  const escR2 = 'st.R'.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const hoistLoop = (instructions: number[][], texts: string[], extraCond: string): { decl: string; texts: string[]; cond: string; writeback: string } => {
    const unchanged = { decl: '', texts, cond: extraCond, writeback: '' }
    const hasCall = instructions.some(ins => ins[0] === RegOp.CALL1 || ins[0] === SYN.CALL1 || ins[0] === RegOp.CALL2 || ins[0] === SYN.CALL2 || ins[0] === RegOp.CALL3 || ins[0] === SYN.CALL3)
    if (hasCall) return unchanged
    const capturedRegs = new Set<number>()
    for (const child of p.P) for (const u of child.U) if (u[0] === 1) capturedRegs.add(u[1]!)
    const accessed = new Set<number>()
    const accessPat = new RegExp(`${escR2}\\[(\\d+)\\]`, 'g')
    for (const tx of [...texts, extraCond]) {
      for (const m of tx.matchAll(accessPat)) {
        const reg = Number(m[1]) - 1
        if (capturedRegs.has(reg)) continue
        accessed.add(reg)
      }
    }
    if (accessed.size === 0) return unchanged
    const written = new Set<number>()
    for (const ins of instructions) {
      if (ins[0] === RegOp.SETTABLE) continue
      written.add(ins[1]!)
    }
    const hoistList = [...accessed].sort((x, y) => x - y)
    const replaceText = (tx: string): string => tx.replace(new RegExp(`${escR2}\\[(\\d+)\\]`, 'g'), (m: string, idx: string) => accessed.has(Number(idx) - 1) ? `_ls${Number(idx) - 1}` : m)
    return {
      decl: `local ${hoistList.map(reg => `_ls${reg}`).join(',')}=${hoistList.map(reg => `st.R[${reg + 1}]`).join(',')};`,
      texts: texts.map(replaceText),
      cond: replaceText(extraCond),
      writeback: hoistList.filter(reg => written.has(reg)).map(reg => `st.R[${reg + 1}]=_ls${reg}`).join(';')
    }
  }
  for (let t = 16; t + 8 <= p.raw.length; t += 4) {
    if (p.raw[t] !== (RegOp.FUSED_TEST_JMP as number)) continue
    if (p.raw[t + 4] !== (RegOp.JMP as number)) continue
    const h = t - 16
    const sym = fusedCmp(p.raw[h]!)
    if (sym === null) continue
    if (p.raw[h + 4] !== (RegOp.JMP as number)) continue
    if (p.raw[h + 8] !== (RegOp.LOADBOOL as number) || p.raw[h + 12] !== (RegOp.LOADBOOL as number)) continue
    if (p.raw[h + 9] !== p.raw[h + 13]) continue
    const boolVals = [p.raw[h + 10]! !== 0, p.raw[h + 14]! !== 0]
    if (boolVals[0] === boolVals[1]) continue
    if (p.raw[t + 1] !== p.raw[h + 9] || p.raw[t + 3] !== 0) continue
    const a = p.raw[h + 1]!, b = p.raw[h + 2]!, c = p.raw[h + 3]!
    if (a > 1) continue
    const midTarget = h + 8 + (p.raw[h + 6] ?? 0) * 4
    if (midTarget !== h + 8 && midTarget !== h + 12) continue
    const dest = t + 8 + (p.raw[t + 6] ?? 0) * 4
    const condOb = directOperand(b, ctx), condOc = directOperand(c, ctx)
    const cond = a === 0 ? `${condOb}${sym}${condOc}` : a === 1 ? `not (${condOb}${sym}${condOc})` : `((${condOb})${sym}(${condOc}))~=(${a}~=0)`
    if (dest > t) {
      let lifted = false
      for (let j = t + 8; j < dest && j < p.raw.length; j += 4) {
        if (p.raw[j] !== (RegOp.JMP as number)) continue
        const head = j + 4 + (p.raw[j + 2] ?? 0) * 4
        if (head < 0 || head > h) continue
        let preOk = true
        for (let q = head; q < h; q += 4) if (p.raw[q] !== (RegOp.LOADK as number) && p.raw[q] !== (RegOp.NOP as number)) preOk = false
        if (!preOk) continue
        const preRes = h === head ? { stmts: [] as string[], instructions: [] as number[][] } : tryBody(head, h)
        if (preRes === null) continue
        const bodyRes = tryBody(t + 8, j)
        if (bodyRes === null) continue
        const hoisted = hoistLoop(bodyRes.instructions, bodyRes.stmts, cond)
        const pre = preRes.stmts
        entries.push(`[${head + 1}]=function(st) ${pre.length ? `${pre.join(';')};` : ''}${hoisted.decl}while ${hoisted.cond} do ${hoisted.texts.join(';')} end;${hoisted.writeback ? `${hoisted.writeback};` : ''}st.ip=${dest + 1} end`)
        lifted = true
        break
      }
      void lifted
    } else if (dest >= 0 && dest < h) {
      const bodyRes = tryBody(dest, h)
      if (bodyRes === null) continue
      const hoisted = hoistLoop(bodyRes.instructions, bodyRes.stmts, cond)
      entries.push(`[${dest + 1}]=function(st) ${hoisted.decl}repeat ${hoisted.texts.join(';')} until ${hoisted.cond};${hoisted.writeback ? `${hoisted.writeback};` : ''}st.ip=${t + 9} end`)
    }
  }
  return entries
}

function renderControlDirectOp(op: number, a: number, b: number, c: number, ctx: Ctx): string | null {
  const r = (i: number): string => `st.R[${i + 1}]`
  const operand = (v: number): string => directOperand(v, ctx)
  switch (op) {
    case RegOp.NOP: case RegOp.LOADK: case RegOp.MOVE:
    case RegOp.ADD: case RegOp.SUB: case RegOp.MUL: case RegOp.DIV:
    case RegOp.MOD: case RegOp.POW: case RegOp.IDIV: case RegOp.UNM:
    case RegOp.GETTABLE: case RegOp.SETTABLE: case RegOp.LOADK_IDX:
      return renderDirectOp(op, a, b, c, ctx)
    case RegOp.LOADNIL: return Array.from({ length: b + 1 }, (_, i) => `${r(a + i)}=nil`).join(';')
    case RegOp.NEWTABLE: return `${r(a)}={}`
    case RegOp.NOT: return `${r(a)}=not ${r(b)}`
    case RegOp.LEN: return `${r(a)}=#${r(b)}`
    case RegOp.SELF: return `${r(a + 1)}=${r(b)};${r(a)}=${r(b)}[${operand(c)}]`
    case RegOp.GETGLOBAL:
      return `do local _k=st.K[${b + 1}];if st.ic[1]==_k then ${r(a)}=st.ic[2] else local _v=${ctx.names.env}[_k];${r(a)}=_v;st.ic[1]=_k;st.ic[2]=_v end end`
    case RegOp.SETGLOBAL: return `${ctx.names.env}[st.K[${b + 1}]]=${r(a)};st.ic[1]=nil`
    case RegOp.GETUPVAL:
      return `do local _u=st.U[${b + 1}];if _u[2] then ${r(a)}=_u[1][_u[2]] else ${r(a)}=_u[1] end end`
    case RegOp.SETUPVAL:
      return `do local _u=st.U[${b + 1}];if _u[2] then _u[1][_u[2]]=${r(a)} else _u[1]=${r(a)} end end`
    case RegOp.CLOSEUPVAL:
      return `do local _n=0;for _i=1,#st.open do local _u=st.open[_i];if _u[2] and _u[2]>=${a + 1} then _u[1]=_u[1][_u[2]];_u[2]=nil else _n=_n+1;st.open[_n]=_u end end;for _i=_n+1,#st.open do st.open[_i]=nil end end`
    case RegOp.CONCAT:
      return c - b <= 1 ? `${r(a)}=${r(b)}..${r(c)}`
        : `${r(a)}=${ctx.names.concat}({${Array.from({ length: c - b + 1 }, (_, i) => r(b + i)).join(',')}})`
    case RegOp.CALL: case RegOp.CALL1: case RegOp.CALL2: case RegOp.CALL3:
    case SYN.CALL1: case SYN.CALL2: case SYN.CALL3: case SYN.CALLN: {
      if (c < 1 || c > 8 || b < 1 || b > 9) return null
      const count = op === (RegOp.CALL as number) || op === SYN.CALLN ? b - 1
        : op === (RegOp.CALL1 as number) || op === SYN.CALL1 ? 0
        : op === (RegOp.CALL2 as number) || op === SYN.CALL2 ? 1 : 2
      const call = `${r(a)}(${Array.from({ length: count }, (_, i) => r(a + i + 1)).join(',')})`
      if (c === 1) return call
      if (c === 2) return `${r(a)}=${call}`
      return `do local _v={${call}};${Array.from({ length: c - 1 }, (_, i) => `${r(a + i)}=_v[${i + 1}]`).join(';')} end`
    }
    default: return null
  }
}

function loopResultsDead(p: ProtoPlan, start: number, first: number, count: number, ctx: Ctx): boolean {
  const captured = new Set<number>()
  for (const child of p.P) for (const u of child.U) if (u[0] === 1) captured.add(u[1]!)
  for (let reg = first; reg < first + count; reg++) {
    if (captured.has(reg)) return false
    const seen = new Set<number>(), todo = [start]
    while (todo.length) {
      const q = todo.pop()!
      if (q === p.raw.length || seen.has(q)) continue
      if (q < 0 || q > p.raw.length || q % 4 !== 0) return false
      seen.add(q)
      const op = p.raw[q]!, a = p.raw[q + 1]!, b = p.raw[q + 2]!, c = p.raw[q + 3]!
      if (op === SYN.RET0) continue
      const cmp = FUSED_JMP_OPS.has(op)
      const call = op === (RegOp.CALL as number) || op === SYN.CALL1 || op === SYN.CALL2 || op === SYN.CALL3 || op === SYN.CALLN ||
        op === (RegOp.CALL1 as number) || op === (RegOp.CALL2 as number) || op === (RegOp.CALL3 as number)
      const reads = call ? reg >= a && (b === 0 || reg < a + b)
        : op === (RegOp.CLOSEUPVAL as number) ? false
        : op === (RegOp.ITERPREP as number) ? reg === a
        : op === (RegOp.TFORLOOP as number) ? reg >= a && reg <= a + 2
        : cmp
        ? op === (RegOp.FUSED_TEST_JMP as number) ? a === reg
          : op === (RegOp.FUSED_TESTSET_JMP as number) ? b === reg
            : (b < ctx.rkOffset && b === reg) || (c < ctx.rkOffset && c === reg)
        : readsRegConservative(op, a, b, c, reg, ctx.rkOffset)
      if (reads) return false
      if (call && c > 1 && reg >= a && reg < a + c - 1) continue
      if (op === (RegOp.TFORLOOP as number) && reg >= a + 3 && reg < a + 3 + c) continue
      const writes = new Set<number>([
        RegOp.LOADK, RegOp.MOVE, RegOp.ADD, RegOp.SUB, RegOp.MUL, RegOp.DIV, RegOp.MOD,
        RegOp.POW, RegOp.IDIV, RegOp.UNM, RegOp.GETTABLE, RegOp.LOADK_IDX, RegOp.GETGLOBAL,
        RegOp.GETUPVAL, RegOp.NEWTABLE, RegOp.LOADBOOL,
      ])
      if (writes.has(op) && a === reg) continue
      if (op === (RegOp.JMP as number) || op === (RegOp.FORPREP as number)) todo.push(q + 4 + b * 4)
      else if (op === (RegOp.FORLOOP as number) || op === SYN.FORLOOP1) todo.push(q + 4, q + 4 + b * 4)
      else if (cmp) todo.push(q + 8, q + 8 + p.raw[q + 6]! * 4)
      else if (COND_BRANCHES.has(op) || op === (RegOp.TFORLOOP as number)) todo.push(q + 4, q + 8)
      else if (op === (RegOp.LOADBOOL as number) && c !== 0) todo.push(q + 8)
      else todo.push(q + 4)
    }
  }
  return true
}

function buildStructuredControlLoops(p: ProtoPlan, ctx: Ctx): string[] {
  if (ctx.level === 'debug') return []
  const entries: string[] = []
  const renderCtx = { ...ctx, opaqueNative: false }
  const compare = (k: number, a: string, b: string): string => `((${a})${['==', '<', '<='][k]}(${b}))`
  const reg = (i: number): string => `st.R[${i + 1}]`
  function range(from: number, to: number): string | null {
    const parts: string[] = []
    for (let q = from; q < to;) {
      const op = p.raw[q]!, a = p.raw[q + 1]!, b = p.raw[q + 2]!, c = p.raw[q + 3]!
      const cmpKind = op === (RegOp.FUSED_EQ_JMP as number) ? 0
        : op === (RegOp.FUSED_LT_JMP as number) ? 1 : op === (RegOp.FUSED_LE_JMP as number) ? 2 : -1
      if (cmpKind >= 0 && q + 24 <= to && p.raw[q + 4] === (RegOp.JMP as number) &&
        p.raw[q + 8] === (RegOp.LOADBOOL as number) && p.raw[q + 12] === (RegOp.LOADBOOL as number) &&
        p.raw[q + 9] === p.raw[q + 13] && p.raw[q + 15] === 0 &&
        p.raw[q + 16] === (RegOp.FUSED_TEST_JMP as number) && p.raw[q + 20] === (RegOp.JMP as number) &&
        p.raw[q + 17] === p.raw[q + 9]) {
        const target = q + 8 + p.raw[q + 6]! * 4
        if (target === q + 8 || target === q + 12) {
          const dst = p.raw[q + 9]!
          const fallValue = p.raw[q + (p.raw[q + 11] !== 0 ? 10 : 14)]! !== 0
          const jumpValue = p.raw[target === q + 8 && p.raw[q + 11] === 0 ? q + 14 : target + 2]! !== 0
          const test = `${compare(cmpKind, directOperand(b, ctx), directOperand(c, ctx))}~=(${a}~=0)`
          parts.push(`if ${test} then ${reg(dst)}=${fallValue} else ${reg(dst)}=${jumpValue} end`)
          q += 16
          continue
        }
      }
      const direct = renderControlDirectOp(op, a, b, c, renderCtx)
      if (direct !== null) {
        const text = direct
        if (text) parts.push(text)
        q += 4
        continue
      }
      if (op === (RegOp.LOADBOOL as number)) {
        parts.push(`${reg(a)}=${b !== 0 ? 'true' : 'false'}`)
        if (c !== 0 && q + 8 > to) return null
        q += c !== 0 ? 8 : 4
        continue
      }
      if (op === (RegOp.ITERPREP as number)) {
        const test = q + 4, jump = q + 8
        if (p.raw[test] !== (RegOp.TFORLOOP as number) || p.raw[test + 1] !== a ||
          p.raw[jump] !== (RegOp.JMP as number)) return null
        const exit = jump + 4 + p.raw[jump + 2]! * 4
        const back = exit - 4
        if (exit > to || back <= jump || p.raw[back] !== (RegOp.JMP as number) ||
          back + 4 + p.raw[back + 2]! * 4 !== test) return null
        const count = p.raw[test + 3]!
        if (count < 1 || count > 16) return null
        const body = range(jump + 4, back)
        if (body === null) return null
        const init = `do local _it=${reg(a)};if type(_it)=="table" then local _v={${ctx.names.pcall}(${ctx.names.getmeta},_it)};if _v[1] and type(_v[2])=="table" and _v[2].__iter then ${reg(a)},${reg(a + 1)},${reg(a + 2)}=_v[2].__iter(_it) else ${reg(a)},${reg(a + 1)},${reg(a + 2)}=${ctx.names.next},_it,nil end end end`
        const assign = Array.from({ length: count }, (_, i) => `${reg(a + 3 + i)}=_v[${i + 1}]`).join(';')
        if (loopResultsDead(p, exit, a + 3, count, ctx)) {
          const vars = Array.from({ length: count }, (_, i) => `_v${i + 1}`)
          const stores = vars.map((v, i) => `${reg(a + 3 + i)}=${v}`).join(';')
          const fallback = `while true do local _v={${reg(a)}(${reg(a + 1)},${reg(a + 2)})};${assign};if _v[1]==nil then break end;${reg(a + 2)}=_v[1]${body ? ';' + body : ''} end`
          parts.push(`${init};if type(${reg(a)})=="function" then for ${vars.join(',')} in ${reg(a)},${reg(a + 1)},${reg(a + 2)} do ${reg(a + 2)}=_v1;${stores}${body ? ';' + body : ''} end else ${fallback} end`)
        } else {
          parts.push(`${init};while true do local _v={${reg(a)}(${reg(a + 1)},${reg(a + 2)})};${assign};if _v[1]==nil then break end;${reg(a + 2)}=_v[1]${body ? ';' + body : ''} end`)
        }
        q = exit
        continue
      }
      if (op === (RegOp.FORPREP as number)) {
        const last = q + 4 + b * 4
        const loop = p.raw[last]
        if (last <= q || last + 4 > to || p.raw[last + 1] !== a ||
          (loop !== SYN.FORLOOP1 && loop !== (RegOp.FORLOOP as number)) ||
          last + 4 + p.raw[last + 2]! * 4 !== q + 4) return null
        const body = range(q + 4, last)
        if (body === null) return null
        const step = loop === SYN.FORLOOP1 ? '1' : reg(a + 2)
        const inc = nativeArithmetic(renderCtx, 0, reg(a), step)
        const init = nativeArithmetic(renderCtx, 1, reg(a), step)
        const test = loop === SYN.FORLOOP1
          ? compare(2, reg(a), reg(a + 1))
          : `(0<${step} and ${compare(2, reg(a), reg(a + 1))}) or (not (0<${step}) and ${compare(2, reg(a + 1), reg(a))})`
        parts.push(`${reg(a)}=${init};while true do ${reg(a)}=${inc};if not (${test}) then break end;${reg(a + 3)}=${reg(a)}${body ? ';' + body : ''} end`)
        q = last + 4
        continue
      }
      if (FUSED_JMP_OPS.has(op)) {
        if (p.raw[q + 4] !== (RegOp.JMP as number)) return null
        const fall = q + 8
        const dest = fall + p.raw[q + 6]! * 4
        if (dest < fall || dest > to) return null
        let thenEnd = dest, join = dest
        if (dest - 4 >= fall && p.raw[dest - 4] === (RegOp.JMP as number)) {
          const target = dest + p.raw[dest - 2]! * 4
          if (target > dest && target <= to) { thenEnd = dest - 4; join = target }
        }
        const yes = range(fall, thenEnd), no = range(dest, join)
        if (yes === null || no === null) return null
        const kind = op === (RegOp.FUSED_EQ_JMP as number) ? 0
          : op === (RegOp.FUSED_LT_JMP as number) ? 1 : op === (RegOp.FUSED_LE_JMP as number) ? 2 : -1
        const set = op === (RegOp.FUSED_TESTSET_JMP as number)
        const test = kind >= 0 ? `${compare(kind, directOperand(b, ctx), directOperand(c, ctx))}~=(${a}~=0)`
          : `(not ${reg(set ? b : a)})==(${c}~=0)`
        const other = [set ? `${reg(a)}=${reg(b)}` : '', no].filter(Boolean).join(';')
        const invert = makeRng(ctx.seed).fork(`branch-shape:${p.id}:${q}`).int(2) === 1
        parts.push(invert
          ? `if not (${test}) then ${other || 'do end'} else ${yes || 'do end'} end`
          : `if ${test} then ${yes || 'do end'}${other ? ' else ' + other : ''} end`)
        q = join
        continue
      }
      return null
    }
    return parts.join(';')
  }
  const captured = new Set<number>()
  for (const child of p.P) for (const u of child.U) if (u[0] === 1) captured.add(u[1]! + 1)
  for (let start = 0; start < p.raw.length; start += 4) {
    if (p.raw[start] !== (RegOp.FORPREP as number)) continue
    const last = start + 4 + p.raw[start + 2]! * 4
    if (last <= start || last >= p.raw.length || last - start > 1024) continue
    const text = range(start, last + 4)
    if (!text || !text.includes('while true do')) continue
    const random = makeRng(ctx.seed).fork(`loop-registers:${p.id}:${start}`)
    const regs = random.shuffle([...new Set([...text.matchAll(/st\.R\[(\d+)\]/g)].map(m => Number(m[1])).filter(r => !captured.has(r)))].sort((a, b) => a - b))
    const aliases = new Map(regs.map((r, i) => [r, `_l${i + 1}`]))
    const body = text.replace(/st\.R\[(\d+)\]/g, (m, r: string) => aliases.get(Number(r)) ?? m)
    const decl = regs.length ? `local ${regs.map(r => aliases.get(r)).join(',')}=${regs.map(r => `st.R[${r}]`).join(',')};` : ''
    const write = regs.map(r => `st.R[${r}]=${aliases.get(r)}`).join(';')
    entries.push(`[${start + 1}]=function(st) ${decl}${[body, write, `st.ip=${last + 5}`].filter(Boolean).join(';')} end`)
  }
  return entries
}

function buildNativeControlLoops(p: ProtoPlan, ctx: Ctx): string[] {
  if (ctx.level === 'debug') return []
  const entries: string[] = []
  const renderCtx = { ...ctx, opaqueNative: false }
  const compare = (kind: number, a: string, b: string): string => `((${a})${['==', '<', '<='][kind]}(${b}))`
  const reg = (i: number): string => `st.R[${i + 1}]`
  for (let start = 0; start < p.raw.length; start += 4) {
    if (p.raw[start] !== (RegOp.FORPREP as number)) continue
    const last = start + 4 + p.raw[start + 2]! * 4
    if (last <= start || last >= p.raw.length || last - start > 1024) continue
    const lastOp = p.raw[last]!
    if (lastOp !== SYN.FORLOOP1 && lastOp !== (RegOp.FORLOOP as number)) continue
    if (p.raw[last + 1] !== p.raw[start + 1] || last + 4 + p.raw[last + 2]! * 4 !== start + 4) continue
    const end = last + 4
    const nodes = new Map<number, { text: string; targets: number[] }>()
    const leaders = new Set<number>([start])
    let hasControl = false
    let valid = true
    const transition = (targets: number[], text: string): { text: string; targets: number[] } => ({ text, targets })
    for (let q = start; q < end;) {
      const op = p.raw[q]!, a = p.raw[q + 1]!, b = p.raw[q + 2]!, c = p.raw[q + 3]!
      let node: { text: string; targets: number[] }
      const text = renderControlDirectOp(op, a, b, c, renderCtx)
      if (text !== null) {
        node = transition([], text)
        nodes.set(q, node)
        q += 4
        continue
      }
      if (op === (RegOp.LOADBOOL as number)) {
        node = transition([q + (c !== 0 ? 8 : 4)], `${reg(a)}=${b !== 0 ? 'true' : 'false'}`)
        hasControl = true
      } else if (op === (RegOp.JMP as number) || op === (RegOp.FORPREP as number)) {
        const dest = q + 4 + b * 4
        const prep = op === (RegOp.FORPREP as number) ? `${reg(a)}=${nativeArithmetic(renderCtx, 1, reg(a), reg(a + 2))}` : ''
        node = transition([dest], prep)
        if (q !== start) hasControl = true
      } else if (op === SYN.FORLOOP1 || op === (RegOp.FORLOOP as number)) {
        const dest = q + 4 + b * 4
        const step = op === SYN.FORLOOP1 ? '1' : reg(a + 2)
        const inc = nativeArithmetic(renderCtx, 0, reg(a), step)
        const condition = op === SYN.FORLOOP1
          ? compare(2, reg(a), reg(a + 1))
          : `(0<${step} and ${compare(2, reg(a), reg(a + 1))}) or (not (0<${step}) and ${compare(2, reg(a + 1), reg(a))})`
        node = transition([dest, q + 4], `${reg(a)}=${inc};${condition}`)
        if (q !== last) hasControl = true
      } else if (FUSED_JMP_OPS.has(op) || COND_BRANCHES.has(op)) {
        const fused = FUSED_JMP_OPS.has(op)
        if (fused && p.raw[q + 4] !== (RegOp.JMP as number)) { valid = false; break }
        const kind = op === (RegOp.EQ as number) || op === (RegOp.FUSED_EQ_JMP as number) ? 0
          : op === (RegOp.LT as number) || op === (RegOp.FUSED_LT_JMP as number) ? 1
          : op === (RegOp.LE as number) || op === (RegOp.FUSED_LE_JMP as number) ? 2 : -1
        const testSet = op === (RegOp.TESTSET as number) || op === (RegOp.FUSED_TESTSET_JMP as number)
        const test = kind >= 0
          ? `${compare(kind, directOperand(b, ctx), directOperand(c, ctx))}~=(${a}~=0)`
          : `(not ${reg(testSet ? b : a)})==(${c}~=0)`
        const fall = q + (fused ? 8 : 4)
        const skip = q + 8 + (fused ? p.raw[q + 6]! * 4 : 0)
        const move = testSet ? `${reg(a)}=${reg(b)};` : ''
        node = transition([fused ? fall : q + 8, fused ? skip : fall], `@test:${test}|@move:${move}`)
        hasControl = true
      } else {
        valid = false
        break
      }
      if (node.targets.some(t => t < start || t > end || t % 4 !== 0)) { valid = false; break }
      nodes.set(q, node)
      for (const target of node.targets) if (target < end) leaders.add(target)
      const next = q + (FUSED_JMP_OPS.has(op) ? 8 : 4)
      if (next < end) leaders.add(next)
      q = next
    }
    if (!valid || !hasControl) continue
    if ([...leaders].some(t => !nodes.has(t))) continue
    const ordered = [...leaders].sort((a, b) => a - b)
    const random = makeRng(ctx.seed).fork(`control-loop:${p.id}:${start}`)
    const ids = random.shuffle(ordered.map((_, i) => i + 1))
    const idOf = new Map(ordered.map((q, i) => [q, ids[i]!]))
    const destination = (q: number): string => q === end ? 'nil' : String(idOf.get(q)!)
    const blocks: { id: number; text: string }[] = []
    for (const leader of ordered) {
      const parts: string[] = []
      let q = leader
      while (q < end) {
        if (q !== leader && leaders.has(q)) { parts.push(`_pc=${destination(q)}`); break }
        const node = nodes.get(q)
        if (!node) { valid = false; break }
        const op = p.raw[q]!
        if (node.targets.length === 0) {
          if (node.text) parts.push(node.text)
          q += 4
          continue
        }
        if (node.text.startsWith('@test:')) {
          const split = node.text.indexOf('|@move:')
          const test = node.text.slice(6, split)
          const move = node.text.slice(split + 7)
          parts.push(`if ${test} then _pc=${destination(node.targets[0]!)} else ${move}_pc=${destination(node.targets[1]!)} end`)
        } else if (op === SYN.FORLOOP1 || op === (RegOp.FORLOOP as number)) {
          const split = node.text.lastIndexOf(';')
          parts.push(node.text.slice(0, split), `if ${node.text.slice(split + 1)} then ${reg(p.raw[q + 1]! + 3)}=${reg(p.raw[q + 1]!)};_pc=${destination(node.targets[0]!)} else _pc=${destination(node.targets[1]!)} end`)
        } else {
          if (node.text) parts.push(node.text)
          parts.push(`_pc=${destination(node.targets[0]!)}`)
        }
        break
      }
      blocks.push({ id: idOf.get(leader)!, text: parts.join(';') })
    }
    if (!valid || blocks.some(b => b.text.includes('undefined'))) continue
    const dispatch = random.shuffle(blocks).map((block, i) => `${i === 0 ? 'if' : 'elseif'} _pc==${block.id} then ${block.text}`).join(' ')
    const captured = new Set<number>()
    for (const child of p.P) for (const u of child.U) if (u[0] === 1) captured.add(u[1]! + 1)
    const regs = random.shuffle([...new Set([...dispatch.matchAll(/st\.R\[(\d+)\]/g)].map(m => Number(m[1])).filter(r => !captured.has(r)))].sort((a, b) => a - b))
    const aliases = new Map(regs.map((r, i) => [r, `_l${i + 1}`]))
    const code = dispatch.replace(/st\.R\[(\d+)\]/g, (m, r: string) => aliases.get(Number(r)) ?? m)
    const decl = regs.length ? `local ${regs.map(r => aliases.get(r)).join(',')}=${regs.map(r => `st.R[${r}]`).join(',')};` : ''
    const write = regs.map(r => `st.R[${r}]=${aliases.get(r)}`).join(';')
    const body = `${decl}local _pc=${idOf.get(start)};while _pc do ${code} else error("invalid state",0) end end;${write};st.ip=${end + 1}`
    entries.push(`[${start + 1}]=function(st) ${body} end`)
  }
  return entries
}

function buildNativeNumericLoops(p: ProtoPlan, ctx: Ctx): string[] {
  const entries: string[] = []
  const R = 'st.R'
  for (let matching = 4; matching < p.raw.length; matching += 4) {
    if (p.raw[matching] !== SYN.FORLOOP1) continue
    const matchingB = p.raw[matching + 2] ?? 0
    const forprepPos = matching + matchingB * 4
    if (forprepPos < 0 || forprepPos + 4 > matching) continue
    if (p.raw[forprepPos] !== (RegOp.FORPREP as number)) continue
    const bodyStart = forprepPos + 4
    if (bodyStart > matching) continue
    const a = p.raw[matching + 1] ?? -1
    if (a < 0 || p.raw[forprepPos + 1] !== a) continue
    const forprepB = p.raw[forprepPos + 2] ?? 0
    if (forprepPos + (forprepB + 1) * 4 !== matching) continue
    const hidden = [a, a + 1, a + 2]
    let safe = true
    const instructions: number[][] = []
    for (let q = bodyStart; q < matching; q += 4) {
      const op = p.raw[q]!
      if (!NATIVE_NUMERIC_OPS.has(op)) { safe = false; break }
      if (op === RegOp.NOP) continue
      const insA = p.raw[q + 1] ?? -1
      const insB = p.raw[q + 2] ?? 0
      const insC = p.raw[q + 3] ?? 0
      if (hidden.includes(insA)) { safe = false; break }
      const isCall = op === RegOp.CALL1 || op === RegOp.CALL2 || op === SYN.CALL1 || op === SYN.CALL2 || op === RegOp.CALL3 || op === SYN.CALL3
      if (isCall && insC !== 2) { safe = false; break }
      if (op === RegOp.MOVE && readsHiddenReg(insB, ctx, hidden)) { safe = false; break }
      if (op === RegOp.UNM && readsHiddenReg(insB, ctx, hidden)) { safe = false; break }
      if (!isCall && op !== RegOp.LOADK && op !== RegOp.MOVE && op !== RegOp.UNM) {
        if (readsHiddenReg(insB, ctx, hidden) || readsHiddenReg(insC, ctx, hidden)) { safe = false; break }
      }
      instructions.push([op, insA, insB, insC])
    }
    if (!safe) continue
    const optimized = combineProducerMove(instructions, ctx)
    const inductionUnmodified = !instructions.some(ins => writesRegister(ins[0]!, ins[1] ?? -1, ins[2] ?? 0, a + 3))
    const iReg = inductionUnmodified ? a + 3 : -1
    const renderCtx = ctx.params.nativeLoops === 'opaque' ? { ...ctx, opaqueNative: true } : ctx
    const statements = renderOptimizedDirectOp(optimized, p, renderCtx, iReg)
    let outputIUnobservedAfter = true
    for (let q = matching + 4; q < p.raw.length; q += 4) {
      const restOp = p.raw[q]!
      const restA = p.raw[q + 1] ?? -1
      const restB = p.raw[q + 2] ?? 0
      const restC = p.raw[q + 3] ?? 0
      if (readsRegConservative(restOp, restA, restB, restC, a + 3, ctx.rkOffset)) { outputIUnobservedAfter = false; break }
      if (writesRegister(restOp, restA, restB, a + 3)) break
    }
    const keepPrologue = !inductionUnmodified || !outputIUnobservedAfter
    const prologue = `${R}[${a + 4}]=_i`
    let hoistedDecl = ''
    let hoistedWriteback = ''
    let bodyStatements = statements
    {
      const capturedRegs = new Set<number>()
      for (const child of p.P) for (const u of child.U) if (u[0] === 1) capturedRegs.add(u[1]!)
      const callRangeRegs = new Set<number>()
      for (const ins of instructions) {
        const iop = ins[0]!
        if (iop === RegOp.CALL1 || iop === SYN.CALL1) callRangeRegs.add(ins[1]!)
        else if (iop === RegOp.CALL2 || iop === SYN.CALL2) { callRangeRegs.add(ins[1]!); callRangeRegs.add(ins[1]! + 1) }
        else if (iop === RegOp.CALL3 || iop === SYN.CALL3) { callRangeRegs.add(ins[1]!); callRangeRegs.add(ins[1]! + 1); callRangeRegs.add(ins[1]! + 2) }
      }
      const accessed = new Set<number>()
      const accessPat = new RegExp(`${R.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\[(\\d+)\\]`, 'g')
      for (const stText of statements) {
        for (const m of stText.matchAll(accessPat)) {
          const reg = Number(m[1]) - 1
          if (reg === a || reg === a + 1 || reg === a + 2 || reg === a + 3) continue
          if (capturedRegs.has(reg)) continue
          if (callRangeRegs.has(reg)) continue
          accessed.add(reg)
        }
      }
      if (accessed.size > 0) {
        const written = new Set<number>()
        for (const ins of instructions) {
          if (ins[0] === RegOp.SETTABLE) continue
          written.add(ins[1]!)
        }
        const hoistList = [...accessed].sort((x, y) => x - y)
        const escR = R.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        bodyStatements = statements.map(stText => stText.replace(new RegExp(`${escR}\\[(\\d+)\\]`, 'g'), (m: string, idx: string) => {
          const reg = Number(idx) - 1
          return accessed.has(reg) ? `_ls${reg}` : m
        }))
        hoistedDecl = `local ${hoistList.map(reg => `_ls${reg}`).join(',')}=${hoistList.map(reg => `${R}[${reg + 1}]`).join(',')};`
        const wbList = hoistList.filter(reg => written.has(reg))
        hoistedWriteback = wbList.length > 0 ? `${wbList.map(reg => `${R}[${reg + 1}]=_ls${reg}`).join(';')};` : ''
      }
    }
    const body = [...(keepPrologue ? [prologue] : []), ...bodyStatements].join(';')
    const aliasedBody = body.split('st.K').join('_Kw')
    const arithmetic = renderCtx.opaqueNative ? nativeArithmeticTable(ctx) : ''
    const generated = `${arithmetic}${hoistedDecl}local _Kw=st.K;for _i=${R}[${a + 1}],${R}[${a + 2}] do ${aliasedBody} end;${hoistedWriteback}st.ip=${matching + 4 + 1}`
    entries.push(`[${forprepPos + 1}]=function(st) ${generated} end`)
  }
  return entries
}

function buildSuperblocks(p: ProtoPlan, ctx: Ctx): string {
  if (ctx.params.superblockMax <= 0) return '{}'
  return `{${superblockEntries(p, ctx).join(',')}}`
}

function superblockEntries(p: ProtoPlan, ctx: Ctx): string[] {
  if (ctx.params.superblockMax <= 0) return []
  const n = ctx.names
  const entries: string[] = []
  for (const [start, len] of p.superblocks.entries()) {
    const regs = fusedRegisters(p.raw, start, len, ctx)
    const decls = regs.length ? `r${regs.map(r => r + 1).join(',r')}=${regs.map(r => `st.R[${r + 1}]`).join(',')}` : ''
    const stmts: string[] = []
    let branched = false
    for (let j = 0; j < len; j++) {
      const q = start + j * 4
      const op = p.raw[q]!
      const a = p.raw[q + 1]!, b = p.raw[q + 2]!, c = p.raw[q + 3]!
      const jumped = j + 1 < len && COND_BRANCHES.has(op) && p.raw[q + 4] === (RegOp.JMP as number)
      if (FUSED_JMP_OPS.has(op) && j + 1 < len && p.raw[q + 4] === (RegOp.JMP as number)) {
        stmts.push(fusedTermSB(op, a, b, c, p.raw[q + 6]!, ctx))
        j++
        branched = true
      } else if (j === len - 1 && BRANCH_TERMS.has(op)) {
        stmts.push(fusedBranch(op, a, b, c, ctx))
        branched = true
      } else if (jumped) {
        stmts.push(fusedCondJump(op, a, b, c, p.raw[q + 6]!, ctx))
        j++
        branched = true
      } else if (j === len - 1 && op === (RegOp.JMP as number)) {
        stmts.push(fusedJmp(b, ctx))
        branched = true
      } else {
        stmts.push(fusedOp(op, a, b, c, ctx))
      }
    }
    const writtenRegs = regs.filter(r => {
      for (let j = 0; j < len; j++) {
        const q = start + j * 4
        if (writesRegister(p.raw[q]!, p.raw[q + 1]!, p.raw[q + 2]!, r)) return true
      }
      return false
    })
    const writes = writtenRegs.map(r => `st.R[${r + 1}]=r${r + 1}`).join(';')
    const ipSet = branched ? '' : `st.ip=${start + 1 + 4 * len};`
    const krefs = [...new Set(p.raw.slice(start, start + 4 * len).filter((_, i) => i % 4 === 2 || i % 4 === 3).filter(v => v >= ctx.rkOffset))]
    const diag = typeof process !== 'undefined' && process.env?.VM2_SB_DIAG
      ? stmts.map((_, j) => {
          const q = start + j * 4
          const op = p.raw[q]!
          if (op < (RegOp.ADD as number) || op > (RegOp.IDIV as number)) return ''
          const a = operand(p.raw[q + 2]!, ctx)
          const b = operand(p.raw[q + 3]!, ctx)
          return `if ${a}==nil or ${b}==nil then error("SBOP ${start} ${j}") end;`
        }).join('')
      : ''
    const pre = branched ? `st.ip=${start + 1 + 4 * len};` : ''
    entries.push(`[${start + 1}]=function(st) ${decls ? `local ${decls};` : ''}${diag}${pre}${stmts.filter(Boolean).join(';')};${ipSet}${writes} end`)
  }
  const budget = ctx.sbBudget ?? 0
  if (budget > 0 && entries.length > 1) {
    const weights = blockWeights(p.raw)
    const weighted = [...p.superblocks.entries()].map(([start, len], idx) => {
      let w = 0
      for (let k = start / 4; k < (start + 4 * len) / 4; k++) w += weights[k]!
      return { idx, w, len: entries[idx]!.length }
    }).sort((x, y) => y.w - x.w || x.idx - y.idx)
    const keep = new Set<number>()
    let total = 0
    for (const item of weighted) {
      if (keep.size > 0 && total + item.len > budget) continue
      keep.add(item.idx)
      total += item.len
    }
    return entries.filter((_, idx) => keep.has(idx))
  }
  return entries
}

function digestParams(seed: number): { mul: number; mod: number; init: number } {
  const rng = makeRng(seed).fork('digest')
  const mod = [2147483647, 2147483629, 2147483587, 2147483579][rng.int(4)]!
  const mul = 2 * (8 + rng.int(56)) + 1
  const init = rng.int(1000003)
  return { mul, mod, init }
}

function protoCodeHash(ctx: Ctx, p: ProtoPlan): number {
  const { mul, mod, init } = digestParams(ctx.seed)
  let h = init
  let eff = 0
  let eff2 = 0
  let curBlock = -1
  const lop = layoutForPid(ctx, p.id)[3]!
  for (let i = 0; i < p.code.length; i++) {
    let w = p.code[i]!
    const blk = Math.floor(i / 64)
    if (blk !== curBlock) {
      curBlock = blk
      eff = (eff ^ p.bk[blk % p.bk.length]!) >>> 0
      eff2 = ctx.params.fold ? (eff * ctx.foldMul) % 65536 : 0
    }
    if (ctx.params.fold && i % 4 === lop) w = (w ^ eff ^ ((i - (i % 4)) * ctx.foldMul % 65536)) >>> 0
    else if (ctx.params.fold && w >= 0) w = (w ^ ((eff2 + (i - (i % 4)) * ctx.foldAdd) % 65536)) >>> 0
    h = (h * mul + (w % mod)) % mod
  }
  for (const w of p.bk) h = (h * mul + (w % mod)) % mod
  return h
}

function protoDigestInit(ctx: Ctx): number {
  return digestParams(ctx.seed).init
}

function protoDigest(ctx: Ctx, pp: ProtoPlan): number {
  const { mul, mod } = digestParams(ctx.seed)
  let h = protoDigestInit(ctx)
  let eff = 0
  let eff2 = 0
  let curBlock = -1
  const codeArr = ctx.hybrid?.nativeFns.has(pp.id) ? [] : pp.code
  for (let i = 0; i < codeArr.length; i++) {
    let w = codeArr[i]!
    const blk = Math.floor(i / 64)
    if (blk !== curBlock) { curBlock = blk; eff = (eff ^ pp.bk[blk % pp.bk.length]!) >>> 0; eff2 = ctx.params.fold ? (eff * ctx.foldMul) % 65536 : 0 }
    if (ctx.params.fold && i % 4 === layoutForPid(ctx, pp.id)[3]!) w = (w ^ eff ^ ((i - (i % 4)) * ctx.foldMul % 65536)) >>> 0
    else if (ctx.params.fold && w >= 0) w = (w ^ ((eff2 + (i - (i % 4)) * ctx.foldAdd) % 65536)) >>> 0
    h = (h * mul + (w % mod)) % mod
  }
  for (const w of pp.bk) h = (h * mul + (w % mod)) % mod
  for (const v of pp.K) {
    const tag = v === null || v === undefined ? 0 : typeof v === 'number' ? 1 : typeof v === 'string' ? 2 : 3
    h = (h * mul + tag) % mod
    if (typeof v === 'string') h = (h * mul + v.length) % mod
    if (typeof v === 'number') {
      const bytes = new Uint8Array(8)
      new DataView(bytes.buffer).setFloat64(0, v, true)
      for (const byte of bytes) h = (h * mul + byte) % mod
    }
    else if (typeof v === 'string') for (let i = 0; i < v.length; i++) h = (h * mul + (v.charCodeAt(i) & 0xFF)) % mod
    else if (typeof v === 'boolean') h = (h * mul + (v ? 1 : 0)) % mod
  }
  return h
}

function vdKeyParams(seed: number): { a: number; b: number; c: number } {
  const r = makeRng(seed).fork('vdkey')
  return { a: 2 * (8 + r.int(56)) + 1, b: 2 * (64 + r.int(64)) + 1, c: 2 * (8 + r.int(56)) + 1 }
}

function protoVdKey(ctx: Ctx, pid: number): number {
  const vk = vdKeyParams(ctx.seed)
  return (protoDigestInit(ctx) * vk.a + pid * vk.b + ctx.foldMul * vk.c + ctx.foldAdd) % digestParams(ctx.seed).mod
}

function protoVdEncoded(ctx: Ctx, pp: ProtoPlan): number {
  return (protoDigest(ctx, pp) ^ protoVdKey(ctx, pp.id)) >>> 0
}

function poolKeyFor(ctx: Ctx, p: ProtoPlan): number {
  return (protoCodeHash(ctx, p) * 31 + p.id * 7919 + (ctx.seed % seedSpaceFor(ctx.seed)) + (protoDigest(ctx, p) % seedSpaceFor(ctx.seed))) % seedSpaceFor(ctx.seed)
}

function serializeProto(p: ProtoPlan, slots: Record<Slot, number>, ctx: Ctx): string {
  const parts = new Array<string>(SLOTS.length).fill('nil')
  const kArray = `{${p.K.map((v, i) => emitConstant(v, constantRng(ctx.seed, `proto${p.id}`, i), ctx.names.sd)).join(',')}}`
  const poolStr = ctx.level === 'debug' ? null : encodeConstPool(p.K, poolKeyFor(ctx, p), p.bk, ctx.seed, poolModFor(ctx.seed, p.K))
  if (poolStr) {
    const inner = poolStr.slice(1, -1)
    let share1 = ''
    for (let i = 1; i < inner.length; i += 2) share1 += inner[i]
    parts[slots.K] = `"${share1}"`
  } else {
    parts[slots.K] = kArray
  }
  parts[slots.C] = ctx.level === 'debug' ? `{${p.code.join(',')}}` : ctx.hybrid?.nativeFns.has(p.id) ? '""' : (encodeArithCode(p.code) ?? `{${p.code.join(',')}}`)
  parts[slots.P] = p.P.length ? `{${p.P.map(x => ((ctx.flatIndex?.get(x.id) ?? 1) ^ (ctx.childMask ?? 0))).join(',')}}` : '{}'
  parts[slots.U] = p.U.length ? `{${p.U.map(u => `{${u[0]},${u[1]}}`).join(',')}}` : 'nil'
  parts[slots.N] = String(p.nParams)
  parts[slots.MR] = String(p.maxRegs)
  parts[slots.BK] = ctx.level === 'debug' ? `{${p.bk.join(',')}}` : (encodeCodeString(p.bk) ?? `{${p.bk.join(',')}}`)
  parts[slots.ID] = String(p.id)
  return `{${parts.join(',')}}`
}

function slotDecls(slots: Record<Slot, number>, names: Record<Slot, string>): string {
  return SLOTS.map(s => `local ${names[s]}=${slots[s]! + 1}`).join(';')
}

function collectProtos(p: ProtoPlan, out: ProtoPlan[]): void {
  out.push(p)
  for (const c of p.P) collectProtos(c, out)
}

function rankHotOps(protos: ProtoPlan[], count: number, ctx: Ctx): number[] {
  const score = new Map<number, number>()
  for (const p of protos) {
    const length = p.raw.length / 4
    const weight = new Array<number>(length).fill(1)
    for (let i = 0; i < length; i++) {
      const op = p.raw[i * 4]!
      if (op !== (RegOp.JMP as number) && op !== (RegOp.FORLOOP as number)) continue
      const displacement = p.raw[i * 4 + 2]!
      const target = i + displacement + 1
      if (displacement < 0 && target >= 0 && target < i) {
        for (let k = target; k <= i; k++) weight[k] = weight[k]! * 8
      }
    }
    for (let i = 0; i < length; i++) {
      const op = p.raw[i * 4]!
      score.set(op, (score.get(op) ?? 0) + weight[i]!)
    }
  }
  const tieOrder = makeRng(ctx.seed).fork('dispatch-ties').shuffle([...score.keys()])
  const tieRank = new Map(tieOrder.map((op, index) => [op, index]))
  return [...score.entries()]
    .filter(([op]) => op !== (RegOp.CLOSEUPVAL as number) && emitOp(op, ctx) !== '')
    .sort((a, b) => b[1] - a[1] || tieRank.get(a[0])! - tieRank.get(b[0])!)
    .slice(0, count)
    .map(([op]) => op)
}

function splitFunctionEntries(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let quote = ''
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (quote) {
      if (ch === '\\') i++
      else if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; continue }
    if (ch === '(' || ch === '{' || ch === '[') depth++
    else if (ch === ')' || ch === '}' || ch === ']') depth--
    else if (ch === ',' && depth === 0 && text.slice(i + 1).trimStart().startsWith('function')) {
      parts.push(text.slice(start, i))
      start = i + 1
    }
  }
  parts.push(text.slice(start))
  return parts
}

function closeBrace(line: string, open: number): number {
  let depth = 0
  let quote = ''
  for (let i = open; i < line.length; i++) {
    const ch = line[i]!
    if (quote) {
      if (ch === '\\') i++
      else if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; continue }
    if (ch === '{') depth++
    else if (ch === '}') { depth--; if (depth === 0) return i }
  }
  return -1
}

function shuffleModeTable(line: string, tableName: string, wrapperName: string, ctx: Ctx): string {
  const marker = `local ${tableName}=`
  const start = line.indexOf(marker)
  if (start < 0) return line
  const open = line.indexOf('{', start)
  if (open < 0) return line
  const close = closeBrace(line, open)
  if (close < 0) return line
  const entries = splitFunctionEntries(line.slice(open + 1, close))
  if (entries.length < 2) return line
  const order = makeRng(ctx.seed).fork(tableName).shuffle(entries.map((_, i) => i))
  const shuffled: string[] = []
  for (let k = 0; k < entries.length; k++) shuffled[order[k]!] = entries[k]!
  const permName = `${tableName.slice(0, -1)}P`
  let rest = line.slice(close + 1)
  rest = rest.replace(`local function ${wrapperName}(`, `local ${permName}={${order.map(s => s + 1).join(',')}};local function ${wrapperName}(`)
  rest = rest.split(`${tableName}[_m+1]`).join(`${tableName}[${permName}[_m+1]]`)
  return `${line.slice(0, start)}local ${tableName}={${shuffled.join(',')}}${rest}`
}

function buildRuntime(ctx: Ctx, plan: ProtoPlan, enc: number[], enc2: number[], enc3: number[], kMax: number): string {
  const foldMul = ctx.foldMul ?? ((((ctx.seed ^ 0x45d9f3b) >>> 0) % 20000) * 2 + 10001)
  const vk = vdKeyParams(ctx.seed)
  const foldAdd = ctx.foldAdd ?? ((((ctx.seed ^ 0x119de1f3) >>> 0) % 251) + 7)
  const n = ctx.names
  const L: string[] = []
  const hv = (field: string, fallback: string): string => ctx.hostKeys?.has(field) ? `${n.hostT}[${ctx.hostKeys.get(field)}]` : fallback
  L.push(`local ${n.unpack}=${hv('unpack', 'table.unpack or unpack')}`)
  L.push(`local ${n.pack}=${hv('pack', 'table.pack or function(...)return {n=select("#",...),...} end')}`)
  L.push(`local ${n.create}=${hv('create', 'table.create or function(c,v)local t={}for i=1,c do t[i]=v end return t end')}`)
  L.push(`local ${n.bxor}=${hv('bxor', BXOR_EXPR)}`)
  L.push(`local ${n.pcall}=${hv('pcall', 'pcall')};local ${n.xpcall}=${hv('xpcall', 'xpcall')};local ${n.select}=${hv('select', 'select')};local ${n.type}=${hv('type', 'type')}`)
  L.push(`local ${n.concat}=${hv('concat', 'table.concat')};local ${n.floor}=${hv('floor', 'math.floor')};local ${n.ipairs}=${hv('ipairs', 'ipairs')};local ${n.tostring}=${hv('tostring', 'tostring')}`)
  L.push(`local ${n.rawget}=${hv('rawget', 'rawget')};local ${n.setmeta}=${hv('setmeta', 'setmetatable')};local ${n.getmeta}=${hv('getmeta', 'getmetatable')};local ${n.next}=${hv('next', 'next')};local ${n.substr}=${hv('substr', 'string.sub')}`)
  L.push(slotDecls(ctx.slots, ctx.slotNames))
  L.push(`local ${n.genv}=(function() local a=type(getfenv)=="function" and getfenv(0) or nil if a and a.pcall then return a end local b=type(getgenv)=="function" and getgenv() or nil if b and b.pcall then return b end return _G end)()`)
  L.push(`local ${n.env}=setmetatable({},{__index=function(_,k) local v=${n.genv}[k]; if v~=nil then return v end; local g=(type(getfenv)=="function" and getfenv(0)) or _G; return g[k] end,__newindex=function(t,k,v) rawset(t,k,v) end})`)
  L.push(`local POISON={n=0,acc=0};local _pn=0;local _S=0`)
  L.push(`local _bcap={n=0,k=${1 + (ctx.seed % bcapFor(ctx.seed).kmod)}};local function _borc(p)_bcap.n=(_bcap.n+1)%${bcapFor(ctx.seed).mod};_S=(_S*${bcapFor(ctx.seed).smul}+(_bcap.k+_bcap.n*${bcapFor(ctx.seed).mul}+p*${bcapFor(ctx.seed).pmul})%${bcapFor(ctx.seed).smod})%${bcapFor(ctx.seed).smod} end`)
  L.push(`do local _fp=0;if type(${n.genv}[${emitString('bit32', constantRng(ctx.seed, 'envfp', 0), n.sd)}])=="table" then _fp=_fp+1 end;if type(${n.genv}[${emitString('buffer', constantRng(ctx.seed, 'envfp', 1), n.sd)}])=="table" then _fp=_fp+2 end;if type(${n.genv}[${emitString('task', constantRng(ctx.seed, 'envfp', 2), n.sd)}])=="table" then _fp=_fp+4 end;if type(${n.genv}[${emitString('getgenv', constantRng(ctx.seed, 'envfp', 3), n.sd)}])=="function" then _fp=_fp+8 end;local _dbg=${n.genv}[${emitString('debug', constantRng(ctx.seed, 'envfp', 4), n.sd)}];if type(_dbg)=="table" and type(_dbg[${emitString('getinfo', constantRng(ctx.seed, 'envfp', 5), n.sd)}])=="function" then _fp=_fp+16 end;if type(${n.genv}[${emitString('coroutine', constantRng(ctx.seed, 'envfp', 6), n.sd)}])=="table" then _fp=_fp+32 end;_S=(_S*33+_fp)%2147483647 end`)

  const encInit = (arr: number[]): string => {
    if (ctx.level === 'debug') return `{${arr.join(',')}}`
    const s = encodeCodeString(arr)
    return s ? `${n.codeDec}(${s})` : `{${arr.join(',')}}`
  }
  L.push(`local _e1=${encInit(enc)};local _e2=${encInit(enc2)};local _e3=${encInit(enc3)}`)
  const decoyRevRng = makeRng(ctx.seed).fork('revdecoy')
  const decoyRevPairs: Array<[number, number]> = []
  const decoyRevUsed = new Set<number>()
  const decoyRevCount = 8 + decoyRevRng.int(16)
  for (let i = 0; i < decoyRevCount; i++) {
    let key = OP_COUNT * 3 + 1 + i * 7 + decoyRevRng.int(6)
    while (decoyRevUsed.has(key)) key++
    decoyRevUsed.add(key)
    decoyRevPairs.push([key, decoyRevRng.int(OP_COUNT)])
  }
  L.push(`local _rev={};for _i=1,${OP_COUNT} do _rev[_e1[_i]]=_i-1;_rev[_e2[_i]]=_i-1;_rev[_e3[_i]]=_i-1 end;${decoyRevPairs.map(([key, op]) => `_rev[${key}]=${op}`).join(';')}`)
  if (ctx.params.shuffle && ctx.level !== 'debug') {
    const layFlat = LAYOUT_PERMS.flatMap(pm => [pm[0]! + 1, pm[1]! + 1, pm[2]! + 1, pm[3]! + 1])
    const layEnc = encodeCodeString(layFlat)
    L.push(layEnc ? `local _layT={};local _lt=${n.codeDec}(${layEnc});for _i=1,${LAYOUT_PERMS.length} do _layT[_i]={_lt[_i*4-3],_lt[_i*4-2],_lt[_i*4-1],_lt[_i*4]} end` : `local _layT={${LAYOUT_PERMS.map(pm => `{${pm[0]! + 1},${pm[1]! + 1},${pm[2]! + 1},${pm[3]! + 1}}`).join(',')}}`)
  }
  const hookBase = [99, 108, 114, 67, 76, 82]
  const hookOff = ctx.seed % hookBase.length
  const hookMask = [...hookBase.slice(hookOff), ...hookBase.slice(0, hookOff)]
  const hookExtraRng = makeRng(ctx.seed).fork('hookextra')
  const hookSet = new Set(hookMask)
  const hookTotal = hookMask.length + 4 + hookExtraRng.int(6)
  while (hookSet.size < hookTotal) hookSet.add(1 + hookExtraRng.int(255))
  L.push(`local _hookBad={${[...hookSet].map(byte => `[${byte}]=true`).join(',')}}`)
  const nativeCheck = 1024 + makeRng(ctx.seed).fork('ycheck').int(4096)
  L.push(`local _tw=task and task.wait;local _oc=os and os.clock;local _yt=_oc and _oc() or 0;local _yc=${nativeCheck};local _yv=0;local _hb=string and string.byte;local _hc=string and string.char;local _hs=math and math.sqrt;local _hct=table and table.concat;local _hup=table and table.unpack;local _hsb=string and string.sub;local _hfm=math and math.fmod;local _vdcList,_vdkList,_vdpList,_vdbkList,_vdiX,_vri,_vdsList,_vdK,_psList={}, {}, {}, {}, {}, 0,{},{},{};local _live={}`)
  L.push(`local function _kmrg(_a,_b) if _b==nil or _b==false then return _a end local _t={} for _j=1,#_b do _t[#_t+1]=string.sub(_b,_j,_j);_t[#_t+1]=string.sub(_a,_j,_j) end return table.concat(_t) end`)
  L.push(`local function _mband(_a,_b) local _r=0 local _p=1 for _i=1,31 do local _x=_a%2 local _y=_b%2 if _x*_y~=0 then _r=_r+_p end _a=(_a-_x)/2 _b=(_b-_y)/2 _p=_p*2 end return _r end;local function _madd(_a,_b) if _a<0 then _a=_a+2147483647 end if _b<0 then _b=_b+2147483647 end return ${n.bxor}(_a,_b)+2*_mband(_a,_b) end`)
  const arithFns = [
    'function(_a,_b) return _a+_b end', 'function(_a,_b) return _a-_b end', 'function(_a,_b) return _a*_b end',
    'function(_a,_b) return _a/_b end', 'function(_a,_b) return _a%_b end', 'function(_a,_b) return _a^_b end',
    ctx.params.lua51 ? 'function(_a,_b) return math.floor(_a/_b) end' : 'function(_a,_b) return _a//_b end', 'function(_a,_b) return -_a end', 'function(_a,_b) return not _a end',
    'function(_a,_b) return #_a end',
  ]
  const arithSlot = ctx.arithSlot ?? arithFns.map((_, k) => k)
  const arithEntries: string[] = []
  for (let k = 0; k < arithFns.length; k++) arithEntries[arithSlot[k]!] = arithFns[k]!
  const scalarLines: string[] = []
  scalarLines.push(`local _arithT={${arithEntries.join(',')}};local _arithP={${arithSlot.map(s => s + 1).join(',')}};local function _arith(_a,_b,_k) return _arithT[_arithP[_k+1]](_a,_b) end`)
  L.push(`local function _get(_t,_k) return _t[_k] end`)
  L.push(`local function _set(_t,_k,_v) _t[_k]=_v end`)
  const cmpFns = ['function(_a,_b) return _a==_b end', 'function(_a,_b) return _a<_b end', 'function(_a,_b) return _a<=_b end']
  const cmpSlot = ctx.cmpSlot ?? cmpFns.map((_, k) => k)
  const cmpEntries: string[] = []
  for (let k = 0; k < cmpFns.length; k++) cmpEntries[cmpSlot[k]!] = cmpFns[k]!
  scalarLines.push(`local _cmpT={${cmpEntries.join(',')}};local _cmpP={${cmpSlot.map(s => s + 1).join(',')}};local function _cmp(_a,_b,_k) return _cmpT[_cmpP[_k+1]](_a,_b) end`)
  const callFns = [
    'function(_R,_f,_base,_b,_top,_pack,_unpack) return _pack(_f()) end',
    'function(_R,_f,_base,_b,_top,_pack,_unpack) return _pack(_f(_R[_base+2])) end',
    'function(_R,_f,_base,_b,_top,_pack,_unpack) return _pack(_f(_R[_base+2],_R[_base+3])) end',
    'function(_R,_f,_base,_b,_top,_pack,_unpack) return _pack(_f(_unpack(_R,_base+2,_top))) end',
    'function(_R,_f,_base,_b,_top,_pack,_unpack) return _pack(_f(_unpack(_R,_base+2,_base+_b))) end',
  ]
  const callOrder = makeRng(ctx.seed).fork('call').shuffle([0, 1, 2, 3, 4])
  const callEntries: string[] = []
  for (let k = 0; k < callFns.length; k++) callEntries[callOrder[k]!] = callFns[k]!
  scalarLines.push(`local _callT={${callEntries.join(',')}};local _callP={${callOrder.map(s => s + 1).join(',')}};local function _call(_R,_f,_base,_b,_top,_pack,_unpack) return _callT[_callP[_b>0 and (_b>3 and 5 or _b) or 4]](_R,_f,_base,_b,_top,_pack,_unpack) end`)
  L.push(...makeRng(ctx.seed).fork('scalars').shuffle(scalarLines))
  if (ctx.level !== 'debug') {
    const digestInit = protoDigestInit(ctx)
    const digestOf = (pp: ProtoPlan): number => protoDigest(ctx, pp)
    const digestProtos: ProtoPlan[] = []
    collectProtos(plan, digestProtos)
    const vdKey = (pid: number): number => protoVdKey(ctx, pid)
    const vdEncoded = (pp: ProtoPlan): number => protoVdEncoded(ctx, pp)
    const vdMask = (pp: ProtoPlan): number => makeRng(ctx.seed).fork(`vdmask:${pp.id}`).int(0x7FFFFFFE) + 1
    const vdMask2 = (pp: ProtoPlan): number => makeRng(ctx.seed).fork(`vdmask2:${pp.id}`).int(0x7FFFFFFE) + 1
    const vdStored = (pp: ProtoPlan): number => (vdEncoded(pp) ^ vdMask(pp) ^ vdMask2(pp)) >>> 0
    const vdEntries = makeRng(ctx.seed).fork('vdorder').shuffle(digestProtos.map(pp => `[${pp.id}]=${vdStored(pp)}`))
    const vdBEntries = makeRng(ctx.seed).fork('vdborder').shuffle(digestProtos.map(pp => `[${pp.id}]=${vdMask(pp)}`))
    const vdCEntries = makeRng(ctx.seed).fork('vcorder').shuffle(digestProtos.map(pp => `[${pp.id}]=${vdMask2(pp)}`))
    L.push(`local _vinit=${emitNumber(digestInit, constantRng(ctx.seed, 'digest-full-init', 0))}`)
  const dgp = digestParams(ctx.seed)
  L.push(`local function _hproto(code,K,BK) local h=_vinit;for _i=1,#code do h=math.fmod(h*${dgp.mul}+math.fmod(code[_i],${dgp.mod}),${dgp.mod}) end;for _i=1,#BK do h=math.fmod(h*${dgp.mul}+math.fmod(BK[_i],${dgp.mod}),${dgp.mod}) end;for _i=1,#K do local kv=K[_i];local t=type(kv);local tag=t==type(0) and 1 or t==type('') and 2 or t==type(true) and 3 or 0;h=math.fmod(h*${dgp.mul}+tag,${dgp.mod});if tag==2 then h=math.fmod(h*${dgp.mul}+#kv,${dgp.mod}) end;if t=="number" then local lo,hi=0,0;if kv~=kv then hi=2146959360 elseif kv==math.huge or kv==-math.huge then hi=2146435072;if kv<0 then hi=hi+2147483648 end else local sign=kv<0 or (kv==0 and 1/kv<0);local m,e=math.frexp(math.abs(kv));if m~=0 then local f;if e> -1022 then hi=(e+1022)*1048576;f=(m*2-1)*4503599627370496 else f=math.ldexp(m,e+1074) end;local upper=math.floor(f/4294967296);hi=hi+upper;lo=f-upper*4294967296 end;if sign then hi=hi+2147483648 end end;for _j=1,4 do h=math.fmod(h*${dgp.mul}+lo%256,${dgp.mod});lo=math.floor(lo/256) end;for _j=1,4 do h=math.fmod(h*${dgp.mul}+hi%256,${dgp.mod});hi=math.floor(hi/256) end elseif t=="string" then for _j=1,#kv do h=math.fmod(h*${dgp.mul}+string.byte(kv,_j),${dgp.mod}) end elseif t=="boolean" then h=math.fmod(h*${dgp.mul}+(kv and 1 or 0),${dgp.mod}) end end;return h end;local _hpk={_hproto}`)
  const scrmWidth = [65521, 65519, 65497, 65479][makeRng(ctx.seed).fork('scrm').int(4)]!
  L.push(`local function _fold(code,BK,cdStart,cdPos,pid) code._d=true;local eff=0;local oe=0;local cb=-1;local sk=(_psList[_vdiX[pid]] or _S)%65536;for _di=cdStart,#code,4 do local blk=math.floor((_di-1)/64);if blk~=cb then cb=blk;eff=${ctx.names.bxor}(eff,BK[(blk%#BK)+1]);oe=(eff*${foldMul})%65536 end;code[_di]=${ctx.names.bxor}(code[_di],${ctx.names.bxor}(${ctx.names.bxor}(eff,sk),((_di-cdPos-1)*${foldMul})%65536));oe=(eff*${foldMul}+(_di-cdPos-1)*${foldAdd})%65536;local bsh=_di-cdPos;for _k=0,3 do if bsh+_k~=_di and code[bsh+_k]>=0 then code[bsh+_k]=${ctx.names.bxor}(code[bsh+_k],oe) end end end end;local function _scrm(code,cdStart) for _di=cdStart,#code,4 do code[_di]=${ctx.names.bxor}(code[_di],(_S%${scrmWidth})+1) end end;local function _ckf(code,BK,ka,kb,lop) local eff=0;local oe=0;local cb=-1;for _di=lop,#code,4 do local blk=math.floor((_di-1)/64);if blk~=cb then cb=blk;eff=${ctx.names.bxor}(eff,BK[(blk%#BK)+1]);oe=(eff*${foldMul})%65536 end;code[_di]=${ctx.names.bxor}(code[_di],${ctx.names.bxor}(${ctx.names.bxor}(${ctx.names.bxor}(eff,ka),kb),((_di-lop)*${foldMul})%65536));oe=(eff*${foldMul}+(_di-lop)*${foldAdd})%65536;local bs=_di-lop+1;for _k=0,3 do if bs+_k~=_di and code[bs+_k]>=0 then code[bs+_k]=${ctx.names.bxor}(code[bs+_k],oe) end end end end;local _hpk2={_fold,_scrm,_ckf,_kload,_eprobe,_egate}`)
  const revMap = new Map<number, number>()
  for (let i = 0; i < OP_COUNT; i++) {
    if (enc[i] !== undefined) revMap.set(enc[i]!, i)
    if (enc2[i] !== undefined) revMap.set(enc2[i]!, i)
    if (enc3[i] !== undefined) revMap.set(enc3[i]!, i)
  }
  for (const [key, op] of decoyRevPairs) revMap.set(key, op)
  const chkP = (() => { const r = makeRng(ctx.seed).fork('chk'); return { mul: 2 * (8 + r.int(56)) + 1, mod: [2147483647, 2147483629, 2147483587][r.int(3)]!, add: 2 * (2 + r.int(20)) + 1 } })()
  let revSum = 0
  for (const [rk, rv] of revMap) revSum = (revSum + rk * (rv + 1) * chkP.mul) % chkP.mod
  let laySum = 0
  LAYOUT_PERMS.forEach((pm, i) => { for (let j = 0; j < 4; j++) laySum = (laySum + (i + 1) * (pm[j]! + 2) * chkP.mul + (j + 1) * chkP.add) % chkP.mod })
  const encSums = [enc, enc2, enc3].map(table => { let s = 0; for (let i = 0; i < OP_COUNT; i++) s = (s + (i + 1) * ((table[i] ?? 0) + 1) * chkP.mul) % chkP.mod; return s })
  if ((ctx.hybrid?.nativeFns.size ?? 0) < 3) L.push(`local _pf=function(s) POISON.n=1;_pn=1;_S=(_S*33+s)%2147483647 end;local _eprobe=function(pid) _borc(pid);if _hpk[1]~=_hproto or _hpk2[1]~=_fold or _hpk2[2]~=_scrm or _hpk2[3]~=_ckf then _pf(pid) end;local _gp=${ctx.names.genv}[${emitString('string', constantRng(ctx.seed, 'entry-probe', 0), ctx.names.sd)}];if _gp and _gp[${emitString('byte', constantRng(ctx.seed, 'entry-probe', 1), ctx.names.sd)}]~=_hb then _pf(pid) end;local _rc=0;for _rk2,_rv2 in pairs(_rev) do _rc=(_rc+_rk2*(_rv2+1)*${chkP.mul})%${chkP.mod} end;if _rc~=${revSum} then _pf(pid) end;if _layT then local _lc=0;for _lk,_lv in pairs(_layT) do if type(_lv)=="table" then for _lj=1,4 do _lc=(_lc+_lk*(_lv[_lj]+1)*${chkP.mul}+_lj*${chkP.add})%${chkP.mod} end else _lc=-1 end end;if _lc~=${laySum} then _pf(pid) end end;local _ec=0;for _i=1,${OP_COUNT} do _ec=(_ec+_i*(_e1[_i]+1)*${chkP.mul})%${chkP.mod} end;if _ec~=${encSums[0]} then _pf(pid) end;local _ec2=0;for _i=1,${OP_COUNT} do _ec2=(_ec2+_i*(_e2[_i]+1)*${chkP.mul})%${chkP.mod} end;if _ec2~=${encSums[1]} then _pf(pid) end;local _ec3=0;for _i=1,${OP_COUNT} do _ec3=(_ec3+_i*(_e3[_i]+1)*${chkP.mul})%${chkP.mod} end;if _ec3~=${encSums[2]} then _pf(pid) end end`)
  if ((ctx.hybrid?.nativeFns.size ?? 0) >= 3) L.push(`local _kload,_eprobe,_egate;local _pf=function(s) POISON.n=1;_pn=1;_S=(_S*33+s)%2147483647 end;_kload=function(pid,tab) local kk0=tab[${ctx.slotNames.K}];if type(kk0)=="string" then local _kix=_vdiX[pid];local _kc=_vdK[_kix];if _kc==false or _kc==nil then _kc=${ctx.names.kdec}(_kmrg(_vdkList[_kix],_vdsList[_kix]),(_hproto(tab[${ctx.slotNames.C}],{},tab[${ctx.slotNames.BK}])*31+pid*7919+${ctx.seed % seedSpaceFor(ctx.seed)}+${n.bxor}(_metaT[pid][7],(pid*${vk.b}+${foldMul}*${vk.c}+${foldAdd}+_vinit*${vk.a})%2147483647)%${seedSpaceFor(ctx.seed)})%${seedSpaceFor(ctx.seed)},tab[${ctx.slotNames.BK}],_metaT[pid][4]);_vdK[_kix]=_kc;_vdrop() end;if POISON.n~=0 then for _si=1,#_kc do local _sv=_kc[_si];if type(_sv)=="string" then local _so={};for _sj=1,#_sv do _so[_sj]=string.char((string.byte(_sv,_sj)+_S)%256) end;_kc[_si]=table.concat(_so) end end end;kk0=_kc;tab[${ctx.slotNames.K}]=kk0 end;return kk0 end;_eprobe=function(pid) _borc(pid);if _hpk[1]~=_hproto or _hpk2[1]~=_fold or _hpk2[2]~=_scrm or _hpk2[3]~=_ckf or _hpk2[4]~=_kload or _hpk2[5]~=_eprobe or _hpk2[6]~=_egate then _pf(pid) end;local _gp=${ctx.names.genv}[${emitString('string', constantRng(ctx.seed, 'entry-probe', 0), ctx.names.sd)}];if _gp and _gp[${emitString('byte', constantRng(ctx.seed, 'entry-probe', 1), ctx.names.sd)}]~=_hb then _pf(pid) end;local _rc=0;for _rk2,_rv2 in pairs(_rev) do _rc=(_rc+_rk2*(_rv2+1)*${chkP.mul})%${chkP.mod} end;if _rc~=${revSum} then _pf(pid) end;local _lc=0;for _lk,_lv in pairs(_layT) do if type(_lv)=="table" then for _lj=1,4 do _lc=(_lc+_lk*(_lv[_lj]+1)*${chkP.mul}+_lj*${chkP.add})%${chkP.mod} end else _lc=-1 end end;if _lc~=${laySum} then _pf(pid) end end;_hpk2[4]=_kload;_hpk2[5]=_eprobe;_egate=function(pid,tab,code,cdStart,cdPos) if not code._d then _fold(code,tab[${ctx.slotNames.BK}],cdStart,cdPos,pid) end;local kk=tab[${ctx.slotNames.K}];if not code._checked then code._checked=true;kk=_kload(pid,tab);_eprobe(pid);local _vh=_hproto(code,tab[${ctx.slotNames.K}],tab[${ctx.slotNames.BK}]);if _vh~=${ctx.names.bxor}(${ctx.names.bxor}(${ctx.names.bxor}(_metaT[pid][7],_metaT[pid][8]),_metaT[pid][9]),(pid*7919+${ctx.foldMul}*131+${ctx.foldAdd}+_vinit*31)%${digestParams(ctx.seed).mod}) then POISON.n=1;_pn=1;_S=(_S*33+_vh+pid)%2147483647;_scrm(code,cdStart) end end;return kk end;_hpk2[6]=_egate`)

    const vdcP = (() => { const r = makeRng(ctx.seed).fork('vdcp'); return { mul: 2 * (8 + r.int(56)) + 1, mod: [2147483647, 2147483629, 2147483587][r.int(3)]! } })()
    const vdInitRng = makeRng(ctx.seed).fork('vdinit')
    const vdCheckInit = ((ctx.seed ^ vdInitRng.int(0xFFFF)) >>> 0) % (999983 + vdInitRng.int(64))
    const vdSorted = makeRng(ctx.seed).fork('vdi').shuffle([...digestProtos])
    let vdCheck = vdCheckInit
    for (const pp of vdSorted) vdCheck = (vdCheck * vdcP.mul + (vdStored(pp) % vdcP.mod)) % vdcP.mod
    L.push(`local _vdi={${vdSorted.map(pp => pp.id).join(',')}};local _vdc=${emitNumber(vdCheckInit, constantRng(ctx.seed, 'digest-vd-init', 0))};for _i=1,#_vdi do _vdc=math.fmod(_vdc*${vdcP.mul}+math.fmod(_metaT[_vdi[_i]][7],${vdcP.mod}),${vdcP.mod}) end;if _vdc~=${emitNumber(vdCheck, constantRng(ctx.seed, 'digest-vd-check', 0))} then POISON.n=1;_pn=1;_S=(_S*33+math.fmod(_vdc,2147483647))%2147483647 end`)
  }
  L.push(`local _vdh={${[...(ctx.hybrid?.nativeFns.keys() ?? [])].map(id => `[${id}]=true`).join(',')}}`)
  const cacheCap = 8 + (ctx.seed % 9)
  L.push(`local _vdN=0;local _vdrop=function() _vdN=_vdN+1;if ${cacheCap}<=_vdN and #_vdpList>0 then for _wi2=1,#_vdpList do local _k2=(_vri+_wi2-1)%#_vdpList+1;if not _vdh[_vdpList[_k2]] and (_live[_vdpList[_k2]] or 0)==0 and type(_vdK[_k2])=="table" then local _wt2=_vdK[_k2];for _wj2=1,#_wt2 do _wt2[_wj2]=nil end;_vdK[_k2]=false;_vdN=_vdN-1;break end end end end`)
  const protos: ProtoPlan[] = []
  collectProtos(plan, protos)

  const khP = kHashParams(ctx.seed)

  const totalHotness = protos.reduce((a2, p) => a2 + protoHotness(p), 0)
  const sbBranches = protos.map(p => {
    if (ctx.hybrid?.nativeFns.has(p.id)) return { id: p.id, text: '', count: 0 }
    const savedBudget = ctx.sbBudget
    ctx.sbBudget = Math.max(600, Math.min(8000, Math.floor((10000 * protoHotness(p)) / Math.max(1, totalHotness))))
    const sbEntries = superblockEntries(p, ctx)
    ctx.sbBudget = savedBudget
    const numericEntries = ctx.params.nativeLoops === false ? [] : buildNativeNumericLoops(p, ctx)
    const numericKeys = new Set(numericEntries.map(e => e.match(/^\[(\d+)\]/)?.[1]))
    const structuredEntries = ctx.params.nativeLoops === false ? [] : buildStructuredControlLoops(p, ctx).filter(e => !numericKeys.has(e.match(/^\[(\d+)\]/)?.[1]))
    const structuredKeys = new Set(structuredEntries.map(e => e.match(/^\[(\d+)\]/)?.[1]))
    const controlEntries = ctx.params.nativeLoops === false ? [] : buildNativeControlLoops(p, ctx).filter(e => !numericKeys.has(e.match(/^\[(\d+)\]/)?.[1]) && !structuredKeys.has(e.match(/^\[(\d+)\]/)?.[1]))
    const nnEntries = [...numericEntries, ...structuredEntries, ...controlEntries, ...(ctx.params.nativeLoops === false || ctx.params.nativeLoops === 'opaque' ? [] : buildNativeWhileLoops(p, ctx))]
    const nnKeys = new Set(nnEntries.map(e => e.match(/^\[(\d+)\]/)?.[1]).filter(Boolean))
    const merged = [...sbEntries.filter(e => !nnKeys.has(e.match(/^\[(\d+)\]/)?.[1])), ...nnEntries]
    const joined = merged.join(',')
    const uniqueKeys = new Set(merged.map(entry => entry.match(/^\[(\d+)\]/)?.[1]).filter(Boolean))
    return { id: p.id, text: joined, count: uniqueKeys.size }
  }).filter(b => b.text.length > 0)
  L.push(`local ${n.run}`)
  if (ctx.hybrid) L.push(...ctx.hybrid.lines)
  else L.push(`local ${n.nfn}={}`)
  L.push(`local function _rkv(st,_x) if ((${ctx.rkOffset})<=(_x)) then return st.K[_x-${ctx.rkOffset - 1}] else return st.R[_x+1] end end`)
  const familyLines: string[] = []
  familyLines.push(`local _setmT={function(st,_a,_b,_c) st.R[_a+1][_rkv(st,_b)]=_rkv(st,_c) end,function(st,_a,_b,_c) ${n.env}[st.K[_b+1]]=st.R[_a+1];st.ic[1]=nil end,function(st,_a,_b,_c) local _bb=st.U[_b+1];if _bb[2] then _bb[1][_bb[2]]=st.R[_a+1] else _bb[1]=st.R[_a+1] end end};local function _setm(st,_m,_a,_b,_c) return _setmT[_m+1](st,_a,_b,_c) end`)
  familyLines.push(`local _getmT={function(st,_a,_b,_c) return _rkv(st,_b)[_rkv(st,_c)] end,function(st,_a,_b,_c) return st.K[_b+1][_rkv(st,_c)] end,function(st,_a,_b,_c) local _k=st.K[_b+1];if st.ic[1]==_k then return st.ic[2] end local _v=${n.env}[_k];st.ic[1]=_k;st.ic[2]=_v;return _v end,function(st,_a,_b,_c) local _bb=st.U[_b+1];if _bb[2] then return _bb[1][_bb[2]] else return _bb[1] end end};local function _getm(st,_m,_a,_b,_c) return _getmT[_m+1](st,_a,_b,_c) end`)
  familyLines.push(`local _retmT={function(st,_a,_b) st.rf=1 end,function(st,_a,_b) st.rv1=st.R[_a+1];st.rf=2 end,function(st,_a,_b) st.rv=${n.pack}(${n.unpack}(st.R,_a+1,_b>0 and _a+_b-1 or st.top));st.rf=5 end};local function _retm(st,_m,_a,_b) return _retmT[_m+1](st,_a,_b) end`)
  familyLines.push(`local _loadmT={function(st,_a,_b,_c) for _i=_a,_a+_b do st.R[_i+1]=nil end end,function(st,_a,_b,_c) st.R[_a+1]=(_b~=0);if _c~=0 then st.ip=st.ip+4 end end,function(st,_a,_b,_c) local _ex=st.code[st.ip+st.l0-1];st.R[_a+1]=st.K[_ex+1];st.ip=st.ip+4 end};local function _loadm(st,_m,_a,_b,_c) return _loadmT[_m+1](st,_a,_b,_c) end`)
  familyLines.push(`local _newmT={function(st,_a,_b,_c) st.R[_a+1]={} end,function(st,_a,_b,_c) st.R[_a+2]=st.R[_b+1];st.R[_a+1]=st.R[_b+1][_rkv(st,_c)] end,function(st,_a,_b,_c) if _c-_b<=1 then st.R[_a+1]=st.R[_b+1]..st.R[_c+1] else local _t={};for _i=_b,_c do _t[#_t+1]=st.R[_i+1] end;st.R[_a+1]=${n.concat}(_t) end end};local function _newm(st,_m,_a,_b,_c) return _newmT[_m+1](st,_a,_b,_c) end`)
  familyLines.push(`local _formT={function(st,_a,_b,_c) st.R[_a+1]=st.R[_a+1]-st.R[_a+3];st.ip=st.ip+_b*4 end,function(st,_a,_b,_c) local _s=st.R[_a+3];local _i=st.R[_a+1]+_s;st.R[_a+1]=_i;local _l=st.R[_a+2];if ((0)<(_s)) then if ((_i)<=(_l)) then st.ip=st.ip+_b*4;st.R[_a+4]=_i end elseif ((_l)<=(_i)) then st.ip=st.ip+_b*4;st.R[_a+4]=_i end end,function(st,_a,_b,_c) local _i=st.R[_a+1]+1;st.R[_a+1]=_i;local _l=st.R[_a+2];if _i<=_l then st.ip=st.ip+_b*4;st.R[_a+4]=_i end end};local function _form(st,_m,_a,_b,_c) return _formT[_m+1](st,_a,_b,_c) end`)
  familyLines.push(`local _auxmT={function(st,_a,_b,_c) local _it=st.R[_a+1];if ${n.type}(_it)=="table" then local _ok,_mtv=${n.pcall}(${n.getmeta},_it);if _ok and ${n.type}(_mtv)=="table" and _mtv.__iter then st.R[_a+1],st.R[_a+2],st.R[_a+3]=_mtv.__iter(_it) else st.R[_a+1]=${n.next};st.R[_a+2]=_it;st.R[_a+3]=nil end end end,function(st,_a,_b,_c) local _vc=st.vac-st.np;if ((_vc)<(0)) then _vc=0 end;local _vt={function() for _i=1,_vc do st.R[_a+_i]=st.va[st.np+_i] end;st.top=_a+_vc end,function() for _i=1,_b-1 do st.R[_a+_i]=st.va[st.np+_i] end end};_vt[_b>0 and 2 or 1]() end,function(st,_a,_b,_c) local _f=st.R[_a+1];local _s=st.R[_a+2];local _v=st.R[_a+3];local _r={_f(_s,_v)};for _i=1,_c do st.R[_a+3+_i]=_r[_i] end;if not ((_r[1])==(nil)) then st.R[_a+3]=_r[1];st.ip=st.ip+4 end end,function(st,_a,_b,_c) local _t=st.R[_a+1];local _b2=_b;if ((_b2)<(1)) then _b2=st.top-(_a+1) end;local _base=_c-1;for _i=1,_b2 do _t[_base+_i]=st.R[_a+1+_i] end end};local function _auxm(st,_m,_a,_b,_c) return _auxmT[_m+1](st,_a,_b,_c) end`)
  familyLines.push(`local _brmT={function(st,_a,_b,_c) if (_rkv(st,_b)==_rkv(st,_c))~=(_a~=0) then st.ip=st.ip+4 end end,function(st,_a,_b,_c) if (_rkv(st,_b)<_rkv(st,_c))~=(_a~=0) then st.ip=st.ip+4 end end,function(st,_a,_b,_c) if (_rkv(st,_b)<=_rkv(st,_c))~=(_a~=0) then st.ip=st.ip+4 end end,function(st,_a,_b,_c) if (_rkv(st,_b)==_rkv(st,_c))~=(_a~=0) then st.ip=st.ip+4 else st.ip=st.ip+4+st.code[st.ip+st.l1-1]*4 end end,function(st,_a,_b,_c) if (_rkv(st,_b)<_rkv(st,_c))~=(_a~=0) then st.ip=st.ip+4 else st.ip=st.ip+4+st.code[st.ip+st.l1-1]*4 end end,function(st,_a,_b,_c) if (_rkv(st,_b)<=_rkv(st,_c))~=(_a~=0) then st.ip=st.ip+4 else st.ip=st.ip+4+st.code[st.ip+st.l1-1]*4 end end,function(st,_a,_b,_c) if (not st.R[_a+1])==(_c~=0) then st.ip=st.ip+4 else st.ip=st.ip+4+st.code[st.ip+st.l1-1]*4 end end,function(st,_a,_b,_c) if (not st.R[_b+1])==(_c~=0) then st.ip=st.ip+4 else st.R[_a+1]=st.R[_b+1];st.ip=st.ip+4+st.code[st.ip+st.l1-1]*4 end end,function(st,_a,_b,_c) st.ip=st.ip+_b*4 end,function(st,_a,_b,_c) if (not st.R[_a+1])==(_c~=0) then st.ip=st.ip+4 end end,function(st,_a,_b,_c) if (not st.R[_b+1])==(_c~=0) then st.ip=st.ip+4 else st.R[_a+1]=st.R[_b+1] end end};local function _brm(st,_m,_a,_b,_c) return _brmT[_m+1](st,_a,_b,_c) end`)
  familyLines.push(`local _specmT={function(st,_a,_b,_c) st.R[_a+1]=_rkv(st,_b)*_rkv(st,_c)+_rkv(st,st.code[st.ip+st.l0-1])*_rkv(st,st.code[st.ip+st.l1-1])+_rkv(st,st.code[st.ip+st.l2-1])*_rkv(st,st.code[st.ip+4+st.l0-1]);st.ip=st.ip+8 end,function(st,_a,_b,_c) local _z=st.code[st.ip+st.l0-1];local _r=st.code[st.ip+st.l1-1];local _sr=st.code[st.ip+st.l2-1];local _v=st.R[_sr+1](_rkv(st,_b)*_rkv(st,_b)+_rkv(st,_c)*_rkv(st,_c)+_rkv(st,_z)*_rkv(st,_z));local _hr=st.code[st.ip+4+st.l0-1];st.R[_a+1]=_hr~=0 and _v-_rkv(st,_r) or _v;st.ip=st.ip+8 end,function(st,_a,_b,_c) local _y=${n.floor}(_c/512);local _z=_c%512;st.R[_a+1]=st.R[_b+1]*st.R[_b+1]+st.R[_y+1]*st.R[_y+1]+st.R[_z+1]*st.R[_z+1];st.R[_a]=st.R[_a](st.R[_a+1]) end,function(st,_a,_b,_c) st.R[_a+1]=st.R[_b+1]*st.R[_b+1]+st.R[_c+1]*st.R[_c+1];st.R[_a]=st.R[_a](st.R[_a+1]) end};local function _specm(st,_m,_a,_b,_c) return _specmT[_m+1](st,_a,_b,_c) end`)
  familyLines.push(`local _callmT={function(st,_a,_b,_c) local _f=st.R[_a+1];local _pt={function() return ${n.pack}(${n.pcall}(_f)) end,function() return ${n.pack}(${n.pcall}(_f,st.R[_a+2])) end,function() return ${n.pack}(${n.pcall}(_f,st.R[_a+2],st.R[_a+3])) end,function() return ${n.pack}(${n.pcall}(_f,${n.unpack}(st.R,_a+2,_a+_b))) end};local _r=_pt[_b>0 and (_b>3 and 4 or _b) or 4](_f);local _st2={function() for _i=1,_r.n do st.R[_a+_i]=_r[_i] end;st.top=_a+_r.n end,function() for _i=1,_c-1 do st.R[_a+_i]=_r[_i] end end};_st2[_c>0 and 2 or 1]() end,function(st,_a,_b,_c) local _f=st.R[_a+1];local _e=st.R[_a+2];local _xt={function() return ${n.pack}(${n.xpcall}(_f,_e)) end,function() return ${n.pack}(${n.xpcall}(_f,_e,st.R[_a+3])) end,function() return ${n.pack}(${n.xpcall}(_f,_e,${n.unpack}(st.R,_a+2,_a+_b))) end};local _r=_xt[_b<=2 and 1 or (_b>3 and 3 or 2)]();local _st2={function() for _i=1,_r.n do st.R[_a+_i]=_r[_i] end;st.top=_a+_r.n end,function() for _i=1,_c-1 do st.R[_a+_i]=_r[_i] end end};_st2[_c>0 and 2 or 1]() end,function(st,_a,_b,_c) local _f=st.R[_a+1];local _r=${n.pack}(_f(${n.unpack}(st.R,_a+2,_b>0 and _a+_b or st.top)));st.rv=_r;st.rf=5 end,function(st,_a,_b,_c) local _p=st.P[_b+1];if _p then local _nu={};local _ud=_p[${ctx.slotNames.U}];if _ud then for _ui,_d in ${n.ipairs}(_ud) do if _d[1]==1 then local _bx;for _oi=1,#st.open do if st.open[_oi][2]==_d[2]+1 then _bx=st.open[_oi];break end end;if not _bx then _bx={st.R,_d[2]+1};st.open[#st.open+1]=_bx end;_nu[_ui]=_bx else _nu[_ui]=st.U[_d[2]+1] end end end;local _nf;st.R[_a+1]=function(...) if _nf==nil then _nf=${n.nfn} and ${n.nfn}[_p[${ctx.slotNames.ID}]] end;if _nf then return _nf(_nu,...) end;local _id=_p[${ctx.slotNames.ID}];if _leafK[_id] then local _n=(_leafN[_id] or 0)+1;_leafN[_id]=_n;if _n%${Math.max(32, Math.floor(ctx.params.checkEvery / 4))}~=0 then if POISON.n~=0 then error("integrity",0) end;local _f=_leafP[_id][6];if _f then return _f(_leafK[_id],_nu,...) end;return _lrun(_id,_nu,...) end;_leafK[_id]=nil;_leafP[_id][5]=nil;_leafP[_id][6]=nil end;return st.run(_p[${ctx.slotNames.C}],_p[${ctx.slotNames.K}],_p[${ctx.slotNames.P}],_nu,{...},select("#",...),_p[${ctx.slotNames.MR}],_p[${ctx.slotNames.N}],_p[${ctx.slotNames.BK}],_p[${ctx.slotNames.ID}]) end end end};local function _callm(st,_m,_a,_b,_c) return _callmT[_m+1](st,_a,_b,_c) end`)
  const rfFns = [
    'function(st) return {n=0} end', 'function(st) return {n=1,st.rv1} end', 'function(st) return {n=2,st.rv1,st.rv2} end',
    'function(st) return {n=3,st.rv1,st.rv2,st.rv3} end', 'function(st) return st.rv end',
  ]
  const rfOrder = makeRng(ctx.seed).fork('rf').shuffle([0, 1, 2, 3, 4])
  const rfEntries: string[] = []
  for (let k = 0; k < rfFns.length; k++) rfEntries[rfOrder[k]!] = rfFns[k]!
  const rfSlot = rfOrder
  familyLines.push(`local _rfT={${rfEntries.join(',')}};local _rfP={${rfSlot.map(s => s + 1).join(',')}}`)
  L.push(...makeRng(ctx.seed).fork('families').shuffle(familyLines))
  const sbActive = sbBranches.some(b => b.text.length > 0)
  if (sbActive) {
    L.push(`local ${n.SBS}={${sbBranches.map(b => `[${b.id}]={${b.text}}`).join(',')}}`)
    L.push(`local _sb0T={};for _p,_t in pairs(${n.SBS}) do local _c={};for _k,_v in pairs(_t) do _c[_k]=_v end;_sb0T[_p]=_c end`)
    L.push(`local _snT={${sbBranches.map(b => `[${b.id}]=${b.count}`).join(',')}}`)
  }
  L.push(buildHandlers(ctx, enc, enc2, enc3, protos))
  L.push(`${n.run}=function(${n.code},${n.K},${n.P},${n.U},${n.va},${n.vac},${n.mr},${n.np},${n.BK},${n.pid})`)
  L.push(`local _rb1=_metaT[${n.pid}][1] or 0;local ${n.R}=${n.create}((${n.mr}>0 and ${n.mr} or 1)+_rb1+(_metaT[${n.pid}][2] or 0))`)
  L.push(`for _i=1,${n.np} do ${n.R}[_rb1+_i]=${n.va}[_i] end`)
  L.push(`if ${n.pid}==${plan.id} then ${n.R}[_rb1+${n.mr}+${RESERVED_ARG_OFFSET}]=_rev;${n.R}[_rb1+${n.mr}+${RESERVED_ARG_OFFSET}+1]=_layT;${n.R}[_rb1+${n.mr}+${RESERVED_ARG_OFFSET}+2]=_vd;${n.R}[_rb1+${n.mr}+${RESERVED_ARG_OFFSET}+3]=_vdB;${n.R}[_rb1+${n.mr}+${RESERVED_ARG_OFFSET}+4]=_vdC end`)
  L.push(`local ${n.ip}=1;local ${n.A},${n.B},${n.Cv}=0,0,0;local ${n.rf}=0;local ${n.rv}=nil;local ${n.rv1},${n.rv2},${n.rv3}=nil,nil,nil;local ${n.top}=${n.mr}+_rb1;local ${n.open}={};local ${n.ic}={};local _oa={};local _l0,_l1,_l2,_lop=2,3,4,1`)
  const stateInit = `if not _st then _st={R=${n.R},K=${n.K},code=${n.code},P=${n.P},U=${n.U},va=${n.va},vac=${n.vac},np=${n.np},ip=${n.ip},top=${n.top},rf=${n.rf},rv=${n.rv},rv1=${n.rv1},rv2=${n.rv2},rv3=${n.rv3},open=${n.open},ic=${n.ic},run=${n.run},l0=_l0,l1=_l1,l2=_l2,lop=_lop} end;`
  L.push(`local _st`)
  if (ctx.params.shuffle && ctx.level !== 'debug') {
    const seedOff = ctx.seed % 100000
    L.push(`local _layId=(${n.pid}*${layoutMul(ctx.seed)}+${layoutOff(ctx.seed)})%24;local _lt=_layT[_layId+1];_l0,_l1,_l2,_lop=_lt[1],_lt[2],_lt[3],_lt[4]`)
  }
  L.push(`local _di0,_di1,_di2,_dip=_l0-1,_l1-1,_l2-1,_lop-1`)
  L.push(`local _pm1=1+((${n.pid}*131+${n.BK}[1])%251)`)
  L.push(`local ${n.pacc}=0`)
  void kMax
  L.push(`local ${n.kl}=${n.K}`)
  const checkedRkxOps = new Set<number>()
  const needsRkx = protos.some(p => {
    for (let i = 0; i < p.raw.length; i += 4) {
      const op = p.raw[i]!
      if (checkedRkxOps.has(op)) continue
      checkedRkxOps.add(op)
      if (emitOp(op, ctx, 0).includes('_rkx(')) return true
    }
    return false
  })
  if (needsRkx) L.push(`local _rkx=function(x)if x>=${ctx.rkOffset} then return ${n.kl}[x-${ctx.rkOffset - 1}] else return ${n.R}[x+1] end end`)
  L.push(`_live[${n.pid}]=(_live[${n.pid}] or 0)+1`)
  if (ctx.params.fold) L.push(`if not ${n.code}._d then ${n.code}._d=true;local _gk=(((${n.code}._gn or 0)*${foldMul})%65536);local _sk=(_psList[_vdiX[${n.pid}]] or _S)%65536;local _eff=0;local _oe=0;local _cb=-1;for _di=_lop,#${n.code},4 do local _blk=math.floor((_di-1)/64);if _blk~=_cb then _cb=_blk;_eff=${n.bxor}(_eff,${n.BK}[(_blk%#${n.BK})+1]);_oe=(_eff*${foldMul})%65536 end;${n.code}[_di]=${n.bxor}(${n.code}[_di],${n.bxor}(${n.bxor}(${n.bxor}(_eff,_sk),_gk),((_di-_lop)*${foldMul})%65536));_oe=(_eff*${foldMul}+(_di-_lop)*${foldAdd})%65536;local _bs=_di-_lop+1;for _k=0,3 do if _bs+_k~=_di and ${n.code}[_bs+_k]>=0 then ${n.code}[_bs+_k]=${n.bxor}(${n.code}[_bs+_k],_oe) end end end end`)
  if (ctx.level !== 'debug') L.push(`local _kfull;if type(${n.kl})=="string" then local _kix=_vdiX[${n.pid}];local _found=_vdK[_kix];if _found==false or _found==nil then local _ints=${n.kdec}_i(_kmrg(_vdkList[_kix],_vdsList[_kix]),(_hproto(${n.code},{},${n.BK})*31+${n.pid}*7919+${ctx.seed % seedSpaceFor(ctx.seed)}+${n.bxor}(${n.bxor}(${n.bxor}(_metaT[${n.pid}][7],_metaT[${n.pid}][8]),_metaT[${n.pid}][9]),(${n.pid}*${vk.b}+${foldMul}*${vk.c}+${foldAdd}+_vinit*${vk.a})%${digestParams(ctx.seed).mod})%${seedSpaceFor(ctx.seed)})%${seedSpaceFor(ctx.seed)},${n.BK},_metaT[${n.pid}][4]);_found={};do local _ip=1;local _in=0;while _ip<=#_ints do local _v;_v,_ip=${n.kdec}_p(_ints,_ip);_in=_in+1;_found[_in]=_v end end;_kfull=_found;_vdK[_kix]=_found;_vdrop();do local _kc2=0;local _kh2=0;for _q2 in pairs(_found) do _kc2=_kc2+1 end;for _q2=1,#_found do local _v2=_found[_q2];local _t2=type(_v2);if _t2=="number" then _kh2=(_kh2+_q2*(math.fmod(math.floor((_v2>2e9 and 2e9 or (_v2<-2e9 and -2e9 or _v2))*1000),${khP.mod})+1)*${khP.idx})%${khP.mod} elseif _t2=="string" then local _sv2=0;for _b2=1,#_v2 do _sv2=(_sv2*${khP.mul}+string.byte(_v2,_b2))%${khP.mod} end;_kh2=(_kh2+_q2*(_sv2+1)*${khP.idx})%${khP.mod} elseif _t2=="boolean" then _kh2=(_kh2+_q2*((_v2 and 1 or 0)+1)*${khP.idx})%${khP.mod} else _kh2=(_kh2+_q2*${khP.idx})%${khP.mod} end end;if _kc2~=_metaT[${n.pid}][5] or _kh2~=_metaT[${n.pid}][6] then _pf(${n.pid}) end end end;if POISON.n~=0 then for _si=1,#_found do local _sv=_found[_si];if type(_sv)=="string" then local _so={};for _sj=1,#_sv do _so[_sj]=string.char((string.byte(_sv,_sj)+_S)%256) end;_found[_si]=table.concat(_so) end end end;${n.kl}=_found;${n.K}=_found end;if not ${n.code}._checked then ${n.code}._checked=true;_eprobe(${n.pid});local _gp=${n.genv}[${emitString('string', constantRng(ctx.seed, 'entry-probe', 0), n.sd)}];if _gp and _gp[${emitString('byte', constantRng(ctx.seed, 'entry-probe', 1), n.sd)}]~=_hb then POISON.n=1;_pn=1;_S=(_S*33+${n.pid})%2147483647 end;local _vh=_hproto(${n.code},${n.kl},${n.BK});if _vh~=${n.bxor}(${n.bxor}(${n.bxor}(_metaT[${n.pid}][7],_metaT[${n.pid}][8]),_metaT[${n.pid}][9]),(${n.pid}*${vk.b}+${foldMul}*${vk.c}+${foldAdd}+_vinit*${vk.a})%${digestParams(ctx.seed).mod}) then POISON.n=1;_pn=1;_S=(_S*33+_vh+${n.pid})%2147483647;_scrm(${n.code},_lop) end end`)
  if (ctx.level !== 'debug') L.push(`if _leafP[${n.pid}] and POISON.n==0 and ${n.code}._checked then local _lk={};for _i,_v in pairs(${n.kl}) do _lk[_i]=_v end;_leafK[${n.pid}]=_lk end`)
  if (sbActive) L.push(`local ${n.SB}=${n.SBS}[${n.pid}] or {}`)
  else L.push(`local ${n.SB}={}`)
  L.push(sbActive ? `local _sb0=_sb0T[${n.pid}] or {};local _sbi=nil` : `local _sb0={};local _sbi=nil`)
  if (sbActive) L.push(`local _sn=0;for _k,_v in pairs(${n.SB}) do _sn=_sn+1;if type(_v)~="function" or _sb0[_k]~=_v then POISON.n=1;_pn=1;_S=(_S*33+_k)%2147483647 end end;if _sn~=(_snT[${n.pid}] or 0) then POISON.n=1;_pn=1 end`)
  if (ctx.params.fold) L.push(`local ${n.ck}=${ctx.params.checkEvery};local _probe=nil`)
  const rfLine = `if 0<${n.rf} then if POISON.n==0 then _live[${n.pid}]=_live[${n.pid}]-1;if _live[${n.pid}]==0 then _S=(_S*33+${n.pacc}+${n.pid})%2147483647 end;if ${n.rf}==1 then return elseif ${n.rf}==2 then return ${n.rv1} elseif ${n.rf}==3 then return ${n.rv1},${n.rv2} elseif ${n.rf}==4 then return ${n.rv1},${n.rv2},${n.rv3} else return ${n.unpack}(${n.rv},1,${n.rv}.n) end else error(_S,0) end end`
  const decodeLines: string[] = [
    `local _op=${n.code}[${n.ip}+_dip];if _op==nil then _live[${n.pid}]=_live[${n.pid}]-1;if _live[${n.pid}]==0 then _S=(_S*33+${n.pacc}+${n.pid})%2147483647 end;return end`,
    `${n.A}=${n.code}[${n.ip}+_di0];${n.B}=${n.code}[${n.ip}+_di1];${n.Cv}=${n.code}[${n.ip}+_di2];${n.ip}=${n.ip}+4;local _dop=_rev[${n.bxor}(_op,_pm1)]`,
  ]
  let ckLine: string | null = null
  if (ctx.params.fold) {
    const g = (path: string[]): string => path.reduce((acc, seg, i) => i === 0 ? `${n.genv}[${emitString(seg, constantRng(ctx.seed, 'probe-global', i + path.length * 7), n.sd)}]` : `${acc}[${emitString(seg, constantRng(ctx.seed, 'probe-global', i + path.length * 13), n.sd)}]`, '')
    const hasHybrid = (ctx.hybrid?.nativeFns?.size ?? 0) > 0
    const fchkEntries = makeRng(ctx.seed).fork('fchk').shuffle<[string, number, boolean]>([
      ['_arithT', 10, false], ['_cmpT', 3, false], ['_callT', 5, false], ['_rfT', 5, false],
      ['_getmT', 4, true], ['_brmT', 11, true], ['_callmT', 4, true], ['_setmT', 3, true],
      ['_retmT', 3, true], ['_loadmT', 3, true], ['_newmT', 3, true], ['_formT', 3, true],
      ['_auxmT', 4, true], ['_specmT', 4, true],
    ])
    const fchkNames = fchkEntries.map(entry => entry[0]).join(',')
    const fchkCounts = fchkEntries.map(entry => entry[1]).join(',')
    const fchkZeros = fchkEntries.map((entry, index) => entry[2] ? `[${index + 1}]=true` : '').filter(Boolean).join(',')
    const attTerms = makeRng(ctx.seed).fork('att').shuffle([
      `${g(['string', 'byte'])}~=_hb`, `${g(['string', 'char'])}~=_hc`, `${g(['math', 'sqrt'])}~=_hs`,
      `${g(['table', 'concat'])}~=_hct`, `${g(['table', 'unpack'])}~=_hup`, `${g(['string', 'sub'])}~=_hsb`,
      `${g(['math', 'fmod'])}~=_hfm`, `(task and task.wait~=_tw)`, `(os and os.clock~=_oc)`,
    ])
    const attTerm = ` or ${attTerms.join(' or ')} or _fchk()~=0${hasHybrid ? ' or _nfn0[_nfnI[_ri]]~=_nfnL[_ri] or _hpk[1]~=_hproto or _hpk2[1]~=_fold or _hpk2[2]~=_scrm or _hpk2[3]~=_ckf or _hpk2[4]~=_kload or _hpk2[5]~=_eprobe or _hpk2[6]~=_egate' : ''}`
    const probeIntro = (hasHybrid ? 'local _ri=0;' : '') + 'local _ftl={' + fchkNames + '};local _fcn={' + fchkCounts + '};local _fz={' + fchkZeros + '};local _fchk=function()for _fi=1,#_ftl do local _ft=_ftl[_fi];if _ft then if #_ft~=_fcn[_fi] then return 1 end;for _fj=1,#_ft do local _tv=_ft[_fj];if type(_tv)~="function" and not (_fz[_fi] and _tv==0) then return 1 end end end end;return 0 end;'
    const rotAdvance = hasHybrid ? '_ri=_ri+1;if _ri>#_nfnI then _ri=1 end;' : ''
    ckLine = `${n.ck}=${n.ck}-4;if ${n.ck}<1 then ${n.ck}=${ctx.params.checkEvery};local _vk1=_vdpList[_vri] or _vdpList[1];if _metaT[_vk1][7]==nil or _metaT[_vk1][8]==nil or _metaT[_vk1][9]==nil then _pf(_vk1) end;local _m5=_metaT[_vk1];if _m5[4]<160224 or 2147483647<_m5[4] or _m5[5]<0 or _m5[6]<0 then _pf(_vk1) end;local _le1=_layT[(_vri%#_layT)+1];if type(_le1)~="table" or _le1[1]+_le1[2]+_le1[3]+_le1[4]~=10 or _le1[1]*_le1[2]*_le1[3]*_le1[4]~=24 then _pf(0) end;if type(_rev[_e1[(_vri%#_e1)+1]])~="number" or _rev[_e2[(_vri%#_e2)+1]]==nil or _rev[_e3[(_vri%#_e3)+1]]==nil then _pf(0) end;if _metaT[${plan.id}]==nil or type(_metaT[${plan.id}][4])~="number" then _pf(0) end;if _vdiX[${plan.id}]~=(#_PF1+1) then _pf(0) end;if #_layT~=24 or #_e1~=${OP_COUNT} or #_e2~=${OP_COUNT} or #_e3~=${OP_COUNT} then _pf(0) end;if _metaT[_vk1][4]==nil or _metaT[_vk1][3]==nil then _pf(_vk1) end;if _vdiX[_vk1]==nil or (_vk1~=${plan.id} and type(_PF1[_vdiX[_vk1]])~="table") then _pf(_vk1) end;local _ki1=(_vri%#_k2o)+1;if type(_k2o[_ki1])~="number" or type(_k2q[_ki1])~="number" or type(_k2t[_k2o[_ki1]])~="string" or type(_k2u[_k2q[_ki1]])~="string" then _pf(0) end;if _pn~=POISON.n then POISON.n=1;_pn=1 end;${n.pacc}=(${n.pacc}+_op)%251;POISON.acc=((POISON.acc*33)%2147483647+${n.pacc})%2147483647;if not _probe and coroutine then _probe=coroutine.create(function() ${probeIntro}while true do ${rotAdvance}local _bad=pcall~=${n.pcall} or type~=${n.type} or ${g(['math', 'floor'])}~=${n.floor} or ${g(['table', 'pack'])}~=${n.pack} or type(keystream)~=${emitString('function', constantRng(ctx.seed, 'probe-type', 0), n.sd)}${attTerm};local _hok,_hm=pcall(function() return debug and debug["gethook"] and debug["gethook"]() end);if _hok and type(_hm)=="string" then local _hc1=_hb and _hb(_hm,1);if _hookBad[_hc1] then _bad=true end end;local _pok,_pres=pcall(function() return 7 end);coroutine.yield(_bad or not _pok or _pres~=7) end end) end;if _probe then local _rok,_bad=coroutine.resume(_probe);if not _rok or _bad then poison() end end end`
    ckLine = ckLine.slice(0, -3) + `;_yv=_yv+1;if ${16 + makeRng(ctx.seed).fork('rotstride').int(48)}<=_yv then _yv=0;_vri=_vri+1;if #_vdpList+1<=_vri then _vri=1 end;local _vcd=_vdcList[_vri];if not _vcd._d then _vcd._d=true;local _bk2=_vdbkList[_vri];local _gk2=(((_vcd._gn or 0)*${foldMul})%65536);local _sk2=(_psList[_vri] or _S)%65536;_ckf(_vcd,_bk2,_sk2,_gk2,_lop2) end;local _kk2=_vdK[_vri];if _kk2==false or _kk2==nil then local _ks=_vdkList[_vri];if type(_ks)=="string" then _kk2=${n.kdec}(_kmrg(_ks,_vdsList[_vri]),(_hproto(_vcd,{},_vdbkList[_vri])*31+_vdpList[_vri]*7919+${ctx.seed % seedSpaceFor(ctx.seed)}+${n.bxor}(${n.bxor}(${n.bxor}(_metaT[_vdpList[_vri]][7],_metaT[_vdpList[_vri]][8]),_metaT[_vdpList[_vri]][9]),(_vdpList[_vri]*${vk.b}+${foldMul}*${vk.c}+${foldAdd}+_vinit*${vk.a})%${digestParams(ctx.seed).mod})%${seedSpaceFor(ctx.seed)})%${seedSpaceFor(ctx.seed)},_vdbkList[_vri],_metaT[_vdpList[_vri]][4]) else _kk2=_ks end;if POISON.n~=0 and type(_kk2)=="table" then for _si=1,#_kk2 do local _sv=_kk2[_si];if type(_sv)=="string" then local _so={};for _sj=1,#_sv do _so[_sj]=string.char((string.byte(_sv,_sj)+_S)%256) end;_kk2[_si]=table.concat(_so) end end end;_vdK[_vri]=_kk2;_vdrop();do local _kc2=0;local _kh2=0;for _q2 in pairs(_kk2) do _kc2=_kc2+1 end;for _q2=1,#_kk2 do local _v2=_kk2[_q2];local _t2=type(_v2);if _t2=="number" then _kh2=(_kh2+_q2*(math.fmod(math.floor((_v2>2e9 and 2e9 or (_v2<-2e9 and -2e9 or _v2))*1000),${khP.mod})+1)*${khP.idx})%${khP.mod} elseif _t2=="string" then local _sv2=0;for _b2=1,#_v2 do _sv2=(_sv2*${khP.mul}+string.byte(_v2,_b2))%${khP.mod} end;_kh2=(_kh2+_q2*(_sv2+1)*${khP.idx})%${khP.mod} elseif _t2=="boolean" then _kh2=(_kh2+_q2*((_v2 and 1 or 0)+1)*${khP.idx})%${khP.mod} else _kh2=(_kh2+_q2*${khP.idx})%${khP.mod} end end;if _kc2~=_metaT[_vdpList[_vri]][5] or _kh2~=_metaT[_vdpList[_vri]][6] then _pf(_vdpList[_vri]) end end end;local _vh2=_hproto(_vcd,_kk2,_vdbkList[_vri]);if _vh2~=${n.bxor}(${n.bxor}(${n.bxor}(_metaT[_vdpList[_vri]][7],_metaT[_vdpList[_vri]][8]),_metaT[_vdpList[_vri]][9]),(_vdpList[_vri]*${vk.b}+${foldMul}*${vk.c}+${foldAdd}+_vinit*${vk.a})%${digestParams(ctx.seed).mod}) then POISON.n=1;_pn=1;_S=(_S*33+_vh2+_vdpList[_vri])%2147483647;_scrm(_vcd,1) end;if _vcd._d and not _vdh[_vdpList[_vri]] and (_live[_vdpList[_vri]] or 0)==0 then local _gk3=(((_vcd._gn or 0)+1)*${foldMul})%65536;local _bk3=_vdbkList[_vri];_ckf(_vcd,_bk3,_gk3,_S%65536,_lop2);_psList[_vri]=_S;_vcd._gn=(_vcd._gn or 0)+1;_vcd._d=false end;if not _vdh[_vdpList[_vri]] and (_live[_vdpList[_vri]] or 0)==0 and type(_vdsList[_vri])=="string" then local _wt=_vdK[_vri];if type(_wt)=="table" then local _wn=#_wt;for _wi=1,_wn do _wt[_wi]=nil end;_vdK[_vri]=false;_vdN=_vdN-1 end end;end;_sbi=next(_sb0,_sbi);if _sbi==nil then _sbi=next(_sb0) end;if _sbi and ${n.SB}[_sbi]~=_sb0[_sbi] then POISON.n=1;_pn=1;_S=(_S*33+_sbi)%2147483647 end end`
  }
  if (ckLine) {
    ckLine = ckLine.replace('poison()', `do POISON.n=(POISON.n+1)%1073741823;POISON.acc=(POISON.acc+${n.ip})%${ctx.params.prime};_pn=POISON.n;_S=(_S*33+POISON.n+${n.ip})%2147483647 end`)
    const vcdStart = ctx.params.shuffle && ctx.level !== 'debug' ? `_layT[((_vdpList[_vri]*${layoutMul(ctx.seed)}+${layoutOff(ctx.seed)})%24)+1][4]` : '1'
    const bx = ctx.names.bxor
    ckLine = ckLine.replace('local _vcd=_vdcList[_vri];', `local _vcd=_vdcList[_vri];local _lop2=${vcdStart};`)
    ckLine = ckLine.split('for _di=1,#_vcd,4').join('for _di=_lop2,#_vcd,4')
    ckLine = ckLine.split(`_eff2=${bx}(_eff2,_bk2[(_blk%#_bk2)+1])`).join(`_eff2=${bx}(_eff2,_bk2[(_blk%#_bk2)+1]);_oe2=(_eff2*${foldMul})%65536`)
    ckLine = ckLine.split(`_vcd[_di]=${bx}(_vcd[_di],${bx}(${bx}(_eff2,_sk2),_gk2))`).join(`_vcd[_di]=${bx}(_vcd[_di],${bx}(${bx}(${bx}(_eff2,_sk2),_gk2),((_di-_lop2)*${foldMul})%65536));_oe2=(_eff2*${foldMul}+(_di-_lop2)*${foldAdd})%65536;_bs2=_di-_lop2+1;for _k=0,3 do if _bs2+_k~=_di and _vcd[_bs2+_k]>=0 then _vcd[_bs2+_k]=${bx}(_vcd[_bs2+_k],_oe2) end end`)
    ckLine = ckLine.split(`_eff3=${bx}(_eff3,_bk3[(_blk%#_bk3)+1])`).join(`_eff3=${bx}(_eff3,_bk3[(_blk%#_bk3)+1]);_oe3=(_eff3*${foldMul})%65536`)
    ckLine = ckLine.split(`_vcd[_di]=${bx}(_vcd[_di],${bx}(${bx}(_eff3,_gk3),_S%65536))`).join(`_vcd[_di]=${bx}(_vcd[_di],${bx}(${bx}(${bx}(_eff3,_gk3),_S%65536),((_di-_lop2)*${foldMul})%65536));_oe3=(_eff3*${foldMul}+(_di-_lop2)*${foldAdd})%65536;_bs2=_di-_lop2+1;for _k=0,3 do if _bs2+_k~=_di and _vcd[_bs2+_k]>=0 then _vcd[_bs2+_k]=${bx}(_vcd[_bs2+_k],_oe3) end end`)
  }
  const inlineOps: number[] = []
  for (let op = 0; op < OP_COUNT; op++) {
    if (op === RegOp.EXTRAARG || op === RegOp.NOP || op === RegOp.CLOSEUPVAL) continue
    if (emitOp(op, ctx) !== '') inlineOps.push(op)
  }
  const usedOps = new Set<number>()
  for (const pp of protos) for (let i = 0; i < pp.raw.length; i += 4) usedOps.add(pp.raw[i]!)
  const presentOps = inlineOps.filter(op => usedOps.has(op))
  const ranked = ctx.params.hotOps
  const coldRanked = makeRng(ctx.seed).fork('dispatch').shuffle(presentOps.filter(op => !ranked.includes(op)))
  const ordered = [...ranked.filter(op => presentOps.includes(op)), ...coldRanked]
  const hotSet = new Set(ranked.slice(0, 24))
  const arithFamily = new Set<number>([RegOp.ADD as number, RegOp.SUB as number, RegOp.MUL as number, RegOp.DIV as number, RegOp.MOD as number, RegOp.POW as number, RegOp.IDIV as number, RegOp.UNM as number, RegOp.NOT as number, RegOp.LEN as number, RegOp.MOVE as number, RegOp.LOADK as number, RegOp.GETTABLE as number, RegOp.LOADK_IDX as number, RegOp.EQ as number, RegOp.LT as number, RegOp.LE as number, RegOp.FUSED_EQ_JMP as number, RegOp.FUSED_LT_JMP as number, RegOp.FUSED_LE_JMP as number, RegOp.CALL1 as number, RegOp.CALL2 as number, RegOp.CALL3 as number, SYN.CALL1, SYN.CALL2, SYN.CALL3, SYN.CALLN, RegOp.GETGLOBAL as number, RegOp.SETGLOBAL as number, RegOp.GETUPVAL as number, RegOp.SETUPVAL as number, RegOp.SETTABLE as number, SYN.RET0, SYN.RET1, SYN.RETN, RegOp.LOADNIL as number, RegOp.LOADBOOL as number, RegOp.LOADKX as number, RegOp.NEWTABLE as number, RegOp.SETLIST as number, RegOp.SELF as number, RegOp.CONCAT as number, RegOp.JMP as number, RegOp.TEST as number, RegOp.TESTSET as number, RegOp.FUSED_TEST_JMP as number, RegOp.FUSED_TESTSET_JMP as number, RegOp.TAILCALL as number, RegOp.PCALL as number, RegOp.XPCALL as number, RegOp.FORPREP as number, RegOp.FORLOOP as number, SYN.FORLOOP1, RegOp.TFORLOOP as number, RegOp.ITERPREP as number, RegOp.VARARG as number, RegOp.DOT3 as number, RegOp.SDF_R as number, SYN.SQRT2, SYN.SQRT3])
  const useThird = ctx.level === 'max'
  const handlerMod = [251, 257, 263, 269][makeRng(ctx.seed).fork('handlermod').int(4)]!
  const fallback = `local _h=(_metaT[${n.pid}][3] and ${n.H}_d or ${n.H})[${n.bxor}(_op,_pm1)%${handlerMod}];if _h then ${stateInit}_st.A=${n.A};_st.B=${n.B};_st.ip=${n.ip};_st.top=${n.top};_h(_st);${n.ip}=_st.ip;${n.top}=_st.top;${n.rf}=_st.rf;${n.rv}=_st.rv;${n.rv1}=_st.rv1;${n.rv2}=_st.rv2;${n.rv3}=_st.rv3 else return end`
  const hotCount = Math.min(16, ordered.length)
  const cold = [...ordered.slice(hotCount), RegOp.NOP as number].sort((a, b) => a - b)
  const dispatchTree = (ops: number[]): string => {
    if (ops.length <= 4) {
      const leaves = ops.map(op => `_dop==${op} then ${op === (RegOp.NOP as number) ? '' : emitOp(op, ctx, 0)}`)
      return `if ${leaves.join(' elseif ')} else ${fallback} end`
    }
    const mid = Math.floor(ops.length / 2)
    return `if (_dop or -1)<${ops[mid]} then ${dispatchTree(ops.slice(0, mid))} else ${dispatchTree(ops.slice(mid))} end`
  }
  const coldDispatch = dispatchTree(cold)
  const dispatchLine = hotCount
    ? `if ${ordered.slice(0, hotCount).map(op => `_dop==${op} then ${emitOp(op, ctx, 0)}`).join(' elseif ')} else ${coldDispatch} end`
    : coldDispatch
  const bodyLines = [...decodeLines, ...(ckLine ? [ckLine] : []), dispatchLine]
  L.push(`while true do`)
  L.push(rfLine)
  if (sbActive) L.push(`local _sb=${n.SB}[${n.ip}];if _sb then ${stateInit}_st.ip=${n.ip};_st.top=${n.top};_sb(_st);${n.ip}=_st.ip;${n.top}=_st.top else`)
  for (const bl of bodyLines) L.push(bl)
  L.push(sbActive ? `end;end` : `end`)
  L.push(`end`)
  for (let i = 0; i < L.length; i++) {
    const table = L[i]!.match(/local (_\w+T)=\{/)
    if (!table) continue
    const wrapper = L[i]!.match(new RegExp(`;local function (_\\w+)\\([^)]*\\) return ${table[1]}\\[_m\\+1\\]`))
    if (wrapper) L[i] = shuffleModeTable(L[i]!, table[1]!, wrapper[1]!, ctx)
  }
  let out = L.join('\n')
  const poisonMods = (() => { const r = makeRng(ctx.seed).fork('poisonmods'); return { n: [1073741823, 1073741811, 1073741789][r.int(3)]!, m: [251, 257, 263, 269][r.int(4)]!, q: [253, 259, 271, 277][r.int(4)]! } })()
  const poisonSet = `POISON.n=1;_pn=1;POISON.m=(POISON.m+3)%${poisonMods.m};POISON.q=(POISON.q+5)%${poisonMods.q};`
  out = out.split('%1073741823').join(`%${poisonMods.n}`)
  out = out.split('local POISON={n=0,acc=0}').join('local POISON={n=0,acc=0,m=0,q=0}')
  out = out.split('POISON.n=1;_pn=1;').join(poisonSet)
  out = out.split(`_pf=function(s) ${poisonSet}`).join(`_pf=function(s) ${poisonSet}if _rev then local _k3=next(_rev);if _k3 then _rev[_k3]=nil end end;`)
  out = out.split('_pn=POISON.n;').join(`POISON.m=(POISON.m+1)%${poisonMods.m};POISON.q=(POISON.q+1)%${poisonMods.q};_pn=POISON.n;`)
  out = out.split('POISON.n~=0').join('POISON.n+POISON.m+POISON.q~=0')
  out = out.split('POISON.n==0').join('POISON.n+POISON.m+POISON.q==0')
  return out
}

// ---------------------------------------------------------------------------
// Hybrid native regions: compile a proto's bytecode to a state-machine of
// straight-line Luau over local register variables. The VM container and
// interpreter remain in the artifact; hot protos enter here instead.
// ---------------------------------------------------------------------------

function nativeConstant(v: Constant, ctx: Ctx, index: number): string {
  if (!ctx.encodedConstants) return constantLiteral(v)
  const cachedConst = ctx.constantLocals?.get(index)
  if (cachedConst) return cachedConst
  if (ctx.constantPool) return `${ctx.constantPool}[${index + 1}]`
  return emitConstant(v, constantRng(ctx.seed, `native${ctx.protoId ?? 0}`, index), ctx.decoderName ?? '_sd')
}

function nativeOperand(v: number, K: Constant[], ctx: Ctx): string {
  if (v >= ctx.rkOffset) {
    const idx = v - ctx.rkOffset
    return K[idx] === undefined ? 'nil' : nativeConstant(K[idx]!, ctx, idx)
  }
  return `r${v}`
}

function nativeBlocks(raw: number[], mergeConditional = false): { starts: number[]; blockOf: Map<number, number> } {
  const targets = new Set<number>([0])
  const push = (t: number): void => { if (t >= 0 && t <= raw.length) targets.add(t) }
  for (let i = 0; i < raw.length; i += 4) {
    const op = raw[i]!
    const b = raw[i + 2]!
    const branch = op === (RegOp.JMP as number) || op === (RegOp.FORPREP as number) || op === (RegOp.FORLOOP as number) || op === SYN.FORLOOP1 ||
      op === (RegOp.EQ as number) || op === (RegOp.LT as number) || op === (RegOp.LE as number) ||
      op === (RegOp.TEST as number) || op === (RegOp.TESTSET as number) || op === (RegOp.TFORLOOP as number) ||
      (op === (RegOp.LOADBOOL as number) && raw[i + 3] !== 0)
    if (branch) {
      push(i + 4)
      if (op === (RegOp.JMP as number) || op === (RegOp.FORPREP as number) || op === (RegOp.FORLOOP as number) || op === SYN.FORLOOP1) push(i + 4 + b * 4)
      else push(i + 8)
    }
  }
  const allStarts = [...targets].filter(t => t < raw.length).sort((a, b) => a - b)
  const predSets = new Map<number, Set<number>>()
  const addEdge = (from: number, to: number): void => {
    if (to < 0 || to > raw.length) return
    let set = predSets.get(to)
    if (!set) { set = new Set<number>(); predSets.set(to, set) }
    set.add(from)
  }
  for (let i = 0; i < raw.length; i += 4) {
    const op = raw[i]!
    const b = raw[i + 2]!
    if (op === (RegOp.JMP as number) || op === (RegOp.FORPREP as number)) {
      addEdge(i, i + 4 + b * 4)
    } else if (op === (RegOp.FORLOOP as number) || op === SYN.FORLOOP1) {
      addEdge(i, i + 4 + b * 4)
      addEdge(i, i + 4)
    } else if (op === (RegOp.LOADBOOL as number) && raw[i + 3] !== 0) {
      addEdge(i, i + 8)
    } else if (op === (RegOp.EQ as number) || op === (RegOp.LT as number) || op === (RegOp.LE as number) ||
      op === (RegOp.TEST as number) || op === (RegOp.TESTSET as number) || op === (RegOp.TFORLOOP as number)) {
      addEdge(i, i + 8)
      addEdge(i, i + 4)
    } else if (op === (RegOp.RETURN as number) || op === (RegOp.TAILCALL as number) ||
      op === SYN.RET0 || op === SYN.RET1 || op === SYN.RETN) {
    } else {
      addEdge(i, i + 4)
    }
  }
  const transferOps = new Set<number>([
    RegOp.EQ as number, RegOp.LT as number, RegOp.LE as number,
    RegOp.TEST as number, RegOp.TESTSET as number, RegOp.TFORLOOP as number,
    RegOp.JMP as number, RegOp.FORPREP as number, RegOp.FORLOOP as number, SYN.FORLOOP1,
    RegOp.RETURN as number, RegOp.TAILCALL as number, SYN.RET0, SYN.RET1, SYN.RETN,
  ])
  const mergeableConditional = new Set<number>([
    RegOp.EQ as number, RegOp.LT as number, RegOp.LE as number,
    RegOp.TEST as number, RegOp.TESTSET as number,
  ])
  const starts = allStarts.filter((s, idx) => {
    if (idx === 0) return true
    const preds = predSets.get(s)
    if (!(preds && preds.size === 1 && preds.has(s - 4))) return true
    const prevOp = raw[s - 4]!
    if (mergeConditional && mergeableConditional.has(prevOp)) return false
    if (transferOps.has(prevOp)) return true
    if (prevOp === (RegOp.LOADBOOL as number) && raw[s - 1] !== 0) return true
    return false
  })
  const blockOf = new Map<number, number>()
  for (let i = 0; i < starts.length; i++) {
    const end = i + 1 < starts.length ? starts[i + 1]! : raw.length
    for (let p = starts[i]!; p < end; p += 4) blockOf.set(p, i)
  }
  return { starts, blockOf }
}

function stateValues(count: number, ctx: Ctx, pid: number): number[] {
  const rng = makeRng(ctx.seed).fork(`state${pid}`)
  const perm = rng.shuffle(Array.from({ length: count }, (_, i) => i))
  return perm.map(v => 1000 + v * 13)
}

function stateTableLiteral(count: number, ctx: Ctx, pid: number): string {
  return `{${stateValues(count, ctx, pid).join(',')}}`
}

function pruneUnusedRegDecl(text: string, paramCount: number): string {
  return text.replace(/local ((?:r\d+,)*r\d+)(?=\n)/g, (m, list: string) => {
    const names = list.split(',')
    if (names.length <= paramCount) return m
    const rest = text.replace(m, '')
    const kept = names.filter(nm => {
      const idx = Number(nm.slice(1))
      if (idx < paramCount) return true
      return new RegExp(`(?<![A-Za-z0-9_])${nm}(?![0-9])`).test(rest)
    })
    return kept.length > 0 ? `local ${kept.join(',')}` : ''
  })
}

function literalizeStates(text: string, values: number[]): string {
  return text
    .replace(/local _st=\{[^}]*\}\n?/, '')
    .replace(/_st\[(\d+)\]/g, (_m, id) => String(values[Number(id) - 1] ?? 1000))
}

function nativeStatement(p: ProtoPlan, offset: number, ctx: Ctx, blockOf: Map<number, number>, funcs: Map<number, string>): string {
  const op = p.raw[offset]!
  const a = p.raw[offset + 1]!
  const b = p.raw[offset + 2]!
  const c = p.raw[offset + 3]!
  const K = p.K
  const nd = (v: number) => nativeOperand(v, K, ctx)
  const declared = Math.max(p.maxRegs + 1, 8)
  const currentBlock = blockOf.get(offset)
  const state = (target: number): string => {
    const id = blockOf.get(target)
    if (id === undefined) return 'return'
    return id === currentBlock && target >= offset ? '' : `state=_st[${id + 1}]`
  }
  const fall = state(offset + 4)
  const skip = state(offset + 8)
  switch (op) {
    case RegOp.NOP: case RegOp.EXTRAARG: return ''
    case RegOp.LOADK: return `r${a}=${nativeConstant(K[b] ?? null, ctx, b)}`
    case RegOp.LOADNIL: return Array.from({ length: b + 1 }, (_, i) => `r${a + i}=nil`).join(';')
    case RegOp.LOADBOOL: return b === 0 || b === 1 ? `r${a}=${b === 1 ? 'true' : 'false'}${c !== 0 ? `;${skip}` : ''}` : `do local _t=(${b}~=0);r${a}=_t end;${c !== 0 ? skip : ''}`
    case RegOp.MOVE: return a === b ? '' : `r${a}=r${b}`
    case RegOp.GETGLOBAL: return `r${a}=env[${nativeConstant(K[b] ?? null, ctx, b)}]`
    case RegOp.SETGLOBAL: return `_set(env,${nativeConstant(K[b] ?? null, ctx, b)},r${a})`
    case RegOp.GETTABLE: return `r${a}=_get(r${b},${nd(c)})`
    case RegOp.LOADK_IDX: return `r${a}=_get(${nativeConstant(K[b] ?? null, ctx, b)},${nd(c)})`
    case RegOp.SETTABLE: return `_set(r${a},${nd(b)},${nd(c)})`
    case RegOp.NEWTABLE: return `r${a}={}`
    case RegOp.SETLIST:
      return b === 0
        ? `do local _t=r${a};${Array.from({ length: Math.max(0, declared - a - 1) }, (_, i) => `if _cmp(${a + 1 + i},top,2) then _set(_t,${c - 1}+${i + 1},r${a + 1 + i}) end`).join(';')} end`
        : `do local _t=r${a};${Array.from({ length: b }, (_, i) => `_set(_t,${c - 1} + ${i + 1},r${a + 1 + i})`).join(';')} end`
    case RegOp.SELF: return `r${a + 1}=r${b};r${a}=_get(r${b},${nd(c)})`
    case RegOp.ADD: return `r${a}=_arithT[1](${nd(b)},${nd(c)})`
    case RegOp.SUB: return `r${a}=_arithT[2](${nd(b)},${nd(c)})`
    case RegOp.MUL: return `r${a}=_arithT[3](${nd(b)},${nd(c)})`
    case RegOp.DIV: return `r${a}=_arithT[4](${nd(b)},${nd(c)})`
    case RegOp.MOD: return `r${a}=_arithT[5](${nd(b)},${nd(c)})`
    case RegOp.POW: return `r${a}=_arithT[6](${nd(b)},${nd(c)})`
    case RegOp.IDIV: return `r${a}=_arithT[7](${nd(b)},${nd(c)})`
    case RegOp.UNM: return `r${a}=_arithT[8](r${b},0)`
    case RegOp.NOT: return `r${a}=_arithT[9](r${b},0)`
    case RegOp.LEN: return `r${a}=_arithT[10](r${b},0)`
    case RegOp.CONCAT:
      return `r${a}=tc({${Array.from({ length: Math.max(0, c - b + 1) }, (_, i) => `r${b + i}`).join(',')}})`
    case RegOp.JMP: return offset >= 4 && FUSED_JMP_OPS.has(p.raw[offset - 4]!) ? '' : state(offset + 4 + b * 4)
    case RegOp.EQ: return `if ((${nd(b)})==(${nd(c)}))~=(${a}~=0) then ${skip} else ${fall} end`
    case RegOp.LT: return `if ((${nd(b)})<(${nd(c)}))~=(${a}~=0) then ${skip} else ${fall} end`
    case RegOp.LE: return `if ((${nd(b)})<=(${nd(c)}))~=(${a}~=0) then ${skip} else ${fall} end`
    case RegOp.TEST: return `if ((not r${a})==(${c}~=0)) then ${skip} else ${fall} end`
    case RegOp.TESTSET: return `if ((not r${b})==(${c}~=0)) then ${skip} else r${a}=r${b};${fall} end`
    case RegOp.FUSED_EQ_JMP: return `if ((${nd(b)})==(${nd(c)}))~=(${a}~=0) then ${skip} else ${state(offset + 8 + p.raw[offset + 6]! * 4)} end`
    case RegOp.FUSED_LT_JMP: return `if ((${nd(b)})<(${nd(c)}))~=(${a}~=0) then ${skip} else ${state(offset + 8 + p.raw[offset + 6]! * 4)} end`
    case RegOp.FUSED_LE_JMP: return `if ((${nd(b)})<=(${nd(c)}))~=(${a}~=0) then ${skip} else ${state(offset + 8 + p.raw[offset + 6]! * 4)} end`
    case RegOp.FUSED_TEST_JMP: return `if ((not r${a})==(${c}~=0)) then ${skip} else ${state(offset + 8 + p.raw[offset + 6]! * 4)} end`
    case RegOp.FUSED_TESTSET_JMP: return `if ((not r${b})==(${c}~=0)) then ${skip} else r${a}=r${b};${state(offset + 8 + p.raw[offset + 6]! * 4)} end`
    case SYN.CALL1: case SYN.CALL2: case SYN.CALL3: case SYN.CALLN: case RegOp.CALL1: case RegOp.CALL2: case RegOp.CALL3: {
      const argc = op === SYN.CALL1 || op === (RegOp.CALL1 as number) ? 0 : op === SYN.CALL2 || op === (RegOp.CALL2 as number) ? 1 : op === SYN.CALL3 || op === (RegOp.CALL3 as number) ? 2 : -1
      const allRegs = Array.from({ length: Math.max(p.maxRegs + 1, 8) }, (_, i) => `r${i}`).join(',')
      const args = argc < 0 ? (b === 0 ? `unpack({${allRegs}},${a + 2},${'(top+1)'})` : Array.from({ length: b - 1 }, (_, i) => `r${a + 1 + i}`).join(',')) : Array.from({ length: argc }, (_, i) => `r${a + 1 + i}`).join(',')
      const call = `r${a}(${args})`
      if (c === 1) return `do local _t={${call}};${fall} end`
      if (c === 0) {
        const assigns = Array.from({ length: Math.max(0, declared - a) }, (_, i) => `if ((${i + 1})<=(_n)) then r${a + i}=_t[${i + 1}] end`).join(';')
        return `do local _t,_n=cap(${call});${assigns};top=${a}+_n-1;${fall} end`
      }
      return `do local _t={${call}};${Array.from({ length: c - 1 }, (_, i) => `r${a + i}=_t[${i + 1}]`).join(';')};${fall} end`
    }
    case RegOp.TAILCALL: return `do local _t,_n=cap(r${a}(${Array.from({ length: b - 1 }, (_, i) => `r${a + 1 + i}`).join(',')}));return unpack(_t,1,_n) end`
    case SYN.RET0: return 'return'
    case SYN.RET1: return `return r${a}`
    case SYN.RETN: {
      const allRegs = Array.from({ length: Math.max(p.maxRegs + 1, 8) }, (_, i) => `r${i}`).join(',')
      if (b === 0 && ctx.topStatic) return a > p.maxRegs ? 'return' : `return ${Array.from({ length: p.maxRegs - a + 1 }, (_, i) => `r${a + i}`).join(',')}`
      return b === 0 ? `return unpack({${allRegs}},${a + 1},top+1)` : `return ${Array.from({ length: b - 1 }, (_, i) => `r${a + i}`).join(',')}`
    }
    case RegOp.FORPREP: return `r${a}=_arithT[2](r${a},r${a + 2});${state(offset + 4 + b * 4)}`
    case RegOp.FORLOOP:
      return `do local _s=r${a + 2};local _i=_arithT[1](r${a},_s);r${a}=_i;local _l=r${a + 1};if ((0)<(_s)) then if ((_i)<=(_l)) then r${a + 3}=_i;${state(offset + 4 + b * 4)} else ${fall} end elseif ((_l)<=(_i)) then r${a + 3}=_i;${state(offset + 4 + b * 4)} else ${fall} end end`
    case SYN.FORLOOP1:
      return `do local _i=_arithT[1](r${a},1);r${a}=_i;local _l=r${a + 1};if ((_i)<=(_l)) then r${a + 3}=_i;${state(offset + 4 + b * 4)} else ${fall} end end`
    case RegOp.TFORLOOP:
      return `do local _r={r${a}(r${a + 1},r${a + 2})};${Array.from({ length: c }, (_, i) => `if not ((_r[${i + 1}])==(nil)) then r${a + 3 + i}=_r[${i + 1}] end`).join(';')};if not ((_r[1])==(nil)) then r${a + 2}=_r[1];${skip} else ${fall} end end`
    case RegOp.ITERPREP:
      return `do local _it=r${a};if type(_it)=="table" then local _ok,_mt=pcall(getmetatable,_it);if _ok and type(_mt)=="table" and _mt.__iter then r${a},r${a + 1},r${a + 2}=_mt.__iter(_it) else r${a}=next;r${a + 1}=_it;r${a + 2}=nil end end end`
    case RegOp.GETUPVAL: return `do local _b=U[${b + 1}];if _b[3] then r${a}=_b[1]() else r${a}=_b[1] end end`
    case RegOp.SETUPVAL: return `do local _b=U[${b + 1}];if _b[3] then _b[2](r${a}) else _b[1]=r${a} end end`
    case SYN.SQRT3: {
      const y = Math.floor(c / 512), z = c % 512
      return `r${a}=r${b}*r${b}+r${y}*r${y}+r${z}*r${z};r${a - 1}=r${a - 1}(r${a})`
    }
    case SYN.SQRT2: {
      return `r${a}=r${b}*r${b}+r${c}*r${c};r${a - 1}=r${a - 1}(r${a})`
    }
    case RegOp.DOT3: {
      return `r${a}=${nd(b)}*${nd(c)}+${nd(p.raw[offset + 5]!)}*${nd(p.raw[offset + 6]!)}+${nd(p.raw[offset + 7]!)}*${nd(p.raw[offset + 9]!)}`
    }
    case RegOp.SDF_R: {
      const sub = p.raw[offset + 9]! !== 0 ? `-${nd(p.raw[offset + 6]!)}` : ''
      return `r${a}=r${p.raw[offset + 7]!}(${nd(b)}*${nd(b)}+${nd(c)}*${nd(c)}+${nd(p.raw[offset + 5]!)}*${nd(p.raw[offset + 5]!)})${sub}`
    }
    case RegOp.CLOSEUPVAL:
      return `do local _n=0;for _i=1,#open do local _c=open[_i];if _c[3]>=${a} then _c[1]=_c[1]();_c[3]=nil else _n=_n+1;open[_n]=_c end end;for _i=_n+1,#open do open[_i]=nil end end`
    case RegOp.VARARG:
      return b === 0 ? `${Array.from({ length: Math.max(0, declared - a) }, (_, i) => `if ((${p.nParams + i + 1})<=(vac)) then do local _t=va[${p.nParams + i + 1}];r${a + i}=_t end end`).join(';')};top=${a}+vac-${p.nParams}-1` : Array.from({ length: b - 1 }, (_, i) => `do local _t=va[${p.nParams + i + 1}];r${a + i}=_t end`).join(';')
    case RegOp.CLOSURE: {
      const child = p.P[b]!
      const fn = funcs.get(child.id) ?? 'nil'
      const cells: string[] = []
      if (child.U) for (let i = 0; i < child.U.length; i++) {
        const u = child.U[i]!
        if (u[0] === 1) cells.push(`do local _c;for _oi=1,#open do if open[_oi][3]==${u[1]} then _c=open[_oi];break end end;if not _c then _c={function() return r${u[1]} end,function(_v) r${u[1]}=_v end,${u[1]}};open[#open+1]=_c end;nu[${i + 1}]=_c end`)
        else cells.push(`nu[${i + 1}]=U[${u[1]}]`)
      }
      const cellCode = cells.join(';')
      return `do local nu={}${cellCode ? ';' + cellCode : ''};r${a}=function(...) local _r,_n=cap(${fn}(nu,...));return unpack(_r,1,_n) end end`
    }
    case RegOp.PCALL: return `do local _t=cap(pcall(r${a},${Array.from({ length: b - 1 }, (_, i) => `r${a + 1 + i}`).join(',')}));${Array.from({ length: Math.max(1, c - 1) }, (_, i) => `r${a + i}=_t[${i + 1}]`).join(';')};${fall} end`
    case RegOp.XPCALL: return `do local _t=cap(xpcall(r${a},r${a + 1},${Array.from({ length: b - 2 }, (_, i) => `r${a + 2 + i}`).join(',')}));${Array.from({ length: Math.max(1, c - 1) }, (_, i) => `r${a + i}=_t[${i + 1}]`).join(';')};${fall} end`
    default: return ''
  }
}

function protoHotness(p: ProtoPlan): number {
  return blockWeights(p.raw).reduce((a2, b2) => a2 + b2, 0)
}

function blockWeights(raw: number[]): number[] {
  const length = raw.length / 4
  const weight = new Array<number>(length).fill(1)
  for (let i = 0; i < length; i++) {
    const op = raw[i * 4]!
    if (op !== (RegOp.JMP as number) && op !== (RegOp.FORLOOP as number) && op !== SYN.FORLOOP1 && op !== (RegOp.TFORLOOP as number)) continue
    const displacement = raw[i * 4 + 2]!
    const target = i + displacement + 1
    if (displacement < 0 && target >= 0 && target < i) {
      for (let k = target; k <= i; k++) weight[k] = weight[k]! * 8
    }
  }
  return weight
}

function nativeEligible(p: ProtoPlan): boolean {
  for (let i = 0; i < p.raw.length; i += 4) if (p.raw[i] === (RegOp.LOADKX as number)) return false
  return true
}

function dynamicExecScores(root: ProtoPlan, all: ProtoPlan[]): Map<number, number> {
  const scores = new Map<number, number>()
  try {
    const parent = new Map<number, ProtoPlan>()
    const link = (q: ProtoPlan): void => { for (const ch of q.P) { parent.set(ch.id, q); link(ch) } }
    link(root)
    const regFinal = new Map<number, Map<number, number | null>>()
    const sites: Array<{ callee: number; caller: number; weight: number }> = []
    const unresolved: Array<{ caller: number; weight: number }> = []
    const resolveUpvalue = (q: ProtoPlan, idx: number, depth: number): number | null => {
      if (depth > 16) return null
      const u = q.U[idx]
      if (!u) return null
      const par = parent.get(q.id)
      if (!par) return null
      if (u[0] === 1) return regFinal.get(par.id)?.get(u[1]!) ?? null
      return resolveUpvalue(par, u[1]!, depth + 1)
    }
    const callOps = new Set<number>([RegOp.CALL as number, RegOp.CALL1 as number, RegOp.CALL2 as number, RegOp.CALL3 as number, RegOp.TAILCALL as number, RegOp.PCALL as number, RegOp.XPCALL as number, SYN.CALL1, SYN.CALL2, SYN.CALL3, SYN.CALLN])
    const process = (q: ProtoPlan): void => {
      const weights = blockWeights(q.raw)
      const regs = new Map<number, number | null>()
      for (let i = 0; i < q.raw.length; i += 4) {
        const op = q.raw[i]!, a = q.raw[i + 1]!, b = q.raw[i + 2]!
        if (op === (RegOp.CLOSURE as number)) {
          const child = q.P[b]
          regs.set(a, child ? child.id : null)
          continue
        }
        if (op === (RegOp.MOVE as number)) { regs.set(a, regs.get(b) ?? null); continue }
        if (op === (RegOp.GETUPVAL as number)) { regs.set(a, resolveUpvalue(q, b, 0)); continue }
        if (callOps.has(op)) {
          const callee = regs.get(a) ?? null
          if (callee !== null) sites.push({ callee, caller: q.id, weight: weights[i / 4]! })
          else unresolved.push({ caller: q.id, weight: weights[i / 4]! })
          for (let r = a; r < a + 8; r++) regs.set(r, null)
          continue
        }
        if ((op >= (RegOp.ADD as number) && op <= (RegOp.IDIV as number)) || op === (RegOp.UNM as number) || op === (RegOp.LEN as number) || op === (RegOp.CONCAT as number) || op === (RegOp.GETTABLE as number) || op === (RegOp.SETTABLE as number) || op === (RegOp.EQ as number) || op === (RegOp.LT as number) || op === (RegOp.LE as number)) unresolved.push({ caller: q.id, weight: weights[i / 4]! })
        if (op === (RegOp.SELF as number)) { regs.set(a, null); regs.set(a + 1, regs.get(b) ?? null); continue }
        if (op === (RegOp.LOADNIL as number)) { for (let r = a; r <= a + b; r++) regs.set(r, null); continue }
        if (writesRegister(op, a, b, a)) regs.set(a, null)
      }
      regFinal.set(q.id, regs)
      for (const ch of q.P) process(ch)
    }
    process(root)
    const exec = new Map<number, number>()
    exec.set(root.id, 1)
    for (let iter = 0; iter < 12; iter++) {
      let changed = false
      for (const s of sites) {
        const ce = exec.get(s.caller) ?? 0
        if (ce <= 0) continue
        const cur = exec.get(s.callee) ?? 0
        const next = Math.min(1e9, cur + ce * s.weight)
        if (next !== cur) { exec.set(s.callee, next); changed = true }
      }
      if (!changed) break
    }
    const resolvedCallees = new Set(sites.map(s => s.callee))
    const childrenByParent = new Map<number, ProtoPlan[]>()
    for (const p of all) {
      const par = parent.get(p.id)
      if (par) {
        const arr = childrenByParent.get(par.id) ?? []
        arr.push(p)
        childrenByParent.set(par.id, arr)
      }
    }
    const descendants = (rootId: number): ProtoPlan[] => {
      const out: ProtoPlan[] = []
      const stack = [...(childrenByParent.get(rootId) ?? [])]
      while (stack.length > 0) {
        const cur = stack.pop()!
        out.push(cur)
        stack.push(...(childrenByParent.get(cur.id) ?? []))
      }
      return out
    }
    for (let iter = 0; iter < 12; iter++) {
      for (const u of unresolved) {
        if (u.weight < 4) continue
        const ce = exec.get(u.caller) ?? 0
        if (ce <= 0) continue
        for (const cand of descendants(u.caller)) {
          if (resolvedCallees.has(cand.id) || cand.raw.length > 256) continue
          exec.set(cand.id, Math.min(1e9, (exec.get(cand.id) ?? 0) + ce * u.weight))
        }
      }
    }
    for (const p of all) {
      const e = exec.get(p.id) ?? 0
      scores.set(p.id, e > 0 ? e * (p.raw.length / 4) : p.raw.length / 4)
    }
  } catch {
    for (const p of all) scores.set(p.id, protoHotness(p))
  }
  return scores
}

function ultimateUpvalueKey(parentById: Map<number, ProtoPlan>, q: ProtoPlan, idx: number): string | null {
  let cur: ProtoPlan = q
  let i = idx
  for (let d = 0; d < 32; d++) {
    const u = cur.U[i]
    if (!u) return null
    const par = parentById.get(cur.id)
    if (u[0] === 1) return par ? `r${par.id}:${u[1]}` : null
    if (!par) return `up${cur.id}:${i}`
    i = u[1]!
    cur = par
  }
  return null
}

function cacheableUpvalues(all: ProtoPlan[], parentById: Map<number, ProtoPlan>): Map<number, Set<number>> {
  const setupWritten = new Set<string>()
  const regWrites = new Map<number, Map<number, number[]>>()
  const closureIndex = new Map<number, number>()
  for (const p of all) {
    const writes = new Map<number, number[]>()
    for (let i = 0; i < p.raw.length; i += 4) {
      const op = p.raw[i]!, a = p.raw[i + 1]!, b = p.raw[i + 2]!
      if (op === (RegOp.SETUPVAL as number)) {
        const key = ultimateUpvalueKey(parentById, p, b)
        if (key) setupWritten.add(key)
        continue
      }
      if (op === (RegOp.CLOSURE as number)) {
        const child = p.P[b]
        if (child && !closureIndex.has(child.id)) closureIndex.set(child.id, i)
      }
      const dests: number[] = []
      if (op === (RegOp.LOADNIL as number)) { for (let r = a; r <= a + b; r++) dests.push(r) }
      else if (op === (RegOp.VARARG as number) && b > 0) { for (let r = a; r < a + b - 1; r++) dests.push(r) }
      else if (writesRegister(op, a, b, a)) dests.push(a)
      for (const r of dests) {
        const list = writes.get(r) ?? []
        list.push(i)
        writes.set(r, list)
      }
    }
    regWrites.set(p.id, writes)
  }
  const result = new Map<number, Set<number>>()
  for (const q of all) {
    const set = new Set<number>()
    for (let idx = 0; idx < q.U.length; idx++) {
      const key = ultimateUpvalueKey(parentById, q, idx)
      if (!key || setupWritten.has(key)) continue
      if (key.startsWith('up')) { set.add(idx); continue }
      const m = /^r(\d+):(\d+)$/.exec(key)
      if (!m) continue
      const ancId = Number(m[1]), reg = Number(m[2])
      let node: ProtoPlan = q
      let guard = 0
      while (parentById.get(node.id) && parentById.get(node.id)!.id !== ancId && guard++ < 32) node = parentById.get(node.id)!
      if (!parentById.get(node.id) || parentById.get(node.id)!.id !== ancId) continue
      const threshold = closureIndex.get(node.id)
      if (threshold === undefined) continue
      const writes = regWrites.get(ancId)?.get(reg) ?? []
      if (writes.some(w => w > threshold)) continue
      set.add(idx)
    }
    if (set.size > 0) result.set(q.id, set)
  }
  return result
}

function hybridNativeStatement(p: ProtoPlan, offset: number, ctx: Ctx, blockOf: Map<number, number>, funcs: Map<number, string>): string {
  const op = p.raw[offset]!
  const a = p.raw[offset + 1]!
  const b = p.raw[offset + 2]!
  const c = p.raw[offset + 3]!
  const n = ctx.names
  const K = p.K
  const nd = (v: number) => nativeOperand(v, K, ctx)
  const declared = Math.max(p.maxRegs + 1, 8)
  const currentBlock = blockOf.get(offset)
  const state = (target: number): string => {
    const id = blockOf.get(target)
    if (id === undefined) return 'return'
    return id === currentBlock && target >= offset ? '' : `state=_st[${id + 1}]`
  }
  const fall = state(offset + 4)
  const skip = state(offset + 8)
  const captured = ctx.capturedRegs ?? []
  const syncOut = captured.length > 0 ? `_regs=_regs or {};${captured.map(r => `_regs[${r + 1}]=r${r}`).join(';')}` : ''
  const syncIn = captured.length > 0 ? `if _regs then ${captured.map(r => `r${r}=_regs[${r + 1}]`).join(';')} end` : ''
  const withSync = (code: string, dests: number[] = []): string => {
    const inn = captured.filter(r => !dests.includes(r)).map(r => `r${r}=_regs[${r + 1}]`).join(';')
    const push = captured.filter(r => dests.includes(r)).map(r => `_regs[${r + 1}]=r${r}`).join(';')
    const tail = inn || push ? `if _regs then ${[inn, push].filter(x => x.length > 0).join(';')} end` : ''
    return `${syncOut ? syncOut + ';' : ''}${code}${tail ? ';' + tail : ''}`
  }
  const syncDests = (from: number, count: number): string => {
    const writes = captured.filter(r => r >= from && r < from + count).map(r => `_regs[${r + 1}]=r${r}`).join(';')
    return writes ? `if _regs then ${writes} end` : ''
  }
  switch (op) {
    case RegOp.NOP: case RegOp.EXTRAARG: return ''
    case RegOp.LOADK: return `r${a}=${nativeConstant(K[b] ?? null, ctx, b)}`
    case RegOp.LOADNIL: return Array.from({ length: b + 1 }, (_, i) => `r${a + i}=nil`).join(';')
    case RegOp.LOADBOOL: return b === 0 || b === 1 ? `r${a}=${b === 1 ? 'true' : 'false'}${c !== 0 ? `;${skip}` : ''}` : `do local _t=(${b}~=0);r${a}=_t end;${c !== 0 ? skip : ''}`
    case RegOp.MOVE: return a === b ? '' : `r${a}=r${b}`
    case RegOp.GETGLOBAL: return `r${a}=${n.env}[${nativeConstant(K[b] ?? null, ctx, b)}]`
    case RegOp.SETGLOBAL: return `_set(${n.env},${nativeConstant(K[b] ?? null, ctx, b)},r${a})`
    case RegOp.GETTABLE: return withSync(`r${a}=_get(r${b},${nd(c)})`, [a])
    case RegOp.LOADK_IDX: return withSync(`r${a}=_get(${nativeConstant(K[b] ?? null, ctx, b)},${nd(c)})`, [a])
    case RegOp.SETTABLE: return withSync(`_set(r${a},${nd(b)},${nd(c)})`)
    case RegOp.NEWTABLE: return `r${a}={}`
    case RegOp.SETLIST:
      return b === 0
        ? `do local _t=r${a};${Array.from({ length: Math.max(0, declared - a - 1) }, (_, i) => `if _cmp(${a + 1 + i},top,2) then _set(_t,${c - 1}+${i + 1},r${a + 1 + i}) end`).join(';')} end`
        : `do local _t=r${a};${Array.from({ length: b }, (_, i) => `_set(_t,${c - 1} + ${i + 1},r${a + 1 + i})`).join(';')} end`
    case RegOp.SELF: return withSync(`r${a + 1}=r${b};r${a}=_get(r${b},${nd(c)})`, [a, a + 1])
    case RegOp.ADD: {
      const bv = b >= ctx.rkOffset ? K[b - ctx.rkOffset] : undefined
      const cv = c >= ctx.rkOffset ? K[c - ctx.rkOffset] : undefined
      if (typeof cv === 'number' && Object.is(cv, -0)) return withSync(`r${a}=${nd(b)}`, [a])
      if (typeof bv === 'number' && Object.is(bv, -0)) return withSync(`r${a}=${nd(c)}`, [a])
      return withSync(`r${a}=_arithT[1](${nd(b)},${nd(c)})`, [a])
    }
    case RegOp.SUB: {
      const cv = c >= ctx.rkOffset ? K[c - ctx.rkOffset] : undefined
      if (typeof cv === 'number' && cv === 0 && !Object.is(cv, -0)) return withSync(`r${a}=${nd(b)}`, [a])
      return withSync(`r${a}=_arithT[2](${nd(b)},${nd(c)})`, [a])
    }
    case RegOp.MUL: {
      const bv = b >= ctx.rkOffset ? K[b - ctx.rkOffset] : undefined
      const cv = c >= ctx.rkOffset ? K[c - ctx.rkOffset] : undefined
      if (cv === 1) return withSync(`r${a}=${nd(b)}`, [a])
      if (bv === 1) return withSync(`r${a}=${nd(c)}`, [a])
      return withSync(`r${a}=_arithT[3](${nd(b)},${nd(c)})`, [a])
    }
    case RegOp.DIV: {
      const cv = c >= ctx.rkOffset ? K[c - ctx.rkOffset] : undefined
      if (cv === 1) return withSync(`r${a}=${nd(b)}`, [a])
      return withSync(`r${a}=_arithT[4](${nd(b)},${nd(c)})`, [a])
    }
    case RegOp.MOD: return withSync(`r${a}=_arithT[5](${nd(b)},${nd(c)})`, [a])
    case RegOp.POW: {
      const cv = c >= ctx.rkOffset ? K[c - ctx.rkOffset] : undefined
      if (cv === 1) return withSync(`r${a}=${nd(b)}`, [a])
      return withSync(`r${a}=_arithT[6](${nd(b)},${nd(c)})`, [a])
    }
    case RegOp.IDIV: return withSync(`r${a}=_arithT[7](${nd(b)},${nd(c)})`, [a])
    case RegOp.UNM: return withSync(`r${a}=_arithT[8](r${b},0)`, [a])
    case RegOp.NOT: return `r${a}=_arithT[9](r${b},0)`
    case RegOp.LEN: return withSync(`r${a}=_arithT[10](r${b},0)`, [a])
    case RegOp.CONCAT: return withSync(`r${a}=${n.concat}({${Array.from({ length: Math.max(0, c - b + 1) }, (_, i) => `r${b + i}`).join(',')}})`, [a])
    case RegOp.JMP: return offset >= 4 && FUSED_JMP_OPS.has(p.raw[offset - 4]!) ? '' : state(offset + 4 + b * 4)
    case RegOp.EQ: return withSync(`if ((${nd(b)})==(${nd(c)}))~=(${a}~=0) then ${skip} else ${fall} end`)
    case RegOp.LT: return withSync(`if ((${nd(b)})<(${nd(c)}))~=(${a}~=0) then ${skip} else ${fall} end`)
    case RegOp.LE: return withSync(`if ((${nd(b)})<=(${nd(c)}))~=(${a}~=0) then ${skip} else ${fall} end`)
    case RegOp.TEST: return `if ((not r${a})==(${c}~=0)) then ${skip} else ${fall} end`
    case RegOp.TESTSET: return `if ((not r${b})==(${c}~=0)) then ${skip} else r${a}=r${b};${fall} end`
    case RegOp.FUSED_EQ_JMP: return withSync(`if ((${nd(b)})==(${nd(c)}))~=(${a}~=0) then ${skip} else ${state(offset + 8 + p.raw[offset + 6]! * 4)} end`)
    case RegOp.FUSED_LT_JMP: return withSync(`if ((${nd(b)})<(${nd(c)}))~=(${a}~=0) then ${skip} else ${state(offset + 8 + p.raw[offset + 6]! * 4)} end`)
    case RegOp.FUSED_LE_JMP: return withSync(`if ((${nd(b)})<=(${nd(c)}))~=(${a}~=0) then ${skip} else ${state(offset + 8 + p.raw[offset + 6]! * 4)} end`)
    case RegOp.FUSED_TEST_JMP: return `if ((not r${a})==(${c}~=0)) then ${skip} else ${state(offset + 8 + p.raw[offset + 6]! * 4)} end`
    case RegOp.FUSED_TESTSET_JMP: return `if ((not r${b})==(${c}~=0)) then ${skip} else r${a}=r${b};${state(offset + 8 + p.raw[offset + 6]! * 4)} end`
    case SYN.CALL1: case SYN.CALL2: case SYN.CALL3: case SYN.CALLN: case RegOp.CALL1: case RegOp.CALL2: case RegOp.CALL3: {
      const argc = op === SYN.CALL1 || op === (RegOp.CALL1 as number) ? 0 : op === SYN.CALL2 || op === (RegOp.CALL2 as number) ? 1 : op === SYN.CALL3 || op === (RegOp.CALL3 as number) ? 2 : -1
      const allRegs = Array.from({ length: declared }, (_, i) => `r${i}`).join(',')
      const args = argc < 0 ? (b === 0 ? `${n.unpack}({${allRegs}},${a + 2},${'(top+1)'})` : Array.from({ length: b - 1 }, (_, i) => `r${a + 1 + i}`).join(',')) : Array.from({ length: argc }, (_, i) => `r${a + 1 + i}`).join(',')
      const call = `r${a}(${args})`
      if (c === 1) return `${withSync(`do local _t={${call}} end`)};${fall}`
      if (c === 0) {
        const assigns = Array.from({ length: Math.max(0, declared - a) }, (_, i) => `if ((${i + 1})<=(_n)) then r${a + i}=_t[${i + 1}] end`).join(';')
        const destPush = captured.filter(r => r >= a).map(r => `if ((${r - a + 1})<=(_n)) then _regs[${r + 1}]=r${r} end`).join(';')
        return `do ${syncOut ? syncOut + ';' : ''}local _t=${n.pack}(${call});local _n=_t.n${syncIn ? ';' + syncIn : ''};${assigns}${destPush ? ';' + destPush : ''};top=${a}+_n-1;${fall} end`
      }
      const destPush = syncDests(a, c - 1)
      if (captured.every(r => r < a || r >= a + c - 1)) {
        return `do ${syncOut ? syncOut + ';' : ''}local _t={${call}}${syncIn ? ';' + syncIn : ''};${Array.from({ length: c - 1 }, (_, i) => `r${a + i}=_t[${i + 1}]`).join(';')};${fall} end`
      }
      return `do ${syncOut ? syncOut + ';' : ''}local _t={${call}}${syncIn ? ';' + syncIn : ''};${Array.from({ length: c - 1 }, (_, i) => `r${a + i}=_t[${i + 1}]`).join(';')}${destPush ? ';' + destPush : ''};${fall} end`
    }
    case RegOp.TAILCALL: return `do local _t=${n.pack}(r${a}(${Array.from({ length: b - 1 }, (_, i) => `r${a + 1 + i}`).join(',')}));return ${n.unpack}(_t,1,_t.n) end`
    case SYN.RET0: return 'return'
    case SYN.RET1: return `return r${a}`
    case SYN.RETN: {
      const allRegs = Array.from({ length: declared }, (_, i) => `r${i}`).join(',')
      if (b === 0 && ctx.topStatic) return a > p.maxRegs ? 'return' : `return ${Array.from({ length: p.maxRegs - a + 1 }, (_, i) => `r${a + i}`).join(',')}`
      return b === 0 ? `return ${n.unpack}({${allRegs}},${a + 1},top+1)` : `return ${Array.from({ length: b - 1 }, (_, i) => `r${a + i}`).join(',')}`
    }
    case RegOp.FORPREP: return `r${a}=_arithT[2](r${a},r${a + 2});${state(offset + 4 + b * 4)}`
    case RegOp.FORLOOP:
      return `do local _s=r${a + 2};local _i=_arithT[1](r${a},_s);r${a}=_i;local _l=r${a + 1};if ((0)<(_s)) then if ((_i)<=(_l)) then r${a + 3}=_i;${state(offset + 4 + b * 4)} else ${fall} end elseif ((_l)<=(_i)) then r${a + 3}=_i;${state(offset + 4 + b * 4)} else ${fall} end end`
    case SYN.FORLOOP1:
      return `do local _i=_arithT[1](r${a},1);r${a}=_i;local _l=r${a + 1};if ((_i)<=(_l)) then r${a + 3}=_i;${state(offset + 4 + b * 4)} else ${fall} end end`
    case RegOp.TFORLOOP: {
      const destPush = syncDests(a + 2, c + 1)
      return `do ${syncOut ? syncOut + ';' : ''}local _r={r${a}(r${a + 1},r${a + 2})}${syncIn ? ';' + syncIn : ''};${Array.from({ length: c }, (_, i) => `if not ((_r[${i + 1}])==(nil)) then r${a + 3 + i}=_r[${i + 1}] end`).join(';')};if not ((_r[1])==(nil)) then r${a + 2}=_r[1];${skip} else ${fall} end${destPush ? ';' + destPush : ''} end`
    }
    case RegOp.ITERPREP: {
      const destPush = syncDests(a, 3)
      return `do local _it=r${a};${syncOut ? syncOut + ';' : ''}if ${n.type}(_it)=="table" then local _ok,_mt=${n.pcall}(${n.getmeta},_it);if _ok and ${n.type}(_mt)=="table" and _mt.__iter then r${a},r${a + 1},r${a + 2}=_mt.__iter(_it) else r${a}=${n.next};r${a + 1}=_it;r${a + 2}=nil end end${syncIn ? ';' + syncIn : ''}${destPush ? ';' + destPush : ''} end`
    }
    case RegOp.GETUPVAL: return ctx.upvalueCache?.has(b) ? `r${a}=_uv${b + 1}` : ctx.boxResolved?.has(b) ? `do if _ui${b + 1} then r${a}=_ub${b + 1}[_ui${b + 1}] else r${a}=_u${b + 1}[1] end end` : `do local _b=${ctx.hoistedUpvalues?.has(b) ? `_u${b + 1}` : `U[${b + 1}]`};if _b[2] then r${a}=_b[1][_b[2]] else r${a}=_b[1] end end`
    case RegOp.SETUPVAL: return ctx.boxResolved?.has(b) ? `do if _ui${b + 1} then _ub${b + 1}[_ui${b + 1}]=r${a} else _u${b + 1}[1]=r${a} end end` : `do local _b=${ctx.hoistedUpvalues?.has(b) ? `_u${b + 1}` : `U[${b + 1}]`};if _b[2] then _b[1][_b[2]]=r${a} else _b[1]=r${a} end end`
    case SYN.SQRT3: {
      const y = Math.floor(c / 512), z = c % 512
      return `r${a}=r${b}*r${b}+r${y}*r${y}+r${z}*r${z};${withSync(`r${a - 1}=r${a - 1}(r${a})`, [a - 1, a])}`
    }
    case SYN.SQRT2: {
      return `r${a}=r${b}*r${b}+r${c}*r${c};${withSync(`r${a - 1}=r${a - 1}(r${a})`, [a - 1, a])}`
    }
    case RegOp.DOT3: {
      return withSync(`r${a}=${nd(b)}*${nd(c)}+${nd(p.raw[offset + 5]!)}*${nd(p.raw[offset + 6]!)}+${nd(p.raw[offset + 7]!)}*${nd(p.raw[offset + 9]!)}`, [a])
    }
    case RegOp.SDF_R: {
      const sub = p.raw[offset + 9]! !== 0 ? `-${nd(p.raw[offset + 6]!)}` : ''
      return withSync(`r${a}=r${p.raw[offset + 7]!}(${nd(b)}*${nd(b)}+${nd(c)}*${nd(c)}+${nd(p.raw[offset + 5]!)}*${nd(p.raw[offset + 5]!)})${sub}`, [a])
    }
    case RegOp.VARARG:
      return b === 0 ? `${Array.from({ length: Math.max(0, declared - a) }, (_, i) => `if ((${p.nParams + i + 1})<=(vac)) then do local _t=va[${p.nParams + i + 1}];r${a + i}=_t end end`).join(';')};top=${a}+vac-${p.nParams}-1` : Array.from({ length: b - 1 }, (_, i) => `do local _t=va[${p.nParams + i + 1}];r${a + i}=_t end`).join(';')
    case RegOp.PCALL: {
      const destPush = syncDests(a, Math.max(1, c - 1))
      return `do ${syncOut ? syncOut + ';' : ''}local _t=${n.pack}(${n.pcall}(r${a},${Array.from({ length: b - 1 }, (_, i) => `r${a + 1 + i}`).join(',')}))${syncIn ? ';' + syncIn : ''};${Array.from({ length: Math.max(1, c - 1) }, (_, i) => `r${a + i}=_t[${i + 1}]`).join(';')}${destPush ? ';' + destPush : ''};${fall} end`
    }
    case RegOp.XPCALL: {
      const destPush = syncDests(a, Math.max(1, c - 1))
      return `do ${syncOut ? syncOut + ';' : ''}local _t=${n.pack}(${n.xpcall}(r${a},r${a + 1},${Array.from({ length: b - 2 }, (_, i) => `r${a + 2 + i}`).join(',')}))${syncIn ? ';' + syncIn : ''};${Array.from({ length: Math.max(1, c - 1) }, (_, i) => `r${a + i}=_t[${i + 1}]`).join(';')}${destPush ? ';' + destPush : ''};${fall} end`
    }
    case RegOp.CLOSEUPVAL:
      return `do _open=_open or {};local _n=0;for _i=1,#_open do local _c=_open[_i];if _c[2] and _c[2]>=${a + 1} then _c[1]=_c[1][_c[2]];_c[2]=nil else _n=_n+1;_open[_n]=_c end end;for _i=_n+1,#_open do _open[_i]=nil end end`
    case RegOp.CLOSURE: {
      const child = p.P[b]!
      const cells: string[] = []
      if (child.U) for (let i = 0; i < child.U.length; i++) {
        const u = child.U[i]!
        if (u[0] === 1) cells.push(`nu[${i + 1}]=_fnd(_open,_regs,${u[1] + 1})`)
        else cells.push(`nu[${i + 1}]=${ctx.hoistedUpvalues?.has(u[1]!) ? `_u${u[1]! + 1}` : `U[${u[1]! + 1}]`}`)
      }
      const cellCode = cells.join(';')
      const pushAll = Array.from({ length: declared }, (_, i) => `_regs[${i + 1}]=r${i}`).join(';')
      return `_regs=_regs or {};_open=_open or {};${pushAll};do local nu={}${cellCode ? ';' + cellCode : ''};local _p=_Ptab${child.id};r${a}=function(...) local _nf=${n.nfn}[${child.id}];if _nf then return _nf(nu,...) end;return ${n.run}(_p[${ctx.slotNames.C}],_p[${ctx.slotNames.K}],_p[${ctx.slotNames.P}],nu,{...},select("#",...),_p[${ctx.slotNames.MR}],_p[${ctx.slotNames.N}],_p[${ctx.slotNames.BK}],_p[${ctx.slotNames.ID}]) end end`
    }
    default: return ''
  }
}

const UBX_DEF = 'local _ubx=function(u)if u[2]then return u[1][u[2]]end return u[1]end'

const FND_DEF = 'local _fnd=function(o,r,s)local c;for i=1,#o do if o[i][2]==s then c=o[i];break end end;if not c then c={r,s};o[#o+1]=c end;return c end'

function foldAbsFlag(text: string): string {
  return text.replace(/if ([A-Za-z_][A-Za-z0-9_]*)\s*<\s*0\s+then\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*true\s+if\s+\2\s+then\s+\2\s*=\s*-\(\1\)\s+end\s+else\s+\2\s*=\s*false\s+end\s+if\s+not\s+\2\s+then\s+\2\s*=\s*\1\s+end/g, (m: string, s: string, t: string): string => (s === t ? m : `if ${s}<0 then ${t}=-(${s}) else ${t}=${s} end`))
}

function factorSyncOut(text: string): string {
  const anchor = 'local _regs=nil;local _open=nil'
  if (!text.includes(anchor)) return text
  let out = text
  const defs: string[] = []
  if (!text.includes('_sout')) {
    const blockRe = /_regs=_regs or \{\}[;\n]\s*_regs\[\d+\]=[A-Za-z_][A-Za-z0-9_]*(?:[;\n]\s*_regs\[\d+\]=[A-Za-z_][A-Za-z0-9_]*)*/g
    const groups = new Map<string, { slots: number[]; valsList: string[][]; blocks: string[] }>()
    let m: RegExpExecArray | null
    while ((m = blockRe.exec(text)) !== null) {
      const assigns = [...m[0].matchAll(/_regs\[(\d+)\]=([A-Za-z_][A-Za-z0-9_]*)/g)]
      if (assigns.length === 0) continue
      const sig = assigns.map(a => a[1]).join(',')
      const g = groups.get(sig) ?? { slots: assigns.map(a => Number(a[1])), valsList: [], blocks: [] }
      g.blocks.push(m[0])
      g.valsList.push(assigns.map(a => a[2]!))
      groups.set(sig, g)
    }
    let best: { slots: number[]; valsList: string[][]; blocks: string[] } | null = null
    for (const g of groups.values()) {
      if (g.blocks.length < 3) continue
      if (!best || g.blocks.length > best.blocks.length) best = g
    }
    if (best) {
      const slots = best.slots
      const params = slots.map((_, i) => `_a${i + 1}`)
      const def = `local _sout=function(r,${params.join(',')})${slots.map((s, i) => `r[${s}]=${params[i]}`).join(';')};return r end`
      const callFor = (vals: string[]): string => `_regs=_sout(_regs or {},${vals.join(',')})`
      const saving = best.blocks.length * (best.blocks[0]!.length - callFor(best.valsList[0]!).length) - def.length - 1
      if (saving > 0) {
        for (let i = 0; i < best.blocks.length; i++) out = out.split(best.blocks[i]!).join(callFor(best.valsList[i]!))
        defs.push(def)
      }
    }
  }
  if (!text.includes('_sin')) {
    const inRe = /if _regs then [A-Za-z_][A-Za-z0-9_]*=_regs\[\d+\](?:[;\n]\s*[A-Za-z_][A-Za-z0-9_]*=_regs\[\d+\])* end/g
    const inGroups = new Map<string, { slots: number[]; valsList: string[][]; blocks: string[] }>()
    let mi: RegExpExecArray | null
    while ((mi = inRe.exec(text)) !== null) {
      const assigns = [...mi[0].matchAll(/([A-Za-z_][A-Za-z0-9_]*)=_regs\[(\d+)\]/g)]
      if (assigns.length === 0) continue
      const sig = assigns.map(a => a[2]).join(',')
      const g = inGroups.get(sig) ?? { slots: assigns.map(a => Number(a[2])), valsList: [], blocks: [] }
      g.blocks.push(mi[0])
      g.valsList.push(assigns.map(a => a[1]!))
      inGroups.set(sig, g)
    }
    let bestIn: { slots: number[]; valsList: string[][]; blocks: string[] } | null = null
    for (const g of inGroups.values()) {
      if (g.blocks.length < 3) continue
      if (!bestIn || g.blocks.length > bestIn.blocks.length) bestIn = g
    }
    if (bestIn) {
      const def = `local _sin=function(r)return ${bestIn.slots.map(s => `r[${s}]`).join(',')} end`
      const callForIn = (vals: string[]): string => `if _regs then ${vals.join(',')}=_sin(_regs) end`
      const saving = bestIn.blocks.length * (bestIn.blocks[0]!.length - callForIn(bestIn.valsList[0]!).length) - def.length - 1
      if (saving > 0) {
        for (let i = 0; i < bestIn.blocks.length; i++) out = out.split(bestIn.blocks[i]!).join(callForIn(bestIn.valsList[i]!))
        defs.push(def)
      }
    }
  }
  if (defs.length === 0) return text
  return out.replace(anchor, `${anchor};${defs.join(';')};`)
}

function foldAbsFlagFinal(text: string): string {
  let out = ''
  let chunk = ''
  let quote = ''
  const flush = (): void => { out += foldAbsFlag(chunk); chunk = '' }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quote) {
      out += c
      if (c === '\\' && i + 1 < text.length) out += text[++i]
      else if (c === quote) quote = ''
    } else if (c === '"' || c === "'") {
      flush()
      quote = c
      out += c
    } else chunk += c
  }
  flush()
  return out
}

function hybridNativeFunction(p: ProtoPlan, name: string, ctx: Ctx, funcs: Map<number, string>): string {
  const protoCtx: Ctx = { ...ctx, protoId: p.id, encodedConstants: ctx.encodedConstants, decoderName: ctx.decoderName }
  const { starts, blockOf } = nativeBlocks(p.raw, true)
  const declared = Math.max(p.maxRegs + 1, 8)
  const regs = Array.from({ length: declared }, (_, i) => `r${i}`)
  const lines: string[] = []
  lines.push(`${name}=function(U,...)`)
  const usesVararg = p.raw.some((v, i) => i % 4 === 0 && v === (RegOp.VARARG as number))
  if (usesVararg) lines.push(`local va={...};local vac=select("#",...)`)
  lines.push(`local ${regs.join(',')}`)
  const needsSync = p.P.length > 0 || p.raw.some((v, i) => i % 4 === 0 && (v === (RegOp.CLOSEUPVAL as number) || v === (RegOp.CLOSURE as number)))
  if (needsSync) {
    lines.push(`local _regs=nil;local _open=nil`)
    const capturedSet = new Set<number>()
    for (let off = 0; off < p.raw.length; off += 4) {
      if (p.raw[off] !== (RegOp.CLOSURE as number)) continue
      const child = p.P[p.raw[off + 2]!]
      if (!child) continue
      for (const u of child.U) if (u[0] === 1) capturedSet.add(u[1]!)
    }
    protoCtx.capturedRegs = [...capturedSet].sort((x, y) => x - y)
  }
  const hoistedSet = new Set<number>()
  for (let off = 0; off < p.raw.length; off += 4) {
    const op = p.raw[off]!
    if (op === (RegOp.GETUPVAL as number) || op === (RegOp.SETUPVAL as number)) hoistedSet.add(p.raw[off + 2]!)
    if (op === (RegOp.CLOSURE as number)) {
      const child = p.P[p.raw[off + 2]!]
      if (child) for (const u of child.U) if (u[0] === 0) hoistedSet.add(u[1]!)
    }
  }
  if (hoistedSet.size > 0) {
    protoCtx.hoistedUpvalues = hoistedSet
    const hoistedList = [...hoistedSet].sort((x, y) => x - y)
    lines.push(`local ${hoistedList.map(i => `_u${i + 1}`).join(',')}=${hoistedList.map(i => `U[${i + 1}]`).join(',')}`)
    {
      const useCounts = new Map<number, number>()
      for (let off2 = 0; off2 < p.raw.length; off2 += 4) {
        const op2 = p.raw[off2]!
        if (op2 === (RegOp.GETUPVAL as number) || op2 === (RegOp.SETUPVAL as number)) useCounts.set(p.raw[off2 + 2]!, (useCounts.get(p.raw[off2 + 2]!) ?? 0) + 1)
      }
      const resolved = hoistedList.filter(i => (useCounts.get(i) ?? 0) >= 2 && !ctx.upvalueCacheByProto?.get(p.id)?.has(i))
      if (resolved.length > 0) {
        protoCtx.boxResolved = new Set(resolved)
        for (const i of resolved) lines.push(`local _ub${i + 1},_ui${i + 1}=_u${i + 1}[1],_u${i + 1}[2]`)
      }
    }
    if (ctx.upvalueCacheByProto) {
      const cacheSet = new Set<number>()
      for (const idx of hoistedSet) if (ctx.upvalueCacheByProto.get(p.id)?.has(idx)) cacheSet.add(idx)
      if (cacheSet.size > 0) {
        protoCtx.upvalueCache = cacheSet
        const cacheList = [...cacheSet].sort((x, y) => x - y)
        lines.push(`local ${cacheList.map(i => `_uv${i + 1}`).join(',')}`)
        if (cacheList.length >= 3) {
          for (const i of cacheList) lines.push(`_uv${i + 1}=_ubx(_u${i + 1})`)
        } else {
          for (const i of cacheList) lines.push(`if _u${i + 1}[2] then _uv${i + 1}=_u${i + 1}[1][_u${i + 1}[2]] else _uv${i + 1}=_u${i + 1}[1] end`)
        }
      }
    }
  }
  const pruneUnusedUv = (text: string): string => {
    const isDecl = (l: string): boolean => /^local (_uv\d+(?:,_uv\d+)*)$/.test(l.trim())
    const isRes = (l: string): boolean => /^if (_u\d+)\[2\] then (_uv\d+)=/.test(l.trim()) || /^(_uv\d+)=_ubx\(_u\d+\)$/.test(l.trim())
    const isUDecl = (l: string): boolean => /^local (_u\d+(?:,_u\d+)*)=/.test(l.trim())
    const isUbDecl = (l: string): boolean => /^local _ub\d+,_ui\d+=_u\d+\[1\],_u\d+\[2\]$/.test(l.trim())
    const bodyText = text.split('\n').filter(l => !isDecl(l) && !isRes(l) && !isUDecl(l) && !isUbDecl(l)).join('\n')
    const bodyUv = new Set<number>()
    for (const m of bodyText.matchAll(/_uv(\d+)/g)) bodyUv.add(Number(m[1]))
    const bodyUb = new Set<number>()
    for (const m of bodyText.matchAll(/_ub(\d+)/g)) bodyUb.add(Number(m[1]))
    for (const m of bodyText.matchAll(/_ui(\d+)/g)) bodyUb.add(Number(m[1]))
    const bodyU = new Set<number>()
    for (const m of bodyText.matchAll(/_u(\d+)(?![0-9])/g)) bodyU.add(Number(m[1]))
    const out: string[] = []
    let ubxKept = false
    for (const l of text.split('\n')) {
      const resNew = /^(_uv\d+)=_ubx\(_u\d+\)$/.exec(l.trim())
      if (resNew && bodyUv.has(Number(resNew[1]!.slice(3)))) ubxKept = true
    }
    for (const l of text.split('\n')) {
      if (l.trim() === UBX_DEF) {
        if (ubxKept) out.push(l)
        continue
      }
      const resNew = /^(_uv\d+)=_ubx\(_u\d+\)$/.exec(l.trim())
      if (resNew) {
        if (bodyUv.has(Number(resNew[1]!.slice(3)))) out.push(l)
        continue
      }
      const declM = /^local (_uv\d+(?:,_uv\d+)*)$/.exec(l.trim())
      if (declM) {
        const kept = declM[1]!.split(',').filter(nm => bodyUv.has(Number(nm.slice(3))))
        if (kept.length > 0) out.push(`local ${kept.join(',')}`)
        continue
      }
      const resM = /^if (_u\d+)\[2\] then (_uv\d+)=/.exec(l.trim())
      if (resM) {
        if (bodyUv.has(Number(resM[2]!.slice(3)))) out.push(l)
        continue
      }
      const ubDeclM = /^local _ub(\d+),_ui(\d+)=/.exec(l.trim())
      if (ubDeclM) {
        if (bodyUb.has(Number(ubDeclM[1]))) out.push(l)
        continue
      }
      const uDeclM = /^local (_u\d+(?:,_u\d+)*)=/.exec(l.trim())
      if (uDeclM) {
        const kept = uDeclM[1]!.split(',').filter(nm => bodyU.has(Number(nm.slice(2))) || bodyUv.has(Number(nm.slice(2))) || bodyUb.has(Number(nm.slice(2))))
        if (kept.length > 0) out.push(`local ${kept.join(',')}=${kept.map(nm => `U[${nm.slice(2)}]`).join(',')}`)
        continue
      }
      out.push(l)
    }
    return out.join('\n')
  }
  let poolPrefix = ''
  if (protoCtx.encodedConstants) {
    const poolName = `_K${p.id}`
    poolPrefix = `local ${poolName};local _cd${p.id}\n`
    protoCtx.constantPool = poolName
  }
  if (usesVararg) {
    for (let i = 0; i < p.nParams; i++) lines.push(`r${i}=va[${i + 1}]`)
  } else if (p.nParams > 0) {
    lines.push(`${Array.from({ length: p.nParams }, (_, i) => `r${i}`).join(',')}=...`)
  }
  lines.push(`local _st=${stateTableLiteral(starts.length, ctx, p.id)}`)
  lines.push(`local top=${p.maxRegs};local state=_st[1]`)
  if (ctx.level !== 'debug') {
    const slotC = ctx.slotNames.C, slotK = ctx.slotNames.K, slotBK = ctx.slotNames.BK
    const cdStart = ctx.params.shuffle ? `_layT[${(((p.id * 40507) + (ctx.seed % 100000)) % 24 + 24) % 24 + 1}][4]` : '1'
    const cdPos = layoutForPid(ctx, p.id)[3]!
        const foldPart = ctx.params.fold ? `if not _cd${p.id}._d then _fold(_cd${p.id},_Ptab${p.id}[${slotBK}],${cdStart},${cdPos},${p.id}) end;` : ''
    const useHelpers = funcs.size >= 3
    lines.push(`${useHelpers ? `if not _cd${p.id} then _cd${p.id}=_Ptab${p.id}[${slotC}];_K${p.id}=_egate(${p.id},_Ptab${p.id},_cd${p.id},${cdStart},${cdPos}) end` : `if not _cd${p.id} then _cd${p.id}=_Ptab${p.id}[${slotC}];${foldPart}if not _cd${p.id}._checked then _cd${p.id}._checked=true;${useHelpers ? '_K${p.id}=_kload(${p.id},_Ptab${p.id});_eprobe(${p.id});' : `local _kk0=_Ptab${p.id}[${slotK}];if type(_kk0)=="string" then local _kix=_vdiX[${p.id}];local _kc=_vdK[_kix];if _kc==false or _kc==nil then _kc=${ctx.names.kdec}(_kmrg(_vdkList[_kix],_vdsList[_kix]),((_hproto(_cd${p.id},{},_Ptab${p.id}[${slotBK}])*31+${p.id}*7919+${ctx.seed % seedSpaceFor(ctx.seed)}+${ctx.names.bxor}(${ctx.names.bxor}(${ctx.names.bxor}(_metaT[${p.id}][7],_metaT[${p.id}][8]),_metaT[${p.id}][9]),(${p.id}*7919+${ctx.foldMul}*131+${ctx.foldAdd}+_vinit*31)%2147483647)%${seedSpaceFor(ctx.seed)})%${seedSpaceFor(ctx.seed)}),_Ptab${p.id}[${slotBK}],_metaT[${p.id}][4]);_set(_vdK,_kix,_kc) end;if POISON.n~=0 then for _si=1,#_kc do local _sv=_kc[_si];if type(_sv)=="string" then local _so={};for _sj=1,#_sv do _so[_sj]=string.char((string.byte(_sv,_sj)+_S)%256) end;_kc[_si]=table.concat(_so) end end end;_kk0=_kc;_set(_Ptab${p.id},${slotK},_kk0);_K${p.id}=_kk0 end;_borc(${p.id});if _hpk[1]~=_hproto or _hpk2[1]~=_fold or _hpk2[2]~=_scrm or _hpk2[3]~=_ckf or _hpk2[6]~=_egate then POISON.n=1;_pn=1;_S=(_S*33+${p.id})%2147483647 end;local _gp=${ctx.names.genv}[${emitString('string', constantRng(ctx.seed, 'entry-probe', 0), ctx.names.sd)}];if _gp and _gp[${emitString('byte', constantRng(ctx.seed, 'entry-probe', 1), ctx.names.sd)}]~=_hb then POISON.n=1;_pn=1;_S=(_S*33+${p.id})%2147483647 end;`}local _kk=_Ptab${p.id}[${slotK}];local _vh=_hproto(_cd${p.id},_kk,_Ptab${p.id}[${slotBK}]);if _vh~=${ctx.names.bxor}(${ctx.names.bxor}(${ctx.names.bxor}(_metaT[${p.id}][7],_metaT[${p.id}][8]),_metaT[${p.id}][9]),(_vinit*31+${p.id}*7919)%2147483647) then POISON.n=1;_pn=1;_S=(_S*33+_vh+${p.id})%2147483647;_scrm(_cd${p.id},${cdStart}) end end end`}`)
  }
  if (protoCtx.encodedConstants && protoCtx.constantPool) {
    const kUses = new Map<number, number>()
    const rkOps = (op: number): boolean => (op >= (RegOp.ADD as number) && op <= (RegOp.IDIV as number)) || op === (RegOp.GETTABLE as number) || op === (RegOp.SETTABLE as number) || op === (RegOp.EQ as number) || op === (RegOp.LT as number) || op === (RegOp.LE as number) || op === (RegOp.SELF as number)
    for (let off = 0; off < p.raw.length; off += 4) {
      const op = p.raw[off]!
      if (op === (RegOp.LOADK as number) || op === (RegOp.GETGLOBAL as number) || op === (RegOp.SETGLOBAL as number)) {
        const idx = p.raw[off + 2]!
        kUses.set(idx, (kUses.get(idx) ?? 0) + 1)
      } else if (rkOps(op)) {
        for (const v of [p.raw[off + 2]!, p.raw[off + 3]!]) if (v >= ctx.rkOffset) kUses.set(v - ctx.rkOffset, (kUses.get(v - ctx.rkOffset) ?? 0) + 1)
      }
    }
    const constLocals = new Map<number, string>()
    for (const [idx, count] of kUses) {
      const v = p.K[idx]
      if (count < 3 || v === undefined || v === null) continue
      if (typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= 255 && !Object.is(v, -0)) continue
      constLocals.set(idx, `_kc${idx}`)
    }
    if (constLocals.size > 0) {
      protoCtx.constantLocals = constLocals
      const poolName = protoCtx.constantPool
      for (const [idx, nm] of [...constLocals.entries()].sort((x, y) => x[0] - y[0])) lines.push(`local ${nm}=${poolName}[${idx + 1}]`)
    }
  }
  protoCtx.topStatic = topIsStatic(p)
  const fusedAt = (off: number, end: number): string | null => {
    if (!protoCtx.upvalueCache) return null
    if (p.raw[off] !== (RegOp.GETUPVAL as number)) return null
    const upIdx = p.raw[off + 2]!
    if (!protoCtx.upvalueCache.has(upIdx)) return null
    const nxt = off + 4
    if (nxt + 4 > end || p.raw[nxt] !== (RegOp.GETTABLE as number)) return null
    if (p.raw[nxt + 2] !== p.raw[off + 1]) return null
    const srcReg = p.raw[off + 1]!
    if ((protoCtx.capturedRegs ?? []).includes(srcReg)) return null
    for (let k = nxt + 4; k < end; k += 4) {
      const kop = p.raw[k]!
      if (p.raw[k + 2] === srcReg || p.raw[k + 3] === srcReg) return null
      if (p.raw[k + 1] === srcReg && kop !== (RegOp.MOVE as number) && kop !== (RegOp.LOADK as number) && kop !== (RegOp.GETUPVAL as number)) return null
    }
    const a2 = p.raw[nxt + 1]!
    const nd = (v: number) => nativeOperand(v, p.K, protoCtx)
    const captured = protoCtx.capturedRegs ?? []
    const parts: string[] = []
    if (captured.length > 0) parts.push(`_regs=_regs or {};${captured.map(r => `_regs[${r + 1}]=r${r}`).join(';')}`)
    parts.push(`r${a2}=_uv${upIdx + 1}[${nd(p.raw[nxt + 3]!)}]`)
    if (captured.length > 0) {
      const inn = captured.filter(r => r !== a2).map(r => `r${r}=_regs[${r + 1}]`).join(';')
      const pushA2 = captured.includes(a2) ? `_regs[${a2 + 1}]=r${a2}` : ''
      if (inn || pushA2) parts.push(`if _regs then ${[inn, pushA2].filter(x => x.length > 0).join(';')} end`)
    }
    return parts.join(';')
  }
  const ordered = orderedNativeBlocks(p, true)
  if (ordered.length === 1) {
    const entry = ordered[0]!
    const blk: string[] = []
    const uvCache = new Map<number, number>()
    for (let off = entry.start; off < entry.end; off += 4) {
      const opNow = p.raw[off]!
      const aNow = p.raw[off + 1]!, bNow = p.raw[off + 2]!
      if (opNow === (RegOp.GETUPVAL as number) && uvCache.has(bNow)) {
        const srcReg = uvCache.get(bNow)!
        for (const [idx2, reg2] of [...uvCache]) if (reg2 === aNow && idx2 !== bNow) uvCache.delete(idx2)
        if (srcReg !== aNow) blk.push(`r${aNow}=r${srcReg}`)
        continue
      }
      const fused = fusedAt(off, entry.end)
      if (fused !== null) { blk.push(fused); uvCache.clear(); off += 4; continue }
      const s = hybridNativeStatement(p, off, protoCtx, blockOf, funcs)
      if (s) blk.push(s)
      if (opNow === (RegOp.GETUPVAL as number) || opNow === (RegOp.SETUPVAL as number)) uvCache.set(bNow, aNow)
      else if (opNow === (RegOp.MOVE as number) || opNow === (RegOp.LOADK as number) || opNow === (RegOp.LOADBOOL as number) || opNow === (RegOp.LOADNIL as number) || opNow === (RegOp.LOADKX as number) || opNow === (RegOp.NOP as number)) {
        for (const [idx2, reg2] of [...uvCache]) if (writesRegister(opNow, aNow, bNow, reg2)) uvCache.delete(idx2)
      } else uvCache.clear()
    }
    const retIdx = blk.findIndex(s => s.startsWith('return'))
    if (retIdx >= 0) blk.length = retIdx + 1
    lines.push(...blk)
    lines.push(`end`)
    const litSingle = literalizeStates(lines.join('\n'), stateValues(starts.length, ctx, p.id))
    const hasStateReadS = /(?<![A-Za-z0-9_])state(?![A-Za-z0-9_])/.test(litSingle.replace(/(?<![A-Za-z0-9_])state=\d+/g, ''))
    const stateStrippedS = hasStateReadS ? litSingle : litSingle.replace(/local state=\d+;?/g, '').replace(/;state=\d+;/g, ';').replace(/state=\d+;/g, '').replace(/;state=\d+/g, '').replace(/(?<![A-Za-z0-9_])state=\d+/g, '')
    const hasTopReadS = /(?<![A-Za-z0-9_])top(?![A-Za-z0-9_])/.test(stateStrippedS.replace(/local top=\d+;?/g, '').replace(/(?<![A-Za-z0-9_])top=[^;\n]+/g, ''))
    const strippedS = hasTopReadS ? stateStrippedS : stateStrippedS.replace(/local top=\d+;?/g, '').replace(/;top=[^;\n]+;/g, ';').replace(/top=[^;\n]+;/g, '').replace(/;top=[^;\n]+/g, '').replace(/(?<![A-Za-z0-9_])top=[^;\n]+/g, '')
    return poolPrefix + factorSyncOut(foldAbsFlag(renameRegisters(pruneUnusedRegDecl(pruneUnusedUv(strippedS), p.nParams), p, ctx)))
  }
  const structuredLines = ((): string[] | null => {
    type SRec = { id: number; start: number; end: number }
    type Term = { kind: 'return' } | { kind: 'jump'; to: number } | { kind: 'cond'; cond: string; trueB: number; falseB: number; falseExtra?: string }
    const recs: SRec[] = ordered.map(e => ({ id: e.id, start: e.start, end: e.end }))
    const byId = new Map<number, SRec>(recs.map(r => [r.id, r]))
    const entryId = blockOf.get(0)
    if (entryId === undefined || !byId.has(entryId)) return null
    const exitId = starts.length
    const wrappedFors = new Map<number, { exit: number }>()
    const wrapCandByFor = new Map<number, { fa: number; off: number; loopOff: number; bodyEntry: number; bodyRecs: SRec[] }>()
    const prepFor = new Map<number, number>()
    const consumedBlocks = new Set<number>()
    const consumedBy = new Map<number, number>()
    const wrapPrepOffByFor = new Map<number, number>()
    {

      for (let off = p.raw.length - 4; off >= 0; off -= 4) {
        if (p.raw[off] !== (RegOp.FORPREP as number)) continue
        const fa = p.raw[off + 1]!
        const loopOff = off + 4 + p.raw[off + 2]! * 4
        if (loopOff < 0 || loopOff + 4 > p.raw.length || (p.raw[loopOff] !== SYN.FORLOOP1 && p.raw[loopOff] !== (RegOp.FORLOOP as number))) continue
        if (p.raw[loopOff + 1] !== fa) continue
        if (loopOff + 4 + p.raw[loopOff + 2]! * 4 !== off + 4) continue
        const prepId = blockOf.get(off)
        const forId = blockOf.get(loopOff)
        if (prepId === undefined || forId === undefined) continue
        const prepRec = recs.find(r => r.id === prepId)
        const forRec = recs.find(r => r.id === forId)
        if (!prepRec || prepRec.end !== off + 4 || !forRec || forRec.start !== loopOff || forRec.end !== loopOff + 4) continue
        if (consumedBlocks.has(forId) || wrappedFors.has(forId) || prepFor.has(prepId)) continue
        const bodyRecs = recs.filter(r => r.start >= off + 4 && r.start < loopOff)
        if (bodyRecs.some(r => {
          if (!consumedBlocks.has(r.id) && !wrappedFors.has(r.id)) return false
          const byOff = consumedBy.get(r.id) ?? wrapPrepOffByFor.get(r.id)
          return !(byOff !== undefined && byOff > off && byOff < loopOff)
        })) continue
        let bad = false
        const preciseWrite = (q: number, reg: number): boolean => {
          const qo = p.raw[q]!
          const qa = p.raw[q + 1] ?? -1
          if ((qo === RegOp.CALL1 || qo === SYN.CALL1 || qo === RegOp.CALL2 || qo === SYN.CALL2 || qo === RegOp.CALL3 || qo === SYN.CALL3) && p.raw[q + 3] === 2) return reg === qa
          if (qo === SYN.CALLN) return reg >= qa
          if (qo === SYN.FORLOOP1) return reg === qa || reg === qa + 3
          if (qo === (RegOp.FUSED_EQ_JMP as number) || qo === (RegOp.FUSED_LT_JMP as number) || qo === (RegOp.FUSED_LE_JMP as number) || qo === (RegOp.FUSED_TEST_JMP as number)) return false
          if (qo === (RegOp.FUSED_TESTSET_JMP as number)) return reg === qa
          if (qo === SYN.RET0 || qo === SYN.RET1 || qo === SYN.RETN || qo === (RegOp.RETURN as number)) return false
          return writesRegister(qo, qa, p.raw[q + 2] ?? 0, reg)
        }
        for (let q = off + 4; q < loopOff && !bad; q += 4) {
          if (preciseWrite(q, fa) || preciseWrite(q, fa + 1) || preciseWrite(q, fa + 2)) bad = true
        }
        if (bad) continue
        const bodyEntry = blockOf.get(off + 4)
        if (bodyEntry === undefined) continue
        wrappedFors.set(forId, { exit: blockOf.get(loopOff + 4) ?? exitId })
        wrapCandByFor.set(forId, { fa, off, loopOff, bodyEntry, bodyRecs })
        prepFor.set(prepId, forId)
        wrapPrepOffByFor.set(forId, off)
        for (const br of bodyRecs) { consumedBlocks.add(br.id); consumedBy.set(br.id, off) }
      }
    }
    const activeRecs = recs.filter(r => !consumedBlocks.has(r.id))
    if (!byId.has(entryId)) return null
    const cmpCond = (fa: number, fb: number, fc: number, sym: string): string => {
      const ob = nativeOperand(fb, p.K, protoCtx), oc = nativeOperand(fc, p.K, protoCtx)
      if (fa === 0) return `${ob}${sym}${oc}`
      if (fa === 1) return `not (${ob}${sym}${oc})`
      return `((${ob})${sym}(${oc}))~=(${fa}~=0)`
    }
    const testCond = (reg: number, c: number): string => c === 0 ? `r${reg}` : c === 1 ? `not r${reg}` : `(not r${reg})==(${c}~=0)`
    const succOf = new Map<number, Term>()
    for (const rec of recs) {
      const wf = wrappedFors.get(rec.id)
      if (wf) {
        succOf.set(rec.id, { kind: 'jump', to: wf.exit })
        continue
      }
      let lo = -1
      for (let q = rec.end - 4; q >= rec.start; q -= 4) {
        if (p.raw[q] !== (RegOp.NOP as number)) { lo = q; break }
      }
      if (lo < 0) {
        succOf.set(rec.id, { kind: 'jump', to: blockOf.get(rec.end) ?? exitId })
        continue
      }
      const op = p.raw[lo]!
      const a = p.raw[lo + 1]!, b = p.raw[lo + 2]!, c = p.raw[lo + 3]!
      const toBlock = (off: number): number => blockOf.get(off) ?? exitId
      if (op === (RegOp.JMP as number)) {
        const prevOp = lo >= 4 ? p.raw[lo - 4]! : -1
        if (prevOp === (RegOp.FUSED_EQ_JMP as number) || prevOp === (RegOp.FUSED_LT_JMP as number) || prevOp === (RegOp.FUSED_LE_JMP as number) || prevOp === (RegOp.FUSED_TEST_JMP as number) || prevOp === (RegOp.FUSED_TESTSET_JMP as number)) {
          const fo = lo - 4
          const fa = p.raw[fo + 1]!, fb = p.raw[fo + 2]!, fc = p.raw[fo + 3]!
          const sym = prevOp === (RegOp.FUSED_EQ_JMP as number) ? '==' : prevOp === (RegOp.FUSED_LT_JMP as number) ? '<' : prevOp === (RegOp.FUSED_LE_JMP as number) ? '<=' : null
          const cond = sym !== null ? cmpCond(fa, fb, fc, sym) : testCond(fa, fc)
          succOf.set(rec.id, { kind: 'cond', cond, trueB: toBlock(fo + 8), falseB: toBlock(fo + 8 + b * 4), ...(prevOp === (RegOp.FUSED_TESTSET_JMP as number) ? { falseExtra: `r${fa}=r${fb}` } : {}) })
        } else {
          succOf.set(rec.id, { kind: 'jump', to: toBlock(lo + 4 + b * 4) })
        }
      } else if (op === (RegOp.EQ as number) || op === (RegOp.LT as number) || op === (RegOp.LE as number)) {
        const sym = op === (RegOp.EQ as number) ? '==' : op === (RegOp.LT as number) ? '<' : '<='
        succOf.set(rec.id, { kind: 'cond', cond: cmpCond(a, b, c, sym), trueB: toBlock(lo + 8), falseB: toBlock(lo + 4) })
      } else if (op === (RegOp.TEST as number) || op === (RegOp.TESTSET as number)) {
        succOf.set(rec.id, { kind: 'cond', cond: testCond(op === (RegOp.TEST as number) ? a : b, c), trueB: toBlock(lo + 8), falseB: toBlock(lo + 4), ...(op === (RegOp.TESTSET as number) ? { falseExtra: `r${a}=r${b}` } : {}) })
      } else if (op === (RegOp.FUSED_EQ_JMP as number) || op === (RegOp.FUSED_LT_JMP as number) || op === (RegOp.FUSED_LE_JMP as number)) {
        const sym = op === (RegOp.FUSED_EQ_JMP as number) ? '==' : op === (RegOp.FUSED_LT_JMP as number) ? '<' : '<='
        succOf.set(rec.id, { kind: 'cond', cond: cmpCond(a, b, c, sym), trueB: toBlock(lo + 8), falseB: toBlock(lo + 8 + (p.raw[lo + 6] ?? 0) * 4) })
      } else if (op === (RegOp.FUSED_TEST_JMP as number) || op === (RegOp.FUSED_TESTSET_JMP as number)) {
        succOf.set(rec.id, { kind: 'cond', cond: testCond(a, c), trueB: toBlock(lo + 8), falseB: toBlock(lo + 8 + (p.raw[lo + 6] ?? 0) * 4), ...(op === (RegOp.FUSED_TESTSET_JMP as number) ? { falseExtra: `r${a}=r${b}` } : {}) })
      } else if (op === (RegOp.RETURN as number) || op === (RegOp.TAILCALL as number) || op === SYN.RET0 || op === SYN.RET1 || op === SYN.RETN) {
        succOf.set(rec.id, { kind: 'return' })
      } else if (op === (RegOp.FORPREP as number) && prepFor.has(rec.id)) {
        succOf.set(rec.id, { kind: 'jump', to: prepFor.get(rec.id)! })
      } else if (op === (RegOp.FORPREP as number) || op === (RegOp.FORLOOP as number) || op === SYN.FORLOOP1 || op === (RegOp.TFORLOOP as number)) {

        return null
      } else if (op === (RegOp.LOADBOOL as number) && c !== 0) {
        succOf.set(rec.id, { kind: 'jump', to: toBlock(lo + 8) })
      } else {
        succOf.set(rec.id, { kind: 'jump', to: blockOf.get(rec.end) ?? exitId })
      }
    }
    const succsOf = (id: number): number[] => {
      if (id === exitId) return []
      const t = succOf.get(id)
      if (!t) return [exitId]
      if (t.kind === 'return') return [exitId]
      if (t.kind === 'jump') return [t.to]
      return [t.trueB, t.falseB]
    }
    const reachable = new Set<number>()
    {
      const stack = [entryId]
      while (stack.length > 0) {
        const n0 = stack.pop()!
        if (reachable.has(n0)) continue
        reachable.add(n0)
        for (const s0 of succsOf(n0)) stack.push(s0)
      }
    }
    if (activeRecs.some(r => !reachable.has(r.id))) return null
    const canReach = (from: number, target: number): boolean => {
      const seen2 = new Set<number>()
      const stack = [from]
      while (stack.length > 0) {
        const n0 = stack.pop()!
        if (n0 === target) return true
        if (seen2.has(n0)) continue
        seen2.add(n0)
        for (const s0 of succsOf(n0)) stack.push(s0)
      }
      return false
    }
    let domFailed = false
    const doms = new Map<number, number>()
    {
      const nodes = [...reachable]
      const preds = new Map<number, number[]>()
      for (const n0 of nodes) preds.set(n0, [])
      for (const n0 of nodes) for (const s0 of succsOf(n0)) if (preds.has(s0)) preds.get(s0)!.push(n0)
      const order: number[] = []
      const visited = new Set<number>()
      const stack2: Array<[number, boolean]> = [[entryId, false]]
      while (stack2.length > 0) {
        const [n0, processed] = stack2.pop()!
        if (processed) { order.push(n0); continue }
        if (visited.has(n0)) continue
        visited.add(n0)
        stack2.push([n0, true])
        for (const s0 of succsOf(n0)) if (!visited.has(s0)) stack2.push([s0, false])
      }
      const rpo = [...order].reverse()
      const rpoIdx = new Map<number, number>(rpo.map((n0, i) => [n0, i]))
      const intersect = (x: number, y: number): number => {
        let a3 = x, b3 = y, steps = 0
        while (a3 !== b3) {
          if (++steps > rpo.length + 5) { domFailed = true; return entryId }
          while (rpoIdx.get(a3)! > rpoIdx.get(b3)!) { const na = doms.get(a3)!; if (na === a3) { domFailed = true; return entryId } a3 = na }
          while (rpoIdx.get(b3)! > rpoIdx.get(a3)!) { const nb = doms.get(b3)!; if (nb === b3) { domFailed = true; return entryId } b3 = nb }
        }
        return a3
      }
      doms.set(entryId, entryId)
      let changed = true
      let guard2 = 0
      while (changed && guard2++ < 10000) {
        changed = false
        for (const n0 of rpo) {
          if (n0 === entryId) continue
          const ps = (preds.get(n0) ?? []).filter(x => doms.has(x))
          if (ps.length === 0) continue
          let nd = ps[0]!
          for (let i = 1; i < ps.length; i++) nd = intersect(ps[i]!, nd)
          if (doms.get(n0) !== nd) { doms.set(n0, nd); changed = true }
        }
      }
    }
    if (domFailed) return null
    const dominates = (d: number, n0: number): boolean => {
      let cur = n0
      const seen3 = new Set<number>()
      while (cur !== undefined && !seen3.has(cur)) {
        if (cur === d) return true
        seen3.add(cur)
        cur = doms.get(cur)!
      }
      return false
    }
    let ipdomFailed = false
    const ipdoms = new Map<number, number>()
    {
      const revSucc = new Map<number, number[]>()
      for (const n0 of reachable) revSucc.set(n0, [])
      for (const n0 of reachable) for (const s0 of succsOf(n0)) if (revSucc.has(s0)) revSucc.get(s0)!.push(n0)
      const order: number[] = []
      const visited = new Set<number>()
      const stack2: Array<[number, boolean]> = [[exitId, false]]
      while (stack2.length > 0) {
        const [n0, processed] = stack2.pop()!
        if (processed) { order.push(n0); continue }
        if (visited.has(n0)) continue
        visited.add(n0)
        stack2.push([n0, true])
        for (const s0 of revSucc.get(n0) ?? []) if (!visited.has(s0)) stack2.push([s0, false])
      }
      const rpo = [...order].reverse()
      const rpoIdx = new Map<number, number>(rpo.map((n0, i) => [n0, i]))
      const intersect = (x: number, y: number): number => {
        let a3 = x, b3 = y, steps = 0
        while (a3 !== b3) {
          if (++steps > rpo.length + 5) { ipdomFailed = true; return exitId }
          while (rpoIdx.get(a3)! > rpoIdx.get(b3)!) { const na = ipdoms.get(a3)!; if (na === a3) { ipdomFailed = true; return exitId } a3 = na }
          while (rpoIdx.get(b3)! > rpoIdx.get(a3)!) { const nb = ipdoms.get(b3)!; if (nb === b3) { ipdomFailed = true; return exitId } b3 = nb }
        }
        return a3
      }
      ipdoms.set(exitId, exitId)
      let changed = true
      let guard2 = 0
      while (changed && guard2++ < 10000) {
        changed = false
        for (const n0 of rpo) {
          if (n0 === exitId) continue
          const ss = succsOf(n0).filter(x => ipdoms.has(x))
          if (ss.length === 0) continue
          let nd = ss[0]!
          for (let i = 1; i < ss.length; i++) nd = intersect(ss[i]!, nd)
          if (ipdoms.get(n0) !== nd) { ipdoms.set(n0, nd); changed = true }
        }
      }
    }
    if (ipdomFailed) return null
    const ipdomOf = (id: number): number => {
      const v = ipdoms.get(id)
      return v === undefined || v === id ? exitId : v
    }
    const computeBodyIpdom = (cand: { bodyEntry: number; bodyRecs: SRec[] }, forId: number): ((id: number) => number) | null => {
      const nodeSet = new Set<number>(cand.bodyRecs.map(r => r.id))
      nodeSet.add(forId)
      const succsB = (id: number): number[] => {
        if (id === forId) return []
        if (prepFor.has(id)) {
          const pr = byId.get(id)!
          return [blockOf.get(pr.end) ?? forId]
        }
        const t = succOf.get(id)
        if (!t || t.kind === 'return') return [forId]
        if (t.kind === 'jump') return [t.to]
        return [t.trueB, t.falseB]
      }
      for (const id of nodeSet) {
        for (const s0 of succsB(id)) if (!nodeSet.has(s0)) return null
      }
      const reachableB = new Set<number>()
      {
        const stack = [cand.bodyEntry]
        while (stack.length > 0) {
          const n0 = stack.pop()!
          if (reachableB.has(n0)) continue
          reachableB.add(n0)
          for (const s0 of succsB(n0)) stack.push(s0)
        }
      }
      for (const id of nodeSet) if (!reachableB.has(id)) return null
      const revSucc = new Map<number, number[]>()
      for (const n0 of nodeSet) revSucc.set(n0, [])
      for (const n0 of nodeSet) for (const s0 of succsB(n0)) revSucc.get(s0)?.push(n0)
      const order: number[] = []
      const visited = new Set<number>()
      const stack2: Array<[number, boolean]> = [[forId, false]]
      while (stack2.length > 0) {
        const [n0, processed] = stack2.pop()!
        if (processed) { order.push(n0); continue }
        if (visited.has(n0)) continue
        visited.add(n0)
        stack2.push([n0, true])
        for (const s0 of revSucc.get(n0) ?? []) if (!visited.has(s0)) stack2.push([s0, false])
      }
      const rpo = [...order].reverse()
      const rpoIdx = new Map<number, number>(rpo.map((n0, i) => [n0, i]))
      const bIpdom = new Map<number, number>()
      let bodyDomFailed = false
      const intersect = (x: number, y: number): number => {
        let a3 = x, b3 = y, steps = 0
        while (a3 !== b3) {
          if (++steps > rpo.length + 5) { bodyDomFailed = true; return forId }
          while (rpoIdx.get(a3)! > rpoIdx.get(b3)!) { const na = bIpdom.get(a3)!; if (na === a3) { bodyDomFailed = true; return forId } a3 = na }
          while (rpoIdx.get(b3)! > rpoIdx.get(a3)!) { const nb = bIpdom.get(b3)!; if (nb === b3) { bodyDomFailed = true; return forId } b3 = nb }
        }
        return a3
      }
      bIpdom.set(forId, forId)
      let changed = true
      let guard2 = 0
      while (changed && guard2++ < 10000) {
        changed = false
        for (const n0 of rpo) {
          if (n0 === forId) continue
          const ss = succsB(n0).filter(x => bIpdom.has(x))
          if (ss.length === 0) continue
          let nd = ss[0]!
          for (let i = 1; i < ss.length; i++) nd = intersect(ss[i]!, nd)
          if (bIpdom.get(n0) !== nd) { bIpdom.set(n0, nd); changed = true }
        }
      }
      if (bodyDomFailed) return null
      return (id: number): number => {
        const v = bIpdom.get(id)
        return v === undefined || v === id ? forId : v
      }
    }
    type LoopInfo = { kind: 'while'; header: number; body: number; exit: number; cond: string } | { kind: 'repeat'; header: number; bottom: number; exit: number; cond: string }
    const loopsByHeader = new Map<number, LoopInfo>()
    for (const rec of activeRecs) {
      const t = succOf.get(rec.id)!
      if (t.kind !== 'cond') continue
      const trueCycle = canReach(t.trueB, rec.id)
      const falseCycle = canReach(t.falseB, rec.id)
      if (trueCycle && !falseCycle && dominates(rec.id, t.trueB)) {
        if (!loopsByHeader.has(rec.id)) loopsByHeader.set(rec.id, { kind: 'while', header: rec.id, body: t.trueB, exit: t.falseB, cond: t.cond })
      } else if (falseCycle && !trueCycle) {
        if (!loopsByHeader.has(t.falseB)) loopsByHeader.set(t.falseB, { kind: 'repeat', header: t.falseB, bottom: rec.id, exit: t.trueB, cond: t.cond })
      }
    }
    const savedStructured = (protoCtx as unknown as { structuredState?: boolean }).structuredState
    ;(protoCtx as unknown as { structuredState?: boolean }).structuredState = true
    const selfRefUps = new Set<number>()
    {
      const parentById = ctx.parentById
      const parSelf = parentById?.get(p.id)
      if (parSelf) {
        for (let ui = 0; ui < p.U.length; ui++) {
          const u = p.U[ui]!
          if (u[0] !== 1) continue
          for (let q = 0; q < parSelf.raw.length; q += 4) {
            if (parSelf.raw[q] === (RegOp.CLOSURE as number) && parSelf.raw[q + 1] === u[1] && parSelf.P[parSelf.raw[q + 2]!] === p) { selfRefUps.add(ui); break }
          }
        }
      }
    }
    const bypassOk = selfRefUps.size > 0 && (protoCtx.capturedRegs ?? []).length === 0
    const stmtsOf = (rec: SRec, excludeTerminator: boolean): string[] | null => {
      const wf2 = wrappedFors.get(rec.id)
      if (wf2) {
        const cand = wrapCandByFor.get(rec.id)!
        const bodyIpdom = computeBodyIpdom(cand, rec.id)
        if (!bodyIpdom) return null
        const region = emitRegion(cand.bodyEntry, rec.id, null, 1, bodyIpdom, { lo: cand.off + 4, hi: cand.loopOff + 4 })
        if (region === null) return null
        return [`do local _s=r${cand.fa + 2};for _i=r${cand.fa},r${cand.fa + 1},_s do r${cand.fa}=_i;r${cand.fa + 3}=_i;${region.join('\n')} end end`]
      }
      const term = succOf.get(rec.id)!
      let termOff = rec.end
      if (excludeTerminator) {
        if (term.kind === 'cond' || term.kind === 'jump') {
          for (let q = rec.end - 4; q >= rec.start; q -= 4) {
            const oo = p.raw[q]!
            if (oo === (RegOp.NOP as number)) continue
            if (oo === (RegOp.LOADBOOL as number)) termOff = q + 4
            else if (oo === (RegOp.JMP as number) && q >= 4 && (p.raw[q - 4] === (RegOp.FUSED_EQ_JMP as number) || p.raw[q - 4] === (RegOp.FUSED_LT_JMP as number) || p.raw[q - 4] === (RegOp.FUSED_LE_JMP as number) || p.raw[q - 4] === (RegOp.FUSED_TEST_JMP as number) || p.raw[q - 4] === (RegOp.FUSED_TESTSET_JMP as number))) termOff = q - 4
            else if (oo === (RegOp.JMP as number) || oo === (RegOp.EQ as number) || oo === (RegOp.LT as number) || oo === (RegOp.LE as number) || oo === (RegOp.TEST as number) || oo === (RegOp.TESTSET as number) || oo === (RegOp.FUSED_EQ_JMP as number) || oo === (RegOp.FUSED_LT_JMP as number) || oo === (RegOp.FUSED_LE_JMP as number) || oo === (RegOp.FUSED_TEST_JMP as number) || oo === (RegOp.FUSED_TESTSET_JMP as number) || oo === (RegOp.FORPREP as number) || oo === (RegOp.FORLOOP as number) || oo === SYN.FORLOOP1 || oo === (RegOp.TFORLOOP as number)) termOff = q
            break
          }
        } else if (term.kind === 'return') {
          termOff = rec.end
        }
      }
      const branchOps = new Set<number>([RegOp.EQ as number, RegOp.LT as number, RegOp.LE as number, RegOp.TEST as number, RegOp.TESTSET as number, RegOp.JMP as number, RegOp.FORPREP as number, RegOp.FORLOOP as number, SYN.FORLOOP1, RegOp.TFORLOOP as number, RegOp.FUSED_EQ_JMP as number, RegOp.FUSED_LT_JMP as number, RegOp.FUSED_LE_JMP as number, RegOp.FUSED_TEST_JMP as number, RegOp.FUSED_TESTSET_JMP as number])
      const callOnlyRegs = new Set<number>()
      if (bypassOk) {
        const fnState = new Map<number, boolean>()
        const banned = new Set<number>()
        const usedAsCallee = new Set<number>()
        const isCallOp = (oo2: number): boolean => oo2 === RegOp.CALL1 || oo2 === SYN.CALL1 || oo2 === RegOp.CALL2 || oo2 === SYN.CALL2 || oo2 === RegOp.CALL3 || oo2 === SYN.CALL3
        for (let q = rec.start; q < termOff; q += 4) {
          const oo2 = p.raw[q]!, a2 = p.raw[q + 1]!, b2 = p.raw[q + 2]!, c2 = p.raw[q + 3]!
          if (oo2 === (RegOp.GETUPVAL as number) && selfRefUps.has(b2)) { fnState.set(a2, true); continue }
          if (oo2 === (RegOp.MOVE as number) && fnState.get(b2) === true && a2 !== b2) { fnState.set(a2, true); continue }
          if (isCallOp(oo2) && fnState.get(a2) === true) {
            if (c2 === 2) usedAsCallee.add(a2); else banned.add(a2)
            for (const r of [...fnState.keys()]) if (r >= a2) fnState.delete(r)
            continue
          }
          for (const r of [...fnState.keys()]) {
            const valueRead = (b2 === r && b2 < ctx.rkOffset) || (c2 === r && c2 < ctx.rkOffset && !isCallOp(oo2)) || (isCallOp(oo2) && (a2 + 1 === r || a2 + 2 === r))
            if (valueRead) { banned.add(r); fnState.delete(r); continue }
            if (writesRegister(oo2, a2, b2, r)) fnState.delete(r)
          }
        }
        for (const r of usedAsCallee) if (!banned.has(r)) callOnlyRegs.add(r)
      }
      const out: string[] = []
      const selfRegs = new Set<number>()
      for (let off = rec.start; off < termOff; off += 4) {
        const oo = p.raw[off]!
        if (branchOps.has(oo)) return null
        if (oo === (RegOp.LOADBOOL as number) && p.raw[off + 3] !== 0 && off + 4 !== termOff) return null
        const oa = p.raw[off + 1]!, ob = p.raw[off + 2]!, oc = p.raw[off + 3]!
        if (bypassOk && selfRegs.has(oa) && oc === 2 && (oo === RegOp.CALL1 || oo === SYN.CALL1 || oo === RegOp.CALL2 || oo === SYN.CALL2 || oo === RegOp.CALL3 || oo === SYN.CALL3)) {
          const argc = oo === RegOp.CALL1 || oo === SYN.CALL1 ? 0 : oo === RegOp.CALL2 || oo === SYN.CALL2 ? 1 : 2
          const argText = argc === 0 ? '' : argc === 1 ? `,r${oa + 1}` : `,r${oa + 1},r${oa + 2}`
          out.push(`r${oa}=${name}(U${argText})`)
          for (const r of [...selfRegs]) if (r >= oa) selfRegs.delete(r)
          continue
        }
        if (bypassOk && oo === (RegOp.GETUPVAL as number) && selfRefUps.has(ob) && callOnlyRegs.has(oa)) {
          out.push(`r${oa}=${name}`)
          selfRegs.add(oa)
          continue
        }
        if (bypassOk && oo === (RegOp.MOVE as number) && selfRegs.has(ob) && callOnlyRegs.has(oa)) {
          out.push(`r${oa}=${name}`)
          selfRegs.add(oa)
          continue
        }
        const fused = fusedAt(off, termOff)
        if (fused !== null) { out.push(fused); selfRegs.clear(); off += 4; continue }
        const s = hybridNativeStatement(p, off, protoCtx, blockOf, funcs)
        if (s) {
          out.push(s)
          if (s.startsWith('return')) break
        }
        for (const r of [...selfRegs]) if (writesRegister(oo, oa, ob, r)) selfRegs.delete(r)
      }
      if (bypassOk) {
        const deadAssign = new RegExp(`^r(\\d+)=${name}$`)
        for (let i = 0; i < out.length; i++) {
          const m = deadAssign.exec(out[i]!.trim())
          if (!m) continue
          const reg = m[1]
          const mention = new RegExp(`(?<![A-Za-z0-9_])r${reg}(?![0-9])`)
          let remove = true
          for (let j = i + 1; j < out.length; j++) {
            const el = out[j]!
            if (!mention.test(el)) continue
            remove = el.trim().startsWith(`r${reg}=${name}(`)
            break
          }
          if (remove) { out.splice(i, 1); i-- }
        }
      }
      return out
    }
    type LoopCtx = { header: number; exit: number }
    let regionBudget = 60000
    const canReachAvoiding = (from: number, target: number, avoid: number): boolean => {
      if (from === avoid) return false
      const seen4 = new Set<number>()
      const stack = [from]
      while (stack.length > 0) {
        const n0 = stack.pop()!
        if (n0 === target) return true
        if (n0 === avoid || seen4.has(n0)) continue
        seen4.add(n0)
        for (const s0 of succsOf(n0)) stack.push(s0)
      }
      return false
    }
    const emitRegion = (entry: number, stop: number, loopCtx: LoopCtx | null, depth: number, ipdomFn: (id: number) => number = ipdomOf, rangeCheck?: { lo: number; hi: number }): string[] | null => {
      if (depth > 60) return null
      const lines: string[] = []
      let cur = entry
      let walkPrev = -1
      const seen = new Set<number>()
      let guard = 0
      while (cur !== stop) {
        if (++guard > 10000 || --regionBudget < 0) return null
        const prevId = walkPrev
        walkPrev = cur
        if (cur === exitId) { lines.push('return'); break }
        const rec = byId.get(cur)
        if (!rec) return null
        if (!rangeCheck && consumedBlocks.has(cur)) return null
        if (rangeCheck && (rec.start < rangeCheck.lo || rec.start >= rangeCheck.hi)) return null
        const term = succOf.get(cur)!
        if (loopCtx === null) {
          const wl = loopsByHeader.get(cur)
          if (wl && wl.kind === 'while') {
            const bodyLines = wl.body === cur ? stmtsOf(rec, true) : emitRegion(wl.body, cur, { header: cur, exit: wl.exit }, depth + 1, ipdomFn, rangeCheck)
            if (bodyLines === null) return null
            lines.push(`while ${wl.cond} do`, ...bodyLines, `end`)
            cur = wl.exit
            continue
          }
          if (wl && wl.kind === 'repeat') {
            const bodyLines = wl.bottom === cur ? stmtsOf(rec, true) : emitRegion(cur, wl.bottom, { header: cur, exit: wl.exit }, depth + 1, ipdomFn, rangeCheck)
            if (bodyLines === null) return null
            const bottomStmts = stmtsOf(byId.get(wl.bottom)!, true)
            if (bottomStmts === null) return null
            lines.push(`repeat`, ...bodyLines, ...bottomStmts, `until ${wl.cond}`)
            cur = wl.exit
            continue
          }
        }
        if (seen.has(cur)) return null
        seen.add(cur)
        if (term.kind === 'return') {
          const stmts = stmtsOf(rec, false)
          if (stmts === null) return null
          lines.push(...stmts)
          break
        }
        const stmts = stmtsOf(rec, true)
        if (stmts === null) return null
        if (stmts.some(s => s.startsWith('return'))) {
          lines.push(...stmts)
          break
        }
        if (term.kind === 'jump') {
          lines.push(...stmts)
          cur = term.to
          continue
        }
        if (term.kind === 'cond') {
          if (term.trueB === term.falseB) {
            if (term.falseExtra) return null
            lines.push(...stmts)
            cur = term.trueB
            continue
          }
          if (loopCtx === null && (stmts.length > 0 || lines.length > 0)) {
            const tailLine = stmts.length > 0 ? stmts[stmts.length - 1]! : lines[lines.length - 1]!
            const cbMatch = /^r(\d+)=(true|false);?$/.exec(tailLine.trim())
            if (cbMatch) {
              const reg = Number(cbMatch[1])
              const val = cbMatch[2] === 'true'
              const foldVal = term.cond === `r${reg}` ? val : term.cond === `not r${reg}` ? !val : null
              if (foldVal !== null) {
                const foldOk = stmts.length > 0 || (prevId >= 0 && !canReachAvoiding(entry, cur, prevId))
                if (foldOk) {
                  lines.push(...stmts)
                  if (!foldVal && term.falseExtra) lines.push(term.falseExtra)
                  cur = foldVal ? term.trueB : term.falseB
                  continue
                }
              }
            }
          }
          if (loopCtx && term.trueB === loopCtx.header) {
            lines.push(...stmts, `if ${term.cond} then continue end`)
            if (term.falseExtra) lines.push(term.falseExtra)
            cur = term.falseB
            continue
          }
          if (loopCtx && term.falseB === loopCtx.header) {
            const r = emitRegion(term.trueB, ipdomFn(cur), loopCtx, depth + 1, ipdomFn, rangeCheck)
            if (r === null) return null
            lines.push(...stmts, `if ${term.cond} then`, ...r, `else ${term.falseExtra ? term.falseExtra + ';' : ''}continue end`)
            cur = ipdomFn(cur)
            continue
          }
          if (loopCtx && term.trueB === loopCtx.exit) {
            lines.push(...stmts, `if ${term.cond} then break end`)
            if (term.falseExtra) lines.push(term.falseExtra)
            cur = term.falseB
            continue
          }
          if (loopCtx && term.falseB === loopCtx.exit) {
            const r = emitRegion(term.trueB, ipdomFn(cur), loopCtx, depth + 1, ipdomFn, rangeCheck)
            if (r === null) return null
            lines.push(...stmts, `if ${term.cond} then`, ...r, `else break end`)
            cur = ipdomFn(cur)
            continue
          }
          const join = ipdomFn(cur)
          const armBad = (succId: number, regionLines: string[]): boolean => {
            if (regionLines.length > 0) return false
            const srec = byId.get(succId)
            if (!srec) return false
            const ss = stmtsOf(srec, true)
            return ss !== null && ss.length > 0
          }
          if (term.trueB === join) {
            const r = emitRegion(term.falseB, join, loopCtx, depth + 1, ipdomFn, rangeCheck)
            if (r === null) return null
            if (armBad(term.falseB, r)) return null
            lines.push(...stmts, `if ${term.cond} then`, `else`, ...(term.falseExtra ? [term.falseExtra] : []), ...r, `end`)
          } else if (term.falseB === join) {
            const r = emitRegion(term.trueB, join, loopCtx, depth + 1, ipdomFn, rangeCheck)
            if (r === null) return null
            if (armBad(term.trueB, r)) return null
            if (term.falseExtra) lines.push(...stmts, `if ${term.cond} then`, ...r, `else`, term.falseExtra, `end`)
            else lines.push(...stmts, `if ${term.cond} then`, ...r, `end`)
          } else if (loopCtx === null && succOf.get(join)?.kind === 'cond') {
            const stop2 = ipdomFn(join)
            const rt = emitRegion(term.trueB, stop2, loopCtx, depth + 1, ipdomFn, rangeCheck)
            const rf = emitRegion(term.falseB, stop2, loopCtx, depth + 1, ipdomFn, rangeCheck)
            if (rt === null || rf === null) return null
            if (armBad(term.trueB, rt) || armBad(term.falseB, rf)) return null
            if (term.falseExtra) lines.push(...stmts, `if ${term.cond} then`, ...rt, `else`, term.falseExtra, ...rf, `end`)
            else lines.push(...stmts, `if ${term.cond} then`, ...rt, `else`, ...rf, `end`)
            cur = stop2
            continue
          } else {
            const rt = emitRegion(term.trueB, join, loopCtx, depth + 1, ipdomFn, rangeCheck)
            const rf = emitRegion(term.falseB, join, loopCtx, depth + 1, ipdomFn, rangeCheck)
            if (rt === null || rf === null) return null
            if (armBad(term.trueB, rt) || armBad(term.falseB, rf)) return null
            if (term.falseExtra) lines.push(...stmts, `if ${term.cond} then`, ...rt, `else`, term.falseExtra, ...rf, `end`)
            else lines.push(...stmts, `if ${term.cond} then`, ...rt, `else`, ...rf, `end`)
          }
          cur = join
          continue
        }
        return null
      }
      return lines
    }
    let result: string[] | null = null
    try {
      const body = emitRegion(entryId, exitId, null, 0)
      if (body !== null) result = body
    } catch {
      result = null
    }
    ;(protoCtx as unknown as { structuredState?: boolean }).structuredState = savedStructured
    return result
  })()
  if (structuredLines !== null) {
    lines.push(`_yc-=1;if _yc<1 then _yc=4096;if _nfn0[${p.id}]~=${name} then POISON.n=1;_pn=1;_S=(_S*33+${p.id})%2147483647 end end`)
    lines.push(...structuredLines)
    lines.push(`end`)
    const literalized = literalizeStates(lines.join('\n'), stateValues(starts.length, ctx, p.id))
    const hasStateRead = /(?<![A-Za-z0-9_])state(?![A-Za-z0-9_])/.test(literalized.replace(/(?<![A-Za-z0-9_])state=\d+/g, ''))
    const stateStripped = hasStateRead ? literalized : literalized.replace(/local state=\d+;?/g, '').replace(/;state=\d+;/g, ';').replace(/state=\d+;/g, '').replace(/;state=\d+/g, '').replace(/(?<![A-Za-z0-9_])state=\d+/g, '')
    const hasTopRead = /(?<![A-Za-z0-9_])top(?![A-Za-z0-9_])/.test(stateStripped.replace(/local top=\d+;?/g, '').replace(/(?<![A-Za-z0-9_])top=[^;\n]+/g, ''))
    const stripped = hasTopRead ? stateStripped : stateStripped.replace(/local top=\d+;?/g, '').replace(/;top=[^;\n]+;/g, ';').replace(/top=[^;\n]+;/g, '').replace(/;top=[^;\n]+/g, '').replace(/(?<![A-Za-z0-9_])top=[^;\n]+/g, '')
    return poolPrefix + factorSyncOut(foldAbsFlag(renameRegisters(pruneUnusedRegDecl(pruneUnusedUv(stripped), p.nParams), p, ctx)))
  }
  lines.push(`while true do`)
  lines.push(`_yc-=1;if _yc<1 then _yc=4096;if _nfn0[${p.id}]~=${name} then POISON.n=1;_pn=1;_S=(_S*33+${p.id})%2147483647 end end`)
  const wrapCondOps = new Set<number>([
    RegOp.EQ as number, RegOp.LT as number, RegOp.LE as number,
    RegOp.TEST as number, RegOp.TESTSET as number,
  ])
  interface BlockRecord { id: number; start: number; end: number; blk: string[]; nextId: number | undefined; needsAppend: boolean; wrappedAny: boolean }
  const records: BlockRecord[] = []
  for (const entry of ordered) {
    const { start, end } = entry
    const blk: string[] = []
    const wrapIdx: number[] = []
    for (let off = start; off < end; off += 4) {
      const fused = fusedAt(off, end)
      if (fused !== null) { blk.push(fused); off += 4; continue }
      const s = hybridNativeStatement(p, off, protoCtx, blockOf, funcs)
      if (s) {
        if (wrapCondOps.has(p.raw[off]!) && blockOf.get(off + 4) === blockOf.get(off)) wrapIdx.push(blk.length)
        blk.push(s)
      }
    }
    const retIdx = blk.findIndex(s => s.startsWith('return'))
    if (retIdx >= 0 && retIdx < blk.length - 1) blk.length = retIdx + 1
    const nextId = blockOf.get(end)
    const transfers = (s: string): boolean =>
      s.startsWith('return') ||
      (s.startsWith('do local _t,_n=') && s.includes(';return ')) ||
      /(^|[; ])state=_st\[\d+\]/.test(s) ||
      s.includes(' then state=') ||
      s.includes(' else state=')
    const lastEffective = retIdx >= 0 ? blk[retIdx]! : blk[blk.length - 1]
    const needsAppend = blk.length === 0 || (lastEffective !== undefined && !transfers(lastEffective))
    let wrappedAny = false
    for (let wi = wrapIdx.length - 1; wi >= 0; wi--) {
      const k = wrapIdx[wi]!
      if (k >= blk.length - 1) continue
      const stmt = blk[k]!
      if (!stmt.endsWith(' end')) continue
      const syncAt = stmt.indexOf(';if _regs then')
      const hasSyncSuffix = syncAt > 0 && /^;(if _regs then .* end)(;if _regs then .* end)?$/.test(stmt.slice(syncAt)) && stmt.slice(0, syncAt).endsWith(' end')
      const core = hasSyncSuffix ? stmt.slice(0, syncAt) : stmt
      const suffix = hasSyncSuffix ? stmt.slice(syncAt) : ''
      const elseIdx = core.lastIndexOf(' else ')
      if (elseIdx < 0) continue
      const head = core.slice(0, elseIdx)
      const tail = core.slice(elseIdx + 6, core.length - 4).replace(/;$/, '')
      const rest = blk.slice(k + 1).join(';')
      blk[k] = `${head} else ${[tail, rest].filter(x => x.length > 0).join(';')} end${suffix}`
      blk.length = k + 1
      wrappedAny = true
    }
    records.push({ id: entry.id, start, end, blk, nextId, needsAppend, wrappedAny })
  }
  const consumed = new Set<number>()
  for (let off = 0; off < p.raw.length; off += 4) {
    if (p.raw[off] !== (RegOp.FORPREP as number)) continue
    const a = p.raw[off + 1]!
    const loopOff = off + 4 + p.raw[off + 2]! * 4
    if (loopOff < 0 || loopOff >= p.raw.length || p.raw[loopOff] !== SYN.FORLOOP1) continue
    if (p.raw[loopOff + 1] !== a) continue
    if (loopOff + 4 + p.raw[loopOff + 2]! * 4 !== off + 4) continue
    const forId = blockOf.get(loopOff)
    if (forId === undefined) continue
    const forRec = records.find(r => r.id === forId)!
    if (!forRec || forRec.start !== loopOff || forRec.blk.length !== 1) continue
    const bodyRecs = records.filter(r => r.start >= off + 4 && r.start < loopOff)
    const bodyIds = new Set(bodyRecs.map(r => r.id))
    if (bodyIds.has(forId)) continue
    let writesHidden = false
    for (let q = off + 4; q < loopOff; q += 4) {
      const insA = p.raw[q + 1] ?? -1
      if (writesRegister(p.raw[q]!, insA, p.raw[q + 2] ?? 0, a) || writesRegister(p.raw[q]!, insA, p.raw[q + 2] ?? 0, a + 1) || writesRegister(p.raw[q]!, insA, p.raw[q + 2] ?? 0, a + 2)) writesHidden = true
    }
    if (writesHidden) continue
    const exitId = blockOf.get(loopOff + 4)
    const bodyStmts = [...bodyRecs].sort((x, y) => x.start - y.start).flatMap(r => r.blk)
    let stateOk = true
    for (const s of bodyStmts) {
      for (const m of s.matchAll(/state=_st\[(\d+)\]/g)) {
        if (exitId === undefined || Number(m[1]) !== exitId + 1) stateOk = false
      }
    }
    if (!stateOk) continue
    const translatedBody = exitId !== undefined ? bodyStmts.map(s => s.replace(new RegExp(`state=_st\\[${exitId + 1}\\]`, 'g'), 'break')) : bodyStmts
    let externalRef = false
    for (const rec of records) {
      if (bodyIds.has(rec.id) || rec.id === forId) continue
      const text = rec.blk.join(';')
      for (const bid of bodyIds) if (new RegExp(`state=_st\\[${bid + 1}\\]`).test(text)) externalRef = true
    }
    if (externalRef) continue
    if (bodyIds.size === 0 || [...bodyIds].some(id => consumed.has(id)) || consumed.has(forId)) continue
    forRec.blk = [`do local _s=r${a + 2};for _i=r${a}+_s,r${a + 1},_s do r${a}=_i;r${a + 3}=_i;${translatedBody.join(';')} end end`]
    forRec.needsAppend = true
    forRec.wrappedAny = false
    forRec.nextId = blockOf.get(loopOff + 4)
    for (const bid of bodyIds) consumed.add(bid)
  }
  let emitted = 0
  for (const rec of records) {
    if (consumed.has(rec.id)) continue
    lines.push(`${emitted === 0 ? 'if' : 'elseif'} state==_st[${rec.id + 1}] then`)
    emitted++
    const blk = rec.blk
    const { nextId, needsAppend, wrappedAny } = rec
    if (needsAppend && wrappedAny && blk.length > 0) {
      const lastIdx = blk.length - 1
      const last = blk[lastIdx]!
      const syncSuffixAt = last.indexOf(';if _regs then')
      if (syncSuffixAt > 0 && /^;(if _regs then .* end)(;if _regs then .* end)?$/.test(last.slice(syncSuffixAt)) && last.slice(0, syncSuffixAt).endsWith(' end')) {
        const cut = syncSuffixAt - 4
        blk[lastIdx] = last.slice(0, cut) + `;${nextId !== undefined ? `state=_st[${nextId + 1}]` : 'return'}` + last.slice(cut)
      } else if (last.endsWith(' end')) {
        blk[lastIdx] = last.slice(0, last.length - 4) + `;${nextId !== undefined ? `state=_st[${nextId + 1}]` : 'return'} end`
      } else {
        lines.push(...blk)
        lines.push(nextId !== undefined ? `state=_st[${nextId + 1}]` : 'return')
        continue
      }
      lines.push(...blk)
    } else {
      lines.push(...blk)
      if (needsAppend) lines.push(nextId !== undefined ? `state=_st[${nextId + 1}]` : 'return')
    }
  }
  lines.push(`else return end`)
  lines.push(`end`)
  lines.push(`end`)
  return poolPrefix + factorSyncOut(foldAbsFlag(renameRegisters(pruneUnusedRegDecl(pruneUnusedUv(literalizeStates(lines.join('\n'), stateValues(starts.length, ctx, p.id))), p.nParams), p, ctx)))
}

function orderedNativeBlocks(p: ProtoPlan, mergeConditional = false): Array<{ id: number; start: number; end: number }> {
  const { starts } = nativeBlocks(p.raw, mergeConditional)
  const weights = blockWeights(p.raw)
  const entries = starts.map((start, id) => ({ id, start, end: id + 1 < starts.length ? starts[id + 1]! : p.raw.length }))
  const score = (e: { start: number; end: number }): number => {
    let total = 0
    for (let k = e.start / 4; k < e.end / 4; k++) total += weights[k]!
    return total
  }
  return entries.sort((a, b) => score(b) - score(a) || a.id - b.id)
}

function transfersOut(s: string): boolean {
  return s.startsWith('return') ||
    (s.startsWith('do local _t,_n=') && s.includes(';return ')) ||
    /(^|[; ])state=_st\[\d+\]/.test(s) ||
    s.includes(' then state=') ||
    s.includes(' else state=')
}

function nativeFunction(p: ProtoPlan, name: string, ctx: Ctx, funcs: Map<number, string>): string {
  const protoCtx: Ctx = { ...ctx, protoId: p.id }
  const { starts, blockOf } = nativeBlocks(p.raw)
  const regs = Array.from({ length: Math.max(p.maxRegs + 1, 8) }, (_, i) => `r${i}`)
  const lines: string[] = []
  lines.push(`${name}=function(U,...)`)
  const usesVararg = p.raw.some((v, i) => i % 4 === 0 && v === (RegOp.VARARG as number))
  if (usesVararg) lines.push(`local va={...};local vac=select("#",...)`)
  lines.push(`local ${regs.join(',')}`)
  let poolPrefix = ''
  if (protoCtx.encodedConstants) {
    const pool = p.K.map((v, i) => emitConstant(v, constantRng(ctx.seed, `native${p.id}`, i), ctx.decoderName ?? '_sd')).join(',')
    const poolName = `_K${p.id}`
    poolPrefix = `local ${poolName}={${pool}}\n`
    protoCtx.constantPool = poolName
  }
  if (usesVararg) {
    for (let i = 0; i < p.nParams; i++) lines.push(`r${i}=va[${i + 1}]`)
  } else if (p.nParams > 0) {
    lines.push(`${Array.from({ length: p.nParams }, (_, i) => `r${i}`).join(',')}=...`)
  }
  lines.push(`local _st=${stateTableLiteral(starts.length, ctx, p.id)}`)
  lines.push(`local top=${p.maxRegs};local open={};local state=_st[1]`)
  protoCtx.topStatic = topIsStatic(p)
  lines.push(`while true do`)
  lines.push(`_yc-=1;if ((_yc)<(1)) then _yc=4096;if _tw and _oc and ((_yt)<=(_oc()-0.008)) then _yt=_oc();_tw() end end`)
  const ordered = orderedNativeBlocks(p)
  for (let rank = 0; rank < ordered.length; rank++) {
    const entry = ordered[rank]!
    const { start, end } = entry
    lines.push(`${rank === 0 ? 'if' : 'elseif'} state==_st[${entry.id + 1}] then`)
    const blk: string[] = []
    for (let off = start; off < end; off += 4) {
      const s = nativeStatement(p, off, protoCtx, blockOf, funcs)
      if (s) blk.push(s)
    }
    lines.push(...blk)
    const retIdx = blk.findIndex(s => s.startsWith('return'))
    if (retIdx >= 0 && retIdx < blk.length - 1) {
      lines.splice(lines.length - (blk.length - retIdx - 1), blk.length - retIdx - 1)
    }
    const nextId = blockOf.get(end)
    const transfers = (s: string): boolean =>
      s.startsWith('return') ||
      (s.startsWith('do local _t,_n=cap(') && s.includes(';return ')) ||
      /(^|[; ])state=_st\[\d+\]/.test(s) ||
      s.includes(' then state=') ||
      s.includes(' else state=')
    const lastEffective = retIdx >= 0 ? blk[retIdx]! : blk[blk.length - 1]
    if (blk.length === 0 || (lastEffective !== undefined && !transfers(lastEffective))) lines.push(nextId !== undefined ? `state=_st[${nextId + 1}]` : 'return')
  }
  lines.push(`else return end`)
  lines.push(`end`)
  lines.push(`end`)
  return poolPrefix + factorSyncOut(foldAbsFlag(renameRegisters(pruneUnusedRegDecl(literalizeStates(lines.join('\n'), stateValues(starts.length, ctx, p.id)), p.nParams), p, ctx)))
}

export function generateNativeVM(chunk: RegBytecodeChunk, options: VM2Options = {}): string {
  const level = options.level ?? 'normal'
  const seed = (options.seed ?? 0x9e3779b9) >>> 0
  const rng = makeRng(seed)
  const ctx: Ctx = {
    names: makeNames(level, rng.fork('names')),
    seed,
    level,
    rkOffset: Math.max(256, maxRegister(chunk) + 1) + rng.fork('protos').int(32),
    layout: [1, 2, 3],
    slots: makeSlots(rng.fork('slots')),
    slotNames: makeSlotNames(rng.fork('slot-names'), []),
    minRun: 0,
    encodedConstants: level !== 'debug',
    params: { fold: false, hotChain: false, shuffle: false, superblockMax: 0, prime: 251, checkEvery: 1024, hotOps: [] },
    foldMul: (((seed ^ 0x45d9f3b) >>> 0) % 20000) * 2 + 10001,
    foldAdd: (((seed ^ 0x119de1f3) >>> 0) % 251) + 7,
  }
  const plan = planProto(chunk, ctx, [], [], [], rng.fork('protos'), { next: 0 }, false)
  const protos: ProtoPlan[] = []
  collectProtos(plan, protos)
  const funcs = new Map<number, string>()
  const L: string[] = []
  const encoded = level !== 'debug'
  const sdName = '_sd'
  if (encoded) L.push(makeStringDecoder(sdName))
  L.push(`local _arithT={function(_a,_b) return _a+_b end,function(_a,_b) return _a-_b end,function(_a,_b) return _a*_b end,function(_a,_b) return _a/_b end,function(_a,_b) return _a%_b end,function(_a,_b) return _a^_b end,function(_a,_b) return _a//_b end,function(_a,_b) return -_a end,function(_a,_b) return not _a end,function(_a,_b) return #_a end};local function _arith(_a,_b,_k) return _arithT[_k+1](_a,_b) end;local function _get(_t,_k) return _t[_k] end;local _cmpT={function(_a,_b) return _a==_b end,function(_a,_b) return _a<_b end,function(_a,_b) return _a<=_b end};local function _cmp(_a,_b,_k) return _cmpT[_k+1](_a,_b) end;local function _set(_t,_k,_v) _t[_k]=_v end`)
  L.push(`local unpack=table.unpack or unpack;local tc=table.concat;local mf=math.floor`)
  L.push(`local pack=table.pack or function(...)return {n=select("#",...),...} end`)
  L.push(`local _tw=task and task.wait;local _oc=os and os.clock;local _yt=_oc and _oc() or 0;local _yc=4096;local _yv=0`)
  L.push(`local function cap(...) local t=pack(...) return t,t.n end`)
  L.push(`local genv=(function() local a=type(getfenv)=="function" and getfenv(0) or nil if a and a.pcall then return a end local b=type(getgenv)=="function" and getgenv() or nil if b and b.pcall then return b end return _G end)()`)
  L.push(`local env=setmetatable({},{__index=function(_,k) local v=genv[k]; if v~=nil then return v end; local g=(type(getfenv)=="function" and getfenv(0)) or _G; return g[k] end})`)
  for (const p of protos) {
    const name = `N${p.id}`
    funcs.set(p.id, name)
  }
  L.push(`local ${[...funcs.values()].join(',')}`)
  for (const p of protos) L.push(nativeFunction(p, funcs.get(p.id)!, ctx, funcs))
  L.push(`do local _r,_n=cap(N0({},...));return unpack(_r,1,_n) end`)
  const joined = L.join('\n')
  return level === 'debug' ? joined : foldAbsFlagFinal(inlineTableCalls(joined))
}

export function chainVM2(chunk: RegBytecodeChunk, layers: number, seed = 0x9e3779b9, regCompileFn?: (c: unknown) => RegBytecodeChunk, parseFn?: (s: string) => unknown): string {
  const n = Math.max(1, Math.min(3, layers | 0))
  let artifact = generateVM2(chunk, { seed, level: 'max', shuffle: true, fold: true })
  for (let k = 1; k < n; k++) {
    if (!regCompileFn || !parseFn) break
    const parsed = parseFn(artifact)
    const rechunk = regCompileFn(parsed)
    artifact = generateVM2(rechunk, { seed: (seed + k * 0x9e3779b9) >>> 0, level: 'max', shuffle: true, fold: true })
  }
  return artifact
}

export function vm2Keys(chunk: RegBytecodeChunk, seed: number): { sigma: number[]; sigma2: number[]; bk: number[] } {
  const s = seed >>> 0
  const rng = makeRng(s)
  const { enc, enc2, enc3 } = buildEncodings(rng.fork('opcodes'), true, 'max')
  const dummyCtx: Ctx = {
    names: makeNames('max', rng.fork('names')),
    seed: s,
    level: 'max',
    rkOffset: Math.max(256, maxRegister(chunk) + 1) + rng.fork('protos').int(32),
    layout: [1, 2, 3],
    slots: makeSlots(rng.fork('slots')),
    slotNames: makeSlotNames(rng.fork('slot-names'), []),
    minRun: 0,
    params: { fold: true, hotChain: true, shuffle: true, superblockMax: 0, prime: 251, checkEvery: 1024, hotOps: [] },
    foldMul: (((s ^ 0x45d9f3b) >>> 0) % 20000) * 2 + 10001,
    foldAdd: (((s ^ 0x119de1f3) >>> 0) % 251) + 7,
  }
  const plan = planProto(chunk, dummyCtx, enc, enc2, enc3, rng.fork('protos'), { next: 0 })
  const protos: ProtoPlan[] = []
  collectProtos(plan, protos)
  const bk: number[] = []
  for (const p of protos) bk.push(...p.bk)
  return { sigma: enc, sigma2: enc2, bk }
}

export function nestedVM2(chunk: RegBytecodeChunk, seed = 0x9e3779b9, innerSeed = 0x85ebca6b, token = 0x9e3779b9, innerOptions: VM2Options = {}): string {
  if ((seed >>> 0) === (innerSeed >>> 0)) throw new Error('nested VM requires distinct outer/inner seeds')
  if (((seed ^ innerSeed) >>> 0) === 0) throw new Error('nested VM requires disjoint key sets')
  const outerKeys = vm2Keys(chunk, seed)
  const innerKeys = vm2Keys(chunk, innerSeed)
  if (outerKeys.sigma.join(',') === innerKeys.sigma.join(',')) throw new Error("σ' !== σ")
  if (outerKeys.bk.join(',') === innerKeys.bk.join(',')) throw new Error("BK' !== BK")
  const overlap = outerKeys.sigma.filter(x => innerKeys.sigma.includes(x) && innerKeys.sigma2.includes(x))
  if (overlap.length === outerKeys.sigma.length) throw new Error('nested VM key sets not disjoint')
  const outerToken = token >>> 0
  const innerToken = ((token ^ 0x9e3779b9) >>> 0) || 1
  if (outerToken === innerToken) throw new Error('nested VM requires disjoint token sets')
  const innerSource = generateVM2(chunk, { level: 'max', seed: innerSeed >>> 0, shuffle: true, fold: true, ...innerOptions })
  void innerToken
  void seed
  const tokenRng = makeRng((outerToken ^ 0x51ab) >>> 0)
  const hi = outerToken >>> 16
  const lo = outerToken & 0xFFFF
  const tk1 = emitNumber(hi, tokenRng.fork('tk1'))
  const tk2 = emitNumber(lo, tokenRng.fork('tk2'))
  const tk3 = emitNumber(hi, tokenRng.fork('tk3'))
  const tk4 = emitNumber(lo, tokenRng.fork('tk4'))
  const method = pickEntryMethod(tokenRng.fork('entry'), innerSource)
  const body = [
    `local _tk1=${tk1}`,
    `local _tk2=${tk2}`,
    `local _tk3=${tk3}`,
    `local _tk4=${tk4}`,
    `if _tk1*65536+_tk2~=_tk3*65536+_tk4 then return end`,
    innerSource,
  ].join('\n')
  const shuffledBody = innerOptions.shuffle === false ? body : shuffleGeneratedLocals(body, tokenRng.fork('locals'))
  return wrapSingleReturn(shuffledBody, method)
}

function vm2BytecodeDigest(code: number[], seed: number): number {
  let h = seed % 1000003
  for (const byte of code) h = (h * 33 + byte) % 2147483647
  return h
}

export function estimateArtifactBytes(chunk: RegBytecodeChunk, layers = 1): number {
  const instructions = chunk.code.length / 4
  const kSize = chunk.K.length
  let base = 400 + instructions * 12 + kSize * 24 + 18000
  for (const p of chunk.protos ?? []) base += estimateArtifactBytes(p, 1) - 18000
  let size = base
  for (let i = 1; i < Math.max(1, layers); i++) size = size * 1.8 + 18000
  return Math.round(size)
}

function tableKeyOffsets(tokens: Token[]): Set<number> {
  const keys = new Set<number>()
  const tables: { parenDepth: number; atKey: boolean }[] = []
  let parenDepth = 0
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!
    const value = token.type === 'Punctuator' ? token.value : ''
    const table = tables[tables.length - 1]
    if (token.type === 'Identifier' && table?.atKey) {
      const next = tokens[i + 1]
      const nextValue = next?.type === 'Punctuator' ? next.value : ''
      if (nextValue === '=') {
        keys.add(token.loc.start.offset)
        table.atKey = false
      }
    }
    if (value === '{') {
      tables.push({ parenDepth, atKey: true })
      if (table) table.atKey = false
    } else if (value === '}') {
      tables.pop()
    } else if (value === '(') {
      parenDepth++
      if (table) table.atKey = false
    } else if (value === ')') {
      parenDepth = Math.max(0, parenDepth - 1)
    } else if (value === ',') {
      if (table && parenDepth === table.parenDepth) table.atKey = true
    } else if (token.type !== 'EOF' && table) {
      table.atKey = false
    }
  }
  return keys
}

function shuffleGeneratedLocals(output: string, rng: Rng): string {
  const lexed = lex(output)
  if (lexed.errors.length) throw new Error(lexed.errors[0]!.message)
  const tokens = lexed.tokens
  const used = new Set(output.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [])
  const renames = new Map<string, string>()
  const pool = 'abcdefghjklmnpqrstuvwxyzACDEFGHJKLMNPQRSTUVWXYZ'
  const fresh = (): string => {
    let name = ''
    let attempt = 0
    do {
      attempt++
      name = '_'
      const len = attempt > 60 ? 2 + rng.int(2) : rng.int(3)
      for (let i = 0; i < len; i++) name += pool[rng.int(pool.length)]
    } while (used.has(name))
    used.add(name)
    return name
  }
  for (const name of GENERATED_LOCALS) {
    if (used.has(name)) renames.set(name, fresh())
  }
  if (renames.size === 0) return output
  const tableKeys = tableKeyOffsets(tokens)
  let out = ''
  let cursor = 0
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!
    if (token.type !== 'Identifier') continue
    const replacement = renames.get(token.value)
    if (!replacement) continue
    const previous = tokens[i - 1]
    const previousValue = previous?.type === 'Punctuator' ? previous.value : ''
    if (previousValue === '.' || previousValue === ':' || previousValue === '::') continue
    const start = token.loc.start.offset
    const end = token.loc.end.offset
    if (tableKeys.has(start)) continue
    out += output.slice(cursor, start) + replacement
    cursor = end
  }
  return out + output.slice(cursor)
}

function pickEntryMethod(rng: Rng, body: string): string {
  const pool = 'abcdefghjklmnpqrstuvwxyzACDEFGHJKLMNPQRSTUVWXYZ'
  const used = new Set(body.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [])
  let name = ''
  let attempt = 0
  do {
    attempt++
    name = ''
    const len = attempt > 60 ? 2 + rng.int(2) : 1 + rng.int(2)
    for (let i = 0; i < len; i++) name += pool[rng.int(pool.length)]
  } while (used.has(name))
  return name
}

function wrapSingleReturn(body: string, method: string, fields: string[] = [], captureHost = false, hostName = '_host'): string {
  const fieldText = fields.length > 0 ? fields.join(',') + ',' : ''
  const flat = body.replace(/\n/g, ' ')
  const methodFn = captureHost
    ? `function(_w) return function(...) local ${hostName}=_w; ${flat} end end`
    : `function() return function(...) ${flat} end end`
  if (captureHost && fields.length > 0) return `local _pxSrc={${fieldText}${method}=${methodFn}};return setmetatable({},{__index=_pxSrc,__newindex=function()end,__metatable=0}):${method}()(...)`
  return `return setmetatable({${fieldText}${method}=${methodFn}},{}):${method}()(...)`
}

function randomBuildSeed(): number {
  const cryptoApi = globalThis.crypto
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') throw new Error('Secure randomness is unavailable; provide an explicit VM seed')
  return cryptoApi.getRandomValues(new Uint32Array(1))[0]!
}

export function generateVM2(chunk: RegBytecodeChunk, options: VM2Options = {}): string {
  codeArithUsed = false
  poolArithUsed = false
  const level = options.level ?? 'normal'
  const seed = (options.seed ?? randomBuildSeed()) >>> 0
  configureStringCodec(seed)
  const rng = makeRng(seed)
  const names = makeNames(level, rng.fork('names'))
  const shuffle = options.shuffle ?? level !== 'debug'
  const layout = shuffle && level !== 'debug' ? rng.fork('layout').shuffle([1, 2, 3]) : [1, 2, 3]
  const encRng = rng.fork('opcodes')
  const planRng = rng.fork('protos')
  const rkOffset = Math.max(256, maxRegister(chunk) + 16) + planRng.int(32)
  const ctx: Ctx = {
    names, level, rkOffset, layout,
    seed,
    minRun: options.minRun ?? 4,
    sbBudget: 8000,
    slots: makeSlots(rng.fork('slots')),
    slotNames: makeSlotNames(rng.fork('slot-names'), Object.values(names)),
    params: {
      fold: options.fold ?? level !== 'debug',
      hotChain: options.hotChain ?? true,
      shuffle,
      superblockMax: options.superblockMax ?? 0,
      prime: 251 + planRng.int(6),
      checkEvery: 64 * (8 + planRng.int(8)) * (options.checkScale ?? 1),
      hotOps: [],
      lua51: options.lua51 ?? false,
      nativeLoops: options.nativeLoops,
    },
    foldMul: (((seed ^ 0x45d9f3b) >>> 0) % 20000) * 2 + 10001,
    foldAdd: (((seed ^ 0x119de1f3) >>> 0) % 251) + 7,
    arithSlot: (() => {
      const order = makeRng(seed).fork('arith').shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
      return Array.from({ length: 10 }, (_, k) => order.indexOf(k))
    })(),
    cmpSlot: makeRng(seed).fork('cmp').shuffle([0, 1, 2]),
    verifier: options.verifier,
  }
  const { enc, enc2, enc3 } = buildEncodings(encRng, shuffle, level)
  const plan = planProto(chunk, ctx, enc, enc2, enc3, planRng, { next: 1000 + planRng.int(900000) })
  const existingIds = new Set<number>()
  {
    const collected: ProtoPlan[] = []
    collectProtos(plan, collected)
    for (const p of collected) existingIds.add(p.id)
  }
  let decoyId = 2000000 + planRng.int(900000)
  while (existingIds.has(decoyId)) decoyId++
  const routerRng = makeRng(seed).fork('router')
  const decoyOps = [RegOp.MOVE, RegOp.NEWTABLE, RegOp.LOADNIL]
  const decoyRaw: number[] = [RegOp.NEWTABLE as number, 0, 0, 0]
  const decoyLen = 4 + routerRng.int(4)
  for (let j = 0; j < decoyLen; j++) decoyRaw.push(decoyOps[routerRng.int(decoyOps.length)]! as number, routerRng.int(6), 0, 0)
  decoyRaw.push(RegOp.RETURN as number, 0, 1, 0)
  const decoyBk = [1 + routerRng.int(0xFFFE)]
  const decoyCode = encodeCode(decoyRaw, enc, enc2, enc3, layoutForPid(ctx, decoyId), routerRng.int(3), decoyBk, ctx.params.fold, level === 'max' ? 3 : 2, ctx.foldMul, ctx.foldAdd)
  maskOpcodeWords(decoyCode, decoyId, decoyBk, ctx)
  const routerDecoy: ProtoPlan = { id: decoyId, raw: decoyRaw, code: decoyCode, K: [], P: [], U: [], nParams: 0, maxRegs: 8, isVararg: false, bk: decoyBk, superblocks: new Map(), decoy: true }
  plan.P.push(routerDecoy)
  const allProtos: ProtoPlan[] = []
  collectProtos(plan, allProtos)
  const flatChildren = makeRng(seed).fork('flat').shuffle(allProtos.filter(p => p.id !== plan.id))
  const flatIndex = new Map<number, number>()
  flatChildren.forEach((pp, i) => flatIndex.set(pp.id, i + 1))
  const flatStage = makeRng(seed).fork('flatstage').shuffle([...flatChildren])
  const flatMap = flatChildren.map(pp => flatStage.indexOf(pp) + 1)
  const childMask = 1 + makeRng(seed).fork('childmask').int(0x3FFFFFFE)
  ctx.flatIndex = flatIndex
  ctx.childMask = childMask
  const pfsMul = 2 * (8 + makeRng(seed).fork('pfsmul').int(56)) + 1
  const pfExpected = (() => {
    let sum = 0
    flatChildren.forEach((pp, i) => { sum = (sum + (i + 1) * (pp.id + 1) * pfsMul) % 2147483647 })
    return (sum + (flatChildren.length + 1) * (plan.id + 1) * pfsMul) % 2147483647
  })()
  const tableSum = (entries: Array<[number, number]>): number => entries.reduce((s, [k, v]) => (s + k * (v + 1) * 31) % 2147483647, 0)
  const bpMul = 2 * (8 + makeRng(seed).fork('bpmul').int(56)) + 1
  const baseSum = allProtos.map(pp => [pp.id, pp.regBase ?? 0] as [number, number]).reduce((s, [k, v]) => (s + k * (v + 1) * bpMul) % 2147483647, 0)
  const padSum = allProtos.map(pp => [pp.id, makeRng(seed).fork(`pad:${pp.id}`).int(7) + RESERVED_REGS] as [number, number]).reduce((s, [k, v]) => (s + k * (v + 1) * bpMul) % 2147483647, 0)
  const viMul = 2 * (8 + makeRng(seed).fork('vimul').int(56)) + 1
  const vidxSum = [...flatChildren.map((pp, ix) => [pp.id, ix + 1] as [number, number]), [plan.id, flatChildren.length + 1]].reduce((s, [k, v]) => (s + k * (v + 1) * viMul) % 2147483647, 0)
  ctx.params.hotOps = rankHotOps(allProtos, options.hotCount ?? 24, ctx)
  const n = names
  const hybridEnabled = false
  const hybridThreshold = options.hybridThreshold ?? 100
  const mainHot = plan.id
  const mainNativeOk = plan.raw.length <= 8192
  const dynScores = dynamicExecScores(plan, allProtos)
  const hotProtos = hybridEnabled
    ? allProtos.filter(p => (p.id !== mainHot || mainNativeOk) && p.id !== decoyId && nativeEligible(p) && (protoHotness(p) >= Math.min(hybridThreshold, 4000) || (dynScores.get(p.id) ?? 0) >= 100000 || (dynScores.get(p.id) ?? 0) >= 4 * Math.max(1, p.raw.length / 4)))
      .sort((a, b) => (dynScores.get(b.id) ?? 0) - (dynScores.get(a.id) ?? 0) || protoHotness(b) - protoHotness(a) || a.id - b.id)
      .slice(0, 24)
    : []
  const hybridFns = new Map<number, string>()
  const hybridLines: string[] = []
  if (hotProtos.length > 0) {
    const parentById = new Map<number, ProtoPlan>()
    const linkParents = (q: ProtoPlan): void => { for (const ch of q.P) { parentById.set(ch.id, q); linkParents(ch) } }
    linkParents(plan)
    const hybridCtx: Ctx = { ...ctx, encodedConstants: true, decoderName: names.sd, parentById, upvalueCacheByProto: cacheableUpvalues(allProtos, parentById) }
    const protoPaths = new Map<number, string>()
    const walkPaths = (proto: ProtoPlan, expr: string): void => {
      protoPaths.set(proto.id, expr)
      proto.P.forEach((child, i) => walkPaths(child, `${expr}[${ctx.slotNames.P}][${i + 1}]`))
    }
    plan.P.forEach((child, i) => walkPaths(child, `${n.P}[${i + 1}]`))
    const flatProtos = allProtos.filter(p => p.id !== plan.id)
    hybridLines.push(`local ${n.nfn}`)
    for (const p of flatProtos) hybridLines.push(`local _Ptab${p.id}`)
    if (mainNativeOk) hybridLines.push(`local _Ptab${plan.id}`)
    hybridLines.push('local _nfn0')
    const nativeBudget = options.nativeBudget !== undefined
      ? Math.max(4000, options.nativeBudget)
      : 18000
    const candTexts = hotProtos.map(p => {
      const fnName = `_hf${p.id}`
      return { p, fnName, text: hybridNativeFunction(p, fnName, hybridCtx, hybridFns) }
    })
    const totalWeight = candTexts.reduce((s2, c) => s2 + c.text.length, 0)
    const selected = new Set<number>()
    if (totalWeight <= nativeBudget) {
      for (const c of candTexts) selected.add(c.p.id)
    } else if (nativeBudget <= 60000) {
      const cap = nativeBudget
      const keep: Uint8Array[] = []
      let prev = new Float64Array(cap + 1)
      for (let i = 0; i < candTexts.length; i++) {
        const c = candTexts[i]!
        const w = c.text.length
        const v = Math.log1p(dynScores.get(c.p.id) ?? 0) * protoHotness(c.p)
        const cur = new Float64Array(prev)
        const decisions = new Uint8Array(cap + 1)
        for (let c2 = w; c2 <= cap; c2++) {
          const withItem = prev[c2 - w]! + v
          if (withItem > cur[c2]!) { cur[c2] = withItem; decisions[c2] = 1 }
        }
        keep.push(decisions)
        prev = cur
      }
      let capLeft = cap
      for (let i = candTexts.length - 1; i >= 0; i--) {
        if (keep[i]![capLeft]) { selected.add(candTexts[i]!.p.id); capLeft -= candTexts[i]!.text.length }
      }
    } else {
      let nativeTextLen = 0
      for (const c of candTexts) {
        if (nativeTextLen > 0 && nativeTextLen + c.text.length > nativeBudget) continue
        selected.add(c.p.id)
        nativeTextLen += c.text.length
      }
    }
    if (selected.has(plan.id)) {
      const mainCand = candTexts.find(c => c.p.id === plan.id)
      if (mainCand && mainCand.text.includes('if state==')) selected.delete(plan.id)
    }
    for (const c of candTexts) {
      if (!selected.has(c.p.id)) continue
      hybridFns.set(c.p.id, c.fnName)
    }
    const finalTexts: string[] = []
    for (const c of candTexts) {
      if (!selected.has(c.p.id)) continue
      let text = hybridNativeFunction(c.p, c.fnName, hybridCtx, hybridFns)
      for (const [cid, fnName] of hybridFns) {
        const pat = new RegExp(`local _p=_Ptab${cid};([A-Za-z_][A-Za-z0-9_]*)=function\\(\\.\\.\\.\\) local _nf=${n.nfn}\\[${cid}\\];if _nf then return _nf\\(nu,\\.\\.\\.\\) end;return ${n.run}\\([^;]*?\\) end`)
        text = text.replace(pat, (_m: string, reg: string) => `${reg}=function(...) return ${fnName}(nu,...) end`)
      }
      finalTexts.push(text)
    }
    const joinedSel = finalTexts.join('\n')
    if (joinedSel.includes('_ubx(')) hybridLines.push(UBX_DEF)
    if (joinedSel.includes('_fnd(')) hybridLines.push(FND_DEF)
    for (const t of finalTexts) hybridLines.push(t)
    if (hybridFns.size > 0) hybridLines.splice(1 + flatProtos.length, 0, `local ${[...hybridFns.values()].join(',')}`)
    hybridLines.push(`${n.nfn}={${[...hybridFns.entries()].map(([id, fnName]) => `[${id}]=${fnName}`).join(',')}}`)
    hybridLines.push(`_nfn0={${[...hybridFns.entries()].map(([id, fnName]) => `[${id}]=${fnName}`).join(',')}}`)
    hybridLines.push(`local _nfnL={${[...hybridFns.values()].join(',')}};local _nfnI={${[...hybridFns.keys()].join(',')}}`)
    for (const p of flatProtos) hybridLines.push(`_Ptab${p.id}=${protoPaths.get(p.id)}`)
    if (hybridFns.has(plan.id)) hybridLines.push(`_Ptab${plan.id}={[${ctx.slotNames.C}]={},[${ctx.slotNames.K}]=${n.K},[${ctx.slotNames.P}]=${n.P},[${ctx.slotNames.ID}]=${plan.id},[${ctx.slotNames.BK}]=${n.bkT}}`)
    if (hybridFns.size > 0) ctx.hybrid = { nativeFns: hybridFns, lines: hybridLines }
  }
  const kMax = Math.max(1, maxConstants(chunk))
  const codeText = plan.code.join(',')
  const digestSeed = (seed ^ 0x811c9dc5) >>> 0
  const digest = vm2BytecodeDigest(plan.code, digestSeed)
  const integrityGuard = level === 'debug' ? '' : `do local _h=${emitNumber(digestSeed % 1000003, rng.fork('digest-seed'))};for _i=1,#${n.code} do _h=(_h*33+${n.code}[_i])%2147483647 end;if _h~=${emitNumber(digest, rng.fork('digest-expected'))} then error(${emitString('integrity check failed', rng.fork('digest-msg'), n.sd)},0) end end`
  const mainNative = hybridFns.has(plan.id)
  const decoyIndex = flatIndex.get(decoyId) ?? 1
  const S = ctx.slotNames
  const callTarget = (target: string): string => `${n.run}(${target}[${S.C}],${target}[${S.K}],${target}[${S.P}],${target}[${S.U}],{...},select("#",...),${target}[${S.MR}],${target}[${S.N}],${target}[${S.BK}],${target}[${S.ID}])`
  const entryLine = mainNative
    ? `return ${hybridFns.get(plan.id)}(${n.U},{...})`
    : `local _pd1=_PM1;if ((_S%2)*((_S+1)%2))==1 then _pd1=_PF1[${decoyIndex}] end;return ${callTarget('_pd1')}`
  let hostDefs: Array<[string, string]> = []
  let hostFields: string[] = []
  if (level !== 'debug') {
    let encIdx = 0
    const enc = (s: string): string => emitString(s, constantRng(ctx.seed, 'host-global', encIdx++), n.sd)
    const G = (path: string[]): string => path.reduce((acc, seg, i) => i === 0 ? `${n.genvTop}[${enc(seg)}]` : `${acc}[${enc(seg)}]`, '')
    const T = (member: string): string => `(${G(['table'])} or {})[${enc(member)}]`
    hostDefs = [
      ['unpack', `${T('unpack')} or ${G(['unpack'])}`],
      ['pack', `${T('pack')} or function(...)return {n=${G(['select'])}("#",...),...} end`],
      ['create', `${T('create')} or function(c,v)local t={}for i=1,c do t[i]=v end return t end`],
      ['bxor', `${G(['bit32'])} and ${G(['bit32', 'bxor'])} or (${G(['type'])}(${G(['bit'])})=="table" and ${G(['bit', 'bxor'])}) or ${BXOR_FALLBACK}`],
      ['pcall', G(['pcall'])],
      ['xpcall', G(['xpcall'])],
      ['select', G(['select'])],
      ['type', G(['type'])],
      ['concat', T('concat')],
      ['floor', `(${G(['math'])} or {})[${enc('floor')}]`],
      ['ipairs', G(['ipairs'])],
      ['tostring', G(['tostring'])],
      ['rawget', G(['rawget'])],
      ['setmeta', G(['setmetatable'])],
      ['getmeta', G(['getmetatable'])],
      ['next', G(['next'])],
      ['substr', `(${G(['string'])} or {})[${enc('sub')}]`],
    ]
    const hrng = rng.fork('hostkeys')
    const keySet = new Set<number>()
    while (keySet.size < hostDefs.length) keySet.add(11 + hrng.int(230))
    const keyList = [...keySet]
    hostDefs = hrng.shuffle(hostDefs)
    ctx.hostKeys = new Map(hostDefs.map(([field], idx) => [field, keyList[idx]!]))
    hostFields = hostDefs.map(([, expr], idx) => `[${keyList[idx]}]=${expr}`)
  }
  const mainEncoded = level === 'debug' ? null : encodeArithCode(plan.code)
  const mainPoolBlob = level === 'debug' ? null : encodeConstPool(plan.K, poolKeyFor(ctx, plan), plan.bk, ctx.seed, poolModFor(ctx.seed, plan.K))
  const mainBkEncoded = level === 'debug' ? null : encodeCodeString(plan.bk)
  const share2Shift = allProtos.length > 1 ? 1 + (seed % (allProtos.length - 1)) : 0
  const vwStart = ctx.params.shuffle && ctx.level !== 'debug' ? `_layT[((_pt[${ctx.slotNames.ID}]*${layoutMul(ctx.seed)}+${layoutOff(ctx.seed)})%24)+1][4]` : '1'
  const pmFields = makeRng(ctx.seed).fork('pmfields').shuffle([
    `[${ctx.slotNames.C}]=${n.code}`,
    `[${ctx.slotNames.K}]=${n.K}`,
    `[${ctx.slotNames.P}]={${plan.P.map(ch => ((flatIndex.get(ch.id) ?? 1) ^ childMask)).join(',')}}`,
    `[${ctx.slotNames.U}]=${n.U}`,
    `[${ctx.slotNames.N}]=${plan.nParams}`,
    `[${ctx.slotNames.MR}]=${plan.maxRegs}`,
    `[${ctx.slotNames.ID}]=${plan.id}`,
    `[${ctx.slotNames.BK}]=${n.bkT}`,
  ])
  const pmDecoy = serializeProto(routerDecoy, ctx.slots, ctx)
  const pmPair = [`{${pmFields.join(',')}}`, pmDecoy]
  const pmOrder = makeRng(ctx.seed).fork('pmorder').shuffle([0, 1])
  const pmArray = pmOrder.map(i => pmPair[i]!)
  const pmRealPos = pmOrder.indexOf(0) + 1
  const pmSelMul = 1 + makeRng(ctx.seed).fork('pmsel').int(999)
  const decodeWalk = [
    `local _k2p="";local _k2r="";local _k2d="";local _vw3;_vw3=function(_pt) local _cc=_pt[${ctx.slotNames.C}];if type(_cc)=="string" then _cc=${n.codeDec}(_cc);_pt[${ctx.slotNames.C}]=_cc end;${level === 'debug' ? '' : `if type(_cc)=="table" then for _j=${vwStart},#_cc,4 do _cc[_j]=${n.bxor}(_cc[_j],_S%65536) end end;`}_vdcList[#_vdcList+1]=_cc;local _ks=_pt[${ctx.slotNames.K}];if type(_ks)=="string" then _vdkList[#_vdkList+1]=_ks;_k2r=(_k2t[_k2o[((#_vdkList-1+${share2Shift})%#_k2o)+1]] or "")..(_k2u[_k2q[((#_vdkList-1+${share2Shift})%#_k2o)+1]] or "");_k2d=_k2r;if #_k2p>0 then _k2d="";for _j=1,#_k2r do _k2d=_k2d..string.char(${n.bxor}(string.byte(_k2r,_j),string.byte(_k2p,(_j-1)%#_k2p+1))) end end;_vdsList[#_vdsList+1]=_k2d;_k2p=_k2d;else _vdkList[#_vdkList+1]=_ks;_vdsList[#_vdsList+1]=false end;_vdK[#_vdK+1]=false;_psList[#_psList+1]=_S;_vdpList[#_vdpList+1]=_pt[${ctx.slotNames.ID}];local _kb=_pt[${ctx.slotNames.BK}];if type(_kb)=="string" then _kb=${n.codeDec}(_kb);_pt[${ctx.slotNames.BK}]=_kb end;_vdbkList[#_vdbkList+1]=_kb;local _pp=_pt[${ctx.slotNames.P}];if _pp then for _i=1,#_pp do _pp[_i]=_PF1[${n.bxor}(_pp[_i],${childMask})] end end end;local _PMa={${pmArray.join(',')}};local _PM1=_PMa[((_S%2)*((_S+1)%2))*${pmSelMul}+${pmRealPos}];for _fi=1,#_PF1 do _vw3(_PF1[_fi]) end;_vw3(_PM1)`,
    ...(level === 'debug' ? [] : [`local _pfs=0;if #_PF1~=${flatChildren.length} then _pf(0) end;for _fi=1,#_PF1 do _pfs=(_pfs+_fi*(_PF1[_fi][${ctx.slotNames.ID}]+1)*${pfsMul})%2147483647 end;_pfs=(_pfs+(#_PF1+1)*(_PM1[${ctx.slotNames.ID}]+1)*${pfsMul})%2147483647;if _pfs~=${pfExpected} then _pf(0) end`]),
    ...(level === 'debug' ? [] : [`local _bs1=0;for _k,_v in pairs(_metaT) do _bs1=(_bs1+_k*(_v[1]+1)*${bpMul})%2147483647 end;local _ps1=0;for _k,_v in pairs(_metaT) do _ps1=(_ps1+_k*(_v[2]+1)*${bpMul})%2147483647 end;if _bs1~=${baseSum} or _ps1~=${padSum} then _pf(0) end`]),
    `_vdiX={${[...flatChildren.map((pp, ix) => `[${pp.id}]=${ix + 1}`), `[${plan.id}]=${flatChildren.length + 1}`].join(',')}}`,
    ...(level === 'debug' ? [] : [`local _vi1=0;for _k,_v in pairs(_vdiX) do _vi1=(_vi1+_k*(_v+1)*${viMul})%2147483647 end;if _vi1~=${vidxSum} then _pf(0) end`]),
    ...[...hybridFns.keys()].map(id => `_K${id}=_Ptab${id}[${ctx.slotNames.K}]`),
  ]
  const decoderLine = makeStringDecoder(n.sd, n.decoderTable, n.decoderKey, n.decoderOutput, n.decoderIndex)
  const rawShares: Array<string | null> = []
  for (const pp of [...flatChildren, plan]) {
    const pool = level === 'debug' ? null : encodeConstPool(pp.K, poolKeyFor(ctx, pp), pp.bk, ctx.seed, poolModFor(ctx.seed, pp.K))
    if (!pool) { rawShares.push(null); continue }
    const inner = pool.slice(1, -1)
    let s2 = ''
    for (let i = 0; i < inner.length; i += 2) s2 += inner[i]
    rawShares.push(s2)
  }
  const xorShare = (s: string, prev: string): string => {
    if (!prev) return s
    let o = ''
    for (let j = 0; j < s.length; j++) o += String.fromCharCode((s.charCodeAt(j) ^ prev.charCodeAt(j % prev.length)!) & 0xff)
    return o
  }
  const chainedShares: string[] = []
  let chainPrev = ''
  for (let ix = 0; ix < rawShares.length; ix++) {
    const s = rawShares[ix]!
    if (s === null) { chainedShares.push(''); continue }
    chainedShares.push(xorShare(s, chainPrev))
    chainPrev = s
  }
  const mainShare1 = mainPoolBlob === null ? null : `"${mainPoolBlob.slice(1, -1).split('').filter((_c, i) => i % 2 === 1).join('')}"`
  const escEntry = (s: string): string => '"' + [...s].map(ch => { const c = ch.charCodeAt(0); return c >= 33 && c <= 126 && c !== 34 && c !== 92 ? ch : '\\' + String(c).padStart(3, '0') }).join('') + '"'
  const rotatedShare2 = chainedShares.map((_, p) => chainedShares[(((p - share2Shift) % chainedShares.length) + chainedShares.length) % chainedShares.length]!)
  const share2Rng = makeRng(ctx.seed).fork('share2')
  const share2Cut = rotatedShare2.map(s => s.length === 0 ? 0 : 1 + share2Rng.int(Math.max(1, s.length - 1)))
  const share2Head = rotatedShare2.map((s, p) => s.slice(0, share2Cut[p]))
  const share2Tail = rotatedShare2.map((s, p) => s.slice(share2Cut[p]))
  const share2Pad = Math.max(3 + share2Rng.int(5), Math.floor(rotatedShare2.length / (3 + share2Rng.int(3))))
  const share2HeadSlots = share2Rng.shuffle(Array.from({ length: rotatedShare2.length + share2Pad }, (_, i) => i)).slice(0, rotatedShare2.length)
  const share2TailSize = rotatedShare2.length + share2Pad + 2 + share2Rng.int(5)
  const share2TailSlots = share2Rng.shuffle(Array.from({ length: share2TailSize }, (_, i) => i)).slice(0, rotatedShare2.length)
  const decoyShare = (): string => {
    const len = 1 + share2Rng.int(36)
    let out = ''
    for (let i = 0; i < len; i++) out += String.fromCharCode(33 + share2Rng.int(90))
    return out
  }
  const share2HeadTable = Array.from({ length: rotatedShare2.length + share2Pad }, () => decoyShare())
  const share2TailTable = Array.from({ length: share2TailSize }, () => decoyShare())
  rotatedShare2.forEach((_, p) => {
    share2HeadTable[share2HeadSlots[p]!] = share2Head[p]!
    share2TailTable[share2TailSlots[p]!] = share2Tail[p]!
  })
  const share2Tables = `local _k2t={${share2HeadTable.map(escEntry).join(',')}};local _k2u={${share2TailTable.map(escEntry).join(',')}};local _k2o={${share2HeadSlots.map(x => x + 1).join(',')}};local _k2q={${share2TailSlots.map(x => x + 1).join(',')}}`
  const smMul = 2 * (8 + makeRng(seed).fork('smmul').int(56)) + 1
  const shareMapSum = (values: number[]): number => values.reduce((sum, value, index) => (sum + (index + 1) * (value + 2) * smMul) % 2147483647, 0)
  const shareMapO = shareMapSum(share2HeadSlots)
  const shareMapQ = shareMapSum(share2TailSlots)
  const output = [
    ...(level === 'debug' ? [decoderLine] : []),
    ...(level === 'debug' ? [] : [...((codeArithUsed || poolArithUsed) ? [arithDecoderLua('_adec')] : []), codeDecoderLua(n.codeDec, codeArithUsed || poolArithUsed), constPoolDecoderLua(n.kdec, n.codeDec, poolMul(ctx.seed), poolAdd(ctx.seed), tagMapFor(ctx.seed), POOL_MOD, ctx.seed)]),
    `local ${n.code}=${level === 'debug' ? `{${codeText}}` : (mainEncoded ?? `{${codeText}}`)}`,
    ...(mainEncoded ? [`${n.code}=${n.codeDec}(${n.code})`] : []),
    ...(integrityGuard ? [integrityGuard] : []),
    `local ${n.bkT}=${mainBkEncoded ?? `{${plan.bk.join(',')}}`}`,
    ...(mainBkEncoded ? [`${n.bkT}=${n.codeDec}(${n.bkT})`] : []),
    `local ${n.K}=${mainShare1 ?? `{${plan.K.map((v, i) => emitConstant(v, constantRng(ctx.seed, 'main', i), n.sd)).join(',')}}`}`,
    `local _PF0={${flatStage.map(pp => serializeProto(pp, ctx.slots, ctx)).join(',')}};local _po1={${flatMap.join(',')}};local _PF1={};for _qi1=1,#_PF0 do _PF1[_qi1]=_PF0[_po1[_qi1]] end`,
    `local _metaT={${allProtos.map(pp => `[${pp.id}]={${pp.regBase ?? 0},${makeRng(seed).fork(`pad:${pp.id}`).int(7) + RESERVED_REGS},${makeRng(seed).fork(`hsel:${pp.id}`).bool(0.5)},${poolModFor(seed, pp.K)},${pp.K.filter(v => v !== null && v !== undefined).length},${kHashFor(pp.K, seed)},${(protoVdEncoded(ctx, pp) ^ (makeRng(seed).fork(`vdmask:${pp.id}`).int(0x7FFFFFFE) + 1) ^ (makeRng(seed).fork(`vdmask2:${pp.id}`).int(0x7FFFFFFE) + 1)) >>> 0},${makeRng(seed).fork(`vdmask:${pp.id}`).int(0x7FFFFFFE) + 1},${makeRng(seed).fork(`vdmask2:${pp.id}`).int(0x7FFFFFFE) + 1}}`).join(',')}}`,
    `local ${n.U}={}`,
    ...(level === 'debug' ? [] : [share2Tables]),
    buildRuntime(ctx, plan, enc, enc2, enc3, kMax),
    ...(level === 'debug' ? [] : [`local _so1=0;for _k,_v in pairs(_k2o) do _so1=(_so1+_k*(_v+1)*${smMul})%2147483647 end;local _sq1=0;for _k,_v in pairs(_k2q) do _sq1=(_sq1+_k*(_v+1)*${smMul})%2147483647 end;if _so1~=${shareMapO} or _sq1~=${shareMapQ} then _pf(0) end`]),
    ...decodeWalk,
    entryLine,
  ].join('\n')
  const shuffledBody = shuffle ? shuffleGeneratedLocals(output, rng.fork('locals')) : output
  let finalBody = level === 'debug' ? shuffledBody : foldAbsFlagFinal(inlineTableCalls(shuffledBody))
  if (ctx.arithSlot) finalBody = remapModeRefs(finalBody, '_arithT', ctx.arithSlot)
  if (ctx.cmpSlot) finalBody = remapModeRefs(finalBody, '_cmpT', ctx.cmpSlot)
  if (level !== 'debug') {
    let joined = finalBody
    for (const nm of ['_arith', '_get', '_set', '_cmp', '_call', '_setm', '_retm', '_loadm', '_newm', '_form', '_auxm', '_brm', '_specm', '_callm']) {
      const occ = joined.match(new RegExp(`(?<![A-Za-z0-9_])${nm}(?![A-Za-z0-9_])`, 'g'))?.length ?? 0
      if (occ <= 1) joined = joined.replace(new RegExp(`local function ${nm}\\([^)]*\\)[\\s\\S]*? end`), '')
    }
    if ((joined.match(/(?<![A-Za-z0-9_])_madd(?![A-Za-z0-9_])/g) ?? []).length <= 1) {
      joined = joined.replace(/local function _madd\(_a,_b\) if _a<0 then _a=_a\+2147483647 end if _b<0 then _b=_b\+2147483647 end return [^;]*? end/, '')
    }
    if ((joined.match(/(?<![A-Za-z0-9_])_mband(?![A-Za-z0-9_])/g) ?? []).length <= 1) {
      joined = joined.replace(/local function _mband\(_a,_b\) local _r=0 local _p=1 for _i=1,31 do local _x=_a%2 local _y=_b%2 if _x\*_y~=0 then _r=_r\+_p end _a=\(_a-_x\)\/2 _b=\(_b-_y\)\/2 _p=_p\*2 end return _r end/, '')
    }
    const famChk: Array<[string, number, boolean]> = [
      ['_arithT', 10, false], ['_cmpT', 3, false], ['_callT', 5, false], ['_rfT', 5, false],
      ['_getmT', 4, true], ['_brmT', 11, true], ['_callmT', 4, true], ['_setmT', 3, true],
      ['_retmT', 3, true], ['_loadmT', 3, true], ['_newmT', 3, true], ['_formT', 3, true],
      ['_auxmT', 4, true], ['_specmT', 4, true],
    ]
    {
      const start = joined.indexOf('local _fchk=function()local _ftl={')
      const endMarker = 'return 0 end;'
      const end = start >= 0 ? joined.indexOf(endMarker, start) : -1
      if (start >= 0 && end >= 0) {
        const survivors = famChk.filter(([nm]) => (joined.match(new RegExp(`(?<![A-Za-z0-9_])${nm}(?![A-Za-z0-9_])`, 'g')) ?? []).length > 2)
        if (survivors.length === 0) {
          joined = (joined.slice(0, start) + joined.slice(end + endMarker.length)).replace(' or _fchk()~=0', '')
        } else {
          const zeros = survivors.map(([, , z], i) => (z ? `[${i + 1}]=true` : '')).filter((x) => x.length > 0).join(',')
          const def = `local _fchk=function()local _ftl={${survivors.map(([nm]) => nm).join(',')}};local _fcn={${survivors.map(([, c]) => c).join(',')}};local _fz={${zeros}};for _fi=1,#_ftl do local _ft=_ftl[_fi];if _ft then if #_ft~=_fcn[_fi] then return 1 end;for _fj=1,#_ft do local _tv=_ft[_fj];if type(_tv)~="function" and not (_fz[_fi] and _tv==0) then return 1 end end end end;return 0 end;`
          joined = joined.slice(0, start) + def + joined.slice(end + endMarker.length)
        }
      }
    }
    {
      const occOf = (nm: string): number => (joined.match(new RegExp(`(?<![A-Za-z0-9_])${nm}(?![A-Za-z0-9_])`, 'g')) ?? []).length
      if (occOf('_rkv') <= 1) joined = joined.replace(/local function _rkv\(st,(_[A-Za-z0-9]+)\) if \(\(\d+\)<=\(\1\)\) then return st\.K\[\1-\d+\] else return st\.R\[\1\+1\] end end;?/, '')
      if (occOf('_ubx') <= 1) joined = joined.split(UBX_DEF).join('')
      if (occOf('_fnd') <= 1) joined = joined.split(FND_DEF).join('')
      if (occOf('_madd') <= 1) joined = joined.replace(/local function _madd\((_[A-Za-z0-9]+),(_[A-Za-z0-9]+)\) if \1<0 then \1=\1\+2147483647 end if \2<0 then \2=\2\+2147483647 end return [^;]*? end/, '')
      if (occOf('_mband') <= 1) joined = joined.replace(/local function _mband\((_[A-Za-z0-9]+),(_[A-Za-z0-9]+)\) local (_[A-Za-z0-9]+)=0 local (_[A-Za-z0-9]+)=1 for (_[A-Za-z0-9]+)=1,31 do local (_[A-Za-z0-9]+)=\1%2 local (_[A-Za-z0-9]+)=\2%2 if \6\*\7~=0 then \3=\3\+\4 end \1=\(\1-\6\)\/2 \2=\(\2-\7\)\/2 \4=\4\*2 end return \3 end;?/, '')
      if (occOf('_getm') <= 1) joined = joined.replace(/local function _getm\(((?:[A-Za-z_][A-Za-z0-9_]*)(?:,[A-Za-z_][A-Za-z0-9_]*)*)\) return _getmT\[[A-Za-z0-9_]+\+1\]\([^)]*\) end/, '')
      if (occOf('_oa') <= 1) joined = joined.replace(/local _oa=\{\};/, '')
      if (occOf('_yc') <= 1) joined = joined.replace(/local _yc=\d+;/, '')
      for (const pm of joined.matchAll(/local _Ptab(\d+)(?![A-Za-z0-9_=])/g)) {
        const id = pm[1]!
        if (occOf(`_Ptab${id}`) <= 1) joined = joined.replace(`local _Ptab${id}`, '')
      }
      {
        const envRe = /local ([A-Za-z_][A-Za-z0-9_]*)=setmetatable\(\{\},\{__index=function/g
        const em = envRe.exec(joined)
        if (em && occOf(em[1]!) <= 1) {
          const start = em.index!
          let i = joined.indexOf('setmetatable(', start) + 'setmetatable('.length
          const stack: string[] = ['(']
          let inStr = false
          for (; i < joined.length; i++) {
            const ch = joined[i]!
            if (inStr) {
              if (ch === '\\') i++
              else if (ch === '"') inStr = false
              continue
            }
            if (ch === '"') inStr = true
            else if (ch === '(' || ch === '{') stack.push(ch)
            else if (ch === ')' || ch === '}') {
              stack.pop()
              if (stack.length === 0) { i++; break }
            }
          }
          joined = joined.slice(0, start) + joined.slice(i)
        }
      }
      const snapshot = joined
      joined = joined.replace(/local ([A-Za-z_][A-Za-z0-9_]*)=DZ\[\d+\];?/g, (whole: string, nm: string) => {
        const cnt = (snapshot.match(new RegExp(`(?<![A-Za-z0-9_])${nm}(?![A-Za-z0-9_])`, 'g')) ?? []).length
        return cnt <= 1 ? '' : whole
      })
      joined = joined.replace(/local ((?:[A-Za-z_][A-Za-z0-9_]*)(?:,[A-Za-z_][A-Za-z0-9_]*)*)(?!\s*=)(?=[;\s])/g, (whole: string, names: string) => {
        const kept = names.split(',').filter((nm) => (snapshot.match(new RegExp(`(?<![A-Za-z0-9_])${nm}(?![A-Za-z0-9_])`, 'g')) ?? []).length > 1)
        if (kept.length === names.split(',').length) return whole
        return kept.length === 0 ? '' : `local ${kept.join(',')}`
      })
    }
    const stripTableDef = (text: string, nm: string): string => {
      const start = text.indexOf(`local ${nm}=`)
      if (start < 0) return text
      const braceAt = text.indexOf('{', start)
      if (braceAt < 0) return text
      let depth = 0
      let inStr = false
      for (let i = braceAt; i < text.length; i++) {
        const ch = text[i]!
        if (inStr) {
          if (ch === '\\') i++
          else if (ch === '"') inStr = false
          continue
        }
        if (ch === '"') inStr = true
        else if (ch === '{') depth++
        else if (ch === '}') {
          depth--
          if (depth === 0) {
            const end = text[i + 1] === ';' ? i + 2 : i + 1
            return text.slice(0, start) + text.slice(end)
          }
        }
      }
      return text
    }
    for (const nm of ['_arithT', '_cmpT', '_callT', '_setmT', '_getmT', '_retmT', '_loadmT', '_newmT', '_formT', '_auxmT', '_brmT', '_specmT', '_callmT']) {
      const occ = joined.match(new RegExp(`(?<![A-Za-z0-9_])${nm}(?![A-Za-z0-9_])`, 'g'))?.length ?? 0
      if (occ <= 1) joined = stripTableDef(joined, nm)
    }
    if ((joined.match(/(?<![A-Za-z0-9_])_yt(?![A-Za-z0-9_])/g) ?? []).length <= 1) {
      joined = joined.replace(/local _yt=[^;]+;/, '')
    }
    finalBody = joined
  }
  return level === 'debug' ? finalBody : `local ${n.genvTop}=(function() local a=type(getfenv)=="function" and getfenv(0) or nil if a and a.pcall then return a end local b=type(getgenv)=="function" and getgenv() or nil if b and b.pcall then return b end return _G end)()\n` + decoderLine + '\nlocal keystream=' + n.sd + '\n' + wrapSingleReturn(finalBody, pickEntryMethod(rng.fork('entry'), finalBody), hostFields, true, n.hostT)
}
