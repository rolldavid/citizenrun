// A reader of GitHub's workflow expressions for the check that a caught-up run does what the
// scheduled one does. What the check knows (the event, the inputs) is worked out; everything else
// stays in the result as text, so that two results can be compared.
//   https://docs.github.com/en/actions/reference/workflows-and-actions/expressions

export type Value = string | number | boolean | null;
/** A value, or the text of what is not known before the run. */
export type Result = { readonly value: Value } | { readonly text: string };

export type Context = {
  /** The value of a name, `undefined` when it is not known. Names come in lower case. */
  readonly lookup: (name: string) => Value | undefined;
};

type Token = { readonly kind: 'string' | 'number' | 'name' | 'sign'; readonly text: string };

const TOKEN =
  /\s*(?:'((?:[^']|'')*)'|(-?\d+(?:\.\d+)?)|([A-Za-z_][\w-]*(?:\.(?:[A-Za-z_][\w-]*|\*))*)|(&&|\|\||==|!=|<=|>=|[!<>()[\],.]))/y;

function tokens(text: string): Token[] {
  const found: Token[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.trimEnd().length) {
    const at = TOKEN.lastIndex;
    const match = TOKEN.exec(text);
    if (match === null) {
      throw new Error(`the expression is not understood at "${text.slice(at, at + 20)}"`);
    }
    const [, quoted, number, name, sign] = match;
    if (quoted !== undefined) {
      found.push({ kind: 'string', text: quoted.replaceAll("''", "'") });
    } else if (number !== undefined) {
      found.push({ kind: 'number', text: number });
    } else if (name !== undefined) {
      found.push({ kind: 'name', text: name });
    } else {
      found.push({ kind: 'sign', text: sign ?? '' });
    }
  }
  return found;
}

const truthy = (value: Value): boolean =>
  value !== null && value !== false && value !== 0 && value !== '';

const toNumber = (value: Value): number =>
  typeof value === 'string' && value.trim() === '' ? 0 : Number(value);

/** GitHub's loose equality: text without its case, different kinds as numbers. */
function same(left: Value, right: Value): boolean {
  if (typeof left === 'string' && typeof right === 'string') {
    return left.toLowerCase() === right.toLowerCase();
  }
  return typeof left === typeof right ? left === right : toNumber(left) === toNumber(right);
}

const show = (result: Result): string =>
  'text' in result
    ? result.text
    : typeof result.value === 'string'
      ? `'${result.value}'`
      : String(result.value);

function call(name: string, args: readonly Result[]): Result {
  const values = args.map((arg) => ('value' in arg ? String(arg.value ?? '') : null));
  const [first, second] = values;
  if (typeof first === 'string' && typeof second === 'string') {
    if (name === 'startsWith') {
      return { value: first.toLowerCase().startsWith(second.toLowerCase()) };
    }
    if (name === 'endsWith') {
      return { value: first.toLowerCase().endsWith(second.toLowerCase()) };
    }
    if (name === 'contains') {
      return { value: first.toLowerCase().includes(second.toLowerCase()) };
    }
  }
  return { text: `${name}(${args.map(show).join(', ')})` };
}

/** Works an expression out. With `condition`, only whether the result holds counts. */
export function evaluate(text: string, context: Context, condition = false): Result {
  const list = tokens(text);
  let at = 0;
  const sign = (wanted: string): boolean => {
    const token = list[at];
    if (token?.kind === 'sign' && token.text === wanted) {
      at += 1;
      return true;
    }
    return false;
  };
  const expect = (wanted: string): void => {
    if (!sign(wanted)) {
      throw new Error(`the expression misses "${wanted}"`);
    }
  };

  function primary(): Result {
    const token = list[at];
    at += 1;
    if (token === undefined) {
      throw new Error('the expression ends too early');
    }
    if (token.kind === 'string') {
      return { value: token.text };
    }
    if (token.kind === 'number') {
      return { value: Number(token.text) };
    }
    if (token.kind === 'sign') {
      if (token.text !== '(') {
        throw new Error(`the expression has "${token.text}" where a value belongs`);
      }
      const inner = or(false);
      expect(')');
      return inner;
    }
    const literal = { true: true, false: false, null: null }[token.text];
    if (literal !== undefined) {
      return { value: literal };
    }
    if (sign('(')) {
      const args: Result[] = [];
      while (!sign(')')) {
        args.push(or(false));
        sign(',');
      }
      return call(token.text, args);
    }
    let name = token.text;
    while (sign('[')) {
      name += `[${show(or(false))}]`;
      expect(']');
      if (sign('.')) {
        name += `.${list[at]?.text ?? ''}`;
        at += 1;
      }
    }
    const value = context.lookup(name.toLowerCase());
    return value === undefined ? { text: name } : { value };
  }

  function not(): Result {
    if (!sign('!')) {
      return primary();
    }
    const inner = not();
    return 'value' in inner ? { value: !truthy(inner.value) } : { text: `!${inner.text}` };
  }

  function compare(): Result {
    const left = not();
    for (const operator of ['==', '!=', '<=', '>=', '<', '>']) {
      if (sign(operator)) {
        const right = not();
        if ('value' in left && 'value' in right && operator.endsWith('=')) {
          if (operator === '==' || operator === '!=') {
            return { value: same(left.value, right.value) === (operator === '==') };
          }
        }
        return { text: `${show(left)} ${operator} ${show(right)}` };
      }
    }
    return left;
  }

  /** `&&` gives its first empty value, `||` its first full one; else the last. */
  function chain(operator: '&&' | '||', next: () => Result, whether: boolean): Result {
    const parts: Result[] = [];
    let decided = false;
    do {
      const part = next();
      if (decided) {
        continue;
      }
      if ('value' in part && truthy(part.value) === (operator === '||')) {
        decided = true;
      }
      parts.push(part);
    } while (sign(operator));
    const last = parts.at(-1) ?? { value: null };
    // A known part before the last that does not decide has no effect.
    const kept = parts.filter((part, index) => 'text' in part || index === parts.length - 1);
    if (whether && 'value' in last) {
      if (decided) {
        return { value: truthy(last.value) };
      }
      kept.pop();
    }
    if (kept.length === 0) {
      return { value: operator === '&&' };
    }
    const [only] = kept;
    return kept.length === 1 && only !== undefined
      ? only
      : { text: `(${kept.map(show).join(` ${operator} `)})` };
  }

  function or(whether: boolean): Result {
    return chain('||', () => chain('&&', compare, whether), whether);
  }

  const result = or(condition);
  if (at < list.length) {
    throw new Error(`the expression goes on after its end: "${list[at]?.text ?? ''}"`);
  }
  return condition && 'value' in result ? { value: truthy(result.value) } : result;
}

/** A text with `${{ }}` in it, each worked out. */
export function fill(text: string, context: Context): string {
  return text.replace(/\$\{\{(.*?)\}\}/gs, (_, inner: string) => {
    const result = evaluate(inner, context);
    return 'value' in result ? String(result.value ?? '') : `\${{ ${result.text} }}`;
  });
}
