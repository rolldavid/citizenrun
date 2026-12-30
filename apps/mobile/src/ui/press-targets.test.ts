import { describe, expect, it } from 'vitest';

// A press target hands its handlers the event of the press. A function a caller handed over takes
// nothing, so the event must stop at the target: C-Pressable does that for every control, and the
// few surfaces below that are no control hold a platform press target of their own. The design
// system's files are read as text.
const files = import.meta.glob('./**/*.tsx', { query: '?raw', import: 'default', eager: true });

/** The files that may hold the platform's own press target, each for the reason given. */
const OWN_PRESS_TARGETS: readonly string[] = [
  './components/pressable.tsx', // C-Pressable itself
  './components/popover.tsx', // the backdrop, no control and no Tab stop
  './components/message-bubble.tsx', // the bubble's long press, beside its More button
  './components/composer.tsx', // the frame around the input
  './components/growing-field.tsx', // the frame around an input that grows
  './components/field-frame.tsx', // the frame around an input
];

const NATIVE_IMPORT = /import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+'react-native';/g;
const PRESS_TARGET_NAMES = /\b(?:Pressable|Touchable\w*)\b/;
/** A press handler given as a bare name or a member, not a function written in place. */
const PASSED_ON = /\bon(?:Press|LongPress)=\{\s*([A-Za-z_$][\w$.?]*)\s*\}/g;

function sources(): [string, string][] {
  return Object.entries(files).flatMap(([path, text]) =>
    typeof text === 'string' && !path.endsWith('.test.tsx') && !path.endsWith('.fixtures.tsx')
      ? [[path, text] as [string, string]]
      : [],
  );
}

/** Each opening tag of the platform's press target, whole: a `>` inside a prop's braces ends nothing. */
function nativeTags(text: string): string[] {
  const tags: string[] = [];
  for (const match of text.matchAll(/<NativePressable\b/g)) {
    let depth = 0;
    let end = match.index;
    for (; end < text.length; end += 1) {
      const char = text[end];
      if (char === '{') depth += 1;
      else if (char === '}') depth -= 1;
      else if (char === '>' && depth === 0) break;
    }
    tags.push(text.slice(match.index, end + 1));
  }
  return tags;
}

function importsPressTarget(text: string): boolean {
  for (const match of text.matchAll(NATIVE_IMPORT)) {
    if (PRESS_TARGET_NAMES.test(match[1] ?? '')) return true;
  }
  return false;
}

describe('press targets of the design system', () => {
  it('finds the design system’s files', () => {
    expect(sources().length).toBeGreaterThan(100);
    for (const path of OWN_PRESS_TARGETS) {
      expect(Object.keys(files), path).toContain(path);
    }
  });

  it('only the listed files hold the platform’s own press target', () => {
    const holders = sources()
      .filter(([, text]) => importsPressTarget(text))
      .map(([path]) => path)
      .sort();
    expect(holders).toEqual([...OWN_PRESS_TARGETS].sort());
  });

  it('a platform press target is never handed a function that came from outside the file', () => {
    // Each handler of a platform press target is written in place or is a function of the file,
    // declared with no parameter, so nothing a caller handed over can be given the event.
    for (const path of OWN_PRESS_TARGETS) {
      if (path === './components/pressable.tsx') continue;
      const text = files[path];
      if (typeof text !== 'string') throw new Error(`${path} was not read`);
      const native = nativeTags(text);
      expect(native.length, path).toBeGreaterThan(0);
      for (const tag of native) {
        expect(tag, path).toMatch(/\bon(?:Press|LongPress)=/);
        for (const handed of tag.matchAll(PASSED_ON)) {
          const name = handed[1] ?? '';
          const declaredHere = new RegExp(`const ${name} = \\(\\): void =>`).test(text);
          expect(declaredHere, `${path}: ${name}`).toBe(true);
        }
      }
    }
  });
});
