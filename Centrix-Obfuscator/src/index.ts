export { readSourceFile, readSourceText, sourceByteLength, SourceReader, type SourceDocument, type SourceReaderOptions } from "./SourceReader.js";
export { lex, Lexer, type LexResult } from "./lexer/Lexer.js";
export { parse, parseWithErrors, Parser, type ParseResult } from "./parser/Parser.js";
export { obfuscate, printChunk, printExpression, type ObfuscatorOptions } from "./obfuscator/index.js";
export type { Token, SourceLocation } from "./tokens.js";
export type { Chunk, Statement, Expression } from "./ast/types.js";
export { compile } from "./vm/Compiler.js";
export type { BytecodeChunk, Constant, RegBytecodeChunk, RegInstruction } from "./vm/bytecode.js";
export { generateVM, type VMGenOptions, type VMGenLevel } from "./vm/vm-gen.js";
export { compileRegisterVM, VMBackend, type RegisterVMBackendOptions, type RegisterVMCompilation } from "./vm/VMBackend.js";
export { REG_INSTRUCTION_MODEL, regInstructionContract, type VMInstructionContract, type VMOperandKind } from "./vm/VMInstructionModel.js";
export { serializeRegChunk, deserializeRegChunk, BytecodeSerializer, REG_BYTECODE_FORMAT_VERSION, REG_BYTECODE_MAGIC } from "./vm/BytecodeSerializer.js";
export { validate, type ValidationResult, type ValidationError } from "./compiler/LuauCompiler.js";

