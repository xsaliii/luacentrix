import { RegOp, REG_OPCODE_COUNT, type RegInstruction } from './bytecode.js'

export type VMOperandKind =
  | 'register'
  | 'constant'
  | 'register-or-constant'
  | 'label'
  | 'prototype'
  | 'upvalue'
  | 'immediate'
  | 'count'
  | 'flag'
  | 'unused'

export type VMInstructionContract = {
  opcode: RegOp
  name: string
  a: VMOperandKind
  b: VMOperandKind
  c: VMOperandKind
  semanticSummary: string
  reads: readonly string[]
  writes: readonly string[]
  controlFlow: 'fallthrough' | 'jump' | 'conditional-jump' | 'call' | 'return' | 'fallthrough-or-jump'
  errorBehavior: 'propagate' | 'protected-call' | 'none'
  yieldBehavior: 'may-yield' | 'not-applicable'
  memoryBehavior: 'none' | 'register' | 'table' | 'closure' | 'varargs' | 'results'
}

function contract(
  opcode: RegOp,
  name: string,
  a: VMOperandKind,
  b: VMOperandKind,
  c: VMOperandKind,
  semanticSummary: string,
  reads: readonly string[] = [],
  writes: readonly string[] = [],
  controlFlow: VMInstructionContract['controlFlow'] = 'fallthrough',
  errorBehavior: VMInstructionContract['errorBehavior'] = 'propagate',
  yieldBehavior: VMInstructionContract['yieldBehavior'] = 'may-yield',
  memoryBehavior: VMInstructionContract['memoryBehavior'] = 'register',
): VMInstructionContract {
  return { opcode, name, a, b, c, semanticSummary, reads, writes, controlFlow, errorBehavior, yieldBehavior, memoryBehavior }
}

