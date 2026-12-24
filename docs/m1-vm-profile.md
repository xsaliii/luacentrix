# M1 - VM Profiling Report

Tool: `bench/profile-vm.ts` - compiles a source file to register bytecode and reports opcode histograms, loop regions, and hot bigrams/trigrams. All figures are static instruction counts; loop-body figures are weighted by membership in a back-edge region.

Fixtures: the raymarcher (`luable-example-jk3lhgotyhep.lua`) and `bench/fixtures/arith-hot.lua`.

## Raymarcher

- 25 prototypes, 1,838 instructions, 20 loop regions, 15.6% of instructions inside loops.
- Prototype 0 holds 1,176 instructions and 15 loops - the main chunk. Optimize there first.

Loop-body opcode mix:

| Opcode | Share | Role |
|---|---:|---|
| JMP | 15.4% | branch machinery |
| MOVE | 12.9% | call setup and copies |
| ADD / MUL / SUB / DIV / MOD | 22.5% | SDF and lighting math |
| LOADBOOL / TEST / EQ / LE / LT | 17.4% | compare-and-branch machinery |
| GETTABLE | 6.6% | constant table reads |
| CALL | 4.5% | sqrt and helper calls |
| FORLOOP / FORPREP | 4.8% | loop control |
| GETGLOBAL / GETUPVAL | 4.8% | upvalue and global access |

Branch machinery plus MOVE is roughly 33% of loop instructions. Arithmetic is 22.5%. `math.sqrt` is reached through a local, so it appears as `GETGLOBAL>GETTABLE>MOVE>...>CALL`, not as one op.

## arith-hot

- 1 prototype, 49 instructions, 2 loop regions, 42.9% inside loops.
- Loop bodies are 100% arithmetic plus `MOVE` and `FORLOOP`: MUL 28.6%, ADD 19.0%, SUB 19.0%, MOVE 14.3%, FORLOOP 9.5%, MOD 9.5%.
- No branches inside the loop. Pure arithmetic fusion is the only lever here.

## Fusion candidates, ranked by loop evidence

| Rank | Candidate | Evidence (loop bigrams/trigrams) |
|---|---|---|
| 1 | `CMP_BR` - fuse compare, test and branch | `TEST>JMP` 15, `LOADBOOL>TEST` 12, `LOADBOOL>LOADBOOL>TEST` 10, `LE>JMP>LOADBOOL` 4, `EQ>JMP>LOADBOOL` 3 |
| 2 | `CALL_SETUP` - fuse argument moves with call | `MOVE>MOVE` 25, `MOVE>CALL` 10, `MOVE>MOVE>CALL` 8, `CALL>MOVE` 5 |
| 3 | `DOT3` - fuse mul-add chains | `MUL>MUL` 13, `MUL>ADD` 12, `MUL>ADD>CALL` 5, `MUL>MUL>ADD` 4 |
| 4 | `GGET_TABLE` - fuse global lookup plus table read | `GETGLOBAL>GETTABLE` 9, `GETGLOBAL>GETTABLE>MOVE` 5 |
| 5 | `NORMALIZE` - fuse divide-multiply | `DIV>MUL` 8, `DIV>MUL>MUL` 4, `DIV>MUL>SUB` 4 |
| 6 | `SETTABLE_LOOP` - fuse store with loop back-edge | `SETTABLE>FORLOOP` 7 |

## Predictions for M2

1. Branch fusion (`CMP_BR`) attacks the largest single block of loop instructions in the raymarcher.
2. Call-setup fusion removes the `math.sqrt` call overhead without touching the math itself.
3. Arithmetic fusion is the only lever on arith-hot and should be validated there independently.
4. Prototype-level register allocation quality (MOVE reduction in the compiler) is worth as much as dispatch work: `MOVE` is 12.9% of raymarcher loop instructions.

## Caveat

These are static weights. Dynamic confirmation (a counter pass in the VM) is part of Stage 1 instrumentation.
