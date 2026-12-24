import { lex } from '../lexer/Lexer.js'
import { parseWithErrors } from '../parser/Parser.js'
import { decodeNumericLiteral } from '../vm/numeric-literal.js'
import { deriveParams, type BuildParams } from '../vm/params.js'
import type { Chunk, Statement, LastStatement, Expression, CallExpression, TableField } from '../ast/types.js'
import type { SourceLocation } from '../tokens.js'

export interface NumberEncoderOptions { seed: number; enabled?: boolean; params?: BuildParams }

function decodeValue(raw: string): number { return decodeNumericLiteral(raw) }

function streamKey(p: BuildParams, nonce: number, i: number): number {
  let s = (nonce + p.numericSalt) >>> 0
  s = (Math.imul(s, p.shiftMul) + p.addend + i) >>> 0
  return ((s >>> p.rotation) ^ s ^ (s >>> 16)) & 0xFF
}

function encodeBytes(value: number, p: BuildParams, index: number): number[] {
  const buf = new ArrayBuffer(8)
  new DataView(buf).setFloat64(0, value, true)
  const bytes = Array.from(new Uint8Array(buf))
  const nonce = (Math.imul(index + 1, p.addend) ^ p.seed) >>> 0
  const out = new Array<number>(8)
  for (let i = 0; i < 8; i++) out[p.numericPerm[i]!] = (bytes[i]! ^ streamKey(p, nonce, i)) & 0xFF
  return out
}

function prelude(p: BuildParams): string {
  const fnVar = `_${p.numericDecoderPrefix}f`
  const permVar = `_${p.numericDecoderPrefix}perm`
  const perm = `{${p.numericPerm.map(i => i + 1).join(',')}}`
  return `local ${permVar}=${perm};local ${fnVar}=function(t,nonce) local s={} for i=1,8 do local st=bit32.band(nonce+${p.numericSalt},0xFFFFFFFF);st=bit32.band(bit32.bxor(st*${p.shiftMul},0),0xFFFFFFFF);st=bit32.band(st+${p.addend}+(i-1),0xFFFFFFFF);local k=bit32.band(bit32.bxor(bit32.rshift(st,${p.rotation}),st,bit32.rshift(st,16)),0xFF);s[i]=bit32.bxor(t[${permVar}[i]],k) end local lo=s[1]+s[2]*256+s[3]*65536+s[4]*16777216;local hi=s[5]+s[6]*256+s[7]*65536+s[8]*16777216;local sg=hi>=2147483648 and -1 or 1;local e=math.floor(hi/1048576)%2048;local m=hi%1048576*4294967296+lo;if e==2047 then return sg*(1/0) end;if e==0 then return sg*m*2^-1074 end;return sg*(m+4503599627370496)*2^(e-1075) end;`
}

function fnName(p: BuildParams): string { return `_${p.numericDecoderPrefix}f` }

export function encodeNumbersInSource(source: string, seed: number, params?: BuildParams): string {
  const p = params ?? deriveParams(seed)
  const { tokens } = lex(source)
  let depth = 0
  const skip = new Set<number>()
  for (const t of tokens) {
    if (t.type === 'Punctuator' && ((t as any).value === '{' || (t as any).value === '(')) depth++
    else if (t.type === 'Punctuator' && ((t as any).value === '}' || (t as any).value === ')')) depth--
    else if (t.type === 'Number' && depth > 0) skip.add(t.loc.start.offset)
  }
  const numbers = tokens.filter(t => t.type === 'Number' && !skip.has(t.loc.start.offset))
  if (!numbers.length) return source
  const vars: string[] = numbers.map((_, index) => `_${p.numericDecoderPrefix}v${index.toString(36)}`)
  const parts: string[] = []
  let cursor = 0
  numbers.forEach((token, index) => {
    const start = token.loc.start.offset
    const end = token.loc.end.offset
    parts.push(source.slice(cursor, start))
    parts.push(vars[index]!)
    cursor = end
  })
  parts.push(source.slice(cursor))
  const decls = numbers.map((token, index) => {
    const value = decodeValue(source.slice(token.loc.start.offset, token.loc.end.offset))
    const bytes = encodeBytes(value, p, index)
    const nonce = (Math.imul(index + 1, p.addend) ^ p.seed) >>> 0
    return `local ${vars[index]}=${fnName(p)}({${bytes.join(',')}},${nonce})`
  }).join(';')
  return `${prelude(p)}${decls};${parts.join('')}`
}

