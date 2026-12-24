import type {
  Chunk,
  Statement,
  LastStatement,
  Expression,
  CallExpression,
  TableConstructor,
  TableField,
} from "../ast/types.js";
import type { SourceLocation } from "../tokens.js";

function makeLoc(start: SourceLocation["start"], end: SourceLocation["end"]): SourceLocation {
  return { start, end };
}

function xmur3(str: string): number {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

function derive(seed: number) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const mul = 127 + Math.floor(next() * 128) | 1;
  const addA = 17 + Math.floor(next() * 239);
  const addB = 3 + Math.floor(next() * 253);
  const mod = 256;
  return { mul, addA, addB, mod };
}

function encodeString(str: string, key: number, step: number, d: ReturnType<typeof derive>): number[] {
  const result: number[] = [];
  let st = step;
  for (let i = 0; i < str.length; i++) {
    result.push(((str.charCodeAt(i) + key) % d.mod) ^ (st & 255));
    st = (Math.imul(st, d.mul) + Math.imul(i + 1, d.addA) + key * d.addB) >>> 0;
  }
  return result;
}

function makeDecodeCall(
  bytes: number[],
  key: number,
  step: number,
  loc: SourceLocation,
  decoderName: string
): CallExpression {
  const tableFields: TableField[] = bytes.map((b) => ({
    kind: "value" as const,
    value: {
      type: "NumberLiteral",
      value: String(b),
      loc,
    },
  }));

  const table: TableConstructor = {
    type: "TableConstructor",
    fields: tableFields,
    loc,
  };

  return {
    type: "CallExpression",
    callee: {
      type: "Identifier",
      name: decoderName,
      loc,
    },
    args: [
      table,
      { type: "NumberLiteral", value: String(key), loc },
      { type: "NumberLiteral", value: String(step), loc },
    ],
    loc,
  };
}

