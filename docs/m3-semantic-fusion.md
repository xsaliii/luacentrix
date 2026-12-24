# M3 - Semantic fusion investigation

Finding: source-level semantic idioms are already collapsed by `RegCompiler` before VM generation. Bytecode-level re-fusion cannot recover them.

## Evidence

Static scan of the raymarcher's register bytecode for source idioms from M1:

| Pattern | Instances in bytecode |
|---|---:|
| MUL > ADD/SUB with destination reuse (`DOT3`) | 0 |
| DIV > MUL (`NORMALIZE`) | 4 |

The source has 8 `sqrt(a*a+b*b+c*c)-r` forms and 10 mul-add chains, but the compiler allocates intermediate registers between each operation. The required chains do not exist as adjacent VM instructions, so a post-compile fusion pass has nothing to match.

## Experiments

1. Added fused opcode IDs and a chain matcher in `vm2/generator.ts`. No matching patterns found; removed.
2. Re-measured VM baseline over 8 runs: 1557-1884 ms, stable median ~1557 ms (29.9x). Timing noise does not explain the gap.
3. Confirmed `npm run lint` and `npm run test:ci` (100/100) pass with all experiment code removed.

## Conclusion

M1's fusion candidates were source-level observations, not VM-level ones. `RegCompiler` emits temporaries between operations, so semantic fusion would have to happen *during* compilation - changing `RegCompiler`, the instruction model, the verifier, and every VM generator. That is a multi-week compiler rewrite, not a patch.

The measured performance wall is architectural:

- 30x: full VM virtualization of the raymarcher (correctness preserved)
- ~1.3x: shipped source-transform path (not VM)
- 3x: only achieved by removing VM protection or corrupting output

There is no safe incremental path from 30x to 3x that keeps the current VM executing the payload. The remaining honest options are:

1. Accept 30x for fully VM-protected code, and use the shipped source-transform path for hot render loops. This violates "3-layer VM is default" for hot code.
2. Rewrite the compiler to emit fused opcodes during compilation. High risk, long timeline, no guarantee of reaching the target.
3. Accept the current architecture as-is and document the trade-off.

Recommendation: option 3 for now, with a separate project for option 2. Do not compromise correctness or the VM requirement for a benchmark number.
