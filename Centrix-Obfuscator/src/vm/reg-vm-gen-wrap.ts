import { rng, randomName, seededMsg } from './reg-vm-gen-state.js'
import { toUTF8Bytes, luaEsc, luaStr, generateSBox, safeRandomBytes, safeEnv } from './reg-vm-gen-util.js'

function lzssCompress(input: number[]): number[] {
  const out: number[] = [];
  const WIN = 16384;
  const MIN_MATCH = 4;
  const MAX_MATCH = 67;
  const MAX_LIT = 128;
  const HASH_SIZE = 1 << 16;
  const HASH_MASK = HASH_SIZE - 1;
  const head = new Int32Array(HASH_SIZE).fill(-1);
  const prev = new Int32Array(input.length).fill(-1);
  function hash3(pos: number): number {
    return ((input[pos] << 10) ^ (input[pos+1] << 5) ^ (input[pos+2] ?? 0)) & HASH_MASK;
  }

  let i = 0;
  let litBuf: number[] = [];

  const flushLiterals = () => {
    while (litBuf.length > 0) {
      const n = Math.min(litBuf.length, MAX_LIT);
      out.push(n - 1);
      for (let j = 0; j < n; j++) out.push(litBuf[j]);
      litBuf = litBuf.slice(n);
    }
  };

  while (i < input.length) {
    let bestLen = 0, bestOff = 0;
    if (i + MIN_MATCH <= input.length) {
      const h = hash3(i);
      let j = head[h];
      const limit = Math.max(0, i - WIN);
      let chain = 0;
      while (j >= limit && chain < 128) {
        let len = 0;
        while (len < MAX_MATCH && i + len < input.length && input[j + len] === input[i + len]) len++;
        if (len > bestLen) { bestLen = len; bestOff = i - j; }
        if (len === MAX_MATCH) break;
        j = prev[j];
        if (j < 0) break;
        chain++;
      }
      prev[i] = head[h];
      head[h] = i;
    }
    if (bestLen >= MIN_MATCH) {
      flushLiterals();
      if (bestOff <= 256) {

        out.push(0x80 | (bestLen - MIN_MATCH));
        out.push(bestOff - 1);
      } else {

        out.push(0xC0 | (bestLen - MIN_MATCH));
        out.push((bestOff >> 8) & 0xFF);
        out.push(bestOff & 0xFF);
      }
      for (let s = 1; s < bestLen && i + s + 2 < input.length; s++) {
        const sh = hash3(i + s);
        prev[i + s] = head[sh];
        head[sh] = i + s;
      }
      i += bestLen;
    } else {
      litBuf.push(input[i]);
      i++;
    }
  }
  flushLiterals();
  return out;
}

