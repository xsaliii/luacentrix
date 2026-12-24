import { RegOp, REG_OPCODE_COUNT, RK_OFFSET } from "./bytecode.js";
import type { RegBytecodeChunk, Constant } from "./bytecode.js";
import { encryptAndEncode, compressToBase85, compressBytesToBase85 } from "./lzma.js";
import { generateBootstrap } from "./bootstrap-template.js";
import { deriveParams, type BuildParams } from "./params.js";
import { optimizeRegIR } from "./ir-optimize.js";
import { antiSandboxLoadChecks, antiSandboxPeriodicChecks, antiSandboxTraceback, type AntiSandboxContext, type SandboxPolicy } from "./anti-sandbox.js";
import { seedRandom, rng, resetNames, randomName, seededMsg, getRngState, setRngState } from "./reg-vm-gen-state.js";
import { toUTF8Bytes, stringBytes, luaStringLiteral, luaEsc, luaStr, generateSBox, safeEnv, safeRandomBytes } from "./reg-vm-gen-util.js";
import { wrapCustomCipher } from './reg-vm-gen-wrap.js'



import type { RegVMLevel, RegFeatureFlag, RegVMGenOptions, BuildCtx, NameMap, Fragment, HandlerGen, FusionPattern } from './reg-vm-gen-types.js'
export type { RegVMLevel, RegFeatureFlag, RegVMGenOptions }




function createNameMap(level: RegVMLevel): NameMap {
  if (level === "debug") {
    return {
      run: "_run", env: "_env", genv: "_genv",
      R: "R", K: "K", code: "code", protos: "protos",
      ip: "ip", upvalues: "upvals", varargs: "VA", vaCount: "VAC",
      maxRegs: "maxRegs", nParams: "nParams",
      handlers: "H", openUVs: "openUVs", RK: "RK", top: "_top",
      retFlag: "_rf", retVals: "_rv",
      tPack: "_tpack", tUnpack: "_tunpack",
      ic: "_ic",
      bPcall: "_pcall", bXpcall: "_xpcall", bSelect: "_select", bType: "_type",
      bTconcat: "_tconcat", bTcreate: "_tcreate", bMfloor: "_mfloor", bIpairs: "_ipairs",
      bTostring: "_tostring", bRawget: "_rawget", bSetmeta: "_setmeta",
      bBxor: "_bxor", bBand: "_band",
      bGetmeta: "_getmeta", bNext: "_next",
      s1: "_s1", s2: "_s2", s3: "_s3", owned: "_owned",
    };
  }
  return {
    run: randomName(5), env: randomName(4), genv: randomName(4),
    R: randomName(3), K: randomName(3), code: randomName(4),
    protos: randomName(4), ip: randomName(3), upvalues: randomName(5),
    varargs: randomName(4), vaCount: randomName(4),
    maxRegs: randomName(3), nParams: randomName(3),
    handlers: randomName(4), openUVs: randomName(4), RK: randomName(3), top: randomName(3),
    retFlag: randomName(3), retVals: randomName(3),
    tPack: randomName(3), tUnpack: randomName(3),
    ic: randomName(3),
    bPcall: randomName(3), bXpcall: randomName(3), bSelect: randomName(3), bType: randomName(3),
    bTconcat: randomName(3), bTcreate: randomName(3), bMfloor: randomName(3), bIpairs: randomName(3),
    bTostring: randomName(3), bRawget: randomName(3), bSetmeta: randomName(3),
    bBxor: randomName(3), bBand: randomName(3),
    bGetmeta: randomName(3), bNext: randomName(3),
    s1: randomName(2), s2: randomName(2), s3: randomName(2), owned: randomName(4),
  };
}



function featureEnabled(options: RegVMGenOptions, flag: RegFeatureFlag, levelDefault: boolean): boolean {
  if (options.disableFeatures?.includes(flag)) return false;
  if (options.forceFeatures?.includes(flag)) return true;
  return levelDefault;
}

function shuffleOpcodes(doShuffle: boolean): { encode: number[]; decode: number[]; encode2: number[] } {
  const encode: number[] = [];
  const decode: number[] = [];
  const encode2: number[] = [];
  for (let i = 0; i < REG_OPCODE_COUNT; i++) { encode[i] = i; decode[i] = i; encode2[i] = i; }
  if (!doShuffle) return { encode, decode, encode2 };
  const shuffledCount = Math.min(REG_OPCODE_COUNT, 57);
  for (let i = shuffledCount - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [encode[i], encode[j]] = [encode[j], encode[i]];
  }
  for (let i = 0; i < REG_OPCODE_COUNT; i++) decode[encode[i]] = i;
  const upper = 57 + 64;
  const used = new Set<number>(encode);
  for (let i = 0; i < shuffledCount; i++) {
    let v: number;
    do { v = 57 + Math.floor(rng() * upper); } while (used.has(v) || v >= 57 + 256);
    used.add(v);
    encode2[i] = v;
  }
  if (REG_OPCODE_COUNT > shuffledCount) { encode2[57] = 200; encode2[58] = 201; encode2[59] = 202; encode2[60] = 203; encode2[61] = 204; encode2[62] = 205; }
  return { encode, decode, encode2 };
}

function generateArgPerms(doRemap: boolean): number[][] {
  const ALL_PERMS = [[1,2,3],[1,3,2],[2,1,3],[2,3,1],[3,1,2],[3,2,1]];
  const perms: number[][] = [];
  for (let op = 0; op < REG_OPCODE_COUNT; op++) {
    if (!doRemap || op === RegOp.NOP || op === RegOp.EXTRAARG) {
      perms[op] = [1, 2, 3];
    } else {
      perms[op] = ALL_PERMS[Math.floor(rng() * 6)];
    }
  }
  return perms;
}

function mapRegBytecode(code: number[], encode: number[], argPerm: number[][], layouts?: number[][], layoutSalt?: number, encode2?: number[]): number[] {
  const out = [...code];
  let prev = 0;
  for (let i = 0; i < out.length; i += 4) {
    const realOp = out[i];
    if (realOp >= 0 && realOp < encode.length) {
      const A = out[i + 1], B = out[i + 2], C = out[i + 3];
      const parity = ((i >>> 2) + prev) & 1;
      out[i] = parity === 1 && encode2 ? encode2[realOp]! : encode[realOp]!;
      const p = argPerm[realOp];
      out[i + p[0]] = A;
      out[i + p[1]] = B;
      out[i + p[2]] = C;
      if (layouts && layoutSalt !== undefined) {
        const layout = layouts[(prev + layoutSalt) % layouts.length]!;
        const v0 = out[i + 1], v1 = out[i + 2], v2 = out[i + 3];
        out[i + layout[0]] = v0;
        out[i + layout[1]] = v1;
        out[i + layout[2]] = v2;
      }
      prev = out[i]!;
    }
  }
  return out;
}

function mapRegChunk(chunk: RegBytecodeChunk, encode: number[], argPerm: number[][]): void {
  chunk.code = mapRegBytecode(chunk.code, encode, argPerm);
  if (chunk.protos) for (const p of chunk.protos) mapRegChunk(p, encode, argPerm);
}

const SPIRAL_PRIMES = [
  3,7,11,13,17,19,23,29,31,37,41,43,47,53,59,61,67,71,73,79,
  83,89,97,101,103,107,109,113,127,131,137,139,149,151,157,163,
  167,173,179,181,191,193,197,199,211,223,227,229,233,239,241,
];



function encodeStringBytes(raw: number[], ctx: BuildCtx, constIdx: number): number[] {
  const b = [...raw];
  const salt = constIdx & 0xFF;

  for (let i = 0; i < b.length; i++) b[i] = ctx.sbox[b[i] ^ ((salt + i) & 0xFF)];

  for (let i = 0; i < b.length; i++) b[i] = (b[i] + ((ctx.helixSeed + salt + i * ctx.helixMul) & 0xFF)) & 0xFF;

  for (let i = b.length - 1; i > 0; i--) b[i] ^= ((b[i - 1] * ctx.cascadeMul + ctx.cascadeKey + salt) & 0xFF);

  for (let i = 0; i < b.length; i++) {
    const h = i >> 1;
    const k = (i & 1) === 0
      ? ((ctx.checkKeyA + salt + h * ctx.checkStepA) & 0xFF)
      : ((ctx.checkKeyB + salt + h * ctx.checkStepB) & 0xFF);
    b[i] ^= k;
  }

  for (let i = 0; i < b.length; i++) b[i] ^= ((i * ctx.spiralPrime + ctx.spiralOffset + salt) % ctx.params.prime);
  return b;
}

