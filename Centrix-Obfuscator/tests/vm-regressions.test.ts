import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { lex } = await import('../src/lexer/Lexer.js');
const { parseWithErrors } = await import('../src/parser/Parser.js');
const { compile } = await import('../src/vm/Compiler.js');
const { regCompile } = await import('../src/vm/RegCompiler.js');
const { runVM } = await import('../src/vm/vm-runner.js');
const { RegOp } = await import('../src/vm/bytecode.js');
const { decodeNumericLiteral } = await import('../src/vm/numeric-literal.js');
const { generateVM } = await import('../src/vm/vm-gen.js');
const { generateRegVM } = await import('../src/vm/reg-vm-gen.js');
const { generateBootstrap } = await import('../src/vm/bootstrap-template.js');
const { encryptAndEncode } = await import('../src/vm/lzma.js');

function ast(source: string) {
  const tokens = lex(source);
  assert.deepEqual(tokens.errors, []);
  const result = parseWithErrors(tokens.tokens);
  assert.deepEqual(result.errors, []);
  return result.ast;
}

function stack(source: string, env = {}) {
  const chunk = compile(ast(source));
  return runVM(chunk.K, chunk.code, env, 0, chunk.protos);
}

function registerProbe(source: string, env: Record<string, any> = {}) {
  const chunk = regCompile(ast(source));
  const r: any[] = [];
  const rk = (v: number) => v >= 256 ? chunk.K[v - 256] : r[v];
  for (let ip = 0; ip < chunk.code.length; ip += 4) {
    const [op, a, b, c] = chunk.code.slice(ip, ip + 4);
    switch (op) {
      case RegOp.LOADK: r[a] = chunk.K[b]; break;
      case RegOp.LOADNIL: for (let i = a; i <= a + b; i++) r[i] = null; break;
      case RegOp.LOADBOOL: r[a] = b !== 0; break;
      case RegOp.MOVE: r[a] = r[b]; break;
      case RegOp.NEWTABLE: r[a] = {}; break;
      case RegOp.GETGLOBAL: r[a] = env[chunk.K[b] as string]; break;
      case RegOp.SETGLOBAL: env[chunk.K[b] as string] = r[a]; break;
      case RegOp.GETTABLE: r[a] = r[b][rk(c)] ?? null; break;
      case RegOp.SETTABLE: r[a][rk(b)] = rk(c); break;
      case RegOp.CALL: {
        assert.ok(b > 0 && c > 0);
        const result = r[a](...r.slice(a + 1, a + b));
        const values = Array.isArray(result) ? result : [result];
        for (let i = 0; i < c - 1; i++) r[a + i] = values[i] ?? null;
        break;
      }
      case RegOp.CALL1: case RegOp.CALL2: case RegOp.CALL3: {
        assert.ok(c > 0);
        const argc = op === RegOp.CALL1 ? 0 : op === RegOp.CALL2 ? 1 : 2;
        const result = r[a](...r.slice(a + 1, a + 1 + argc));
        const values = Array.isArray(result) ? result : [result];
        for (let i = 0; i < c - 1; i++) r[a + i] = values[i] ?? null;
        break;
      }
      case RegOp.DOT3: {
        r[a] = rk(b) * rk(c) + rk(chunk.code[ip + 5]) * rk(chunk.code[ip + 6]) + rk(chunk.code[ip + 7]) * rk(chunk.code[ip + 9]);
        ip += 8;
        break;
      }
      case RegOp.SDF_R: {
        const v = r[chunk.code[ip + 7]](rk(b) * rk(b) + rk(c) * rk(c) + rk(chunk.code[ip + 5]) * rk(chunk.code[ip + 5]));
        r[a] = chunk.code[ip + 9] !== 0 ? v - rk(chunk.code[ip + 6]) : v;
        ip += 8;
        break;
      }
      case RegOp.LOADK_IDX: r[a] = (chunk.K[b] as any)[rk(c)] ?? null; break;
      case RegOp.RETURN: return r.slice(a, a + b - 1);
      default: assert.fail(`Unsupported register probe opcode ${op}`);
    }
  }
}

for (const [literal, expected] of [
  ['0x1.fp3', 15.5], ['0X.8P+2', 2], ['0x10p-1', 8],
  ['0b1010', 10], ['1_000.25', 1000.25], ['0x1p-1074', Number.MIN_VALUE],
  ['0x1.8p-1075', Number.MIN_VALUE], ['0x1p-1075', 0],
  ['0x1fffffffffffffp971', Number.MAX_VALUE], ['0x1p1024', Infinity],
] as const) {
  test(`numeric decoder: ${literal}`, () => assert.equal(decodeNumericLiteral(literal), expected));
}

