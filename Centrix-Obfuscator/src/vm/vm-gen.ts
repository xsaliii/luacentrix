import type { BytecodeChunk, Constant } from "./bytecode.js";
import { Lexer } from "../lexer/Lexer.js";
import { Parser } from "../parser/Parser.js";
import { compile as compileAST } from "./Compiler.js";

import { seedRandom, rng, resetNames, randomName, seededMsg } from "./vm-gen-state.js";
import { toUTF8Bytes, luaStringLiteral, toHexLit, toHexInt, obfuscateNumber, OPCODES_1ARG, OPCODES_2ARG, OPCODES_3ARG, mapBytecode, instrSize } from "./vm-gen-util.js";
import { wrapCustomCipher, wrapNestedVM, wrapStubVM } from "./vm-gen-wrap.js";

function compileString(luaSource: string): BytecodeChunk {
  const lexer = new Lexer(luaSource);
  const { tokens, errors: lexErrors } = lexer.lex();
  if (lexErrors.length > 0) {
    throw new Error(`[compileString] Lex errors: ${lexErrors.map(e => e.message).join("; ")}`);
  }
  const parser = new Parser(tokens);
  const ast = parser.parse();
  const parseErrors = parser.getErrors();
  if (parseErrors.length > 0) {
    throw new Error(`[compileString] Parse errors: ${parseErrors.map(e => e.message).join("; ")}`);
  }
  return compileAST(ast);
}

function shuffleOpcodes(doShuffle: boolean): { encode: number[]; decode: number[] } {
  const n = 68;
  const arr = Array.from({ length: n }, (_, i) => i);
  if (doShuffle) {
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
  }
  const encode = new Array(n);
  const decode = new Array(n);
  for (let i = 0; i < n; i++) {
    encode[i] = arr[i];
    decode[arr[i]] = i;
  }
  return { encode, decode };
}



function collectJumpTargets(code: number[]): Set<number> {
  const targets = new Set<number>();
  let i = 0;
  while (i < code.length) {
    const op = code[i];
    i++;
    if (op === 32 || op === 33 || op === 42 || op === 43) {

      targets.add(code[i]);
      i++;
    } else if (op === 53) {

      i++;
      targets.add(code[i]);
      i++;
    } else {
      const ac = OPCODES_3ARG.has(op) ? 3 : OPCODES_2ARG.has(op) ? 2 : OPCODES_1ARG.has(op) ? 1 : 0;
      i += ac;
    }
  }
  return targets;
}

function canFuse(start: number, len: number, jumpTargets: Set<number>): boolean {
  for (let i = start + 1; i < start + len; i++) {
    if (jumpTargets.has(i)) return false;
  }
  return true;
}

function fuseOpcodes(code: number[]): number[] {
  const result = [...code];
  const jt = collectJumpTargets(code);
  let i = 0;
  while (i < result.length) {
    const op = result[i];

    if (op === 5 && i + 6 < result.length) {
      const a = result[i + 1];

      if (result[i + 2] === 5 && result[i + 5] === 6) {
        const b = result[i + 3];
        const arith = result[i + 4];
        const c = result[i + 6];
        const superOp = arith === 9 ? 57 : arith === 10 ? 58 : arith === 11 ? 59 : arith === 15 ? 63 : -1;
        if (superOp !== -1 && canFuse(i, 7, jt) && rng() > 0.25) {
          result[i] = superOp; result[i+1] = a; result[i+2] = b; result[i+3] = c;
          result[i+4] = 0; result[i+5] = 0; result[i+6] = 0;
          i += 7; continue;
        }
      }

      if (result[i + 2] === 4 && result[i + 4] === 9 && result[i + 5] === 6) {
        const k = result[i + 3];
        const c = result[i + 6];
        if (canFuse(i, 7, jt) && rng() > 0.25) {
          result[i] = 62; result[i+1] = a; result[i+2] = k; result[i+3] = c;
          result[i+4] = 0; result[i+5] = 0; result[i+6] = 0;
          i += 7; continue;
        }
      }

      if (result[i + 2] === 6) {
        const b = result[i + 3];
        if (canFuse(i, 4, jt) && rng() > 0.25) {
          result[i] = 61; result[i+1] = a; result[i+2] = b; result[i+3] = 0;
          i += 4; continue;
        }
      }
    }

    if (op === 4 && i + 3 < result.length && result[i + 2] === 6) {
      const k = result[i + 1];
      const s = result[i + 3];
      if (canFuse(i, 4, jt) && rng() > 0.25) {
        result[i] = 60; result[i+1] = k; result[i+2] = s; result[i+3] = 0;
        i += 4; continue;
      }
    }

    i++;
    const ac = OPCODES_3ARG.has(op) ? 3 : OPCODES_2ARG.has(op) ? 2 : OPCODES_1ARG.has(op) ? 1 : 0;
    i += ac;
  }
  return result;
}

function fuseChunk(chunk: BytecodeChunk): void {
  chunk.code = fuseOpcodes(chunk.code);
  if (chunk.protos) {
    for (const p of chunk.protos) fuseChunk(p);
  }
}

function injectCamouflage(code: number[]): number[] {

  const boundaries: number[] = [];
  let i = 0;
  while (i < code.length) {
    boundaries.push(i);
    const op = code[i];
    i++;
    const ac = OPCODES_3ARG.has(op) ? 3 : OPCODES_2ARG.has(op) ? 2 : OPCODES_1ARG.has(op) ? 1 : 0;
    i += ac;
  }
  boundaries.push(code.length);

  const insertions: { pos: number; bytes: number[] }[] = [];
  for (let bi = 1; bi < boundaries.length - 1; bi++) {
    if (rng() < 0.12) {
      const camoType = Math.floor(rng() * 3);
      const bytes: number[] = [64 + camoType];
      for (let a = 0; a < camoType; a++) bytes.push(Math.floor(rng() * 256));
      insertions.push({ pos: boundaries[bi], bytes });
    }
  }
  if (insertions.length === 0) return code;

  const offsets = new Array(code.length + 1).fill(0);
  let insIdx = 0;
  let cum = 0;
  for (let pos = 0; pos <= code.length; pos++) {
    while (insIdx < insertions.length && insertions[insIdx].pos === pos) {
      cum += insertions[insIdx].bytes.length;
      insIdx++;
    }
    offsets[pos] = cum;
  }

  const result: number[] = [];
  insIdx = 0;
  for (let pos = 0; pos < code.length; pos++) {
    while (insIdx < insertions.length && insertions[insIdx].pos === pos) {
      result.push(...insertions[insIdx].bytes);
      insIdx++;
    }
    result.push(code[pos]);
  }

  i = 0;
  while (i < code.length) {
    const op = code[i];
    const newI = i + offsets[i];
    if (op === 32 || op === 33 || op === 42 || op === 43) {

      const origTarget = code[i + 1];
      const safeTarget = Math.min(origTarget, code.length);
      result[newI + 1] = safeTarget + offsets[safeTarget];
    } else if (op === 53) {

      const origTarget = code[i + 2];
      const safeTarget = Math.min(origTarget, code.length);
      result[newI + 2] = safeTarget + offsets[safeTarget];
    }
    i++;
    const ac = OPCODES_3ARG.has(op) ? 3 : OPCODES_2ARG.has(op) ? 2 : OPCODES_1ARG.has(op) ? 1 : 0;
    i += ac;
  }

  return result;
}

function injectCamouflageChunk(chunk: BytecodeChunk): void {
  chunk.code = injectCamouflage(chunk.code);
  if (chunk.protos) {
    for (const p of chunk.protos) injectCamouflageChunk(p);
  }
}



function isTerminator(op: number): boolean {
  return op === 32   || op === 31   || op === 41  ;
}

function isJumpOp(op: number): { argIdx: number } | null {
  if (op === 32 || op === 33 || op === 42 || op === 43) return { argIdx: 0 };
  if (op === 53) return { argIdx: 1 };
  return null;
}

interface BasicBlock {
  id: number;
  startPos: number;
  code: number[];
  fallsThrough: boolean;
}

function flattenBytecodeBlocks(code: number[]): number[] {
  if (code.length < 20) return code;

  const blockBoundaries = new Set<number>();
  blockBoundaries.add(0);

  let i = 0;
  while (i < code.length) {
    const op = code[i];
    const sz = instrSize(op);
    const nextI = i + sz;

    const jmp = isJumpOp(op);
    if (jmp) {
      const target = code[i + 1 + jmp.argIdx];
      if (target >= 0 && target < code.length) blockBoundaries.add(target);
      if (nextI < code.length) blockBoundaries.add(nextI);
    }
    if (op === 31 || op === 41) {
      if (nextI < code.length) blockBoundaries.add(nextI);
    }

    i = nextI;
  }

  const sortedBounds = Array.from(blockBoundaries).sort((a, b) => a - b);
  if (sortedBounds.length < 3) return code;

  const blocks: BasicBlock[] = [];
  for (let bi = 0; bi < sortedBounds.length; bi++) {
    const bStart = sortedBounds[bi];
    const bEnd = bi + 1 < sortedBounds.length ? sortedBounds[bi + 1] : code.length;
    if (bStart >= code.length || bEnd <= bStart) continue;

    const blockCode = code.slice(bStart, bEnd);

    let lastOp = -1;
    let j = 0;
    while (j < blockCode.length) {
      lastOp = blockCode[j];
      j += instrSize(lastOp);
    }
    const fallsThrough = !isTerminator(lastOp);

    blocks.push({ id: bi, startPos: bStart, code: blockCode, fallsThrough });
  }

  if (blocks.length < 3) return code;

  const nextBlockStart = new Map<number, number>();
  for (let bi = 0; bi < blocks.length - 1; bi++) {
    nextBlockStart.set(blocks[bi].startPos, blocks[bi + 1].startPos);
  }

  const entry = blocks[0];
  const rest = blocks.slice(1);
  for (let si = rest.length - 1; si > 0; si--) {
    const sj = Math.floor(rng() * (si + 1));
    [rest[si], rest[sj]] = [rest[sj], rest[si]];
  }
  const shuffled = [entry, ...rest];

  const oldStartToNewStart = new Map<number, number>();
  let pos = 0;
  for (const block of shuffled) {
    oldStartToNewStart.set(block.startPos, pos);
    pos += block.code.length;
    if (block.fallsThrough) pos += 2;
  }

  const newCode: number[] = [];
  for (const block of shuffled) {

    let j = 0;
    while (j < block.code.length) {
      const op = block.code[j];
      newCode.push(op);
      j++;
      const sz = instrSize(op) - 1;
      for (let ai = 0; ai < sz; ai++) {
        let arg = block.code[j];

        const jmpInfo = isJumpOp(op);
        if (jmpInfo && ai === jmpInfo.argIdx && oldStartToNewStart.has(arg)) {
          arg = oldStartToNewStart.get(arg)!;
        }
        newCode.push(arg);
        j++;
      }
    }

    if (block.fallsThrough) {
      const nextOldStart = nextBlockStart.get(block.startPos);
      const targetNew = nextOldStart !== undefined ? (oldStartToNewStart.get(nextOldStart) ?? newCode.length + 2) : newCode.length + 2;
      newCode.push(32);
      newCode.push(targetNew);
    }
  }

  return newCode;
}

function flattenChunk(chunk: BytecodeChunk): void {
  chunk.code = flattenBytecodeBlocks(chunk.code);
  if (chunk.protos) {
    for (const p of chunk.protos) flattenChunk(p);
  }
}

function computeCtxBit(ctxInit: number, ctxPrime: number, pos: number): number {

  const luaIp = pos + 1;
  return (((ctxInit ^ Math.imul(luaIp, ctxPrime)) >>> 0) >>> 16) & 1;
}

function contextOpcodeTransform(code: number[], ctxInit: number, ctxPrime: number): number[] {
  const result = [...code];
  let i = 0;
  while (i < result.length) {
    const op = result[i];
    const ctxBit = computeCtxBit(ctxInit, ctxPrime, i);

    if (op === 5 && ctxBit === 0 && rng() < 0.35) {
      result[i] = 67;
    } else if (op === 4 && ctxBit === 1 && rng() < 0.35) {
      result[i] = 67;
    }

    i++;
    const ac = OPCODES_3ARG.has(op) ? 3 : OPCODES_2ARG.has(op) ? 2 : OPCODES_1ARG.has(op) ? 1 : 0;
    i += ac;
  }
  return result;
}

function contextTransformChunk(chunk: BytecodeChunk, ctxInit: number, ctxPrime: number): void {
  chunk.code = contextOpcodeTransform(chunk.code, ctxInit, ctxPrime);
  if (chunk.protos) {
    for (const p of chunk.protos) contextTransformChunk(p, ctxInit, ctxPrime);
  }
}

function encodeJumpTargets(code: number[], jumpKey: number): number[] {
  const result = [...code];
  let i = 0;
  while (i < result.length) {
    const op = result[i];
    i++;
    if (op === 32 || op === 33 || op === 42 || op === 43) {

      result[i] = (result[i] ^ jumpKey) >>> 0;
      i++;
    } else if (op === 53) {

      i++;
      result[i] = (result[i] ^ jumpKey) >>> 0;
      i++;
    } else {
      const ac = OPCODES_3ARG.has(op) ? 3 : OPCODES_2ARG.has(op) ? 2 : OPCODES_1ARG.has(op) ? 1 : 0;
      i += ac;
    }
  }
  return result;
}

function encodeJumpTargetsChunk(chunk: BytecodeChunk, jumpKey: number): void {
  chunk.code = encodeJumpTargets(chunk.code, jumpKey);
  if (chunk.protos) {
    for (const p of chunk.protos) encodeJumpTargetsChunk(p, jumpKey);
  }
}





