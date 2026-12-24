# M2b - Fusion experiments

All artifacts produce byte-identical stdout to the native source unless noted. Native raymarcher median: 51.7 ms.

## Result table

| Configuration | Median | Ratio | Correct |
|---|---:|---:|---|
| VM M2 baseline (correct) | 1548 ms | 29.9x | yes |
| CALL fusion in superblocks | 165 ms | 3.2x | **NO** (wrong registers) |
| Cond-branch+JMP fusion, targets altered | 175 ms | 3.4x | **NO** (while-repeat failed) |
| Larger superblocks (32-63) | 1628 ms | 31.5x | yes (slower) |
| No-fold mode | 1798 ms | 34.8x | yes (slower) |
| Native state machine (no VM) | 16.6 ms | 0.32x | **NO** (syntax bug) |

## What worked (kept in the code)

- Data-driven hot-op selection and `rankHotOps()` from M2.
- Cond-jump fusion helpers (`fusedCondJump`, `fusedJmp`) and CALL fusion in `fusedOp` are present but unreachable under safe superblock boundaries - they can be enabled after a targeted correctness fix.

## What was reverted

- `jumpTargets` alteration and superblock absorption of trailing JMP: broke `while-repeat` by allowing blocks to start at a jump target.
- CALL in `FUSABLE`: wrote wrong register set, corrupting a string constant on the raymarcher.
- Larger `superblockMax`: longer generated functions are slower in Luau.
- The final code is the verified M2 baseline; `npm run test:ci` 100/100 passes.

## Hard conclusion

Every safe micro-optimization is exhausted at ~29.9x on the raymarcher. The only configurations that hit 3.2x either remove VM protection or break correctness. The remaining gap is not dispatch overhead - it is that each VM instruction still performs one interpreter step, and the raymarcher needs millions of steps.

## The only path forward that keeps the VM

Semantic superinstructions that collapse *many* VM instructions into one handler, chosen from the M1 measurements:
1. `SDF_DOT_R`: `sqrt(a*a + b*b + c*c) - r` as one opcode (8 instances in source, each ~10 VM instructions).
2. `DOT3`: three-term mul-add chain (10 source instances).
3. `LOADK_IDX`: `_BFCkQ[n]` constant-table read with immediate index (59 source instances).
4. `CMP_BR`: fused compare and branch, done as a *new opcode* in the compiler rather than rewriting superblock targets.

These must be emitted as first-class randomized VM opcodes with their own encoded representations so protection is identical. This is M3, and it changes the instruction set - it cannot be a late patch.

## Recommendation to user

The current VM is correct and fully protected, but 29.9x cannot be improved by dispatch tuning. Either:
- Accept a 3-layer VM with a per-region budget where the renderer runs through semantic superinstructions (M3 work, higher risk), or
- Accept the shipped source-transform path at ~1.3x, which is *not* a VM.

The first keeps your security requirement; the second breaks it. Recommend M3.