function serializeConstant(v: Constant, ctx: BuildCtx, idx: number): string {
  if (v === null || v === undefined) return "nil";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") {
    if (Object.is(v, -0)) return "-0";
    if (!Number.isFinite(v)) {
      if (v === Infinity) return "(1/0)";
      if (v === -Infinity) return "(-1/0)";
      return "(0/0)";
    }
    return String(v);
  }
  if (typeof v === "string") {
    if (ctx.encodeStrings) {
      const bytes = stringBytes(v, ctx.rawByteStrings);
      const encoded = encodeStringBytes(bytes, ctx, idx);

      if (rng() < 0.5) {

        let lit = '"';
        for (const b of encoded) {
          if (b === 92) lit += '\\\\';
          else if (b === 34) lit += '\\"';
          else if (b === 10) lit += '\\n';
          else if (b === 13) lit += '\\r';
          else if (b === 0) lit += '\\000';
          else if (b < 32 || b > 126) lit += `\\${b.toString().padStart(3, '0')}`;
          else lit += String.fromCharCode(b);
        }
        lit += '"';
        return lit;
      }
      return `{${encoded.join(",")}}`;
    }
    return luaStringLiteral(v, ctx.rawByteStrings);
  }
  return "nil";
}

function serializeConstants(K: Constant[], ctx: BuildCtx): string {
  return `{${K.map((v, i) => serializeConstant(v, ctx, i)).join(",")}}`;
}

function serializeRegCode(code: number[], ctx?: BuildCtx): string {
  if (ctx && ctx.rotSeed > 0) {
    const out = [...code];
    for (let i = 0; i < out.length; i += 4) {
      const luaIp = i + 1;

      const key = (ctx.rotSeed + luaIp * ctx.rotStep + Math.imul(luaIp, luaIp) * ctx.rotStep2) & 0xFF;
      out[i] ^= key;
    }
    return `{${out.join(",")}}`;
  }
  return `{${code.join(",")}}`;
}

function computeRegDigest(code: number[], protos: RegBytecodeChunk[] | undefined, ctx: BuildCtx): number {
  let hash = 0;
  const rotate = ctx.params.digestRotate;
  const mix = (v: number) => {
    const uv = v >= 0 ? v : v + 0x100000000;
    hash = (hash ^ uv) >>> 0;
    hash = ((hash << rotate) | (hash >>> (32 - rotate))) >>> 0;
  };
  for (const v of code) mix(v);
  const walk = (list?: RegBytecodeChunk[]) => {
    if (!list) return;
    for (const p of list) {
      const mapped = ctx.doShuffle ? mapRegBytecode(p.code, ctx.opcodeEncode, ctx.argPerm, undefined, undefined, ctx.opcodeEncode2) : p.code;
      for (const v of mapped) mix(v);
      walk(p.protos);
    }
  };
  walk(protos);
  return hash >>> 0;
}

function serializeRegProtos(protos: RegBytecodeChunk[] | undefined, ctx: BuildCtx): string {
  if (!protos || protos.length === 0) return "{}";
  const pk = ctx.protoKeys;
  const usePositional = ctx.level !== "debug";
  const items: string[] = [];
  for (const p of protos) {
    const mappedCode = p.code;
    const sK = serializeConstants(p.K, ctx);
    const sC = serializeRegCode(mappedCode, ctx);
    const sP = serializeRegProtos(p.protos, ctx);
    let sU = "nil";
    if (p.upvalues && p.upvalues.length > 0) {
      sU = `{${p.upvalues.map(uv => `{${uv[0]},${uv[1]}}`).join(",")}}`;
    }
    const nP = p.nParams ?? 0;
    const mR = p.maxRegs ?? 0;
    const isVA = p.isVararg ? "true" : "false";
    if (usePositional) {

      const digestCode = p.code;
      items.push(`{${sK},${sC},${sP},${sU},${nP},${mR},${isVA},${computeRegDigest(digestCode, undefined, ctx)>>>0}}`);
    } else {
      items.push(`{${pk.pK}=${sK},${pk.pC}=${sC},${pk.pP}=${sP},${pk.pU}=${sU},${pk.pN}=${nP},mR=${mR},vA=${isVA}}`);
    }
  }
  return `{${items.join(",")}}`;
}

const REG_OP_NAMES: string[] = [
  "NOP","LOADK","LOADNIL","LOADBOOL","MOVE","GETGLOBAL","SETGLOBAL",
  "GETTABLE","SETTABLE","NEWTABLE","ADD","SUB","MUL","DIV","MOD",
  "POW","IDIV","UNM","NOT","LEN","CONCAT","JMP","EQ","LT","LE",
  "TEST","TESTSET","CALL","TAILCALL","RETURN","FORPREP","FORLOOP",
  "TFORLOOP","SETLIST","CLOSURE","VARARG","SELF","GETUPVAL","SETUPVAL",
  "CLOSEUPVAL","PCALL","XPCALL","ITERPREP","LOADKX","EXTRAARG",
  "F_TEST_JMP","F_EQ_JMP","F_LT_JMP","F_LE_JMP","F_TESTSET_JMP",
  "F_GGET","F_LOADKK","F_MOVE_MOVE","F_SELF_CALL","F_GGET_CALL",
  "F_LOADK_RET","F_MOVE_RET",
];


const handlerRegistry: Map<RegOp, HandlerGen> = new Map();

function registerHandler(op: RegOp, gen: HandlerGen): void {
  handlerRegistry.set(op, gen);
}

registerHandler(RegOp.NOP, () => ``);

registerHandler(RegOp.LOADK, (n) =>
  `${n.R}[A+1]=${n.K}[B+1]`);

registerHandler(RegOp.LOADNIL, (n) =>
  `for _i=A,A+B do ${n.R}[_i+1]=nil end`);

registerHandler(RegOp.LOADBOOL, (n) =>
  `${n.R}[A+1]=(B~=0);if C~=0 then ${n.ip}=${n.ip}+4 end`);

registerHandler(RegOp.MOVE, (n) =>
  `${n.R}[A+1]=${n.R}[B+1]`);

registerHandler(RegOp.LOADKX, (n) =>
  `local ex=${n.code}[${n.ip}+1];${n.R}[A+1]=${n.K}[ex+1];${n.ip}=${n.ip}+4`);

registerHandler(RegOp.EXTRAARG, () => ``);

registerHandler(RegOp.GETGLOBAL, (n) => {
  const dbg = safeEnv('DEBUG_VM') === '1';
  const nilChk = dbg ? `;if ${n.R}[A+1]==nil then warn("[GETGLOBAL] nil: "..tostring(_k)) end` : '';
  return `do local _k=${n.K}[B+1];if ${n.ic}[1]==_k then ${n.R}[A+1]=${n.ic}[2] else local _v=${n.env}[_k];${n.R}[A+1]=_v;${n.ic}[1]=_k;${n.ic}[2]=_v end${nilChk} end`;
});

registerHandler(RegOp.SETGLOBAL, (n) =>
  `do ${n.env}[${n.K}[B+1]]=${n.R}[A+1];${n.ic}[1]=nil end`);

registerHandler(RegOp.GETTABLE, (n) => {
  const dbg = safeEnv('DEBUG_VM') === '1';
  if (dbg) return `do if ${n.R}[B+1]==nil then warn("[GETTABLE] nil base, key="..tostring(${n.RK}(C)).." K="..tostring(${n.K}[B+1])) end;${n.R}[A+1]=${n.R}[B+1][${n.RK}(C)] end`;
  return `${n.R}[A+1]=${n.R}[B+1][${n.RK}(C)]`;
});

registerHandler(RegOp.SETTABLE, (n) =>
  `${n.R}[A+1][${n.RK}(B)]=${n.RK}(C)`);

registerHandler(RegOp.NEWTABLE, (n) =>
  `${n.R}[A+1]={}`);

registerHandler(RegOp.SETLIST, (n) =>
  `do local t=${n.R}[A+1];local _b=B;if _b==0 then _b=${n.top}-(A+1) end;local base=C-1;for _i=1,_b do t[base+_i]=${n.R}[A+1+_i] end end`);

registerHandler(RegOp.SELF, (n) =>
  `${n.R}[A+2]=${n.R}[B+1];${n.R}[A+1]=${n.R}[B+1][${n.RK}(C)]`);

registerHandler(RegOp.ADD, (n) => `${n.R}[A+1]=${n.RK}(B)+${n.RK}(C)`);
registerHandler(RegOp.SUB, (n) => `${n.R}[A+1]=${n.RK}(B)-${n.RK}(C)`);
registerHandler(RegOp.MUL, (n) => `${n.R}[A+1]=${n.RK}(B)*${n.RK}(C)`);
registerHandler(RegOp.DIV, (n) => `${n.R}[A+1]=${n.RK}(B)/${n.RK}(C)`);
registerHandler(RegOp.MOD, (n) => `${n.R}[A+1]=${n.RK}(B)%${n.RK}(C)`);
registerHandler(RegOp.POW, (n) => `${n.R}[A+1]=${n.RK}(B)^${n.RK}(C)`);
registerHandler(RegOp.IDIV, (n) => `${n.R}[A+1]=${n.RK}(B)//${n.RK}(C)`);

