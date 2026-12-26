# Changelog

## Performance & Constant Protection
- Cached frozen per-prototype opcode decoder tables so repeated VM calls no longer rebuild the dispatch map, and reused lazily allocated per-call register-support tables.
- Cached decoded environment-probe names inside the probe closure, removing repeated string-decoder work without changing probe frequency, coverage, or check cadence.
- Added seed-derived ciphertext feedback to constant-pool decoding so one altered token propagates before the existing integrity checks run.
- Prevented constant-cache eviction from clearing a table-backed constant source when encoding falls back from the packed pool format, which caused seed-dependent integrity failures under shuffle and fold.
- Widened the arithmetic pool format for large constant tokens and removed the silent non-debug table fallback, so large pools stay encoded, shared, evictable, and subject to the same pool checks. Added seed regressions for seeds 1234, 4242, and 9999 and verified an 80-seed sweep.
- Under the `max` profile with seed 4242, median protected runtime fell from 3,151 ms to 2,059 ms on the Prometheus benchmark and from 2,461 ms to 819 ms on the ray-marching fixture before the wide-pool change. Output grew by less than 2%.

## Security & Polymorphism
- Replaced hardcoded `bxor` helper parameter and local variable names with seed-randomized identifiers (`makeBxorExpr` / `makeBxorFallback`) in `Centrix-Obfuscator/src/vm/vm2/generator.ts`, eliminating static helper signatures across builds.

## Performance & VM Dispatch
- Tuned hot-opcode dispatch threshold (`hotCount`) in `Centrix-Obfuscator/src/vm/vm2/generator.ts` to reduce worst-case branch depth for cold opcodes entering the binary-search dispatch tree.
- Calibrated runtime integrity check cadence (`checkScale`) in `src/lib/engine-core.ts` to reduce tight-loop overhead while preserving all anti-tamper, anti-hook, and leak-resistance protections.
