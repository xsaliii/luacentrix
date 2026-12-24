import { domainSeed, mbaNumber, Rng } from './rng.js'

export interface BonusResult {
  code: string
  tokenName: string
}

export function buildBonus(seed: number, gateName: string, token: number, trap: string): BonusResult {
  const rng = new Rng(domainSeed(seed, 'bonus'))
  const base = `b${(seed >>> 0).toString(36)}`
  const capsule = `${base}c`
  const buffer = `${base}r`
  const cell = `${base}l`
  const stageOne = `${base}1`
  const stageTwo = `${base}2`
  const select = `${base}s`
  const wrap = `${base}w`
  const tokenName = `${base}t`
  const slots = rng.range(5, 16)
  const expected = mbaNumber(token, rng)
  const initial = rng.range(1, 65535)
  const lines = [
    ...rng.shuffle([
      `local ${buffer}={};for i=1,${slots} do ${buffer}[i]=${rng.range(0, 255)} end`,
      `local function ${capsule}(f)return {f=f,k=${rng.range(1, 65535)},n=0}end`,
      `local ${cell}={function()return ${initial} end,function(v)end}`,
    ]),
    `local function ${select}(c)c.n=(c.n+1)%${slots};${buffer}[c.n+1]=c.f;return ${buffer}[c.n+1]end`,
    `local function ${wrap}(c)return ${select}(c)()end`,
    `local ${stageOne}=function(...)return ${gateName}(...)end`,
    `local ${stageTwo}=function(...)return ${stageOne}(...)end`,
  ]
  lines.push(`local ${tokenName}=${wrap}(${capsule}(${stageTwo}))`)
  lines.push(`if ${tokenName}~=${expected} then ${trap}()end`)
  lines.push(`${cell}[2](${tokenName})`)
  return { code: lines.join('\n'), tokenName }
}
