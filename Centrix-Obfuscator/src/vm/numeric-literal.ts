export function decodeNumericLiteral(value: string): number {
  const text = value.replace(/_/g, "");
  const hex = /^0x([0-9a-f]*)(?:\.([0-9a-f]*))?(?:p([+-]?\d+))?$/i.exec(text);
  if (hex && (hex[1] || hex[2])) {
    const digits = hex[1] + (hex[2] || "");
    const exponent = Number(hex[3] || 0) - 4 * (hex[2]?.length || 0);
    const significand = BigInt(`0x${digits}`);
    if (significand === 0n) return 0;
    const bits = significand.toString(2).length;
    const scale = exponent + bits - 1;
    if (scale > 1023) return Infinity;
    if (scale < -1075) return 0;
    const shift = Math.max(bits - 53, -1074 - exponent, 0);
    let rounded = significand;
    if (shift > 0) {
      const amount = BigInt(shift);
      rounded = significand >> amount;
      const remainder = significand - (rounded << amount);
      const half = 1n << (amount - 1n);
      if (remainder > half || (remainder === half && (rounded & 1n) !== 0n)) rounded++;
    }
    return Number(rounded) * 2 ** (exponent + shift);
  }
  const result = Number(text);
  if (Number.isNaN(result)) throw new Error(`Invalid numeric literal: ${value}`);
  return result;
}