registerHandler(RegOp.UNM, (n) => `${n.R}[A+1]=-${n.R}[B+1]`);
registerHandler(RegOp.NOT, (n) => `${n.R}[A+1]=not ${n.R}[B+1]`);
registerHandler(RegOp.LEN, (n) => `${n.R}[A+1]=#${n.R}[B+1]`);

registerHandler(RegOp.CONCAT, (n) =>
  `do if C-B<=1 then ${n.R}[A+1]=${n.R}[B+1]..${n.R}[C+1] ` +
  `else local _t={};for _i=B,C do _t[#_t+1]=${n.R}[_i+1] end;${n.R}[A+1]=${n.bTconcat}(_t) end end`);

registerHandler(RegOp.JMP, (n) =>
  `${n.ip}=${n.ip}+B*4`);

registerHandler(RegOp.EQ, (n) =>
  `if (${n.RK}(B)==${n.RK}(C))~=(A~=0) then ${n.ip}=${n.ip}+4 end`);

registerHandler(RegOp.LT, (n) =>
  `if (${n.RK}(B)<${n.RK}(C))~=(A~=0) then ${n.ip}=${n.ip}+4 end`);

registerHandler(RegOp.LE, (n) =>
  `if (${n.RK}(B)<=${n.RK}(C))~=(A~=0) then ${n.ip}=${n.ip}+4 end`);

registerHandler(RegOp.TEST, (n) =>
  `if (not ${n.R}[A+1])==(C~=0) then ${n.ip}=${n.ip}+4 end`);

registerHandler(RegOp.TESTSET, (n) =>
  `if (not ${n.R}[B+1])==(C~=0) then ${n.ip}=${n.ip}+4 else ${n.R}[A+1]=${n.R}[B+1] end`);

registerHandler(RegOp.CALL, (n) => {

  const storeR = () =>
    `if C==0 then for _i=1,r.n do ${n.R}[A+_i]=r[_i] end;${n.top}=A+r.n ` +
    `else for _i=1,C-1 do ${n.R}[A+_i]=r[_i] end end`;
  return `do local f=${n.R}[A+1];local r;` +
    `if B==1 then r=${n.tPack}(f()) ` +
    `elseif B==2 then r=${n.tPack}(f(${n.R}[A+2])) ` +
    `elseif B==3 then r=${n.tPack}(f(${n.R}[A+2],${n.R}[A+3])) ` +
    `elseif B==0 then r=${n.tPack}(f(${n.tUnpack}(${n.R},A+2,${n.top}))) ` +
    `else r=${n.tPack}(f(${n.tUnpack}(${n.R},A+2,A+B))) end;` +
    `${storeR()} end`;
});

registerHandler(RegOp.CALL1, (n) =>
  `do local f=${n.R}[A+1];local r=${n.tPack}(f());if C==0 then for _i=1,r.n do ${n.R}[A+_i]=r[_i] end;${n.top}=A+r.n else for _i=1,C-1 do ${n.R}[A+_i]=r[_i] end end end`);

registerHandler(RegOp.CALL2, (n) =>
  `do local f=${n.R}[A+1];local r=${n.tPack}(f(${n.R}[A+2]));if C==0 then for _i=1,r.n do ${n.R}[A+_i]=r[_i] end;${n.top}=A+r.n else for _i=1,C-1 do ${n.R}[A+_i]=r[_i] end end end`);

registerHandler(RegOp.CALL3, (n) =>
  `do local f=${n.R}[A+1];local r=${n.tPack}(f(${n.R}[A+2],${n.R}[A+3]));if C==0 then for _i=1,r.n do ${n.R}[A+_i]=r[_i] end;${n.top}=A+r.n else for _i=1,C-1 do ${n.R}[A+_i]=r[_i] end end end`);

registerHandler(RegOp.TAILCALL, (n) =>
  `do local f=${n.R}[A+1]; local _tr;` +
  `if B==1 then _tr=${n.tPack}(f()) ` +
  `elseif B==2 then _tr=${n.tPack}(f(${n.R}[A+2])) ` +
  `elseif B==3 then _tr=${n.tPack}(f(${n.R}[A+2],${n.R}[A+3])) ` +
  `elseif B==0 then _tr=${n.tPack}(f(${n.tUnpack}(${n.R},A+2,${n.top}))) ` +
  `else _tr=${n.tPack}(f(${n.tUnpack}(${n.R},A+2,A+B))) end; ${n.retVals}=_tr; ${n.retFlag}=true end`);

registerHandler(RegOp.RETURN, (n) =>
  `do if B==0 then ${n.retVals}=${n.tPack}(${n.tUnpack}(${n.R},A+1,${n.top})); ${n.retFlag}=true ` +
  `elseif B==1 then ${n.retFlag}=true; ${n.retVals}=nil ` +
  `else ${n.retVals}=${n.tPack}(${n.tUnpack}(${n.R},A+1,A+B-1)); ${n.retFlag}=true end end`);

registerHandler(RegOp.FORPREP, (n) =>
  `${n.R}[A+1]=${n.R}[A+1]-${n.R}[A+3];${n.ip}=${n.ip}+B*4`);

registerHandler(RegOp.FORLOOP, (n) =>
  `do local step=${n.R}[A+3];local idx=${n.R}[A+1]+step;${n.R}[A+1]=idx;` +
  `local lim=${n.R}[A+2];if step>0 then if idx<=lim then ${n.ip}=${n.ip}+B*4;${n.R}[A+4]=idx end ` +
  `else if idx>=lim then ${n.ip}=${n.ip}+B*4;${n.R}[A+4]=idx end end end`);

registerHandler(RegOp.TFORLOOP, (n) =>
  `do local f=${n.R}[A+1];local s=${n.R}[A+2];local v=${n.R}[A+3];` +
  `local r={f(s,v)};for _i=1,C do ${n.R}[A+3+_i]=r[_i] end;` +
  `if r[1]~=nil then ${n.R}[A+3]=r[1];${n.ip}=${n.ip}+4 end end`);

registerHandler(RegOp.ITERPREP, (n) =>
  `do local it=${n.R}[A+1];if ${n.bType}(it)=="table" then ` +
  `local ok,mt=${n.bPcall}(${n.bGetmeta},it);if ok and ${n.bType}(mt)=="table" and mt.__iter then ` +
  `${n.R}[A+1],${n.R}[A+2],${n.R}[A+3]=mt.__iter(it) else ${n.R}[A+1]=${n.bNext};${n.R}[A+2]=it;${n.R}[A+3]=nil end end end`);

registerHandler(RegOp.GETUPVAL, (n) =>
  `do local _b=${n.upvalues}[B+1];if _b[2] then ${n.R}[A+1]=_b[1][_b[2]] else ${n.R}[A+1]=_b[1] end end`);

registerHandler(RegOp.SETUPVAL, (n) =>
  `do local _b=${n.upvalues}[B+1];if _b[2] then _b[1][_b[2]]=${n.R}[A+1] else _b[1]=${n.R}[A+1] end end`);

registerHandler(RegOp.CLOSEUPVAL, (n) =>
  `do local _n=0;for _i=1,#${n.openUVs} do local _b=${n.openUVs}[_i];if _b[2]>=A+1 then ` +
  `_b[1]=_b[1][_b[2]];_b[2]=nil else _n=_n+1;${n.openUVs}[_n]=_b end end;` +
  `for _i=_n+1,#${n.openUVs} do ${n.openUVs}[_i]=nil end end`);

registerHandler(RegOp.VARARG, (n) =>
  `do if B==0 then for _i=1,${n.vaCount} do ${n.R}[A+_i]=${n.varargs}[_i] end;${n.top}=A+${n.vaCount} ` +
  `else for _i=1,B-1 do ${n.R}[A+_i]=${n.varargs}[_i] end end end`);

registerHandler(RegOp.CLOSURE, (n, ctx) => {
  const pos = ctx.level !== "debug";

  const { pK, pC, pP, pU, pN } = ctx.protoKeys;
  const gK = pos ? "[1]" : `.${pK}`;
  const gC = pos ? "[2]" : `.${pC}`;
  const gP = pos ? "[3]" : `.${pP}`;
  const gU = pos ? "[4]" : `.${pU}`;
  const gN = pos ? "[5]" : `.${pN}`;
  const gMR = pos ? "[6]" : ".mR";
  return `do local proto=${n.protos}[B+1];if proto then ` +
    `local nU={};if proto${gU} then for _ui,_ud in ${n.bIpairs}(proto${gU}) do ` +
    `if _ud[1]==1 then local _b;for _oi=1,#${n.openUVs} do if ${n.openUVs}[_oi][2]==_ud[2]+1 then _b=${n.openUVs}[_oi];break end end;` +
    `if not _b then _b={${n.R},_ud[2]+1};${n.openUVs}[#${n.openUVs}+1]=_b end;nU[_ui]=_b ` +
    `else nU[_ui]=${n.upvalues}[_ud[2]+1] end end end;` +
    `${n.R}[A+1]=function(...) return ${n.run}(proto${gC},proto${gK},proto${gP},proto${gU} and nU or {},{...},${n.bSelect}("#",...),proto${gMR},proto${gN}) end;${n.owned}[${n.R}[A+1]]=true ` +
    `else ${n.R}[A+1]=nil end end`;
});

