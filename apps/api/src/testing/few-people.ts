// The five rule on a whole answer (INV-75): neither a sum in it nor the difference of its sums is what
// fewer than five people gave or were paid.

/** A sum in an answer: a value, or an array's values of one field added up. */
type Sum = { cents: number; from: string };

const CENTS_KEY = /cents$/i;

function add(sums: Map<number, string>, cents: number, from: string): void {
  if (cents !== 0 && !sums.has(cents)) {
    sums.set(cents, from);
  }
}

/** Every amount under `node`, by its path with array places left out. */
function amounts(node: unknown, path: string, sums: Map<number, string>): Map<string, number> {
  const totals = new Map<string, number>();
  const take = (from: Map<string, number>) => {
    for (const [at, cents] of from) {
      totals.set(at, (totals.get(at) ?? 0) + cents);
    }
  };
  if (Array.isArray(node)) {
    for (const entry of node) {
      take(amounts(entry, path, sums));
    }
    for (const [at, cents] of totals) {
      add(sums, cents, `the sum of ${at}`);
    }
    return totals;
  }
  if (typeof node !== 'object' || node === null) {
    return totals;
  }
  for (const [key, value] of Object.entries(node)) {
    const at = `${path}.${key}`;
    if (typeof value === 'number' && CENTS_KEY.test(key)) {
      add(sums, value, at);
      totals.set(at, (totals.get(at) ?? 0) + value);
    } else {
      take(amounts(value, at, sums));
    }
  }
  return totals;
}

/** The dollar amounts a page prints, as `sumsIn` reads an answer's. */
export function amountsInPage(html: string): Array<{ cents: number }> {
  return [...html.matchAll(/\$([\d,]+)(?:\.(\d\d))?/g)].map((match) => ({
    cents: Number((match[1] ?? '').replaceAll(',', '')) * 100 + Number(match[2] ?? 0),
  }));
}

function sumsIn(answer: unknown): Sum[] {
  const sums = new Map<number, string>();
  amounts(answer, '', sums);
  return [...sums].map(([cents, from]) => ({ cents, from }));
}

/**
 * Where `answer` does not keep to the rule for an amount of `secrets`, which rest on fewer than five
 * people: a sum of the answer, or one sum less one to four others. Empty when it keeps to it.
 * Fixture amounts should be odd ones, so that no two sums meet by chance.
 */
export function waysToWorkOut(
  answer: unknown,
  secrets: Readonly<Record<string, number>>,
): string[] {
  const sums = sumsIn(answer);
  const pairs = new Map<number, [Sum, Sum | null]>();
  pairs.set(0, [{ cents: 0, from: '' }, null]);
  for (const [i, a] of sums.entries()) {
    pairs.set(a.cents, [a, null]);
    for (const b of sums.slice(i + 1)) {
      if (!pairs.has(a.cents + b.cents)) {
        pairs.set(a.cents + b.cents, [a, b]);
      }
    }
  }
  return Object.entries(secrets).flatMap(([name, secret]) => {
    for (const whole of sums) {
      const rest = whole.cents - secret;
      for (const [cents, first] of pairs) {
        const second = pairs.get(rest - cents);
        if (second !== undefined) {
          const taken = [...first, ...second].flatMap((s) =>
            s === null || s.cents === 0 ? [] : [s],
          );
          if (taken.some((s) => s === whole) || new Set(taken).size !== taken.length) {
            continue;
          }
          return [[`${name}: ${whole.from}`, ...taken.map((s) => s.from)].join(' less ')];
        }
      }
    }
    return [];
  });
}
