import { RegOp, type RegBytecodeChunk, type Constant } from '../bytecode.js'
import { makeRng, type Rng } from '../rng.js'
import { configureStringCodec, emitConstant, emitNumber, makeStringDecoder, constantRng } from '../vm2/constants.js'

export type VM4Level = 'normal' | 'max'

export interface VM4Options {
  level?: VM4Level
  seed?: number
  shuffle?: boolean
}

type Ins = { op: number; a: number; b: number; c: number }

const RK = 256
const LUA_KEYWORDS = new Set(['and', 'break', 'continue', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'goto', 'if', 'in', 'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while', 'self'])

type Names = {
  R: string; tp: string; U: string; K: string; BT: string; va: string; vac: string; np: string; op: string
  PR: string; run: string; callFn: string; closeFn: string; env: string; genv: string; sd: string
  pack: string; unpack: string; concat: string; pcallFn: string; xpcallFn: string; typeFn: string; getmetaFn: string; nextFn: string; selectFn: string; pairsFn: string
}

function freshName(rng: Rng, used: Set<string>): string {
  const pool = 'abcdefghjklmnpqrstuvwxyzACDEFGHJKLMNPQRSTUVWXYZ'
  let name = ''
  let attempt = 0
  do {
    attempt++
    name = rng.bool(0.12) ? '_' : ''
    const len = attempt > 50 ? 2 + rng.int(2) : 1 + rng.int(2)
    for (let i = 0; i < len; i++) name += pool[rng.int(pool.length)]
    if (name === '') name = '_'
  } while (used.has(name) || LUA_KEYWORDS.has(name))
  used.add(name)
  return name
}

function insList(chunk: RegBytecodeChunk): Ins[] {
  const out: Ins[] = []
  for (let i = 0; i + 3 < chunk.code.length + 1 && i + 3 <= chunk.code.length - 1; i += 4) {
    out.push({ op: chunk.code[i]!, a: chunk.code[i + 1]!, b: chunk.code[i + 2]!, c: chunk.code[i + 3]! })
  }
  for (const ins of out) {
    if (ins.op === (RegOp.CALL as number)) {
      if (ins.b === 1) ins.op = RegOp.CALL1
      else if (ins.b === 2) ins.op = RegOp.CALL2
      else if (ins.b === 3) ins.op = RegOp.CALL3
    }
  }
  return out
}

const SKIP_OPS = new Set<number>([RegOp.EQ, RegOp.LT, RegOp.LE, RegOp.TEST, RegOp.TESTSET])
const FUSED_OPS = new Set<number>([RegOp.FUSED_TEST_JMP, RegOp.FUSED_EQ_JMP, RegOp.FUSED_LT_JMP, RegOp.FUSED_LE_JMP, RegOp.FUSED_TESTSET_JMP])
const TERM_OPS = new Set<number>([RegOp.JMP, RegOp.RETURN, RegOp.TAILCALL, RegOp.FORPREP, RegOp.FORLOOP, RegOp.TFORLOOP])

function jumpTarget(ins: Ins, i: number): number {
  return i + ins.b + 1
}

function collectLeaders(ins: Ins[]): Set<number> {
  const leaders = new Set<number>([0])
  const add = (x: number): void => { if (x >= 0 && x < ins.length) leaders.add(x) }
  for (let i = 0; i < ins.length; i++) {
    const cur = ins[i]!
    const op = cur.op
    if (op === (RegOp.JMP as number)) add(jumpTarget(cur, i))
    else if (op === (RegOp.FORPREP as number) || op === (RegOp.FORLOOP as number)) { add(jumpTarget(cur, i)); add(i + 1) }
    else if (FUSED_OPS.has(op)) { const jmp = ins[i + 1]; if (jmp) add(i + 1 + jmp.b + 1); add(i + 2) }
    else if (SKIP_OPS.has(op)) { add(i + 1); add(i + 2) }
    else if (op === (RegOp.TFORLOOP as number)) { add(i + 1); add(i + 2) }
    else if (op === (RegOp.LOADBOOL as number) && cur.c !== 0) add(i + 2)
    else if (op === (RegOp.RETURN as number) || op === (RegOp.TAILCALL as number)) add(i + 1)
  }
  return leaders
}

function range(a: number, lo: number, hi: number, set: Set<number>): void {
  for (let r = lo; r <= hi; r++) if (r >= 0 && r < 4096) set.add(r)
  void a
}