import { encryptByte, encryptStringLazy, encryptStringFragment, buildStringPools, serializeConstant, serializeConstants, rleCompress, b64Encode, vleEncode, multiLayerEncrypt, bytesToLuaString, packCodeToTable, serializeCode, serializeProtos } from './vm-gen-codec.js'
const CORE_GLOBALS = [
  "print", "warn", "error", "assert", "type", "typeof", "tostring", "tonumber",
  "pcall", "xpcall", "select", "unpack", "pairs", "ipairs", "next",
  "rawget", "rawset", "rawequal", "rawlen", "setmetatable", "getmetatable",
  "string", "table", "math", "bit32", "coroutine", "os", "debug", "utf8", "buffer",
  "game", "workspace", "script", "Instance",
  "Vector3", "Vector2", "CFrame", "Color3", "BrickColor", "UDim", "UDim2",
  "Enum", "Ray", "Region3", "Rect", "TweenInfo",
  "NumberSequence", "ColorSequence", "NumberRange", "Random", "DateTime",
  "RaycastParams", "OverlapParams",
  "tick", "time", "wait", "task", "spawn", "delay",
  "require", "loadstring", "load", "getfenv", "setfenv", "newproxy",
  "_G", "shared", "settings", "stats", "UserSettings", "version",
];

const EXECUTOR_GLOBALS = [
  "getgenv", "getrenv", "getsenv", "getrawmetatable", "setrawmetatable",
  "hookfunction", "hookmetamethod", "newcclosure", "iscclosure", "islclosure",
  "checkcaller", "cloneref", "getconnections", "firesignal",
  "getgc", "getinstances", "getnilinstances", "getscripts", "getrunningscripts",
  "getloadedmodules", "getcallingscript",
  "readfile", "writefile", "appendfile", "loadfile", "listfiles", "isfile", "isfolder",
  "makefolder", "delfolder", "delfile",
  "setclipboard", "queue_on_teleport",
  "setthreadidentity", "getthreadidentity",
  "getnamecallmethod", "setnamecallmethod",
  "isreadonly", "setreadonly", "identifyexecutor",
  "request", "syn", "Drawing", "crypt", "base64", "http",
];

function luaEsc(s: string): string {
  return '"' + Array.from(s).map(c => {
    const code = c.charCodeAt(0);
    const style = Math.floor(rng() * 3);
    if (style === 0) return '\\' + code.toString().padStart(3, '0');
    if (style === 1) return '\\' + code;
    return '\\' + code.toString().padStart(3, '0');
  }).join('') + '"';
}

function collatzKeyStream(seed: number, len: number): number[] {
  const keys: number[] = [];
  let n = seed;
  for (let i = 0; i < len; i++) {
    keys.push(n & 0xFF);
    if (n % 2 === 0) n = (n >>> 1);
    else n = (((n * 3) + 1) & 0x7FFFFFFF);
    if (n <= 1) n = ((seed ^ (i + 1)) | 2) >>> 0;
  }
  return keys;
}

function collatzEncodeString(s: string, seed: number): number[] {
  const keys = collatzKeyStream(seed, s.length);
  return Array.from(s).map((c, i) => c.charCodeAt(0) ^ keys[i]);
}

function buildEnvSetup(
  n: NameMap,
  level: VMGenLevel,
  includeExecutor: boolean
): string {
  const genv = n.genv;
  const env = n.env;

  if (level === "debug") {
    let code = `local ${genv}=(type(getgenv)=="function" and getgenv())or(type(getfenv)=="function" and getfenv(0))or _G\n`;
    const entries = CORE_GLOBALS.map(g => `${g}=${g}`).join(",");
    code += `local ${env}=setmetatable({${entries}},{__index=function(_,k) local ok,v=pcall(function() return ${genv}[k] end);if ok then return v end;return nil end})\n`;
    if (includeExecutor) {
      for (const g of EXECUTOR_GLOBALS) {
        code += `do local ok,v=pcall(function() return ${genv}["${g}"] end);if ok and v~=nil then ${env}["${g}"]=v end end\n`;
      }
    }
    return code;
  }

  const lines: string[] = [];
  const collatzSeed = (Math.floor(rng() * 0x3FFFFFFE) + 3) >>> 0;

  const bSC = randomName(3);
  const bBX = randomName(3);
  const bBA = randomName(3);
  const bBR = randomName(3);
  const bTC = randomName(3);
  const bPC = randomName(3);
  const bTY = randomName(3);
  const bSM = randomName(3);
  const bRG = randomName(3);
  const bRS = randomName(3);
  const bLS = randomName(3);

  const charCodesXor = (s: string): { codes: string; key: number } => {
    const key = 1 + Math.floor(rng() * 254);
    return { codes: Array.from(s).map(c => (c.charCodeAt(0) + key) % 256).join(","), key };
  };

  lines.push(`local ${bSC}=(${luaEsc("")})[${luaEsc("char")}]`);

  const _ldFunc = randomName(3);
  const _lsChars = Array.from("loadstring").map(c => c.charCodeAt(0));
  const _ldChars = Array.from("load").map(c => c.charCodeAt(0));
  const _lsKey = 1 + Math.floor(rng() * 254);
  const _lsEnc = _lsChars.map(c => (c + _lsKey) % 256);
  const _ldEnc = _ldChars.map(c => (c + _lsKey) % 256);
  const _tmpN = randomName(2);

  lines.push(`local ${_ldFunc}=(function() local ${_tmpN}=${luaEsc("")};for _,_c in ipairs({${_lsEnc.join(",")}}) do ${_tmpN}=${_tmpN}..${bSC}((_c-${_lsKey}+256)%256) end;local _f=(type(getfenv)=="function" and getfenv(0) or _G)[${_tmpN}];if _f then return _f end;${_tmpN}=${luaEsc("")};for _,_c in ipairs({${_ldEnc.join(",")}}) do ${_tmpN}=${_tmpN}..${bSC}((_c-${_lsKey}+256)%256) end;return (type(getfenv)=="function" and getfenv(0) or _G)[${_tmpN}] end)()`);
  lines.push(`local ${bLS}=${_ldFunc}`);

  const _resolver = randomName(4);
  const _xArr = randomName(2);
  const _xKey = randomName(2);
  lines.push(`local function ${_resolver}(${_xArr},${_xKey}) local _n=${luaEsc("")};for _i=1,#${_xArr} do _n=_n..${bSC}((${_xArr}[_i]-${_xKey}+256)%256) end;return ${_ldFunc}(${luaEsc("return ")}.._n)() end`);

  const resolveGlobal = (name: string, local_: string): string => {
    const { codes, key } = charCodesXor(name);
    return `local ${local_}=${_resolver}({${codes}},${key})`;
  };
  const resolveMethod = (lib: string, method: string, local_: string): string => {
    const { codes, key } = charCodesXor(lib);
    const _t = randomName(2);
    return `do local ${_t}=${_resolver}({${codes}},${key});${local_}=${_t}[${luaEsc(method)}] end`;
  };

  const bootstrapAssigns: string[] = [
    resolveMethod("bit32", "bxor", bBX),
    resolveMethod("bit32", "band", bBA),
    resolveMethod("bit32", "rshift", bBR),
    resolveMethod("table", "concat", bTC),
    resolveGlobal("pcall", bPC),
    resolveGlobal("type", bTY),
    resolveGlobal("setmetatable", bSM),
    resolveGlobal("rawget", bRG),
    resolveGlobal("rawset", bRS),
  ];
  for (let si = bootstrapAssigns.length - 1; si > 0; si--) {
    const sj = Math.floor(rng() * (si + 1));
    [bootstrapAssigns[si], bootstrapAssigns[sj]] = [bootstrapAssigns[sj], bootstrapAssigns[si]];
  }
  for (const a of bootstrapAssigns) lines.push(a);
  const bp = randomName(2);

  const collatzDec = randomName(4);
  const cn = randomName(2);
  const ct = randomName(2);
  const ci = randomName(2);
  const ck = randomName(2);
  lines.push(`local function ${collatzDec}(${bp}) local ${cn}=${collatzSeed};local ${ct}={};for ${ci}=1,#${bp} do local ${ck}=${bBA}(${cn},0xFF);${ct}[${ci}]=${bSC}(${bBX}(${bp}[${ci}],${ck}));if ${cn}%2==0 then ${cn}=${bBR}(${cn},1) else ${cn}=${bBA}(${cn}*3+1,0x7FFFFFFF) end;if ${cn}<=1 then ${cn}=${bBX}(${collatzSeed},${ci}) end end;return ${bTC}(${ct}) end`);

  const resolverStyle = Math.floor(rng() * 3);
  const encCode1 = `{${collatzEncodeString("return getgenv()", collatzSeed).join(",")}}`;
  const encCode2 = `{${collatzEncodeString("return getfenv(0)", collatzSeed).join(",")}}`;
  const tmpF = randomName(3);
  const tmpR = randomName(3);
  const tblEsc = luaEsc("table");
  if (resolverStyle === 0) {
    lines.push(`local ${genv}=_G`);
    lines.push(`do local ${tmpF},${tmpR}=${bPC}(function() local _f=${bLS}(${collatzDec}(${encCode1}));if _f then return _f() end end);if ${tmpF} and ${bTY}(${tmpR})==${tblEsc} then ${genv}=${tmpR} end end`);
    lines.push(`do local ${tmpF},${tmpR}=${bPC}(function() local _f=${bLS}(${collatzDec}(${encCode2}));if _f then return _f() end end);if ${tmpF} and ${bTY}(${tmpR})==${tblEsc} then ${genv}=${tmpR} end end`);
  } else if (resolverStyle === 1) {
    const tmpG = randomName(3);
    lines.push(`local ${tmpG}=nil`);
    lines.push(`do local ${tmpF},${tmpR}=${bPC}(function() return ${bLS}(${collatzDec}(${encCode1}))() end);if ${tmpF} and ${bTY}(${tmpR})==${tblEsc} then ${tmpG}=${tmpR} end end`);
    lines.push(`if not ${tmpG} then local ${tmpF},${tmpR}=${bPC}(function() return ${bLS}(${collatzDec}(${encCode2}))() end);if ${tmpF} and ${bTY}(${tmpR})==${tblEsc} then ${tmpG}=${tmpR} end end`);
    lines.push(`local ${genv}=${tmpG} or _G`);
  } else {
    const fnName = randomName(4);
    lines.push(`local function ${fnName}() local ${tmpR};local _f=${bLS}(${collatzDec}(${encCode1}));if _f then local _o,_r=${bPC}(_f);if _o and ${bTY}(_r)==${tblEsc} then return _r end end;_f=${bLS}(${collatzDec}(${encCode2}));if _f then local _o,_r=${bPC}(_f);if _o and ${bTY}(_r)==${tblEsc} then return _r end end;return _G end`);
    lines.push(`local ${genv}=${fnName}()`);
  }

  const mtStyle = Math.floor(rng() * 3);
  const fbP = randomName(2);
  const fbK = randomName(2);
  const okV = randomName(2);
  const valV = randomName(2);
  const idxEsc = luaEsc("__index");
  if (mtStyle === 0) {
    lines.push(`local ${env}=${bSM}({},{[${idxEsc}]=function(${fbP},${fbK}) local ${okV},${valV}=${bPC}(function() return ${genv}[${fbK}] end);if ${okV} then return ${valV} end;return nil end})`);
  } else if (mtStyle === 1) {
    const mtVar = randomName(4);
    lines.push(`local ${mtVar}={[${idxEsc}]=function(${fbP},${fbK}) local ${okV},${valV}=${bPC}(function() return ${genv}[${fbK}] end);return ${okV} and ${valV} or nil end}`);
    lines.push(`local ${env}=${bSM}({},${mtVar})`);
  } else {
    lines.push(`local ${env}=${bSM}({},{[${idxEsc}]=function(${fbP},${fbK}) local ${valV}=${bRG}(${genv},${fbK});if ${valV}~=nil then return ${valV} end;local ${okV};${okV},${valV}=${bPC}(function() return ${genv}[${fbK}] end);return ${okV} and ${valV} or nil end})`);
  }

  const allGlobals = includeExecutor ? [...CORE_GLOBALS, ...EXECUTOR_GLOBALS] : [...CORE_GLOBALS];
  for (let si = allGlobals.length - 1; si > 0; si--) {
    const sj = Math.floor(rng() * (si + 1));
    [allGlobals[si], allGlobals[sj]] = [allGlobals[sj], allGlobals[si]];
  }
  const dk = n.dk;
  const encodedNames = allGlobals.map(g => `{${collatzEncodeString(g, collatzSeed).join(",")}}`);
  lines.push(`local ${dk}={${encodedNames.join(",")}}`);

  const iVar = n.iVar;
  const sVar = n.sVar;
  lines.push(`for ${iVar}=1,#${dk} do local ${sVar}=${collatzDec}(${dk}[${iVar}])`);
  lines.push(`local ${okV},${valV}=${bPC}(function() return ${genv}[${sVar}] end);if ${okV} then ${bRS}(${env},${sVar},${valV}) end end`);

  const encLookup = (s: string) => `${collatzDec}({${collatzEncodeString(s, collatzSeed).join(",")}})`;
  lines.push(`if not ${bRG}(${env},${encLookup("unpack")}) then local _t=${bRG}(${env},${encLookup("table")});if _t then ${bRS}(${env},${encLookup("unpack")},_t[${encLookup("unpack")}]) end end`);
  lines.push(`if not ${bRG}(${env},${encLookup("loadstring")}) then ${bRS}(${env},${encLookup("loadstring")},${bRG}(${env},${encLookup("load")})) end`);

  return lines.join("\n") + "\n";
}

interface NameMap {
  run: string;
  env: string;
  genv: string;
  dk: string;
  iVar: string;
  sVar: string;
  K: string;
  code: string;
  protos: string;
  stack: string;
  stackTop: string;
  locals: string;
  localBoxes: string;
  ip: string;
  upvalues: string;
  varargs: string;
  varargCount: string;
  callBases: string;
  callBaseTop: string;
  handlers: string;
  doReturn: string;
  retFromStack: string;
  retBase: string;
  retTop: string;
  retN: string;
  retPack: string;
  getLocal: string;
  setLocal: string;
  boxLocal: string;
  push: string;
  pop: string;
  top: string;
  getMM: string;
  arithMM: string;
  initLocals: string;
  resolveK: string;
  ctxBit: string;
  jumpKey: string;
}