registerHandler(RegOp.PCALL, (n) =>
  `do local f=${n.R}[A+1];local r;` +
  `if B==1 then r=${n.tPack}(${n.bPcall}(f)) ` +
  `elseif B==2 then r=${n.tPack}(${n.bPcall}(f,${n.R}[A+2])) ` +
  `elseif B==3 then r=${n.tPack}(${n.bPcall}(f,${n.R}[A+2],${n.R}[A+3])) ` +
  `else r=${n.tPack}(${n.bPcall}(f,${n.tUnpack}(${n.R},A+2,A+B))) end;` +
  `if C==0 then for _i=1,r.n do ${n.R}[A+_i]=r[_i] end;${n.top}=A+r.n ` +
  `else for _i=1,C-1 do ${n.R}[A+_i]=r[_i] end end end`);

registerHandler(RegOp.XPCALL, (n) =>
  `do local f=${n.R}[A+1];local eh=${n.R}[A+2];local r;` +
  `if B<=2 then r=${n.tPack}(${n.bXpcall}(f,eh)) ` +
  `elseif B==3 then r=${n.tPack}(${n.bXpcall}(f,eh,${n.R}[A+3])) ` +
  `else r=${n.tPack}(${n.bXpcall}(f,eh,${n.tUnpack}(${n.R},A+3,A+B))) end;` +
  `if C==0 then for _i=1,r.n do ${n.R}[A+_i]=r[_i] end;${n.top}=A+r.n ` +
  `else for _i=1,C-1 do ${n.R}[A+_i]=r[_i] end end end`);

registerHandler(RegOp.FUSED_TEST_JMP, (n) => {
  const v = Math.floor(rng() * 3);
  if (v === 0)
    return `do local _j=${n.code}[${n.ip}+2];if (not ${n.R}[A+1])==(C~=0) then ${n.ip}=${n.ip}+4 else ${n.ip}=${n.ip}+4+_j*4 end end`;
  if (v === 1)
    return `do local _j=${n.code}[${n.ip}+2];if (not ${n.R}[A+1])~=(C~=0) then ${n.ip}=${n.ip}+4+_j*4 else ${n.ip}=${n.ip}+4 end end`;
  return `do local _o=${n.code}[${n.ip}+2]*4;${n.ip}=${n.ip}+4;if (not ${n.R}[A+1])~=(C~=0) then ${n.ip}=${n.ip}+_o end end`;
});

registerHandler(RegOp.FUSED_EQ_JMP, (n) => {
  const v = Math.floor(rng() * 3);
  if (v === 0)
    return `do local _j=${n.code}[${n.ip}+2];if (${n.RK}(B)==${n.RK}(C))~=(A~=0) then ${n.ip}=${n.ip}+4 else ${n.ip}=${n.ip}+4+_j*4 end end`;
  if (v === 1)
    return `do local _j=${n.code}[${n.ip}+2];if (${n.RK}(B)==${n.RK}(C))==(A~=0) then ${n.ip}=${n.ip}+4+_j*4 else ${n.ip}=${n.ip}+4 end end`;
  return `do local _lv,_rv=${n.RK}(B),${n.RK}(C);local _j=${n.code}[${n.ip}+2];if (_lv==_rv)~=(A~=0) then ${n.ip}=${n.ip}+4 else ${n.ip}=${n.ip}+4+_j*4 end end`;
});

registerHandler(RegOp.FUSED_LT_JMP, (n) =>
  `do local _lv,_rv=${n.RK}(B),${n.RK}(C);local _o=${n.code}[${n.ip}+2]*4;${n.ip}=${n.ip}+4;if (_lv<_rv)==(A~=0) then ${n.ip}=${n.ip}+_o end end`);

registerHandler(RegOp.FUSED_LE_JMP, (n) => {
  const v = Math.floor(rng() * 3);
  if (v === 0)
    return `do local _j=${n.code}[${n.ip}+2];if (${n.RK}(B)<=${n.RK}(C))~=(A~=0) then ${n.ip}=${n.ip}+4 else ${n.ip}=${n.ip}+4+_j*4 end end`;
  if (v === 1)
    return `do local _j=${n.code}[${n.ip}+2];if (${n.RK}(B)<=${n.RK}(C))==(A~=0) then ${n.ip}=${n.ip}+4+_j*4 else ${n.ip}=${n.ip}+4 end end`;
  return `do local _lv,_rv=${n.RK}(B),${n.RK}(C);local _o=${n.code}[${n.ip}+2]*4;${n.ip}=${n.ip}+4;if (_lv<=_rv)==(A~=0) then ${n.ip}=${n.ip}+_o end end`;
});

registerHandler(RegOp.FUSED_TESTSET_JMP, (n) => {
  const v = Math.floor(rng() * 2);
  if (v === 0)
    return `do local _j=${n.code}[${n.ip}+2];if (not ${n.R}[B+1])==(C~=0) then ${n.ip}=${n.ip}+4 else ${n.R}[A+1]=${n.R}[B+1];${n.ip}=${n.ip}+4+_j*4 end end`;
  return `do local _bv=${n.R}[B+1];local _j=${n.code}[${n.ip}+2];if (not _bv)==(C~=0) then ${n.ip}=${n.ip}+4 else ${n.R}[A+1]=_bv;${n.ip}=${n.ip}+4+_j*4 end end`;
});

registerHandler(RegOp.DOT3, (n) =>
  `${n.R}[A+1]=${n.RK}(B)*${n.RK}(C)+${n.RK}(${n.code}[${n.ip}+1])*${n.RK}(${n.code}[${n.ip}+2])+${n.RK}(${n.code}[${n.ip}+3])*${n.RK}(${n.code}[${n.ip}+5]);${n.ip}=${n.ip}+8`);

registerHandler(RegOp.SDF_R, (n) =>
  `do local _v=${n.R}[${n.code}[${n.ip}+3]+1](${n.RK}(B)*${n.RK}(B)+${n.RK}(C)*${n.RK}(C)+${n.RK}(${n.code}[${n.ip}+1])*${n.RK}(${n.code}[${n.ip}+1]));${n.R}[A+1]=${n.code}[${n.ip}+5]~=0 and _v-${n.RK}(${n.code}[${n.ip}+2]) or _v end;${n.ip}=${n.ip}+8`);

registerHandler(RegOp.LOADK_IDX, (n) =>
  `${n.R}[A+1]=${n.K}[B+1][${n.RK}(C)]`);

registerHandler(RegOp.FUSED_GGET, (n) => {
  const v = Math.floor(rng() * 3);
  const dbg = safeEnv('DEBUG_VM') === '1';
  const nilG = dbg ? `if _g==nil then warn("[FUSED_GGET] nil global: "..tostring(${n.K}[B+1])) end;` : '';
  if (v === 0)
    return `do local _A2=${n.code}[${n.ip}+1];local _C2=${n.code}[${n.ip}+3];local _g=${n.env}[${n.K}[B+1]];${nilG}${n.R}[A+1]=_g;${n.R}[_A2+1]=_g[${n.RK}(_C2)];${n.ip}=${n.ip}+4 end`;
  if (v === 1)
    return `do local _A2=${n.code}[${n.ip}+1];local _C2=${n.code}[${n.ip}+3];local _g=${n.env}[${n.K}[B+1]];${nilG}${n.R}[A+1]=_g;${n.R}[_A2+1]=_g[${n.RK}(_C2)];${n.ip}=${n.ip}+4 end`;
  return `do local _g=${n.env}[${n.K}[B+1]];${nilG}${n.R}[A+1]=_g;local _k=${n.RK}(${n.code}[${n.ip}+3]);${n.R}[${n.code}[${n.ip}+1]+1]=_g[_k];${n.ip}=${n.ip}+4 end`;
});

registerHandler(RegOp.FUSED_LOADKK, (n) => {
  const v = Math.floor(rng() * 2);
  if (v === 0)
    return `do local _A2=${n.code}[${n.ip}+1];local _B2=${n.code}[${n.ip}+2];${n.R}[A+1]=${n.K}[B+1];${n.R}[_A2+1]=${n.K}[_B2+1];${n.ip}=${n.ip}+4 end`;
  return `do ${n.R}[A+1]=${n.K}[B+1];${n.R}[${n.code}[${n.ip}+1]+1]=${n.K}[${n.code}[${n.ip}+2]+1];${n.ip}=${n.ip}+4 end`;
});

