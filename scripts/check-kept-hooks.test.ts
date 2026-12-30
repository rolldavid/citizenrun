import { describe, expect, it } from 'vitest';
import { complaints, hooksNewEachTime } from './check-kept-hooks.ts';

const FILE = 'src/features/office/data/use-follow.ts';
const hooks = (code: string) => hooksNewEachTime(code, FILE);

// The shape that drew a page without an end: the function given to the first hook calls one that is
// declared after it, and the build then makes that one anew at every drawing.
const FAULTY = `
import { useToggle } from './toggle';
export function useFollow() {
  const follow = useToggle({
    onSuccess: ({ id }: { id: string }) => {
      report(() => { setFollowing(id, true); });
    },
  });
  const setFollowing = (id: string, following: boolean): void => {
    follow.toggle({ id, following });
  };
  return { setFollowing };
}`;

const REPAIRED = `
import { useMemo } from 'react';
import { useToggle } from './toggle';
export function useFollow() {
  const { toggle } = useToggle({
    onSuccess: ({ id }: { id: string }) => {
      report(() => { toggle({ id, following: true }); });
    },
  });
  return useMemo(
    () => ({
      setFollowing: (id: string, following: boolean): void => { toggle({ id, following }); },
    }),
    [toggle],
  );
}`;

// A function that calls itself inside a hook: the compiler leaves the whole hook as it is written.
const SKIPPED = `
import { useCallback } from 'react';
export const useAsk = (ask: (again: () => void) => void) => {
  const open = useCallback(function join(): void { ask(() => { join(); }); }, [ask]);
  return { open };
};`;

describe('hooksNewEachTime', () => {
  it('names a hook whose kept result hangs on a function that is new each time', () => {
    expect(hooks(FAULTY)).toEqual([{ hook: 'useFollow', cause: 'setFollowing' }]);
  });

  it('is quiet about the same hook repaired', () => {
    expect(hooks(REPAIRED)).toEqual([]);
  });

  it('names a hook the compiler leaves out', () => {
    expect(hooks(SKIPPED)).toEqual([{ hook: 'useAsk', cause: 'the result' }]);
  });

  it('is quiet about a hook that hands on a plain value, and about a function that is no hook', () => {
    expect(hooks('export function useCount(rows: string[]) { return rows.length; }')).toEqual([]);
    expect(hooks('export function build(rows: string[]) { return { rows }; }')).toEqual([]);
  });
});

describe('complaints', () => {
  it('has none where the hooks are those of the list', () => {
    expect(complaints(new Map([['src/a.ts useA', 'the result']]), ['src/a.ts useA'])).toEqual([]);
  });

  it('names a hook that is new, and one that must leave the list', () => {
    const wrong = complaints(new Map([['src/b.ts useB', 'open']]), ['src/a.ts useA']);
    expect(wrong).toHaveLength(2);
    expect(wrong[0]).toContain('src/b.ts useB: open is new at every drawing');
    expect(wrong[1]).toContain('src/a.ts useA: is kept now, or gone');
  });
});