function accessedRegs(ins: Ins[], i: number, read: Set<number>, written: Set<number>): number {
  const { op, a, b, c } = ins
  const rd = (v: number): void => { if (v >= 0 && v < RK) read.add(v) }
  const rk = (v: number): void => { if (v >= 0 && v < RK) read.add(v) }
  const wr = (v: number): void => { if (v >= 0 && v < 4096) written.add(v) }
  if (op === (RegOp.LOADK as number) || op === (RegOp.LOADKX as number)) wr(a)
  else if (op === (RegOp.LOADNIL as number)) range(a, a, a + b, written)
  else if (op === (RegOp.LOADBOOL as number)) wr(a)
  else if (op === (RegOp.MOVE as number)) { wr(a); rd(b) }
  else if (op === (RegOp.GETGLOBAL as number)) wr(a)
  else if (op === (RegOp.SETGLOBAL as number)) rd(a)
  else if (op === (RegOp.GETTABLE as number)) { wr(a); rd(b); rk(c) }
  else if (op === (RegOp.SETTABLE as number)) { rd(a); rk(b); rk(c) }
  else if (op === (RegOp.NEWTABLE as number)) wr(a)
  else if (op === (RegOp.SETLIST as number)) { rd(a) }
  else if (op === (RegOp.SELF as number)) { wr(a); wr(a + 1); rd(b); rk(c) }
  else if (op >= (RegOp.ADD as number) && op <= (RegOp.IDIV as number)) { wr(a); rk(b); rk(c) }
  else if (op === (RegOp.UNM as number) || op === (RegOp.NOT as number) || op === (RegOp.LEN as number)) { wr(a); rd(b) }
  else if (op === (RegOp.CONCAT as number)) { wr(a); range(0, b, c, read) }
  else if (op === (RegOp.TEST as number)) rd(a)
  else if (op === (RegOp.TESTSET as number)) { rd(b); wr(a) }
  else if (op === (RegOp.CALL as number) || op === (RegOp.CALL1 as number) || op === (RegOp.CALL2 as number) || op === (RegOp.CALL3 as number) || op === (RegOp.PCALL as number) || op === (RegOp.XPCALL as number)) { range(0, a, a + 8, read); range(0, a, a + 8, written) }
  else if (op === (RegOp.TAILCALL as number)) { range(0, a, a + 8, read) }
  else if (op === (RegOp.RETURN as number)) range(0, a, b === 0 ? a + 64 : a + Math.max(0, b - 1), read)
  else if (op === (RegOp.FORPREP as number) || op === (RegOp.FORLOOP as number)) { range(0, a, a + 3, read); range(0, a, a + 3, written) }
  else if (op === (RegOp.TFORLOOP as number)) { range(0, a + 1, a + 3 + Math.max(0, c), read); range(0, a + 3, a + 3 + Math.max(0, c), written) }
  else if (op === (RegOp.ITERPREP as number)) { rd(a); range(0, a + 1, a + 3, written) }
  else if (op === (RegOp.VARARG as number)) { if (b > 0) range(0, a + 1, a + b - 1, written); else range(0, a + 1, a + 32, written) }
  else if (op === (RegOp.GETUPVAL as number)) wr(a)
  else if (op === (RegOp.SETUPVAL as number)) rd(a)
  else if (op === (RegOp.CLOSURE as number)) wr(a)
  else if (op === (RegOp.LOADK_IDX as number)) { wr(a); rk(c) }
  else if (op === (RegOp.DOT3 as number)) { wr(a); rk(b); rk(c) }
  else if (op === (RegOp.SDF_R as number)) { wr(a); rk(b); rk(c) }
  else if (FUSED_OPS.has(op)) { rd(a); rd(b); rk(b); rk(c); wr(a) }
  else if (op === (RegOp.EQ as number) || op === (RegOp.LT as number) || op === (RegOp.LE as number)) { rk(b); rk(c) }
  return 1
}

type BlockCtx = {
  names: Names
  rng: Rng
  used: Set<string>
  kSlot: number[]
  blockPos: Map<number, number>
  blockEnd: Map<number, number>
  labelOf: Map<number, string>
  ins: Ins[]
  hoisted: Set<number>
  localOf: Map<number, string>
  written: Set<number>
  captured: Set<number>
  childReg: number[]
  uSlot: number
  tagOpen: number
  t1: string; t2: string; t3: string; t4: string
}

function regExpr(ctx: BlockCtx, r: number): string {
  const local = ctx.localOf.get(r)
  return local ?? `${ctx.names.R}[${r + 1}]`
}

function rkExpr(ctx: BlockCtx, v: number): string {
  if (v >= RK) return `${ctx.names.K}[${(ctx.kSlot[v - RK] ?? v - RK) + 1}]`
  return regExpr(ctx, v)
}

function kExpr(ctx: BlockCtx, k: number): string {
  return `${ctx.names.K}[${(ctx.kSlot[k] ?? k) + 1}]`
}

function writeback(ctx: BlockCtx): string {
  const parts: string[] = []
  for (const r of ctx.written) {
    const local = ctx.localOf.get(r)
    if (local) parts.push(`${ctx.names.R}[${r + 1}]=${local}`)
  }
  return parts.length ? parts.join(';') + ';' : ''
}

function reload(ctx: BlockCtx): string {
  const parts: string[] = []
  for (const [r, local] of ctx.localOf) parts.push(`${local}=${ctx.names.R}[${r + 1}]`)
  return parts.length ? parts.join(';') + ';' : ''
}

function blockTerminators(ins: Ins[], start: number, end: number): number[] {
  const out: number[] = []
  let i = start
  while (i < end) {
    const cur = ins[i]!
    if (cur.op === (RegOp.DOT3 as number) || cur.op === (RegOp.SDF_R as number)) { i += 3; continue }
    if (cur.op === (RegOp.LOADKX as number)) { i += 2; continue }
    if (cur.op === (RegOp.JMP as number)) { out.push(i + cur.b + 1); return out }
    if (cur.op === (RegOp.FORPREP as number)) { out.push(i + cur.b + 1); return out }
    if (cur.op === (RegOp.FORLOOP as number)) { out.push(i + cur.b + 1); out.push(i + 1); return out }
    if (cur.op === (RegOp.TFORLOOP as number)) { out.push(i + 2); out.push(i + 1); return out }
    if (cur.op === (RegOp.EQ as number) || cur.op === (RegOp.LT as number) || cur.op === (RegOp.LE as number) || cur.op === (RegOp.TEST as number) || cur.op === (RegOp.TESTSET as number)) { out.push(i + 2); out.push(i + 1); return out }
    if (cur.op === (RegOp.LOADBOOL as number) && cur.c !== 0) { out.push(i + 2); return out }
    if (FUSED_OPS.has(cur.op)) { out.push(i + 1 + ins[i + 1]!.b + 1); out.push(i + 2); return out }
    if (TERM_OPS.has(cur.op)) return out
    i++
  }
  if (end < ins.length) out.push(end)
  return out
}

function predCounts(starts: number[], ins: Ins[]): Map<number, number> {
  const m = new Map<number, number>()
  for (const s of starts) m.set(s, 0)
  starts.forEach((s, si) => {
    const e = si + 1 < starts.length ? starts[si + 1]! : ins.length
    for (const t of blockTerminators(ins, s, e)) {
      if (m.has(t)) m.set(t, (m.get(t) ?? 0) + 1)
    }
  })
  return m
}

function tailTo(ctx: BlockCtx, targetIdx: number): string {
  const pos = ctx.blockPos.get(targetIdx)
  if (pos === undefined) return 'return'
  return `return 0,${pos}`
}

