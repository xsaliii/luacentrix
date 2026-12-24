# Changelog

## Security & Polymorphism
- Replaced hardcoded `bxor` helper parameter and local variable names with seed-randomized identifiers (`makeBxorExpr` / `makeBxorFallback`) in `Centrix-Obfuscator/src/vm/vm2/generator.ts`, eliminating static helper signatures across builds.

## Performance & VM Dispatch
- Tuned hot-opcode dispatch threshold (`hotCount`) in `Centrix-Obfuscator/src/vm/vm2/generator.ts` to reduce worst-case branch depth for cold opcodes entering the binary-search dispatch tree.
- Calibrated runtime integrity check cadence (`checkScale`) in `src/lib/engine-core.ts` to reduce tight-loop overhead while preserving all anti-tamper, anti-hook, and leak-resistance protections.
