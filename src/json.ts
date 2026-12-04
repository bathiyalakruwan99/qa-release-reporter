// JSON.parse exposes the source token so Python's int/float distinction survives parsing.
export class JsonFloat {
  constructor(readonly value: number) {}
}

export function parse_json(text: string): unknown {
  return JSON.parse(text, (_key, value: unknown, context?: { source?: string }) => {
    if (typeof value !== "number") return value;
    const token = context!.source!;
    if (/[.eE]/.test(token)) return new JsonFloat(value);
    return Number.isSafeInteger(value) ? value + 0 : BigInt(token);
  });
}

export function float_text(value: number): string {
  if (!Number.isFinite(value)) return value < 0 ? "-inf" : "inf";
  if (Object.is(value, -0)) return "-0.0";
  const magnitude = Math.abs(value);
  if (magnitude >= 1e16 || (magnitude > 0 && magnitude < 1e-4)) {
    return value.toExponential().replace(/e([+-])(\d)$/, (_suffix, sign, digit) => "e" + sign + "0" + digit);
  }
  return Number.isInteger(value) ? value.toFixed(1) : String(value);
}

function repr_string(value: string): string {
  const quote = value.includes("'") && !value.includes('"') ? '"' : "'";
  const escapes = new Map([["\n", "\\n"], ["\r", "\\r"], ["\t", "\\t"]]);
  const escaped = Array.from(value, (character) => {
    if (character === quote || character === "\\") return "\\" + character;
    if (escapes.has(character)) return escapes.get(character);
    if (character === " " || !/[\p{C}\p{Z}]/u.test(character)) return character;
    const point = character.codePointAt(0)!;
    const [prefix, width] = point <= 0xff ? ["x", 2] : point <= 0xffff ? ["u", 4] : ["U", 8];
    return "\\" + prefix + point.toString(16).padStart(width, "0");
  });
  return quote + escaped.join("") + quote;
}

export function python_repr(value: unknown): string {
  if (value === null) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "string") return repr_string(value);
  if (value instanceof JsonFloat) return float_text(value.value);
  if (Array.isArray(value)) return "[" + value.map(python_repr).join(", ") + "]";
  if (typeof value === "object") {
    return "{" + Object.entries(value).map(([key, item]) => repr_string(key) + ": " + python_repr(item)).join(", ") + "}";
  }
  return String(value);
}

export function stringify_json(value: unknown, depth = 0): string {
  if (value instanceof JsonFloat) return float_text(value.value);
  if (typeof value === "bigint") return String(value);
  if (value === null || typeof value !== "object") return JSON.stringify(value);

  const indent = "  ".repeat(depth + 1);
  const format = (item: unknown) => stringify_json(item, depth + 1);
  const array = Array.isArray(value);
  const items = array
    ? value.map(format)
    : Array.from(value instanceof Map ? value : Object.entries(value),
      ([key, item]) => JSON.stringify(key) + ": " + format(item));
  const [open, close] = array ? ["[", "]"] : ["{", "}"];
  if (!items.length) return open + close;
  return open + "\n" + indent + items.join(",\n" + indent) + "\n" + "  ".repeat(depth) + close;
}