function emitStmt(ctx: BlockCtx, ins: Ins): string {
  const n = ctx.names
  const { op, a, b, c } = ins
  const dst = regExpr(ctx, a)
  if (op === (RegOp.LOADK as number)) return `${dst}=${kExpr(ctx, b)};`
  if (op === (RegOp.LOADNIL as number)) {
    if (b === 0) return `${dst}=nil;`
    return `${writeback(ctx)}for ${ctx.t4}=${a},${a + b} do ${n.R}[${ctx.t4}+1]=nil end;${reload(ctx)}`
  }
  if (op === (RegOp.LOADBOOL as number)) return `${dst}=${b !== 0 ? 'true' : 'false'};`
  if (op === (RegOp.MOVE as number)) return `${dst}=${regExpr(ctx, b)};`
  if (op === (RegOp.GETGLOBAL as number)) return `${dst}=${n.env}[${kExpr(ctx, b)}];`
  if (op === (RegOp.SETGLOBAL as number)) return `${n.env}[${kExpr(ctx, b)}]=${regExpr(ctx, a)};`
  if (op === (RegOp.GETTABLE as number)) return `${dst}=${regExpr(ctx, b)}[${rkExpr(ctx, c)}];`
  if (op === (RegOp.LOADK_IDX as number)) return `${dst}=${kExpr(ctx, b)}[${rkExpr(ctx, c)}];`
  if (op === (RegOp.SETTABLE as number)) return `${regExpr(ctx, a)}[${rkExpr(ctx, b)}]=${rkExpr(ctx, c)};`
  if (op === (RegOp.NEWTABLE as number)) return `${dst}={};`
  if (op === (RegOp.SETLIST as number)) return `${writeback(ctx)}do local ${ctx.t1}=${n.R}[${a + 1}];local ${ctx.t2}=${b};if ${ctx.t2}==0 then ${ctx.t2}=${n.tp}-(${a + 1}) end;local ${ctx.t3}=${c - 1};for ${ctx.t4}=1,${ctx.t2} do ${ctx.t1}[${ctx.t3}+${ctx.t4}]=${n.R}[${a + 1}+${ctx.t4}] end end;${reload(ctx)}`
  if (op === (RegOp.SELF as number)) return `do local ${ctx.t1}=${regExpr(ctx, b)};${regExpr(ctx, a + 1)}=${ctx.t1};${dst}=${ctx.t1}[${rkExpr(ctx, c)}] end;`
  if (op >= (RegOp.ADD as number) && op <= (RegOp.IDIV as number)) {
    const sym = ['+', '-', '*', '/', '%', '^', '//'][op - (RegOp.ADD as number)]!
    return `${dst}=${rkExpr(ctx, b)}${sym}${rkExpr(ctx, c)};`
  }
  if (op === (RegOp.UNM as number)) return `${dst}=-${regExpr(ctx, b)};`
  if (op === (RegOp.NOT as number)) return `${dst}=not ${regExpr(ctx, b)};`
  if (op === (RegOp.LEN as number)) return `${dst}=#${regExpr(ctx, b)};`
  if (op === (RegOp.CONCAT as number)) {
    if (c - b <= 1) return `${dst}=${regExpr(ctx, b)}..${regExpr(ctx, c)};`
    return `${writeback(ctx)}do local ${ctx.t1}={};for ${ctx.t4}=${b},${c} do ${ctx.t1}[#${ctx.t1}+1]=${n.R}[${ctx.t4}+1] end;${n.R}[${a + 1}]=${n.concat}(${ctx.t1}) end;${reload(ctx)}`
  }
  if (op === (RegOp.GETUPVAL as number)) return `do local ${ctx.t1}=${n.U}[${b + 1}];if ${ctx.t1}[2] then ${dst}=${ctx.t1}[1][${ctx.t1}[2]] else ${dst}=${ctx.t1}[1] end end;`
  if (op === (RegOp.SETUPVAL as number)) return `do local ${ctx.t1}=${n.U}[${b + 1}];local ${ctx.t2}=${regExpr(ctx, a)};if ${ctx.t1}[2] then ${ctx.t1}[1][${ctx.t1}[2]]=${ctx.t2} else ${ctx.t1}[1]=${ctx.t2} end end;`
  if (op === (RegOp.CLOSEUPVAL as number)) return `${n.closeFn}(${n.op},${a});`
  if (op === (RegOp.VARARG as number)) return `${writeback(ctx)}do local ${ctx.t1}=${n.vac}-${n.np};if ${ctx.t1}<0 then ${ctx.t1}=0 end;if ${b}==0 then for ${ctx.t4}=1,${ctx.t1} do ${n.R}[${a}+${ctx.t4}]=${n.va}[${n.np}+${ctx.t4}] end;${n.tp}=${a}+${ctx.t1} else for ${ctx.t4}=1,${b - 1} do ${n.R}[${a}+${ctx.t4}]=${n.va}[${n.np}+${ctx.t4}] end end end;${reload(ctx)}`
  if (op === (RegOp.ITERPREP as number)) return `${writeback(ctx)}do local ${ctx.t1}=${n.R}[${a + 1}];if ${n.typeFn}(${ctx.t1})=="table" then local ${ctx.t2},${ctx.t3}=${n.pcallFn}(${n.getmetaFn},${ctx.t1});if ${ctx.t2} and ${n.typeFn}(${ctx.t3})=="table" and ${ctx.t3}.__iter then ${n.R}[${a + 1}],${n.R}[${a + 2}],${n.R}[${a + 3}]=${ctx.t3}.__iter(${ctx.t1}) else ${n.R}[${a + 1}]=${n.nextFn};${n.R}[${a + 2}]=${ctx.t1};${n.R}[${a + 3}]=nil end end end;${reload(ctx)}`
  if (op === (RegOp.NOP as number)) return ''
  return ''
}

function callKind(op: number): number {
  if (op === (RegOp.CALL1 as number)) return 1
  if (op === (RegOp.CALL2 as number)) return 2
  if (op === (RegOp.CALL3 as number)) return 3
  if (op === (RegOp.PCALL as number)) return 4
  if (op === (RegOp.XPCALL as number)) return 5
  return 0
}

