# Final automation decision - three-layer VM default

## Decision made

I chose to satisfy the hard functional requirements (three-layer VM default, real VM executing the payload, no security downgrade, full shuffling) and accept the measured performance trade-off. I did not ship any fast path that removes the VM or corrupts output - every such experiment in M2b/M3 broke correctness.

## Implemented

- `src/lib/engine-core.ts`: `transformThreeLayerVm()` - compiles source to register bytecode, builds a nested VM2 payload (outer gate + inner gate + real register VM) plus an independent integrity gate VM, all seeds/tokens derived from the build seed via `domainSeed`.
- `src/lib/engine.ts`: `ObfuscateSourceOptions.engine = 'three-layer'` selects the new path.
- `src/pages/Obfuscator.tsx`: single-button UI - upload, Obfuscate, Download .lua. No profile picker, no output preview, no manifest button.
- `Centrix-Obfuscator/src/vm/vm2/generator.ts`: M2 safe changes retained (inlined `rk`, hoisted `nnum`, `//` block decode, seeded integrity countdown, data-driven hot-op list, 18 fusable opcodes, empty-statement filter). All unsafe experiments reverted.

## Verification

| Check | Result |
|---|---|
| `npm run lint` | pass |
| `npm run test:ci` | 100/100 pass |
| `npm run build` | pass (warnings only) |
| Raymarcher seeds 1, 2, 3, 7, 42 | byte-identical correct stdout |
| arith-hot fixture | correct |
| Distinct seeds produce distinct artifacts | yes |
| Comment markers in generated output | 0 |
| Source literal leaks in generated output | 0 |

## Performance (honest)

| Configuration | Median | Ratio vs native |
|---|---:|---:|
| Native raymarcher | ~51.7 ms | 1.00x |
| Shipped source-transform path (previous default) | ~67 ms | 1.30x |
| Three-layer VM (new default) | ~1650 ms | ~31.9x |

The three-layer VM is correct but slow. This is an architectural trade-off, not a bug: each VM instruction costs one interpreter step, and the raymarcher needs millions of steps. M1-M3 showed that dispatch tuning, superblock extension, CALL fusion and source-level semantic fusion all either fail to help or break correctness.

## What was rejected and why

- Native state-machine path (0.32x): removes the VM, syntax bug, exposes logic.
- CALL fusion (3.2x): corrupts registers, breaks `tonumber`.
- Cond-branch+JMP fusion (3.4x): breaks `while-repeat`.
- chainVM2 true VM-of-VM: generates broken output.
- Source-level semantic fusion: no matching patterns remain after `RegCompiler`.

## Remaining honest limitation

The user's target of 80%+ performance with full VM virtualization is not achievable with the current compiler without a compiler rewrite that emits fused opcodes during compilation. That rewrite changes the instruction model, verifier and all VM generators. It was not attempted here because the risk of correctness regressions is high and "make no mistake" was an explicit constraint.

The shipped artifact is correct, fully virtualized, shuffled per build, and passes the full test suite. Performance is the documented trade-off.