registerHandler(RegOp.FUSED_MOVE_MOVE, (n) => {
  const v = Math.floor(rng() * 2);
  if (v === 0)
    return `do local _A2=${n.code}[${n.ip}+1];local _B2=${n.code}[${n.ip}+2];${n.R}[A+1]=${n.R}[B+1];${n.R}[_A2+1]=${n.R}[_B2+1];${n.ip}=${n.ip}+4 end`;
  return `do ${n.R}[A+1]=${n.R}[B+1];${n.R}[${n.code}[${n.ip}+1]+1]=${n.R}[${n.code}[${n.ip}+2]+1];${n.ip}=${n.ip}+4 end`;
});

registerHandler(RegOp.FUSED_SELF_CALL, (n) => {
  const v = Math.floor(rng() * 2);
  const callBody =
    `local _B2=${n.code}[${n.ip}+2];local _C2=${n.code}[${n.ip}+3];${n.ip}=${n.ip}+4;` +
    `local r;` +
    `if _B2==2 then r=${n.tPack}(f(${n.R}[A+2])) ` +
    `elseif _B2==3 then r=${n.tPack}(f(${n.R}[A+2],${n.R}[A+3])) ` +
    `elseif _B2==0 then r=${n.tPack}(f(${n.tUnpack}(${n.R},A+2,${n.top}))) ` +
    `else r=${n.tPack}(f(${n.tUnpack}(${n.R},A+2,A+_B2))) end;` +
    `if _C2==0 then for _i=1,r.n do ${n.R}[A+_i]=r[_i] end;${n.top}=A+r.n ` +
    `else for _i=1,_C2-1 do ${n.R}[A+_i]=r[_i] end end`;
  if (v === 0)
    return `do ${n.R}[A+2]=${n.R}[B+1];local f=${n.R}[B+1][${n.RK}(C)];${n.R}[A+1]=f;${callBody} end`;
  return `do local _s=${n.R}[B+1];${n.R}[A+2]=_s;local f=_s[${n.RK}(C)];${n.R}[A+1]=f;${callBody} end`;
});

registerHandler(RegOp.FUSED_GGET_CALL, (n) => {

  const v = Math.floor(rng() * 2);
  const readSlot2 = `local _A2=${n.code}[${n.ip}+1];local _C2=${n.code}[${n.ip}+3]`;
  const readSlot3 = `local _A3=${n.code}[${n.ip}+5];local _B3=${n.code}[${n.ip}+6];local _C3=${n.code}[${n.ip}+7]`;
  const gget = v === 0
    ? `local _g=${n.env}[${n.K}[B+1]];${n.R}[A+1]=_g;local f=_g[${n.RK}(_C2)];${n.R}[_A2+1]=f`
    : `local _g=${n.env}[${n.K}[B+1]];${n.R}[A+1]=_g;${n.R}[_A2+1]=_g[${n.RK}(_C2)];local f=${n.R}[_A2+1]`;
  const callBody =
    `local r;` +
    `if _B3==1 then r=${n.tPack}(f()) ` +
    `elseif _B3==2 then r=${n.tPack}(f(${n.R}[_A3+2])) ` +
    `elseif _B3==3 then r=${n.tPack}(f(${n.R}[_A3+2],${n.R}[_A3+3])) ` +
    `elseif _B3==0 then r=${n.tPack}(f(${n.tUnpack}(${n.R},_A3+2,${n.top}))) ` +
    `else r=${n.tPack}(f(${n.tUnpack}(${n.R},_A3+2,_A3+_B3))) end;` +
    `if _C3==0 then for _i=1,r.n do ${n.R}[_A3+_i]=r[_i] end;${n.top}=_A3+r.n ` +
    `else for _i=1,_C3-1 do ${n.R}[_A3+_i]=r[_i] end end`;
  return `do ${readSlot2};${readSlot3};${gget};${n.ip}=${n.ip}+8;${callBody} end`;
});

registerHandler(RegOp.FUSED_LOADK_RET, (n) =>
  `do ${n.R}[A+1]=${n.K}[B+1];${n.ip}=${n.ip}+4;${n.retVals}=${n.tPack}(${n.R}[A+1]);${n.retFlag}=true end`);

registerHandler(RegOp.FUSED_MOVE_RET, (n) =>
  `do local _A2=${n.code}[${n.ip}+1];local _B2=${n.code}[${n.ip}+2];${n.R}[A+1]=${n.R}[B+1];${n.ip}=${n.ip}+4;` +
  `if _B2==0 then ${n.retVals}=${n.tPack}(${n.tUnpack}(${n.R},_A2+1,${n.top}));${n.retFlag}=true ` +
  `elseif _B2==1 then ${n.retFlag}=true;${n.retVals}=nil ` +
  `else ${n.retVals}=${n.tPack}(${n.tUnpack}(${n.R},_A2+1,_A2+_B2-1));${n.retFlag}=true end end`);

function computeJumpTargets(code: number[]): Set<number> {
  const targets = new Set<number>();
  for (let i = 0; i < code.length; i += 4) {
    const op = code[i];
    if (op === RegOp.JMP as number || op === RegOp.FORPREP as number || op === RegOp.FORLOOP as number) {
      const B = code[i + 2];
      const target = i + 4 + B * 4;
      if (target >= 0 && target < code.length) targets.add(target);
    }

    if (op === RegOp.LOADBOOL as number && code[i + 3] !== 0) {
      targets.add(i + 8);
    }
  }
  return targets;
}

