# P0/P1 implementation status

## P0 - Portability foundation (COMPLETE)

Implemented in `Centrix-Obfuscator/src/vm/vm2/generator.ts`:
- Replaced all Luau-only `//` operators in generated code with `math.floor(a/b)`.
- Added runtime fallbacks for `table.unpack`, `table.pack`, `table.create`, and `bit32.bxor` (with `bit.bxor` and pure-Lua arithmetic fallbacks).
- Kept the existing `getgenv` → `getfenv` → `_G` chain, so no executor-specific global is required.
- No `loadstring` in the generated artifact.

Added `bench/compat.ts`:
- Static check rejects Luau-only syntax in generated artifacts.
- Runs artifacts in three environments: full, `luau-stripped` (optional APIs removed), and `lua51` (Lua-5.1-style globals).
- Payload-aware: only strips APIs the payload itself does not use.

Results: raymarcher, arith-hot, mini3 and rhyp fixtures all PASS in all three environments. `npm run lint`, `npm run test:ci` (100/100), and the three-layer default artifact all pass. Zero executor fingerprint markers in generated output.

## P1 - Native state-machine repair (PARTIAL)

Fixed in `generateNativeVM` / `nativeStatement`:
- CLOSURE cell separator (`enddo`).
- `return` followed by state fallthrough (infinite loop).
- Self-transitions on CALL fallthrough (infinite loop).
- Native CALLN argument ranges and dynamic `top` indexing.
- Native CONCAT emitted a literal `r_i`; now unrolled.
- RETN/CALLN register arrays now use the declared register count.
- Dynamic VARARG now copies all actual varargs.

Validated: `mret.lua` (multi-return), `mini3.lua`, `arith-hot.lua`, closure test, coroutine test and buffer test all produce correct output.

Not validated: the raymarcher and its feature-benchmark prefix still trap or hang in native mode. Root cause not isolated within the available time. `generateNativeVM` is NOT wired into the default path.

## Default path

`src/lib/engine-core.ts` `transformThreeLayerVm()` remains the only obfuscation path used by the UI:
- nested VM2 payload + independent integrity gate, all seeds derived from the build seed
- P0 portability improvements apply to it

Final verification: lint pass, 100/100 tests, correct byte-identical output, compat PASS in all three environments.

## Honest performance status

The JIT tier that would deliver 400-450ms is not shipped. The measured default three-layer VM remains ~1570ms in the WASM harness (vs ~52ms native). The native state-machine path is correct only on simple fixtures and unsafe to enable by default.

No security protection was removed, no comments were added to generated code, and all shipped artifacts remain correct.
