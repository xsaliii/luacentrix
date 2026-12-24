import type { BytecodeChunk, Constant } from './bytecode.js'
import { rng, randomName } from './vm-gen-state.js'
import { toHexLit, toHexInt, obfuscateNumber, luaStringLiteral, toUTF8Bytes, mapBytecode } from './vm-gen-util.js'

export function encryptByte(b: number, dk: number, strategy: number): number {
  if (strategy === 0) return b ^ dk;
  if (strategy === 1) return (b + dk) & 0xFF;
  if (strategy === 2) return b ^ (((dk << 3) | (dk >>> 5)) & 0xFF);
  return (b + (dk ^ 0xAA)) & 0xFF;
}

export function encryptStringLazy(bytes: number[], idx1: number, baseKey: number, keyPrime: number, doMutation: boolean = false): number[] {
  let key = ((baseKey ^ Math.imul(idx1, keyPrime)) >>> 0);

  const strategy = doMutation ? ((key >>> 16) & 3) : 0;
  const result: number[] = [];
  for (let j = 0; j < bytes.length; j++) {
    const dk = key & 0xFF;
    const encrypted = encryptByte(bytes[j], dk, strategy);
    result.push(encrypted);
    key = ((key ^ bytes[j]) >>> 0);
    key = (((key << 7) | (key >>> 25)) >>> 0);
  }
  return result;
}

export function encryptStringFragment(bytes: number[], idx1: number, baseKey: number, keyPrime: number, doMutation: boolean = false): number[] {

  const fragSize = doMutation ? (2 + Math.floor(rng() * 5)) : (2 + Math.floor(rng() * 3));
  const nRealFrags = Math.ceil(bytes.length / fragSize);

  const padded = [...bytes];
  while (padded.length < nRealFrags * fragSize) padded.push(0);

  const nFakes = doMutation
    ? Math.max(1, Math.floor(nRealFrags * (0.30 + rng() * 0.20)))
    : Math.max(1, Math.floor(nRealFrags * (0.25 + rng() * 0.10)));
  const totalFrags = nRealFrags + nFakes;

  const allPos: number[] = [];
  for (let i = 1; i <= totalFrags; i++) allPos.push(i);
  for (let i = allPos.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [allPos[i], allPos[j]] = [allPos[j], allPos[i]];
  }
  const perm = allPos.slice(0, nRealFrags);

  const data = new Array(totalFrags * fragSize);
  for (let i = 0; i < data.length; i++) data[i] = Math.floor(rng() * 256);

  let key = ((baseKey ^ Math.imul(idx1, keyPrime)) >>> 0);
  const strategy = doMutation ? ((key >>> 16) & 3) : 0;

  for (let fi = 0; fi < nRealFrags; fi++) {
    const storagePos = perm[fi];
    const dataOffset = (storagePos - 1) * fragSize;
    for (let bi = 0; bi < fragSize; bi++) {
      const origByte = padded[fi * fragSize + bi];
      const dk = key & 0xFF;
      data[dataOffset + bi] = encryptByte(origByte, dk, strategy);
      key = ((key ^ origByte) >>> 0);
      key = (((key << 7) | (key >>> 25)) >>> 0);
    }
  }

  const result: number[] = [];
  result.push(-nRealFrags);
  result.push(fragSize);
  result.push(totalFrags);
  result.push(bytes.length);
  for (const p of perm) result.push(p);
  for (const d of data) result.push(d);
  return result;
}