function isCallOp(op: number): boolean {
  return op === (RegOp.CALL as number) || op === (RegOp.CALL1 as number) || op === (RegOp.CALL2 as number) || op === (RegOp.CALL3 as number) || op === (RegOp.PCALL as number) || op === (RegOp.XPCALL as number)
}

function emitBlock(ins: Ins[], start: number, end: number, base: BlockCtx): string {
  const read = new Set<number>()
  const written = new Set<number>()
  let i = start
  while (i < end) {
    const cur = ins[i]!
    if (cur.op === (RegOp.DOT3 as number)) { const n1 = ins[i + 1]!, n2 = ins[i + 2]!; accessedRegs(cur, i, read, written); for (const v of [n1.a, n1.b, n1.c, n2.a]) if (v >= 0 && v < RK) read.add(v); i += 3; continue }
    if (cur.op === (RegOp.SDF_R as number)) { const n1 = ins[i + 1]!; accessedRegs(cur, i, read, written); for (const v of [n1.a, n1.b]) if (v >= 0 && v < RK) read.add(v); if (n1.c >= 0 && n1.c < RK) read.add(n1.c); i += 3; continue }
    if (cur.op === (RegOp.LOADKX as number)) { accessedRegs(cur, i, read, written); i += 2; continue }
    accessedRegs(cur, i, read, written)
    if (cur.op === (RegOp.FORLOOP as number)) {
      const bodyTarget = i + cur.b + 1
      const bodyEnd = base.blockEnd.get(bodyTarget)
      if (bodyEnd === i && bodyTarget < i) {
        let bi = bodyTarget
        let ok = true
        while (bi < i) {
          const bcur = ins[bi]!
          if (TERM_OPS.has(bcur.op) || SKIP_OPS.has(bcur.op) || FUSED_OPS.has(bcur.op) || isCallOp(bcur.op) || bcur.op === (RegOp.CLOSURE as number)) { ok = false; break }
          if (bcur.op === (RegOp.LOADBOOL as number) && bcur.c !== 0) { ok = false; break }
          if (bcur.op === (RegOp.DOT3 as number)) { const n1 = ins[bi + 1]!, n2 = ins[bi + 2]!; accessedRegs(bcur, bi, read, written); for (const v of [n1.a, n1.b, n1.c, n2.a]) if (v >= 0 && v < RK) read.add(v); bi += 3; continue }
          if (bcur.op === (RegOp.SDF_R as number)) { const n1 = ins[bi + 1]!; accessedRegs(bcur, bi, read, written); for (const v of [n1.a, n1.b]) if (v >= 0 && v < RK) read.add(v); if (n1.c >= 0 && n1.c < RK) read.add(n1.c); bi += 3; continue }
          if (bcur.op === (RegOp.LOADKX as number)) { accessedRegs(bcur, bi, read, written); bi += 2; continue }
          accessedRegs(bcur, bi, read, written)
          bi++
        }
      }
      break
    }
    if (TERM_OPS.has(cur.op) || SKIP_OPS.has(cur.op) || FUSED_OPS.has(cur.op)) break
    if (cur.op === (RegOp.LOADBOOL as number) && cur.c !== 0) break
    i++
  }
  const ctx: BlockCtx = { ...base, written, hoisted: new Set(), localOf: new Map() }
  for (const r of [...read, ...written].sort((x, y) => x - y)) {
    if (r < 0 || r >= RK) continue
    if (base.captured.has(r)) continue
    const nm = freshName(base.rng, base.used)
    ctx.localOf.set(r, nm)
    ctx.hoisted.add(r)
  }
  const stmts: string[] = []
  if (ctx.localOf.size) stmts.push(`local ${[...ctx.localOf.keys()].map(r => ctx.localOf.get(r)!).join(',')}=${[...ctx.localOf.keys()].map(r => `${base.names.R}[${r + 1}]`).join(',')};`)
  const wb = (): string => writeback(ctx)
  const fallTarget = end
  let terminated = false
  i = start
  while (i < end) {
    const cur = ins[i]!
    const { op, a, b, c } = cur
    if (op === (RegOp.DOT3 as number)) {
      const n1 = ins[i + 1]!, n2 = ins[i + 2]!
      stmts.push(`${regExpr(ctx, a)}=${rkExpr(ctx, b)}*${rkExpr(ctx, c)}+${rkExpr(ctx, n1.a)}*${rkExpr(ctx, n1.b)}+${rkExpr(ctx, n1.c)}*${rkExpr(ctx, n2.a)};`)
      i += 3; continue
    }
    if (op === (RegOp.SDF_R as number)) {
      const n1 = ins[i + 1]!, n2 = ins[i + 2]!
      stmts.push(`do local ${ctx.t1}=${regExpr(ctx, n1.c)}(${rkExpr(ctx, b)}*${rkExpr(ctx, b)}+${rkExpr(ctx, c)}*${rkExpr(ctx, c)}+${rkExpr(ctx, n1.a)}*${rkExpr(ctx, n1.a)});${regExpr(ctx, a)}=${n2.a !== 0 ? `${ctx.t1}-${rkExpr(ctx, n1.b)}` : ctx.t1} end;`)
      i += 3; continue
    }
    if (op === (RegOp.LOADKX as number)) {
      const n1 = ins[i + 1]!
      stmts.push(`${regExpr(ctx, a)}=${kExpr(ctx, n1.a)};`)
      i += 2; continue
    }
    if (op === (RegOp.JMP as number)) { stmts.push(wb() + tailTo(ctx, jumpTarget(cur, i))); terminated = true; break }
    if (op === (RegOp.RETURN as number)) {
      const last = b === 0 ? base.names.tp : `${a + b - 1}`
      stmts.push(`${wb()}return 1,${base.names.pack}(${base.names.unpack}(${base.names.R},${a + 1},${last}))`)
      terminated = true; break
    }
    if (op === (RegOp.TAILCALL as number)) {
      const last = b === 0 ? base.names.tp : `${a + b}`
      stmts.push(`${wb()}return 1,${base.names.pack}(${regExpr(ctx, a)}(${base.names.unpack}(${base.names.R},${a + 2},${last})))`)
      terminated = true; break
    }
    if (op === (RegOp.FORPREP as number)) {
      stmts.push(`do local ${ctx.t1}=${regExpr(ctx, a)}-${regExpr(ctx, a + 2)};${regExpr(ctx, a)}=${ctx.t1} end;${wb()}${tailTo(ctx, jumpTarget(cur, i))}`)
      terminated = true; break
    }
    if (op === (RegOp.FORLOOP as number)) {
      const bodyTarget = jumpTarget(cur, i)
      const bodyEnd = ctx.blockEnd.get(bodyTarget)
      const canInline = bodyEnd === i && bodyTarget < i
      if (canInline) {
        const bodyParts: string[] = []
        let bi = bodyTarget
        let ok = true
        while (bi < i) {
          const bcur = ctx.ins[bi]!
          if (TERM_OPS.has(bcur.op) || SKIP_OPS.has(bcur.op) || FUSED_OPS.has(bcur.op) || isCallOp(bcur.op) || bcur.op === (RegOp.CLOSURE as number)) { ok = false; break }
          if (bcur.op === (RegOp.DOT3 as number)) { const n1 = ctx.ins[bi + 1]!, n2 = ctx.ins[bi + 2]!; bodyParts.push(`${regExpr(ctx, bcur.a)}=${rkExpr(ctx, bcur.b)}*${rkExpr(ctx, bcur.c)}+${rkExpr(ctx, n1.a)}*${rkExpr(ctx, n1.b)}+${rkExpr(ctx, n1.c)}*${rkExpr(ctx, n2.a)};`); bi += 3; continue }
          if (bcur.op === (RegOp.SDF_R as number)) { const n1 = ctx.ins[bi + 1]!, n2 = ctx.ins[bi + 2]!; bodyParts.push(`do local ${ctx.t1}=${regExpr(ctx, n1.c)}(${rkExpr(ctx, bcur.b)}*${rkExpr(ctx, bcur.b)}+${rkExpr(ctx, bcur.c)}*${rkExpr(ctx, bcur.c)}+${rkExpr(ctx, n1.a)}*${rkExpr(ctx, n1.a)});${regExpr(ctx, bcur.a)}=${n2.a !== 0 ? `${ctx.t1}-${rkExpr(ctx, n1.b)}` : ctx.t1} end;`); bi += 3; continue }
          if (bcur.op === (RegOp.LOADKX as number)) { const n1 = ctx.ins[bi + 1]!; bodyParts.push(`${regExpr(ctx, bcur.a)}=${kExpr(ctx, n1.a)};`); bi += 2; continue }
          if (bcur.op === (RegOp.LOADBOOL as number) && bcur.c !== 0) { ok = false; break }
          const s = emitStmt(ctx, bcur)
          if (s) bodyParts.push(s)
          bi++
        }
        if (ok && bi === i) {
          const body = bodyParts.join('')
          const fall = tailTo(ctx, i + 1)
          stmts.push(`do local ${ctx.t1}=${regExpr(ctx, a + 2)};local ${ctx.t3}=${regExpr(ctx, a + 1)};while true do local ${ctx.t2}=${regExpr(ctx, a)}+${ctx.t1};${regExpr(ctx, a)}=${ctx.t2};if ${ctx.t1}>0 then if ${ctx.t2}>${ctx.t3} then break end elseif ${ctx.t2}<${ctx.t3} then break end;${regExpr(ctx, a + 3)}=${ctx.t2};${body} end end;${wb()}${fall}`)
          terminated = true; break
        }
      }
      const body = tailTo(ctx, bodyTarget)
      const fall = tailTo(ctx, i + 1)
      stmts.push(`do local ${ctx.t1}=${regExpr(ctx, a + 2)};local ${ctx.t2}=${regExpr(ctx, a)}+${ctx.t1};${regExpr(ctx, a)}=${ctx.t2};local ${ctx.t3}=${regExpr(ctx, a + 1)};if ${ctx.t1}>0 then if ${ctx.t2}<=${ctx.t3} then ${regExpr(ctx, a + 3)}=${ctx.t2};${wb()}${body} end elseif ${ctx.t2}>=${ctx.t3} then ${regExpr(ctx, a + 3)}=${ctx.t2};${wb()}${body} end end;${wb()}${fall}`)
      terminated = true; break
    }
    if (op === (RegOp.TFORLOOP as number)) {
      stmts.push(`${wb()}do local ${ctx.t1}=${base.names.R}[${a + 1}];local ${ctx.t2}=${base.names.R}[${a + 2}];local ${ctx.t3}=${base.names.R}[${a + 3}];local ${ctx.t4}={${ctx.t1}(${ctx.t2},${ctx.t3})};for ${ctx.t2}=1,${c} do ${base.names.R}[${a + 3}+${ctx.t2}]=${ctx.t4}[${ctx.t2}] end;if ${ctx.t4}[1]~=nil then ${base.names.R}[${a + 3}]=${ctx.t4}[1];${tailTo(ctx, i + 2)} end end;${tailTo(ctx, i + 1)}`)
      terminated = true; break
    }
    if (op === (RegOp.EQ as number) || op === (RegOp.LT as number) || op === (RegOp.LE as number)) {
      const sym = op === (RegOp.EQ as number) ? '==' : op === (RegOp.LT as number) ? '<' : '<='
      stmts.push(`if ((${rkExpr(ctx, b)}${sym}${rkExpr(ctx, c)})~=(${a}~=0)) then ${wb()}${tailTo(ctx, i + 2)} else ${wb()}${tailTo(ctx, i + 1)} end;`)
      terminated = true; break
    }
    if (op === (RegOp.TEST as number)) {
      stmts.push(`if ((not ${regExpr(ctx, a)})==(${c}~=0)) then ${wb()}${tailTo(ctx, i + 2)} else ${wb()}${tailTo(ctx, i + 1)} end;`)
      terminated = true; break
    }
    if (op === (RegOp.TESTSET as number)) {
      stmts.push(`if ((not ${regExpr(ctx, b)})==(${c}~=0)) then ${wb()}${tailTo(ctx, i + 2)} else ${regExpr(ctx, a)}=${regExpr(ctx, b)};${wb()}${tailTo(ctx, i + 1)} end;`)
      terminated = true; break
    }
    if (op === (RegOp.LOADBOOL as number) && c !== 0) {
      stmts.push(`${regExpr(ctx, a)}=${b !== 0 ? 'true' : 'false'};${wb()}${tailTo(ctx, i + 2)}`)
      terminated = true; break
    }
    if (FUSED_OPS.has(op)) {
      const jmp = ins[i + 1]!
      const jt = i + 1 + jmp.b + 1
      if (op === (RegOp.FUSED_EQ_JMP as number) || op === (RegOp.FUSED_LT_JMP as number) || op === (RegOp.FUSED_LE_JMP as number)) {
        const sym = op === (RegOp.FUSED_EQ_JMP as number) ? '==' : op === (RegOp.FUSED_LT_JMP as number) ? '<' : '<='
        stmts.push(`if ((${rkExpr(ctx, b)}${sym}${rkExpr(ctx, c)})~=(${a}~=0)) then ${wb()}${tailTo(ctx, i + 2)} else ${wb()}${tailTo(ctx, jt)} end;`)
      } else if (op === (RegOp.FUSED_TEST_JMP as number)) {
        stmts.push(`if ((not ${regExpr(ctx, a)})==(${c}~=0)) then ${wb()}${tailTo(ctx, i + 2)} else ${wb()}${tailTo(ctx, jt)} end;`)
      } else {
        stmts.push(`if ((not ${regExpr(ctx, b)})==(${c}~=0)) then ${wb()}${tailTo(ctx, i + 2)} else ${regExpr(ctx, a)}=${regExpr(ctx, b)};${wb()}${tailTo(ctx, jt)} end;`)
      }
      terminated = true; break
    }
    if (isCallOp(op)) {
      stmts.push(`${wb()}${base.names.tp}=${base.names.callFn}(${base.names.R},${base.names.tp},${a},${b},${c},${callKind(op)});${reload(ctx)}`)
      i++; continue
    }
    if (op === (RegOp.CLOSURE as number)) {
      stmts.push(emitClosure(ctx, a, b, i))
      i++; continue
    }
    const s = emitStmt(ctx, cur)
    if (s) stmts.push(s)
    i++
  }
  if (!terminated) {
    if (fallTarget < ins.length) stmts.push(wb() + tailTo(ctx, fallTarget))
    else stmts.push(wb() + 'return nil')
  }
  return stmts.join('')
}