function createNames(level: VMGenLevel): NameMap {
  if (level === "debug") {
    return {
      run: "_run", env: "_env", genv: "_genv", dk: "_dk",
      iVar: "_i", sVar: "_s",
      K: "K", code: "code", protos: "protos",
      stack: "stack", stackTop: "stackTop",
      locals: "locals", localBoxes: "localBoxes",
      ip: "ip", upvalues: "upvalues",
      varargs: "varargs", varargCount: "varargCount",
      callBases: "callBases", callBaseTop: "callBaseTop",
      handlers: "handlers",
      doReturn: "_doReturn", retFromStack: "_retFromStack",
      retBase: "_retBase", retTop: "_retTop", retN: "_retN",
      retPack: "_retPack",
      getLocal: "getLocal", setLocal: "setLocal", boxLocal: "boxLocal",
      push: "push", pop: "pop", top: "top",
      getMM: "getMM", arithMM: "arithMM",
      initLocals: "initLocals",
      resolveK: "resolveK",
      ctxBit: "ctxBit",
      jumpKey: "jumpKey",
    };
  }
  return {
    run: randomName(5), env: randomName(4), genv: randomName(4), dk: randomName(4),
    iVar: randomName(3), sVar: randomName(3),
    K: randomName(3), code: randomName(4), protos: randomName(4),
    stack: randomName(4), stackTop: randomName(4),
    locals: randomName(4), localBoxes: randomName(5),
    ip: randomName(3), upvalues: randomName(5),
    varargs: randomName(4), varargCount: randomName(5),
    callBases: randomName(5), callBaseTop: randomName(5),
    handlers: randomName(4),
    doReturn: randomName(4), retFromStack: randomName(5),
    retBase: randomName(4), retTop: randomName(4), retN: randomName(3),
    retPack: randomName(4),
    getLocal: randomName(5), setLocal: randomName(5), boxLocal: randomName(5),
    push: randomName(3), pop: randomName(3), top: randomName(3),
    getMM: randomName(4), arithMM: randomName(5),
    initLocals: randomName(5),
    resolveK: randomName(5),
    ctxBit: randomName(3),
    jumpKey: randomName(4),
  };
}

function buildHandlerTemplates(n: NameMap, doNonLinearJumps: boolean = false, protoKeys: { pK: string; pC: string; pP: string; pU: string; pN: string } = { pK: "K", pC: "C", pP: "P", pU: "U", pN: "nParams" }): Record<number, string> {
  const h: Record<number, string> = {};
  const { pK, pC, pP, pU, pN } = protoKeys;
  const {
    K, code, ip, push, pop, top, stack, stackTop, env, protos,
    upvalues, varargs, varargCount, locals, localBoxes,
    callBases, callBaseTop, getLocal, setLocal, boxLocal,
    getMM, arithMM, doReturn, retFromStack, retBase, retTop,
    retN, retPack, run, resolveK
  } = n;

  h[0] = `function() end`;

  h[1] = `function() ${push}(nil) end`;

  h[2] = `function() ${push}(true) end`;

  h[3] = `function() ${push}(false) end`;

  h[4] = `function() ${push}(${resolveK}(${code}[${ip}]+1));${ip}=${ip}+1 end`;

  h[5] = `function() ${push}(${getLocal}(${code}[${ip}]));${ip}=${ip}+1 end`;

  h[6] = `function() ${setLocal}(${code}[${ip}],${pop}());${ip}=${ip}+1 end`;

  h[7] = `function() ${push}(${env}[${resolveK}(${code}[${ip}]+1)]);${ip}=${ip}+1 end`;

  h[8] = `function() ${env}[${resolveK}(${code}[${ip}]+1)]=${pop}();${ip}=${ip}+1 end`;

  h[9] = `function() local b,a=${pop}(),${pop}();${push}(${arithMM}(a,b,function(x,y) return x+y end,"__add")) end`;
  h[10] = `function() local b,a=${pop}(),${pop}();${push}(${arithMM}(a,b,function(x,y) return x-y end,"__sub")) end`;
  h[11] = `function() local b,a=${pop}(),${pop}();${push}(${arithMM}(a,b,function(x,y) return x*y end,"__mul")) end`;
  h[12] = `function() local b,a=${pop}(),${pop}();${push}(${arithMM}(a,b,function(x,y) return x/y end,"__div")) end`;
  h[13] = `function() local b,a=${pop}(),${pop}();${push}(${arithMM}(a,b,function(x,y) return x%y end,"__mod")) end`;
  h[14] = `function() local b,a=${pop}(),${pop}();${push}(${arithMM}(a,b,function(x,y) return x^y end,"__pow")) end`;

  h[15] = `function() local b,a=${pop}(),${pop}();local ok,r=pcall(function() return a..b end);if ok then ${push}(r) else ${push}(tostring(a)..tostring(b)) end end`;

  h[16] = `function() local b,a=${pop}(),${pop}();${push}(a==b) end`;
  h[17] = `function() local b,a=${pop}(),${pop}();${push}(a~=b) end`;
  h[18] = `function() local b,a=${pop}(),${pop}();${push}(a<b) end`;
  h[19] = `function() local b,a=${pop}(),${pop}();${push}(a<=b) end`;
  h[20] = `function() local b,a=${pop}(),${pop}();${push}(a>b) end`;
  h[21] = `function() local b,a=${pop}(),${pop}();${push}(a>=b) end`;

  h[22] = `function() local b,a=${pop}(),${pop}();${push}(a and b) end`;
  h[23] = `function() local b,a=${pop}(),${pop}();${push}(a or b) end`;

  h[24] = `function() ${push}(not ${pop}()) end`;

  h[25] = `function() ${push}(-${pop}()) end`;

  h[26] = `function() ${push}(#${pop}()) end`;

  h[27] = `function() ${push}({}) end`;

  h[28] = `function() local k,t=${pop}(),${pop}();${push}(t[k]) end`;

  h[29] = `function() local v,k,t=${pop}(),${pop}(),${pop}();t[k]=v end`;

  h[30] = `function() local n=${code}[${ip}];${ip}=${ip}+1;local args={};for i=1,n do args[n-i+1]=${pop}() end;local f=${pop}();if type(f)~="function" then local mm=${getMM}(f,"__call");if mm then table.insert(args,1,f);n=n+1;f=mm else error("attempt to call a "..type(f).." value") end end;local r;if n==0 then r={f()} else r={f(table.unpack(args,1,n))} end;${push}(r[1]) end`;

  h[31] = `function() local n=${code}[${ip}];${ip}=${ip}+1;${doReturn}=true;if n==0 then ${retN}=0 elseif n>0 then if n>${stackTop} then n=${stackTop} end;${retN}=n;${retFromStack}=true;${retTop}=${stackTop};${retBase}=${stackTop}-n else ${retN}=${stackTop};${retFromStack}=true;${retTop}=${stackTop};${retBase}=0 end end`;

  h[32] = doNonLinearJumps
    ? `function() ${ip}=bit32.bxor(${code}[${ip}],${n.jumpKey})+1 end`
    : `function() ${ip}=${code}[${ip}]+1 end`;

  h[33] = doNonLinearJumps
    ? `function() local target=bit32.bxor(${code}[${ip}],${n.jumpKey});${ip}=${ip}+1;if not ${pop}() then ${ip}=target+1 end end`
    : `function() local target=${code}[${ip}];${ip}=${ip}+1;if not ${pop}() then ${ip}=target+1 end end`;

  h[34] = `function() local n=${code}[${ip}];${ip}=${ip}+1;for _=1,n do ${pop}() end end`;

  h[35] = `function() local pi=${code}[${ip}]\n${ip}=${ip}+1\nlocal P=${protos}[pi]\nif P then\nlocal _r,Kp,Cp=${run},P.${pK} or ${K},P.${pC} or {}\nlocal nU={}\nif P.${pU} then for ui,ud in ipairs(P.${pU}) do local iL,idx=ud[1],ud[2]\nif iL==1 then nU[ui]=${boxLocal}(idx) else nU[ui]=${upvalues}[idx+1] end end end\nlocal nP=P.${pN} or 0\n${push}(function(...)\nlocal a={...}\nlocal ac=select("#",...)\nlocal L={}\nL.n=nP\nfor i=1,(ac<nP and ac or nP) do L[i-1]=a[i] end\nlocal va={}\nif ac>nP then for i=nP+1,ac do va[i-nP]=a[i] end end\nva.n=ac-nP\nreturn _r(Kp,Cp,${env},P.${pP} or {},L,nU,va)\nend)\nelse ${push}(nil) end end`;

  h[36] = `function() ${push}(${top}()) end`;

  h[37] = `function() local ui=${code}[${ip}];${ip}=${ip}+1;local box=${upvalues}[ui+1];if box then ${push}(box[1]) else ${push}(nil) end end`;

  h[38] = `function() local ui=${code}[${ip}];${ip}=${ip}+1;local box=${upvalues}[ui+1];if box then box[1]=${pop}() else ${pop}() end end`;

  h[39] = `function() local na=${code}[${ip}];${ip}=${ip}+1;local nr=${code}[${ip}];${ip}=${ip}+1;local args={};for i=1,na do args[na-i+1]=${pop}() end;local f=${pop}();if type(f)~="function" then local mm=${getMM}(f,"__call");if mm then table.insert(args,1,f);na=na+1;f=mm else error("attempt to call a "..type(f).." value") end end;local r;if na==0 then r=table.pack(f()) else r=table.pack(f(table.unpack(args,1,na))) end;local rn=nr<0 and r.n or nr;for i=1,rn do ${push}(r[i]) end end`;

  h[40] = `function() local n=${code}[${ip}];${ip}=${ip}+1;if n<0 then for i=1,${varargCount} do ${push}(${varargs}[i]) end else for i=1,n do ${push}(${varargs}[i]) end end end`;

  h[41] = `function() local n=${code}[${ip}];${ip}=${ip}+1;local args={};for j=n,1,-1 do args[j]=${pop}() end;local f=${pop}();if type(f)~="function" then local mm=${getMM}(f,"__call");if mm then table.insert(args,1,f);n=n+1;f=mm end end;${doReturn}=true;${retPack}=table.pack(f(table.unpack(args,1,n))) end`;

  h[42] = doNonLinearJumps
    ? `function() local off=bit32.bxor(${code}[${ip}],${n.jumpKey});${ip}=${ip}+1;local step=${pop}();local limit=${pop}();local init=${pop}();${push}(init);${push}(limit);${push}(step);if step>=0 then if init>limit then ${ip}=off+1 end else if init<limit then ${ip}=off+1 end end end`
    : `function() local off=${code}[${ip}];${ip}=${ip}+1;local step=${pop}();local limit=${pop}();local init=${pop}();${push}(init);${push}(limit);${push}(step);if step>=0 then if init>limit then ${ip}=off+1 end else if init<limit then ${ip}=off+1 end end end`;

  h[43] = doNonLinearJumps
    ? `function() local off=bit32.bxor(${code}[${ip}],${n.jumpKey});${ip}=${ip}+1;local step=${stack}[${stackTop}];local i=${stack}[${stackTop}-2]+step;${stack}[${stackTop}-2]=i;local limit=${stack}[${stackTop}-1];if step>=0 then if i<=limit then ${ip}=off+1 end else if i>=limit then ${ip}=off+1 end end end`
    : `function() local off=${code}[${ip}];${ip}=${ip}+1;local step=${stack}[${stackTop}];local i=${stack}[${stackTop}-2]+step;${stack}[${stackTop}-2]=i;local limit=${stack}[${stackTop}-1];if step>=0 then if i<=limit then ${ip}=off+1 end else if i>=limit then ${ip}=off+1 end end end`;

  h[44] = `function() local n=${code}[${ip}];${ip}=${ip}+1;local parts={};for i=1,n do parts[n-i+1]=tostring(${pop}()) end;${push}(table.concat(parts)) end`;

  h[45] = `function() local n=${code}[${ip}];${ip}=${ip}+1;for _=1,n do ${push}(nil) end end`;

  h[46] = `function() ${callBaseTop}=${callBaseTop}+1;${callBases}[${callBaseTop}]=${stackTop} end`;

  h[47] = `function() local nr=${code}[${ip}];${ip}=${ip}+1;local base=${callBases}[${callBaseTop}];${callBaseTop}=${callBaseTop}-1;local f=${stack}[base+1];local na=${stackTop}-base-1;local args={};for i=1,na do args[i]=${stack}[base+1+i] end;${stackTop}=base;if type(f)~="function" then local mm=${getMM}(f,"__call");if mm then table.insert(args,1,f);na=na+1;f=mm else error("attempt to call a "..type(f).." value") end end;local r;if na==0 then r=table.pack(f()) else r=table.pack(f(table.unpack(args,1,na))) end;local rn=nr<0 and r.n or nr;for i=1,rn do ${push}(r[i]) end end`;

  h[48] = `function() local b,a=${pop}(),${pop}();${push}(${arithMM}(a,b,function(x,y) return math.floor(x/y) end,"__idiv")) end`;

  h[49] = `function() local slot=${code}[${ip}];${ip}=${ip}+1;local box=${localBoxes}[slot];if box then ${locals}[slot]=box[1];${localBoxes}[slot]=nil end end`;

  h[50] = `function() local startIdx=${code}[${ip}];${ip}=${ip}+1;local base=${callBases}[${callBaseTop}];${callBaseTop}=${callBaseTop}-1;local tbl=${stack}[base];local idx=startIdx;for i=base+1,${stackTop} do tbl[idx]=${stack}[i];idx=idx+1 end;${stackTop}=base;${stack}[${stackTop}]=tbl end`;

  h[51] = `function() local a=${stack}[${stackTop}];${stack}[${stackTop}]=${stack}[${stackTop}-1];${stack}[${stackTop}-1]=a end`;

  h[52] = `function() local nameIdx=${code}[${ip}];${ip}=${ip}+1;local methodName=${resolveK}(nameIdx+1);local obj=${pop}();local method=obj[methodName];${push}(obj);${push}(method);local b,a=${pop}(),${pop}();${push}(b);${push}(a) end`;

  h[53] = doNonLinearJumps
    ? `function() local nVars=${code}[${ip}];${ip}=${ip}+1;local target=bit32.bxor(${code}[${ip}],${n.jumpKey});${ip}=${ip}+1;local iter=${stack}[${stackTop}-2];local state=${stack}[${stackTop}-1];local ctl=${stack}[${stackTop}];local r={iter(state,ctl)};for i=1,nVars do ${push}(r[i]) end;if r[1]~=nil then ${stack}[${stackTop}-nVars]= r[1] else ${ip}=target+1 end end`
    : `function() local nVars=${code}[${ip}];${ip}=${ip}+1;local target=${code}[${ip}];${ip}=${ip}+1;local iter=${stack}[${stackTop}-2];local state=${stack}[${stackTop}-1];local ctl=${stack}[${stackTop}];local r={iter(state,ctl)};for i=1,nVars do ${push}(r[i]) end;if r[1]~=nil then ${stack}[${stackTop}-nVars]= r[1] else ${ip}=target+1 end end`;

  h[54] = `function() local n=${code}[${ip}];${ip}=${ip}+1;local args={};for i=1,n do args[n-i+1]=${pop}() end;local f=${pop}();local results;if n==0 then results=table.pack(pcall(f)) else results=table.pack(pcall(f,table.unpack(args,1,n))) end;local ok=results[1];${push}(ok);if ok then for i=2,results.n do ${push}(results[i]) end else ${push}(results[2]) end end`;

  h[55] = `function() local n=${code}[${ip}];${ip}=${ip}+1;local args={};for i=1,n do args[n-i+1]=${pop}() end;local handler=${pop}();local f=${pop}();local results;if n==0 then results=table.pack(xpcall(f,handler)) else results=table.pack(xpcall(f,handler,table.unpack(args,1,n))) end;local ok=results[1];${push}(ok);for i=2,results.n do ${push}(results[i]) end end`;

  h[56] = `function() local iS=${code}[${ip}];${ip}=${ip}+1;local sS=${code}[${ip}];${ip}=${ip}+1;local vS=${code}[${ip}];${ip}=${ip}+1;local it=${getLocal}(iS);if type(it)=="table" then local ok2,mt=pcall(getmetatable,it);if ok2 and type(mt)=="table" and mt.__iter then local fn,st,ctrl=mt.__iter(it);${setLocal}(iS,fn);${setLocal}(sS,st);${setLocal}(vS,ctrl) elseif ok2 and type(mt)=="table" and mt.__call then else ${setLocal}(iS,next);${setLocal}(sS,it);${setLocal}(vS,nil) end end end`;

  h[57] = `function() local a=${code}[${ip}];${ip}=${ip}+1;local b=${code}[${ip}];${ip}=${ip}+1;local c=${code}[${ip}];${ip}=${ip}+1;${setLocal}(c,${getLocal}(a)+${getLocal}(b)) end`;

  h[58] = `function() local a=${code}[${ip}];${ip}=${ip}+1;local b=${code}[${ip}];${ip}=${ip}+1;local c=${code}[${ip}];${ip}=${ip}+1;${setLocal}(c,${getLocal}(a)-${getLocal}(b)) end`;

  h[59] = `function() local a=${code}[${ip}];${ip}=${ip}+1;local b=${code}[${ip}];${ip}=${ip}+1;local c=${code}[${ip}];${ip}=${ip}+1;${setLocal}(c,${getLocal}(a)*${getLocal}(b)) end`;

  h[60] = `function() local k=${code}[${ip}];${ip}=${ip}+1;local s=${code}[${ip}];${ip}=${ip}+1;${setLocal}(s,${resolveK}(k+1)) end`;

  h[61] = `function() local a=${code}[${ip}];${ip}=${ip}+1;local b=${code}[${ip}];${ip}=${ip}+1;${setLocal}(b,${getLocal}(a)) end`;

  h[62] = `function() local a=${code}[${ip}];${ip}=${ip}+1;local k=${code}[${ip}];${ip}=${ip}+1;local c=${code}[${ip}];${ip}=${ip}+1;${setLocal}(c,${getLocal}(a)+${resolveK}(k+1)) end`;

  h[63] = `function() local a=${code}[${ip}];${ip}=${ip}+1;local b=${code}[${ip}];${ip}=${ip}+1;local c=${code}[${ip}];${ip}=${ip}+1;${setLocal}(c,${getLocal}(a)..${getLocal}(b)) end`;

  h[67] = `function() local _a=${code}[${ip}];${ip}=${ip}+1;if ${n.ctxBit}==0 then ${push}(${getLocal}(_a)) else ${push}(${resolveK}(_a+1)) end end`;

  h[64] = `function() local _=${stackTop} end`;

  h[65] = `function() local _a=${code}[${ip}];${ip}=${ip}+1;local _=${stack}[_a] or 0 end`;

  h[66] = `function() local _a=${code}[${ip}];${ip}=${ip}+1;local _b=${code}[${ip}];${ip}=${ip}+1;local _=bit32.bxor(_a,_b) end`;

  return h;
}

