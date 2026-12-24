import type { Chunk, Statement, LastStatement, Expression } from '../ast/types.js'

function isLiteral(exp: Expression): boolean {
  return exp.type === 'NumberLiteral' || exp.type === 'StringLiteral' || exp.type === 'BooleanLiteral' || exp.type === 'NilLiteral'
}

function pack(body: (Statement | LastStatement)[]): (Statement | LastStatement)[] {
  const out: (Statement | LastStatement)[] = []
  for (const stmt of body) {
    if (stmt.type === 'LocalStatement' && stmt.vars.length === 1 && stmt.values?.length === 1 && isLiteral(stmt.values[0]!) && out.length) {
      const prev = out[out.length - 1]!
      if (prev.type === 'LocalStatement' && prev.vars.length === 1 && prev.values?.length === 1 && isLiteral(prev.values[0]!)) {
        out[out.length - 1] = {
          ...prev,
          vars: [...prev.vars, ...stmt.vars],
          values: [...prev.values!, ...stmt.values!],
        }
        continue
      }
    }
    if ('body' in stmt && Array.isArray((stmt as { body?: unknown }).body)) {
      const key = 'body' as const
      out.push({ ...stmt, [key]: pack((stmt as { body: (Statement | LastStatement)[] }).body) } as Statement)
      continue
    }
    if (stmt.type === 'IfStatement') {
      out.push({
        ...stmt,
        thenBody: pack(stmt.thenBody),
        elseifClauses: stmt.elseifClauses?.map(c => ({ ...c, body: pack(c.body) })),
        elseBody: stmt.elseBody ? pack(stmt.elseBody) : undefined,
      })
      continue
    }
    out.push(stmt)
  }
  return out
}

export function packStatements(ast: Chunk): Chunk {
  return { ...ast, body: pack(ast.body) }
}