function makeLoc(ast: Chunk): SourceLocation {
  return ast.body[0]?.loc ?? { start: { line: 1, column: 1, offset: 0 }, end: { line: 1, column: 1, offset: 0 } }
}

function parsePrelude(source: string, loc: SourceLocation): (Statement | LastStatement)[] {
  const { tokens } = lex(source)
  const parsed = parseWithErrors(tokens)
  return parsed.ast.body.map(s => ({ ...s, loc })) as (Statement | LastStatement)[]
}

function makeDecodeCall(bytes: number[], nonce: number, loc: SourceLocation, name: string): CallExpression {
  const fields: TableField[] = bytes.map(b => ({ kind: 'value' as const, value: { type: 'NumberLiteral', value: String(b), loc } }))
  return {
    type: 'CallExpression',
    callee: { type: 'Identifier', name, loc },
    args: [
      { type: 'TableConstructor', fields, loc },
      { type: 'NumberLiteral', value: String(nonce), loc },
    ],
    loc,
  }
}

type NumCtx = { p: BuildParams; index: number; name: string; hoist: Map<string, string> }

function transformExpression(exp: Expression, ctx: NumCtx): Expression {
  if (exp.type === 'NumberLiteral') {
    const raw = exp.value
    const n = decodeValue(raw)
    if (!Number.isFinite(n)) return exp
    const key = raw
    if (ctx.hoist.has(key)) return { type: 'Identifier', name: ctx.hoist.get(key)!, loc: exp.loc } as Expression
    const idx = ctx.index++
    const bytes = encodeBytes(n, ctx.p, idx)
    const nonce = (Math.imul(idx + 1, ctx.p.addend) ^ ctx.p.seed) >>> 0
    return makeDecodeCall(bytes, nonce, exp.loc, ctx.name) as Expression
  }
  if (exp.type === 'BinaryExpression') return { ...exp, left: transformExpression(exp.left, ctx), right: transformExpression(exp.right, ctx) }
  if (exp.type === 'UnaryExpression') return { ...exp, argument: transformExpression(exp.argument, ctx) }
  if (exp.type === 'CallExpression') return { ...exp, callee: transformExpression(exp.callee, ctx), args: exp.args.map(a => transformExpression(a, ctx)) }
  if (exp.type === 'MethodCallExpression') return { ...exp, object: transformExpression(exp.object, ctx), args: exp.args.map(a => transformExpression(a, ctx)) }
  if (exp.type === 'IndexExpression') return { ...exp, object: transformExpression(exp.object, ctx), index: transformExpression(exp.index, ctx) }
  if (exp.type === 'MemberExpression') return { ...exp, object: transformExpression(exp.object, ctx) }
  if (exp.type === 'TableConstructor') {
    return {
      ...exp,
      fields: exp.fields.map(f => {
        if (f.kind === 'index') return { ...f, index: transformExpression(f.index, ctx), value: transformExpression(f.value, ctx) }
        return { ...f, value: transformExpression(f.value, ctx) }
      }),
    }
  }
  if (exp.type === 'FunctionExpression') return { ...exp, body: exp.body.map(s => transformStatement(s, ctx)) }
  if (exp.type === 'ParenExpression') return { ...exp, expression: transformExpression(exp.expression, ctx) }
  if (exp.type === 'TypeAssertion') return { ...exp, expression: transformExpression(exp.expression, ctx) }
  if (exp.type === 'IfElseExpression') return {
    ...exp,
    condition: transformExpression(exp.condition, ctx),
    thenExp: transformExpression(exp.thenExp, ctx),
    elseifClauses: exp.elseifClauses?.map(c => ({ ...c, condition: transformExpression(c.condition, ctx), value: transformExpression(c.value, ctx) })),
    elseExp: transformExpression(exp.elseExp, ctx),
  }
  if (exp.type === 'StringInterpolation') return { ...exp, parts: exp.parts.map(p => typeof p === 'string' ? p : transformExpression(p, ctx)) }
  return exp
}