export function buildStringPools(
  K: (Constant | any)[],
  lazyBaseKey: number,
  lazyKeyPrime: number,
  doMutation: boolean,
): { processedK: any[]; pools: number[][] } {
  const nPools = 2 + Math.floor(rng() * 3);
  const pools: number[][] = [];
  for (let i = 0; i < nPools; i++) {

    const junk: number[] = [];
    for (let j = 0; j < 2 + Math.floor(rng() * 5); j++) junk.push(Math.floor(rng() * 256));
    pools.push(junk);
  }

  const processedK: any[] = [...K];

  for (let i = 0; i < K.length; i++) {
    if (typeof K[i] !== "string") continue;
    const str = K[i] as string;
    if (str.length === 0) continue;

    const bytes = toUTF8Bytes(str);
    const idx1 = i + 1;

    const encrypted = encryptStringLazy(bytes, idx1, lazyBaseKey, lazyKeyPrime, doMutation);

    const poolIdx = Math.floor(rng() * nPools);

    for (let j = 0; j < 1 + Math.floor(rng() * 6); j++) pools[poolIdx].push(Math.floor(rng() * 256));

    const offset = pools[poolIdx].length + 1;

    for (const b of encrypted) pools[poolIdx].push(b);

    for (let j = 0; j < 1 + Math.floor(rng() * 6); j++) pools[poolIdx].push(Math.floor(rng() * 256));

    processedK[i] = { __recipe: true, poolIdx: poolIdx + 1, offset, len: bytes.length };
  }

  return { processedK, pools };
}

export function serializeConstant(v: Constant, encodeStrings: boolean, xorKey: number = 0, doFragment: boolean = false, xorStep: number = 0, stringIndex: number = 0, doConstantFold: boolean = false, lazyBaseKey: number = 0, lazyKeyPrime: number = 0, doMutation: boolean = false): string {
  if (v === null || v === undefined) return "nil";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") {
    if (Object.is(v, -0)) return "-0";
    if (!isFinite(v)) {
      if (v === Infinity) return "math.huge";
      if (v === -Infinity) return "-math.huge";
      return "0/0";
    }

    if (lazyBaseKey && Number.isInteger(v) && v >= 0 && v <= 0x7FFFFFFF && rng() < 0.3) {
      const mask = 1 + Math.floor(rng() * 0x7FFE);
      const masked = v ^ mask;
      return `{-999,${masked},${mask}}`;
    }
    return doConstantFold ? obfuscateNumber(v) : String(v);
  }

  if (typeof v === "object" && v !== null && typeof v !== "string" && (v as any).__recipe) {
    const r = v as any;
    const pi = doConstantFold ? obfuscateNumber(r.poolIdx) : String(r.poolIdx);
    const off = doConstantFold ? obfuscateNumber(r.offset) : String(r.offset);
    const ln = doConstantFold ? obfuscateNumber(r.len) : String(r.len);
    return `{-998,${pi},${off},${ln}}`;
  }
  if (typeof v === "string") {
    if (encodeStrings) {
      const bytes = toUTF8Bytes(v);
      if (lazyBaseKey) {
        const idx1 = stringIndex + 1;
        if (bytes.length > 4) {

          const fragData = encryptStringFragment(bytes, idx1, lazyBaseKey, lazyKeyPrime, doMutation);
          return `{${fragData.join(",")}}`;
        }

        const encrypted = encryptStringLazy(bytes, idx1, lazyBaseKey, lazyKeyPrime, doMutation);
        return `{${encrypted.join(",")}}`;
      }

      const xored = bytes.map((b, i) => {
        const key = (xorKey + i * xorStep + stringIndex) & 0xFF;
        return b ^ key;
      });

      if (doFragment && xored.length > 3 && rng() > 0.3) {
        const nFrags = 2 + Math.floor(rng() * 2);
        const fragSize = Math.ceil(xored.length / nFrags);
        const frags: string[] = [];
        for (let fi = 0; fi < xored.length; fi += fragSize) {
          frags.push(`{${xored.slice(fi, fi + fragSize).join(",")}}`);
        }
        return `{${frags.join(",")}}`;
      }
      return `{${xored.join(",")}}`;
    } else {
      return luaStringLiteral(v);
    }
  }
  return "nil";
}

