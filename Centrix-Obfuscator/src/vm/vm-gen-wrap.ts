import { rng, randomName, seededMsg } from './vm-gen-state.js'
import { toHexLit, toHexInt, obfuscateNumber, luaStringLiteral, toUTF8Bytes } from './vm-gen-util.js'

function lzssCompress(input: number[]): number[] {
  const out: number[] = [];
  const WIN = 4096;
  const MIN_MATCH = 3;
  const MAX_MATCH = 18;
  const HASH_SIZE = 1 << 16;
  const HASH_MASK = HASH_SIZE - 1;

  const head = new Int32Array(HASH_SIZE).fill(-1);
  const prev = new Int32Array(input.length).fill(-1);

  function hash3(pos: number): number {
    return ((input[pos] << 10) ^ (input[pos+1] << 5) ^ input[pos+2]) & HASH_MASK;
  }

  let i = 0;
  while (i < input.length) {
    let flagByte = 0;
    const flagPos = out.length;
    out.push(0);
    for (let bit = 0; bit < 8 && i < input.length; bit++) {
      let bestLen = 0, bestOff = 0;
      if (i + 2 < input.length) {
        const h = hash3(i);
        let j = head[h];
        const limit = Math.max(0, i - WIN);
        let chain = 0;
        while (j >= limit && chain < 48) {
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
        const encoded = ((bestOff - 1) << 4) | (bestLen - MIN_MATCH);
        out.push((encoded >> 8) & 0xFF);
        out.push(encoded & 0xFF);
        for (let s = 1; s < bestLen && i + s + 2 < input.length; s++) {
          const sh = hash3(i + s);
          prev[i + s] = head[sh];
          head[sh] = i + s;
        }
        i += bestLen;
      } else {
        flagByte |= (1 << bit);
        out.push(input[i]);
        i++;
      }
    }
    out[flagPos] = flagByte;
  }
  return out;
}

export function wrapCustomCipher(source: string): string {

  const srcBytes: number[] = [];
  for (let i = 0; i < source.length; i++) srcBytes.push(source.charCodeAt(i));

  const sbox: number[] = Array.from({length: 256}, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [sbox[i], sbox[j]] = [sbox[j], sbox[i]];
  }

  const isbox: number[] = new Array(256);
  for (let i = 0; i < 256; i++) isbox[sbox[i]] = i;

  const posSeed = (Math.floor(rng() * 254) + 1) & 0xFF;
  const posStep = (Math.floor(rng() * 30) + 3) & 0xFF;

  const prefixLen = 16 + Math.floor(rng() * 49);
  const plainBytes: number[] = [prefixLen];
  for (let i = 0; i < prefixLen; i++) plainBytes.push(Math.floor(rng() * 256));
  for (let i = 0; i < srcBytes.length; i++) plainBytes.push(srcBytes[i]);

  const encrypted: number[] = [];
  let pk = posSeed;
  for (let i = 0; i < plainBytes.length; i++) {
    const xored = (plainBytes[i] ^ pk) & 0xFF;
    encrypted.push(sbox[xored]);
    pk = (pk + posStep) & 0xFF;
  }

  const stdAlpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const alphaArr = stdAlpha.split('');
  for (let i = alphaArr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [alphaArr[i], alphaArr[j]] = [alphaArr[j], alphaArr[i]];
  }
  const cipherAlpha = alphaArr.join('');

  let encoded = "";
  for (let i = 0; i < encrypted.length; i += 3) {
    const b0 = encrypted[i], b1 = encrypted[i + 1] ?? 0, b2 = encrypted[i + 2] ?? 0;
    encoded += cipherAlpha[(b0 >> 2) & 0x3F];
    encoded += cipherAlpha[((b0 << 4) | (b1 >> 4)) & 0x3F];
    encoded += (i + 1 < encrypted.length) ? cipherAlpha[((b1 << 2) | (b2 >> 6)) & 0x3F] : "=";
    encoded += (i + 2 < encrypted.length) ? cipherAlpha[b2 & 0x3F] : "=";
  }

  const nFrags = 3 + Math.floor(rng() * 3);
  const fragSz = Math.ceil(encoded.length / nFrags);
  const frags: string[] = [];
  for (let i = 0; i < nFrags; i++) frags.push(encoded.slice(i * fragSz, (i + 1) * fragSz));

  const isboxChunks: string[] = [];
  const chunkSz = 64;
  for (let i = 0; i < 256; i += chunkSz) {
    isboxChunks.push(isbox.slice(i, i + chunkSz).join(","));
  }

  const vSc = randomName(3);
  const vSb = randomName(3);
  const vEnv = randomName(2);
  const vTc = randomName(3);
  const vLd = randomName(3);
  const vAlpha = randomName(4);
  const vLut = randomName(3);
  const vSbox = randomName(3);
  const vFt = randomName(3);
  const vData = randomName(3);
  const vDec = randomName(3);
  const vOut = randomName(3);
  const vPk = randomName(2);
  const vB32 = randomName(3);

  function junkLine(): string {
    const jv = randomName(2);
    const variants = [
      `local ${jv}=${Math.floor(rng() * 9999)}`,
      `local ${jv}={}`,
      `local ${jv}="${randomName(6)}"`,
      `local ${jv}=nil`,
      `local ${jv}=true`,
      `local ${jv}=#"${randomName(3)}"`,
      `local ${jv}=(function() return ${Math.floor(rng() * 999)} end)()`,
    ];
    return variants[Math.floor(rng() * variants.length)];
  }

  function maybeJunk(lines: string[]): void {
    if (rng() > 0.4) {
      const n = 1 + Math.floor(rng() * 3);
      for (let i = 0; i < n; i++) lines.push(junkLine());
    }
  }

  const lines: string[] = [];

  const bootVariant = Math.floor(rng() * 3);
  if (bootVariant === 0) {

    lines.push(`local ${vSc}=("")[("\\99\\104\\97\\114")]`);
    lines.push(`local ${vSb}=("")[("\\98\\121\\116\\101")]`);
  } else if (bootVariant === 1) {

    const _mt = randomName(2);
    lines.push(`local ${_mt}=("")[("\\114\\101\\112")]`);
    lines.push(`local ${vSc}=("")[("\\99\\104\\97\\114")]`);
    lines.push(`local ${vSb}=("")[("\\98\\121\\116\\101")]`);
  } else {

    lines.push(`local ${vSb}=("")[("\\98\\121\\116\\101")]`);
    lines.push(`local ${vSc}=("")[("\\99\\104\\97\\114")]`);
  }
  maybeJunk(lines);

  const envVariant = 0;
  lines.push(`local ${vEnv}=(type(getfenv)=="function" and getfenv(0) or _G)`);

  const builtinLines: string[] = [
    `local ${vTc}=${vEnv}[${vSc}(116,97,98,108,101)][${vSc}(99,111,110,99,97,116)]`,
    `local ${vLd}=${vEnv}[${vSc}(108,111,97,100,115,116,114,105,110,103)] or ${vEnv}[${vSc}(108,111,97,100)]`,
    `local ${vB32}=${vEnv}[${vSc}(98,105,116,51,50)]`,
  ];

  for (let i = builtinLines.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [builtinLines[i], builtinLines[j]] = [builtinLines[j], builtinLines[i]];
  }
  for (const bl of builtinLines) {
    lines.push(bl);
    if (rng() > 0.6) lines.push(junkLine());
  }
  maybeJunk(lines);

  const buildLut = (): string[] => {
    const l: string[] = [];
    l.push(`local ${vAlpha}="${cipherAlpha}"`);
    l.push(`local ${vLut}={}`);

    const lutLoopVar = Math.floor(rng() * 2);
    if (lutLoopVar === 0) {
      l.push(`for _i=1,64 do ${vLut}[${vSb}(${vAlpha},_i)]=_i-1 end`);
    } else {
      const _n = randomName(2);
      l.push(`local ${_n}=#${vAlpha}`);
      l.push(`for _i=1,${_n} do ${vLut}[${vSb}(${vAlpha},_i)]=_i-1 end`);
    }
    return l;
  };

  const buildSbox = (): string[] => {
    const l: string[] = [];
    l.push(`local ${vSbox}={}`);
    const chunkOrder = [0, 1, 2, 3];
    for (let i = chunkOrder.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [chunkOrder[i], chunkOrder[j]] = [chunkOrder[j], chunkOrder[i]];
    }

    const chunkStyle = Math.floor(rng() * 2);
    for (const ci of chunkOrder) {
      const offset = ci * chunkSz;
      if (chunkStyle === 0) {
        l.push(`do local _t={${isboxChunks[ci]}} for _i=1,${chunkSz} do ${vSbox}[${offset}+_i-1]=_t[_i] end end`);
      } else {

        const vals = isbox.slice(ci * chunkSz, (ci + 1) * chunkSz);
        const assignments: string[] = [];
        for (let vi = 0; vi < vals.length; vi++) {
          assignments.push(`${vSbox}[${offset + vi}]=${vals[vi]}`);
        }

        const batchSz = 8 + Math.floor(rng() * 9);
        for (let bi = 0; bi < assignments.length; bi += batchSz) {
          l.push(assignments.slice(bi, bi + batchSz).join("\n"));
        }
      }
      if (rng() > 0.7) l.push(junkLine());
    }
    return l;
  };

  const buildFrags = (): string[] => {
    const l: string[] = [];
    const fragStyle = Math.floor(rng() * 2);
    if (fragStyle === 0) {

      l.push(`local ${vFt}={}`);
      const declOrder = Array.from({length: nFrags}, (_, i) => i);
      for (let i = declOrder.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [declOrder[i], declOrder[j]] = [declOrder[j], declOrder[i]];
      }
      for (const idx of declOrder) {
        l.push(`${vFt}[${idx + 1}]="${frags[idx]}"`);
        if (rng() > 0.8) l.push(junkLine());
      }
      l.push(`local ${vData}=${vTc}(${vFt})`);
    } else {

      const fragVars: string[] = [];
      const declOrder = Array.from({length: nFrags}, (_, i) => i);
      for (let i = declOrder.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [declOrder[i], declOrder[j]] = [declOrder[j], declOrder[i]];
      }
      for (const idx of declOrder) {
        const fv = randomName(3);
        fragVars[idx] = fv;
        l.push(`local ${fv}="${frags[idx]}"`);
        if (rng() > 0.8) l.push(junkLine());
      }
      l.push(`local ${vData}=${fragVars.join("..")}`);
    }
    return l;
  };

  const sections: Array<() => string[]> = [buildLut, buildSbox, buildFrags];
  for (let i = sections.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [sections[i], sections[j]] = [sections[j], sections[i]];
  }
  for (const buildSection of sections) {
    lines.push(...buildSection());
    maybeJunk(lines);
  }

  maybeJunk(lines);
  const b64Variant = Math.floor(rng() * 2);
  lines.push(`local ${vDec}={}`);
  if (b64Variant === 0) {

    const _li = randomName(2);
    lines.push(`for ${_li}=1,#${vData},4 do`);
    lines.push(`local _a,_b,_c,_d=${vLut}[${vSb}(${vData},${_li})],${vLut}[${vSb}(${vData},${_li}+1)],${vLut}[${vSb}(${vData},${_li}+2)],${vLut}[${vSb}(${vData},${_li}+3)]`);
    lines.push(`${vDec}[#${vDec}+1]=${vB32}.bor(${vB32}.lshift(_a,2),${vB32}.rshift(_b,4))`);
    lines.push(`if _c then ${vDec}[#${vDec}+1]=${vB32}.band(${vB32}.bor(${vB32}.lshift(_b,4),${vB32}.rshift(_c,2)),0xFF) end`);
    lines.push(`if _d then ${vDec}[#${vDec}+1]=${vB32}.band(${vB32}.bor(${vB32}.lshift(_c,6),_d),0xFF) end`);
    lines.push(`end`);
  } else {

    const _li = randomName(2);
    const _n = randomName(2);
    lines.push(`local ${_n}=0`);
    lines.push(`for ${_li}=1,#${vData},4 do`);
    lines.push(`local _a,_b,_c,_d=${vLut}[${vSb}(${vData},${_li})],${vLut}[${vSb}(${vData},${_li}+1)],${vLut}[${vSb}(${vData},${_li}+2)],${vLut}[${vSb}(${vData},${_li}+3)]`);
    lines.push(`${_n}=${_n}+1`);
    lines.push(`${vDec}[${_n}]=${vB32}.bor(${vB32}.lshift(_a,2),${vB32}.rshift(_b,4))`);
    lines.push(`if _c then ${_n}=${_n}+1 ${vDec}[${_n}]=${vB32}.band(${vB32}.bor(${vB32}.lshift(_b,4),${vB32}.rshift(_c,2)),0xFF) end`);
    lines.push(`if _d then ${_n}=${_n}+1 ${vDec}[${_n}]=${vB32}.band(${vB32}.bor(${vB32}.lshift(_c,6),_d),0xFF) end`);
    lines.push(`end`);
  }

  maybeJunk(lines);
  const decryptVariant = Math.floor(rng() * 2);
  lines.push(`local ${vOut}={}`);
  lines.push(`local ${vPk}=${posSeed}`);
  if (decryptVariant === 0) {
    const _li = randomName(2);
    lines.push(`for ${_li}=1,#${vDec} do`);
    lines.push(`${vOut}[${_li}]=${vSc}(${vB32}.bxor(${vSbox}[${vDec}[${_li}]],${vPk}))`);
    lines.push(`${vPk}=${vB32}.band(${vPk}+${posStep},0xFF)`);
    lines.push(`end`);
  } else {

    const _tmp = randomName(3);
    const _li = randomName(2);
    lines.push(`local ${_tmp}={}`);
    lines.push(`for ${_li}=1,#${vDec} do`);
    lines.push(`${_tmp}[${_li}]=${vB32}.bxor(${vSbox}[${vDec}[${_li}]],${vPk})`);
    lines.push(`${vPk}=${vB32}.band(${vPk}+${posStep},0xFF)`);
    lines.push(`end`);
    maybeJunk(lines);
    const _li2 = randomName(2);
    lines.push(`for ${_li2}=1,#${_tmp} do ${vOut}[${_li2}]=${vSc}(${_tmp}[${_li2}]) end`);
  }

  maybeJunk(lines);

  const vSkip = randomName(2);
  const vReal = randomName(3);
  const _liS = randomName(2);
  lines.push(`local ${vSkip}=${vSb}(${vOut}[1],1)+1`);
  lines.push(`local ${vReal}={}`);
  lines.push(`for ${_liS}=${vSkip}+1,#${vOut} do ${vReal}[#${vReal}+1]=${vOut}[${_liS}] end`);
  maybeJunk(lines);
  const execVariant = Math.floor(rng() * 3);
  if (execVariant === 0) {
    lines.push(`return (${vLd}(${vTc}(${vReal})))()`);
  } else if (execVariant === 1) {
    const _fn = randomName(3);
    lines.push(`local ${_fn}=${vLd}(${vTc}(${vReal}))`);
    lines.push(`return ${_fn}()`);
  } else {
    const _src = randomName(3);
    const _fn = randomName(3);
    lines.push(`local ${_src}=${vTc}(${vReal})`);
    lines.push(`local ${_fn}=${vLd}(${_src})`);
    lines.push(`return ${_fn}()`);
  }

  return lines.join("\n");
}

export function wrapNestedVM(source: string): string {
  const srcBytes: number[] = [];
  for (let i = 0; i < source.length; i++) srcBytes.push(source.charCodeAt(i));

  const prefixLen = 20 + Math.floor(rng() * 44);
  const plainBytes: number[] = [prefixLen & 0xFF];
  for (let i = 0; i < prefixLen; i++) plainBytes.push(Math.floor(rng() * 256));
  for (const b of srcBytes) plainBytes.push(b);

  const nKeys = 2 + Math.floor(rng() * 2);
  const xKeys: number[] = [], xSteps: number[] = [];
  for (let i = 0; i < nKeys; i++) {
    xKeys.push((Math.floor(rng() * 254) + 1) & 0xFF);
    xSteps.push((Math.floor(rng() * 30) + 3) & 0xFF);
  }
  const afterXor: number[] = [];
  const rk = [...xKeys];
  for (let i = 0; i < plainBytes.length; i++) {
    let b = plainBytes[i];
    for (let k = 0; k < nKeys; k++) {
      b = (b ^ rk[k]) & 0xFF;
      rk[k] = (rk[k] + xSteps[k]) & 0xFF;
    }
    afterXor.push(b);
  }

  const rotKey = (Math.floor(rng() * 200) + 10) & 0xFF;
  const encBytes: number[] = afterXor.map(b => (b + rotKey) & 0xFF);

  const stdAlpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const alphaArr = stdAlpha.split('');
  for (let i = alphaArr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [alphaArr[i], alphaArr[j]] = [alphaArr[j], alphaArr[i]];
  }
  const alpha = alphaArr.join('');

  let encoded = "";
  for (let i = 0; i < encBytes.length; i += 3) {
    const b0 = encBytes[i], b1 = encBytes[i + 1] ?? 0, b2 = encBytes[i + 2] ?? 0;
    encoded += alpha[(b0 >> 2) & 0x3F];
    encoded += alpha[((b0 << 4) | (b1 >> 4)) & 0x3F];
    encoded += (i + 1 < encBytes.length) ? alpha[((b1 << 2) | (b2 >> 6)) & 0x3F] : "=";
    encoded += (i + 2 < encBytes.length) ? alpha[b2 & 0x3F] : "=";
  }

  const nAlphaFrags = 6 + Math.floor(rng() * 3);
  const alphaFragSz = Math.ceil(64 / nAlphaFrags);
  const alphaFragKeys: number[] = [];
  const alphaFragData: number[][] = [];
  for (let i = 0; i < nAlphaFrags; i++) {
    const fk = (Math.floor(rng() * 254) + 1) & 0xFF;
    alphaFragKeys.push(fk);
    const start = i * alphaFragSz;
    const end = Math.min((i + 1) * alphaFragSz, 64);
    const piece = alpha.slice(start, end);
    alphaFragData.push(Array.from(piece).map(c => (c.charCodeAt(0) ^ fk) & 0xFF));
  }

  const nDataFrags = 5 + Math.floor(rng() * 4);
  const dataFragSz = Math.ceil(encoded.length / nDataFrags);
  const dataFrags: string[] = [];
  for (let i = 0; i < nDataFrags; i++) dataFrags.push(encoded.slice(i * dataFragSz, (i + 1) * dataFragSz));

  const nn = (len = 4) => randomName(len);
  const vSc = nn(3), vSb = nn(3);
  const vEnv = nn(3), vTc = nn(3), vLd = nn(3), vB32 = nn(3);
  const vBxor = nn(3), vBand = nn(3), vBor = nn(3), vLsh = nn(3), vRsh = nn(3);
  const vAlpha = nn(4), vLut = nn(3);
  const vData = nn(3), vDec = nn(3), vOut = nn(3);

  const rInt = (): string => {
    const v = Math.floor(rng() * 0xFFFF);
    const fmt = Math.floor(rng() * 4);
    if (fmt === 0) return `0x${v.toString(16).toUpperCase()}`;
    if (fmt === 1) return `0b${v.toString(2)}`;
    if (fmt === 2) return `${Math.floor(v/1000)}_${String(v%1000).padStart(3,'0')}`;
    return `${v}`;
  };

  const rSpecStr = (): string => {
    const chars = '!@#$%^&*()_+-=[]{}|;:<>?,./~`';
    const len = 3 + Math.floor(rng() * 8);
    return Array.from({length: len}, () => chars[Math.floor(rng() * chars.length)]).join('');
  };

  const emitHoneypot = (): string => {
    const hv1 = nn(2), hv2 = nn(2);
    const variant = Math.floor(rng() * 14);
    switch (variant) {
      case 0: return `local ${hv1}=${rInt()} while true do ${hv1}=${vBxor}(${hv1},${rInt()}) break end`;
      case 1: return `do local ${hv1}=${rInt()} if ${hv1}>${rInt()} then ${hv1}=${hv1}-${rInt()} else ${hv1}=${hv1}+${rInt()} end end`;
      case 2: return `local ${hv1}=${rInt()} local ${hv2}=0 repeat ${hv1}=(${hv1}+${rInt()})%65536 ${hv2}=${hv2}+1 until ${hv2}>=${2+Math.floor(rng()*4)}`;
      case 3: return `local ${hv1}={${Array.from({length:3+Math.floor(rng()*5)},()=>rInt()).join(',')}} do local ${hv2}=0 for _=1,#${hv1} do ${hv2}=${hv2}+${hv1}[_] end end`;
      case 4: return `local ${hv1}="${rSpecStr()}" local ${hv2}=0 for _=1,#${hv1} do ${hv2}=${vBxor}(${hv2},${vSb}(${hv1},_)) end`;
      case 5: return `do local ${hv1}=${rInt()} for ${hv2}=1,${2+Math.floor(rng()*4)} do ${hv1}=(${hv1}*3+${hv2})%0x10000 end end`;
      case 6: return `local ${hv1}=${rInt()} if ${hv1}>${rInt()} then while true do ${hv1}=${vBand}(${hv1},${rInt()}) break end else ${hv1}=${vBor}(${hv1},${rInt()}) end`;
      case 7: return `local ${hv1}=${rInt()} local ${hv2}=${rInt()} if ${hv1}<${hv2} then ${hv1}=${hv2}-${hv1} else ${hv2}=${hv1}-${hv2} end ${hv1}=(${hv1}+${hv2})%65536`;
      case 8: return `do local ${hv1}="${rSpecStr()}" local ${hv2}=${rInt()} for _=1,#${hv1} do ${hv2}=(${hv2}+${vSb}(${hv1},_))%0x10000 end end`;
      case 9: return `local ${hv1}={} for ${hv2}=1,${2+Math.floor(rng()*3)} do ${hv1}[${hv2}]=${vBxor}(${rInt()},${hv2}) end`;
      case 10: {
        const d = 2+Math.floor(rng()*3);
        let s = `local ${hv1}=${rInt()} `;
        for(let i=0;i<d;i++) s += `if ${hv1}>${rInt()} then ${hv1}=${hv1}-${rInt()} else `;
        s += `${hv1}=${hv1}+${rInt()} `;
        for(let i=0;i<d;i++) s += `end `;
        return s;
      }
      case 11: return `local ${hv1}=(function() local ${hv2}=${rInt()} while true do ${hv2}=${vBxor}(${hv2},${rInt()}) break end return ${hv2} end)()`;
      case 12: return `do local ${hv1}=${rInt()} while true do if ${hv1}>${rInt()} then ${hv1}=${vBand}(${hv1},${rInt()}) end break end end`;
      case 13: return `local ${hv1}=${rInt()} for ${hv2}=1,${1+Math.floor(rng()*3)} do if ${hv2}%2==0 then ${hv1}=${vBxor}(${hv1},${hv2}) else ${hv1}=${vBand}(${hv1}+${hv2},0xFFFF) end end`;
      default: return `local ${hv1}=${rInt()}`;
    }
  };

  const opaquePred = (): string => {
    const preds = [
      `type("")=="string"`, `type(1)=="number"`, `type({})=="table"`,
      `1+1==2`, `#""==0`, `type(true)=="boolean"`, `not(1>2)`,
    ];
    return preds[Math.floor(rng() * preds.length)];
  };

  const encSC = (s: string) => Array.from(s).map(c => c.charCodeAt(0)).join(',');

  const L: string[] = [];

  const bootV = Math.floor(rng() * 3);
  if (bootV === 0) {
    L.push(`local ${vSc}=("")[("\\99\\104\\97\\114")]`);
    L.push(`local ${vSb}=("")[("\\98\\121\\116\\101")]`);
  } else if (bootV === 1) {
    L.push(`local ${vSb}=("")[("\\98\\121\\116\\101")]`);
    L.push(`local ${vSc}=("")[("\\99\\104\\97\\114")]`);
  } else {
    const mt = nn(2);
    L.push(`local ${mt}=("")[("\\115\\117\\98")]`);
    L.push(`local ${vSc}=("")[("\\99\\104\\97\\114")]`);
    L.push(`local ${vSb}=("")[("\\98\\121\\116\\101")]`);
  }
  L.push(`local ${vEnv}=(type(getfenv)=="function" and getfenv(0) or _G)`);
  const builtins = [
    `local ${vTc}=${vEnv}[${vSc}(${encSC('table')})][${vSc}(${encSC('concat')})]`,
    `local ${vLd}=${vEnv}[${vSc}(${encSC('loadstring')})] or ${vEnv}[${vSc}(${encSC('load')})]`,
    `local ${vB32}=${vEnv}[${vSc}(${encSC('bit32')})]`,
  ];
  for (let i = builtins.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [builtins[i], builtins[j]] = [builtins[j], builtins[i]];
  }
  for (const bl of builtins) L.push(bl);
  const b32methods: [string, string][] = [
    [vBxor, 'bxor'], [vBand, 'band'], [vBor, 'bor'], [vLsh, 'lshift'], [vRsh, 'rshift']
  ];
  for (let i = b32methods.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [b32methods[i], b32methods[j]] = [b32methods[j], b32methods[i]];
  }
  for (const [v, name] of b32methods) L.push(`local ${v}=${vB32}[${vSc}(${encSC(name)})]`);
  L.push(emitHoneypot());
  L.push(emitHoneypot());

  const alphaFragVars: string[] = [];
  for (let i = 0; i < nAlphaFrags; i++) alphaFragVars.push(nn(3));
  const alphaOrder = Array.from({length: nAlphaFrags}, (_, i) => i);
  for (let i = alphaOrder.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [alphaOrder[i], alphaOrder[j]] = [alphaOrder[j], alphaOrder[i]];
  }
  L.push(emitHoneypot());
  for (const idx of alphaOrder) {
    L.push(`local ${alphaFragVars[idx]}={${alphaFragData[idx].join(',')}}`);
    if (rng() > 0.5) L.push(emitHoneypot());
  }

  L.push(`local ${vAlpha}=""`);
  for (let i = 0; i < nAlphaFrags; i++) {
    const lv = nn(2);
    if (rng() > 0.5) {
      L.push(`if ${opaquePred()} then for ${lv}=1,#${alphaFragVars[i]} do ${vAlpha}=${vAlpha}..${vSc}(${vBxor}(${alphaFragVars[i]}[${lv}],${alphaFragKeys[i]})) end end`);
    } else {
      L.push(`for ${lv}=1,#${alphaFragVars[i]} do ${vAlpha}=${vAlpha}..${vSc}(${vBxor}(${alphaFragVars[i]}[${lv}],${alphaFragKeys[i]})) end`);
    }
    if (rng() > 0.65) L.push(emitHoneypot());
  }

  L.push(`local ${vLut}={}`);
  const lutV = nn(2);
  L.push(`for ${lutV}=1,#${vAlpha} do ${vLut}[${vSb}(${vAlpha},${lutV})]=${lutV}-1 end`);
  L.push(emitHoneypot());

  const dataFragVars: string[] = [];
  for (let i = 0; i < nDataFrags; i++) dataFragVars.push(nn(3));
  const dataOrder = Array.from({length: nDataFrags}, (_, i) => i);
  for (let i = dataOrder.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [dataOrder[i], dataOrder[j]] = [dataOrder[j], dataOrder[i]];
  }
  for (const idx of dataOrder) {
    L.push(`local ${dataFragVars[idx]}="${dataFrags[idx]}"`);
    if (rng() > 0.65) L.push(emitHoneypot());
  }

  const concatV = Math.floor(rng() * 2);
  if (concatV === 0) {
    L.push(`local ${vData}=${dataFragVars.join('..')}`);
  } else {
    const tbl = nn(3);
    L.push(`local ${tbl}={${dataFragVars.join(',')}}`);
    L.push(`local ${vData}=${vTc}(${tbl})`);
  }
  L.push(emitHoneypot());

  L.push(`local ${vDec}={}`);
  const b64Li = nn(2);
  const b64V = Math.floor(rng() * 2);
  if (b64V === 0) {
    L.push(`for ${b64Li}=1,#${vData},4 do`);
    L.push(`local _a,_b,_c,_d=${vLut}[${vSb}(${vData},${b64Li})],${vLut}[${vSb}(${vData},${b64Li}+1)],${vLut}[${vSb}(${vData},${b64Li}+2)],${vLut}[${vSb}(${vData},${b64Li}+3)]`);
    L.push(`${vDec}[#${vDec}+1]=${vBor}(${vLsh}(_a,2),${vRsh}(_b,4))`);
    L.push(`if _c then ${vDec}[#${vDec}+1]=${vBand}(${vBor}(${vLsh}(_b,4),${vRsh}(_c,2)),0xFF) end`);
    L.push(`if _d then ${vDec}[#${vDec}+1]=${vBand}(${vBor}(${vLsh}(_c,6),_d),0xFF) end`);
    L.push(`end`);
  } else {
    const cnt = nn(2);
    L.push(`local ${cnt}=0`);
    L.push(`for ${b64Li}=1,#${vData},4 do`);
    L.push(`local _a,_b,_c,_d=${vLut}[${vSb}(${vData},${b64Li})],${vLut}[${vSb}(${vData},${b64Li}+1)],${vLut}[${vSb}(${vData},${b64Li}+2)],${vLut}[${vSb}(${vData},${b64Li}+3)]`);
    L.push(`${cnt}=${cnt}+1 ${vDec}[${cnt}]=${vBor}(${vLsh}(_a,2),${vRsh}(_b,4))`);
    L.push(`if _c then ${cnt}=${cnt}+1 ${vDec}[${cnt}]=${vBand}(${vBor}(${vLsh}(_b,4),${vRsh}(_c,2)),0xFF) end`);
    L.push(`if _d then ${cnt}=${cnt}+1 ${vDec}[${cnt}]=${vBand}(${vBor}(${vLsh}(_c,6),_d),0xFF) end`);
    L.push(`end`);
  }
  L.push(emitHoneypot());

  const rotLi = nn(2);

  const rotKv = nn(3);
  const rotBase = Math.floor(rng() * 200);
  const rotDelta = rotKey - rotBase;
  if (rng() > 0.5) {
    L.push(`local ${rotKv}=${rotBase} ${rotKv}=${rotKv}+${rotDelta}`);
  } else {
    const rotA = nn(2), rotB = nn(2);
    const a = Math.floor(rng() * 200) + 50, b = rotKey - a;
    L.push(`local ${rotA}=${a} local ${rotB}=${b < 0 ? '(0-' + (-b) + ')' : String(b)}`);
    L.push(`local ${rotKv}=${rotA}+${rotB}`);
  }
  L.push(`for ${rotLi}=1,#${vDec} do ${vDec}[${rotLi}]=${vBand}(${vDec}[${rotLi}]-${rotKv}+256,0xFF) end`);
  L.push(emitHoneypot());

  for (let k = 0; k < nKeys; k++) {
    const rkVar = nn(2), decLi = nn(2);

    const kBase = Math.floor(rng() * 100);
    const kDelta = xKeys[k] - kBase;
    if (rng() > 0.5) {
      L.push(`do local ${rkVar}=${kBase}+${kDelta}`);
    } else {
      const kMul = 2 + Math.floor(rng() * 5);
      const kSrc = Math.floor(xKeys[k] / kMul);
      const kRem = xKeys[k] - kSrc * kMul;
      L.push(`do local ${rkVar}=${kSrc}*${kMul}+${kRem}`);
    }
    L.push(`for ${decLi}=1,#${vDec} do ${vDec}[${decLi}]=${vBxor}(${vDec}[${decLi}],${rkVar}) ${rkVar}=${vBand}(${rkVar}+${xSteps[k]},0xFF) end`);
    L.push(`end`);
    if (rng() > 0.4) L.push(emitHoneypot());
  }

  L.push(emitHoneypot());
  const vSkip = nn(2);
  L.push(`local ${vSkip}=${vDec}[1]+1`);
  L.push(`local ${vOut}={}`);
  const sLi = nn(2);
  L.push(`for ${sLi}=${vSkip}+1,#${vDec} do ${vOut}[#${vOut}+1]=${vSc}(${vDec}[${sLi}]) end`);
  L.push(emitHoneypot());

  const execV = Math.floor(rng() * 3);
  if (execV === 0) {
    L.push(`return (${vLd}(${vTc}(${vOut})))()`);
  } else if (execV === 1) {
    const fn = nn(3);
    L.push(`local ${fn}=${vLd}(${vTc}(${vOut}))`);
    L.push(`return ${fn}()`);
  } else {
    const srcV = nn(3), fn = nn(3);
    L.push(`local ${srcV}=${vTc}(${vOut})`);
    L.push(`local ${fn}=${vLd}(${srcV})`);
    L.push(`return ${fn}()`);
  }

  return L.join("\n");
}

export function wrapStubVM(source: string): string {
  const srcBytes: number[] = [];
  for (let i = 0; i < source.length; i++) srcBytes.push(source.charCodeAt(i));

  const compressed = lzssCompress(srcBytes);
  const ratio = ((1 - compressed.length / srcBytes.length) * 100).toFixed(1);

  const stdAlpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const aa = stdAlpha.split('');
  for (let i = aa.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [aa[i], aa[j]] = [aa[j], aa[i]];
  }
  const shuffledAlpha = aa.join('');

  const encVariant = Math.floor(rng() * 4);
  const keyDerivVariant = Math.floor(rng() * 4);
  let stubKey = 0;
  for (let i = 0; i < shuffledAlpha.length; i++) {
    const b = shuffledAlpha.charCodeAt(i);
    if (keyDerivVariant === 0) stubKey = (stubKey ^ b) & 0xFF;
    else if (keyDerivVariant === 1) stubKey = (stubKey + b) & 0xFF;
    else if (keyDerivVariant === 2) stubKey = ((stubKey * 31 + b) & 0xFF) | 0;
    else stubKey = (i & 1) === 0 ? ((stubKey ^ b) & 0xFF) : ((stubKey + b) & 0xFF);
  }
  stubKey = stubKey || 1;
  const rollingStep = (Math.floor(rng() * 30) + 3) & 0xFF;
  const encrypted: number[] = [];
  let rk = stubKey;
  for (let i = 0; i < compressed.length; i++) {
    const b = compressed[i];
    if (encVariant === 0) encrypted.push((b ^ stubKey) & 0xFF);
    else if (encVariant === 1) encrypted.push((b + stubKey) & 0xFF);
    else if (encVariant === 2) encrypted.push((256 + b - stubKey) & 0xFF);
    else { encrypted.push((b ^ rk) & 0xFF); rk = (rk + rollingStep) & 0xFF; }
  }

  let encoded = "";
  for (let i = 0; i < encrypted.length; i += 3) {
    const b0 = encrypted[i], b1 = encrypted[i+1] ?? 0, b2 = encrypted[i+2] ?? 0;
    encoded += shuffledAlpha[(b0 >> 2) & 0x3F];
    encoded += shuffledAlpha[((b0 << 4) | (b1 >> 4)) & 0x3F];
    encoded += (i+1 < encrypted.length) ? shuffledAlpha[((b1 << 2) | (b2 >> 6)) & 0x3F] : "=";
    encoded += (i+2 < encrypted.length) ? shuffledAlpha[b2 & 0x3F] : "=";
  }

  const nFrags = 3 + Math.floor(rng() * 3);
  const fragSz = Math.ceil(encoded.length / nFrags);
  const frags: string[] = [];
  for (let i = 0; i < nFrags; i++) frags.push(encoded.slice(i * fragSz, (i+1) * fragSz));

  const expectedLen = srcBytes.length;


  const n = (len = 4) => randomName(len);
  const a_sc = n(), a_sb = n(), a_bx = n(), a_ba = n(), a_bo = n(), a_bl = n(), a_br = n();
  const a_tc = n(), a_ls = n(), a_d = n(), a_o = n(), a_t = n();
  const b32v = n(), efv = n(3), pvv = n(3);
  const a_lut = n(), a_abc = n(), a_ft = n(), a_s = n();
  const fragVars = frags.map(() => n());
  const fk1 = n(), fk2 = n(), fk3 = n(), fk4 = n(), fk5 = n();
  const cv = n(3);

  const bootVariant = [0, 2, 3][Math.floor(rng() * 3)];
  const combineVariant = Math.floor(rng() * 3);
  const shiftVariant = Math.floor(rng() * 2);

  const encStr = (s: string): string =>
    Array.from(s).map(c => { const v = c.charCodeAt(0); return rng() > 0.5 ? `\\${v.toString().padStart(3,'0')}` : `\\${v}`; }).join('');
  const encSC = (s: string): string =>
    Array.from(s).map(c => c.charCodeAt(0)).join(',');

  const L: string[] = [];

  if (bootVariant === 0) {

    L.push(`local ${a_sc}=("")[("${encStr('char')}")]`);
    L.push(`local ${a_sb}=("")[("${encStr('byte')}")]`);
  } else if (bootVariant === 2) {

    const pf1 = n(3), pf2 = n(3);
    L.push(`local ${pf1},${a_sc}=pcall(function() return ("")[("${encStr('char')}")]end)`);
    L.push(`local ${pf2},${a_sb}=pcall(function() return ("")[("${encStr('byte')}")]end)`);
  } else {

    const tv = n(3);
    L.push(`local ${tv}={"\\0"}`);
    L.push(`local ${a_sc}=${tv}[1][("${encStr('char')}")]`);
    L.push(`local ${a_sb}=${tv}[1][("${encStr('byte')}")]`);
  }

  L.push(`local ${pvv},${efv}=pcall(getfenv,0)`);
  L.push(`if not ${pvv} then ${efv}=_G end`);

  L.push(`local ${b32v}=${efv}[${a_sc}(${encSC('bit32')})]`);
  const b32Methods: [string, string][] = [
    [a_bx, 'bxor'], [a_ba, 'band'], [a_bo, 'bor'], [a_bl, 'lshift'], [a_br, 'rshift']
  ];
  for (let i = b32Methods.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [b32Methods[i], b32Methods[j]] = [b32Methods[j], b32Methods[i]];
  }
  for (const [v, name] of b32Methods) L.push(`local ${v}=${b32v}[${a_sc}(${encSC(name)})]`);
  L.push(`local ${a_tc}=${efv}[${a_sc}(${encSC('table')})][${a_sc}(${encSC('concat')})]`);
  L.push(`local ${a_ls}=${efv}[${a_sc}(${encSC('loadstring')})]or ${efv}[${a_sc}(${encSC('load')})]`);

  const sigVar = n(3);
  const tsVar = n(3);
  L.push(`local ${tsVar}=${efv}[${a_sc}(${encSC('tostring')})]`);
  L.push(`local ${sigVar}=${tsVar}(${a_ls})`);

  const safeBaitChars = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ!#$%&()*+,-./:;<=>?@[]^_`{|}~';
  const fakeBait = Array.from({length: 48}, () => safeBaitChars[Math.floor(rng() * safeBaitChars.length)]).join('');
  const fakeCheck1 = Math.floor(rng() * 0xFFFFFF);
  L.push(`local ${fk1}="${fakeBait}"`);
  L.push(`local ${fk2}={}`);
  L.push(`for _i=1,#${fk1} do ${fk2}[_i]=${a_bx}(${a_sb}(${fk1},_i),${a_ba}(_i,0xFF)) end`);
  L.push(`local ${fk3}=0`);
  L.push(`for _i=1,#${fk2} do ${fk3}=${fk3}+${fk2}[_i] end`);
  L.push(`if ${fk3}==0x${fakeCheck1.toString(16)} then error("${seededMsg()}",0) end`);

  const declOrder = Array.from({length: nFrags}, (_, i) => i);
  for (let i = declOrder.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [declOrder[i], declOrder[j]] = [declOrder[j], declOrder[i]];
  }
  for (const idx of declOrder) {
    L.push(`local ${fragVars[idx]}="${frags[idx]}"`);
  }

  const fakeCheck2 = Math.floor(rng() * 0xFFFFFF);
  L.push(`local ${fk4}=0`);
  L.push(`for _i=1,#${fragVars[0]} do ${fk4}=${a_bx}(${fk4},${a_sb}(${fragVars[0]},_i)) end`);
  L.push(`if ${fk4}==0x${fakeCheck2.toString(16)} then error("${seededMsg()}",0) end`);

  L.push(`local ${a_s}=${fragVars.join('..')}`);

  const alphaXorKey = 1 + Math.floor(rng() * 254);
  const nAlphaPieces = 3 + Math.floor(rng() * 3);
  const alphaPieceSize = Math.ceil(64 / nAlphaPieces);
  const alphaPieceVars: string[] = [];

  const alphaOrder = Array.from({length: nAlphaPieces}, (_, i) => i);
  for (let i = alphaOrder.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [alphaOrder[i], alphaOrder[j]] = [alphaOrder[j], alphaOrder[i]];
  }
  for (let p = 0; p < nAlphaPieces; p++) alphaPieceVars.push(n());
  for (const p of alphaOrder) {
    const piece = shuffledAlpha.slice(p * alphaPieceSize, (p + 1) * alphaPieceSize);
    const encrypted = Array.from(piece).map(c => (c.charCodeAt(0) ^ alphaXorKey) & 0xFF);
    L.push(`local ${alphaPieceVars[p]}={${encrypted.join(',')}}`);
  }

  L.push(`local ${a_abc}=""`);
  for (let p = 0; p < nAlphaPieces; p++) {
    L.push(`for _i=1,#${alphaPieceVars[p]} do ${a_abc}=${a_abc}..${a_sc}(${a_bx}(${alphaPieceVars[p]}[_i],${alphaXorKey})) end`);
  }

  L.push(`local ${a_lut}={}`);
  L.push(`for _i=1,#${a_abc} do ${a_lut}[${a_sb}(${a_abc},_i)]=_i-1 end`);

  L.push(`local ${a_d}={}`);

  const kv = n(3);
  const keyTableVar = n(3);
  const keyTableLen = 8 + Math.floor(rng() * 8);
  const keyTableBytes: number[] = [];
  let xorAcc = 0;
  for (let i = 0; i < keyTableLen - 1; i++) {
    const b = Math.floor(rng() * 256);
    keyTableBytes.push(b);
    xorAcc = (xorAcc ^ b) & 0xFF;
  }
  keyTableBytes.push((xorAcc ^ stubKey) & 0xFF);
  L.push(`local ${keyTableVar}={${keyTableBytes.join(',')}}`);
  L.push(`local ${kv}=0 for _i=1,#${keyTableVar} do ${kv}=${a_bx}(${kv},${keyTableVar}[_i]) end`);
  L.push(`${kv}=${a_ba}(${kv},0xFF)`);
  L.push(`if ${kv}==0 then ${kv}=1 end`);
  if (encVariant === 3) {
    L.push(`local _dk=${kv}`);
    L.push(`local _ds=${rollingStep}`);
  }

  L.push(`for _i=1,#${a_s},4 do`);
  L.push(`local _a,_b2,_c,_e=${a_sb}(${a_s},_i,_i+3)`);
  L.push(`_a=${a_lut}[_a]or 0`);
  L.push(`_b2=${a_lut}[_b2]or 0`);
  L.push(`_c=${a_lut}[_c]or 0`);
  L.push(`_e=${a_lut}[_e]or 0`);

  const shl = (x: string, amt: number): string =>
    shiftVariant === 0 ? `${a_bl}(${x},${amt})` : `(${x}*${1 << amt})`;
  const combine = (x: string, y: string): string => {
    if (combineVariant === 0) return `${a_bo}(${x},${y})`;
    if (combineVariant === 1) return `(${x}+${y})`;
    return `${a_bx}(${x},${y})`;
  };
  const b1 = `${a_ba}(${combine(shl('_a',2),`${a_br}(_b2,4)`)},0xFF)`;
  const b2 = `${a_ba}(${combine(shl('_b2',4),`${a_br}(_c,2)`)},0xFF)`;
  const b3 = `${a_ba}(${combine(shl('_c',6),'_e')},0xFF)`;

  const dk = (expr: string): string => {
    if (encVariant === 0) return `${a_bx}(${expr},${kv})`;
    if (encVariant === 1) return `${a_ba}((${expr}-${kv}+256),0xFF)`;
    if (encVariant === 2) return `${a_ba}((${expr}+${kv}),0xFF)`;
    return `${a_bx}(${expr},_dk)`;
  };

  if (encVariant === 3) {

    L.push(`${a_d}[#${a_d}+1]=${dk(b1)} _dk=${a_ba}((_dk+_ds),0xFF)`);
    L.push(`if ${a_sb}(${a_s},_i+2)~=61 then ${a_d}[#${a_d}+1]=${dk(b2)} _dk=${a_ba}((_dk+_ds),0xFF) end`);
    L.push(`if ${a_sb}(${a_s},_i+3)~=61 then ${a_d}[#${a_d}+1]=${dk(b3)} _dk=${a_ba}((_dk+_ds),0xFF) end`);
  } else {
    L.push(`${a_d}[#${a_d}+1]=${dk(b1)}`);
    L.push(`if ${a_sb}(${a_s},_i+2)~=61 then ${a_d}[#${a_d}+1]=${dk(b2)} end`);
    L.push(`if ${a_sb}(${a_s},_i+3)~=61 then ${a_d}[#${a_d}+1]=${dk(b3)} end`);
  }
  L.push(`end`);

  const lzssVariant = Math.floor(rng() * 3);
  const encVariant2 = Math.floor(rng() * 3);
  const useCounter = rng() > 0.5;

  const _lp = n(3), _lf = n(3), _lb = n(2), _lm = n(2), _lc = n(3);
  const _lv = n(3), _loff = n(2), _lln = n(2), _lj = n(2), _lsz = n(2);

  L.push(`local ${a_o}={}`);
  L.push(`local ${_lp}=1`);
  if (useCounter) L.push(`local ${_lc}=0`);

  L.push(`while ${_lp}<=#${a_d} do`);
  L.push(`local ${_lf}=${a_d}[${_lp}]`);
  L.push(`${_lp}=${_lp}+1`);

  if (lzssVariant === 0) {
    L.push(`for ${_lb}=0,7 do`);
  } else if (lzssVariant === 1) {
    L.push(`local ${_lb}=0`);
    L.push(`local ${_lm}=1`);
    L.push(`while ${_lb}<8 do`);
  } else {
    L.push(`local ${_lb}=0`);
    L.push(`repeat`);
  }

  L.push(`if ${_lp}>#${a_d} then break end`);

  if (lzssVariant === 1) {

    L.push(`if ${a_ba}(${_lf},${_lm})~=0 then`);
  } else if (rng() > 0.5) {

    L.push(`if ${a_ba}(${_lf},${a_bl}(1,${_lb}))~=0 then`);
  } else {

    L.push(`if ${a_ba}(${a_br}(${_lf},${_lb}),1)==1 then`);
  }

  if (useCounter) {
    L.push(`${_lc}=${_lc}+1`);
    L.push(`${a_o}[${_lc}]=${a_d}[${_lp}]`);
  } else {
    L.push(`${a_o}[#${a_o}+1]=${a_d}[${_lp}]`);
  }
  L.push(`${_lp}=${_lp}+1`);
  L.push(`else`);

  if (encVariant2 === 0) {
    L.push(`local ${_lv}=${a_d}[${_lp}]*256+${a_d}[${_lp}+1]`);
  } else if (encVariant2 === 1) {
    L.push(`local ${_lv}=${a_bo}(${a_bl}(${a_d}[${_lp}],8),${a_d}[${_lp}+1])`);
  } else {
    L.push(`local ${_lv}=${a_bl}(${a_d}[${_lp}],8)+${a_d}[${_lp}+1]`);
  }
  L.push(`${_lp}=${_lp}+2`);
  L.push(`local ${_loff}=${a_br}(${_lv},4)+1`);
  L.push(`local ${_lln}=${a_ba}(${_lv},0xF)+3`);

  if (useCounter) {
    const _lbase = n(2);
    L.push(`local ${_lbase}=${_lc}`);
    L.push(`for ${_lj}=1,${_lln} do ${_lc}=${_lc}+1;${a_o}[${_lc}]=${a_o}[${_lbase}-${_loff}+${_lj}] end`);
  } else {
    L.push(`local ${_lsz}=#${a_o}`);
    L.push(`for ${_lj}=1,${_lln} do ${a_o}[#${a_o}+1]=${a_o}[${_lsz}-${_loff}+${_lj}] end`);
  }

  L.push(`end`);

  if (lzssVariant === 0) {
    L.push(`end end`);
  } else if (lzssVariant === 1) {
    L.push(`${_lm}=${_lm}*2`);
    L.push(`${_lb}=${_lb}+1`);
    L.push(`end end`);
  } else {
    L.push(`${_lb}=${_lb}+1`);
    L.push(`until ${_lb}>=8`);
    L.push(`end`);
  }

  const fakeCheck3 = Math.floor(rng() * 0x7FFFFFFF);
  L.push(`if #${a_o}~=${expectedLen} then error("${seededMsg()}",0) end`);

  const ahOk = n(3);
  const ahDet = n(3);
  L.push(`local ${ahDet}=0`);

  L.push(`do local ${ahOk}=pcall(function() if ${tsVar}(${a_ls})~=${sigVar} then ${ahDet}=${ahDet}+1 end end) end`);

  const testVal = Math.floor(rng() * 900) + 100;
  const testCode = `return ${testVal}`;
  const testCodeEnc = Array.from(testCode).map(c => c.charCodeAt(0)).join(',');
  L.push(`do local ${ahOk}=pcall(function() local _f=${a_ls}(${a_sc}(${testCodeEnc}));if not _f or _f()~=${testVal} then ${ahDet}=${ahDet}+1 end end) end`);

  L.push(`if ${ahDet}>1 then error("${seededMsg()}",0) end`);

  L.push(`local ${a_t}={}`);
  L.push(`for _i=1,#${a_o} do ${a_t}[_i]=${a_sc}(${a_o}[_i]) end`);
  L.push(`return ${a_ls}(${a_tc}(${a_t}))()`);

  return L.join(' ');
}