export const REG_INSTRUCTION_MODEL: readonly VMInstructionContract[] = [
  contract(RegOp.NOP, 'NOP', 'unused', 'unused', 'unused', 'No operation.', [], [], 'fallthrough', 'none', 'not-applicable', 'none'),
  contract(RegOp.LOADK, 'LOADK', 'register', 'constant', 'unused', 'Load a constant.', [], ['A'], 'fallthrough', 'none', 'not-applicable'),
  contract(RegOp.LOADNIL, 'LOADNIL', 'register', 'count', 'unused', 'Clear A through A+B.', [], ['A', 'A+B'], 'fallthrough', 'none', 'not-applicable'),
  contract(RegOp.LOADBOOL, 'LOADBOOL', 'register', 'flag', 'flag', 'Load a boolean and optionally skip the next instruction.', [], ['A'], 'fallthrough-or-jump', 'none', 'not-applicable'),
  contract(RegOp.MOVE, 'MOVE', 'register', 'register', 'unused', 'Copy B into A.', ['B'], ['A']),
  contract(RegOp.GETGLOBAL, 'GETGLOBAL', 'register', 'constant', 'unused', 'Read global named by constant B into A.', ['global'], ['A'], 'fallthrough', 'propagate', 'may-yield', 'results'),
  contract(RegOp.SETGLOBAL, 'SETGLOBAL', 'register', 'constant', 'unused', 'Write A to global named by constant B.', ['A'], ['global'], 'fallthrough', 'propagate', 'may-yield', 'results'),
  contract(RegOp.GETTABLE, 'GETTABLE', 'register', 'register', 'register-or-constant', 'Read table B at key C into A.', ['B', 'C'], ['A'], 'fallthrough', 'propagate', 'may-yield', 'results'),
  contract(RegOp.SETTABLE, 'SETTABLE', 'register', 'register-or-constant', 'register-or-constant', 'Write value C to table A at key B.', ['A', 'B', 'C'], [], 'fallthrough', 'propagate', 'may-yield', 'results'),
  contract(RegOp.NEWTABLE, 'NEWTABLE', 'register', 'immediate', 'immediate', 'Create a table in A.', [], ['A'], 'fallthrough', 'propagate', 'not-applicable', 'table'),
  contract(RegOp.ADD, 'ADD', 'register', 'register-or-constant', 'register-or-constant', 'A = B + C.', ['B', 'C'], ['A'], 'fallthrough', 'propagate', 'may-yield', 'results'),
  contract(RegOp.SUB, 'SUB', 'register', 'register-or-constant', 'register-or-constant', 'A = B - C.', ['B', 'C'], ['A'], 'fallthrough', 'propagate', 'may-yield', 'results'),
  contract(RegOp.MUL, 'MUL', 'register', 'register-or-constant', 'register-or-constant', 'A = B * C.', ['B', 'C'], ['A'], 'fallthrough', 'propagate', 'may-yield', 'results'),
  contract(RegOp.DIV, 'DIV', 'register', 'register-or-constant', 'register-or-constant', 'A = B / C.', ['B', 'C'], ['A'], 'fallthrough', 'propagate', 'may-yield', 'results'),
  contract(RegOp.MOD, 'MOD', 'register', 'register-or-constant', 'register-or-constant', 'A = B % C.', ['B', 'C'], ['A'], 'fallthrough', 'propagate', 'may-yield', 'results'),
  contract(RegOp.POW, 'POW', 'register', 'register-or-constant', 'register-or-constant', 'A = B ^ C.', ['B', 'C'], ['A'], 'fallthrough', 'propagate', 'may-yield', 'results'),
  contract(RegOp.IDIV, 'IDIV', 'register', 'register-or-constant', 'register-or-constant', 'A = B // C.', ['B', 'C'], ['A'], 'fallthrough', 'propagate', 'may-yield', 'results'),
  contract(RegOp.UNM, 'UNM', 'register', 'register', 'unused', 'A = -B.', ['B'], ['A'], 'fallthrough', 'propagate', 'may-yield', 'results'),
  contract(RegOp.NOT, 'NOT', 'register', 'register', 'unused', 'A = not B.', ['B'], ['A'], 'fallthrough', 'none', 'not-applicable'),
  contract(RegOp.LEN, 'LEN', 'register', 'register', 'unused', 'A = #B.', ['B'], ['A'], 'fallthrough', 'propagate', 'may-yield', 'results'),
  contract(RegOp.CONCAT, 'CONCAT', 'register', 'register', 'register', 'Concatenate B through C into A.', ['B', 'C'], ['A'], 'fallthrough', 'propagate', 'may-yield', 'results'),
  contract(RegOp.JMP, 'JMP', 'unused', 'label', 'unused', 'Add signed relative displacement B.', [], [], 'jump', 'none', 'not-applicable', 'none'),
  contract(RegOp.EQ, 'EQ', 'flag', 'register-or-constant', 'register-or-constant', 'Conditionally skip the next instruction based on B == C.', ['B', 'C'], [], 'conditional-jump', 'propagate', 'may-yield'),
  contract(RegOp.LT, 'LT', 'flag', 'register-or-constant', 'register-or-constant', 'Conditionally skip the next instruction based on B < C.', ['B', 'C'], [], 'conditional-jump', 'propagate', 'may-yield'),
  contract(RegOp.LE, 'LE', 'flag', 'register-or-constant', 'register-or-constant', 'Conditionally skip the next instruction based on B <= C.', ['B', 'C'], [], 'conditional-jump', 'propagate', 'may-yield'),
  contract(RegOp.TEST, 'TEST', 'register', 'unused', 'flag', 'Conditionally skip the next instruction based on truthiness of A.', ['A'], [], 'conditional-jump', 'none', 'not-applicable'),
  contract(RegOp.TESTSET, 'TESTSET', 'register', 'register', 'flag', 'Conditionally move B into A and skip, or skip based on truthiness of B.', ['B'], ['A'], 'conditional-jump', 'none', 'not-applicable'),
  contract(RegOp.CALL, 'CALL', 'register', 'count', 'count', 'Call A with B-1 arguments and store C-1 results; zero counts are dynamic.', ['A', 'A+B'], ['A', 'A+C'], 'call', 'propagate', 'may-yield', 'results'),
  contract(RegOp.TAILCALL, 'TAILCALL', 'register', 'count', 'unused', 'Tail-call A with B-1 arguments; zero argument count is dynamic.', ['A', 'A+B'], [], 'return', 'propagate', 'may-yield', 'results'),
  contract(RegOp.RETURN, 'RETURN', 'register', 'count', 'unused', 'Return B-1 values from A; B=0 returns through dynamic top; B=1 returns none.', ['A', 'A+B'], [], 'return', 'none', 'not-applicable', 'results'),
  contract(RegOp.FORPREP, 'FORPREP', 'register', 'label', 'unused', 'Prepare numeric for-loop at A and branch when no iteration.', ['A', 'A+1', 'A+2', 'A+3'], ['A', 'A+1', 'A+2', 'A+3'], 'conditional-jump', 'propagate', 'not-applicable'),
  contract(RegOp.FORLOOP, 'FORLOOP', 'register', 'label', 'unused', 'Advance numeric for-loop and branch when another iteration remains.', ['A', 'A+1', 'A+2', 'A+3'], ['A', 'A+1', 'A+4'], 'conditional-jump', 'propagate', 'not-applicable'),
  contract(RegOp.TFORLOOP, 'TFORLOOP', 'register', 'unused', 'count', 'Call iterator at A+1 with state/key and store C results at A+3; branch when key is non-nil.', ['A+1', 'A+2', 'A+3'], ['A+3', 'A+3+C'], 'conditional-jump', 'propagate', 'may-yield', 'results'),
  contract(RegOp.SETLIST, 'SETLIST', 'register', 'count', 'count', 'Populate array fields starting at C from contiguous registers after A.', ['A', 'A+1'], [], 'fallthrough', 'propagate', 'may-yield', 'table'),
  contract(RegOp.CLOSURE, 'CLOSURE', 'register', 'prototype', 'unused', 'Create a closure from prototype B in A.', [], ['A'], 'fallthrough', 'propagate', 'not-applicable', 'closure'),
  contract(RegOp.VARARG, 'VARARG', 'register', 'count', 'unused', 'Copy B-1 varargs into A; B=0 copies all.', ['varargs'], ['A', 'A+B'], 'fallthrough', 'none', 'not-applicable', 'varargs'),
  contract(RegOp.SELF, 'SELF', 'register', 'register', 'register-or-constant', 'A=B; A+1=B[C].', ['B', 'C'], ['A', 'A+1'], 'fallthrough', 'propagate', 'may-yield', 'results'),
  contract(RegOp.GETUPVAL, 'GETUPVAL', 'register', 'upvalue', 'unused', 'Read upvalue B into A.', ['upvalue'], ['A'], 'fallthrough', 'none', 'not-applicable'),
  contract(RegOp.SETUPVAL, 'SETUPVAL', 'register', 'upvalue', 'unused', 'Write A to upvalue B.', ['A'], ['upvalue'], 'fallthrough', 'none', 'not-applicable'),
  contract(RegOp.CLOSEUPVAL, 'CLOSEUPVAL', 'register', 'unused', 'unused', 'Close captured upvalues at registers A and above.', ['A'], [], 'fallthrough', 'none', 'not-applicable', 'closure'),
  contract(RegOp.PCALL, 'PCALL', 'register', 'count', 'count', 'Protected-call A with B-1 arguments and C-1 results; propagate no inner errors.', ['A', 'A+B'], ['A', 'A+C'], 'call', 'protected-call', 'may-yield', 'results'),
  contract(RegOp.XPCALL, 'XPCALL', 'register', 'count', 'count', 'Protected-call A with error handler A+1, B-1 arguments, and C-1 results.', ['A', 'A+1', 'A+B'], ['A', 'A+C'], 'call', 'protected-call', 'may-yield', 'results'),
  contract(RegOp.ITERPREP, 'ITERPREP', 'register', 'unused', 'unused', 'Prepare generalized iteration at A+1 through A+3.', ['A+1'], ['A+1', 'A+2', 'A+3'], 'fallthrough', 'propagate', 'may-yield', 'results'),
  contract(RegOp.LOADKX, 'LOADKX', 'register', 'unused', 'unused', 'Load constant indexed by following EXTRAARG into A.', [], ['A'], 'fallthrough', 'none', 'not-applicable'),
  contract(RegOp.EXTRAARG, 'EXTRAARG', 'immediate', 'unused', 'unused', 'Supply an extended operand for the previous instruction.', [], [], 'fallthrough', 'none', 'not-applicable', 'none'),
  contract(RegOp.FUSED_TEST_JMP, 'FUSED_TEST_JMP', 'register', 'unused', 'flag', 'Fused truthiness test and relative jump; displacement is in the following JMP slot.', ['A'], [], 'conditional-jump', 'none', 'not-applicable'),
  contract(RegOp.FUSED_EQ_JMP, 'FUSED_EQ_JMP', 'flag', 'register-or-constant', 'register-or-constant', 'Fused equality test and relative jump; displacement is in the following JMP slot.', ['B', 'C'], [], 'conditional-jump', 'propagate', 'may-yield'),
  contract(RegOp.FUSED_LT_JMP, 'FUSED_LT_JMP', 'flag', 'register-or-constant', 'register-or-constant', 'Fused less-than test and relative jump; displacement is in the following JMP slot.', ['B', 'C'], [], 'conditional-jump', 'propagate', 'may-yield'),
  contract(RegOp.FUSED_LE_JMP, 'FUSED_LE_JMP', 'flag', 'register-or-constant', 'register-or-constant', 'Fused less-than-or-equal test and relative jump; displacement is in the following JMP slot.', ['B', 'C'], [], 'conditional-jump', 'propagate', 'may-yield'),
  contract(RegOp.FUSED_TESTSET_JMP, 'FUSED_TESTSET_JMP', 'register', 'register', 'flag', 'Fused truthiness test, move, and relative jump.', ['B'], ['A'], 'conditional-jump', 'none', 'not-applicable'),
  contract(RegOp.FUSED_GGET, 'FUSED_GGET', 'register', 'constant', 'label', 'Fused global read and relative jump when the result is usable.', ['global'], ['A'], 'conditional-jump', 'propagate', 'may-yield', 'results'),
  contract(RegOp.FUSED_LOADKK, 'FUSED_LOADKK', 'register', 'constant', 'constant', 'Fused constant load and related constant operation.', [], ['A'], 'fallthrough', 'propagate', 'may-yield', 'results'),
  contract(RegOp.FUSED_MOVE_MOVE, 'FUSED_MOVE_MOVE', 'register', 'register', 'register', 'Fused move pair; destinations are determined by generated handler.', ['B', 'C'], ['A', 'A+1']),
  contract(RegOp.FUSED_SELF_CALL, 'FUSED_SELF_CALL', 'register', 'register', 'count', 'Fused method lookup and call.', ['B'], ['A', 'A+1'], 'call', 'propagate', 'may-yield', 'results'),
  contract(RegOp.FUSED_GGET_CALL, 'FUSED_GGET_CALL', 'register', 'constant', 'count', 'Fused global read and call.', ['global'], ['A'], 'call', 'propagate', 'may-yield', 'results'),
  contract(RegOp.FUSED_LOADK_RET, 'FUSED_LOADK_RET', 'register', 'constant', 'count', 'Fused constant load and return.', [], ['A'], 'return', 'none', 'not-applicable', 'results'),
  contract(RegOp.FUSED_MOVE_RET, 'FUSED_MOVE_RET', 'register', 'register', 'count', 'Fused move and return.', ['B'], ['A'], 'return', 'none', 'not-applicable', 'results'),
  contract(RegOp.DOT3, 'DOT3', 'register', 'register-or-constant', 'register-or-constant', 'Three-term dot product; remaining factors are in the two following EXTRAARG slots.', ['B', 'C'], ['A'], 'fallthrough', 'propagate', 'may-yield'),
  contract(RegOp.SDF_R, 'SDF_R', 'register', 'register-or-constant', 'register-or-constant', 'Square root of sum of three squares with optional subtraction; remaining operands are in the following EXTRAARG slot.', ['B', 'C'], ['A'], 'fallthrough', 'propagate', 'may-yield'),
  contract(RegOp.LOADK_IDX, 'LOADK_IDX', 'register', 'constant', 'register-or-constant', 'Load string constant B and index it with C in one step.', ['C'], ['A'], 'fallthrough', 'propagate', 'may-yield'),
  contract(RegOp.CALL1, 'CALL1', 'register', 'count', 'count', 'Call A with zero arguments and store C-1 results; zero count is dynamic.', ['A'], ['A', 'A+C'], 'call', 'propagate', 'may-yield', 'results'),
  contract(RegOp.CALL2, 'CALL2', 'register', 'count', 'count', 'Call A with one argument and store C-1 results; zero count is dynamic.', ['A', 'A+1'], ['A', 'A+C'], 'call', 'propagate', 'may-yield', 'results'),
  contract(RegOp.CALL3, 'CALL3', 'register', 'count', 'count', 'Call A with two arguments and store C-1 results; zero count is dynamic.', ['A', 'A+1', 'A+2'], ['A', 'A+C'], 'call', 'propagate', 'may-yield', 'results'),
]

export function regInstructionContract(opcode: RegOp): VMInstructionContract {
  const found = REG_INSTRUCTION_MODEL[opcode]
  if (!found || found.opcode !== opcode) throw new Error(`missing instruction contract for opcode ${opcode}`)
  return found
}

export type { RegInstruction }
export { RegOp, REG_OPCODE_COUNT }