function makeDecoderStatements(loc: SourceLocation, decoderName: string, seed: number, d: ReturnType<typeof derive>): Statement[] {
  const cacheName = `_c_${(seed >>> 0).toString(36)}`;

  const cacheStmt: Statement = {
    type: "LocalStatement",
    vars: [{ name: cacheName, type: undefined }],
    values: [{ type: "TableConstructor", fields: [], loc }],
    loc,
  };

  const ifCacheStmt: Statement = {
    type: "IfStatement",
    condition: {
      type: "IndexExpression",
      object: { type: "Identifier", name: cacheName, loc },
      index: { type: "Identifier", name: "t", loc },
      loc,
    },
    thenBody: [
      {
        type: "ReturnStatement",
        values: [
          {
            type: "IndexExpression",
            object: { type: "Identifier", name: cacheName, loc },
            index: { type: "Identifier", name: "t", loc },
            loc,
          },
        ],
        loc,
      },
    ],
    elseifClauses: [],
    loc,
  };

  const sTableStmt: Statement = {
    type: "LocalStatement",
    vars: [{ name: "s", type: undefined }],
    values: [{ type: "TableConstructor", fields: [], loc }],
    loc,
  };

  const forLoopStmt: Statement = {
    type: "ForNumericStatement",
    var: { type: "Identifier", name: "i", loc },
    start: { type: "NumberLiteral", value: "1", loc },
    end: {
      type: "UnaryExpression",
      operator: "#",
      argument: { type: "Identifier", name: "t", loc },
      loc,
    },
    body: [
      {
        type: "AssignmentStatement",
        vars: [
          {
            type: "IndexExpression",
            object: { type: "Identifier", name: "s", loc },
            index: { type: "Identifier", name: "i", loc },
            loc,
          },
        ],
        values: [
          {
            type: "CallExpression",
            callee: {
              type: "MemberExpression",
              object: { type: "Identifier", name: "string", loc },
              property: "char",
              loc,
            },
            args: [
              {
                type: "BinaryExpression",
                operator: "%",
                left: {
                  type: "BinaryExpression",
                  operator: "-",
                  left: {
                    type: "CallExpression",
                    callee: {
                      type: "MemberExpression",
                      object: { type: "Identifier", name: "bit32", loc },
                      property: "bxor",
                      loc,
                    },
                    args: [
                      {
                        type: "IndexExpression",
                        object: { type: "Identifier", name: "t", loc },
                        index: { type: "Identifier", name: "i", loc },
                        loc,
                      },
                      {
                        type: "CallExpression",
                        callee: { type: "MemberExpression", object: { type: "Identifier", name: "bit32", loc }, property: "band", loc },
                        args: [{ type: "Identifier", name: "st", loc }, { type: "NumberLiteral", value: "255", loc }],
                        loc,
                      },
                    ],
                    loc,
                  },
                  right: { type: "Identifier", name: "k", loc },
                  loc,
                },
                right: { type: "NumberLiteral", value: String(d.mod), loc },
                loc,
              },
            ],
            loc,
          },
        ],
        loc,
      },
    ],
    loc,
  };

  const stateUpdateStmt: Statement = {
    type: "AssignmentStatement",
    vars: [{ type: "Identifier", name: "st", loc }],
    values: [{
      type: "BinaryExpression",
      operator: "%",
      left: {
        type: "BinaryExpression",
        operator: "+",
        left: {
          type: "BinaryExpression",
          operator: "+",
          left: {
            type: "BinaryExpression",
            operator: "*",
            left: { type: "Identifier", name: "st", loc },
            right: { type: "NumberLiteral", value: String(d.mul), loc },
            loc,
          },
          right: {
            type: "BinaryExpression",
            operator: "*",
            left: { type: "Identifier", name: "i", loc },
            right: { type: "NumberLiteral", value: String(d.addA), loc },
            loc,
          },
          loc,
        },
        right: {
          type: "BinaryExpression",
          operator: "*",
          left: { type: "Identifier", name: "k", loc },
          right: { type: "NumberLiteral", value: String(d.addB), loc },
          loc,
        },
        loc,
      },
      right: { type: "NumberLiteral", value: "4294967296", loc },
      loc,
    }],
    loc,
  };

  forLoopStmt.body.push(stateUpdateStmt);

  const concatStmt: Statement = {
    type: "LocalStatement",
    vars: [{ name: "res", type: undefined }],
    values: [
      {
        type: "CallExpression",
        callee: {
          type: "MemberExpression",
          object: { type: "Identifier", name: "table", loc },
          property: "concat",
          loc,
        },
        args: [{ type: "Identifier", name: "s", loc }],
        loc,
      },
    ],
    loc,
  };

  const cacheAssignStmt: Statement = {
    type: "AssignmentStatement",
    vars: [
      {
        type: "IndexExpression",
        object: { type: "Identifier", name: cacheName, loc },
        index: { type: "Identifier", name: "t", loc },
        loc,
      },
    ],
    values: [{ type: "Identifier", name: "res", loc }],
    loc,
  };

  const returnStmt: LastStatement = {
    type: "ReturnStatement",
    values: [{ type: "Identifier", name: "res", loc }],
    loc,
  };

  const decoderFunc: Statement = {
    type: "LocalStatement",
    vars: [{ name: decoderName, type: undefined }],
    values: [
      {
        type: "FunctionExpression",
        params: [
          { type: "Param", name: "t", variadic: false, loc },
          { type: "Param", name: "k", variadic: false, loc },
          { type: "Param", name: "st", variadic: false, loc },
        ],
        body: [
          ifCacheStmt,
          sTableStmt,
          forLoopStmt,
          concatStmt,
          cacheAssignStmt,
          returnStmt,
        ],
        loc,
      },
    ],
    loc,
  };

  return [cacheStmt, decoderFunc];
}

type StringCtx = { seed: number; index: number; d: ReturnType<typeof derive> }

function literalKey(seed: number, index: number): [number, number] {
  let s = (seed ^ Math.imul(index + 1, 0x9e3779b1)) >>> 0;
  s = (s + 0x6D2B79F5) >>> 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  const a = ((t ^ (t >>> 14)) >>> 0);
  s = (a ^ Math.imul(index + 7, 0x85ebca6b)) >>> 0;
  s = (s + 0x6D2B79F5) >>> 0;
  t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  const b = ((t ^ (t >>> 14)) >>> 0);
  return [(a % 254) + 1, (b % 255) + 1];
}

