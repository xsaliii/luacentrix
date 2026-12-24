import type { Chunk, Expression, LastStatement, Statement } from "../ast/types.js";

type Ctx = { name: string; used: boolean };

function interpName(seed: number): string {
  let h = (seed ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return `__lc_ts_${h.toString(36)}`;
}

function stringLiteral(value: string, exp: Expression): Expression {
  return { type: "StringLiteral", value, loc: exp.loc };
}

function tostringCall(value: Expression, ctx: Ctx): Expression {
  ctx.used = true;
  return {
    type: "CallExpression",
    callee: { type: "Identifier", name: ctx.name, loc: value.loc },
    args: [value],
    loc: value.loc,
  };
}

function desugarExpression(exp: Expression, ctx: Ctx): Expression {
  switch (exp.type) {
    case "StringInterpolation": {
      const parts = exp.parts.map(part => typeof part === "string" ? stringLiteral(part, exp) : tostringCall(desugarExpression(part, ctx), ctx));
      if (parts.length === 0) return stringLiteral("", exp);
      let out = parts[0]!;
      for (let i = 1; i < parts.length; i++) {
        out = { type: "BinaryExpression", operator: "..", left: out, right: parts[i]!, loc: exp.loc };
      }
      return out;
    }
    case "BinaryExpression":
      return { ...exp, left: desugarExpression(exp.left, ctx), right: desugarExpression(exp.right, ctx) };
    case "UnaryExpression":
      return { ...exp, argument: desugarExpression(exp.argument, ctx) };
    case "CallExpression":
      return { ...exp, callee: desugarExpression(exp.callee, ctx), args: exp.args.map(arg => desugarExpression(arg, ctx)) };
    case "MethodCallExpression":
      return { ...exp, object: desugarExpression(exp.object, ctx), args: exp.args.map(arg => desugarExpression(arg, ctx)) };
    case "IndexExpression":
      return { ...exp, object: desugarExpression(exp.object, ctx), index: desugarExpression(exp.index, ctx) };
    case "MemberExpression":
      return { ...exp, object: desugarExpression(exp.object, ctx) };
    case "TableConstructor":
      return {
        ...exp,
        fields: exp.fields.map(field => {
          if (field.kind === "index") return { ...field, index: desugarExpression(field.index, ctx), value: desugarExpression(field.value, ctx) };
          return { ...field, value: desugarExpression(field.value, ctx) };
        }),
      };
    case "FunctionExpression":
      return { ...exp, body: exp.body.map(stmt => desugarStatement(stmt, ctx)) };
    case "ParenExpression":
      return { ...exp, expression: desugarExpression(exp.expression, ctx) };
    case "TypeAssertion":
      return { ...exp, expression: desugarExpression(exp.expression, ctx) };
    case "IfElseExpression":
      return {
        ...exp,
        condition: desugarExpression(exp.condition, ctx),
        thenExp: desugarExpression(exp.thenExp, ctx),
        elseifClauses: exp.elseifClauses?.map(clause => ({ ...clause, condition: desugarExpression(clause.condition, ctx), value: desugarExpression(clause.value, ctx) })),
        elseExp: desugarExpression(exp.elseExp, ctx),
      };
    default:
      return exp;
  }
}

function desugarStatement(stmt: Statement | LastStatement, ctx: Ctx): Statement | LastStatement {
  switch (stmt.type) {
    case "LocalStatement":
      return { ...stmt, values: stmt.values?.map(value => desugarExpression(value, ctx)) };
    case "AssignmentStatement":
      return {
        ...stmt,
        vars: stmt.vars.map(v => {
          if (v.type === "Identifier") return v;
          if (v.type === "IndexExpression") return { ...v, object: desugarExpression(v.object, ctx), index: desugarExpression(v.index, ctx) };
          return { ...v, object: desugarExpression(v.object, ctx) };
        }),
        values: stmt.values.map(value => desugarExpression(value, ctx)),
      };
    case "CompoundAssignmentStatement":
      return {
        ...stmt,
        var: stmt.var.type === "Identifier" ? stmt.var : {
          ...stmt.var,
          object: desugarExpression(stmt.var.object, ctx),
          ...(stmt.var.type === "IndexExpression" && { index: desugarExpression(stmt.var.index, ctx) }),
        },
        value: desugarExpression(stmt.value, ctx),
      };
    case "FunctionCallStatement":
      return { ...stmt, call: desugarExpression(stmt.call, ctx) as typeof stmt.call };
    case "ReturnStatement":
      return { ...stmt, values: stmt.values?.map(value => desugarExpression(value, ctx)) };
    case "IfStatement":
      return {
        ...stmt,
        condition: desugarExpression(stmt.condition, ctx),
        thenBody: stmt.thenBody.map(item => desugarStatement(item, ctx)),
        elseifClauses: stmt.elseifClauses?.map(clause => ({ ...clause, condition: desugarExpression(clause.condition, ctx), body: clause.body.map(item => desugarStatement(item, ctx)) })),
        elseBody: stmt.elseBody?.map(item => desugarStatement(item, ctx)),
      };
    case "ForNumericStatement":
      return {
        ...stmt,
        start: desugarExpression(stmt.start, ctx),
        end: desugarExpression(stmt.end, ctx),
        step: stmt.step ? desugarExpression(stmt.step, ctx) : undefined,
        body: stmt.body.map(item => desugarStatement(item, ctx)),
      };
    case "ForInStatement":
      return { ...stmt, iter: stmt.iter.map(item => desugarExpression(item, ctx)), body: stmt.body.map(item => desugarStatement(item, ctx)) };
    case "WhileStatement":
      return { ...stmt, condition: desugarExpression(stmt.condition, ctx), body: stmt.body.map(item => desugarStatement(item, ctx)) };
    case "RepeatStatement":
      return { ...stmt, body: stmt.body.map(item => desugarStatement(item, ctx)), condition: desugarExpression(stmt.condition, ctx) };
    case "DoStatement":
      return { ...stmt, body: stmt.body.map(item => desugarStatement(item, ctx)) };
    case "LocalFunctionStatement":
    case "FunctionStatement":
      return { ...stmt, body: stmt.body.map(item => desugarStatement(item, ctx)) };
    default:
      return stmt;
  }
}

export function desugarStringInterpolation(ast: Chunk, seed = 0): Chunk {
  const ctx: Ctx = { name: interpName(seed), used: false };
  const body = ast.body.map(stmt => desugarStatement(stmt, ctx));
  if (!ctx.used) return ast;
  const hoist: Statement = {
    type: "LocalStatement",
    vars: [{ name: ctx.name }],
    values: [{ type: "Identifier", name: "tostring", loc: ast.loc }],
    loc: ast.loc,
  };
  return { ...ast, body: [hoist, ...body] };
}
