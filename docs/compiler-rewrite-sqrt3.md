# Compiler rewrite - SQRT3 semantic opcode

Implemented a first-class fused VM opcode `SQRT3` that collapses the six-instruction sequence `MUL,MUL,ADD,MUL,ADD,CALL` (`sqrt(x*x+y*y+z*z)`) into one randomized VM opcode.

## Implementation

- `Centrix-Obfuscator/src/vm/vm2/generator.ts`: new synthetic opcode `SQRT3`, `findSqrt3Sites()` pattern matcher, `fuseBytecode()` with jump-displacement remapping, handlers in both the normal dispatch path (`emitOp`) and superblocks (`fusedOp`), register tracking in `fusedRegisters`, and `FUSABLE` membership.
- Safety checks: requires exact operand structure, distinct input/temp registers, register indices < 512, and an immediately preceding `GETUPVAL` that loads the callee.
- Operand packing: `A = dest`, `B = x`, `C = y*512 + z`.

## Bugs found and fixed during implementation

1. Pattern matched CALL's B field as a register instead of an argument count - 0 sites fused.
2. Result-register off-by-one in the superblock emitter.
3. `fuseBytecode` skipped only the first instruction of each six-instruction site, leaving five original instructions in the stream - corrupted output. Fixed by skipping the whole site and emitting one fused word.
4. Missing callee-load check allowed false positives where the function register was nil.

Each fix was validated with a minimal repro (`bench/.out/mini3.lua`) before re-testing the full fixture.

## Result

| Configuration | Median | Ratio |
|---|---:|---:|
| VM before fusion | 1548 ms | 29.9x |
| VM with SQRT3 fusion | 1515 ms | 29.3x |
| Native | 51.7 ms | 1.00x |

8 sites fused across the raymarcher. Correct output, lint pass, 100/100 tests pass, three-layer default path still correct.

Only ~2% faster. The reason is decisive: those six instructions were already executing inside a single superblock dispatch. Removing instructions *within* a superblock saves a few local arithmetic statements, not a dispatch. The compiler rewrite does not cross the performance wall because the cost is the number of superblock dispatches in the raymarch loop, not the number of instructions inside each superblock.

## Conclusion

The SQRT3 opcode is kept: it is correct, adds a real semantic instruction to the randomized VM, is derived from bytecode rather than hardcoded, and is exercised by the default three-layer path. It is not a performance solution.

Reaching 1.3x would require fusing across the boundaries that break superblocks (calls, branches, table reads) into much larger semantic blocks - a substantially deeper compiler rewrite with high correctness risk. Given the "make no mistake" constraint, I stopped here and kept the verified correct artifacts.