function emitClosure(ctx: BlockCtx, a: number, b: number, idx: number): string {
  void idx
  const n = ctx.names
  const child = ctx.childReg[b] ?? 0
  const t1 = ctx.t1, t2 = ctx.t2, t3 = ctx.t3, t4 = ctx.t4
  return `do local ${t1}=${n.PR}[${child}];local ${t2}={};local ${t3}=${t1}[${ctx.uSlot}];for ${t4}=1,#${t3} do local ${ctx.t1}b=${t3}[${t4}];if ${ctx.t1}b[1]==${ctx.tagOpen} then local ${ctx.t2}b;for ${ctx.t3}b=1,#${n.op} do if ${n.op}[${ctx.t3}b][2]==${ctx.t1}b[2] then ${ctx.t2}b=${n.op}[${ctx.t3}b];break end end;if not ${ctx.t2}b then ${ctx.t2}b={${n.R},${ctx.t1}b[2]};${n.op}[#${n.op}+1]=${ctx.t2}b end;${t2}[${t4}]=${ctx.t2}b else ${t2}[${t4}]=${n.U}[${ctx.t1}b[2]] end end;${regExpr(ctx, a)}=function(...) return ${n.run}(${t1},${t2},...) end end;`
}

type ProtoInfo = {
  chunk: RegBytecodeChunk
  regId: number
  ins: Ins[]
  kSlot: number[]
  captured: Set<number>
  childReg: number[]
}

