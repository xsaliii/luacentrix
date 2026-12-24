import type { Chunk, Expression, ForNumericStatement, LocalFunctionStatement } from '../ast/types.js'

const operators = new Set(['+', '-', '*', '/', '//', '%', '^'])

function numericBody(expr: Expression, params: Set<string>): boolean {
  switch (expr.type) {
    case 'NumberLiteral': return true
    case 'Identifier': return params.has(expr.name)
    case 'ParenExpression': return numericBody(expr.expression, params)
    case 'UnaryExpression': return expr.operator === '-' && numericBody(expr.argument, params)
    case 'BinaryExpression': return operators.has(expr.operator) && numericBody(expr.left, params) && numericBody(expr.right, params)
    default: return false
  }
}

function replaceParams(expr: Expression, args: Map<string, Expression>): Expression {
  switch (expr.type) {
    case 'Identifier': return args.get(expr.name) ?? expr
    case 'ParenExpression': return { ...expr, expression: replaceParams(expr.expression, args) }
    case 'UnaryExpression': return { ...expr, argument: replaceParams(expr.argument, args) }
    case 'BinaryExpression': return { ...expr, left: replaceParams(expr.left, args), right: replaceParams(expr.right, args) }
    default: return expr
  }
}

function bindingIsDirectOnly(root: Chunk, declaration: LocalFunctionStatement): boolean {
  const name = declaration.name
  function visit(value: unknown, parent?: Record<string, unknown>, key?: string): boolean {
    if (!value || typeof value !== 'object') return true
    if (Array.isArray(value)) return value.every(item => visit(item))
    const node = value as Record<string, unknown>
    if (value === declaration) return true
    if (node.type === 'Identifier' && node.name === name && !(parent?.type === 'CallExpression' && key === 'callee')) return false
    if (node.name === name && node.type !== 'Identifier') return false
    if (Array.isArray(node.vars) && node.vars.some(v => typeof v === 'object' && v !== null && (v as { name?: string }).name === name)) return false
    return Object.entries(node).every(([k, v]) => k === 'loc' || visit(v, node, k))
  }
  return visit(root)
}

function inlineLoop(loop: ForNumericStatement, leaves: Map<string, LocalFunctionStatement>): ForNumericStatement {
  const index = loop.var.name
  const safeArg = (expr: Expression): boolean => expr.type === 'NumberLiteral' || (expr.type === 'Identifier' && expr.name === index)
  const safeExpr = (expr: Expression): boolean => {
    if (expr.type === 'Identifier' || expr.type === 'NumberLiteral') return true
    if (expr.type === 'ParenExpression') return safeExpr(expr.expression)
    if (expr.type === 'UnaryExpression') return expr.operator === '-' && safeExpr(expr.argument)
    if (expr.type === 'BinaryExpression') return operators.has(expr.operator) && safeExpr(expr.left) && safeExpr(expr.right)
    if (expr.type !== 'CallExpression' || expr.callee.type !== 'Identifier') return false
    const leaf = leaves.get(expr.callee.name)
    return !!leaf && expr.args.length === leaf.params.length && expr.args.every(safeArg)
  }
  const safeStatement = (stmt: ForNumericStatement['body'][number]): boolean => {
    if (stmt.type === 'AssignmentStatement') return stmt.vars.every(v => v.type === 'Identifier' && v.name !== index) && stmt.values.every(safeExpr)
    if (stmt.type === 'CompoundAssignmentStatement') return stmt.var.type === 'Identifier' && stmt.var.name !== index && safeExpr(stmt.value)
    return false
  }
  if (!loop.body.every(safeStatement)) return loop
  let changed = false
  const rewrite = (expr: Expression): Expression => {
    if (expr.type === 'CallExpression' && expr.callee.type === 'Identifier') {
      const leaf = leaves.get(expr.callee.name)
      const ret = leaf?.body[0]
      if (leaf && ret?.type === 'ReturnStatement' && ret.values?.[0]) {
        changed = true
        const args = new Map(leaf.params.map((p, i) => [p.name, expr.args[i]!] as const))
        return { type: 'ParenExpression', loc: expr.loc, expression: replaceParams(ret.values[0], args) }
      }
      return expr
    }
    if (expr.type === 'ParenExpression') return { ...expr, expression: rewrite(expr.expression) }
    if (expr.type === 'UnaryExpression') return { ...expr, argument: rewrite(expr.argument) }
    if (expr.type === 'BinaryExpression') return { ...expr, left: rewrite(expr.left), right: rewrite(expr.right) }
    return expr
  }
  const body = loop.body.map(stmt => stmt.type === 'AssignmentStatement' ? { ...stmt, values: stmt.values.map(rewrite) } : stmt.type === 'CompoundAssignmentStatement' ? { ...stmt, value: rewrite(stmt.value) } : stmt)
  return changed ? { ...loop, body } : loop
}

export function inlineNumericLeaves(root: Chunk): Chunk {
  const leaves = new Map<string, LocalFunctionStatement>()
  const body = root.body.map(stmt => {
    if (stmt.type === 'LocalFunctionStatement' && stmt.params.every(p => !p.variadic) && new Set(stmt.params.map(p => p.name)).size === stmt.params.length) {
      const ret = stmt.body[0]
      if (stmt.body.length === 1 && ret?.type === 'ReturnStatement' && ret.values?.length === 1 && numericBody(ret.values[0]!, new Set(stmt.params.map(p => p.name))) && bindingIsDirectOnly(root, stmt)) leaves.set(stmt.name, stmt)
    }
    return stmt.type === 'ForNumericStatement' ? inlineLoop(stmt, leaves) : stmt
  })
  return body.some((stmt, index) => stmt !== root.body[index]) ? { ...root, body } : root
}