function generateFakeHandlers(n: NameMap, count: number, usedOps: Set<number>, hxkName: string = ""): string[] {
  const fakes: string[] = [];
  let nextFake = 64;
  for (let i = 0; i < count; i++) {
    while (usedOps.has(nextFake)) nextFake++;
    const op = nextFake++;
    const body = [
      `function() local _=${n.stackTop} or 0;_=_+1 end`,
      `function() local _={};_[1]=${n.ip};_=nil end`,
      `function() local _=bit32.bxor(${n.ip},0xFF) end`,
      `function() local _=${n.stackTop};_=_ and 0 or 1 end`,
      `function() local _=math.floor(${n.ip}/2) end`,
      `function() local _=type(${n.stack}) end`,
      `function() local _=tostring(${n.ip}) end`,
    ];
    const idx = hxkName ? `bit32.bxor(${op},${hxkName})` : `${op}`;
    fakes.push(`${n.handlers}[${idx}]=${body[i % body.length]}`);
  }
  return fakes;
}

function generateJunkCode(vmNames?: { ip?: string; stackTop?: string; code?: string; stack?: string; handlers?: string; stateAcc?: string }): string[] {
  const result: string[] = [];
  const count = 2 + Math.floor(rng() * 3);
  const r1 = Math.floor(rng() * 500) + 1;
  const r2 = Math.floor(rng() * 500) + 1;

  const impossibleVal = 0xDEAD + Math.floor(rng() * 0xFFFF);

  for (let i = 0; i < count; i++) {
    const v = randomName(1)
    const v2 = randomName(1)

    if (vmNames && vmNames.ip && rng() > 0.2) {
      const { ip, stackTop, code, stack, handlers, stateAcc } = vmNames;
      const smartPick = Math.floor(rng() * 10);

      if (smartPick === 0 && code && ip) {

        result.push(`do local ${v}=${code}[${ip}] or 0;local ${v2}=bit32.bxor(${v},${toHexInt(r1)});${v2}=nil end`);
      } else if (smartPick === 1 && stackTop) {

        result.push(`if ${stackTop}<0 then local ${v}=${r1}+${r2};${stackTop}=${v} end`);
      } else if (smartPick === 2 && stack && stackTop) {

        result.push(`do local ${v}={};${v}[bit32.band(${stackTop},0x7)]=${r1};${v}=nil end`);
      } else if (smartPick === 3 && handlers) {

        result.push(`do local ${v}=${handlers}[${Math.floor(rng() * 200)}];if ${v} and false then ${v}() end end`);
      } else if (smartPick === 4 && stateAcc) {

        result.push(`if bit32.band(${stateAcc},0xFFFF)==${toHexInt(impossibleVal)} then local ${v}=0 end`);
      } else if (smartPick === 5 && ip) {

        result.push(`do local ${v}=bit32.lrotate(${ip},${3 + Math.floor(rng() * 10)});${v}=bit32.bxor(${v},${toHexInt(r1)});${v}=nil end`);
      } else if (smartPick === 6 && code && ip) {

        result.push(`do local ${v}=${code}[${ip}+${Math.floor(rng() * 3)}] or 0;local ${v2}=bit32.band(${v},0xFF) end`);
      } else if (smartPick === 7 && stackTop) {

        result.push(`do local ${v}=${stackTop};if ${v}>${toHexInt(0xFFFF)} then ${v}=0 end end`);
      } else if (smartPick === 8 && ip && stateAcc) {

        result.push(`do local ${v}=bit32.bxor(${ip},${stateAcc});${v}=bit32.lrotate(${v},7) end`);
      } else {

        result.push(`do local ${v};pcall(function() ${v}=bit32.band(${toHexInt(r1)},${toHexInt(r2)}) end) end`);
      }
    } else {

      const pick = Math.floor(rng() * 6);
      if (pick === 0) result.push(`local ${v}=bit32.bxor(${toHexInt(r1)},${toHexInt(r2)})`);
      else if (pick === 1) result.push(`do local ${v}={};${v}[${Math.floor(rng()*5)+1}]=bit32.band(${toHexInt(r1)},${toHexInt(r2)});${v}=nil end`);
      else if (pick === 2) result.push(`local ${v}=bit32.lrotate(${r1},${Math.floor(rng()*20)+1})`);
      else if (pick === 3) result.push(`do local ${v}=pcall(function() return ${r1}+${r2} end) end`);
      else if (pick === 4) result.push(`local ${v}=select(1,${r1},${r2})`);
      else result.push(`local ${v}=type(${r1})=="number" and ${r2} or ${r1}`);
    }
  }
  return result;
}

function computeCodeHash(code: number[]): number {
  let hash = 0;
  for (const v of code) {
    const uv = v >= 0 ? v : (v + 0x100000000);
    hash = (hash ^ uv) >>> 0;
    hash = ((hash << 7) | (hash >>> 25)) >>> 0;
  }
  return hash >>> 0;
}

function buildIntegrityBlock(
  n: NameMap,
  code: number[],
  codeHash: number,
  protoKeys: { pK: string; pC: string; pP: string; pU: string; pN: string },
): string[] {
  const lines: string[] = [];
  const poison = randomName(5);
  const trap = randomName(5);
  const digest = randomName(5);
  const b = randomName(4);
  const f = randomName(4);
  const s = randomName(4);
  const t = randomName(4);
  const expected: string[] = [];
  const sentinel = Array.from({ length: 8 }, () => 32 + Math.floor(rng() * 90));

  lines.push(`local ${poison}=0`);
  lines.push(`local function ${trap}() ${poison}=${poison}+1;for _i=1,#${n.code} do ${n.code}[_i]=0 end;for _p=1,#${n.protos} do local _q=${n.protos}[_p];if type(_q)=="table" and type(_q.${protoKeys.pC})=="table" then for _i=1,#_q.${protoKeys.pC} do _q.${protoKeys.pC}[_i]=0 end end end;error(string.char(${sentinel.join(",")}),0) end`);
  lines.push(`local ${b}=string.byte;local ${f}=math.floor;local ${s}=string.sub;local ${t}=type`);
  lines.push(`if ${b}("AZ",1)~=65 or ${f}(1.75)~=1 or ${s}("aAZb",2,3)~="AZ" then ${trap}() end`);
  lines.push(`if ${t}(debug)=="table" and ${t}(debug.gethook)=="function" then local _m=debug.gethook();if ${t}(_m)=="string" then local _c=${b}(_m,1);if _c==99 or _c==108 or _c==114 or _c==67 or _c==76 or _c==82 then ${trap}() end end end`);
  lines.push(`if ${t}(hookfunction)=="function" or ${t}(hookmetamethod)=="function" or ${t}(replacecosure)=="function" then ${trap}() end`);
  lines.push(`local function ${digest}() local _h=0;for _i=1,#${n.code} do local _v=${n.code}[_i];if _v<0 then _v=_v+0x100000000 end;_h=bit32.bxor(_h,_v);_h=bit32.lrotate(_h,7) end;return _h end`);

  const len = code.length;
  if (len >= 4) {
    const span = Math.max(1, Math.floor(len / 5));
    for (let k = 0; k < 4; k++) {
      const index = Math.min(len, k * span + 1 + (Math.floor(rng() * Math.max(1, span - 1)) % Math.max(1, span)));
      expected.push(`${n.code}[${index}]~=(${code[index - 1]})`);
    }
    lines.push(`if not ${n.initLocals} then if ${digest}()~=${codeHash} or ${expected.join(" or ")} then ${trap}() end end`);
  } else {
    lines.push(`if not ${n.initLocals} then if ${digest}()~=${codeHash} then ${trap}() end end`);
  }
  return lines;
}

function randomOpaqueTrue(vmNames?: { ip?: string; stackTop?: string; handlers?: string; stateAcc?: string; code?: string }): string {
  const staticPool = [
    `math.floor(math.pi)==3`,
    `type(type)=="function"`,
    `select("#",1,2)>0`,
    `bit32.band(0xFF,0xFF)==0xFF`,
    `type(pcall)=="function"`,
    `math.abs(-1)==1`,
    `#""==0`,
    `type("")=="string"`,
    `1+1==2`,
    `not not true`,
    `type(0)=="number"`,
    `bit32.bor(0,0)==0`,
    `tostring(1)=="1"`,
    `type(math)=="table"`,
    `math.max(0,1)==1`,
    `type(nil)=="nil"`,
  ];

  const dynamicPool: string[] = [];
  if (vmNames) {
    const { ip, stackTop, handlers, stateAcc, code } = vmNames;
    if (stateAcc) {

      dynamicPool.push(`bit32.bxor(${stateAcc},${stateAcc})==0`);

      dynamicPool.push(`bit32.band(${stateAcc},0)==0`);

      dynamicPool.push(`bit32.bor(${stateAcc},${stateAcc})==${stateAcc}`);
    }
    if (stackTop) {

      dynamicPool.push(`${stackTop}>=0`);

      dynamicPool.push(`type(${stackTop})=="number"`);
    }
    if (handlers) {

      dynamicPool.push(`type(${handlers})=="table"`);
    }
    if (ip) {

      dynamicPool.push(`${ip}>0`);

      dynamicPool.push(`${ip}==${ip}`);
    }
    if (code) {

      dynamicPool.push(`type(${code})=="table"`);
    }
  }

  const useDynamic = dynamicPool.length > 0 && rng() > 0.4;
  const base = useDynamic
    ? dynamicPool[Math.floor(rng() * dynamicPool.length)]
    : staticPool[Math.floor(rng() * staticPool.length)];

  const r = Math.floor(rng() * 200) + 1;
  const wrapStyle = Math.floor(rng() * 4);
  if (wrapStyle === 0) return base;
  if (wrapStyle === 1) return `(${r}+${r}==${r*2} and ${base})`;
  if (wrapStyle === 2) return `(${base} and ${r}==${r})`;

  const extra = staticPool[Math.floor(rng() * staticPool.length)];
  return `(${base} and ${extra})`;
}