function transformExpression(exp: Expression, ctx: StringCtx, decoderName: string): Expression {
  if (exp.type === "StringLiteral") {
    if (exp.value === "") return exp;
    const [key, step] = literalKey(ctx.seed, ctx.index++);
    const bytes = encodeString(exp.value, key, step, ctx.d);
    return makeDecodeCall(bytes, key, step, exp.loc, decoderName) as Expression;
  }
  if (exp.type === "BinaryExpression") {
    return {
      ...exp,
      left: transformExpression(exp.left, ctx, decoderName),
      right: transformExpression(exp.right, ctx, decoderName),
    };
  }
  if (exp.type === "UnaryExpression") {
    return { ...exp, argument: transformExpression(exp.argument, ctx, decoderName) };
  }
  if (exp.type === "CallExpression") {
    return {
      ...exp,
      callee: transformExpression(exp.callee, ctx, decoderName),
      args: exp.args.map((a) => transformExpression(a, ctx, decoderName)),
    };
  }
  if (exp.type === "MethodCallExpression") {
    return {
      ...exp,
      object: transformExpression(exp.object, ctx, decoderName),
      args: exp.args.map((a) => transformExpression(a, ctx, decoderName)),
    };
  }
  if (exp.type === "IndexExpression") {
    return {
      ...exp,
      object: transformExpression(exp.object, ctx, decoderName),
      index: transformExpression(exp.index, ctx, decoderName),
    };
  }
  if (exp.type === "MemberExpression") {
    return { ...exp, object: transformExpression(exp.object, ctx, decoderName) };
  }
  if (exp.type === "TableConstructor") {
    return {
      ...exp,
      fields: exp.fields.map((f) => {
        if (f.kind === "index")
          return { ...f, index: transformExpression(f.index, ctx, decoderName), value: transformExpression(f.value, ctx, decoderName) };
        if (f.kind === "named")
          return { ...f, value: transformExpression(f.value, ctx, decoderName) };
        return { ...f, value: transformExpression(f.value, ctx, decoderName) };
      }),
    };
  }
  if (exp.type === "FunctionExpression") {
    return {
      ...exp,
      body: exp.body.map((s) => transformStatement(s, ctx, decoderName)),
    };
  }
  if (exp.type === "ParenExpression") {
    return { ...exp, expression: transformExpression(exp.expression, ctx, decoderName) };
  }
  if (exp.type === "TypeAssertion") {
    return { ...exp, expression: transformExpression(exp.expression, ctx, decoderName) };
  }
  if (exp.type === "IfElseExpression") {
    return {
      ...exp,
      condition: transformExpression(exp.condition, ctx, decoderName),
      thenExp: transformExpression(exp.thenExp, ctx, decoderName),
      elseifClauses: exp.elseifClauses?.map((c) => ({
        ...c,
        condition: transformExpression(c.condition, ctx, decoderName),
        value: transformExpression(c.value, ctx, decoderName),
      })),
      elseExp: transformExpression(exp.elseExp, ctx, decoderName),
    };
  }
  if (exp.type === "StringInterpolation") {
    return {
      ...exp,
      parts: exp.parts.map((p) =>
        typeof p === "string" ? p : transformExpression(p, ctx, decoderName)
      ),
    };
  }
  return exp;
}