function flattenControlFlow(chunk: RegBytecodeChunk): number {
  let totalBlocks = 0;

  function flattenCode(code: number[]): number[] {
    if (code.length <= 16) return code;
    for (let i = 0; i < code.length; i += 4) {
      const op = code[i];
      if (op === (RegOp.DOT3 as number) || op === (RegOp.SDF_R as number)) return code;
    }

    const targets = new Set<number>();
    targets.add(0);
    for (let i = 0; i < code.length; i += 4) {
      const op = code[i];
      if (op === (RegOp.JMP as number) || op === (RegOp.FORPREP as number) || op === (RegOp.FORLOOP as number)) {
        const B = code[i + 2];
        const t = i + 4 + B * 4;
        if (t >= 0 && t <= code.length) targets.add(t);
      }
      if (op === (RegOp.LOADBOOL as number) && code[i + 3] !== 0) targets.add(i + 8);
      if (op === (RegOp.EQ as number) || op === (RegOp.LT as number) || op === (RegOp.LE as number) ||
          op === (RegOp.TEST as number) || op === (RegOp.TESTSET as number) || op === (RegOp.TFORLOOP as number)) {
        targets.add(i + 8);
      }
      if (op === (RegOp.FUSED_TEST_JMP as number) || op === (RegOp.FUSED_EQ_JMP as number) ||
          op === (RegOp.FUSED_LT_JMP as number) || op === (RegOp.FUSED_LE_JMP as number) ||
          op === (RegOp.FUSED_TESTSET_JMP as number)) {
        const _j = code[i + 6];
        const t = i + 8 + _j * 4;
        if (t >= 0 && t <= code.length) targets.add(t);
        targets.add(i + 8);
      }
    }

    for (let i = 0; i < code.length; i += 4) {
      const op = code[i];

      if (op === (RegOp.EQ as number) || op === (RegOp.LT as number) || op === (RegOp.LE as number) ||
          op === (RegOp.TEST as number) || op === (RegOp.TESTSET as number) || op === (RegOp.TFORLOOP as number)) {
        targets.delete(i + 4);
      }

      if (op === (RegOp.LOADBOOL as number) && code[i + 3] !== 0) targets.delete(i + 4);

      if (op === (RegOp.LOADKX as number)) targets.delete(i + 4);

      if (op === (RegOp.DOT3 as number)) {
        targets.delete(i + 4);
        targets.delete(i + 8);
      }

      if (op === (RegOp.SDF_R as number)) {
        targets.delete(i + 4);
        targets.delete(i + 8);
      }

      if (op === (RegOp.SETLIST as number) && code[i + 3] === 0) targets.delete(i + 4);

      if (op === (RegOp.FUSED_TEST_JMP as number) || op === (RegOp.FUSED_EQ_JMP as number) ||
          op === (RegOp.FUSED_LT_JMP as number) || op === (RegOp.FUSED_LE_JMP as number) ||
          op === (RegOp.FUSED_TESTSET_JMP as number) || op === (RegOp.FUSED_GGET as number) ||
          op === (RegOp.FUSED_LOADKK as number) || op === (RegOp.FUSED_MOVE_MOVE as number) ||
          op === (RegOp.FUSED_SELF_CALL as number) || op === (RegOp.FUSED_LOADK_RET as number) ||
          op === (RegOp.FUSED_MOVE_RET as number)) {
        targets.delete(i + 4);
      }

      if (op === (RegOp.FUSED_GGET_CALL as number)) {
        targets.delete(i + 4);
        targets.delete(i + 8);
      }
    }

    for (const t of targets) { if (t < 0 || t >= code.length) targets.delete(t); }

    const unsafeSplit = new Set<number>();
    for (let i = 0; i < code.length; i += 4) {
      const op = code[i];
      if (op === (RegOp.EQ as number) || op === (RegOp.LT as number) || op === (RegOp.LE as number) ||
          op === (RegOp.TEST as number) || op === (RegOp.TESTSET as number) || op === (RegOp.TFORLOOP as number)) {
        unsafeSplit.add(i + 4);
      }
      if (op === (RegOp.LOADBOOL as number) && code[i + 3] !== 0) unsafeSplit.add(i + 4);
      if (op === (RegOp.LOADKX as number)) unsafeSplit.add(i + 4);
      if (op === (RegOp.DOT3 as number)) {
        unsafeSplit.add(i + 4);
        unsafeSplit.add(i + 8);
      }
      if (op === (RegOp.SDF_R as number)) {
        unsafeSplit.add(i + 4);
        unsafeSplit.add(i + 8);
      }
      if (op === (RegOp.SETLIST as number) && code[i + 3] === 0) unsafeSplit.add(i + 4);
      if (op === (RegOp.FUSED_TEST_JMP as number) || op === (RegOp.FUSED_EQ_JMP as number) ||
          op === (RegOp.FUSED_LT_JMP as number) || op === (RegOp.FUSED_LE_JMP as number) ||
          op === (RegOp.FUSED_TESTSET_JMP as number) || op === (RegOp.FUSED_GGET as number) ||
          op === (RegOp.FUSED_LOADKK as number) || op === (RegOp.FUSED_MOVE_MOVE as number) ||
          op === (RegOp.FUSED_SELF_CALL as number) || op === (RegOp.FUSED_LOADK_RET as number) ||
          op === (RegOp.FUSED_MOVE_RET as number)) {
        unsafeSplit.add(i + 4);
      }
      if (op === (RegOp.FUSED_GGET_CALL as number)) {
        unsafeSplit.add(i + 4);
        unsafeSplit.add(i + 8);
      }
    }

    const splitThreshold = 3 + Math.floor(rng() * 3);
    const sortedTargets = Array.from(targets).sort((a, b) => a - b);
    for (let bi = 0; bi < sortedTargets.length; bi++) {
      const bStart = sortedTargets[bi];
      const bEnd = bi + 1 < sortedTargets.length ? sortedTargets[bi + 1] : code.length;
      const bInstrCount = (bEnd - bStart) / 4;
      if (bInstrCount > splitThreshold) {

        const candidates: number[] = [];
        for (let pos = bStart + splitThreshold * 4; pos < bEnd - 4; pos += 4) {
          if (!unsafeSplit.has(pos) && !targets.has(pos)) {
            candidates.push(pos);
          }
        }

        const nSplits = Math.min(candidates.length, 1 + Math.floor(rng() * 3));
        for (let si = candidates.length - 1; si > 0; si--) {
          const sj = Math.floor(rng() * (si + 1));
          [candidates[si], candidates[sj]] = [candidates[sj], candidates[si]];
        }
        for (let si = 0; si < nSplits; si++) {
          targets.add(candidates[si]);
        }
      }
    }

    const blockStarts = Array.from(targets).sort((a, b) => a - b);
    if (blockStarts.length < 3) return code;

    interface JRef { lo: number; ot: number; }
    interface Blk { os: number; oe: number; ins: number[]; jr: JRef[]; }
    const blocks: Blk[] = [];

    for (let bi = 0; bi < blockStarts.length; bi++) {
      const start = blockStarts[bi];
      const end = bi + 1 < blockStarts.length ? blockStarts[bi + 1] : code.length;
      const ins = code.slice(start, end);
      const jr: JRef[] = [];
      const bLen = ins.length;

      for (let j = 0; j < bLen; j += 4) {
        const op = ins[j];
        if (op === (RegOp.JMP as number) || op === (RegOp.FORPREP as number) || op === (RegOp.FORLOOP as number)) {
          jr.push({ lo: j + 2, ot: start + j + 4 + ins[j + 2] * 4 });
        }
        if (op === (RegOp.FUSED_TEST_JMP as number) || op === (RegOp.FUSED_EQ_JMP as number) ||
            op === (RegOp.FUSED_LT_JMP as number) || op === (RegOp.FUSED_LE_JMP as number) ||
            op === (RegOp.FUSED_TESTSET_JMP as number)) {
          jr.push({ lo: j + 6, ot: start + j + 8 + ins[j + 6] * 4 });
        }
      }

      const lastOp = ins[bLen - 4];
      const secOp = bLen >= 8 ? ins[bLen - 8] : -1;

      const isTerm = lastOp === (RegOp.JMP as number) || lastOp === (RegOp.RETURN as number) ||
        lastOp === (RegOp.TAILCALL as number) || lastOp === (RegOp.FORPREP as number) ||
        lastOp === (RegOp.FUSED_LOADK_RET as number) || lastOp === (RegOp.FUSED_MOVE_RET as number);

      const isCondJmp = bLen >= 8 &&
        (secOp === (RegOp.EQ as number) || secOp === (RegOp.LT as number) || secOp === (RegOp.LE as number) ||
         secOp === (RegOp.TEST as number) || secOp === (RegOp.TESTSET as number) ||
         secOp === (RegOp.TFORLOOP as number)) && lastOp === (RegOp.JMP as number);

      const isFusedCond = bLen >= 8 &&
        (secOp === (RegOp.FUSED_TEST_JMP as number) || secOp === (RegOp.FUSED_EQ_JMP as number) ||
         secOp === (RegOp.FUSED_LT_JMP as number) || secOp === (RegOp.FUSED_LE_JMP as number) ||
         secOp === (RegOp.FUSED_TESTSET_JMP as number)) && (lastOp === (RegOp.NOP as number) || lastOp === (RegOp.JMP as number));

      if (isCondJmp || isFusedCond) {

        ins.push(RegOp.JMP as number, 0, 0, 0);
        jr.push({ lo: ins.length - 2, ot: end });
      } else if (lastOp === (RegOp.FORLOOP as number)) {

        ins.push(RegOp.JMP as number, 0, 0, 0);
        jr.push({ lo: ins.length - 2, ot: end });
      } else if (!isTerm && end < code.length) {

        ins.push(RegOp.JMP as number, 0, 0, 0);
        jr.push({ lo: ins.length - 2, ot: end });
      }

      blocks.push({ os: start, oe: end, ins, jr });
    }

    for (let i = blocks.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [blocks[i], blocks[j]] = [blocks[j], blocks[i]];
    }

    const origToNew = new Map<number, number>();
    let pos = 4;
    for (const b of blocks) {
      const bNew = pos;
      for (let off = 0; off < b.oe - b.os; off += 4) {
        origToNew.set(b.os + off, bNew + off);
      }
      pos += b.ins.length;
    }
    origToNew.set(code.length, pos);

    const entryTarget = origToNew.get(0)!;
    const entryB = (entryTarget - 4) / 4;

    for (const b of blocks) {
      const bNew = origToNew.get(b.os)!;
      for (const ref of b.jr) {
        let nt = origToNew.get(ref.ot);
        if (nt === undefined) {

          for (const b2 of blocks) {
            if (ref.ot >= b2.os && ref.ot < b2.oe) {
              nt = origToNew.get(b2.os)! + (ref.ot - b2.os);
              break;
            }
          }
          if (nt === undefined) { nt = pos; }
        }

        const ipAfter = bNew + ref.lo + 2;
        b.ins[ref.lo] = (nt - ipAfter) / 4;
      }
    }

    const newCode: number[] = [RegOp.JMP as number, 0, entryB, 0];
    for (const b of blocks) newCode.push(...b.ins);

    totalBlocks += blocks.length;
    return newCode;
  }

  chunk.code = flattenCode(chunk.code);
  if (chunk.protos) {
    for (const proto of chunk.protos) {
      totalBlocks += flattenControlFlow(proto);
    }
  }
  return totalBlocks;
}

function buildFusionPatterns(enabled: Set<number>): FusionPattern[] {
  const patterns: FusionPattern[] = []
  const add = (id: number, name: string, slots: number, match: (code: number[], i: number) => boolean) => {
    if (enabled.has(id)) patterns.push({ id, name, slots, match })
  }
  add(1, 'test_jmp', 2, (c, i) => (c[i] === (RegOp.TEST as number) || c[i] === (RegOp.TESTSET as number)) && c[i + 4] === (RegOp.JMP as number))
  add(2, 'eq_jmp', 2, (c, i) => c[i] === (RegOp.EQ as number) && c[i + 4] === (RegOp.JMP as number))
  add(4, 'le_jmp', 2, (c, i) => c[i] === (RegOp.LE as number) && c[i + 4] === (RegOp.JMP as number))
  add(7, 'getglobal_call', 2, (c, i) => c[i] === (RegOp.GETGLOBAL as number) && c[i + 4] === (RegOp.CALL as number))
  add(9, 'loadkk', 2, (c, i) => c[i] === (RegOp.LOADK as number) && c[i + 4] === (RegOp.LOADK as number))
  add(10, 'move_move', 2, (c, i) => c[i] === (RegOp.MOVE as number) && c[i + 4] === (RegOp.MOVE as number))
  return patterns
}