function flattenProtos(chunk: RegBytecodeChunk, out: RegBytecodeChunk[]): void {
  out.push(chunk)
  for (const child of chunk.protos ?? []) flattenProtos(child, out)
}

function hashK(values: Constant[], init: number): number {
  let h = init % 2147483647
  for (const v of values) {
    if (typeof v === 'number' && Number.isFinite(v * 1000)) {
      const m = 1000003
      let x = Math.floor(v * 1000) % m
      x = ((x % m) + m) % m
      h = (h * 33 + x) % 2147483647
    } else if (typeof v === 'string') {
      for (let i = 0; i < v.length; i++) h = (h * 33 + (v.charCodeAt(i) & 0xff)) % 2147483647
    } else if (typeof v === 'boolean') {
      h = (h * 33 + (v ? 1 : 0) + 7) % 2147483647
    } else {
      h = (h * 33 + 5) % 2147483647
    }
  }
  return h
}

export function generateVM4(chunk: RegBytecodeChunk, options: VM4Options = {}): string {
  const level: VM4Level = options.level ?? 'normal'
  const seed = (options.seed ?? 0x9e3779b9) >>> 0
  const shuffle = options.shuffle ?? true
  configureStringCodec(seed)
  const rng = makeRng(seed)
  const used = new Set<string>(['string', 'table', 'math', 'select', 'pcall', 'xpcall', 'type', 'unpack', 'pairs', 'ipairs', 'print', 'error', 'tostring', 'rawset', 'rawget', 'setmetatable', 'getmetatable', 'next', 'getfenv', 'getgenv', '_G', '_ENV', 'coroutine', 'os', 'task', 'bit32', 'utf8'])
  const names: Names = {
    R: freshName(rng, used), tp: freshName(rng, used), U: freshName(rng, used), K: freshName(rng, used), BT: freshName(rng, used),
    va: freshName(rng, used), vac: freshName(rng, used), np: freshName(rng, used), op: freshName(rng, used),
    PR: freshName(rng, used), run: freshName(rng, used), callFn: freshName(rng, used), closeFn: freshName(rng, used),
    env: freshName(rng, used), genv: freshName(rng, used), sd: freshName(rng, used),
    pack: freshName(rng, used), unpack: freshName(rng, used), concat: freshName(rng, used), pcallFn: freshName(rng, used),
    xpcallFn: freshName(rng, used), typeFn: freshName(rng, used), getmetaFn: freshName(rng, used), nextFn: freshName(rng, used),
    selectFn: freshName(rng, used), pairsFn: freshName(rng, used),
  }
  const slotOrder = shuffle ? rng.fork('slots').shuffle([1, 2, 3, 4, 5, 6]) : [1, 2, 3, 4, 5, 6]
  const slotK = slotOrder[0]!, slotUD = slotOrder[1]!, slotBT = slotOrder[2]!, slotMR = slotOrder[3]!, slotNP = slotOrder[4]!, slotE = slotOrder[5]!
  const tagPair = shuffle ? rng.fork('tags').shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9]) : [1, 2, 3, 4, 5, 6, 7, 8, 9]
  const tagOpen = tagPair[0]!, tagClosed = tagPair[1]!
  const flat: RegBytecodeChunk[] = []
  flattenProtos(chunk, flat)
  const regIds = shuffle ? rng.fork('preg').shuffle(flat.map((_, i) => i + 1)) : flat.map((_, i) => i + 1)
  const regOff = shuffle ? rng.fork('pregoff').int(4000) + 1 : 1
  const indexOfChunk = new Map<RegBytecodeChunk, number>()
  flat.forEach((c, i) => indexOfChunk.set(c, i))
  const infos: ProtoInfo[] = flat.map((c, i) => {
    const ins = insList(c)
    const kOrder = shuffle ? rng.fork(`k${i}`).shuffle(c.K.map((_, k) => k)) : c.K.map((_, k) => k)
    const kSlot: number[] = []
    kOrder.forEach((orig, pos) => { kSlot[orig] = pos })
    const captured = new Set<number>()
    for (const child of c.protos ?? []) for (const u of child.upvalues ?? []) if (u[0] === 1) captured.add(u[1]!)
    const childReg = (c.protos ?? []).map(ch => regIds[indexOfChunk.get(ch)!]! + regOff - 1)
    return { chunk: c, regId: regIds[i]! + regOff - 1, ins, kSlot, captured, childReg }
  })
  const hashInit = 1 + rng.fork('khash').int(999999)
  const lines: string[] = []
  lines.push(makeStringDecoder(names.sd, freshName(rng, used), freshName(rng, used), freshName(rng, used), freshName(rng, used)))
  lines.push(`local ${names.genv}=(function() local a=type(getfenv)=="function" and getfenv(0) or nil if a and a.pcall then return a end local b=type(getgenv)=="function" and getgenv() or nil if b and b.pcall then return b end return _G end)()`)
  lines.push(`local ${names.env}=setmetatable({},{__index=function(_,k) local v=${names.genv}[k];if v~=nil then return v end local g=(type(getfenv)=="function" and getfenv(0)) or _G;return g[k] end,__newindex=function(t,k,v) rawset(t,k,v) end})`)
  lines.push(`local ${names.selectFn}=select;local ${names.pcallFn}=pcall;local ${names.xpcallFn}=xpcall;local ${names.typeFn}=type;local ${names.getmetaFn}=getmetatable;local ${names.nextFn}=next;local ${names.concat}=table.concat;local ${names.pairsFn}=pairs;local ${names.unpack}=table.unpack or unpack;local ${names.pack}=function(...) return {n=${names.selectFn}("#",...),...} end`)
  lines.push(`local function ${names.callFn}(${names.R},${names.tp},_a,_b,_c,_kind) local _f=${names.R}[_a+1];local _r;if _kind==0 then if _b==0 then _r=${names.pack}(_f(${names.unpack}(${names.R},_a+2,${names.tp}))) else _r=${names.pack}(_f(${names.unpack}(${names.R},_a+2,_a+_b))) end elseif _kind==1 then _r=${names.pack}(_f()) elseif _kind==2 then _r=${names.pack}(_f(${names.R}[_a+2])) elseif _kind==3 then _r=${names.pack}(_f(${names.R}[_a+2],${names.R}[_a+3])) elseif _kind==4 then if _b==1 then _r=${names.pack}(${names.pcallFn}(_f)) elseif _b==2 then _r=${names.pack}(${names.pcallFn}(_f,${names.R}[_a+2])) elseif _b==3 then _r=${names.pack}(${names.pcallFn}(_f,${names.R}[_a+2],${names.R}[_a+3])) else _r=${names.pack}(${names.pcallFn}(_f,${names.unpack}(${names.R},_a+2,_a+_b))) end else local _e=${names.R}[_a+2];if _b<=2 then _r=${names.pack}(${names.xpcallFn}(_f,_e)) elseif _b==3 then _r=${names.pack}(${names.xpcallFn}(_f,_e,${names.R}[_a+3])) else _r=${names.pack}(${names.xpcallFn}(_f,_e,${names.unpack}(${names.R},_a+3,_a+_b))) end end;if _c>0 then for _i=1,_c-1 do ${names.R}[_a+_i]=_r[_i] end else for _i=1,_r.n do ${names.R}[_a+_i]=_r[_i] end;return _a+_r.n end;return ${names.tp} end`)
  lines.push(`local function ${names.closeFn}(_op,_a) local _n=0;for _i=1,#_op do local _b=_op[_i];if _b[2] and _b[2]>=_a+1 then _b[1]=_b[1][_b[2]];_b[2]=nil else _n=_n+1;_op[_n]=_b end end;for _i=_n+1,#_op do _op[_i]=nil end end`)
  lines.push(`local function ${names.run}(_pr,_U,...) local _va={...};local _R={};for _i=1,_pr[${slotNP}] do _R[_i]=_va[_i] end;local _op={};local _p=_pr[${slotE}];while true do local _t,_v=_pr[${slotBT}][_p](_R,_pr[${slotMR}],_U,_pr[${slotK}],_pr[${slotBT}],_va,${names.selectFn}("#",...),_pr[${slotNP}],_op);if _t==nil then return end;if _t==0 then _p=_v else return ${names.unpack}(_v,1,_v.n) end end end`)
  lines.push(`local ${names.PR}={}`)
  const khName = freshName(rng, used)
  lines.push(`local function ${khName}(_K,_n) local _h=${hashInit};for _i=1,_n do local _v=_K[_i];local _t=type(_v);if _t=="number" and _v*1000==_v*1000 and _v*1000~=math.huge and _v*1000~=-math.huge then _h=(_h*33+((math.floor(_v*1000)%1000003)+1000003)%1000003)%2147483647 elseif _t=="string" then for _j=1,#_v do _h=(_h*33+string.byte(_v,_j))%2147483647 end elseif _t=="boolean" then _h=(_h*33+(_v and 1 or 0)+7)%2147483647 else _h=(_h*33+5)%2147483647 end end;return _h end`)
  const order = shuffle ? rng.fork('pregord').shuffle(infos.map((_, i) => i)) : infos.map((_, i) => i)
  for (const oi of order) {
    const info = infos[oi]!
    const c = info.chunk
    const leaders = collectLeaders(info.ins)
    const starts = [...leaders].sort((x, y) => x - y)
    const decoyCount = level === 'max' ? 2 + rng.fork(`dec${oi}`).int(4) : (shuffle ? rng.fork(`dec${oi}`).int(2) : 0)
    const totalSlots = starts.length + decoyCount
    const positions = shuffle ? rng.fork(`bpos${oi}`).shuffle(Array.from({ length: totalSlots }, (_, i) => i + 1)) : Array.from({ length: totalSlots }, (_, i) => i + 1)
    const blockPos = new Map<number, number>()
    starts.forEach((s, si) => blockPos.set(s, positions[si]!))
    const entryPos = blockPos.get(0) ?? 1
    const t1 = freshName(rng, used), t2 = freshName(rng, used), t3 = freshName(rng, used), t4 = freshName(rng, used)
    const blockEnd = new Map<number, number>()
    starts.forEach((s, si) => { blockEnd.set(s, si + 1 < starts.length ? starts[si + 1]! : info.ins.length) })
    const base: BlockCtx = {
      names, rng, used, kSlot: info.kSlot, blockPos, blockEnd, ins: info.ins, hoisted: new Set(), localOf: new Map(), written: new Set(),
      captured: info.captured, childReg: info.childReg, uSlot: slotUD, tagOpen, t1, t2, t3, t4,
    }
    const btEntries: string[] = new Array<string>(totalSlots).fill('')
    starts.forEach((s, si) => {
      const e = si + 1 < starts.length ? starts[si + 1]! : info.ins.length
      const body = emitBlock(info.ins, s, e, base)
      btEntries[positions[si]! - 1] = `function(${names.R},${names.tp},${names.U},${names.K},${names.BT},${names.va},${names.vac},${names.np},${names.op}) ${body} end`
    })
    for (let d = 0; d < decoyCount; d++) {
      const pos = positions[starts.length + d]!
      const dt = freshName(rng, used)
      btEntries[pos - 1] = `function(${names.R},${names.tp},${names.U},${names.K},${names.BT},${names.va},${names.vac},${names.np},${names.op}) local ${dt}=${names.R}[1];${names.R}[2]=${dt};return end`
    }
    const kEntries: string[] = []
    info.kSlot.forEach((slot, origIdx) => { kEntries[slot] = emitConstant(c.K[origIdx] ?? null, constantRng(seed, `vm4k${oi}`, origIdx), names.sd) })
    const shuffledK = kEntries.map((_, pos) => c.K[info.kSlot.findIndex(v => v === pos)] ?? null)
    const udescs = (c.upvalues ?? []).map(u => u[0] === 1 ? `{${tagOpen},${u[1]! + 1}}` : `{${tagClosed},${u[1]! + 1}}`)
    const mr = emitNumber(Math.max(0, c.maxRegs), constantRng(seed, `vm4mr${oi}`, 0))
    lines.push(`${names.PR}[${info.regId}]={[${slotK}]={${kEntries.join(',')}},[${slotUD}]={${udescs.join(',')}},[${slotBT}]={${btEntries.join(',')}},[${slotMR}]=${mr},[${slotNP}]=${c.nParams},[${slotE}]=${entryPos}}`)
    const expected = hashK(shuffledK, hashInit)
    lines.push(`if ${khName}(${names.PR}[${info.regId}][${slotK}],${c.K.length})~=${emitNumber(expected, constantRng(seed, `vm4kh${oi}`, 0))} then error(${emitConstant('integrity check failed', constantRng(seed, `vm4msg${oi}`, 0), names.sd)},0) end`)
  }
  lines.push('return ' + names.run + '(' + names.PR + '[' + infos[0]!.regId + '],{},...)')
  return lines.join('\n')
}

export function nestedVM4(chunk: RegBytecodeChunk, seed = 0x9e3779b9, innerSeed = 0x85ebca6b, token = 0x9e3779b9, innerLevel: VM4Level = 'max'): string {
  if ((seed >>> 0) === (innerSeed >>> 0)) throw new Error('nested VM requires distinct outer/inner seeds')
  const tokenRng = makeRng(((token >>> 0) ^ 0x51ab) >>> 0)
  const outerToken = token >>> 0
  const hi = outerToken >>> 16
  const lo = outerToken & 0xffff
  const tk1 = emitNumber(hi, tokenRng.fork('tk1'))
  const tk2 = emitNumber(lo, tokenRng.fork('tk2'))
  const tk3 = emitNumber(hi, tokenRng.fork('tk3'))
  const tk4 = emitNumber(lo, tokenRng.fork('tk4'))
  const innerSource = generateVM4(chunk, { level: innerLevel, seed: innerSeed >>> 0 })
  return [`local _tk1=${tk1}`, `local _tk2=${tk2}`, `if _tk1*65536+_tk2~=${tk3}*65536+${tk4} then return end`, innerSource].join('\n')
}
