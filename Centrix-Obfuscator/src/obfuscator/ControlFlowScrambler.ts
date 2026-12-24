import type {
  Chunk,
  Statement,
  LastStatement,
  Expression,
  BinaryExpression,
  IfStatement,
} from "../ast/types.js";
import type { SourceLocation } from "../tokens.js";
import { createRng } from "./util.js";

function num(value: number, loc: SourceLocation): Expression {
  return { type: "NumberLiteral", value: String(value >>> 0), loc };
}

function bin(operator: string, left: Expression, right: Expression, loc: SourceLocation): BinaryExpression {
  return { type: "BinaryExpression", operator, left, right, loc };
}

function makeOpaquePredicate(seed: number, loc: SourceLocation): Expression {
  const r = createRng(seed >>> 0);
  const a = 3 + Math.floor(r() * 65521);
  const b = 1 + Math.floor(r() * 65521);
  const c = 2 + Math.floor(r() * 251);
  const variant = Math.floor(r() * 4);
  const x = num(a, loc);
  const y = num(b, loc);
  const z = num(c, loc);
  if (variant === 0) {
    return bin("==", bin("%", bin("+", bin("*", x, x, loc), bin("*", x, z, loc), loc), z, loc), bin("%", bin("*", x, x, loc), z, loc), loc);
  }
  if (variant === 1) {
    return bin("==", bin("-", bin("+", x, y, loc), x, loc), y, loc);
  }
  if (variant === 2) {
    return bin(">=", bin("+", bin("*", bin("%", x, z, loc), bin("%", x, z, loc), loc), num(0, loc), loc), num(0, loc), loc);
  }
  return bin("==", bin("%", bin("*", bin("+", x, num(1, loc), loc), x, loc), num(2, loc), loc), num(0, loc), loc);
}

function and(left: Expression, right: Expression, loc: SourceLocation): BinaryExpression {
  return { type: "BinaryExpression", operator: "and", left, right, loc };
}

function negate(condition: Expression, loc: SourceLocation): Expression {
  return {
    type: "UnaryExpression",
    operator: "not",
    argument: { type: "ParenExpression", expression: condition, loc },
    loc,
  };
}

function transformExpression(exp: Expression, seed: { value: number; pass: number }): Expression {
  if (exp.type === "BinaryExpression") {
    return { ...exp, left: transformExpression(exp.left, seed), right: transformExpression(exp.right, seed) };
  }
  if (exp.type === "UnaryExpression") {
    return { ...exp, argument: transformExpression(exp.argument, seed) };
  }
  if (exp.type === "CallExpression") {
    return { ...exp, callee: transformExpression(exp.callee, seed), args: exp.args.map(a => transformExpression(a, seed)) };
  }
  if (exp.type === "MethodCallExpression") {
    return { ...exp, object: transformExpression(exp.object, seed), args: exp.args.map(a => transformExpression(a, seed)) };
  }
  if (exp.type === "IndexExpression") {
    return { ...exp, object: transformExpression(exp.object, seed), index: transformExpression(exp.index, seed) };
  }
  if (exp.type === "MemberExpression") {
    return { ...exp, object: transformExpression(exp.object, seed) };
  }
  if (exp.type === "TableConstructor") {
    return {
      ...exp,
      fields: exp.fields.map(f => f.kind === "index"
        ? { ...f, index: transformExpression(f.index, seed), value: transformExpression(f.value, seed) }
        : { ...f, value: transformExpression(f.value, seed) }),
    };
  }
  if (exp.type === "FunctionExpression") {
    return { ...exp, body: exp.body.map(s => transformStatement(s, { ...seed, pass: 0 })) };
  }
  if (exp.type === "ParenExpression") {
    return { ...exp, expression: transformExpression(exp.expression, seed) };
  }
  if (exp.type === "TypeAssertion") {
    return { ...exp, expression: transformExpression(exp.expression, seed) };
  }
  if (exp.type === "IfElseExpression") {
    return {
      ...exp,
      condition: transformExpression(exp.condition, seed),
      thenExp: transformExpression(exp.thenExp, seed),
      elseifClauses: exp.elseifClauses?.map(c => ({ ...c, condition: transformExpression(c.condition, seed), value: transformExpression(c.value, seed) })),
      elseExp: transformExpression(exp.elseExp, seed),
    };
  }
  if (exp.type === "StringInterpolation") {
    return { ...exp, parts: exp.parts.map(p => typeof p === "string" ? p : transformExpression(p, seed)) };
  }
  return exp;
}

