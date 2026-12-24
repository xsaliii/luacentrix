# M2 - Dispatch Core

File: `Centrix-Obfuscator/src/vm/vm2/generator.ts`
Bench: raymarcher fixture, luau-web WASM Luau, native median ~51.7 ms.

## Changes

1. `rk()` helper inlined into every handler as a Luau if-expression - one function call per operand removed.
2. `nnum[pid]` hoisted out of the dispatch loop - four table operations per instruction reduced to two.
`nnum[pid]` lookup per instruction replaced with a local.
3. Block-key decode: `math.floor((ip-1)/64)` replaced with integer division `//`.
4. Integrity check: `ip % 1024 < 4` modulo per instruction replaced with a countdown counter. Same check cadence, seeded interval (`64 * (8 + rng.int(8))`), no hot-path modulo.
5. Hot-op inlining list is now derived from the actual bytecode (loop-weighted opcode frequency, seeded count) instead of the hardcoded `ADD, MUL, MOVE`.
6. Superblock coverage extended from 14 to 18 fusable opcodes: `GETUPVAL`, `SETUPVAL`, `GETGLOBAL`, `SETGLOBAL` added, with matching fused emitters.

## Measurements

| Configuration | Median | Ratio |
|---|---:|---:|
| Native | 51.7 ms | 1.00x |
| VM before M2 | 2131 ms | 41.3x |
| VM after M2 | 1521 ms | 29.4x |
| arith-hot native | 32.0 ms | 1.00x |
| arith-hot VM after M2 | 101.3 ms | 3.17x |

Correctness: byte-identical stdout in every run; 100/100 tests pass (`npm run test:ci`).

## Ablation finding

Inline-clause count is not the bottleneck:

| Inline ops | Median |
|---:|---:|
| 3 | 1749 ms |
| 12 | 1818 ms |
| 24 | 1863 ms |
| 40 | 1858 ms |

More inlined clauses make the dispatch chain longer without reducing total cost. The table dispatch call costs about the same as the chain comparisons it replaces.

## Gate status

Gate was >=2x. Delivered 1.40x. Not met.

The data points to the remaining cost: not dispatch, but per-instruction interpreter work outside superblocks. arith-hot at 3.17x shows straight-line arithmetic is already cheap; the raymarcher's cost is control flow, calls, table access and closures, which break superblock runs.

## Next levers, in order

1. Fuse the `TEST/EQ/LT/LE > JMP` pair into one branch terminator - removes one dispatch on every compare-branch.
2. Extend superblocks across fixed-arity `CALL` - requires exact register read/write sets in `fusedRegisters`.
3. Semantic superinstructions (`DOT3`, `SDF_DOT_R`, `LOADK_IDX`) - M4 pulled forward, since M2 data shows block coverage is the lever.
