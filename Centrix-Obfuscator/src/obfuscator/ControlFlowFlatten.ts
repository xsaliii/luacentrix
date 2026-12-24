import type {
  Chunk,
  Statement,
  LastStatement,
  Expression,
  IfStatement,
} from "../ast/types.js";
import type { SourceLocation as Loc } from "../tokens.js";
import { createRng } from "./util.js";

interface Ctx { seed: number; nextId: number; depth: number; prefix: string; rng: () => number }

function num(value: number, loc: Loc): Expression {
  return { type: "NumberLiteral", value: String(value), loc };
}

function ident(name: string, loc: Loc): Expression {
  return { type: "Identifier", name, loc };
}

function bin(operator: string, left: Expression, right: Expression, loc: Loc): Expression {
  return { type: "BinaryExpression", operator, left, right, loc };
}

function opaque(id: number, loc: Loc, rng: () => number): Expression {
  const a = id + 1 + Math.floor(rng() * 97);
  const b = 2 + Math.floor(rng() * 13);
  const variant = Math.floor(rng() * 3);
  if (variant === 0) return bin("==", bin("%", bin("*", num(a, loc), bin("+", num(a, loc), num(1, loc), loc), loc), num(2, loc), loc), num(0, loc), loc);
  if (variant === 1) return bin("==", bin("-", bin("+", num(a, loc), num(b, loc), loc), num(a, loc), loc), num(b, loc), loc);
  return bin(">=", bin("+", bin("*", num(a, loc), num(a, loc), loc), num(0, loc), loc), num(0, loc), loc);
}

function stateCheck(state: string, id: number, loc: Loc, rng: () => number): Expression {
  return bin("and", bin("==", ident(state, loc), num(id, loc), loc), opaque(id, loc, rng), loc);
}

function hasJump(body: (Statement | LastStatement)[]): boolean {
  for (const stmt of body) {
    if (stmt.type === "BreakStatement" || stmt.type === "ContinueStatement" || stmt.type === "ReturnStatement") return true;
    if ("body" in stmt && Array.isArray((stmt as { body?: unknown }).body)) {
      const inner = (stmt as { body: (Statement | LastStatement)[] }).body;
      if (hasJump(inner)) return true;
    }
    if (stmt.type === "IfStatement") {
      if (hasJump(stmt.thenBody) || hasJump(stmt.elseBody ?? []) || stmt.elseifClauses?.some(c => hasJump(c.body))) return true;
    }
  }
  return false;
}

function transformBody(body: (Statement | LastStatement)[], ctx: Ctx, loc: Loc): (Statement | LastStatement)[] {
  const out: (Statement | LastStatement)[] = [];
  for (const stmt of body) {
    if (stmt.type === "LocalFunctionStatement" || stmt.type === "FunctionStatement") {
      out.push({ ...stmt, body: transformBody(stmt.body, { ...ctx, depth: ctx.depth + 1 }, loc) });
      continue;
    }
    if (stmt.type === "IfStatement") {
      const transformed: IfStatement = {
        ...stmt,
        condition: stmt.condition,
        thenBody: transformBody(stmt.thenBody, ctx, loc),
        elseifClauses: stmt.elseifClauses?.map(c => ({ ...c, body: transformBody(c.body, ctx, loc) })),
        elseBody: stmt.elseBody ? transformBody(stmt.elseBody, ctx, loc) : undefined,
      };
      if (ctx.depth >= 3 || hasJump(stmt.thenBody) || hasJump(stmt.elseBody ?? []) || stmt.elseifClauses?.some(c => hasJump(c.body))) {
        out.push(transformed);
        continue;
      }
      out.push(flattenIf(transformed, ctx, loc));
      continue;
    }
    if (stmt.type === "WhileStatement" || stmt.type === "RepeatStatement" || stmt.type === "ForNumericStatement" || stmt.type === "ForInStatement") {
      out.push(stmt);
      continue;
    }
    if (stmt.type === "DoStatement") {
      out.push({ ...stmt, body: transformBody(stmt.body, { ...ctx, depth: ctx.depth + 1 }, loc) });
      continue;
    }
    out.push(stmt);
  }
  return out;
}

