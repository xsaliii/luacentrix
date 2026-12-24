import { rng } from './vm-gen-state.js'

export function toUTF8Bytes(s: string): number[] {
  const bytes: number[] = []
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i)
    if (c < 0x80) {
      bytes.push(c)
    } else if (c < 0x800) {
      bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f))
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const lo = s.charCodeAt(++i)
      c = ((c - 0xd800) << 10) + (lo - 0xdc00) + 0x10000
      bytes.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f))
    } else {
      bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f))
    }
  }
  return bytes
}

export function luaStringLiteral(s: string): string {
  const bytes = toUTF8Bytes(s)
  let out = '"'
  for (const b of bytes) {
    if (b === 34) out += '\\"'
    else if (b === 92) out += "\\\\"
    else if (b === 10) out += "\\n"
    else if (b === 13) out += "\\r"
    else if (b === 0) out += "\\000"
    else if (b < 32 || b > 126) out += `\\${b.toString().padStart(3, '0')}`
    else out += String.fromCharCode(b)
  }
  return out + '"'
}

export function toHexLit(n: number): string {
  if (!isFinite(n)) {
    if (n === Infinity) return "math.huge"
    if (n === -Infinity) return "-math.huge"
    return "(0/0)"
  }
  if (Object.is(n, -0)) return "-0x0p0"
  if (n === 0) return "0x0"
  const sign = n < 0 ? "-" : ""
  const abs = Math.abs(n)
  if (Number.isInteger(abs) && abs <= 0xFFFFFFFF) {
    return `${sign}0x${abs.toString(16)}`
  }
  let exp = Math.floor(Math.log2(abs))
  let mant = abs / (2 ** exp)
  while (mant >= 2) { mant /= 2; exp++ }
  while (mant > 0 && mant < 1) { mant *= 2; exp-- }
  let frac = mant - 1
  let hexDigits = ""
  for (let i = 0; i < 13; i++) {
    frac *= 16
    const d = Math.floor(frac)
    hexDigits += d.toString(16)
    frac -= d
    if (Math.abs(frac) < 1e-14) break
  }
  hexDigits = hexDigits.replace(/0+$/, "")
  return hexDigits ? `${sign}0x1.${hexDigits}p${exp}` : `${sign}0x1p${exp}`
}

export function toHexInt(n: number): string {
  if (n === 0) return "0x0"
  const sign = n < 0 ? "-" : ""
  return `${sign}0x${Math.abs(n).toString(16)}`
}

export function obfuscateNumber(n: number): string {
  if (!isFinite(n) || Object.is(n, -0)) {
    if (Object.is(n, -0)) return "-0"
    if (n === Infinity) return "math.huge"
    if (n === -Infinity) return "-math.huge"
    return "0/0"
  }
  if (!Number.isInteger(n)) return String(n)
  if (n >= -1 && n <= 2) return toHexInt(n)
  const pick = Math.floor(rng() * 3)
  if (pick === 0) {
    const a = Math.floor(rng() * 10000) - 5000
    return `(${toHexInt(a)}+${toHexInt(n - a)})`
  }
  if (pick === 1 && n !== 0) {
    const d = 2 + Math.floor(rng() * 7)
    const r = ((n % d) + d) % d
    const q = (n - r) / d
    return `(${toHexInt(d)}*${toHexInt(q)}+${toHexInt(r)})`
  }
  const a = n + 1 + Math.floor(rng() * 10000)
  return `(${toHexInt(a)}-${toHexInt(a - n)})`
}

export const OPCODES_1ARG = new Set([
  4, 5, 6, 7, 8, 30, 31, 32, 33, 34, 35, 37, 38, 40, 41, 42, 43,
  44, 45, 47, 49, 50, 52, 54, 55, 65, 67
])
export const OPCODES_2ARG = new Set([39, 53, 60, 61, 66])
export const OPCODES_3ARG = new Set([56, 57, 58, 59, 62, 63])

export function mapBytecode(code: number[], opcodeEncode: number[]): number[] {
  const result = [...code]
  let i = 0
  while (i < result.length) {
    const op = result[i]
    if (op >= 0 && op < opcodeEncode.length) {
      result[i] = opcodeEncode[op]
    }
    i++
    const argCount = OPCODES_3ARG.has(op) ? 3 : OPCODES_2ARG.has(op) ? 2 : OPCODES_1ARG.has(op) ? 1 : 0
    i += argCount
  }
  return result
}

export function instrSize(op: number): number {
  return 1 + (OPCODES_3ARG.has(op) ? 3 : OPCODES_2ARG.has(op) ? 2 : OPCODES_1ARG.has(op) ? 1 : 0)
}