function transformIf(stmt: IfStatement, seed: { value: number; pass: number }): IfStatement {
  seed.value++;
  const loc = stmt.condition.loc;
  let condition = transformExpression(stmt.condition, seed);
  if (seed.pass === 0) condition = and(makeOpaquePredicate(seed.value, loc), condition, loc);
  let thenBody = stmt.thenBody.map(s => transformStatement(s, seed));
  let elseBody = stmt.elseBody?.map(s => transformStatement(s, seed));
  const elseifClauses = stmt.elseifClauses?.map(c => {
    seed.value++;
    const converted = transformExpression(c.condition, seed);
    return {
      condition: seed.pass === 0 ? and(makeOpaquePredicate(seed.value, c.condition.loc), converted, c.condition.loc) : converted,
      body: c.body.map(s => transformStatement(s, seed)),
    };
  });
  if (seed.pass > 0 && !elseifClauses?.length && ((seed.value ^ (seed.pass * 2654435761)) & 1) === 1) {
    const temp = thenBody;
    thenBody = elseBody ?? [];
    elseBody = temp;
    condition = negate(condition, loc);
  }
  return { ...stmt, condition, thenBody, elseifClauses, elseBody };
}

function transformStatement(stmt: Statement | LastStatement, seed: { value: number; pass: number }): Statement | LastStatement {
  switch (stmt.type) {
    case "IfStatement":
      return transformIf(stmt, seed);
    case "WhileStatement":
      return {
        ...stmt,
        condition: stmt.condition,
        body: stmt.body.map(s => transformStatement(s, { ...seed, pass: 0 })),
      };
    case "RepeatStatement":
      return {
        ...stmt,
        body: stmt.body.map(s => transformStatement(s, { ...seed, pass: 0 })),
        condition: stmt.condition,
      };
    case "LocalStatement":
      return { ...stmt, values: stmt.values?.map(e => transformExpression(e, seed)) };
    case "AssignmentStatement":
      return {
        ...stmt,
        vars: stmt.vars.map(v => {
          if (v.type === "Identifier") return v;
          if (v.type === "IndexExpression") return { ...v, object: transformExpression(v.object, seed), index: transformExpression(v.index, seed) };
          return { ...v, object: transformExpression(v.object, seed) };
        }),
        values: stmt.values.map(e => transformExpression(e, seed)),
      };
    case "CompoundAssignmentStatement":
      return {
        ...stmt,
        var: stmt.var.type === "Identifier" ? stmt.var : {
          ...stmt.var,
          object: transformExpression(stmt.var.object, seed),
          ...(stmt.var.type === "IndexExpression" && { index: transformExpression(stmt.var.index, seed) }),
        },
        value: transformExpression(stmt.value, seed),
      };
    case "FunctionCallStatement":
      return { ...stmt, call: transformExpression(stmt.call, seed) as any };
    case "ReturnStatement":
      return { ...stmt, values: stmt.values?.map(e => transformExpression(e, seed)) };
    case "ForNumericStatement":
      return {
        ...stmt,
        start: stmt.start,
        end: stmt.end,
        step: stmt.step,
        body: stmt.body.map(s => transformStatement(s, { ...seed, pass: 0 })),
      };
    case "ForInStatement":
      return { ...stmt, iter: stmt.iter, body: stmt.body.map(s => transformStatement(s, { ...seed, pass: 0 })) };
    case "LocalFunctionStatement":
    case "FunctionStatement":
    case "TypeFunctionStatement":
    case "ExportTypeFunctionStatement":
      return { ...stmt, body: stmt.body.map(s => transformStatement(s, { ...seed, pass: 0 })) };
    case "DoStatement":
      return { ...stmt, body: stmt.body.map(s => transformStatement(s, seed)) };
    default:
      return stmt;
  }
}

export interface ControlFlowScramblerOptions {
  seed?: number;
  enabled?: boolean;
  pass?: number;
}

export function scrambleControlFlow(ast: Chunk, options: ControlFlowScramblerOptions = {}): Chunk {
  if (options.enabled === false) return ast;
  const seed = { value: options.seed ?? 0, pass: options.pass ?? 0 };
  return { ...ast, body: ast.body.map(s => transformStatement(s, seed)) };
}