function generateAntiDebugChecks(): string[] {
  const checks: string[] = [];
  const flag = randomName(3);
  checks.push(`local ${flag}=false`);

  const allChecks: string[] = [];
  const r1 = Math.floor(rng() * 200) + 50;
  const t1 = randomName(3);
  allChecks.push(`if type(pcall)~="function" then ${flag}=true end`);
  allChecks.push(`if type(select)~="function" then ${flag}=true end`);
  allChecks.push(`if type(type)~="function" then ${flag}=true end`);
  allChecks.push(`if select("#",pcall(function() end))~=2 then ${flag}=true end`);
  allChecks.push(`if type(tostring)~="function" then ${flag}=true end`);
  allChecks.push(`if type(rawget)~="function" then ${flag}=true end`);
  allChecks.push(`do local ${t1}=(type(tick)=="function" and tick()) or 0;local _=0;for _i=1,${r1} do _=_+1 end;if ${t1}>0 and ((type(tick)=="function" and tick()) or 0)-${t1}>0.1 then ${flag}=true end end`);

  for (let si = allChecks.length - 1; si > 0; si--) {
    const sj = Math.floor(rng() * (si + 1));
    [allChecks[si], allChecks[sj]] = [allChecks[sj], allChecks[si]];
  }
  const pickCount = 2 + Math.floor(rng() * 2);
  for (let ci = 0; ci < pickCount && ci < allChecks.length; ci++) {
    checks.push(allChecks[ci]);
  }
  return checks;
}

function minify(code: string): string {

  code = code.replace(/--[^\n]*/g, "");

  code = code.replace(/\n+/g, " ");

  code = code.replace(/ {2,}/g, " ");
  return code.trim();
}

