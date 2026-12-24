# LuaCentrix Protection Scorecard

This scorecard maps protection claims to evidence. Scores are engineering estimates, not security guarantees.

## Evidence Commands

- `npm run lint`
- `npm test`
- `npx tsx --test src/lib/semantic-diff.test.ts src/lib/differential-matrix.test.ts src/lib/fuzz-smoke.test.ts src/lib/size-budget.test.ts`
- `npx tsx --test Centrix-Obfuscator/tests/number-encoder.test.ts Centrix-Obfuscator/tests/dead-code.test.ts Centrix-Obfuscator/tests/patch-resistance.test.ts`

## Categories

| Category | Target | Evidence | Limits |
|---|---:|---|---|
| Correctness & Validation | 85+ | Luau syntax validation, decoded payload verification, differential semantic tests (low/medium/max, stack levels), fuzz smoke, edge cases | Not a formal proof; corpus can be expanded |
| Stack VM | 85+ | Bytecode VM, seeded handler/layout variants, integrity checks, semantic/parity smoke tests | Client-side VM; patchable by determined attacker |
| Register VM | 85+ | Register VM/fusion/bootstrap path, differential tests on protected profiles | Complexity increases audit burden; needs continued parity evidence |
| AST / Source Transforms | 85+ | Seeded string/number encoding, control-flow scramble, CFF, dead code, renaming, semantic tests | Some transforms limited to safe patterns; not all Luau forms flattened |
| Anti-Tamper / Anti-Analysis | 85+ | Seeded checks, anti-sandbox heuristics, bootstrap integrity, patch-resistance smoke | Heuristic deterrence only; no guarantee against patching/emulation |
| Engineering & Maintainability | 85+ | Modularized VM state/util modules, typed interfaces, lint/tests | Further decomposition of VM generators required |
| Performance / Size Discipline | 85+ | Size budget tests, bench script, profile-aware limits | Timing varies by runtime/environment; budgets are guardrails |
| Security Claim Discipline | 85+ | Heuristic labels, disclaimers, claim-to-evidence mapping | No output is guaranteed unrecoverable |

## Threat Model

- **Protects against**: casual reading, simple static scraping, low-effort script theft.
- **Raises cost for**: static analysis, constant extraction, control-flow reading, naive patching.
- **Does not guarantee against**: determined reverse engineering, runtime hooking, memory dumping, emulator/sandbox patching, authorized-client key extraction, or offline VM lifting in an attacker-controlled runtime.
- **Client-side limit**: any artifact delivered to a client for execution contains the data and logic needed to execute it. Protection is cost-raising, not unrecoverable. Keep true secrets server-side.

## Heuristic pattern score vs encoded evidence

`bench/scorecard.ts` awards pattern points for readable constructs (literal `pcall(`, named accumulators, numeric tables). Current artifacts deliberately encode those constructs (decoded `_G` global lookups, randomized accumulator/probe names, string-encoded bytecode/BK tables), so the legacy heuristic total reads lower than the underlying protection. The scorecard output therefore also prints an `encoded_evidence` line (wrapper presence, encoded host-global count, long encoded strings, line count) and a note separating the two measures. Tamper/leak behavior is evidenced by tests (`engine-executor.test.ts`, patch-resistance suite), not by pattern presence.

## Current hardening status

- Protected VM2 builds do not emit plaintext hybrid-lifted `_hf*` function bodies and do not emit superblock closure tables (`local _sbT=`).
- VM2 fold/const-pool key constants are seed-derived per build (no fixed 40503/97 report pattern).
- Tamper checks remain client-side; they are fail-closed for tested patch cases but are not cryptographic authenticity.
- Static deobfuscation-resistance regression tests cover the report's high-leverage leak patterns and tampered-digest failure.

## Runtime Notes

- Obfuscation adds runtime overhead. Measure in the target executor.
- Anti-sandbox checks are heuristic and may need profile/runtime tuning.
- Generated scripts should be validated in the target runtime before shipping.
- Error semantics: `error(msg, 0)` messages are preserved exactly (tested). Levels ≥1 embed a location prefix that reflects VM/native dispatch frames rather than source frames, so prefix text and `debug.traceback` depth differ from unobfuscated execution; message payloads after the prefix are unchanged.
- Dynamic code: `loadstring` calls in user code still execute at runtime (the loaded chunk itself is not obfuscated — it was never part of the static source). Interpolated strings (`backticks`) are rejected at transform time with a clear error instead of being miscompiled.
