import { rng } from './reg-vm-gen-state.js'
import { makeRng } from './rng.js'

export function toUTF8Bytes(s: string): number[] {
  const bytes: number[] = []
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i)
    if (c < 0x80) bytes.push(c)
    else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f))
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const lo = s.charCodeAt(++i)
      c = ((c - 0xd800) << 10) + (lo - 0xdc00) + 0x10000
      bytes.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f))
    } else bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f))
  }
  return bytes
}

export function stringBytes(s: string, raw: boolean): number[] {
  if (!raw) return toUTF8Bytes(s)
  const bytes: number[] = []
  for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i) & 0xFF)
  return bytes
}

export function luaStringLiteral(s: string, raw: boolean): string {
  const bytes = stringBytes(s, raw)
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

export function luaEsc(s: string): string {
  const encChar = (code: number): string => {
    const m = Math.floor(rng() * 3)
    if (m === 0) return '\\' + code
    if (m === 1) return '\\' + code.toString().padStart(3, '0')
    return '\\' + code
  }
  if (s.length >= 4 && rng() > 0.5) {
    const mid = 1 + Math.floor(rng() * (s.length - 2))
    const left = Array.from(s.slice(0, mid)).map(c => encChar(c.charCodeAt(0))).join('')
    const right = Array.from(s.slice(mid)).map(c => encChar(c.charCodeAt(0))).join('')
    return `("${left}".."${right}")`
  }
  return '"' + Array.from(s).map(c => encChar(c.charCodeAt(0))).join('') + '"'
}

export function luaStr(s: string): string {
  let out = '"'
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c === 34) out += '\\"'
    else if (c === 92) out += '\\\\'
    else if (c === 10) out += '\\n'
    else if (c === 13) out += '\\r'
    else if (c === 0) out += '\\000'
    else if (c < 32 || c > 126) out += `\\${c.toString().padStart(3, '0')}`
    else out += s[i]
  }
  return out + '"'
}

export function generateSBox(): { sbox: number[]; inverse: number[] } {
  const sbox = Array.from({ length: 256 }, (_, i) => i)
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[sbox[i], sbox[j]] = [sbox[j], sbox[i]]
  }
  const inverse = new Array<number>(256)
  for (let i = 0; i < 256; i++) inverse[sbox[i]] = i
  return { sbox, inverse }
}

export function safeEnv(name: string): string | undefined {
  return typeof process !== "undefined" && process.env ? process.env[name] : undefined
}

export function safeRandomBytes(length: number): Uint8Array {
  const output = new Uint8Array(length)
  if (typeof globalThis !== "undefined" && globalThis.crypto && typeof globalThis.crypto.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(output)
    return output
  }
  const fallback = makeRng(0x9e3779b9)
  for (let i = 0; i < length; i++) output[i] = fallback.int(256)
  return output
}
