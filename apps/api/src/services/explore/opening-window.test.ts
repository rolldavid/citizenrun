import type { WindowOffice } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { OfficeListRow } from './list-offices.ts';
import type { OfficeListCursor } from './office-list-cursor.ts';
import { blendOffices, windowOf, windowedRows } from './opening-window.ts';

// The first offices of Explore with no issue filter: the repeating four, and the pages through them.

let made = 0;
/** `count` offices, each of its own state and kind unless `kind` says otherwise. */
function offices(name: string, count: number, kind: Partial<WindowOffice> = {}): WindowOffice[] {
  return Array.from({ length: count }, (_unused, index) => {
    made += 1;
    return {
      id: `${name}${String(index)}`,
      state: `S${String(made)}`,
      officeTypeId: `t${String(made)}`,
      ...kind,
    };
  });
}

const blend = (input: Partial<Parameters<typeof blendOffices>[0]>): string[] =>
  blendOffices({
    liked: [],
    complete: [],
    general: [],
    places: 8,
    mixed: false,
    ...input,
  }).map((office) => office.id);

describe('blendOffices', () => {
  it('gives the first and third of four places to liked issues, which take turns', () => {
    const liked = [offices('a', 9), offices('b', 9), offices('c', 9)];
    expect(blend({ liked, complete: offices('full', 9), general: offices('g', 9) })).toEqual([
      'a0', 'full0', 'b0', 'full1', 'c0', 'full2', 'a1', 'full3',
    ]); // prettier-ignore
  });

  it('has each office once, though it is of several issues and complete', () => {
    const [one, two, three, four] = offices('x', 4) as [
      WindowOffice,
      WindowOffice,
      WindowOffice,
      WindowOffice,
    ];
    const ids = blend({
      liked: [
        [one, two],
        [one, three],
      ],
      complete: [one, two, four],
      general: [four, three, two, one],
    });
    expect(ids).toEqual(['x0', 'x1', 'x2', 'x3']);
  });

  it('fills the place of an issue that has no more offices from the other issues at once', () => {
    const liked = [offices('a', 1), offices('b', 4), []];
    expect(blend({ liked, complete: offices('full', 9) })).toEqual([
      'a0', 'full0', 'b0', 'full1', 'b1', 'full2', 'b2', 'full3',
    ]); // prettier-ignore
  });

  it('with no like it gives the complete records, then the general order', () => {
    expect(blend({ complete: offices('full', 3), general: offices('g', 9) })).toEqual([
      'full0', 'full1', 'full2', 'g0', 'g1', 'g2', 'g3', 'g4',
    ]); // prettier-ignore
  });

  it('with nothing complete it alternates liked issues and the general order', () => {
    expect(blend({ liked: [offices('a', 9)], general: offices('g', 9), places: 4 })).toEqual([
      'a0', 'g0', 'a1', 'g1',
    ]); // prettier-ignore
  });

  it('holds what there is when there is little, and nothing when there is nothing', () => {
    expect(blend({ liked: [offices('a', 5)] })).toEqual(['a0', 'a1', 'a2', 'a3', 'a4']);
    expect(blend({})).toEqual([]);
  });

  it('mixed, it passes over the third office of a state while another fits', () => {
    const liked = [[...offices('same', 6, { state: 'ZX' }), ...offices('other', 3)]];
    expect(blend({ liked, places: 5, mixed: true })).toEqual([
      'same0', 'same1', 'other0', 'other1', 'other2',
    ]); // prettier-ignore
    // When no other is left the liked issue still has its place.
    expect(blend({ liked: [offices('same', 4, { state: 'ZX' })], mixed: true })).toHaveLength(4);
  });
});

const uuid = (n: number): string => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const row = (n: number): OfficeListRow => ({
  id: uuid(n),
  resume: { v: 1, s: 'opportunity', k: 100 - n, id: uuid(n), p: false },
});

describe('windowedRows', () => {
  const window = { ids: [1, 2, 3, 4, 5].map(uuid), revision: '0123456789abcdef' };
  const others = [11, 12, 13, 14, 15, 16, 17].map(row);
  const rest = (cursor: OfficeListCursor | null, limit: number) => {
    const from = cursor === null ? 0 : others.findIndex((other) => other.id === cursor.id) + 1;
    return Promise.resolve({
      rows: others.slice(from, from + limit),
      hasMore: from + limit < others.length,
    });
  };

  it.each([1, 2, 3, 4, 5, 6, 7, 11, 12, 40])(
    'pages of %i read every office once, in order',
    async (limit) => {
      const read: string[] = [];
      let cursor: OfficeListCursor | null = null;
      for (let page = 0; page < 40; page += 1) {
        const got: Awaited<ReturnType<typeof windowedRows>> = await windowedRows(
          window,
          { cursor, limit },
          rest,
        );
        expect(got.rows.length).toBeLessThanOrEqual(limit);
        read.push(...got.rows.map((office) => office.id));
        cursor = got.rows.at(-1)?.resume ?? null;
        if (!got.hasMore) {
          break;
        }
        expect(cursor?.b?.r).toBe(window.revision);
      }
      expect(read).toEqual([...window.ids, ...others.map((office) => office.id)]);
    },
  );
});

describe('windowOf', () => {
  const window = { ids: [uuid(1)], revision: '0123456789abcdef' };
  const OTHER = 'fedcba9876543210';
  const cursor = (r?: string, n: number | 'past' = 1): OfficeListCursor => ({
    ...row(1).resume,
    ...(r === undefined ? {} : { b: { n, r } }),
  });

  it('takes a cursor of the same window, and none', () => {
    for (const isVisitor of [false, true]) {
      expect(windowOf(null, window, isVisitor)).toBe(window);
      expect(windowOf(cursor(window.revision), window, isVisitor)).toBe(window);
      expect(windowOf(cursor(), null, isVisitor)).toBeNull();
    }
  });

  it('refuses one of another window, one made with none, and one where none belongs', () => {
    const refused = [
      [cursor(OTHER), window, false],
      [cursor(OTHER, 'past'), window, false],
      [cursor(), window, false],
      [cursor(), window, true],
      [cursor(window.revision), null, false],
      [cursor(window.revision), null, true],
    ] as const;
    for (const [at, under, isVisitor] of refused) {
      expect(() => windowOf(at, under, isVisitor)).toThrow(ApiError);
    }
  });

  it('lets a visitor go on past another window with nothing left out, and begin again inside it', () => {
    expect(windowOf(cursor(OTHER), window, true)).toBe('again');
    expect(windowOf(cursor(OTHER, 'past'), window, true)).toEqual({ ids: [], revision: OTHER });
  });
});
