import test from 'node:test';
import assert from 'node:assert/strict';

const { Lexer } = await import('../src/lexer/Lexer.ts');
const { parseWithErrors } = await import('../src/parser/Parser.ts');
const { obfuscate } = await import('../src/obfuscator/Obfuscator.ts');
const { printChunk, printChunkOneLine, printExpression } = await import('../src/obfuscator/Printer.ts');

function parse(source) {
  const lexed = new Lexer(source).lex();
  assert.deepEqual(lexed.errors, []);
  return parseWithErrors(lexed.tokens);
}

function valid(source) {
  const result = parse(source);
  assert.deepEqual(result.errors, [], source);
  return result.ast;
}

function renamed(source, options) {
  return obfuscate(valid(source), options).body;
}

function stripLocations(value) {
  return JSON.parse(JSON.stringify(value, (key, item) => key === 'loc' ? undefined : item));
}

test('repeat condition sees body locals, but following statements see outer locals', () => {
  const [outer, repeat, result] = renamed('local x = 1 repeat local x = 2 until x return x');
  assert.equal(repeat.condition.name, repeat.body[0].vars[0].name);
  assert.notEqual(repeat.condition.name, outer.vars[0].name);
  assert.equal(result.values[0].name, outer.vars[0].name);
});

test('if branches and elseif conditions have independent scopes', () => {
  const [outer, branch, result] = renamed('local x = 1 if x then local x = 2 elseif x then local x = 3 elseif x then use(x) else use(x) end return x');
  const name = outer.vars[0].name;
  assert.equal(branch.condition.name, name);
  for (const clause of branch.elseifClauses) assert.equal(clause.condition.name, name);
  assert.equal(branch.elseifClauses[1].body[0].call.args[0].name, name);
  assert.equal(branch.elseBody[0].call.args[0].name, name);
  assert.equal(result.values[0].name, name);
});

test('generated locals never capture free reads, writes, or unmodified names', () => {
  for (const preserveGlobals of [true, false]) {
    const [local, assignment, result] = renamed('local x = a a = x return a, x, self, print', { preserveGlobals });
    const name = local.vars[0].name;
    assert.ok(!['a', 'self', 'print'].includes(name));
    assert.equal(local.values[0].name, 'a');
    assert.equal(assignment.vars[0].name, 'a');
    assert.equal(assignment.values[0].name, name);
    assert.deepEqual(result.values.map(x => x.name), ['a', name, 'self', 'print']);
  }
});

test('method self shadows outer self, is captured by closures, and can be shadowed explicitly', () => {
  const [outer, method, result] = renamed('local self = 1 function obj:run() local f = function() return self end local self = 2 return self end return self');
  assert.equal(method.body[0].values[0].body[0].values[0].name, 'self');
  assert.equal(method.body[2].values[0].name, method.body[1].vars[0].name);
  assert.equal(result.values[0].name, outer.vars[0].name);
  const [, explicit] = renamed('local self = 1 function obj:run(self) return self end');
  assert.equal(explicit.body[0].values[0].name, explicit.params[0].name);
  assert.notEqual(explicit.params[0].name, 'self');
});

test('local initializers, recursive functions, loop controls and closure bindings retain scope', () => {
  const [outer, inner, fn, loop, generic] = renamed('local x = 1 do local x = x use(x) end local function f() return f, x end for x = x, x do use(x) end for x in x do use(x) end');
  const name = outer.vars[0].name;
  assert.equal(inner.body[0].values[0].name, name);
  assert.equal(fn.body[0].values[0].name, fn.name);
  assert.equal(fn.body[0].values[1].name, name);
  assert.equal(loop.start.name, name);
  assert.equal(loop.end.name, name);
  assert.equal(loop.body[0].call.args[0].name, loop.var.name);
  assert.equal(generic.iter[0].name, name);
  assert.equal(generic.body[0].call.args[0].name, generic.vars[0].name);
});

test('renaming can be disabled without mutating input', () => {
  const ast = valid('local x = a return x');
  const before = JSON.stringify(ast);
  assert.equal(obfuscate(ast, { renameLocals: false }), ast);
  obfuscate(ast);
  assert.equal(JSON.stringify(ast), before);
});

test('nested unary minus remains two operators rather than a comment', () => {
  for (const print of [printChunk, printChunkOneLine]) {
    const ast = valid('return - -x, - - -1');
    assert.deepEqual(stripLocations(valid(print(ast))), stripLocations(ast));
    assert.ok(!print(ast).includes('--'));
  }
});

test('single-line printing preserves string whitespace and escaped bytes', () => {
  const ast = valid('local s = "a  b\\t c\\n  d" return s');
  const output = printChunkOneLine(ast);
  assert.ok(!output.includes('\n'));
  assert.deepEqual(stripLocations(valid(output)), stripLocations(ast));
});

test('all byte values followed by digits round-trip through string printing', () => {
  for (let byte = 0; byte < 256; byte++) {
    const value = String.fromCharCode(byte) + '123';
    const output = printExpression({ type: 'StringLiteral', value });
    assert.equal(valid('return ' + output).body[0].values[0].value, value, `byte ${byte}`);
  }
  assert.equal(printExpression({ type: 'StringLiteral', value: '\0' + '123' }), '"\\000123"');
});

test('interpolation whitespace survives indentation, nested interpolation and minifying', () => {
  const ast = valid('do return `a  b  c {`nested  {x}`} z  ` end');
  for (const print of [printChunk, printChunkOneLine]) {
    const output = print(ast);
    assert.deepEqual(stripLocations(valid(output)), stripLocations(ast));
    if (print === printChunkOneLine) assert.ok(!output.includes('\n'));
  }
});

test('interpolation controls are escaped before indentation or single-line printing', () => {
  const ast = valid('do return `line\n  next {x}` end');
  assert.ok(printChunk(ast).includes('`line\\n  next {x}`'));
  assert.ok(printChunkOneLine(ast).includes('`line\\n  next {x}`'));
  assert.ok(!printChunkOneLine(ast).includes('\n'));
});

test('statement boundaries cannot turn a parenthesized call into a suffix', () => {
  const ast = valid('local x = f; (g)(); do f(); (g)() end');
  for (const print of [printChunk, printChunkOneLine]) {
    assert.deepEqual(stripLocations(valid(print(ast))), stripLocations(ast));
  }
});

for (const source of ['local x =', 'x =', 'local x = 1 +', 'return 1 +', 'return -', 'f(1,)', 'local x = 1,', 'x = 1,', 'return 1,', 'do local x = end', 'do x = end', 'x +=', 'for x in do end']) {
  test(`missing required expression is diagnosed: ${source}`, () => {
    const { errors } = parse(source);
    assert.ok(errors.some(error => error.message === 'Expected expression'));
  });
}

test('empty optional lists and top-level semicolons remain valid', () => {
  for (const source of [';;local x; f(); return;', 'do return end', 'f()', 'return', 'local x', 'do ; local x; end;']) valid(source);
});

test('generic pack declarations survive parse/print in each function form', () => {
  for (const source of [
    'function f<T, U...>() end',
    'local function f<T, U...>() end',
    'local f = function<T, U...>() end',
    'type function f<T, U...>() end',
    'export type function f<T, U...>() end',
  ]) {
    const ast = valid(source);
    const fn = ast.body[0].values?.[0] ?? ast.body[0];
    assert.deepEqual(fn.generics, ['T', 'U...']);
    for (const print of [printChunk, printChunkOneLine]) assert.deepEqual(stripLocations(valid(print(ast))), stripLocations(ast));
  }
});
