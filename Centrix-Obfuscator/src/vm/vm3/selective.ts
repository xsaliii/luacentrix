import type { Expression, LastStatement, Statement } from '../../ast/types.js'

function isNode(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function scan(value: unknown, score: { count: number }): void {
  if (Array.isArray(value)) {
    for (const item of value) scan(item, score)
    return
  }
  if (!isNode(value)) return
  const type = value.type as string | undefined
  if (type === 'ForNumericStatement' || type === 'WhileStatement' || type === 'RepeatStatement') score.count += 6
  if (type === 'CallExpression' || type === 'MethodCallExpression') {
    const callee = value.callee as Expression | undefined
    if (callee?.type === 'MemberExpression') {
      const object = callee.object
      const property = callee.property
      if (object.type === 'Identifier' && (object.name === 'buffer' || object.name === 'math')) score.count += 3
      if (property === 'yield') score.count += 3
    }
  }
  if (type === 'BinaryExpression' && ['+', '-', '*', '/', '%'].includes(String(value.operator))) score.count += 1
  for (const [key, child] of Object.entries(value)) {
    if (key === 'loc' || key === 'type') continue
    scan(child, score)
  }
}

export function isHotBody(body: (Statement | LastStatement)[]): boolean {
  const score = { count: 0 }
  scan(body, score)
  return score.count >= 12
}
