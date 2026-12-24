# Centrix-Obfuscator

TypeScript Luau obfuscation toolkit used by **LuaCentrix**. It contains a Luau lexer and parser, AST-level obfuscation passes, two bytecode compilers, and several virtual-machine / protection-code generators, plus a small standalone CLI and Express web UI for testing it.

The folder is derived from **Clyde-Luau-Obfuscator** (MIT, Copyright (c) 2025 Clyde) and has been extended for LuaCentrix with new VM layers, serialization, analysis tooling, tests, and a different CLI/web interface. See [License and attribution](#license-and-attribution).

## Features

- **Luau front end**
  - Hand-written lexer with source locations and collected errors (`lex`).
  - Recursive-descent parser with tolerant error reporting (`parse`, `parseWithErrors`).
  - Luau syntax coverage includes compound assignments, `continue`, type declarations/assertions, `if ... else` expressions, string interpolation, attributes, and numeric-literal forms.
- **AST obfuscation passes** (`src/obfuscator/`)
  - Scope-aware, seeded local renaming with global preservation (`obfuscate`).
  - Reversible string encoding (`encodeStrings`).
  - Control-flow scrambling (`scrambleControlFlow`).
  - Additional building blocks: control-flow flattening, dead-code injection, number encoding, statement packing, and string-interpolation desugaring.
- **Bytecode pipelines**
  - Stack-machine compiler (`compile`) and register-machine compiler (`regCompile`).
  - Register IR optimisation (`optimizeRegIR`), instruction contract model (`VMInstructionModel`), semantic IR with validation (`SemanticIR`), and versioned binary serialization (`BytecodeSerializer`).
- **Code generators**
  - Stack VM generator (`generateVM`) with `debug` / `normal` / `max` levels and selectable feature flags.
  - Polymorphic register VM generator (`generateRegVM`) with `debug` / `normal` / `max` levels, opcode shuffling, control-flow flattening, opcode fusion, dead-code injection, cipher/compression options, anti-debug/anti-tamper, sandbox policies, and VM nesting.
  - VM2 generator (`generateVM2`, `generateNativeVM`, `nestedVM2`, `chainVM2`): flat four-word container, three permutation layers, build-time superblocks, arity-specialised calls, emitted as plain Luau with no loader or wrapper. `compileRegisterVM` / `VMBackend` wrap the serialize → SemanticIR validate → VM2 (or nested VM2, 1–2 layers) pipeline.
  - VM3 protection generator (`generateVm3`): AST-level guard/gate/decoy pipeline with hoisted constants and four tiers (`fast`, `balanced`, `hardened`, `ultra`). It is a standalone module and is not exposed by the standalone server or CLI.
- **Validation and inspection**
  - `validate` lexes/parses source, counts statements/functions/locals/tokens, lists globals and detected language features, warns on unknown globals, and produces printed output plus the AST.
- **Standalone interfaces**
  - CLI tools for lexing, parsing, stack-VM obfuscation, register-VM obfuscation, and running the stack VM.
  - Express web UI (`public/`) with live validation and obfuscation over a small JSON API.

## Requirements

- Node.js 22 or newer (ESM project; tested through the repository root).
- npm.
- `npm ci` inside `Centrix-Obfuscator/` installs this package's own dependencies (Express, TypeScript, type packages).
- Running the test suite requires the repository-root dependencies (`tsx`, `luau-web`); see [Testing](#testing).

## Quick start

Standalone build and CLI:

```bash
cd Centrix-Obfuscator
npm ci
npm run build

# AST obfuscation only
node dist/cli/obfuscate.js input.luau -o output.lua

# Stack-VM protection at max level
node dist/cli/obfuscate.js input.luau -o output.lua --vm --max --encode-strings --scramble
```

Standalone web UI and API:

```bash
cd Centrix-Obfuscator
npm ci
npm run build
node dist/server.js
# Serves http://localhost:3000 (auto-opens the browser with Windows `start`)
```

The server serves `public/` (HTML/CSS/JS editor) and exposes `/api/validate` and `/api/obfuscate`. On non-Windows systems, open `http://localhost:3000` manually.

package scripts:

| Script | What it does |
| --- | --- |
| `npm run build` | Compiles `src/` to `dist/` with `tsc`. |
| `npm run dev` | `tsc --watch`. |
| `npm run lex -- [file]` | Builds, then prints lexer tokens (uses a demo snippet if no file is given). |
| `npm run parse -- [file] [--validate]` | Builds, then prints the AST as JSON, or just parse status with `--validate`. |
| `npm run obfuscate -- [file] [flags]` | Builds, then runs the stack/AST CLI described below. |
| `npm start` | Runs `dist/cli/lex.js` (alias of the lexer demo). |

> The `test` script in this folder's `package.json` is a stale Jest invocation. The tests actually use `node:test`; run them from the repository root as described in [Testing](#testing).

## CLI reference

### `src/cli/obfuscate.ts` (`dist/cli/obfuscate.js`)

Reads a file argument (or a built-in demo snippet) and writes to stdout unless `-o`/`--output` is given.

| Flag | Effect |
| --- | --- |
| `--no-rename` | Disables local renaming (`renameLocals: false`). |
| `--no-preserve` | Disables global-name preservation (`preserveGlobals: false`). |
| `--encode-strings` | Applies `encodeStrings` unless `--no-encode` is also present. |
| `--no-encode` | Overrides `--encode-strings`. |
| `--scramble` | Applies `scrambleControlFlow`. |
| `--vm` | Compiles to stack bytecode and emits `generateVM` output instead of printed AST. |
| `--vm-debug`, `--no-vm-encode` | With `--vm`: selects the `debug` VM level. |
| `--max`, `--advanced`, `--production` | With `--vm`: selects the `max` VM level (otherwise `normal`). |
| `--no-compress` | With `--vm`: passes `noCompression: true` to `generateVM`. |
| `-o <file>`, `--output <file>` | Writes output to a file instead of stdout. |

Without `--vm`, the CLI obfuscates the AST and prints it with `printChunk`.

Notes:

- `--junk`, `--one-line`, and `--compress` are parsed by this script but are not currently applied; the non-VM CLI always uses `printChunk` (not `printChunkOneLine`). One-line output is applied by the web server/API instead.
- The lexer/parser error messages in the CLIs are in German, matching their original authoring.

### `src/cli/reg-vm-obfuscate.ts` (`dist/cli/reg-vm-obfuscate.js`)

Compiles with `regCompile` and emits the polymorphic register VM from `generateRegVM`.

```bash
node dist/cli/reg-vm-obfuscate.js [--debug|--normal|--max] [-o output.lua] input.luau
```

The default level is `normal`. `--normal` is accepted as the default; the script only explicitly checks `--debug` and `--max`.

### Other CLI entry points

- `dist/cli/lex.js [file]` – prints tokens and locations, plus lexer errors.
- `dist/cli/parse.js [file] [--validate]` – prints the parsed AST or parse status.
- `dist/cli/vm-test.js [file]` – compiles the source to stack bytecode and runs it with `runVM` (`src/vm/vm-runner.ts`); intended for VM debugging.

No CLI script is defined in `package.json` for the web server; build and run `node dist/server.js`, or run `npx tsx src/server.ts` if `tsx` is available from the repository root.

## Web UI and API

`src/server.ts` starts an Express app on port **3000**, serves `public/`, and registers two JSON endpoints. The UI (`public/app.js`) sends:

- `POST /api/validate` with `{ "code": "..." }` → returns `validate(code)`:
  - `valid`, `errors[]` (`message`, `line`, `column`, `severity`), `output` (printed chunk), `ast`, and `stats` (`tokens`, `statements`, `functions`, `locals`, `globals[]`, `features[]`).
- `POST /api/obfuscate` with `{ "code": "...", "options": { ... } }` → returns `{ "output": "..." }`:
  - `noRename` (boolean, default `false`)
  - `noPreserve` (boolean, default `false`)
  - `encodeStrings` (boolean, default `false`)
  - `scramble` (boolean, default `false`)
  - `oneLine` (boolean, default `false`; applied only when `vmType` is not a VM type)
  - `vmType`: `"none"` (default), `"stack"`, or `"register"`
  - `vmLevel`: `"debug"`, `"normal"` (default), or `"max"`

Processing order for `/api/obfuscate`:

1. `lex` and `parseWithErrors`; lexer or parser errors return HTTP `400` with `details`.
2. Optional `encodeStrings` and `scrambleControlFlow`.
3. `obfuscate` with the rename/preserve settings.
4. Emit output:
   - `vmType: "stack"` → `compile` → `generateVM({ level, executorGlobals: level !== "debug" })`.
   - `vmType: "register"` → `regCompile` → `generateRegVM({ level, executorGlobals: level !== "debug", polymorphicSeed: randomUint32(), disableFeatures })`, where `controlFlowFlattening` is disabled in `debug`.
   - otherwise → `printChunk`, or `printChunkOneLine` when `oneLine` is set.

Missing/non-string `code` returns `400`; unexpected failures return `500` with `{ "error": "..." }`. The API does not require authentication; do not expose this development server publicly as-is.

## Programmatic API

The main entry point is `src/index.ts` (built to `dist/index.js`):

```ts
import {
  readSourceFile, readSourceText, sourceByteLength, SourceReader,
  lex, Lexer,
  parse, parseWithErrors, Parser,
  obfuscate, printChunk, printExpression,
  compile,
  generateVM,
  compileRegisterVM, VMBackend,
  REG_INSTRUCTION_MODEL, regInstructionContract,
  serializeRegChunk, deserializeRegChunk, BytecodeSerializer,
  REG_BYTECODE_FORMAT_VERSION, REG_BYTECODE_MAGIC,
  validate,
} from "./src/index.js";
```

Also exported as types: `SourceDocument`, `SourceReaderOptions`, `LexResult`, `ParseResult`, `ObfuscatorOptions`, `Token`, `SourceLocation`, `Chunk`, `Statement`, `Expression`, `BytecodeChunk`, `Constant`, `RegBytecodeChunk`, `RegInstruction`, `VMGenOptions`, `VMGenLevel`, `RegisterVMBackendOptions`, `RegisterVMCompilation`, `VMInstructionContract`, `VMOperandKind`, `ValidationResult`, `ValidationError`.

Example (stack VM):

```ts
import { lex, parseWithErrors, obfuscate, compile, generateVM } from "./src/index.js";

const source = `local total = 0
for i = 1, 10 do total += i end
print(total)`;

const { tokens, errors } = lex(source);
if (errors.length > 0) throw new Error("lex failed");

const { ast, errors: parseErrors } = parseWithErrors(tokens);
if (parseErrors.length > 0) throw new Error("parse failed");

const renamed = obfuscate(ast, { renameLocals: true, preserveGlobals: true, seed: 42 });
const chunk = compile(renamed);
const output = generateVM(chunk, { level: "normal", polymorphicSeed: 42 });
```

Register VM / VM2 backend:

```ts
import { regCompile } from "./src/vm/RegCompiler.js";
import { compileRegisterVM } from "./src/index.js";

const chunk = regCompile(ast);
const result = compileRegisterVM(chunk, {
  seed: 0x9e3779b9,
  level: "normal", // "debug" | "normal" | "max"
  layers: 1,       // 1 = generateVM2, 2 = nestedVM2
});
console.log(result.output);
// result also includes chunk, serialized bytecode, semanticIR, layers, formatVersion, seed
```

### Additional module exports

These are not re-exported from `src/index.ts` and are imported directly:

- `src/obfuscator/index.ts`: `encodeStrings`, `scrambleControlFlow`, `StringEncoderOptions`, `ControlFlowScramblerOptions`.
- `src/obfuscator/DeadCode.ts`: `injectDeadCode`, `DeadCodeOptions`.
- `src/obfuscator/NumberEncoder.ts`: `encodeNumbers`, `encodeNumbersInSource`, `NumberEncoderOptions`.
- `src/obfuscator/StatementPacking.ts`: `packStatements`.
- `src/obfuscator/ControlFlowFlatten.ts`: `flattenControlFlow`, `ControlFlowFlattenOptions`.
- `src/obfuscator/Printer.ts`: `printChunkOneLine`.
- `src/vm/reg-vm-gen.ts`: `generateRegVM` plus types `RegVMGenOptions`, `RegFeatureFlag`, `RegVMLevel` (also in `reg-vm-gen-types.ts`).
- `src/vm/vm2/generator.ts`: `generateVM2`, `generateNativeVM`, `nestedVM2`, `chainVM2`, `vm2Keys`, `estimateArtifactBytes`, `remapRK`, `VM2Options`, `VM2Level`.
- `src/vm/vm2/bonus.ts`: `BONUS_FEATURES`, `shuffledBonus`, `fullBonus`.
- `src/vm/vm3/index.ts`: `generateVm3`, `gateProgram`, `Vm3Options`, `Vm3Tier`.
- `src/vm/SemanticIR.ts`: `lowerRegisterChunkToSemanticIR`, `validateSemanticIR`, `SemanticIR`, `SemanticInstruction`, `SemanticOperand`, `SemanticScopeSymbol`.
- `src/vm/ir-optimize.ts`: `optimizeRegIR`.
- `src/vm/anti-sandbox.ts`: `SandboxPolicy`, `antiSandboxLoadChecks`, `antiSandboxBuiltinChecks`, `antiSandboxPeriodicChecks`, `antiSandboxTraceback`.
- `src/vm/params.ts`: `deriveParams`, `BuildParams`.
- `src/vm/lzma.ts`: `base85Encode`, `base85Decode`, `compressToBase85`, `compressBytesToBase85`, `encryptAndEncode`, `CentrixBlob`.
- `src/vm/bootstrap-template.ts`: `generateBootstrap`, `BootstrapConfig`.
- `src/vm/native-layer.ts`: `buildNativeLayer`, `buildGuardPreludeExport`, `NativeLayerOptions`.
- `src/vm/verifier.ts`: `buildVerifier`.
- `src/obfuscator/Interpolation.ts`: `desugarStringInterpolation`.

### Generator options at a glance

`generateVM` (`VMGenOptions`): `level` (`"debug" | "normal" | "max"`, default `"normal"`), `executorGlobals`, `nesting`, `vmId`, `polymorphicSeed`, `disableFeatures`, `forceFeatures`, `forceSingleVM`, `forceNestedVM`, `noCompression`, `noWrappers`, `_noWatermark`.

Stack `FeatureFlag`s: `fakeHandlers`, `opaquePredicates`, `cff`, `handlerMutation`, `handlerNoise`, `antiDebug`, `antiTamper`, `superOperators`, `constantFolding`, `minification`, `stringFragment`, `lazyDecode`, `nopCamouflage`, `contextOpcodes`, `nonLinearJumps`, `antiHookDeep`, `antiDump`, `sandboxDetect`, `cfi`, `runtimeMonitor`, `stringMutation`, `adaptiveFragments`, `stackPooling`.

`generateRegVM` (`RegVMGenOptions`): `level` (`"debug" | "normal" | "max"`, default `"normal"`), `executorGlobals`, `polymorphicSeed`, `disableFeatures`, `forceFeatures`, `debugTrace`, `target`, `rawByteStrings`, `selfModifyingCode`, `rollingKey`, `dispatchVariant`, `dispatcherCount`, `dispatcherSeed`, `loadTimeDecode`, `optimizeIR`, `fastOwned`, `sandboxPolicy` (`"off" | "standard" | "strict"`), `_noWatermark`.

Register `RegFeatureFlag`s: `opcodeShuffle`, `stringEncoding`, `constantFolding`, `minification`, `fakeHandlers`, `handlerNoise`, `antiDebug`, `antiTamper`, `controlFlowFlattening`, `opcodeFusion`, `deadCodeInjection`, `syntaxInterpreter`, `customCipher`, `stubCompression`, `vmNesting`.

`generateVM2` (`VM2Options`): `level`, `seed`, `superblockMax`, `minRun`, `hotChain`, `fold`, `shuffle`, `checkScale`, `lua51`, `verifier`, `hotCount`, `hybridNative`, `hybridThreshold`, `nativeBudget`.

`generateVm3` (`Vm3Options`): `seed` (required), `tier?: "fast" | "balanced" | "hardened" | "ultra"` (default `"balanced"`).

VM2 and VM3 are separate generator generations and are not selected by the standalone server/CLI flags: the standalone CLI selects the stack VM (`--vm`) or the register VM (`reg-vm-obfuscate.ts`); VM2 is reached through `compileRegisterVM` / `VMBackend`, and VM3 through `generateVm3`.

## How it fits into LuaCentrix

- LuaCentrix's engine (`../src/lib/engine-core.ts`) imports this folder's lexer, parser, `obfuscate`, `encodeStrings`, `scrambleControlFlow`, `printChunkOneLine`, `compile`, `regCompile`, `generateVM`, `generateVM2`, `generateNativeVM`, `nestedVM2`, `buildNativeLayer`, `buildVerifier`, `deriveParams`, and `domainSeed` from `Centrix-Obfuscator/src/...`. Its protection profiles (`low`, `fast`, `medium`, `max`, `hybrid`) combine these passes with generated build parameters.
- The main LuaCentrix dashboard, worker, and self-hosted server live outside this folder. The Express server and `public/` UI here are a standalone development/test surface for the obfuscator package. `generateVm3` is currently not imported by `engine-core.ts`; only `domainSeed` is shared from `vm3/rng`.
- The repository-root test command includes this folder's tests.

## Testing

Tests live in `tests/` and use Node's built-in `node:test` with `node:assert/strict` (plus `luau-web` to execute generated Luau). `tests/ts-loader.mjs` provides a TypeScript loader hook for `.mjs` test files.

Run them from the **repository root** so that `tsx` and `luau-web` resolve:

```bash
npm ci
npm test
```

Or run a single test file from the root:

```bash
npx tsx --test Centrix-Obfuscator/tests/vm2-conformance.test.ts
```

Test files cover, among other things: lexer errors, string interpolation, renamer seeding, dead code, number encoder, bytecode serialization round-trips, semantic IR, instruction model/operand kinds, register base and reference remapping, VM conformance/parity across stack/register/VM2, nested VMs, shuffle and LUA51 modes, patch resistance, constant/leak resistance, decoy router, native table integrity, source reader, and VM backend compilation. `bench/performance.ts` (run from the root with `tsx`) measures protected output against the `luau-web` runtime across profiles.

## Directory layout

```
Centrix-Obfuscator/
├─ public/                  # Standalone web UI (index.html, style.css, app.js)
├─ bench/                   # Runtime/performance harness
├─ src/
│  ├─ index.ts              # Public package exports
│  ├─ server.ts             # Express web UI + /api/validate, /api/obfuscate
│  ├─ SourceReader.ts       # File/text reading helpers
│  ├─ tokens.ts             # Token and source-location definitions
│  ├─ ast/types.ts          # Luau AST node definitions
│  ├─ lexer/                # Lexer
│  ├─ parser/               # Recursive-descent parser
│  ├─ obfuscator/           # Renaming, string/number encoding, control flow,
│  │                        # dead code, statement packing, printer
│  ├─ compiler/             # LuauCompiler: validate(), stats, feature detection
│  ├─ cli/                  # lex, parse, obfuscate, reg-vm-obfuscate, vm-test
│  └─ vm/
│     ├─ bytecode.ts        # Stack and register bytecode formats / opcodes
│     ├─ Compiler.ts        # AST → stack bytecode
│     ├─ RegCompiler.ts     # AST → register bytecode
│     ├─ vm-gen.ts          # Stack VM generator
│     ├─ reg-vm-gen.ts      # Polymorphic register VM generator
│     ├─ vm2/               # VM2: generator, constants, bonus features
│     ├─ vm3/               # VM3: generate, gate, guard, bonus, selective, constants
│     ├─ VMBackend.ts       # Serialize → SemanticIR → VM2/nested VM2 backend
│     ├─ SemanticIR.ts      # Register semantic IR + validation
│     ├─ BytecodeSerializer.ts  # Versioned binary bytecode format
│     ├─ VMInstructionModel.ts  # Operand/opcode contract model
│     ├─ ir-optimize.ts, native-layer.ts, verifier.ts, anti-sandbox.ts,
│     │  params.ts, bootstrap-template.ts, lzma.ts, rng.ts, vm-runner.ts, ...
│     └─ ...
├─ tests/                   # node:test suites + ts-loader.mjs
├─ package.json
├─ tsconfig.json
└─ LICENSE                  # Upstream MIT notice
```

## License and attribution

This package is distributed under the **MIT License**; see [`LICENSE`](LICENSE).

- Upstream copyright and permission notice retained: **Copyright (c) 2025 Clyde** (Clyde-Luau-Obfuscator).
- Centrix-Obfuscator is the LuaCentrix-maintained version of that codebase, with additional modules, VM implementations, CLI/web tooling, tests, and documentation. References to Clyde are attribution to the upstream author, not a claim that this fork is the upstream project.
- For the LuaCentrix project as a whole, including third-party notices and the service-use request, see the repository-root [`README.md`](../README.md) and `NOTICE.md`.
- Never commit `.env` files, tokens, signing secrets, API keys, or other credentials.