function buildVMFunction(
  n: NameMap,
  opcodeEncode: number[],
  level: VMGenLevel,
  encodeStrings: boolean,
  xorKey: number = 0,
  xorStep: number = 0,
  codeXorKey: number = 0,
  codeHash: number = 0,
  lazyBaseKey: number = 0,
  lazyKeyPrime: number = 0,
  ctxInit: number = 0,
  ctxPrime: number = 0,
  jumpKeyVal: number = 0,
  protoKeys: { pK: string; pC: string; pP: string; pU: string; pN: string } = { pK: "K", pC: "C", pP: "P", pU: "U", pN: "nParams" },
  cipherSeeds?: [number, number, number],
  doMutation: boolean = false,
  doPooling: boolean = false,
  poolsVarName: string = "",
  integrityBlock: string[] = [],
): string {
  const doLazyDecode = lazyBaseKey !== 0;
  const doStringPools = poolsVarName !== "";
  const doContextOps = ctxInit !== 0;
  const doJumpEnc = jumpKeyVal !== 0;
  const doMultiLayer = !!cipherSeeds;
  const handlers = buildHandlerTemplates(n, doJumpEnc, protoKeys);
  const lines: string[] = [];

  if (doStringPools) {
    lines.push(`local ${poolsVarName}`);
  }

  const poolStk = doPooling ? randomName(3) : "";
  const poolLoc = doPooling ? randomName(3) : "";
  const poolCb = doPooling ? randomName(3) : "";
  const poolMax = 16;
  if (doPooling) {
    lines.push(`local ${poolStk}={}`);
    lines.push(`local ${poolLoc}={}`);
    lines.push(`local ${poolCb}={}`);
  }

  lines.push(`local function ${n.run}(${n.K},${n.code},${n.env},${n.protos},${n.initLocals},${n.upvalues},${n.varargs})`);
  lines.push(`${n.protos}=${n.protos} or {}`);
  lines.push(`${n.upvalues}=${n.upvalues} or {}`);
  lines.push(`${n.varargs}=${n.varargs} or {}`);
  lines.push(`local ${n.varargCount}=${n.varargs}.n or #${n.varargs}`);

  if (doLazyDecode) {

    const bk = toHexInt(lazyBaseKey >>> 0);
    const kp = toHexInt(lazyKeyPrime >>> 0);

    if (doMutation) {

      const decFn = randomName(4);
      lines.push(`local ${decFn}=function(_e,_dk,_s) if _s==0 then return bit32.bxor(_e,_dk) elseif _s==1 then return (_e-_dk+256)%256 elseif _s==2 then return bit32.bxor(_e,bit32.band(bit32.bor(bit32.lshift(_dk,3),bit32.rshift(_dk,5)),0xFF)) else return (_e-bit32.bxor(_dk,0xAA)+256)%256 end end`);

      lines.push(`local function ${n.resolveK}(_idx)`);
      lines.push(`local _v=${n.K}[_idx]`);
      lines.push(`if type(_v)~="table" then return _v end`);
      lines.push(`if #_v==0 then return "" end`);

      lines.push(`if _v[1]==-999 then local _r=bit32.bxor(_v[2],_v[3]);${n.K}[_idx]=_r;return _r end`);

      lines.push(`local _k=bit32.bxor(${bk},_idx*${kp})`);
      lines.push(`local _st=bit32.band(bit32.rshift(_k,16),3)`);

      if (doStringPools) {
        lines.push(`if _v[1]==-998 then local _pl=${poolsVarName}[_v[2]];local _off=_v[3];local _ol=_v[4];local _t={}`);
        lines.push(`for _j=1,_ol do local _dk=bit32.band(_k,0xFF);local _b=${decFn}(_pl[_off+_j-1],_dk,_st);_t[_j]=_b;_k=bit32.lrotate(bit32.bxor(_k,_b),7) end`);
        lines.push(`return string.char(table.unpack(_t)) end`);
      }

      lines.push(`if _v[1]<0 then`);
      lines.push(`local _nF=-_v[1];local _fS=_v[2];local _oL=_v[4];local _hd=4+_nF;local _t={};local _ti=0`);
      lines.push(`for _fi=1,_nF do local _sp=_v[4+_fi];local _off=_hd+(_sp-1)*_fS`);
      lines.push(`for _bi=1,_fS do _ti=_ti+1;local _dk=bit32.band(_k,0xFF);local _b=${decFn}(_v[_off+_bi],_dk,_st);if _ti<=_oL then _t[_ti]=_b end;_k=bit32.lrotate(bit32.bxor(_k,_b),7) end end`);
      lines.push(`return string.char(table.unpack(_t,1,_oL))`);
      lines.push(`end`);

      lines.push(`local _t={}`);
      lines.push(`for _j=1,#_v do local _dk=bit32.band(_k,0xFF);local _b=${decFn}(_v[_j],_dk,_st);_t[_j]=_b;_k=bit32.lrotate(bit32.bxor(_k,_b),7) end`);
      lines.push(`return string.char(table.unpack(_t))`);
      lines.push(`end`);
    } else {

      lines.push(`local function ${n.resolveK}(_idx)`);
      lines.push(`local _v=${n.K}[_idx]`);
      lines.push(`if type(_v)~="table" then return _v end`);
      lines.push(`if #_v==0 then return "" end`);

      lines.push(`if _v[1]==-999 then local _r=bit32.bxor(_v[2],_v[3]);${n.K}[_idx]=_r;return _r end`);
      lines.push(`local _k=bit32.bxor(${bk},_idx*${kp})`);

      if (doStringPools) {
        lines.push(`if _v[1]==-998 then local _pl=${poolsVarName}[_v[2]];local _off=_v[3];local _ol=_v[4];local _t={}`);
        lines.push(`for _j=1,_ol do local _dk=bit32.band(_k,0xFF);local _b=bit32.bxor(_pl[_off+_j-1],_dk);_t[_j]=_b;_k=bit32.lrotate(bit32.bxor(_k,_b),7) end`);
        lines.push(`return string.char(table.unpack(_t)) end`);
      }

      lines.push(`if _v[1]<0 then`);
      lines.push(`local _nF=-_v[1];local _fS=_v[2];local _oL=_v[4];local _hd=4+_nF;local _t={};local _ti=0`);
      lines.push(`for _fi=1,_nF do local _sp=_v[4+_fi];local _off=_hd+(_sp-1)*_fS`);
      lines.push(`for _bi=1,_fS do _ti=_ti+1;local _dk=bit32.band(_k,0xFF);local _b=bit32.bxor(_v[_off+_bi],_dk);if _ti<=_oL then _t[_ti]=_b end;_k=bit32.lrotate(bit32.bxor(_k,_b),7) end end`);
      lines.push(`return string.char(table.unpack(_t,1,_oL))`);
      lines.push(`end`);

      lines.push(`local _t={}`);
      lines.push(`for _j=1,#_v do local _dk=bit32.band(_k,0xFF);local _b=bit32.bxor(_v[_j],_dk);_t[_j]=_b;_k=bit32.lrotate(bit32.bxor(_k,_b),7) end`);
      lines.push(`return string.char(table.unpack(_t))`);
      lines.push(`end`);
    }

  } else {

    lines.push(`local function ${n.resolveK}(_idx) return ${n.K}[_idx] end`);

    if (encodeStrings) {

      const keyExpr = `bit32.band(${xorKey}+(_j-1)*${xorStep}+(_i-1),0xFF)`;
      const ce = `bit32.bxor(_v[_j],${keyExpr})`;

      const keyExprF = `bit32.band(${xorKey}+_p*${xorStep}+(_i-1),0xFF)`;
      const cef = `bit32.bxor(_v[_fi][_j],${keyExprF})`;

      const decBody = `if type(_v)=="table" then local _s="";if type(_v[1])=="table" then local _p=0;for _fi=1,#_v do for _j=1,#_v[_fi] do _s=_s..string.char(${cef});_p=_p+1 end end else for _j=1,#_v do _s=_s..string.char(${ce}) end end`;
      lines.push(`for _i,_v in ipairs(${n.K}) do ${decBody};${n.K}[_i]=_s end end`);

      const dpName = level === "debug" ? "_decProtos" : randomName(5);
      lines.push(`local function ${dpName}(ps) for _,p in ipairs(ps) do if p.K then for _i,_v in ipairs(p.K) do ${decBody};p.K[_i]=_s end end end;if p.P then ${dpName}(p.P) end end end`);
      lines.push(`${dpName}(${n.protos})`);
    }
  }

  if (doMultiLayer && cipherSeeds) {

    const _decFn = randomName(5);
    const s1 = toHexInt(cipherSeeds[0] >>> 0);
    const s2 = toHexInt(cipherSeeds[1] >>> 0);
    const s3 = toHexInt(cipherSeeds[2] >>> 0);
    lines.push(`local function ${_decFn}(_enc)`);

    lines.push(`local _b={};for _i=1,#_enc do _b[_i]=string.byte(_enc,_i) end;local _len=#_b`);

    lines.push(`local _pv=bit32.band(${s3},0xFF);for _i=1,_len do local _c=_b[_i];_b[_i]=bit32.bxor(_c,_pv);_pv=_c end`);

    lines.push(`local _ka=bit32.band(${s2},0xFF);local _kb=bit32.band(bit32.rshift(${s2},8),0xFF);for _i=1,_len do _b[_i]=(_b[_i]-_ka+256)%256;local _t=(_ka+_kb)%256;_ka=_kb;_kb=_t end`);

    lines.push(`local _cs=${s1};for _i=1,_len do _b[_i]=bit32.bxor(_b[_i],bit32.band(_cs,0xFF));if _cs%2==0 then _cs=bit32.rshift(_cs,1) else _cs=bit32.band(_cs*3+1,0x7FFFFFFF) end;if _cs<=1 then _cs=bit32.bor(bit32.bxor(${s1},_i),2) end end`);

    lines.push(`local _r={};local _p=1;while _p<=_len do local _v=_b[_p]`);
    lines.push(`if _v==255 then _r[#_r+1]=-1;_p=_p+1`);
    lines.push(`elseif _v<128 then _r[#_r+1]=_v;_p=_p+1`);
    lines.push(`elseif _v<192 then _r[#_r+1]=(_v-128)*256+_b[_p+1];_p=_p+2`);
    lines.push(`elseif _v<224 then _r[#_r+1]=(_v-192)*65536+_b[_p+1]*256+_b[_p+2];_p=_p+3`);
    lines.push(`else _r[#_r+1]=(_v-224)*16777216+_b[_p+1]*65536+_b[_p+2]*256+_b[_p+3];_p=_p+4 end end`);
    lines.push(`return _r end`);

    lines.push(`if type(${n.code})=="string" then ${n.code}=${_decFn}(${n.code}) end`);

    const _decProtos = randomName(5);
    lines.push(`local function ${_decProtos}(_ps) for _,_p in ipairs(_ps) do if type(_p.${protoKeys.pC})=="string" then _p.${protoKeys.pC}=${_decFn}(_p.${protoKeys.pC}) end;if _p.${protoKeys.pP} then ${_decProtos}(_p.${protoKeys.pP}) end end end`);
    lines.push(`${_decProtos}(${n.protos})`);
  } else if (codeXorKey) {

    lines.push(`if not ${n.code}[0] then for _i=1,#${n.code} do if ${n.code}[_i]>=0 then ${n.code}[_i]=bit32.bxor(${n.code}[_i],${codeXorKey}) end end;${n.code}[0]=true end`);
    const dcpName = level === "debug" ? "_decCode" : randomName(5);
    lines.push(`local function ${dcpName}(ps) for _,p in ipairs(ps) do if p.C and not p.C[0] then for _i=1,#p.C do if p.C[_i]>=0 then p.C[_i]=bit32.bxor(p.C[_i],${codeXorKey}) end end;p.C[0]=true end;if p.P then ${dcpName}(p.P) end end end`);
    lines.push(`${dcpName}(${n.protos})`);
  }

  if (codeHash) lines.push(...integrityBlock);

  if (doPooling) {

    lines.push(`local ${n.stack}=table.remove(${poolStk}) or (table.create and table.create(64,nil) or {})`);
    lines.push(`local ${n.locals}=table.remove(${poolLoc}) or (table.create and table.create(32,nil) or {})`);
    lines.push(`local ${n.callBases}=table.remove(${poolCb}) or (table.create and table.create(8,nil) or {})`);
  } else {
    lines.push(`local ${n.stack}={}`);
    lines.push(`local ${n.locals}={}`);
    lines.push(`local ${n.callBases}={}`);
  }
  lines.push(`local ${n.stackTop}=0`);
  lines.push(`local ${n.localBoxes}={}`);
  lines.push(`local ${n.ip}=1`);
  lines.push(`local ${n.callBaseTop}=0`);
  lines.push(`local ${n.doReturn}=false`);
  lines.push(`local ${n.retFromStack}=false`);
  lines.push(`local ${n.retBase}=0`);
  lines.push(`local ${n.retTop}=0`);
  lines.push(`local ${n.retN}=0`);
  lines.push(`local ${n.retPack}=nil`);
  lines.push(`local ${n.ctxBit}=0`);
  if (doJumpEnc) {
    lines.push(`local ${n.jumpKey}=${toHexInt(jumpKeyVal)}`);
  }

  lines.push(`if ${n.initLocals} then for _k=0,(${n.initLocals}.n or 0)-1 do ${n.locals}[_k]=${n.initLocals}[_k] end end`);

  if (level === "max") {
    const incVariants = [
      `${n.stackTop}=${n.stackTop}-(-(1))`,
      `${n.stackTop}=${n.stackTop}+bit32.band(1,0xFF)`,
      `${n.stackTop}=${n.stackTop}+bit32.rshift(2,1)`,
      `${n.stackTop}=${n.stackTop}+(2-1)`,
    ];
    const decVariants = [
      `${n.stackTop}=${n.stackTop}+(-(1))`,
      `${n.stackTop}=${n.stackTop}-bit32.band(1,0xFF)`,
      `${n.stackTop}=${n.stackTop}-(2-1)`,
      `${n.stackTop}=${n.stackTop}+(-bit32.band(1,0xFF))`,
    ];
    const inc = incVariants[Math.floor(rng() * incVariants.length)];
    const dec = decVariants[Math.floor(rng() * decVariants.length)];
    lines.push(`local function ${n.push}(v) ${inc};${n.stack}[${n.stackTop}]=v end`);
    lines.push(`local function ${n.pop}() local v=${n.stack}[${n.stackTop}];${n.stack}[${n.stackTop}]=nil;${dec};return v end`);
  } else {
    lines.push(`local function ${n.push}(v) ${n.stackTop}=${n.stackTop}+1;${n.stack}[${n.stackTop}]=v end`);
    lines.push(`local function ${n.pop}() local v=${n.stack}[${n.stackTop}];${n.stack}[${n.stackTop}]=nil;${n.stackTop}=${n.stackTop}-1;return v end`);
  }
  lines.push(`local function ${n.top}() return ${n.stack}[${n.stackTop}] end`);

  lines.push(`local function ${n.getLocal}(slot) local box=${n.localBoxes}[slot];if box then return box[1] end;return ${n.locals}[slot] end`);
  lines.push(`local function ${n.setLocal}(slot,val) local box=${n.localBoxes}[slot];if box then box[1]=val else ${n.locals}[slot]=val end end`);
  lines.push(`local function ${n.boxLocal}(slot) if not ${n.localBoxes}[slot] then ${n.localBoxes}[slot]={${n.locals}[slot]} end;return ${n.localBoxes}[slot] end`);

  lines.push(`local function ${n.getMM}(obj,name) local ok,mt=pcall(getmetatable,obj);if ok and mt and type(mt)=="table" then return rawget(mt,name) end;return nil end`);
  lines.push(`local function ${n.arithMM}(a,b,op,name) if type(a)=="number" and type(b)=="number" then return op(a,b) end;local ok,r=pcall(op,a,b);if ok then return r end;local mm=${n.getMM}(a,name) or ${n.getMM}(b,name);if mm then return mm(a,b) end;return op(a,b) end`);

  lines.push(`local ${n.handlers}={}`);

  const handlerXorKey = level === "max" ? (1 + Math.floor(rng() * 0xFFFE)) : 0;
  const hxk = randomName(3);
  if (handlerXorKey) {
    lines.push(`local ${hxk}=${handlerXorKey}`);
  }

  const pushAliases: string[] = [n.push];
  const popAliases: string[] = [n.pop];
  if (level === "max") {
    for (let ai = 0; ai < 2; ai++) {
      const pa = randomName(3);
      const qa = randomName(3);
      pushAliases.push(pa);
      popAliases.push(qa);
      lines.push(`local ${pa}=${n.push}`);
      lines.push(`local ${qa}=${n.pop}`);
    }
  }

  const handlerSetter = randomName(4);
  if (level === "max") {
    if (handlerXorKey) {
      lines.push(`local function ${handlerSetter}(_k,_f) ${n.handlers}[bit32.bxor(_k,${hxk})]=_f end`);
    } else {
      lines.push(`local function ${handlerSetter}(_k,_f) ${n.handlers}[_k]=_f end`);
    }
  }

  const usedOps = new Set<number>();
  const handlerAssignments: string[] = [];

  const inlineBodies: Map<number, string> = new Map();
  for (let realOp = 0; realOp < 68; realOp++) {
    if (!handlers[realOp]) continue;
    const shuffledOp = opcodeEncode[realOp];
    usedOps.add(shuffledOp);
    let h = handlers[realOp];

    if (level === "max" && pushAliases.length > 1) {
      const pu = pushAliases[Math.floor(rng() * pushAliases.length)];
      const po = popAliases[Math.floor(rng() * popAliases.length)];
      if (pu !== n.push) h = h.split(n.push + '(').join(pu + '(');
      if (po !== n.pop) h = h.split(n.pop + '(').join(po + '(');
    }
    if (level === "max" && rng() > 0.3) {

      const dv = randomName(2);
      const noises = [
        `local ${dv}=${n.stackTop}`,
        `local ${dv}=${n.ip}`,
        `local ${dv}=bit32.band(${n.ip},0xFF)`,
        `local ${dv}=type(${n.stack})`,
        `local ${dv}=${n.code}[${n.ip}] or 0`,
      ];
      const noise = noises[Math.floor(rng() * noises.length)];
      h = h.replace('function()', `function() ${noise}\n`);
    }

    if (level === "max") {
      let body = h;

      const fnMatch = body.match(/^function\(\)\s*([\s\S]*)\s*end$/);
      if (fnMatch) {
        inlineBodies.set(shuffledOp, fnMatch[1].trim());
      }
    }

    if (level === "max") {
      const style = Math.floor(rng() * 4);
      const xIdx = handlerXorKey ? `bit32.bxor(${shuffledOp},${hxk})` : `${shuffledOp}`;
      if (style === 0) {

        handlerAssignments.push(`${n.handlers}[${xIdx}]=${h}`);
      } else if (style === 1) {

        handlerAssignments.push(`${handlerSetter}(${shuffledOp},${h})`);
      } else if (style === 2) {

        const tmpH = randomName(3);
        handlerAssignments.push(`do local ${tmpH}=${h};${n.handlers}[${xIdx}]=${tmpH} end`);
      } else {

        const tmpH = randomName(3);
        const jv = randomName(2);
        handlerAssignments.push(`do local ${jv}=${Math.floor(rng()*9999)};local ${tmpH}=${h};${n.handlers}[${xIdx}]=${tmpH} end`);
      }
    } else {
      handlerAssignments.push(`${n.handlers}[${shuffledOp}]=${h}`);
    }
  }

  const detFlag = level === "max" ? randomName(4) : "";
  const sigTable = level === "max" ? randomName(4) : "";
  const punishDelay = level === "max" ? randomName(3) : "";

  if (level === "max") {

    lines.push(...generateAntiDebugChecks());

    const groupCount = 3 + Math.floor(rng() * 3);
    const shuffledAssignments = [...handlerAssignments].sort(() => rng() - 0.5);
    const groupSize = Math.ceil(shuffledAssignments.length / groupCount);
    for (let g = 0; g < groupCount; g++) {
      const start = g * groupSize;
      const end = Math.min(start + groupSize, shuffledAssignments.length);
      if (start >= shuffledAssignments.length) break;

      lines.push(`if ${randomOpaqueTrue({ ip: n.ip, stackTop: n.stackTop, handlers: n.handlers, code: n.code })} then`);
      lines.push(`;(function()`);

      lines.push(...generateJunkCode({ ip: n.ip, stackTop: n.stackTop, code: n.code, stack: n.stack, handlers: n.handlers }));
      for (let i = start; i < end; i++) {
        lines.push(shuffledAssignments[i]);
      }
      lines.push(`end)()`);
      lines.push(`end`);

      if (g < groupCount - 1) {
        lines.push(...generateJunkCode({ ip: n.ip, stackTop: n.stackTop, code: n.code, stack: n.stack, handlers: n.handlers }));
      }
    }

    const fakeCount = 15 + Math.floor(rng() * 11);
    lines.push(...generateFakeHandlers(n, fakeCount, usedOps, handlerXorKey ? hxk : ""));

    if (handlerXorKey) {
      lines.push(`for _ak=0,127 do local _xk=bit32.bxor(_ak,${hxk});if ${n.handlers}[_xk] then ${n.handlers}[_xk+128]=${n.handlers}[_xk] end end`);
    } else {
      lines.push(`for _ak=0,67 do if ${n.handlers}[_ak] then ${n.handlers}[_ak+128]=${n.handlers}[_ak] end end`);
    }

    lines.push(`local ${detFlag}=0`);
    lines.push(`local ${punishDelay}=0`);

    const builtinNames = ["pcall","type","rawget","rawset","tostring","tonumber","select","error","setmetatable","getmetatable","rawequal","next"];
    for (let bi = builtinNames.length - 1; bi > 0; bi--) {
      const bj = Math.floor(rng() * (bi + 1));
      [builtinNames[bi], builtinNames[bj]] = [builtinNames[bj], builtinNames[bi]];
    }
    lines.push(`local ${sigTable}={}`);
    for (const b of builtinNames) {
      const sv = randomName(2);
      lines.push(`do local ${sv}=${b};if type(${sv})=="function" then ${sigTable}[${sv}]=tostring(${sv}) end end`);
    }

    const mtV = randomName(2);
    lines.push(`do local ${mtV}=getmetatable("");if not ${mtV} or type(${mtV})~="table" then ${detFlag}=${detFlag}+1 end end`);
    lines.push(`if getmetatable(0)~=nil then ${detFlag}=${detFlag}+1 end`);

    lines.push(`if select("#",pcall(function() return 1 end))~=2 then ${detFlag}=${detFlag}+1 end`);

    const slV = randomName(2);
    lines.push(`do local ${slV}=getmetatable("");if ${slV} then local _ok,_r=pcall(function() return ("\\0")[("byte")]("\\0",1) end);if not _ok or _r~=0 then ${detFlag}=${detFlag}+1 end end end`);

    const sbOk = randomName(2);
    const sbTy = randomName(2);
    lines.push(`do local ${sbOk},_g=pcall(function() return game end)`);
    lines.push(`if ${sbOk} and _g then`);
    lines.push(`local ${sbTy}=(type(typeof)=="function" and typeof(_g)) or ""`);
    lines.push(`if ${sbTy}~="" and ${sbTy}~="Instance" then ${detFlag}=${detFlag}+1 end`);
    const wpOk = randomName(2);
    lines.push(`local ${wpOk},_wp=pcall(function() return workspace.Parent end)`);
    lines.push(`if ${wpOk} and _wp~=_g then ${detFlag}=${detFlag}+1 end`);
    lines.push(`end end`);

    const tWork = 200 + Math.floor(rng() * 600);
    const tV = randomName(2);
    lines.push(`do local ${tV}=(type(tick)=="function" and tick()) or 0`);
    lines.push(`local _s=0;for _i=1,${tWork} do _s=bit32.bxor(_s,_i) end`);
    lines.push(`local _t2=(type(tick)=="function" and tick()) or 0`);
    lines.push(`if ${tV}>0 and _t2-${tV}>0.05 then ${detFlag}=${detFlag}+1 end end`);

    lines.push(`if ${detFlag}>1 then error("${seededMsg()}",0) end`);
  } else {

    for (const assignment of handlerAssignments) {
      lines.push(assignment);
    }
  }

  if (level === "max") {

    const stVar = randomName(3);
    const cycleVar = randomName(4);
    const origVar = randomName(4);
    const dv1 = randomName(2);
    const dv2 = randomName(2);
    const dispMode = randomName(3);
    const S_RUN = 10 + Math.floor(rng() * 90);
    const S_DEAD1 = 200 + Math.floor(rng() * 90);
    const S_DEAD2 = 400 + Math.floor(rng() * 90);
    const S_DEAD3 = 600 + Math.floor(rng() * 90);

    const switchMask = [0x3F, 0x7F, 0xFF, 0x1FF][Math.floor(rng() * 4)];
    const switchThresh = Math.floor(rng() * 4);

    const opA = randomName(2);
    const hA = randomName(2);
    const opB = randomName(3);
    const hB = randomName(3);
    const lastOp = randomName(3);

    const stateAcc = randomName(4);
    const stateInit = Math.floor(rng() * 0xFFFFFFFF) >>> 0;
    const rotAmt = 3 + Math.floor(rng() * 10);
    const decoyVal = Math.floor(rng() * 0xFFFF) >>> 0;

    const ipMask = randomName(4);
    const ipMaskInit = (Math.floor(rng() * 0xFFFFFFFF) + 1) >>> 0;
    const ipRotAmt = 3 + Math.floor(rng() * 8);

    lines.push(`local ${stVar}=${S_RUN}`);
    lines.push(`local ${cycleVar}=0`);
    lines.push(`local ${dv1},${dv2}=0,0`);
    lines.push(`local ${dispMode}=0`);
    lines.push(`local ${stateAcc}=${toHexInt(stateInit)}`);
    lines.push(`local ${lastOp}=0`);
    lines.push(`local ${ipMask}=${toHexInt(ipMaskInit)}`);
    lines.push(`local ${origVar}={}`);
    lines.push(`for _k,_v in pairs(${n.handlers}) do ${origVar}[_k]=_v end`);

    if (handlerXorKey) {
      const ahFlag = randomName(2);
      lines.push(`local ${ahFlag}=0`);
    }

    lines.push(`while ${stVar}~=${S_DEAD3} do`);

    lines.push(`if ${stVar}==${S_DEAD1} then error("${seededMsg()}",0)`);

    lines.push(`elseif ${stVar}==${S_DEAD2} then error("${seededMsg()}",0)`);

    lines.push(`else`);

    lines.push(`${n.ip}=bit32.bxor(${n.ip},${ipMask})`);

    lines.push(`while true do`);

    lines.push(`${n.ip}=bit32.bxor(${n.ip},${ipMask})`);
    lines.push(`if ${n.doReturn} or ${n.ip}>#${n.code} then break end`);

    if (doContextOps) {
      lines.push(`${n.ctxBit}=bit32.band(bit32.rshift(bit32.bxor(${toHexInt(ctxInit)},${n.ip}*${toHexInt(ctxPrime)}),16),1)`);
    }

    lines.push(`if ${dispMode}==0 then`);
    lines.push(`local ${opA}=${n.code}[${n.ip}]`);
    lines.push(`${n.ip}=${n.ip}+1`);
    lines.push(`${lastOp}=${opA}`);

    const inlineOps = Array.from(inlineBodies.keys());

    for (let si = inlineOps.length - 1; si > 0; si--) {
      const sj = Math.floor(rng() * (si + 1));
      [inlineOps[si], inlineOps[sj]] = [inlineOps[sj], inlineOps[si]];
    }
    for (let bi = 0; bi < inlineOps.length; bi++) {
      const sOp = inlineOps[bi];
      const body = inlineBodies.get(sOp)!;
      if (bi === 0) {
        lines.push(`if ${opA}==${sOp} then`);
      } else {
        lines.push(`elseif ${opA}==${sOp} then`);
      }
      lines.push(`do ${body} end`);
    }

    lines.push(`else`);
    lines.push(handlerXorKey ? `local ${hA}=${n.handlers}[bit32.bxor(${opA},${hxk})]` : `local ${hA}=${n.handlers}[${opA}]`);
    lines.push(`if ${hA} then ${hA}() end`);
    lines.push(`end`);

    lines.push(`else`);
    lines.push(`local ${opB}=${n.code}[${n.ip}]`);
    lines.push(`${n.ip}=${n.ip}+1`);
    lines.push(handlerXorKey ? `local ${hB}=${n.handlers}[bit32.bxor(${opB},${hxk})]` : `local ${hB}=${n.handlers}[${opB}]`);
    lines.push(`${dv1}=bit32.bxor(${dv1},${opB})`);
    lines.push(`${lastOp}=${opB}`);
    lines.push(`if type(${hB})=="function" then ${hB}() end`);
    lines.push(`end`);

    lines.push(`${stateAcc}=bit32.lrotate(bit32.bxor(${stateAcc},${lastOp}),${rotAmt})`);

    lines.push(`${ipMask}=bit32.lrotate(bit32.bxor(${ipMask},${lastOp}),${ipRotAmt})`);
    lines.push(`${n.ip}=bit32.bxor(${n.ip},${ipMask})`);

    lines.push(`if bit32.band(${stateAcc},0xFFFFFFFF)==${toHexInt(decoyVal)} then error("${seededMsg()}",0) end`);

    lines.push(`${cycleVar}=${cycleVar}+1`);
    lines.push(`if bit32.band(${cycleVar},${toHexInt(switchMask)})==${switchThresh} then ${dispMode}=1-${dispMode} end`);

    lines.push(handlerXorKey
      ? `if bit32.band(${cycleVar},0xFFF)==0 then local _mi=bit32.band(${cycleVar},0x3F);local _xmi=bit32.bxor(_mi,${hxk});local _oh=${origVar}[_xmi];if _oh then ${n.handlers}[_xmi]=function() _oh() end;${n.handlers}[_xmi+128]=${n.handlers}[_xmi] end end`
      : `if bit32.band(${cycleVar},0xFFF)==0 then local _mi=bit32.band(${cycleVar},0x3F);local _oh=${origVar}[_mi];if _oh then ${n.handlers}[_mi]=function() _oh() end;${n.handlers}[_mi+128]=${n.handlers}[_mi] end end`);

    const ahMask = [0x1FFF, 0x3FFF, 0x0FFF][Math.floor(rng() * 3)];
    lines.push(`if bit32.band(${cycleVar},${toHexInt(ahMask)})==0 and ${cycleVar}>0 then`);
    lines.push(`for _sk,_sv in pairs(${sigTable}) do if tostring(_sk)~=_sv then ${detFlag}=${detFlag}+1 end end`);

    const rtV = randomName(2);
    const rtWork = 100 + Math.floor(rng() * 200);
    lines.push(`do local ${rtV}=(type(tick)=="function" and tick()) or 0`);
    lines.push(`local _s=0;for _i=1,${rtWork} do _s=bit32.bxor(_s,_i) end`);
    lines.push(`local _t2=(type(tick)=="function" and tick()) or 0`);
    lines.push(`if ${rtV}>0 and _t2-${rtV}>0.05 then ${detFlag}=${detFlag}+1 end end`);
    lines.push(`end`);

    lines.push(`if ${detFlag}>1 then ${punishDelay}=${punishDelay}+1 end`);
    const punishThresh = 100 + Math.floor(rng() * 400);
    lines.push(`if ${punishDelay}>${punishThresh} and bit32.band(${cycleVar},0xFF)==0 then`);

    lines.push(`error("${seededMsg()}",0)`);
    lines.push(`end`);

    const cfiExpect = (0xDEAD0000 | Math.floor(rng() * 0xFFFF)) >>> 0;
    lines.push(`if bit32.band(${stateAcc},0xFFFFFFFF)==${toHexInt(cfiExpect)} then error("${seededMsg()}",0) end`);
    const hchk = randomName(2);
    lines.push(`if bit32.band(${cycleVar},0x7FF)==${Math.floor(rng() * 0x7FF)} then local ${hchk}=${n.handlers}[bit32.band(${cycleVar},0x3F)]; if ${hchk}~=nil and type(${hchk})~="function" then ${detFlag}=${detFlag}+1 end end`);
    const hchk2 = randomName(2);
    lines.push(`if bit32.band(${cycleVar},0x3FF)==${Math.floor(rng() * 0x3FF)} then if type(${n.handlers})~="table" then ${detFlag}=${detFlag}+1 end end`);
    void hchk2;

    lines.push(`${dv2}=bit32.bxor(${n.stackTop},bit32.band(${stateAcc},0xFF))`);

    lines.push(`end`);

    const fakeOp = randomName(2);
    const fakeH = randomName(3);
    const fakeHandlerTable = randomName(4);
    lines.push(`if type(${n.handlers})=="number" then`);
    lines.push(`local ${fakeHandlerTable}={}`);
    lines.push(`for _fk,_fv in pairs(${n.handlers}) do ${fakeHandlerTable}[bit32.bxor(_fk,${toHexInt(S_DEAD1)})]=${n.handlers}[_fk] end`);
    lines.push(`while ${n.ip}<=#${n.code} do local ${fakeOp}=bit32.bxor(${n.code}[${n.ip}],${toHexInt(S_DEAD2)});${n.ip}=${n.ip}+1;local ${fakeH}=${fakeHandlerTable}[${fakeOp}];if ${fakeH} then ${fakeH}() end end`);
    lines.push(`end`);

    lines.push(`${stVar}=${S_DEAD3}`);
    lines.push(`end`);
    lines.push(`end`);
  } else {
    lines.push(`while true do`);
    lines.push(`if ${n.doReturn} or ${n.ip}>#${n.code} then break end`);
    lines.push(`local op=${n.code}[${n.ip}]`);
    lines.push(`${n.ip}=${n.ip}+1`);
    lines.push(`local h=${n.handlers}[op]`);
    lines.push(`if h then h() end`);
    lines.push(`end`);
  }

  if (level === "max") {

    lines.push(`if not ${n.initLocals} and not next(${n.upvalues}) then`);
    lines.push(`for _zi=1,#${n.code} do ${n.code}[_zi]=0 end`);
    lines.push(`for _zi=1,#${n.K} do ${n.K}[_zi]=0 end`);
    lines.push(`for _zi=1,#${n.locals} do ${n.locals}[_zi]=nil end`);
    lines.push(`for _zi=1,#${n.protos} do ${n.protos}[_zi]=nil end`);
    lines.push(`end`);
  }

  if (doPooling) {

    const rvVar = randomName(3);
    lines.push(`local ${rvVar}=nil`);
    lines.push(`if ${n.doReturn} then`);
    lines.push(`if ${n.retPack} then ${rvVar}=${n.retPack}`);
    lines.push(`elseif ${n.retFromStack} and ${n.retN}>0 then ${rvVar}=table.pack(table.unpack(${n.stack},${n.retBase}+1,${n.retTop}))`);
    lines.push(`end end`);

    lines.push(`for _i=1,${n.stackTop} do ${n.stack}[_i]=nil end`);
    lines.push(`for _k in next,${n.locals} do ${n.locals}[_k]=nil end`);
    lines.push(`for _i=1,${n.callBaseTop} do ${n.callBases}[_i]=nil end`);
    lines.push(`if #${poolStk}<${poolMax} then ${poolStk}[#${poolStk}+1]=${n.stack} end`);
    lines.push(`if #${poolLoc}<${poolMax} then ${poolLoc}[#${poolLoc}+1]=${n.locals} end`);
    lines.push(`if #${poolCb}<${poolMax} then ${poolCb}[#${poolCb}+1]=${n.callBases} end`);

    lines.push(`if ${rvVar} then return table.unpack(${rvVar},1,${rvVar}.n or #${rvVar}) end`);
    lines.push(`if ${n.doReturn} then return end`);
    lines.push(`return nil`);
    lines.push(`end`);
  } else {
    lines.push(`if ${n.doReturn} then`);
    lines.push(`if ${n.retPack} then return table.unpack(${n.retPack},1,${n.retPack}.n or #${n.retPack}) end`);
    lines.push(`if ${n.retFromStack} then`);
    lines.push(`if ${n.retN}==0 then return end`);
    lines.push(`return table.unpack(${n.stack},${n.retBase}+1,${n.retTop})`);
    lines.push(`end`);
    lines.push(`return`);
    lines.push(`end`);
    lines.push(`return nil`);
    lines.push(`end`);
  }

  if (level === "max") {
    const builtinDefs: [string, string][] = [

      ["table.unpack", randomName(3)],
      ["table.insert", randomName(3)],
      ["table.concat", randomName(3)],
      ["table.pack", randomName(3)],
      ["table.remove", randomName(3)],
      ["string.char", randomName(3)],
      ["string.byte", randomName(3)],
      ["string.len", randomName(3)],
      ["bit32.lrotate", randomName(3)],
      ["bit32.rshift", randomName(3)],
      ["bit32.bxor", randomName(3)],
      ["bit32.band", randomName(3)],
      ["bit32.bor", randomName(3)],
      ["math.floor", randomName(3)],
      ["math.huge", randomName(3)],
      ["math.min", randomName(3)],
      ["math.max", randomName(3)],
      ["math.abs", randomName(3)],
      ["math.pi", randomName(3)],

      ["getmetatable", randomName(3)],
      ["setmetatable", randomName(3)],
      ["tostring", randomName(3)],
      ["tonumber", randomName(3)],
      ["rawequal", randomName(3)],
      ["rawget", randomName(3)],
      ["rawset", randomName(3)],
      ["rawlen", randomName(3)],
      ["typeof", randomName(3)],
      ["xpcall", randomName(3)],
      ["pcall", randomName(3)],
      ["ipairs", randomName(3)],
      ["pairs", randomName(3)],
      ["error", randomName(3)],
      ["select", randomName(3)],
      ["unpack", randomName(3)],
      ["next", randomName(3)],
      ["type", randomName(3)],
    ];

    builtinDefs.sort((a, b) => b[0].length - a[0].length);

    const aliasDefs: string[] = builtinDefs.map(([b, a]) => {
      if (b.includes('.')) {
        const [lib, method] = b.split('.');
        return `local ${a}=${n.env}[${luaEsc(lib)}][${luaEsc(method)}]`;
      }
      return `local ${a}=${n.env}[${luaEsc(b)}]`;
    });

    for (let li = 1; li < lines.length; li++) {
      for (const [builtin, alias] of builtinDefs) {
        if (lines[li].includes(builtin)) {
          lines[li] = lines[li].split(builtin).join(alias);
        }
      }
    }

    const stringLiterals: [string, string][] = [
      ['"function"', luaEsc("function")],
      ['"table"', luaEsc("table")],
      ['"number"', luaEsc("number")],
      ['"string"', luaEsc("string")],
      ['"boolean"', luaEsc("boolean")],
      ['"userdata"', luaEsc("userdata")],
      ['"nil"', luaEsc("nil")],
      ['.__index', `[${luaEsc("__index")}]`],
      ['.__newindex', `[${luaEsc("__newindex")}]`],
      ['.__call', `[${luaEsc("__call")}]`],
      ['.__iter', `[${luaEsc("__iter")}]`],
      ['.__add', `[${luaEsc("__add")}]`],
      ['.__sub', `[${luaEsc("__sub")}]`],
      ['.__mul', `[${luaEsc("__mul")}]`],
      ['.__div', `[${luaEsc("__div")}]`],
      ['.__mod', `[${luaEsc("__mod")}]`],
      ['.__pow', `[${luaEsc("__pow")}]`],
      ['.__unm', `[${luaEsc("__unm")}]`],
      ['.__eq', `[${luaEsc("__eq")}]`],
      ['.__lt', `[${luaEsc("__lt")}]`],
      ['.__le', `[${luaEsc("__le")}]`],
      ['.__len', `[${luaEsc("__len")}]`],
      ['.__concat', `[${luaEsc("__concat")}]`],
      ['.__tostring', `[${luaEsc("__tostring")}]`],
      ['"__index"', luaEsc("__index")],
      ['"__newindex"', luaEsc("__newindex")],
      ['"__call"', luaEsc("__call")],
      ['"__iter"', luaEsc("__iter")],
      ['"__add"', luaEsc("__add")],
      ['"__sub"', luaEsc("__sub")],
      ['"__mul"', luaEsc("__mul")],
      ['"__div"', luaEsc("__div")],
      ['"__mod"', luaEsc("__mod")],
      ['"__pow"', luaEsc("__pow")],
      ['"__unm"', luaEsc("__unm")],
      ['"__eq"', luaEsc("__eq")],
      ['"__lt"', luaEsc("__lt")],
      ['"__le"', luaEsc("__le")],
      ['"__len"', luaEsc("__len")],
      ['"__concat"', luaEsc("__concat")],
      ['"__tostring"', luaEsc("__tostring")],
    ];

    stringLiterals.sort((a, b) => b[0].length - a[0].length);
    for (let li = 1; li < lines.length; li++) {
      for (const [orig, encoded] of stringLiterals) {
        if (lines[li].includes(orig)) {
          lines[li] = lines[li].split(orig).join(encoded);
        }
      }
    }

    lines.splice(1, 0, ...aliasDefs);
  }

  return lines.join("\n");
}

