# Phase 0 - Planning and Measurement

Input fixture: `C:\Users\jilav\Downloads\luable-example-jk3lhgotyhep.lua` (14,347 bytes, SHA256 49D78C33...)
Runtime harness: `bench/_runner.ts` (luau-web 1.5.1, WASM Luau)
Date: 2026-12-09

## 0.1 Workload characterization

Static pattern counts (whole file):

| Pattern | Count |
|---|---:|
| `sqrt(x*x + y*y + z*z)` SDF form | 8 |
| `sqrt` calls total | 9 |
| Constant-table index `_BFCkQ[n]` | 59 |
| `if x > threshold` branches | 2 |
| Mul-add chains (`a*b + c*d`) | 10 |
| Compound assignments | 11 |
| Numeric for loops | 2 |
| Method calls | 3 |

The file has two regions: a one-shot Luau feature benchmark and a 72x32 ASCII raymarcher with up to 48 march steps per ray. The raymarcher dominates runtime. A per-line dynamic profile is still pending.

## 0.2 Baseline capture

10 runs, native source, same harness:

```
runs:   48.909, 44.621, 51.151, 52.035, 46.327, 45.484, 40.764, 62.937, 56.334, 60.086
median: 48.909 ms
p95:    60.086 ms
min:    40.764 ms
max:    62.937 ms
```

Output is deterministic across all runs: stdout SHA256 prefix `0BD97EE4E803FF6E`.

Note: the stated 300 ms expectation was not reproduced in this harness. All targets are therefore tracked as ratios, not absolute milliseconds. Target ceiling: 1.33x.

## 0.3 Attacker model

| Capability | Countermeasure |
|---|---|
| Static reading | Identifier scrambling, encoded bytecode, segmented constant vault |
| Hook-based dumper | No single decode point, per-function keys, decode-and-wipe per block |
| Emulator/instrumentation | State invariants checked at block boundaries, results folded into integrity state |
| Patcher | Fail-closed poisoned state, mutual Main VM / Integrity VM dependency |
| Memory scraper | Short-lived decoded data, indirect constant handles |

## 0.4 Reference comparison

Pending. No Luable-generated artifact exists for this exact fixture. Existing Luable samples in the workspace were produced from different sources and cannot be compared directly.

## 0.5 Current engine status on the fixture

All runs produce the correct output (`0BD97EE4E803FF6E`).

| Engine | Profile | Seed | Artifact bytes | Median ms | Ratio vs native |
|---|---|---|---:|---:|---:|
| native | - | - | 14,347 | 48.9 | 1.00x |
| shipped | medium | 1 | 38,739 | 64.3 | 1.32x |
| vm2 (register VM) | medium | 1 | 70,054 | 2142.2 | 43.8x |
| vm2-fast | medium | 1 | 98,610 | 2269.2 | 46.4x |

Interpretation: the shipped path meets the 1.33x target but does not execute the full payload inside the register VM. The register VM does virtualize the payload and preserves semantics, but its dispatch cost is 44x on this arithmetic-heavy workload. The performance engine is the gap between those two rows.

## 0.6 Fusion candidate mining

Ranked by frequency x cost, from static counts and the 44x VM slowdown:

| Rank | Candidate | Fuses |
|---|---|---|
| 1 | `SDF_DOT_R` | `sqrt(a*a+b*b+c*c) - r` into one opcode |
| 2 | `DOT3` | three-term mul-add chain |
| 3 | `LOADK_IDX` | constant-table read with immediate index |
| 4 | `CMP_BR` | compare + conditional branch |
| 5 | `MINMAX` | min/max chains in raymarch loop controls |
| 6 | `TFORLOOP_FAST` | generic iteration in the feature-test region |

## 0.7 Per-region protection budget

| Region | Functions | Profile | Perf budget |
|---|---|---|---|
| Render hot path | `MRMxI`, `Fh4zh`, `XOLo27f`, `vxJ3`, `n914cpNy` | Fused VM, full encoding | <= 1.5x |
| Setup | feature benchmark, parameter init | Standard register VM | <= 2.0x |
| Global | integrity and dispatch | Amortized checks | <= 3% total |

## 0.8 Security regression corpus

Designed, not yet built. Mutations per artifact: byte flip in bytecode segment, constant-pool swap, dispatch-table patch, metadata edit, register-map corruption. Gate: 100% detection.

## 0.9 Differential matrix design

Existing `bench/luable.ts` harness: fixtures x profiles x seeds x runs, comparing stdout and timing against native. Extend fixtures with the raymarcher and add O2 (`vm2`) and fused engines to the matrix.

## Risk register

| Risk | Impact | Mitigation |
|---|---|---|
| Yield/coroutine semantics through VM | Correctness | Dedicated tests before Phase 2 exit |
| Metamethod bridging (VM table vs native table) | Correctness | Native bridge contract tests |
| GC pressure in dispatch loop | Performance | Pre-allocated state, allocation budget test |
| Executor differences (WASM vs Roblox) | Timing validity | Ratios only, re-baseline in target executor |
| Fusion changes instruction set late | Rework | Fusion is Phase 3 alongside the VM, not after |

## Constraints carried into implementation

- No comments in generated code.
- One VM core at all hardening levels; layers are configuration.
- Integrity checks are amortized, never removed.