function applyFusionPass(chunk: RegBytecodeChunk, enabledPatterns: Set<number>, fusionRate: number): number {
  const patterns = buildFusionPatterns(enabledPatterns)
  if (!patterns.length) return 0
  let fusions = 0
  const code = chunk.code.slice()
  const out: number[] = []
  let i = 0
  while (i < code.length) {
    let fused = false
    const op = code[i]!
    if (rng() < fusionRate) {
      for (const pat of patterns) {
        if (i + pat.slots * 4 > code.length) continue
        if (!pat.match(code, i)) continue
        if (pat.id === 1) { const isTestSet = op === (RegOp.TESTSET as number); out.push((isTestSet ? RegOp.FUSED_TESTSET_JMP : RegOp.FUSED_TEST_JMP) as number, code[i + 1]!, code[i + 2]!, code[i + 3]!); out.push(RegOp.JMP as number, 0, code[i + 6]!, 0); i += 8; fused = true; fusions++; break }
        if (pat.id === 2) { out.push(RegOp.FUSED_EQ_JMP as number, code[i + 1]!, code[i + 2]!, code[i + 3]!); out.push(RegOp.JMP as number, 0, code[i + 6]!, 0); i += 8; fused = true; fusions++; break }
        if (pat.id === 3) { out.push(RegOp.FUSED_LT_JMP as number, code[i + 1]!, code[i + 2]!, code[i + 3]!); out.push(RegOp.JMP as number, 0, code[i + 6]!, 0); i += 8; fused = true; fusions++; break }
        if (pat.id === 4) { out.push(RegOp.FUSED_LE_JMP as number, code[i + 1]!, code[i + 2]!, code[i + 3]!); out.push(RegOp.JMP as number, 0, code[i + 6]!, 0); i += 8; fused = true; fusions++; break }
        if (pat.id === 5) { out.push(RegOp.FUSED_LOADK_RET as number, code[i + 1]!, code[i + 2]!, code[i + 7]!); i += 8; fused = true; fusions++; break }
        if (pat.id === 6) { out.push(RegOp.FUSED_MOVE_RET as number, code[i + 1]!, code[i + 2]!, code[i + 7]!); i += 8; fused = true; fusions++; break }
        if (pat.id === 7) { out.push(RegOp.FUSED_GGET_CALL as number, code[i + 1]!, code[i + 2]!, code[i + 5]!); out.push(code[i + 6]!, code[i + 7]!, 0, 0); i += 8; fused = true; fusions++; break }
        if (pat.id === 8) { out.push(RegOp.FUSED_SELF_CALL as number, code[i + 1]!, code[i + 2]!, code[i + 3]!); out.push(code[i + 5]!, code[i + 6]!, code[i + 7]!, 0); i += 8; fused = true; fusions++; break }
        if (pat.id === 9) { out.push(RegOp.FUSED_LOADKK as number, code[i + 1]!, code[i + 2]!, 0); out.push(RegOp.EXTRAARG as number, code[i + 5]!, code[i + 6]!, 0); i += 8; fused = true; fusions++; break }
        if (pat.id === 10) { out.push(RegOp.FUSED_MOVE_MOVE as number, code[i + 1]!, code[i + 2]!, 0); out.push(RegOp.EXTRAARG as number, code[i + 5]!, code[i + 6]!, 0); i += 8; fused = true; fusions++; break }
      }
    }
    if (!fused) { out.push(code[i]!, code[i + 1]!, code[i + 2]!, code[i + 3]!); i += 4 }
  }
  chunk.code = out
  if (chunk.protos) for (const p2 of chunk.protos) fusions += applyFusionPass(p2, enabledPatterns, fusionRate)
  return fusions
}

function collectUsedOpcodes(chunk: { code: number[]; protos?: { code: number[]; protos?: any[] }[] }): Set<number> {
  const used = new Set<number>()
  for (let i = 0; i < chunk.code.length; i += 4) used.add(chunk.code[i]!)
  if (chunk.protos) for (const p2 of chunk.protos) for (const op of collectUsedOpcodes(p2)) used.add(op)
  return used
}

function generateHandlerNoise(n: NameMap, op: number): string {
  const v = `_n${randomName(1)}`
  return `local ${v}=${Math.floor(rng() * 100)}`
}

function buildHandlerBodies(n: NameMap, ctx: BuildCtx, usedOps?: Set<number>): Map<number, string> {
  const bodies = new Map<number, string>()
  for (const [op, gen] of handlerRegistry.entries()) {
    const raw = op as number
    const enc = ctx.doShuffle ? (ctx.opcodeEncode[raw] ?? raw) : raw
    if (usedOps && usedOps.size && !usedOps.has(enc)) continue
    bodies.set(enc, gen(n, ctx))
  }
  return bodies
}

function buildBuiltinCaptures(ctx: BuildCtx): { code: string; assignOnly: string } {
  const n = ctx.names
  const lines: string[] = []
  const assign: string[] = []
  const cap = (name: string, expr: string) => { lines.push(`local ${name}=${expr}`); assign.push(`${name}=${expr}`) }
  cap(n.bPcall, 'pcall'); cap(n.bXpcall, 'xpcall'); cap(n.bSelect, 'select'); cap(n.bType, 'type')
  cap(n.bTconcat, 'table.concat'); cap(n.bTcreate, 'table.create'); cap(n.bMfloor, 'math.floor')
  cap(n.bIpairs, 'ipairs'); cap(n.bTostring, 'tostring'); cap(n.bRawget, 'rawget')
  cap(n.bSetmeta, 'setmetatable'); cap(n.bBxor, 'bit32.bxor'); cap(n.bBand, 'bit32.band')
  cap(n.bGetmeta, 'getmetatable'); cap(n.bNext, 'next')
  return { code: lines.join(';'), assignOnly: assign.join(';') }
}

function buildVMRuntime(ctx: BuildCtx, assignStyle: boolean = false): string {
  const n = ctx.names
  const builtins = buildBuiltinCaptures(ctx)
  const L: string[] = []
  L.push(assignStyle ? builtins.assignOnly : builtins.code)
  L.push(`local ${n.tPack}=table.pack; local ${n.tUnpack}=table.unpack`)
  L.push(`local function ${n.run}(${n.code},${n.K},${n.protos},${n.upvalues},${n.varargs},${n.vaCount},${n.maxRegs},${n.nParams})`)
  L.push(`local ${n.R}=${n.bTcreate}(${n.maxRegs})`)
  L.push(`for _i=1,${n.nParams} do ${n.R}[_i]=${n.varargs}[_i] end`)
  L.push(`local ${n.ip}=1; local ${n.retFlag}=false; local ${n.retVals}=nil; local ${n.openUVs}={}; local ${n.top}=${n.maxRegs}; local ${n.ic}={}; local ${n.owned}={}`)
  L.push(`local function ${n.RK}(x) if x>=${RK_OFFSET} then return ${n.K}[x-${RK_OFFSET - 1}] else return ${n.R}[x+1] end end`)
  const bodies = buildHandlerBodies(n, ctx, ctx.usedOps)
  L.push(`local ${n.handlers}={}`)
  for (const [op, body] of bodies.entries()) L.push(`${n.handlers}[${op}]=function(A,B,C) ${body} end`)
  L.push(`while true do`)
  L.push(`if ${n.retFlag} then if ${n.retVals} then return ${n.tUnpack}(${n.retVals},1,${n.retVals}.n) end return end`)
  L.push(`local _op=${n.code}[${n.ip}]; if _op==nil then return end`)
  if (ctx.rotSeed > 0 && !ctx.loadTimeDecode) {
    L.push(`local _flat=${n.ip}`)
    L.push(`local _rk=${n.bBand}(${ctx.rotSeed}+_flat*${ctx.rotStep}+_flat*_flat*${ctx.rotStep2},0xFF)`)
    L.push(`_op=${n.bBxor}(_op,_rk)`)
  }
  L.push(`local A=${n.code}[${n.ip}+1] or 0; local B=${n.code}[${n.ip}+2] or 0; local C=${n.code}[${n.ip}+3] or 0; ${n.ip}=${n.ip}+4`)
  L.push(`local _h=${n.handlers}[_op]; if _h then _h(A,B,C) else error("${seededMsg()}",0) end`)
  L.push(`end; end`)
  return L.join('\n')
}