function rleCompress(input: number[]): number[] {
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

function verifyCipherRoundtrip(
  rawBytes: number[], bytes: number[], enc: number[],
  cInv: number[], cSeed: number, cStep: number,
  b64: string, alpha: string, padByte: number,
): void {

  const lut: Record<number, number> = {};
  for (let i = 0; i < 64; i++) lut[alpha.charCodeAt(i)] = i;
  lut[padByte] = 0;
  const decoded: number[] = [];
  for (let i = 0; i < b64.length; i += 4) {
    const p1 = b64.charCodeAt(i), p2 = b64.charCodeAt(i+1), p3 = b64.charCodeAt(i+2), p4 = b64.charCodeAt(i+3);
    const a = lut[p1], b = lut[p2], c = lut[p3], d = lut[p4];
    decoded.push(((a << 2) | (b >> 4)) & 0xFF);
    if (p3 !== padByte) decoded.push((((b << 4) | (c >> 2)) & 0xFF));
    if (p4 !== padByte) decoded.push((((c << 6) | d) & 0xFF));
  }

  const decrypted: number[] = [];
  for (let i = 0; i < decoded.length; i++) {
    decrypted.push(cInv[decoded[i]] ^ ((cSeed + i * cStep) & 0xFF));
  }

  if (decrypted.length !== bytes.length) {
    throw new Error(`[cipher-verify] Length mismatch: decoded ${decrypted.length} vs original ${bytes.length}`);
  }
  for (let i = 0; i < bytes.length; i++) {
    if (decrypted[i] !== bytes[i]) {
      throw new Error(`[cipher-verify] Byte mismatch at ${i}: decoded ${decrypted[i]} vs original ${bytes[i]}`);
    }
  }

  const flag = bytes[0];
  let rleOut: number[];
  if (flag === 0) {
    rleOut = bytes.slice(1);
  } else {
    rleOut = [];
    let rp = 1;
    while (rp < bytes.length) {
      const rb = bytes[rp];
      if (rb === 0xFF) {
        rp++;
        const rn = bytes[rp];
        if (rn === 0) { rleOut.push(0xFF); }
        else { rp++; const rv = bytes[rp]; for (let ri = 0; ri < rn + 3; ri++) rleOut.push(rv); }
      } else {
        rleOut.push(rb);
      }
      rp++;
    }
  }

  let finalBytes: number[];
  if (flag === 0) {
    finalBytes = rleOut;
  } else {
    finalBytes = [];
    let lp = 0;
    while (lp < rleOut.length) {
      const ct = rleOut[lp]; lp++;
      if (ct < 128) {
        const n = ct + 1;
        for (let j = 0; j < n; j++) { finalBytes.push(rleOut[lp]); lp++; }
      } else if (ct < 192) {
        const ll = ct - 124;
        const lo = rleOut[lp] + 1; lp++;
        const ls = finalBytes.length;
        for (let j = 1; j <= ll; j++) finalBytes.push(finalBytes[ls - lo + j - 1]);
      } else {
        const ll = ct - 188;
        const lo = rleOut[lp] * 256 + rleOut[lp + 1]; lp += 2;
        const ls = finalBytes.length;
        for (let j = 1; j <= ll; j++) finalBytes.push(finalBytes[ls - lo + j - 1]);
      }
    }
  }

  if (finalBytes.length !== rawBytes.length) {
    throw new Error(`[cipher-verify] Final length mismatch: ${finalBytes.length} vs ${rawBytes.length}`);
  }
  for (let i = 0; i < rawBytes.length; i++) {
    if (finalBytes[i] !== rawBytes[i]) {
      throw new Error(`[cipher-verify] Final byte mismatch at ${i}: ${finalBytes[i]} vs ${rawBytes[i]}`);
    }
  }
}

interface CipherLayerOpts {
  layerIndex: number;
  totalLayers: number;
  ownPipelineKey: string;
  outerPipelineKey?: string;
  expectedOuterFp?: number;
  signalKey: string;
  ownFingerprint: number;
}

export function wrapCustomCipher(source: string, layerOpts?: CipherLayerOpts): string {

  const rawBytes = toUTF8Bytes(source);

  const tamperPrime = [65521, 65519, 65497, 65479, 65449, 65437, 65423, 65413, 65393, 65381, 65371, 65357][Math.floor(rng() * 12)];
  let tamperChecksum = 5381;
  for (let i = 0; i < rawBytes.length; i++) {
    tamperChecksum = (tamperChecksum * 33 + rawBytes[i]!) % 2147483647;
  }

  const lzBytes = lzssCompress(rawBytes);
  const compBytes = rleCompress(lzBytes);
  const useCompression = compBytes.length < rawBytes.length * 0.95;
  const bytes = useCompression ? [1, ...compBytes] : [0, ...rawBytes];
  const compRatio = ((1 - bytes.length / rawBytes.length) * 100).toFixed(1);
  const expectedDecompLen = rawBytes.length;

  const { sbox: cSbox, inverse: cInv } = generateSBox();

  const cSeed = 1 + Math.floor(rng() * 254);
  const cStep = 3 + Math.floor(rng() * 30);
  const enc = new Array<number>(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    enc[i] = cSbox[bytes[i] ^ ((cSeed + i * cStep) & 0xFF)];
  }

  const pool: string[] = [];
  for (let cc = 33; cc <= 126; cc++) {
    if (cc === 34 || cc === 92) continue;
    pool.push(String.fromCharCode(cc));
  }

  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const alpha = pool.slice(0, 64).join('');
  const padChar = pool[64];
  const padByte = padChar.charCodeAt(0);

  let b64 = '';
  for (let i = 0; i < enc.length; i += 3) {
    const a = enc[i], b = enc[i + 1] ?? 0, c = enc[i + 2] ?? 0;
    b64 += alpha[a >> 2];
    b64 += alpha[((a & 3) << 4) | (b >> 4)];
    b64 += (i + 1 < enc.length) ? alpha[((b & 15) << 2) | (c >> 6)] : padChar;
    b64 += (i + 2 < enc.length) ? alpha[c & 63] : padChar;
  }

  verifyCipherRoundtrip(rawBytes, bytes, enc, cInv, cSeed, cStep, b64, alpha, padByte);

  const nFrags = 3 + Math.floor(rng() * 3);
  const fragSize = Math.ceil(b64.length / nFrags);
  const frags: string[] = [];
  for (let i = 0; i < nFrags; i++) {
    frags.push(b64.slice(i * fragSize, (i + 1) * fragSize));
  }

  const ccArgs = (s: string, allowBit32 = false): string =>
    Array.from(s).map(c => {
      const code = c.charCodeAt(0);
      const maxMethod = allowBit32 ? 5 : 4;
      const method = Math.floor(rng() * maxMethod);
      if (method === 0) { const d = 1 + Math.floor(rng() * 50); return `${code - d}+${d}`; }
      if (method === 1) { const d = 1 + Math.floor(rng() * 50); return `${code + d}-${d}`; }
      if (method === 2) { const m = [2,3,4,5][Math.floor(rng()*4)]; return `${code/m === Math.floor(code/m) ? `${code/m}*${m}` : `${code}`}`; }
      if (method === 3) { const x = Math.floor(rng() * 256); return `${nBxor}(${code ^ x},${x})`; }
      return `${code}`;
    }).join(',');

  const nCh = randomName(3);
  const nBy = randomName(3);
  const nSb = randomName(3);
  const nEv = randomName(3);
  const nTb = randomName(3);
  const nLd = randomName(3);
  const nBt = randomName(3);
  const nLUT = randomName(3);
  const nAl = randomName(3);
  const nDt = randomName(3);
  const nRaw = randomName(3);
  const nCnt = randomName(2);
  const nIv = randomName(3);
  const nOut = randomName(3);
  const nBxor = randomName(3);
  const nBand = randomName(3);
  const nBor = randomName(3);
  const nLsh = randomName(3);
  const nRsh = randomName(3);
  const nLi = randomName(2);

  const bxorAliases = [nBxor, randomName(3), randomName(3)];
  const chAliases = [nCh, randomName(3), randomName(3)];
  const fragNames = frags.map(() => randomName(4));

  const L: string[] = [];

  let latePcall = '';
  const honeyVars: string[] = [];
  const rInt = (): string => {
    const val = Math.floor(rng() * 65536);
    const fmt = (val * 7 + 3) % 5;
    if (fmt === 0) return `0x${val.toString(16)}`;
    if (fmt === 1 && val > 5) { const d = (val % 97) + 1; return `(${val + d}-${d})`; }
    if (fmt === 2 && val > 20) { const f = [2,3,5,7,11,13][(val>>3)%6]; const q = Math.floor(val/f); const r = val-q*f; return r ? `(${q}*${f}+${r})` : `(${q}*${f})`; }
    if (fmt === 3 && val > 255) return `(0x${(val>>8).toString(16)}*256+${val&0xFF})`;
    return `${val}`;
  };
  const rByte = (): string => {
    const val = Math.floor(rng() * 256);
    const fmt = (val * 13 + 7) % 4;
    if (fmt === 0) return `0x${val.toString(16)}`;
    if (fmt === 1 && val > 3) { const d = (val % 29) + 1; return `(${val + d}-${d})`; }
    if (fmt === 2) return `0x${val.toString(16).padStart(2,'0')}`;
    return `${val}`;
  };
  const rArr = (n: number) => Array.from({ length: n }, () => {
    const val = Math.floor(rng() * 256);
    const fmt = (val * 11 + 5) % 4;
    if (fmt === 0) return `0x${val.toString(16)}`;
    if (fmt === 1 && val > 5) { const d = (val % 19) + 1; return `${val+d}-${d}`; }
    if (fmt === 2) return `0x${val.toString(16).padStart(2,'0')}`;
    return `${val}`;
  }).join(',');

  let _mod16Ctr = 0;
  const polyMod16 = (): string => {
    const v = _mod16Ctr++ % 6;
    if (v === 0) return '65536';
    if (v === 1) return '0x10000';
    if (v === 2) return '(256*256)';
    if (v === 3) return '(0x100*256)';
    if (v === 4) return '(128*512)';
    return '(0x80*0x200)';
  };

  const emitHoneypot = () => {
    const variant = Math.floor(rng() * 10);
    const v = randomName(3);
    honeyVars.push(v);
    switch (variant) {
      case 0:
        L.push(`local ${v}={${rArr(16 + Math.floor(rng() * 48))}}`);
        break;
      case 1: {
        const a = rInt(), b = rInt(), c = rInt();
        L.push(`local ${v}=${nBxor}(${nBand}(${a},0xFF),${nRsh}(${b},${2 + Math.floor(rng() * 6)}))+${c}`);
        break;
      }
      case 2: {
        const n = randomName(2);
        const iters = 4 + Math.floor(rng() * 12);
        const mul = 1 + Math.floor(rng() * 7);
        const add = Math.floor(rng() * 256);
        L.push(`local ${v}=${rInt()};for ${n}=1,${iters} do ${v}=${nBand}(${v}*${mul}+${add},0xFFFF) end`);
        break;
      }
      case 3: {
        const ref = honeyVars.length > 1 ? honeyVars[Math.floor(rng() * (honeyVars.length - 1))] : `${rInt()}`;
        L.push(`local ${v};if type(${ref})=="number" then ${v}=${nBxor}(${ref},${rInt()}) else ${v}=${rInt()} end`);
        break;
      }
      case 4: {
        const t1 = honeyVars.length > 1 ? honeyVars[Math.floor(rng() * (honeyVars.length - 1))] : `{${rArr(8)}}`;
        L.push(`local ${v}={};if type(${t1})=="table" then for _k=1,#${t1} do ${v}[_k]=${nBxor}(${t1}[_k],${rByte()}) end end`);
        break;
      }
      case 5: {
        const a = rInt(), b = rByte(), c = rByte();
        L.push(`local ${v}=${a};do ${v}=${nBor}(${nLsh}(${nBand}(${v},0xF),4),${b});${v}=${nBxor}(${v},${c}) end`);
        break;
      }
      case 6: {
        const ref = fragNames.length > 0 ? fragNames[Math.floor(rng() * fragNames.length)] : `""`;
        const pos = 1 + Math.floor(rng() * 100);
        L.push(`local ${v}=(type(${ref})=="string" and #${ref}>${pos}) and ${nBy}(${ref},${pos}) or ${rByte()}`);
        break;
      }
      case 7: {
        const vals = Array.from({ length: 3 + Math.floor(rng() * 3) }, () => rInt());
        let expr = `${vals[0]}`;
        for (let i = 1; i < vals.length; i++) expr = `${nBxor}(${expr},${vals[i]})`;
        L.push(`local ${v}=${expr}`);
        break;
      }
      case 8: {
        const a = rInt(), b = 3 + Math.floor(rng() * 13), c = rInt();
        L.push(`local ${v}=(${a}*${b}+${c})%${251 + Math.floor(rng() * 5)}`);
        break;
      }
      case 9: {
        const ref = honeyVars.length > 1 ? honeyVars[Math.floor(rng() * (honeyVars.length - 1))] : `${rInt()}`;
        if (latePcall) {
          L.push(`local ${v}=${latePcall}(function() return ${nBand}(${ref}+${rInt()},0xFFFF) end) and ${rInt()} or ${rInt()}`);
        } else {
          L.push(`local ${v}=${nBxor}(${rInt()},${rByte()})`);
        }
        break;
      }
    }
  };

  const honeypots = (n: number) => { for (let i = 0; i < n; i++) emitHoneypot(); };

  const emitPreBootDead = () => {
    const variant = Math.floor(rng() * 22);
    const v = randomName(3);
    honeyVars.push(v);
    switch (variant) {
      case 0: {
        const n2 = randomName(2), iters = 3 + Math.floor(rng() * 10);
        L.push(`local ${v}=${rInt()};for ${n2}=1,${iters} do ${v}=(${v}*${2+Math.floor(rng()*6)}+${rByte()})%${polyMod16()} end`);
        break; }
      case 1: {
        L.push(`local ${v}={};for ${randomName(1)}=1,${3+Math.floor(rng()*8)} do ${v}[#${v}+1]=${rByte()} end`);
        break; }
      case 2: {
        const ops = ['+','-','*']; const op = ops[Math.floor(rng()*3)];
        L.push(`local ${v}=(${rInt()}${op}${rInt()})%${251 + Math.floor(rng() * 5)}`);
        break; }
      case 3: {
        const ref = honeyVars.length > 1 ? honeyVars[Math.floor(rng() * (honeyVars.length - 1))] : `${rInt()}`;
        L.push(`local ${v};if type(${ref})=="number" then ${v}=${ref}+${rInt()} else ${v}=${rInt()} end`);
        break; }
      case 4: {
        const v2 = randomName(2), v3 = randomName(2);
        L.push(`do local ${v2}=${rInt()};local ${v3}=${rInt()};local ${v}=(${v2}+${v3})%${251+Math.floor(rng()*5)} end`);
        break; }
      case 5: {
        L.push(`local ${v}={${rArr(8 + Math.floor(rng() * 32))}}`);
        break; }
      case 6: {
        const n2 = randomName(2);
        L.push(`local ${v}=${rInt()};local ${n2}=0;while ${n2}<${3+Math.floor(rng()*6)} do ${v}=(${v}+${rByte()})%${polyMod16()};${n2}=${n2}+1 end`);
        break; }
      case 7: {
        const n2 = randomName(2);
        L.push(`local ${v}=${rInt()};local ${n2}=0;repeat ${v}=(${v}*${2+Math.floor(rng()*4)}+${rByte()})%${polyMod16()};${n2}=${n2}+1 until ${n2}>=${3+Math.floor(rng()*5)}`);
        break; }
      case 8: {
        L.push(`local ${v}=type(${rInt()})~="string" and ${rInt()} or ${rInt()}`);
        break; }
      case 9: {
        const v2 = randomName(2);
        L.push(`local ${v}=${rInt()};do local ${v2}=${rInt()};if ${v}>${v2} then ${v}=${v}-${v2} else ${v}=${v}+${v2} end end`);
        break; }
      case 10: {
        const n2 = randomName(2), seed = rInt(), mul = 3 + Math.floor(rng() * 5);
        L.push(`local ${v}=${seed};local ${n2}=1;while ${n2}<=${4+Math.floor(rng()*8)} do ${v}=(${v}*${mul}+${n2})%${polyMod16()};${n2}=${n2}+1 end`);
        break; }
      case 11: {
        const v2 = randomName(2), v3 = randomName(2);
        L.push(`local ${v}=${rInt()};local ${v2}=${rInt()};local ${v3}=0;for ${randomName(1)}=1,${3+Math.floor(rng()*5)} do ${v3}=${v3}+(${v}+${v2})%${251+Math.floor(rng()*5)};${v}=(${v}+${rByte()})%${polyMod16()} end`);
        break; }
      case 12: {
        const n2 = randomName(1), n3 = randomName(1);
        L.push(`local ${v}=0;for ${n2}=1,${2+Math.floor(rng()*3)} do for ${n3}=1,${2+Math.floor(rng()*3)} do ${v}=${v}+${n2}*${n3} end end`);
        break; }
      case 13: {
        const ref = honeyVars.length > 1 ? honeyVars[Math.floor(rng() * (honeyVars.length - 1))] : `${rInt()}`;
        L.push(`local ${v}=${rInt()};if ${v}>${rInt()} then ${v}=${v}-${rByte()} elseif type(${ref})=="number" then ${v}=${v}+${rByte()} else ${v}=0 end`);
        break; }
      case 14: {
        const v2 = randomName(2), limit = 4 + Math.floor(rng() * 8);
        L.push(`local ${v}=${rInt()};local ${v2}=${rInt()};for ${randomName(1)}=1,${limit} do if ${v}>${v2} then ${v}=(${v}-${v2})%${polyMod16()} else ${v}=(${v}+${v2})%${polyMod16()} end end`);
        break; }
      case 15: {
        const a = rInt(), b = 3 + Math.floor(rng() * 13), c = rInt();
        L.push(`local ${v}=(${a}*${b}+${c})%${251+Math.floor(rng()*5)};${v}=(${v}*${v}+${rByte()})%${polyMod16()}`);
        break; }
      case 16: {
        const t = randomName(2), len = 4 + Math.floor(rng() * 6), idx = randomName(1);
        L.push(`local ${t}={${rArr(len)}};local ${v}=0;for ${idx}=1,${len} do ${v}=${v}+${t}[${idx}] end`);
        break; }
      case 17: {
        const base = 2 + Math.floor(rng() * 8), exp = 2 + Math.floor(rng() * 4);
        L.push(`local ${v}=${rInt()};for ${randomName(1)}=1,${exp} do ${v}=(${v}*${base}+${rByte()})%${polyMod16()} end`);
        break; }
      case 18: {
        const v2 = randomName(2), v3 = randomName(2);
        L.push(`local ${v},${v2},${v3}=${rInt()},${rInt()},${rInt()};${v},${v2}=${v2},${v}`);
        break; }
      case 19: {
        const n2 = randomName(2);
        L.push(`local ${v}=${rInt()};local ${n2}=0;while true do ${v}=(${v}+${rByte()})%${polyMod16()};${n2}=${n2}+1;if ${n2}>=${2+Math.floor(rng()*6)} then break end end`);
        break; }
      case 20: {
        const t = randomName(2), len = 3 + Math.floor(rng() * 5), idx1 = randomName(1), idx2 = randomName(1);
        L.push(`local ${t}={};for ${idx1}=1,${len} do ${t}[#${t}+1]=${rByte()} end;local ${v}=0;for ${idx2}=1,#${t} do ${v}=(${v}+${t}[${idx2}])%${polyMod16()} end`);
        break; }
      case 21: {
        const v2 = randomName(2), v3 = randomName(2);
        const a = rInt(), b = rInt();
        L.push(`local ${v}=${a};local ${v2}=${b};local ${v3};if ${v}>${v2} then ${v3}=${v}-${v2} else ${v3}=${v2}-${v} end;${v}=(${v3}*${2+Math.floor(rng()*6)}+${rByte()})%${polyMod16()}`);
        break; }
    }
  };

  const preBootCount = 2 + Math.floor(rng() * 3);
  for (let pb = 0; pb < preBootCount; pb++) emitPreBootDead();

  const emitSafeHoneypot = () => {
    const variant = Math.floor(rng() * 6);
    const v = randomName(3);
    honeyVars.push(v);
    switch (variant) {
      case 0: L.push(`local ${v}={${rArr(8 + Math.floor(rng() * 24))}}`); break;
      case 1: { const a = rInt(), b = 3 + Math.floor(rng() * 13), c = rInt();
        L.push(`local ${v}=(${a}*${b}+${c})%${251 + Math.floor(rng() * 5)}`); break; }
      case 2: { const n2 = randomName(2), iters = 4 + Math.floor(rng() * 8);
        L.push(`local ${v}=${rInt()};for ${n2}=1,${iters} do ${v}=(${v}*${3+Math.floor(rng()*5)}+${rByte()})%${polyMod16()} end`); break; }
      case 3: { const ref = honeyVars.length > 1 ? honeyVars[Math.floor(rng() * (honeyVars.length - 1))] : `${rInt()}`;
        L.push(`local ${v};if type(${ref})=="number" then ${v}=${ref}+${rInt()} else ${v}=${rInt()} end`); break; }
      case 4: { const codes = Array.from({length: 3 + Math.floor(rng() * 5)}, () => 65 + Math.floor(rng() * 26));
        L.push(`local ${v}=${nCh}(${codes.join(",")})`); break; }
      case 5: { L.push(`local ${v}={};for ${randomName(1)}=1,${4+Math.floor(rng()*12)} do ${v}[#${v}+1]=${rByte()} end`); break; }
    }
  };
  const safeHoneypots = (n: number) => { for (let i = 0; i < n; i++) emitSafeHoneypot(); };

  const polyLuaEsc = (s: string): string => {
    const escaped = Array.from(s).map(c => {
      const code = c.charCodeAt(0);
      const fmt = Math.floor(rng() * 3);
      if (fmt === 0) return `\\${code}`;
      if (fmt === 1) return `\\${code.toString().padStart(3, '0')}`;
      return `\\${code}`;
    }).join('');
    return `"${escaped}"`;
  };
  const charPatterns = [
    () => `("")[${polyLuaEsc("char")}]`,
    () => `((nil or "")[${polyLuaEsc("char")}])`,
    () => `((false or "")[${polyLuaEsc("char")}])`,
    () => `(("" or "")[${polyLuaEsc("char")}])`,
    () => `(true and "" or nil)[${polyLuaEsc("char")}]`,
    () => `(function() return "" end)()[${polyLuaEsc("char")}]`,
    () => `({[1]=""})[1][${polyLuaEsc("char")}]`,
    () => `(select(1,""))[${polyLuaEsc("char")}]`,
  ];

  const lsCharCodes = (chVar: string): string => {
    return Array.from("loadstring").map(c => {
      const code = c.charCodeAt(0);
      const m = Math.floor(rng() * 4);
      if (m === 0) { const d = 1 + Math.floor(rng() * 30); return `${code - d}+${d}`; }
      if (m === 1) { const d = 1 + Math.floor(rng() * 30); return `${code + d}-${d}`; }
      if (m === 2) return `0x${code.toString(16)}`;
      return `${code}`;
    }).join(',');
  };

  const encodedLsExpr = (chVar: string): string => {
    const codes = lsCharCodes(chVar);
    const gfLocal = randomName(2);

    const fnCodes = Array.from("function").map(c => {
      const code = c.charCodeAt(0);
      const m = Math.floor(rng() * 4);
      if (m === 0) { const d = 1 + Math.floor(rng() * 30); return `${code - d}+${d}`; }
      if (m === 1) { const d = 1 + Math.floor(rng() * 30); return `${code + d}-${d}`; }
      if (m === 2) return `0x${code.toString(16)}`;
      return `${code}`;
    }).join(',');

    const envExpr = `(function() local ${gfLocal}=getfenv;return (type(${gfLocal})==${chVar}(${fnCodes}) and ${gfLocal}(0) or _G) end)()`;
    const p = Math.floor(rng() * 3);
    if (p === 0) return `${envExpr}[${chVar}(${codes})]`;
    if (p === 1) return `(function() local _e=${envExpr};return _e end)()[${chVar}(${codes})]`;
    return `({[0]=${envExpr}})[0][${chVar}(${codes})]`;
  };

  const bootVariant = Math.floor(rng() * 4);
  const nLdBoot = randomName(3);

  if (bootVariant === 0) {

    L.push(`local ${nCh}=${charPatterns[Math.floor(rng() * charPatterns.length)]()}`);
    L.push(`local ${nLdBoot}=${encodedLsExpr(nCh)}`);
    safeHoneypots(1 + Math.floor(rng() * 2));
  } else if (bootVariant === 1) {

    L.push(`local ${nCh}=${charPatterns[Math.floor(rng() * charPatterns.length)]()}`);
    if (rng() > 0.5) emitPreBootDead();
    L.push(`local ${nLdBoot}=${encodedLsExpr(nCh)}`);
    safeHoneypots(1 + Math.floor(rng() * 2));
  } else if (bootVariant === 2) {

    L.push(`local ${nCh},${nLdBoot}`);
    emitPreBootDead();
    L.push(`do ${nCh}=${charPatterns[Math.floor(rng() * charPatterns.length)]()};${nLdBoot}=${encodedLsExpr(nCh)} end`);
    safeHoneypots(1 + Math.floor(rng() * 2));
  } else {

    emitPreBootDead();
    L.push(`local ${nCh}=${charPatterns[Math.floor(rng() * charPatterns.length)]()}`);
    emitPreBootDead();
    L.push(`local ${nLdBoot}=${encodedLsExpr(nCh)}`);
    emitPreBootDead();
  }

  const vmKey = 1 + Math.floor(rng() * 254);

  const encodeVmStr = (s: string): string =>
    '{' + Array.from(s).map(c => {
      const enc = (c.charCodeAt(0) + vmKey) % 256;
      const m2 = Math.floor(rng() * 3);
      if (m2 === 0) return `${enc}`;
      if (m2 === 1) { const d = 1 + Math.floor(rng() * 20); return `${enc-d}+${d}`; }
      return `0x${enc.toString(16).padStart(2,'0')}`;
    }).join(',') + '}';

  const vmDk = randomName(3), vmProg = randomName(3), vmRes = randomName(3);
  const vmPc = randomName(2), vmIns = randomName(2), vmOp = randomName(2);
  const vmEs = randomName(2), vmDkArg = randomName(2);
  const vmDkTmp = randomName(2), vmDkI = randomName(2);

  const dkVariant = Math.floor(rng() * 3);
  if (dkVariant === 0) {
    L.push(`local ${vmDk}=function(${vmDkArg}) local ${vmDkTmp}="" for ${vmDkI}=1,#${vmDkArg} do ${vmDkTmp}=${vmDkTmp}..${nCh}((${vmDkArg}[${vmDkI}]-${vmKey})%256) end return ${vmDkTmp} end`);
  } else if (dkVariant === 1) {
    const vmDkArr = randomName(2);
    L.push(`local ${vmDk}=function(${vmDkArg}) local ${vmDkArr}={} for ${vmDkI}=1,#${vmDkArg} do ${vmDkArr}[${vmDkI}]=${nCh}((${vmDkArg}[${vmDkI}]-${vmKey})%256) end local ${vmDkTmp}="" for ${vmDkI}=1,#${vmDkArr} do ${vmDkTmp}=${vmDkTmp}..${vmDkArr}[${vmDkI}] end return ${vmDkTmp} end`);
  } else {
    L.push(`local ${vmDk}=function(${vmDkArg}) local ${vmDkTmp}="" local ${vmDkI}=0 while ${vmDkI}<#${vmDkArg} do ${vmDkI}=${vmDkI}+1;${vmDkTmp}=${vmDkTmp}..${nCh}((${vmDkArg}[${vmDkI}]-${vmKey})%256) end return ${vmDkTmp} end`);
  }

  safeHoneypots(1);

  const keyEntries: {name: string, varN: string, encoded: string}[] = [
    {name: "byte", varN: randomName(3), encoded: encodeVmStr("byte")},
    {name: "sub", varN: randomName(3), encoded: encodeVmStr("sub")},
    {name: "function", varN: randomName(3), encoded: encodeVmStr("function")},
    {name: "table", varN: randomName(3), encoded: encodeVmStr("table")},
    {name: "loadstring", varN: randomName(3), encoded: encodeVmStr("loadstring")},
    {name: "load", varN: randomName(3), encoded: encodeVmStr("load")},
    {name: "bit32", varN: randomName(3), encoded: encodeVmStr("bit32")},
    {name: "rawset", varN: randomName(3), encoded: encodeVmStr("rawset")},
    {name: "rawget", varN: randomName(3), encoded: encodeVmStr("rawget")},
    {name: "type", varN: randomName(3), encoded: encodeVmStr("type")},
    {name: "pcall", varN: randomName(3), encoded: encodeVmStr("pcall")},
    {name: "game", varN: randomName(3), encoded: encodeVmStr("game")},
    {name: "script", varN: randomName(3), encoded: encodeVmStr("script")},
    {name: "getfenv", varN: randomName(3), encoded: encodeVmStr("getfenv")},
    {name: "concat", varN: randomName(3), encoded: encodeVmStr("concat")},
    {name: "Workspace", varN: randomName(3), encoded: encodeVmStr("Workspace")},
  ];
  const kn = (nm: string) => keyEntries.find(e => e.name === nm)!.varN;

  const keyOrder = keyEntries.map((_, i) => i);
  for (let i = keyOrder.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [keyOrder[i], keyOrder[j]] = [keyOrder[j], keyOrder[i]];
  }
  for (const idx of keyOrder) {
    L.push(`local ${keyEntries[idx].varN}=${keyEntries[idx].encoded}`);
    if (rng() > 0.5) safeHoneypots(1);
  }

  safeHoneypots(1);

  const opPool = Array.from({length: 30}, (_, i) => i + 1);
  for (let i = opPool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [opPool[i], opPool[j]] = [opPool[j], opPool[i]];
  }
  const OP_STR = opPool[0];
  const OP_ENV = opPool[1];
  const OP_IDX = opPool[2];
  const OP_IOR = opPool[3];
  const OP_NOP = opPool[4];

  const strOps = [
    `{${OP_STR},1,${kn("byte")}}`,
    `{${OP_STR},2,${kn("sub")}}`,
  ];
  if (rng() > 0.5) [strOps[0], strOps[1]] = [strOps[1], strOps[0]];

  const envOp = `{${OP_ENV},3,${kn("getfenv")}}`;

  const globOps = [
    `{${OP_IDX},4,3,${kn("table")}}`,
    `{${OP_IOR},5,3,${kn("loadstring")},${kn("load")}}`,
    `{${OP_IDX},6,3,${kn("bit32")}}`,
    `{${OP_IDX},7,3,${kn("rawset")}}`,
    `{${OP_IDX},8,3,${kn("rawget")}}`,
    `{${OP_IDX},9,3,${kn("type")}}`,
    `{${OP_IDX},10,3,${kn("pcall")}}`,
    `{${OP_IDX},11,3,${kn("game")}}`,
    `{${OP_IDX},12,3,${kn("script")}}`,
  ];
  for (let i = globOps.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [globOps[i], globOps[j]] = [globOps[j], globOps[i]];
  }

  const nopInstr = () => `{${OP_NOP},${20+Math.floor(rng()*10)},${rByte()}}`;
  const progEntries: string[] = [];
  if (rng() > 0.5) progEntries.push(nopInstr());
  for (const op of strOps) { progEntries.push(op); if (rng() > 0.5) progEntries.push(nopInstr()); }
  progEntries.push(envOp);
  if (rng() > 0.5) progEntries.push(nopInstr());
  for (const op of globOps) { progEntries.push(op); if (rng() > 0.5) progEntries.push(nopInstr()); }

  L.push(`local ${vmProg}={${progEntries.join(",")}}`);

  if (rng() > 0.5) safeHoneypots(1);

  L.push(`local ${vmRes}={}`);
  L.push(`local ${vmEs}=""`);

  const cases = [
    { op: OP_STR, code: `${vmRes}[${vmIns}[2]]=${vmEs}[${vmDk}(${vmIns}[3])]` },
    { op: OP_ENV, code: (() => {

      const envSrc = `return (type(getfenv)=='function' and getfenv(0)) or _G`;
      const envCodes = Array.from(envSrc).map(c => {
        const code = c.charCodeAt(0);
        const m = Math.floor(rng() * 3);
        if (m === 0) { const d = 1 + Math.floor(rng() * 50); return `${code - d}+${d}`; }
        if (m === 1) { const d = 1 + Math.floor(rng() * 50); return `${code + d}-${d}`; }
        return `${code}`;
      }).join(',');
      return `${vmRes}[${vmIns}[2]]=${nLdBoot}(${nCh}(${envCodes}))()`;
    })() },
    { op: OP_IDX, code: `${vmRes}[${vmIns}[2]]=${vmRes}[${vmIns}[3]][${vmDk}(${vmIns}[4])]` },
    { op: OP_IOR, code: `${vmRes}[${vmIns}[2]]=${vmRes}[${vmIns}[3]][${vmDk}(${vmIns}[4])] or ${vmRes}[${vmIns}[3]][${vmDk}(${vmIns}[5])]` },
    { op: OP_NOP, code: `${vmRes}[${vmIns}[2]]=${vmIns}[3]` },
  ];
  for (let i = cases.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [cases[i], cases[j]] = [cases[j], cases[i]];
  }

  let ifChain = `if ${vmOp}==${cases[0].op} then ${cases[0].code}`;
  for (let i = 1; i < cases.length; i++) {
    ifChain += ` elseif ${vmOp}==${cases[i].op} then ${cases[i].code}`;
  }
  ifChain += ` end`;

  const loopVariant = Math.floor(rng() * 3);
  if (loopVariant === 0) {
    L.push(`for ${vmPc}=1,#${vmProg} do local ${vmIns}=${vmProg}[${vmPc}];local ${vmOp}=${vmIns}[1];${ifChain} end`);
  } else if (loopVariant === 1) {
    L.push(`local ${vmPc}=1;while ${vmPc}<=#${vmProg} do local ${vmIns}=${vmProg}[${vmPc}];local ${vmOp}=${vmIns}[1];${ifChain};${vmPc}=${vmPc}+1 end`);
  } else {
    L.push(`local ${vmPc}=0;repeat ${vmPc}=${vmPc}+1;local ${vmIns}=${vmProg}[${vmPc}];local ${vmOp}=${vmIns}[1];${ifChain} until ${vmPc}>=#${vmProg}`);
  }

  safeHoneypots(1);

  L.push(`local ${nBy}=${vmRes}[1]`);
  L.push(`local ${nSb}=${vmRes}[2]`);
  L.push(`local ${nEv}=${vmRes}[3]`);
  L.push(`local ${nTb}=${vmRes}[4]`);
  L.push(`local ${nLd}=${vmRes}[5]`);
  L.push(`local ${nBt}=${vmRes}[6]`);
  const nRawSet = randomName(3);
  const nRawGet = randomName(3);
  L.push(`local ${nRawSet}=${vmRes}[7]`);
  L.push(`local ${nRawGet}=${vmRes}[8]`);
  const nCType = randomName(3);
  const nCPcall = randomName(3);
  const nCGame = randomName(3);
  const nCScript = randomName(3);
  L.push(`local ${nCType}=${vmRes}[9]`);
  L.push(`local ${nCPcall}=${vmRes}[10]`);
  latePcall = nCPcall;
  L.push(`local ${nCGame}=${vmRes}[11]`);
  L.push(`local ${nCScript}=${vmRes}[12]`);

  L.push(`local ${nBxor}=${nBt}[${vmDk}(${encodeVmStr("bxor")})]`);
  L.push(`local ${nBand}=${nBt}[${vmDk}(${encodeVmStr("band")})]`);
  L.push(`local ${nBor}=${nBt}[${vmDk}(${encodeVmStr("bor")})]`);
  L.push(`local ${nLsh}=${nBt}[${vmDk}(${encodeVmStr("lshift")})]`);
  L.push(`local ${nRsh}=${nBt}[${vmDk}(${encodeVmStr("rshift")})]`);

  L.push(`local ${bxorAliases[1]}=${nBxor};local ${bxorAliases[2]}=${nBxor}`);
  L.push(`local ${chAliases[1]}=${nCh};local ${chAliases[2]}=${nCh}`);
  const aliasInsertIdx = L.length;
  const nConcat = randomName(3);
  L.push(`local ${nConcat}=${nTb}[${vmDk}(${encodeVmStr("concat")})]`);
  const nTU = randomName(3);
  L.push(`local ${nTU}=${nTb}[${vmDk}(${encodeVmStr("unpack")})]`);


  honeypots(1 + Math.floor(rng() * 2));

  const fragRotKey = 1 + Math.floor(rng() * 93);
  const fragOrder = frags.map((_, i) => i);
  for (let i = fragOrder.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [fragOrder[i], fragOrder[j]] = [fragOrder[j], fragOrder[i]];
  }
  for (const idx of fragOrder) {
    if (rng() > 0.4) honeypots(1);
    L.push(`local ${fragNames[idx]}=${luaStr(frags[idx])}`);
  }
  honeypots(1);

  const chunks = [cInv.slice(0, 64), cInv.slice(64, 128), cInv.slice(128, 192), cInv.slice(192)];
  const chunkNames = [randomName(3), randomName(3), randomName(3), randomName(3)];
  const chunkKeys = [1 + Math.floor(rng() * 254), 1 + Math.floor(rng() * 254), 1 + Math.floor(rng() * 254), 1 + Math.floor(rng() * 254)];
  const chunkOrder = [0, 1, 2, 3];
  for (let i = 3; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [chunkOrder[i], chunkOrder[j]] = [chunkOrder[j], chunkOrder[i]];
  }
  for (const idx of chunkOrder) {
    const encoded = chunks[idx].map(v => v ^ chunkKeys[idx]);
    L.push(`local ${chunkNames[idx]}={${encoded.join(",")}}`);
    if (rng() > 0.5) honeypots(1);
  }

  honeypots(1);

  const alphaXorKey = 1 + Math.floor(rng() * 254);
  const alphaCodes = Array.from(alpha).map(c => (c.charCodeAt(0) ^ alphaXorKey)).join(',');
  const nGuard = randomName(3);
  const nTmpChk = randomName(2);
  const hookByte = 65 + Math.floor(rng() * 26);
  const nDec = randomName(3);
  const nRle = randomName(3);
  const nCf = randomName(2);
  const corruptKey = 1 + Math.floor(rng() * 254);

  L.push(`local ${nDt},${nAl},${nLUT},${nCnt},${nIv},${nDec},${nRle},${nOut},${nGuard},${nTmpChk},${nCf}`);

  const nSt = randomName(2);
  const usedSt = new Set<number>();
  const genStId = () => { let id: number; do { id = 1 + Math.floor(rng() * 65534); } while (usedSt.has(id)); usedSt.add(id); return id; };

  const ST_INIT = genStId(), ST_DECODE = genStId();
  const ST_RLE = genStId(), ST_LZSS = genStId(), ST_SEC = genStId();
  const ST_EXEC = genStId(), ST_EXIT = genStId();
  const nFakeCount = 2 + Math.floor(rng() * 3);
  const fakeStIds = Array.from({length: nFakeCount}, () => genStId());

  const cfStates: {id: number; lines: string[]; nextId: number}[] = [];

  cfStates.push({ id: ST_INIT, nextId: ST_DECODE, lines: [
    `${nDt}=${fragNames.join("..")}`,
    `${nAl}={${alphaCodes}}`,
    `${nLUT}={};for ${nLi}=1,64 do ${nLUT}[${nBxor}(${nAl}[${nLi}],${alphaXorKey})]=${nLi}-1 end;${nLUT}[${padByte}]=0`,
    (() => {

      const lutVar = Math.floor(rng() * 3);
      if (lutVar === 0) {

        return `${nIv}={};for _k=1,128 do if _k<=64 then ${nIv}[_k]=${nBxor}(${chunkNames[0]}[_k],${chunkKeys[0]}) else ${nIv}[_k]=${nBxor}(${chunkNames[1]}[_k-64],${chunkKeys[1]}) end end;for _k=1,128 do if _k<=64 then ${nIv}[128+_k]=${nBxor}(${chunkNames[2]}[_k],${chunkKeys[2]}) else ${nIv}[192+_k-64]=${nBxor}(${chunkNames[3]}[_k-64],${chunkKeys[3]}) end end`;
      } else if (lutVar === 1) {

        const cTbl = randomName(2);
        const kTbl = randomName(2);
        return `${nIv}={};local ${cTbl}={${chunkNames.join(',')}};local ${kTbl}={${chunkKeys.join(',')}};for _k=0,255 do local _ci=(_k>=192 and 4) or (_k>=128 and 3) or (_k>=64 and 2) or 1;${nIv}[_k+1]=${nBxor}(${cTbl}[_ci][_k-(_ci-1)*64+1],${kTbl}[_ci]) end`;
      } else {

        return `${nIv}={};for _k=1,64 do ${nIv}[_k]=${nBxor}(${chunkNames[0]}[_k],${chunkKeys[0]}) end;for _k=1,64 do ${nIv}[64+_k]=${nBxor}(${chunkNames[1]}[_k],${chunkKeys[1]}) end;for _k=1,64 do ${nIv}[128+_k]=${nBxor}(${chunkNames[2]}[_k],${chunkKeys[2]}) end;for _k=1,64 do ${nIv}[192+_k]=${nBxor}(${chunkNames[3]}[_k],${chunkKeys[3]}) end`;
      }
    })(),
  ]});

  cfStates.push({ id: ST_DECODE, nextId: ST_RLE, lines: [
    `${nDec}={};${nCnt}=0`,
    `for ${nLi}=1,#${nDt},4 do`,
    `local _p1,_p2,_p3,_p4=${nBy}(${nDt},${nLi},${nLi}+3)`,
    `local a,b,c,d=${nLUT}[_p1],${nLUT}[_p2],${nLUT}[_p3],${nLUT}[_p4]`,
    `${nCnt}=${nCnt}+1;${nDec}[${nCnt}]=${nBxor}(${nIv}[${nBor}(${nLsh}(a,2),${nRsh}(b,4))+1],${nBand}(${cSeed}+(${nCnt}-1)*${cStep},0xFF))`,
    `if _p3~=${padByte} then ${nCnt}=${nCnt}+1;${nDec}[${nCnt}]=${nBxor}(${nIv}[${nBand}(${nBor}(${nLsh}(b,4),${nRsh}(c,2)),0xFF)+1],${nBand}(${cSeed}+(${nCnt}-1)*${cStep},0xFF)) end`,
    `if _p4~=${padByte} then ${nCnt}=${nCnt}+1;${nDec}[${nCnt}]=${nBxor}(${nIv}[${nBand}(${nBor}(${nLsh}(c,6),d),0xFF)+1],${nBand}(${cSeed}+(${nCnt}-1)*${cStep},0xFF)) end`,
    `end`,
    `${nCf}=${nDec}[1]`,
  ]});

  cfStates.push({ id: ST_RLE, nextId: ST_LZSS, lines: [
    `if ${nCf}==0 then ${nRle}={};for ${nLi}=2,${nCnt} do ${nRle}[${nLi}-1]=${nDec}[${nLi}] end;${nCnt}=${nCnt}-1 else`,
    `${nRle}={};local _rp=2;local _rc=0;local _dn=${nCnt}`,
    `while _rp<=_dn do local _rb=${nDec}[_rp];if _rb==255 then _rp=_rp+1;local _rn=${nDec}[_rp];if _rn==0 then _rc=_rc+1;${nRle}[_rc]=255 else _rp=_rp+1;local _rv=${nDec}[_rp];for _ri=1,_rn+3 do _rc=_rc+1;${nRle}[_rc]=_rv end end else _rc=_rc+1;${nRle}[_rc]=_rb end;_rp=_rp+1 end`,
    `${nCnt}=_rc`,
    `end`,
  ]});

  const BATCH = 150 + Math.floor(rng() * 101);
  cfStates.push({ id: ST_LZSS, nextId: ST_SEC, lines: [
    `if ${nCf}==0 then`,
    `${nTmpChk}=5381;for ${nLi}=1,#${nRle} do ${nTmpChk}=(${nTmpChk}*33+${nRle}[${nLi}])%2147483647 end`,
    `${nOut}={};local _oc=0;local _ln=#${nRle};for ${nLi}=1,_ln,${BATCH} do _oc=_oc+1;local _e=${nLi}+${BATCH-1};if _e>_ln then _e=_ln end;${nOut}[_oc]=${nCh}(${nTU}(${nRle},${nLi},_e)) end`,
    `else`,
    `local _lz={};local _lp=1;local _lc=0;local _rn=#${nRle}`,
    `while _lp<=_rn do local _ct=${nRle}[_lp];_lp=_lp+1;if _ct<128 then local _n=_ct+1;for ${nLi}=1,_n do _lc=_lc+1;_lz[_lc]=${nRle}[_lp];_lp=_lp+1 end elseif _ct<192 then local _ll=_ct-124;local _lo=${nRle}[_lp]+1;_lp=_lp+1;local _ls=_lc;for _j=1,_ll do _lc=_lc+1;_lz[_lc]=_lz[_ls-_lo+_j] end else local _ll=_ct-188;local _lo=${nRle}[_lp]*256+${nRle}[_lp+1];_lp=_lp+2;local _ls=_lc;for _j=1,_ll do _lc=_lc+1;_lz[_lc]=_lz[_ls-_lo+_j] end end end`,
    `${nTmpChk}=5381;for ${nLi}=1,_lc do ${nTmpChk}=(${nTmpChk}*33+_lz[${nLi}])%2147483647 end`,
    `${nOut}={};local _oc=0;for ${nLi}=1,_lc,${BATCH} do _oc=_oc+1;local _e=${nLi}+${BATCH-1};if _e>_lc then _e=_lc end;${nOut}[_oc]=${nCh}(${nTU}(_lz,${nLi},_e)) end`,
    `end`,
  ]});

  const secL: string[] = [];

  secL.push(`${nGuard}=${nTmpChk}==${tamperChecksum}`);
  secL.push(`${nGuard}=${nGuard} and ${nCType}(${nLd})==${nCh}(${ccArgs("function", true)})`);
  secL.push(`${nGuard}=${nGuard} and ${nCType}(${nBt})==${nCh}(${ccArgs("table", true)})`);
  secL.push(`${nGuard}=${nGuard} and ${nCh}(${hookByte})==${luaEsc(String.fromCharCode(hookByte))}`);
  secL.push(`${nGuard}=${nGuard} and ${nBxor}(0,0)==0`);
  secL.push(`${nGuard}=${nGuard} and (${nCType}(${nCGame})==${nCh}(${ccArgs("userdata", true)}) or ${nCType}(${nCGame})==${nCh}(${ccArgs("nil", true)}))`);
  secL.push(`${nGuard}=${nGuard} and (function() if ${nCType}(${nCGame})~=${nCh}(${ccArgs("userdata", true)}) then return true end; local _ok,_r=${nCPcall}(function() return ${nCGame}[${vmDk}(${kn("Workspace")})] end);return _ok and ${nCType}(_r)==${nCh}(${ccArgs("userdata", true)}) end)()`);
  secL.push(`${nGuard}=${nGuard} and (function() local _ok,_r=${nCPcall}(function() return ${nCScript} end);if not _ok then return true end;return _r==nil or ${nCType}(_r)==${nCh}(${ccArgs("userdata", true)}) end)()`);
  if (layerOpts?.outerPipelineKey) {
    secL.push(`${nGuard}=${nGuard} and ${nRawGet}(${nEv},${nCh}(${ccArgs(layerOpts.outerPipelineKey, true)}))==${layerOpts.expectedOuterFp}`);
  }
  if (layerOpts) {
    secL.push(`${nGuard}=${nGuard} and ${nRawGet}(${nEv},${nCh}(${ccArgs(layerOpts.signalKey, true)}))==nil`);
  }
  if (layerOpts) {
    const nFp = randomName(3);
    const buildFactorXor = tamperChecksum ^ (bytes.length % tamperPrime) ^ cSeed ^ cStep
      ^ cInv[0] ^ cInv[127] ^ cInv[255] ^ (alpha.charCodeAt(0) ^ alphaXorKey) ^ nFrags;
    const fpSecret = layerOpts.ownFingerprint ^ buildFactorXor;
    secL.push(`local ${nFp}=${nBxor}(${nTmpChk},${bytes.length % tamperPrime},${cSeed},${cStep},${nIv}[1],${nIv}[128],${nIv}[256],${nAl}[1],${nFrags})`);
    secL.push(`${nFp}=${nBxor}(${nFp},${fpSecret})`);
    secL.push(`if ${nGuard} then ${nRawSet}(${nEv},${nCh}(${ccArgs(layerOpts.ownPipelineKey, true)}),${nFp}) end`);
  }

  if (safeEnv('NO_SEC') === '1') {

    secL.length = 0;
    secL.push(`${nGuard}=true`);
  }
  secL.push(`if not ${nGuard} then error("${seededMsg()}",0) end`);
  if (layerOpts) {
    secL.push(`if not ${nGuard} then ${nRawSet}(${nEv},${nCh}(${ccArgs(layerOpts.signalKey, true)}),${Math.floor(rng() * 65536)}) end`);
  }
  cfStates.push({ id: ST_SEC, nextId: ST_EXEC, lines: secL });

  const execL: string[] = [];

  const adVar = randomName(3);
  const adProbe = randomName(3);

  const probeVal = 1 + Math.floor(rng() * 998);
  execL.push(`local ${adProbe}=true`);
  execL.push(`do local _pOk,${adVar}=${nCPcall}(${nLd},${nCh}(${ccArgs(`return ${probeVal}`, true)}));if _pOk and ${nCType}(${adVar})==${nCh}(${ccArgs("function", true)}) then local _pOk2,_pR=${nCPcall}(${adVar});${adProbe}=_pOk2 and _pR==${probeVal} else ${adProbe}=false end end`);

  const adNil = randomName(2);
  const adErr = randomName(2);
  execL.push(`do local _pOk,${adNil},${adErr}=${nCPcall}(${nLd},${nCh}(${ccArgs(")(", true)}));${adProbe}=${adProbe} and ((_pOk and ${adNil}==nil and ${nCType}(${adErr})==${nCh}(${ccArgs("string", true)})) or (not _pOk and ${nCType}(${adNil})==${nCh}(${ccArgs("string", true)}))) end`);

  const adOk = randomName(2);
  const adFn = randomName(2);
  execL.push(`do local ${adOk},${adFn}=${nCPcall}(${nLd},${nCh}(${ccArgs("return 0", true)}));${adProbe}=${adProbe} and ${adOk}==true and ${nCType}(${adFn})==${nCh}(${ccArgs("function", true)}) end`);

  if (safeEnv('NO_SEC') !== '1') {
    execL.push(`if not ${adProbe} then error("${seededMsg()}",0) end`);
  } else {

    rng();
  }

  const fakeErrs = [
    "attempt to call a nil value", "stack overflow", "not enough memory",
    "C stack overflow", "table index is NaN", "invalid argument #1",
    "attempt to index nil with 'new'", "yield across metamethod/C-call boundary",
  ];
  for (let fe = 0; fe < 2 + Math.floor(rng() * 3); fe++) {
    const fv = randomName(2);
    const errStr = fakeErrs[Math.floor(rng() * fakeErrs.length)];
    honeyVars.push(fv);
    execL.push(`local ${fv};if ${nCType}(${nTmpChk})~=${nCh}(${ccArgs("number", true)}) then _G[${nCh}(${ccArgs("error", true)})](${nCh}(${ccArgs(errStr, true)})) end`);
  }

  const nCompiledFn = randomName(3);
  execL.push(`${nCompiledFn}=${nLd}(${nConcat}(${nOut}))`);
  execL.push(`for ${nLi}=1,#${nOut} do ${nOut}[${nLi}]=nil end`);
  cfStates.push({ id: ST_EXEC, nextId: ST_EXIT, lines: execL });

  for (const fid of fakeStIds) {
    const fv = randomName(3); honeyVars.push(fv);
    const fVar = Math.floor(rng() * 4);
    const fl: string[] = [];
    if (fVar === 0) fl.push(`local ${fv}=${rInt()};for _k=1,${4+Math.floor(rng()*8)} do ${fv}=${nBand}(${fv}*${3+Math.floor(rng()*5)}+${rByte()},0xFFFF) end`);
    else if (fVar === 1) fl.push(`local ${fv}={${rArr(8+Math.floor(rng()*16))}}`);
    else if (fVar === 2) fl.push(`local ${fv}=${nBxor}(${rInt()},${rInt()});${fv}=${nBand}(${fv},0xFF)`);
    else fl.push(`local ${fv}=${nCType}(${rInt()})~=${nCh}(${ccArgs("number")}) and ${rInt()} or ${rInt()}`);
    cfStates.push({ id: fid, nextId: ST_EXIT, lines: [`error("${seededMsg()}",0)`] });
  }

  for (let i = cfStates.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [cfStates[i], cfStates[j]] = [cfStates[j], cfStates[i]];
  }

  L.push(`local ${nCompiledFn}`);
  L.push(`local ${nSt}=${ST_INIT}`);
  L.push(`while true do`);
  for (let i = 0; i < cfStates.length; i++) {
    const st = cfStates[i];
    L.push(`${i === 0 ? 'if' : 'elseif'} ${nSt}==${st.id} then`);
    for (const line of st.lines) L.push(line);
    if (st.nextId === ST_EXIT) {
      L.push(`break`);
    } else {
      const delta = st.id ^ st.nextId;
      L.push(`${nSt}=${nBxor}(${nSt},${delta})`);
    }
  }
  L.push(`else error("${seededMsg()}",0) end`);
  L.push(`end`);

  const epVar = Math.floor(rng() * 4);
  if (epVar === 1) { randomName(2); }
  else if (epVar === 2) { randomName(2); }
  else if (epVar === 3) { randomName(2); randomName(2); }
  L.push(`return ${nCompiledFn}()`);

  {
    const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let bIdx = 0, cIdx = 0;
    for (let i = aliasInsertIdx; i < L.length; i++) {
      L[i] = L[i].replace(new RegExp('(?<![a-zA-Z0-9_])' + escRe(nBxor) + '\\(', 'g'), () => {
        return bxorAliases[bIdx++ % bxorAliases.length] + '(';
      });
      L[i] = L[i].replace(new RegExp('(?<![a-zA-Z0-9_])' + escRe(nCh) + '\\(', 'g'), () => {
        return chAliases[cIdx++ % chAliases.length] + '(';
      });
    }
  }

  return L.join("\n");
}
