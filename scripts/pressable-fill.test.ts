import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './lib/repo-root.ts';

const SRC = join(repoRoot(), 'apps/mobile/src');

/**
 * Controls that are square on purpose, by their file: the blocks a row uncovers as it is swiped, which
 * fill its height from edge to edge.
 */
const SQUARE: readonly string[] = ['ui/components/swipe-row.tsx'];

/** Every screen and component file of the app, without the tests and the fixtures. */
function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return entry.name.startsWith('__') ? [] : sources(path);
    return entry.name.endsWith('.tsx') && !/\.(test|fixtures)\.tsx$/.test(entry.name) ? [path] : [];
  });
}

type Control = {
  /** The opening tag, up to the `>` that ends it. */
  tag: string;
  /** What the control holds, up to its closing tag; empty for one that closes itself. */
  held: string;
};

/** The C-Pressables of a file. */
function pressablesIn(code: string): Control[] {
  return code
    .split(/<Pressable(?=\s)/)
    .slice(1)
    .map((rest) => {
      let depth = 0;
      for (let at = 0; at < rest.length; at += 1) {
        const char = rest.charAt(at);
        if (char === '{') depth += 1;
        else if (char === '}') depth -= 1;
        else if (char === '>' && depth === 0) {
          const end = rest.indexOf('</Pressable>');
          const closed = rest.charAt(at - 1) === '/' || end < 0;
          return { tag: rest.slice(0, at), held: closed ? '' : rest.slice(at + 1, end) };
        }
      }
      return { tag: rest, held: '' };
    });
}

const FILLS =
  /\b(?:hover=(?:"fill"|\{[^}]*'fill')|feedback=(?:"(?:fill|moveAndFill)"|\{[^}]*'(?:fill|moveAndFill)'))/;
/** The grounds of a hovered and a pressed control: one that paints them itself fills as well. */
const PAINTS = /\.(?:hoverBg|pressedBg)\b/;
const ZERO = /\bradius\.none\b|(?<![\w.])0(?![\w.])/;

/** True where a control asks for no corner: with the token, a zero, or a name of the file that holds one. */
function isSquare(tag: string, code: string): boolean {
  const asked = /\bradius=\{([^}]*)\}/.exec(tag)?.[1];
  if (asked === undefined) return false;
  if (ZERO.test(asked)) return true;
  const name = /^\s*(\w+)\s*$/.exec(asked)?.[1];
  if (name === undefined) return false;
  const given = new RegExp(`\\b${name}\\b(?::[^=;\\n]+)? = ([^;\\n]+)`, 'g');
  return [...code.matchAll(given)].some(([, value = '']) => ZERO.test(value));
}

function squareFillsIn(code: string): Control[] {
  return pressablesIn(code).filter(
    ({ tag, held }) => (FILLS.test(tag) || PAINTS.test(held)) && isSquare(tag, code),
  );
}

describe('the fill of a pressed or hovered control', () => {
  it('finds a square fill, however the control asks for it', () => {
    const square = [
      // Whatever its handlers hold.
      '<Pressable hover="fill" onPress={() => { go(1 > 0); }} radius={radius.none}><View/></Pressable>',
      '<Pressable feedback="fill" radius={0} />',
      // By a name the file gives the zero.
      'const corner = radius.none;\n<Pressable hover="fill" radius={corner} />',
      'const { corner = radius.none } = useContext(Box);\n<Pressable hover="fill" radius={corner} />',
      // Painted by what the control holds.
      '<Pressable radius={radius.none}>{(s) => <View style={s.hovered ? { backgroundColor: theme.color.hoverBg } : null} />}</Pressable>',
    ];
    for (const code of square) expect(squareFillsIn(code), code).toHaveLength(1);
    const fine = [
      '<Pressable hover="fill" radius={radius.tile} />',
      '<Pressable hover="fill" />',
      '<Pressable hover="none" feedback="none" radius={radius.none}><View/></Pressable>',
      'const corner = radius.tile;\n<Pressable hover="fill" radius={corner} />',
    ];
    for (const code of fine) expect(squareFillsIn(code), code).toEqual([]);
  });

  it('has round corners, but for the files listed, and each of those is still square', () => {
    const files = sources(SRC);
    expect(files.length).toBeGreaterThan(0);
    const square = files
      .filter((path) => squareFillsIn(readFileSync(path, 'utf8')).length > 0)
      .map((path) => relative(SRC, path));
    expect(square).toEqual([...SQUARE]);
  });
});