test('both compilers decode hex literals in direct and RK operands', () => {
  for (const compiler of [compile, regCompile]) {
    const tree = JSON.parse(JSON.stringify(ast('local x = 15 return x + 3'), (key, value) => {
      if (value?.type === 'NumberLiteral') return { ...value, value: value.value === '15' ? '0x1.fp3' : '0x1.8p1' };
      return value;
    }));
    const chunk = compiler(tree);
    assert.ok(chunk.K.includes(15.5));
    assert.ok(chunk.K.includes(3));
    assert.ok(!chunk.K.some(v => typeof v === 'number' && Number.isNaN(v)));
  }
});

for (const [name, execute] of [['stack runner', stack], ['register straight-line probe', registerProbe]] as const) {
  test(`${name}: captures index before identifier store`, () => {
    assert.deepEqual(execute('local i = 1 local t = {} i, t[i] = 2, 9 return i, t[1], t[2]'), [2, 9, null]);
  });
  test(`${name}: captures object before replacement`, () => {
    assert.deepEqual(execute('local t = {} local old = t t, t.x = {}, 7 return old.x, t.x'), [7, null]);
  });
  test(`${name}: keeps tuple nil and false`, () => {
    assert.deepEqual(execute('local t = {} local a a, t.x, t.y = values() return a, t.x, t.y', { values: () => [false, null, 7] }), [false, null, 7]);
  });
  test(`${name}: missing RHS clears table destinations`, () => {
    assert.deepEqual(execute('local t = {} t.x = 4 local a a, t.x = 1 return a, t.x'), [1, null]);
  });
  test(`${name}: surplus RHS executes before stores`, () => {
    let calls = 0;
    assert.deepEqual(execute('local i = 1 local t = {} i, t[i] = 2, 9, effect() return i, t[1]', { effect: () => { calls++; return 0; } }), [2, 9]);
    assert.equal(calls, 1);
  });
}

test('stack assignment preserves vararg nil slots', () => {
  assert.deepEqual(stack('local function f(...) local t = {} local a a, t.x, t.y = ... return a, t.x, t.y end return f(false, nil, 7)'), [false, null, 7]);
});

test('emitted handlers preserve false upvalues and generalized iteration tuples', () => {
  const tree = ast('local x = false local function f() return x end for k in {} do end return f()');
  const stackLua = generateVM(compile(tree), { level: 'debug' });
  const registerLua = generateRegVM(regCompile(tree), { level: 'debug', debugTrace: false });
  assert.match(stackLua, /if box then .*\(box\[1\]\) else .*\(nil\) end/);
  assert.match(stackLua, /local fn,st,ctrl=mt\.__iter\(it\)/);
  assert.match(registerLua, /\[A\+1\],.*\[A\+2\],.*\[A\+3\]=mt\.__iter\(it\)/);
  for (const lua of [stackLua, registerLua]) assert.doesNotMatch(lua, /Clyde|clydeprotection|--\[\[/);
});

test('bootstrap has neutral failures and no punitive debug probes', () => {
  const blob = encryptAndEncode('return 1', () => 0.25);
  let seed = 1;
  const rng = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const output = generateBootstrap({ vmBlob: blob.blob, vmOrigLen: blob.origLen, ...blob, chunkName: 'Creg1', rng });
  assert.match(output, /Creg1/);
  assert.doesNotMatch(output, /Centrix/);
  assert.match(output, /assert|error/);
  assert.doesNotMatch(output, /Clyde|--\[\[/);
  const bootstrapSource = readFileSync(new URL('../src/vm/bootstrap-template.ts', import.meta.url), 'utf8');
  const stackSource = readFileSync(new URL('../src/vm/vm-gen.ts', import.meta.url), 'utf8');
  const regSource = readFileSync(new URL('../src/vm/reg-vm-gen.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(bootstrapSource, /chKick|floodCount|nDbgRef|nLineRef/);
  assert.doesNotMatch(stackSource, /dangerousFns|clydeprotection/);
  assert.doesNotMatch(regSource, /nTwVm|nTw\}|clydeprotection/);
  for (const control of ['NO_SEC', 'NO_CIPHER', 'DUMP_RAW']) assert.ok(regSource.includes(control));
});
