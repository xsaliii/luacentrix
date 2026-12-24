import type { Chunk, Statement, Expression, LastStatement } from '../ast/types.js'
import type { SourceLocation } from '../tokens.js'
import { createRng } from './util.js'

interface Ctx { rng: () => number; seed: number; rate: number; id: number }

function num(value: number, loc: SourceLocation): Expression {
  return { type: 'NumberLiteral', value: String(value >>> 0), loc }
}

function ident(name: string, loc: SourceLocation): Expression {
  return { type: 'Identifier', name, loc }
}

function bin(operator: string, left: Expression, right: Expression, loc: SourceLocation): Expression {
  return { type: 'BinaryExpression', operator, left, right, loc }
}

function opaqueTrue(loc: SourceLocation, rng: () => number): Expression {
  const a = 2 + Math.floor(rng() * 97)
  const b = 1 + Math.floor(rng() * 97)
  const v = Math.floor(rng() * 4)
  if (v === 0) return bin('==', bin('%', bin('*', num(a, loc), bin('+', num(a, loc), num(1, loc), loc), loc), num(2, loc), loc), num(0, loc), loc)
  if (v === 1) return bin('==', bin('-', bin('+', num(a, loc), num(b, loc), loc), num(a, loc), loc), num(b, loc), loc)
  if (v === 2) return bin('>=', bin('+', bin('*', num(a, loc), num(a, loc), loc), num(1, loc), loc), num(1, loc), loc)
  return bin('==', bin('%', bin('+', bin('*', num(a, loc), num(a, loc), loc), num(a, loc), loc), num(2, loc), loc), num(0, loc), loc)
}

function deadStmt(loc: SourceLocation, ctx: Ctx): Statement {
  const name = `_dc${(ctx.seed >>> 0).toString(36)}_${(ctx.id++).toString(36)}`
  const v = Math.floor(ctx.rng() * 3)
  if (v === 0) {
    return {
      type: 'LocalStatement',
      vars: [{ name, type: undefined }],
      values: [bin('+', num(Math.floor(ctx.rng() * 100), loc), num(Math.floor(ctx.rng() * 100), loc), loc)],
      loc,
    }
  }
  if (v === 1) {
    return {
      type: 'IfStatement',
      condition: opaqueTrue(loc, ctx.rng),
      thenBody: [{ type: 'LocalStatement', vars: [{ name, type: undefined }], values: [num(Math.floor(ctx.rng() * 255), loc)], loc }],
      elseifClauses: [],
      elseBody: [{ type: 'LocalStatement', vars: [{ name, type: undefined }], values: [num(0, loc)], loc }],
      loc,
    }
  }
  return {
    type: 'DoStatement',
    body: [{ type: 'LocalStatement', vars: [{ name, type: undefined }], values: [ident('nil', loc)], loc }],
    loc,
  }
}

function shouldInject(ctx: Ctx): boolean { return ctx.rng() < ctx.rate }

function isTerminal(stmt: Statement | LastStatement): boolean {
  return stmt.type === 'ReturnStatement' || stmt.type === 'BreakStatement' || stmt.type === 'ContinueStatement'
}

function transformBody(body: (Statement | LastStatement)[], ctx: Ctx, loc: SourceLocation): (Statement | LastStatement)[] {
  const out: (Statement | LastStatement)[] = []
  for (const stmt of body) {
    if (isTerminal(stmt)) {
      out.push(transformStatement(stmt, ctx, loc))
      return out
    }
    if (shouldInject(ctx)) out.push(deadStmt(loc, ctx))
    out.push(transformStatement(stmt, ctx, loc))
  }
  if (shouldInject(ctx) && out.length > 0 && !isTerminal(out[out.length - 1]!)) out.push(deadStmt(loc, ctx))
  return out
}

function transformStatement(stmt: Statement | LastStatement, ctx: Ctx, loc: SourceLocation): Statement | LastStatement {
  switch (stmt.type) {
    case 'IfStatement':
      return {
        ...stmt,
        thenBody: transformBody(stmt.thenBody, ctx, loc),
        elseifClauses: stmt.elseifClauses?.map(c => ({ ...c, body: transformBody(c.body, ctx, loc) })),
        elseBody: stmt.elseBody ? transformBody(stmt.elseBody, ctx, loc) : undefined,
      }
    case 'WhileStatement':
    case 'RepeatStatement':
    case 'DoStatement':
      return { ...stmt, body: transformBody(stmt.body, ctx, loc) } as Statement
    case 'ForNumericStatement':
    case 'ForInStatement':
      return { ...stmt, body: transformBody(stmt.body, ctx, loc) } as Statement
    case 'LocalFunctionStatement':
    case 'FunctionStatement':
      return { ...stmt, body: transformBody(stmt.body, ctx, loc) } as Statement
    default:
      return stmt
  }
}

export interface DeadCodeOptions { seed?: number; enabled?: boolean; rate?: number }

export function injectDeadCode(ast: Chunk, options: DeadCodeOptions = {}): Chunk {
  if (options.enabled === false) return ast
  const loc = ast.body[0]?.loc ?? { start: { line: 1, column: 1, offset: 0 }, end: { line: 1, column: 1, offset: 0 } }
  const seed = (options.seed ?? 0) >>> 0
  const ctx: Ctx = { rng: createRng(seed), seed, rate: options.rate ?? 0.15, id: 0 }
  return { ...ast, body: transformBody(ast.body, ctx, loc) }
}
