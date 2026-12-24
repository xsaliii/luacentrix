import type { EncodedArray } from './constants.js'
import { domainSeed, Rng } from './rng.js'

export interface Guard {
  prelude: string
  poison: string
  trap: string
  pcallRef: string
  typeRef: string
  floorRef: string
  charRef: string
  concatRef: string
  modulus: number
}

function randomMessage(seed: number, charRef: string, concatRef: string): string {
  const rng = new Rng(domainSeed(seed, 'message'))
  const length = rng.range(6, 18)
  const parts: string[] = []
  for (let i = 0; i < length; i++) {
    const code = rng.range(32, 126)
    const a = rng.range(1, 255)
    const b = rng.range(1, 255)
    parts.push(rng.pick([
      `string.char((${code}+${a}-${a})%256)`,
      `string.char((${code}-${b}+${b})%256)`,
      `string.char(${code})`,
    ]))
  }
  void charRef
  return `${concatRef}({${parts.join(',')}})`
}

export function buildGuard(seed: number): Guard {
  const rng = new Rng(domainSeed(seed, 'guard'))
  const base = `g${(seed >>> 0).toString(36)}`
  const poison = `${base}p`
  const trap = `${base}t`
  const pcallRef = `${base}c`
  const typeRef = `${base}y`
  const floorRef = `${base}f`
  const charRef = `${base}h`
  const concatRef = `${base}a`
  const modulus = rng.pick([2147483647, 2147483629, 2147483587, 2147483579])
  const message = randomMessage(seed, charRef, concatRef)
  const checks = rng.shuffle([
    `if ${typeRef}(${pcallRef})~="function" or ${typeRef}(${typeRef})~="function" or ${typeRef}(${floorRef})~="function" or ${typeRef}(${charRef})~="function" or ${typeRef}(${concatRef})~="function"then ${trap}()end`,
    `do local _ok,_v=${pcallRef}(function()local c=${rng.range(32, 90)};local n=${rng.range(3, 9)};return ${charRef}(c)==${charRef}(c) and ${floorRef}(n+0.5)==n and ${concatRef}({"a","b"})=="ab"end);if not _ok or not _v then ${trap}()end end`,
  ])
  const prelude = [
    `local ${poison}=0`,
    `local ${pcallRef},${typeRef},${floorRef},${charRef},${concatRef}=pcall,type,math.floor,string.char,table.concat`,
    `local function ${trap}()${poison}=${poison}+1;error(${message},0)end`,
    ...checks,
  ].join('\n')
  return { prelude, poison, trap, pcallRef, typeRef, floorRef, charRef, concatRef, modulus }
}

export function arrayChecksum(arrays: EncodedArray[], modulus: number): number {
  let total = 0
  for (const array of arrays) {
    total = (total + array.key + array.shift) % modulus
    for (let i = 0; i < array.bytes.length; i++) total = (total + array.bytes[i]! + i + 1) % modulus
  }
  return total
}

export function buildArrayCheck(arrays: EncodedArray[], expected: number, trap: string, modulus: number): string {
  if (arrays.length === 0) return ''
  let code = 'do local s=0'
  for (const array of arrays) {
    code += `;s=(s+${array.key}+${array.shift})%${modulus};for i=1,#${array.name} do s=(s+${array.name}[i]+i)%${modulus} end`
  }
  return `${code};if s~=${expected} then ${trap}()end end`
}
