import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  DE_SCHOOL_BOARDS,
  DE_SCHOOL_BOARDS_URL,
  canonicalDeSchoolDistrict,
  parseDeSchoolBoardsJson,
  readDeSchoolBoards,
} from './de-school-boards.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-22',
    now: new Date('2026-12-22T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'application/json',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Delaware school boards open-data adapter', () => {
  it('canonicalizes Delaware school district names including Red Clay Consolidated', () => {
    expect(canonicalDeSchoolDistrict('Red Clay')).toBe('Red Clay Consolidated School District');
    expect(canonicalDeSchoolDistrict('Colonial')).toBe('Colonial School District');
    expect(canonicalDeSchoolDistrict('Indian River')).toBe('Indian River School District');
  });

  it('parses district, dual-member, and deduplicated at-large board members cleanly', () => {
    const payload = JSON.stringify([
      {
        objectid: '1',
        name: 'Red Clay',
        nom_dist: 'A',
        district_board_member_1: 'Dr. Jordan Mercer',
      },
      {
        objectid: '2',
        name: 'Milford',
        nom_dist: 'A',
        district_board_member_1: 'Casey M. Vance',
        at_large_board_member_1: 'Morgan Quinn-Reyes',
      },
      {
        objectid: '3',
        name: 'Milford',
        nom_dist: 'B',
        district_board_member_1: 'Taylor Ellis, Sr.',
        at_large_board_member_1: 'Morgan Quinn-Reyes',
      },
      {
        objectid: '4',
        name: 'Indian River',
        nom_dist: '1',
        district_board_member_1: 'Avery Parker',
        district_board_member_2: 'Riley Rowan',
      },
    ]);
    const parsed = parseDeSchoolBoardsJson(
      payload,
      { sourceUrl: DE_SCHOOL_BOARDS_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.unit.name, r.seat, r.holder?.full])).toEqual([
      ['Indian River School District', 'District 1', 'Avery Parker'],
      ['Indian River School District', 'District 1', 'Riley Rowan'],
      ['Milford School District', 'At-Large', 'Morgan Quinn-Reyes'],
      ['Milford School District', 'District A', 'Casey M. Vance'],
      ['Milford School District', 'District B', 'Taylor Ellis, Sr.'],
      ['Red Clay Consolidated School District', 'District A', 'Jordan Mercer'],
    ]);
  });

  it('fails closed when fewer than all 16 Delaware school districts are returned', async () => {
    const payload = JSON.stringify([
      {
        objectid: '1',
        name: 'Colonial',
        nom_dist: 'A',
        district_board_member_1: 'Jordan Mercer',
      },
    ]);
    const ctx = mockContext({ [DE_SCHOOL_BOARDS_URL]: { status: 200, body: payload } });
    expect(await readDeSchoolBoards(ctx)).toEqual({
      kind: 'format',
      directory: DE_SCHOOL_BOARDS.key,
      url: DE_SCHOOL_BOARDS_URL,
    });
  });
});