export type VMGenLevel = "debug" | "normal" | "max";

export type FeatureFlag =
  | "fakeHandlers" | "opaquePredicates" | "cff"
  | "handlerMutation" | "handlerNoise" | "antiDebug"
  | "antiTamper" | "superOperators" | "constantFolding"
  | "minification" | "stringFragment" | "lazyDecode" | "nopCamouflage" | "contextOpcodes" | "nonLinearJumps"
  | "antiHookDeep" | "antiDump" | "sandboxDetect" | "cfi" | "runtimeMonitor"
  | "stringMutation" | "adaptiveFragments" | "stackPooling";

export interface VMGenOptions {

  level?: VMGenLevel;

  executorGlobals?: boolean;

  nesting?: number;

  vmId?: string;

  polymorphicSeed?: number;

  disableFeatures?: FeatureFlag[];

  forceSingleVM?: boolean;

  forceNestedVM?: boolean;

  _noWatermark?: boolean;

  forceFeatures?: FeatureFlag[];

  noCompression?: boolean;

  noWrappers?: boolean;
}

function featureEnabled(options: VMGenOptions, flag: FeatureFlag, levelDefault: boolean): boolean {
  if (options.disableFeatures?.includes(flag)) return false;
  if (options.forceFeatures?.includes(flag)) return true;
  return levelDefault;
}

