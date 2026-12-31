import { describe, expect, it } from 'vitest';
import { FULL_ACCOUNT } from './full-account.ts';
import { MemberArgsError, memberMarkdown, missedMemberLimits, parseMemberArgs } from './member.ts';
import type { MemberLoad, MemberReport } from './member.ts';

describe('the arguments', () => {
  it('have five loads and the full account by default', () => {
    expect(parseMemberArgs([])).toEqual({ loads: 5, likes: 4, size: FULL_ACCOUNT, out: null });
  });

  it.each([
    [['--loads', '0']],
    [['--likes', 'x']],
    [['--follows', '100']],
    [['--out']],
    [['--base-url', 'https://staging.example.test']],
  ])('are refused when they are wrong or name another place: %j', (argv) => {
    expect(() => parseMemberArgs(argv)).toThrow(MemberArgsError);
  });
});

const load = (standsMs: number | null, appMs: number | null, failed = 0): MemberLoad => ({
  standsMs,
  appMs,
  requests: 40,
  failed,
  scriptsMs: 2_000,
  answers: [],
});
const report = (campaigns: MemberLoad[]): MemberReport => ({
  size: FULL_ACCOUNT,
  browser: '1',
  pages: [
    { page: 'Explore', loads: [load(400, 4_000), load(500, 5_000), load(900, 4_500)] },
    { page: 'Campaigns', loads: campaigns },
  ],
  likesAsked: 3,
  likes: [
    { filledMs: 40, savedMs: 400 },
    { filledMs: 60, savedMs: 900 },
    { filledMs: 50, savedMs: 500 },
  ],
});

describe('the report', () => {
  it('gives the middle and the slowest of each time, and marks a page over the limit', () => {
    const slow = report([load(3_200, 3_200), load(3_001, 3_001, 2), load(2_900, 2_900)]);
    const text = memberMarkdown(slow);
    expect(text).toContain('| Explore | 0.50 | 0.90 | 4.50 | 5.00 | 40 | 0 | no |');
    expect(text).toContain('| Campaigns | 3.00 | 3.20 | 3.00 | 3.20 | 40 | 2 | **yes** |');
    expect(text).toContain('| the heart is drawn filled | 50 | 60 |');
    expect(text).toContain("| the server's answer is there | 500 | 900 |");
    expect(missedMemberLimits(slow)).toEqual(['Campaigns: stands after 3001 ms']);
  });

  it('does not pass when a like was not saved', () => {
    expect(missedMemberLimits({ ...report([load(500, 900)]), likesAsked: 4 })).toEqual([
      'likes: 3 of 4 were saved',
    ]);
  });

  it('passes at exactly the limit', () => {
    expect(missedMemberLimits(report([load(3_000, 3_500)]))).toEqual([]);
  });

  it('does not pass where a load never got there, even when the others did', () => {
    const broken = report([load(500, 900), load(500, null), load(500, 900)]);
    expect(missedMemberLimits(broken)).toEqual(['Campaigns: a load never got there']);
    expect(memberMarkdown(broken)).toContain('| Campaigns | 0.50 | 0.50 | - | - | 40 | 0 | no |');
  });
});
