import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './lib/repo-root.ts';

const SRC = join(repoRoot(), 'apps/mobile/src');

/** A control whose fill is still square, by its file; an entry goes when the control is rounded. */
const SQUARE: readonly string[] = ['features/explore/map/controls/jump-control.tsx'];

/** Every screen and component file of the app, without the tests and the fixtures. */
function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return entry.name.startsWith('__') ? [] : sources(path);
    return entry.name.endsWith('.tsx') && !/\.(test|fixtures)\.tsx$/.test(entry.name) ? [path] : [];
  });
}

/** The opening tags of a file's C-Pressables, each up to the `>` that ends it. */
function pressablesIn(code: string): string[] {
  return code
    .split(/<Pressable(?=\s)/)
    .slice(1)
    .map((rest) => {
      let depth = 0;
      for (let at = 0; at < rest.length; at += 1) {
        const char = rest.charAt(at);
        if (char === '{') depth += 1;
        else if (char === '}') depth -= 1;
        else if (char === '>' && depth === 0) return rest.slice(0, at);
      }
      return rest;
    });
}

const FILLS =
  /\b(?:hover=(?:"fill"|\{[^}]*'fill')|feedback=(?:"(?:fill|moveAndFill)"|\{[^}]*'(?:fill|moveAndFill)'))/;
const NO_CORNER = /\bradius=\{[^}]*(?:radius\.none|\b0\b)/;

describe('the fill of a pressed or hovered control', () => {
  it('reads the opening tag of a control, whatever its handlers hold', () => {
    const [tag] = pressablesIn(
      '<Pressable hover="fill" onPress={() => { go(1 > 0); }} radius={radius.none}><View/>',
    );
    expect(tag).toMatch(FILLS);
    expect(tag).toMatch(NO_CORNER);
  });

  it('has round corners: no control that fills asks for none', () => {
    const square = sources(SRC)
      .filter((path) =>
        pressablesIn(readFileSync(path, 'utf8')).some(
          (tag) => FILLS.test(tag) && NO_CORNER.test(tag),
        ),
      )
      .map((path) => relative(SRC, path))
      .filter((path) => !SQUARE.includes(path));
    expect(square).toEqual([]);
  });
});