function chunkSeed(chunk: BytecodeChunk): number {
  let h = 0x811c9dc5;
  const mix = (v: number) => { h ^= v & 0xFF; h = Math.imul(h, 0x01000193); };
  for (const v of chunk.code) mix(v);
  for (const k of chunk.K) {
    if (typeof k === "number") { mix(k & 0xFF); mix((k >>> 8) & 0xFF); }
    else if (typeof k === "string") for (let i = 0; i < k.length; i++) mix(k.charCodeAt(i));
    else mix(typeof k === "boolean" && k ? 1 : 0);
  }
  for (const p of chunk.protos ?? []) {
    for (const v of p.code) mix(v);
  }
  return h >>> 0;
}

export function generateVM(chunk: BytecodeChunk, options: VMGenOptions = {}): string {
  const nesting = options.nesting ?? 0;

  const seed = options.polymorphicSeed || chunkSeed(chunk);
  seedRandom(seed);

  if (nesting > 0 && !options.forceSingleVM) {
    const innerSeed = (seed * 2654435761) >>> 0;
    const outerSeed = (seed * 2246822519) >>> 0;
    const vmId = options.vmId ?? "nested";

    const safeInnerFeatures: FeatureFlag[] = [
      "superOperators", "constantFolding", "stringFragment",
    ];
    const innerForced: FeatureFlag[] = [];
    for (const f of safeInnerFeatures) {
      if (rng() > 0.4) innerForced.push(f);
    }

    const innerVM = generateVM(chunk, {
      level: "normal",
      nesting: 0,
      vmId: "inner",
      polymorphicSeed: innerSeed,
      executorGlobals: true,
      _noWatermark: true,
      disableFeatures: [
        "fakeHandlers", "opaquePredicates", "cff",
        "handlerMutation", "handlerNoise", "antiDebug",
        "antiTamper", "lazyDecode", "nopCamouflage", "minification", "contextOpcodes", "nonLinearJumps",
        "antiHookDeep", "antiDump", "sandboxDetect", "cfi", "runtimeMonitor",
        "stringMutation", "adaptiveFragments", "stackPooling",
      ],
      forceFeatures: innerForced,
    });

    try {
      const innerChunk = compileString(innerVM);

      const outerVM = generateVM(innerChunk, {
        level: "max",
        nesting: 0,
        vmId: "outer",
        polymorphicSeed: outerSeed,
        executorGlobals: true,
      });
      return outerVM;
    } catch (e: any) {
      if (options.forceNestedVM) {
        throw new Error(`[VM-in-VM] Inner compilation failed and forceNestedVM is set: ${e.message}`);
      }

      seedRandom(outerSeed);
      return generateVM(chunk, {
        level: "max",
        nesting: 0,
        vmId: "fallback",
        polymorphicSeed: outerSeed,
        executorGlobals: options.executorGlobals,
      });
    }
  }

  const level = options.level ?? "normal";
  const includeExecutor = options.executorGlobals ?? (level !== "debug");
  const doShuffle = level !== "debug";
  const encodeStrings = level !== "debug";
  const doMinify = featureEnabled(options, "minification", level === "max");
  const xorKey = encodeStrings ? (1 + Math.floor(rng() * 254)) : 0;
  const xorStep = encodeStrings ? (1 + Math.floor(rng() * 254)) : 0;
  const codeXorKey = (level !== "debug") ? (1 + Math.floor(rng() * 254)) : 0;
  const doFragment = featureEnabled(options, "stringFragment", level === "max");
  const doConstantFold = featureEnabled(options, "constantFolding", level === "max");
  const doLazyDecode = featureEnabled(options, "lazyDecode", level === "max");
  const lazyBaseKey = doLazyDecode ? ((Math.floor(rng() * 0xFFFFFFFF) + 1) >>> 0) : 0;
  const lazyKeyPrime = doLazyDecode ? ((Math.floor(rng() * 0x7FFFFFFF) * 2 + 1) >>> 0) : 0;
  const doContextOps = featureEnabled(options, "contextOpcodes", level === "max");
  const ctxInit = doContextOps ? ((Math.floor(rng() * 0xFFFFFFFF) + 1) >>> 0) : 0;
  const ctxPrime = doContextOps ? ((Math.floor(rng() * 0xFFFFFFFF) | 1) >>> 0) : 0;
  const doNonLinearJumps = featureEnabled(options, "nonLinearJumps", level === "max");
  const jumpKey = doNonLinearJumps ? (1 + Math.floor(rng() * 0xFFFE)) : 0;

  if (featureEnabled(options, "superOperators", level === "max")) {
    fuseChunk(chunk);
  }

  if (featureEnabled(options, "nopCamouflage", level === "max")) {
    injectCamouflageChunk(chunk);
  }

  if (level === "max") {
    flattenChunk(chunk);
  }

  if (doContextOps) {
    contextTransformChunk(chunk, ctxInit, ctxPrime);
  }

  if (doNonLinearJumps) {
    encodeJumpTargetsChunk(chunk, jumpKey);
  }

  resetNames();

  const { encode: opcodeEncode } = shuffleOpcodes(doShuffle);

  const mappedCode = doShuffle ? mapBytecode(chunk.code, opcodeEncode) : chunk.code;

  const n = createNames(level);

  const envSetup = buildEnvSetup(n, level, includeExecutor);

  const codeHash = featureEnabled(options, "antiTamper", level === "max") ? computeCodeHash(mappedCode) : 0;

  const protoKeys = level === "max" ? {
    pK: randomName(2), pC: randomName(2), pP: randomName(2),
    pU: randomName(2), pN: randomName(2)
  } : { pK: "K", pC: "C", pP: "P", pU: "U", pN: "nParams" };

  const doMultiLayer = level === "max";
  const cipherSeeds: [number, number, number] | undefined = doMultiLayer ? [
    (Math.floor(rng() * 0x3FFFFFFE) + 3) >>> 0,
    (Math.floor(rng() * 0xFFFF) + 1) >>> 0,
    (Math.floor(rng() * 0xFF) + 1) >>> 0,
  ] : undefined;

  const effectiveCodeXorKey = doMultiLayer ? 0 : codeXorKey;

  const doMutation = featureEnabled(options, "stringMutation", level === "max") && doLazyDecode;

  const doPooling = featureEnabled(options, "stackPooling", level === "max");

  const doStringPools = level === "max" && doLazyDecode;
  const poolsVarName = doStringPools ? randomName(3) : "";

  const integrityBlock = codeHash ? buildIntegrityBlock(n, mappedCode, codeHash, protoKeys) : [];
  const vmFunction = buildVMFunction(n, opcodeEncode, level, encodeStrings, xorKey, xorStep, effectiveCodeXorKey, codeHash, lazyBaseKey, lazyKeyPrime, ctxInit, ctxPrime, jumpKey, protoKeys, cipherSeeds, doMutation, doPooling, poolsVarName, integrityBlock);

  const honeypotPool = [
    "RemoteEvent","FireServer","InvokeServer","OnServerEvent","OnClientEvent",
    "HttpService","GetAsync","PostAsync","JSONDecode","JSONEncode",
    "DataStoreService","GetDataStore","SetAsync","UpdateAsync","RemoveAsync",
    "Players","LocalPlayer","Character","Humanoid","WalkSpeed",
    "MarketplaceService","PromptPurchase","ProcessReceipt",
    "TeleportService","Teleport","TeleportToPlaceInstance",
    "ReplicatedStorage","ServerStorage","ServerScriptService",
    "UserInputService","InputBegan","InputEnded","GetMouse",
    "RunService","Heartbeat","RenderStepped","Stepped",
    "Workspace","CurrentCamera","FindFirstChild","WaitForChild",
    "GetChildren","GetDescendants","IsA","Clone","Destroy",
    "Instance","new","CFrame","Vector3","UDim2","Color3",
    "game","script","require","warn","error","print",
    "coroutine","spawn","delay","wait","task",
    "pcall","xpcall","rawget","rawset","setmetatable","getmetatable",
    "string","table","math","bit32","utf8","os","debug",
    "loadstring","getfenv","setfenv","newproxy",
  ];
  let extendedK = chunk.K;
  if (level === "max" && doLazyDecode) {
    extendedK = [...chunk.K];
    const nHoneypots = 5 + Math.floor(rng() * 11);
    const shuffledPool = [...honeypotPool];
    for (let i = shuffledPool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [shuffledPool[i], shuffledPool[j]] = [shuffledPool[j], shuffledPool[i]];
    }

    for (let i = 0; i < nHoneypots; i++) {
      const roll = rng();
      if (roll < 0.7 && i < shuffledPool.length) {
        extendedK.push(shuffledPool[i]);
      } else if (roll < 0.85) {
        extendedK.push(Math.floor(rng() * 1000));
      } else {
        extendedK.push(rng() > 0.5);
      }
    }
  }

  let finalK: any[] = extendedK;
  let poolsSerialized = "";
  if (doStringPools) {
    const { processedK, pools } = buildStringPools(extendedK, lazyBaseKey, lazyKeyPrime, doMutation);
    finalK = processedK;

    const poolParts = pools.map(p => `{${p.join(",")}}`);
    poolsSerialized = `{${poolParts.join(",")}}`;
  }

  const dataK = serializeConstants(finalK, encodeStrings, xorKey, doLazyDecode ? false : doFragment, xorStep, doConstantFold, lazyBaseKey, lazyKeyPrime, doMutation);
  const dataP = serializeProtos(chunk.protos, opcodeEncode, encodeStrings, doShuffle, xorKey, doLazyDecode ? false : doFragment, xorStep, effectiveCodeXorKey, doConstantFold, lazyBaseKey, lazyKeyPrime, level === "max", protoKeys, cipherSeeds, doMutation);

  const dK = randomName(3);
  const dC = randomName(3);
  const dP = randomName(3);
  const parts: string[] = [];
  parts.push(envSetup);
  parts.push(vmFunction);

  if (doStringPools && poolsSerialized) {
    parts.push(`${poolsVarName}=${poolsSerialized}`);
  }

  if (doMultiLayer && cipherSeeds) {

    const dataC = packCodeToTable(mappedCode, cipherSeeds[0], cipherSeeds[1], cipherSeeds[2]);
    const dataDecls = [
      `local ${dK}=${dataK}`,
      `local ${dC}=${dataC}`,
      `local ${dP}=${dataP}`,
    ];

    const declOrder = [0, 1, 2];
    for (let di = declOrder.length - 1; di > 0; di--) {
      const dj = Math.floor(rng() * (di + 1));
      [declOrder[di], declOrder[dj]] = [declOrder[dj], declOrder[di]];
    }
    for (const idx of declOrder) parts.push(dataDecls[idx]);
  } else {

    const dataC = serializeCode(mappedCode, effectiveCodeXorKey);
    const dataDecls = [
      `local ${dK}=${dataK}`,
      `local ${dC}=${dataC}`,
      `local ${dP}=${dataP}`,
    ];
    const declOrder = [0, 1, 2];
    for (let di = declOrder.length - 1; di > 0; di--) {
      const dj = Math.floor(rng() * (di + 1));
      [declOrder[di], declOrder[dj]] = [declOrder[dj], declOrder[di]];
    }
    for (const idx of declOrder) parts.push(dataDecls[idx]);
  }
  parts.push(`return ${n.run}(${dK},${dC},${n.env},${dP})`);

  let output = parts.join("\n");

  output = output.replace(/;/g, "\n");

  if (doMinify) {
    output = minify(output);
  }

  if (!options.noWrappers) {
    if (level === "max") {
      output = wrapCustomCipher(output);
    }

    if (level === "max") {
      output = wrapNestedVM(output);
    }

    if (level === "max" && !options.noCompression) {
      output = wrapStubVM(output);
    }
  }

  return output;
}