function flattenIf(stmt: IfStatement, ctx: Ctx, loc: Loc): Statement {
  const state = `${ctx.prefix}${ctx.nextId++}`;
  const branchIds: number[] = [];
  const branchBodies: (Statement | LastStatement)[][] = [];
  branchIds.push(ctx.nextId++); branchBodies.push(stmt.thenBody);
  for (const ec of stmt.elseifClauses ?? []) { branchIds.push(ctx.nextId++); branchBodies.push(ec.body); }
  branchIds.push(ctx.nextId++); branchBodies.push(stmt.elseBody ?? []);
  const exitId = ctx.nextId++;

  const decoyIds: number[] = [];
  const decoyCount = Math.floor(ctx.rng() * 2);
  for (let i = 0; i < decoyCount; i++) decoyIds.push(ctx.nextId++);

  const stateStmts: (Statement | LastStatement)[] = [{
    type: "LocalStatement", vars: [{ name: state, type: undefined }], values: [num(exitId, loc)], loc,
  }];

  const assignIf: IfStatement = {
    type: "IfStatement",
    condition: stmt.condition,
    thenBody: [{ type: "AssignmentStatement", vars: [{ type: "Identifier", name: state, loc }], values: [num(branchIds[0]!, loc)], loc }],
    elseifClauses: (stmt.elseifClauses ?? []).map((c, i) => ({
      condition: c.condition,
      body: [{ type: "AssignmentStatement", vars: [{ type: "Identifier", name: state, loc }], values: [num(branchIds[i + 1]!, loc)], loc }],
    })),
    elseBody: [{ type: "AssignmentStatement", vars: [{ type: "Identifier", name: state, loc }], values: [num(branchIds[branchIds.length - 1]!, loc)], loc }],
    loc,
  };
  stateStmts.push(assignIf);

  const branches: { id: number; body: (Statement | LastStatement)[] }[] = branchIds.map((id, i) => ({
    id,
    body: [
      { type: "DoStatement", body: branchBodies[i]!, loc },
      { type: "AssignmentStatement", vars: [{ type: "Identifier", name: state, loc }], values: [num(exitId, loc)], loc },
    ],
  }));
  for (const did of decoyIds) {
    branches.push({
      id: did,
      body: [{ type: "AssignmentStatement", vars: [{ type: "Identifier", name: state, loc }], values: [num(exitId, loc)], loc }],
    });
  }

  for (let i = branches.length - 1; i > 0; i--) {
    const j = Math.floor(ctx.rng() * (i + 1));
    const tmp = branches[i]!; branches[i] = branches[j]!; branches[j] = tmp;
  }

  const buildTree = (list: { id: number; body: (Statement | LastStatement)[] }[]): Statement => {
    if (list.length === 1) {
      return {
        type: "IfStatement",
        condition: stateCheck(state, list[0]!.id, loc, ctx.rng),
        thenBody: list[0]!.body,
        elseifClauses: [],
        elseBody: undefined,
        loc,
      };
    }
    const mid = Math.floor(list.length / 2);
    const left = list.slice(0, mid);
    const right = list.slice(mid);
    const pivot = left[left.length - 1]!.id;
    return {
      type: "IfStatement",
      condition: bin("<=", ident(state, loc), num(pivot, loc), loc),
      thenBody: [buildTree(left)],
      elseifClauses: [],
      elseBody: [buildTree(right)],
      loc,
    };
  };

  stateStmts.push({
    type: "WhileStatement",
    condition: bin("~=", ident(state, loc), num(exitId, loc), loc),
    body: [buildTree(branches)],
    loc,
  });

  return { type: "DoStatement", body: stateStmts, loc };
}

function collectCalls(stmt: Statement | LastStatement, out: Set<string>): void {
  const visit = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) { for (const v of value) visit(v); return; }
    const node = value as Record<string, unknown>;
    if (node.type === "CallExpression" || node.type === "MethodCallExpression") {
      const callee = node.callee as { type?: string; name?: string } | undefined;
      if (callee?.type === "Identifier" && callee.name) out.add(callee.name);
    }
    for (const key of Object.keys(node)) if (key !== "loc") visit(node[key]);
  };
  visit(stmt);
}

export interface ControlFlowFlattenOptions { seed?: number; enabled?: boolean; functionsOnly?: boolean; statePrefix?: string }

export function flattenControlFlow(ast: Chunk, options: ControlFlowFlattenOptions = {}): Chunk {
  if (options.enabled === false) return ast;
  const loc = ast.body[0]?.loc ?? { start: { line: 1, column: 1, offset: 0 }, end: { line: 1, column: 1, offset: 0 } };
  const seed = (options.seed ?? 0) >>> 0;
  const rng = createRng(seed);
  const prefix = options.statePrefix ?? `_${(Math.imul(seed, 2654435761) >>> 0).toString(36)}_`;
  const ctx: Ctx = { seed, nextId: 1, depth: 0, prefix, rng };
  if (options.functionsOnly) {
    const graph = new Map<string, Set<string>>();
    const directHot = new Set<string>();
    const fnName = (stmt: Statement): string => stmt.type === "LocalFunctionStatement" ? stmt.name : stmt.type === "FunctionStatement" && stmt.name.base.type === "Identifier" ? stmt.name.base.name : "?";
    const collect = (body: (Statement | LastStatement)[], out: Set<string>) => { for (const s of body) collectCalls(s, out) };
    for (const stmt of ast.body) {
      if (stmt.type === "LocalFunctionStatement" || stmt.type === "FunctionStatement") {
        const calls = new Set<string>();
        collect(stmt.body, calls);
        graph.set(fnName(stmt), calls);
      }
    }
    const scan = (body: (Statement | LastStatement)[]) => {
      for (const stmt of body) {
        if (stmt.type === "WhileStatement" || stmt.type === "RepeatStatement" || stmt.type === "ForNumericStatement" || stmt.type === "ForInStatement") {
          collectCalls(stmt, directHot);
          scan("body" in stmt ? (stmt as { body: (Statement | LastStatement)[] }).body : []);
        } else if ("body" in stmt && Array.isArray((stmt as { body?: unknown }).body)) {
          scan((stmt as { body: (Statement | LastStatement)[] }).body);
        }
      }
    };
    scan(ast.body);
    const hot = new Set(directHot);
    const queue = [...directHot];
    while (queue.length) {
      const name = queue.shift()!;
      for (const [caller, calls] of graph) if (calls.has(name) && !hot.has(caller)) { hot.add(caller); queue.push(caller) }
    }
    const body = ast.body.map(stmt => {
      if (stmt.type === "LocalFunctionStatement" || stmt.type === "FunctionStatement") {
        const name = fnName(stmt);
        const hasLoop = stmt.body.some(s => s.type === "WhileStatement" || s.type === "RepeatStatement" || s.type === "ForNumericStatement" || s.type === "ForInStatement");
        const selected = ((ctx.seed ^ name.length * 2654435761) >>> 0) % 4 === 0;
        if (hasLoop || hot.has(name) || !selected) return stmt;
        return { ...stmt, body: transformBody(stmt.body, { ...ctx, depth: 1 }, loc) };
      }
      return stmt;
    });
    return { ...ast, body };
  }
  return { ...ast, body: transformBody(ast.body, ctx, loc) };
}