function transformStatement(stmt: Statement | LastStatement, ctx: StringCtx, decoderName: string): Statement | LastStatement {
  switch (stmt.type) {
    case "LocalStatement":
      return {
        ...stmt,
        values: stmt.values?.map((e) => transformExpression(e, ctx, decoderName)),
      };
    case "AssignmentStatement":
      return {
        ...stmt,
        vars: stmt.vars.map((v) => {
          if (v.type === "Identifier") return v;
          if (v.type === "IndexExpression")
            return { ...v, object: transformExpression(v.object, ctx, decoderName), index: transformExpression(v.index, ctx, decoderName) };
          return { ...v, object: transformExpression(v.object, ctx, decoderName) };
        }),
        values: stmt.values.map((e) => transformExpression(e, ctx, decoderName)),
      };
    case "CompoundAssignmentStatement":
      return {
        ...stmt,
        var: stmt.var.type === "Identifier" ? stmt.var : {
          ...stmt.var,
          object: transformExpression(stmt.var.object, ctx, decoderName),
          ...(stmt.var.type === "IndexExpression" && { index: transformExpression(stmt.var.index, ctx, decoderName) }),
        },
        value: transformExpression(stmt.value, ctx, decoderName),
      };
    case "FunctionCallStatement":
      return { ...stmt, call: transformExpression(stmt.call, ctx, decoderName) as CallExpression };
    case "ReturnStatement":
      return { ...stmt, values: stmt.values?.map((e) => transformExpression(e, ctx, decoderName)) };
    case "IfStatement":
      return {
        ...stmt,
        condition: transformExpression(stmt.condition, ctx, decoderName),
        thenBody: stmt.thenBody.map((s) => transformStatement(s, ctx, decoderName)),
        elseifClauses: stmt.elseifClauses?.map((c) => ({
          ...c,
          condition: transformExpression(c.condition, ctx, decoderName),
          body: c.body.map((s) => transformStatement(s, ctx, decoderName)),
        })),
        elseBody: stmt.elseBody?.map((s) => transformStatement(s, ctx, decoderName)),
      };
    case "ForNumericStatement":
      return {
        ...stmt,
        start: transformExpression(stmt.start, ctx, decoderName),
        end: transformExpression(stmt.end, ctx, decoderName),
        step: stmt.step ? transformExpression(stmt.step, ctx, decoderName) : undefined,
        body: stmt.body.map((s) => transformStatement(s, ctx, decoderName)),
      };
    case "ForInStatement":
      return {
        ...stmt,
        iter: stmt.iter.map((e) => transformExpression(e, ctx, decoderName)),
        body: stmt.body.map((s) => transformStatement(s, ctx, decoderName)),
      };
    case "LocalFunctionStatement":
    case "FunctionStatement":
      return {
        ...stmt,
        params: stmt.params,
        body: stmt.body.map((s) => transformStatement(s, ctx, decoderName)),
      };
    case "DoStatement":
    case "WhileStatement":
    case "RepeatStatement":
      return {
        ...stmt,
        ...(stmt.type === "WhileStatement" && { condition: transformExpression(stmt.condition, ctx, decoderName) }),
        ...(stmt.type === "RepeatStatement" && { condition: transformExpression(stmt.condition, ctx, decoderName) }),
        body: stmt.body.map((s) => transformStatement(s, ctx, decoderName)),
      };
    default:
      return stmt;
  }
}

export interface StringEncoderOptions {
  key?: number;
  enabled?: boolean;
}

export function encodeStrings(ast: Chunk, options: StringEncoderOptions = {}): Chunk {
  const enabled = options.enabled !== false;
  const seed = (options.key ?? 0x5a) >>> 0;
  const ctx: StringCtx = { seed, index: 0, d: derive(seed) };

  if (!enabled) return ast;

  const identifiers = new Set<string>();
  const collectNames = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    for (const [field, child] of Object.entries(value)) {
      if (field === 'name' && typeof child === 'string') identifiers.add(child);
      else if (child && typeof child === 'object') collectNames(child);
    }
  };
  collectNames(ast);
  let decoderName: string;
  let decoderSeed = seed;
  do { decoderName = `_cx_${decoderSeed.toString(36)}`; decoderSeed = (decoderSeed + 1) >>> 0; } while (identifiers.has(decoderName));
  const loc = ast.body[0]?.loc ?? { start: { line: 1, column: 1, offset: 0 }, end: { line: 1, column: 1, offset: 0 } };
  const decoders = makeDecoderStatements(loc, decoderName, seed, ctx.d);
  const transformedBody = ast.body.map((s) => transformStatement(s, ctx, decoderName));

  return {
    ...ast,
    body: [...decoders, ...transformedBody],
  };
}