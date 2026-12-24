import { domainSeed, Rng } from './rng.js'

export interface GateProgram {
  source: string
  token: number
}

export function gateProgram(seed: number): GateProgram {
  const rng = new Rng(domainSeed(seed, 'gate'))
  const iterations = rng.range(29, 53)
  const multiplier = rng.range(10007, 99991) * 2 + 1
  const increment = rng.range(1000003, 999999937)
  const modulus = rng.pick([2147483647, 2147483629, 2147483587, 2147483579])
  const source = `local acc=0 for i=1,${iterations} do acc=(acc*${multiplier}+i*${increment})%${modulus} end return acc`
  let acc = 0
  for (let i = 1; i <= iterations; i++) acc = (acc * multiplier + i * increment) % modulus
  return { source, token: acc }
}

export function buildGate(seed: number, gateName: string): string {
  const program = gateProgram(seed)
  return `local ${gateName}=function(...)${program.source} end`
}