export function serializeConstants(K: Constant[], encodeStrings: boolean, xorKey: number = 0, doFragment: boolean = false, xorStep: number = 0, doConstantFold: boolean = false, lazyBaseKey: number = 0, lazyKeyPrime: number = 0, doMutation: boolean = false): string {
  return `{${K.map((v, idx) => serializeConstant(v, encodeStrings, xorKey, doFragment, xorStep, idx, doConstantFold, lazyBaseKey, lazyKeyPrime, doMutation)).join(",")}}`;
}

export function rleCompress(input: number[]): number[] {
  const out: number[] = [];

  let i = 0;
  while (i < input.length) {
    const b = input[i];
    let run = 1;
    while (i + run < input.length && input[i + run] === b && run < 258) run++;
    if (run >= 4) {
      out.push(0xFF, run - 3, b);
      i += run;
    } else if (b === 0xFF) {
      out.push(0xFF, 0x00);
      i++;
    } else {
      out.push(b);
      i++;
    }
  }
  return out;
}

export function b64Encode(bytes: number[]): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i], b1 = bytes[i + 1] ?? 0, b2 = bytes[i + 2] ?? 0;
    out += chars[(b0 >> 2) & 0x3F];
    out += chars[((b0 << 4) | (b1 >> 4)) & 0x3F];
    out += (i + 1 < bytes.length) ? chars[((b1 << 2) | (b2 >> 6)) & 0x3F] : "=";
    out += (i + 2 < bytes.length) ? chars[b2 & 0x3F] : "=";
  }
  return out;
}

import { wrapCustomCipher, wrapNestedVM, wrapStubVM } from './vm-gen-wrap.js'
export function vleEncode(values: number[]): number[] {
  const bytes: number[] = [];
  for (let vi = 0; vi < values.length; vi++) {
    const v = values[vi];
    if (v === -1) {
      bytes.push(0xFF);
    } else if (v < 128) {
      bytes.push(v);
    } else if (v < 16384) {
      bytes.push(0x80 | (v >> 8));
      bytes.push(v & 0xFF);
    } else if (v < 4194304) {
      bytes.push(0xC0 | ((v >> 16) & 0x3F));
      bytes.push((v >> 8) & 0xFF);
      bytes.push(v & 0xFF);
    } else {
      bytes.push(0xE0 | ((v >> 24) & 0x1F));
      bytes.push((v >> 16) & 0xFF);
      bytes.push((v >> 8) & 0xFF);
      bytes.push(v & 0xFF);
    }
  }
  return bytes;
}

export function multiLayerEncrypt(bytes: number[], seed1: number, seed2: number, seed3: number): number[] {
  const data = [...bytes];
  const len = data.length;

  let cs = seed1;
  for (let i = 0; i < len; i++) {
    data[i] = (data[i] ^ (cs & 0xFF)) & 0xFF;
    if (cs % 2 === 0) cs = (cs >>> 1);
    else cs = ((cs * 3 + 1) & 0x7FFFFFFF);
    if (cs <= 1) cs = ((seed1 ^ (i + 1)) | 2) >>> 0;
  }

  let ka = seed2 & 0xFF;
  let kb = (seed2 >> 8) & 0xFF;
  for (let i = 0; i < len; i++) {
    data[i] = (data[i] + ka) & 0xFF;
    const tmp = (ka + kb) & 0xFF;
    ka = kb;
    kb = tmp;
  }

  let prev = seed3 & 0xFF;
  for (let i = 0; i < len; i++) {
    data[i] = (data[i] ^ prev) & 0xFF;
    prev = data[i];
  }
  return data;
}

export function bytesToLuaString(bytes: number[]): string {
  return '"' + bytes.map(b => {

    if (rng() < 0.5) return '\\' + b.toString().padStart(3, '0');
    return '\\' + b.toString().padStart(3, '0');
  }).join('') + '"';
}

export function packCodeToTable(code: number[], seed1: number, seed2: number, seed3: number): string {
  const vle = vleEncode(code);
  const encrypted = multiLayerEncrypt(vle, seed1, seed2, seed3);
  return bytesToLuaString(encrypted);
}