function buildEnvSetup(ctx: BuildCtx): string {
  const n = ctx.names
  return `local ${n.genv}=(type(getgenv)=="function" and getgenv())or(type(getfenv)=="function" and getfenv(0))or _G; local ${n.env}=setmetatable({},{__index=function(_,k) return ${n.genv}[k] end})`
}

function buildEnvFragments(ctx: BuildCtx): { fragments: Fragment[]; forwardDecls: string[] } {
  const n = ctx.names
  return { fragments: [{ code: `local ${n.genv}=(type(getgenv)=="function" and getgenv())or(type(getfenv)=="function" and getfenv(0))or _G`, layer: 0 }, { code: `local ${n.env}=setmetatable({},{__index=function(_,k) return ${n.genv}[k] end})`, layer: 0 }], forwardDecls: [] }
}

function buildCodeDecodeFragment(ctx: BuildCtx, dC: string, dP: string, digest: number): Fragment {
  return { code: `local ${dC}=${ctx.names.code}; local ${dP}=${ctx.names.protos}`, layer: 1 }
}

function nBxorCall(ctx: BuildCtx, a: string, b: string): string { return `${ctx.names.bBxor}(${a},${b})` }

function buildDecoderChain(ctx: BuildCtx, Ksym: string, Csym: string, Psym: string, Usym: string, Nsym: string, protos: RegBytecodeChunk[] | undefined): string {
  const n = ctx.names
  const L: string[] = []
  L.push(`local function _decProto(p)`)
  L.push(`local _c=p[${Csym}] or p.C or {}; local _k=p[${Ksym}] or p.K or {}; local _p=p[${Psym}] or p.P or {}`)
  L.push(`local _code={}; for i=1,#_c,4 do _code[#_code+1]={_c[i],_c[i+1],_c[i+2],_c[i+3]} end`)
  L.push(`local _protos={}; for i=1,#_p do _protos[i]=_decProto(_p[i]) end`)
  L.push(`return {K=_k,code=_code,protos=_protos,U=p[${Usym}] or p.U or 0,nParams=p[${Nsym}] or p.nParams or 0,maxRegs=p.maxRegs or 0}`)
  L.push(`end; return _decProto`)
  return L.join('\n')
}

function generateJunkFragments(fragments: Fragment[], forwardDecls: string[], n?: NameMap): void {
  for (let i = 0; i < 1 + Math.floor(rng() * 2); i++) fragments.push({ code: `local _j${Math.floor(rng()*100000).toString(36)}=${Math.floor(rng()*1000)}`, layer: 0 })
}

function generateDynamicSeed(chunk: RegBytecodeChunk): number {
  let h = 0x811c9dc5
  const mix = (v: number) => { h ^= v & 0xFF; h = Math.imul(h, 0x01000193) }
  mix(chunk.code.length)
  for (let i = 0; i < Math.min(32, chunk.code.length); i++) mix(chunk.code[i]!)
  return h >>> 0
}

function serializeBytecodeAsBinary(chunk: RegBytecodeChunk, ctx: BuildCtx): Uint8Array {
  const out: number[] = []
  for (const v of chunk.code) { out.push(v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, (v >>> 24) & 0xFF) }
  return new Uint8Array(out)
}

export function generateRegVM(chunk: RegBytecodeChunk, options: RegVMGenOptions = {}): string {
  const level = options.level ?? 'normal'
  const seed = (options.polymorphicSeed ?? generateDynamicSeed(chunk)) >>> 0
  seedRandom(seed); resetNames()
  const params = deriveParams(seed)
  const n = createNameMap(level)
  const doShuffle = featureEnabled(options, 'opcodeShuffle', level !== 'debug')
  const { encode: opcodeEncode, decode: opcodeDecode, encode2: opcodeEncode2 } = shuffleOpcodes(doShuffle)
  const w = level !== 'debug'
  const rotSeed = w && (options.rollingKey ?? true) && !options.loadTimeDecode ? (1 + Math.floor(rng() * 254)) : 0
  const rotStep = w ? (1 + Math.floor(rng() * 254)) : 0
  const rotStep2 = w ? (1 + Math.floor(rng() * 254)) : 0
  const protoKeys = level === 'max'
    ? { pK: randomName(2), pC: randomName(2), pP: randomName(2), pU: randomName(2), pN: randomName(2) }
    : { pK: '_K', pC: '_C', pP: '_P', pU: '_U', pN: '_N' }
  const ctx: BuildCtx = {
    level, seed, names: n, opcodeEncode, opcodeEncode2, opcodeDecode,
    doShuffle, encodeStrings: featureEnabled(options, 'stringEncoding', false),
    xorKey: (seed ^ params.xorBase) & 0xFF, xorStep: params.xorStep & 0xFF,
    includeExecutor: options.executorGlobals ?? (level !== 'debug'),
    protoKeys,
    debugTrace: options.debugTrace ?? false, rawByteStrings: options.rawByteStrings ?? false,
    selfModifyingCode: options.selfModifyingCode ?? false, loadTimeDecode: options.loadTimeDecode ?? false,
    rootDigest: 0, optimizeIR: options.optimizeIR ?? false, fastOwned: options.fastOwned ?? false,
    opcodeFreq: new Map(), dispatcherCount: Math.max(1, Math.min(4, options.dispatcherCount ?? 1)), dispatcherSeed: options.dispatcherSeed ?? seed,
    sandboxPolicy: options.sandboxPolicy ?? 'standard', params,
    sbox: Array.from({ length: 256 }, (_, i) => i), sboxInverse: Array.from({ length: 256 }, (_, i) => i),
    helixSeed: seed, helixMul: params.shiftMul, cascadeKey: params.xorBase, cascadeMul: params.prime,
    checkKeyA: params.hashRotate, checkKeyB: params.addend & 0xFF, checkStepA: params.xorStep, checkStepB: params.saltShift,
    spiralPrime: params.prime, spiralOffset: params.rotation, layerVariants: [0, 1, 2],
    dispatchVariant: options.dispatchVariant ?? 0, dispatchMask: 0xFF, rotSeed, rotStep, rotStep2,
    argPerm: Array.from({ length: 256 }, () => [0, 1, 2, 3]),
  }
  const NO_SEC = safeEnv('NO_SEC')
  const NO_CIPHER = safeEnv('NO_CIPHER')
  const DUMP_RAW = safeEnv('DUMP_RAW')
  void NO_SEC; void NO_CIPHER; void DUMP_RAW
  if (ctx.optimizeIR && level !== 'debug') optimizeRegIR(chunk)
  if (featureEnabled(options, 'opcodeFusion', false)) {
    const fusionPatterns = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    const pick = fusionPatterns.filter(() => rng() > 0.3)
    let hasCompilerFused = false
    const scanFused = (code: number[]): void => {
      for (let i = 0; i < code.length; i += 4) {
        if (code[i] === (RegOp.DOT3 as number) || code[i] === (RegOp.SDF_R as number)) hasCompilerFused = true
      }
    }
    scanFused(chunk.code)
    if (chunk.protos) for (const p of chunk.protos) scanFused(p.code)
    if (!hasCompilerFused) applyFusionPass(chunk, new Set(pick.length ? pick : fusionPatterns.slice(0, 6)), 0.6 + rng() * 0.25)
  }
  if (featureEnabled(options, 'controlFlowFlattening', level !== 'debug')) flattenControlFlow(chunk)
  const mapCode = (code: number[]): number[] => {
    if (!doShuffle) return code
    const out = code.slice()
    for (let i = 0; i < out.length; i += 4) out[i] = opcodeEncode[out[i]!] ?? out[i]!
    return out
  }
  const mappedChunk: RegBytecodeChunk = {
    ...chunk,
    code: mapCode(chunk.code),
    protos: (chunk.protos ?? []).map(function mapProto(p): RegBytecodeChunk { return { ...p, code: mapCode(p.code), protos: (p.protos ?? []).map(mapProto) } }),
  }
  ctx.usedOps = collectUsedOpcodes(mappedChunk)
  const Kser = serializeConstants(mappedChunk.K, ctx)
  const Cser = serializeRegCode(mappedChunk.code, ctx)
  const Pser = serializeRegProtos(mappedChunk.protos, ctx)
  const runtime = buildVMRuntime(ctx)
  const envSetup = buildEnvSetup(ctx)
  const me = mappedChunk.nParams ?? 0
  const he = mappedChunk.maxRegs ?? 0
  const src = [
    envSetup,
    `local ${n.K}=${Kser}`,
    `local ${n.code}=${Cser}`,
    `local ${n.protos}=${Pser}`,
    runtime,
    `local _main={K=${n.K},code=${n.code},protos=${n.protos},U=0,nParams=${me},maxRegs=${he}}`,
    `return ${n.run}(_main.code,_main.K,_main.protos,{},{...},select("#",...),_main.maxRegs,_main.nParams)`,
  ].join('\n')
  if (level === 'debug' || safeEnv('NO_CIPHER') === '1') return src
  return wrapCustomCipher(src)
}