function transformStatement(stmt: Statement | import('../ast/types.js').LastStatement, ctx: NumCtx): Statement | import('../ast/types.js').LastStatement {
  switch (stmt.type) {
    case 'LocalStatement':
      return { ...stmt, values: stmt.values?.map(e => transformExpression(e, ctx)) }
    case 'AssignmentStatement':
      return {
        ...stmt,
        vars: stmt.vars.map(v => {
          if (v.type === 'Identifier') return v
          if (v.type === 'IndexExpression') return { ...v, object: transformExpression(v.object, ctx), index: transformExpression(v.index, ctx) }
          return { ...v, object: transformExpression(v.object, ctx) }
        }),
        values: stmt.values.map(e => transformExpression(e, ctx)),
      }
    case 'CompoundAssignmentStatement':
      return {
        ...stmt,
        var: stmt.var.type === 'Identifier' ? stmt.var : {
          ...stmt.var,
          object: transformExpression(stmt.var.object, ctx),
          ...(stmt.var.type === 'IndexExpression' && { index: transformExpression(stmt.var.index, ctx) }),
        },
        value: transformExpression(stmt.value, ctx),
      }
    case 'FunctionCallStatement':
      return { ...stmt, call: transformExpression(stmt.call, ctx) as CallExpression }
    case 'ReturnStatement':
      return { ...stmt, values: stmt.values?.map(e => transformExpression(e, ctx)) }
    case 'IfStatement':
      return {
        ...stmt,
        condition: transformExpression(stmt.condition, ctx),
        thenBody: stmt.thenBody.map(s => transformStatement(s, ctx)),
        elseifClauses: stmt.elseifClauses?.map(c => ({ ...c, condition: transformExpression(c.condition, ctx), body: c.body.map(s => transformStatement(s, ctx)) })),
        elseBody: stmt.elseBody?.map(s => transformStatement(s, ctx)),
      }
    case 'ForNumericStatement':
      return { ...stmt, start: transformExpression(stmt.start, ctx), end: transformExpression(stmt.end, ctx), step: stmt.step ? transformExpression(stmt.step, ctx) : undefined, body: stmt.body.map(s => transformStatement(s, ctx)) }
    case 'ForInStatement':
      return { ...stmt, iter: stmt.iter.map(e => transformExpression(e, ctx)), body: stmt.body.map(s => transformStatement(s, ctx)) }
    case 'WhileStatement':
      return { ...stmt, condition: transformExpression(stmt.condition, ctx), body: stmt.body.map(s => transformStatement(s, ctx)) }
    case 'RepeatStatement':
      return { ...stmt, body: stmt.body.map(s => transformStatement(s, ctx)), condition: transformExpression(stmt.condition, ctx) }
    case 'DoStatement':
      return { ...stmt, body: stmt.body.map(s => transformStatement(s, ctx)) }
    case 'LocalFunctionStatement':
    case 'FunctionStatement':
      return { ...stmt, body: stmt.body.map(s => transformStatement(s, ctx)) } as Statement
    default:
      return stmt
  }
}

export function encodeNumbers(ast: Chunk, options: NumberEncoderOptions): Chunk {
  if (options.enabled === false) return ast
  const p = options.params ?? deriveParams(options.seed)
  const loc = makeLoc(ast)
  const name = fnName(p)
  const decoder = parsePrelude(prelude(p), loc)
  const ctx: NumCtx = { p, index: 0, name, hoist: new Map() }
  const body = ast.body.map(s => transformStatement(s, ctx))
  if (ctx.index === 0) return ast
  return { ...ast, body: [...decoder, ...body] }
}