export function serializeCode(code: number[], codeXorKey: number = 0): string {
  if (codeXorKey) {

    return `{${code.map(v => v >= 0 ? (v ^ codeXorKey) : v).join(",")}}`;
  }
  return `{${code.join(",")}}`;
}

export function serializeProtos(
  protos: BytecodeChunk[] | undefined,
  opcodeEncode: number[],
  encodeStrings: boolean,
  doShuffle: boolean,
  xorKey: number = 0,
  doFragment: boolean = false,
  xorStep: number = 0,
  codeXorKey: number = 0,
  doConstantFold: boolean = false,
  lazyBaseKey: number = 0,
  lazyKeyPrime: number = 0,
  addFakeProtos: boolean = false,
  protoKeys: { pK: string; pC: string; pP: string; pU: string; pN: string } = { pK: "K", pC: "C", pP: "P", pU: "U", pN: "nParams" },
  cipherSeeds?: [number, number, number],
  doMutation: boolean = false
): string {
  if (!protos || protos.length === 0) {
    if (!addFakeProtos) return "{}";
  }
  const items: string[] = [];
  if (protos) {
    for (const p of protos) {
      const mappedCode = doShuffle ? mapBytecode(p.code, opcodeEncode) : p.code;
      const K = serializeConstants(p.K, encodeStrings, xorKey, doFragment, xorStep, doConstantFold, lazyBaseKey, lazyKeyPrime, doMutation);

      const C = cipherSeeds
        ? packCodeToTable(mappedCode, cipherSeeds[0], cipherSeeds[1], cipherSeeds[2])
        : serializeCode(mappedCode, codeXorKey);
      const P = serializeProtos(p.protos, opcodeEncode, encodeStrings, doShuffle, xorKey, doFragment, xorStep, codeXorKey, doConstantFold, lazyBaseKey, lazyKeyPrime, false, protoKeys, cipherSeeds, doMutation);
      let U = "nil";
      if (p.upvalues && p.upvalues.length > 0) {
        U = `{${p.upvalues.map(uv => `{${uv[0]},${uv[1]}}`).join(",")}}`;
      }
      const nParams = (p as any).nParams ?? 0;
      items.push(`{${protoKeys.pK}=${K},${protoKeys.pC}=${C},${protoKeys.pP}=${P},${protoKeys.pU}=${U},${protoKeys.pN}=${nParams}}`);
    }
  }

  if (addFakeProtos) {
    const nFakes = 2 + Math.floor(rng() * 4);
    for (let fi = 0; fi < nFakes; fi++) {
      const fakeKLen = 1 + Math.floor(rng() * 5);
      const fakeK: string[] = [];
      for (let ki = 0; ki < fakeKLen; ki++) {
        const t = Math.floor(rng() * 3);
        if (t === 0) fakeK.push(String(Math.floor(rng() * 1000)));
        else if (t === 1) fakeK.push(rng() > 0.5 ? "true" : "false");
        else fakeK.push(`{${Array.from({length: 3 + Math.floor(rng() * 5)}, () => Math.floor(rng() * 256)).join(",")}}`);
      }

      let fakeC: string;
      if (cipherSeeds) {
        const fakeCLen = 4 + Math.floor(rng() * 12);
        fakeC = `{${Array.from({length: fakeCLen}, () => Math.floor(rng() * 256)).join(",")}}`;
      } else {
        const fakeCLen = 4 + Math.floor(rng() * 12);
        fakeC = `{${Array.from({length: fakeCLen}, () => Math.floor(rng() * 67)).join(",")}}`;
      }
      const fakeNParams = Math.floor(rng() * 4);
      items.push(`{${protoKeys.pK}={${fakeK.join(",")}},${protoKeys.pC}=${fakeC},${protoKeys.pP}={},${protoKeys.pU}=nil,${protoKeys.pN}=${fakeNParams}}`);
    }
  }

  return `{${items.join(",")}}`;
}
