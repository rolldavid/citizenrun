import { daysUntil } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  CITY_KEY,
  COUNTY_KEY,
  CRAWL_NOW,
  STATE_KEY,
  ZZ_JURISDICTIONS,
  ZZ_OFFICES,
  ZZ_CRAWL_ELECTIONS,
  ZZ_TRACKS,
  zzInputs,
} from '../__fixtures__/s06/zz-crawl.ts';
import { COMMISSION, COUNCIL_1, SHERIFF } from '../__fixtures__/s05/zz-elections.ts';
import {
  contestRefKey,
  contestRefsFor,
  officeLabel,
  officeRefsFor,
  parseContestRefKey,
  toQueueRefs,
  urgencyDays,
} from './refs.ts';
import type { ContestScope } from './refs.ts';

function jurisdiction(key: string) {
  const found = ZZ_JURISDICTIONS.find((j) => j.source_key === key);
  if (found === undefined) throw new Error(key);
  return found;
}

function office(slug: string) {
  const found = ZZ_OFFICES.find((o) => o.slug === slug);
  if (found === undefined) throw new Error(slug);
  return found;
}

describe('refs', () => {
  it('office labels follow the ref key rule', () => {
    expect(officeLabel(office(COMMISSION), jurisdiction(COUNTY_KEY))).toBe(
      'Fixture County Board of Commissioners, Fixture County, 5 seats',
    );
    expect(officeLabel(office(SHERIFF), jurisdiction(COUNTY_KEY))).toBe(
      'Fixture County Sheriff, Fixture County, 1 seat',
    );
    expect(officeRefsFor([COUNTY_KEY], zzInputs()).map((ref) => ref.key)).toEqual([
      COMMISSION,
      SHERIFF,
    ]);
  });

  it('contest refs group elections by date, kind and track within 365 days', () => {
    const refs = contestRefsFor(
      { kind: 'jurisdiction_kind', value: 'county' },
      zzInputs(),
      CRAWL_NOW,
    );
    expect(refs).toEqual([
      {
        key: 'contest|2026-11-03|general|independent|county',
        label: '2026-11-03 general, independent filers',
      },
      {
        key: 'contest|2026-11-03|general|write_in|county',
        label: '2026-11-03 general, write_in filers',
      },
    ]);
    // 365 days ahead is inside the horizon; 366 is not.
    const at365 = new Date('2025-11-03T12:00:00.000Z');
    const at366 = new Date('2025-11-02T12:00:00.000Z');
    expect(daysUntil('2026-11-03', 'America/New_York', at365)).toBe(365);
    expect(daysUntil('2026-11-03', 'America/New_York', at366)).toBe(366);
    const sheriffOnly = zzInputs({
      offices: [office(SHERIFF)],
      elections: ZZ_CRAWL_ELECTIONS.filter(
        (e) => e.office_key === SHERIFF && e.election_date === '2026-11-03',
      ),
    });
    expect(
      contestRefsFor({ kind: 'jurisdiction', key: COUNTY_KEY }, sheriffOnly, at365).map(
        (r) => r.key,
      ),
    ).toContain(`contest|2026-11-03|general|independent|jur:${COUNTY_KEY}`);
    expect(contestRefsFor({ kind: 'jurisdiction', key: COUNTY_KEY }, sheriffOnly, at366)).toEqual(
      [],
    );
    // The state scope holds the state jurisdiction's offices only.
    expect(contestRefsFor({ kind: 'state' }, zzInputs(), CRAWL_NOW).map((r) => r.key)).toEqual([
      'contest|2026-11-03|general|independent|state',
      'contest|2026-11-03|general|write_in|state',
    ]);
  });

  it('a contest key round-trips through parseContestRefKey', () => {
    const scopes: ContestScope[] = [
      { kind: 'state' },
      { kind: 'jurisdiction_kind', value: 'school_district' },
      { kind: 'jurisdiction', key: COUNTY_KEY },
      { kind: 'jurisdiction', key: 'party:ZZ:99001:democratic' },
    ];
    for (const scope of scopes) {
      const key = contestRefKey('2027-11-02', 'general', 'nonpartisan', scope);
      expect(parseContestRefKey(key)).toEqual({
        date: '2027-11-02',
        kind: 'general',
        track: 'nonpartisan',
        scope,
      });
    }
    expect(parseContestRefKey('contest|2027-11-02|general|nonpartisan|jur:')).toBeNull();
    expect(parseContestRefKey('contest|2027-11-02|midterm|nonpartisan|state')).toBeNull();
    expect(parseContestRefKey('office|2027-11-02|general|nonpartisan|state')).toBeNull();
  });

  it('urgency is days to the earliest closing date ahead, null when none', () => {
    // The write-in track closed yesterday (2026-05-31) and is skipped; the independent one closes
    // 2026-06-30, 29 days ahead.
    expect(ZZ_TRACKS.some((t) => t.closes_on === '2026-05-31')).toBe(true);
    expect(urgencyDays([COUNTY_KEY], zzInputs(), CRAWL_NOW)).toBe(
      daysUntil('2026-06-30', 'America/New_York', CRAWL_NOW),
    );
    expect(urgencyDays([COUNTY_KEY], zzInputs(), CRAWL_NOW)).toBe(29);
    // The city's next election is 2027-11-02, over 365 days ahead: no urgency.
    expect(urgencyDays([CITY_KEY], zzInputs(), CRAWL_NOW)).toBeNull();
    expect(urgencyDays([STATE_KEY], zzInputs(), new Date('2026-07-01T12:00:00.000Z'))).toBeNull();
    expect(urgencyDays([CITY_KEY], zzInputs(), new Date('2027-01-04T12:00:00.000Z'))).toBe(
      daysUntil('2027-06-15', 'America/New_York', new Date('2027-01-04T12:00:00.000Z')),
    );
    expect(officeRefsFor([CITY_KEY], zzInputs()).map((r) => r.key)).toEqual([COUNCIL_1]);
  });

  it('refs are numbered offices first, then contests', () => {
    const refs = toQueueRefs(
      [
        { key: 'b-office', label: 'B' },
        { key: 'a-office', label: 'A' },
      ],
      [{ key: 'contest|2026-11-03|general|independent|state', label: 'C' }],
    );
    expect(refs.map((r) => [r.ref, r.kind, r.key])).toEqual([
      ['o1', 'office', 'b-office'],
      ['o2', 'office', 'a-office'],
      ['c1', 'contest', 'contest|2026-11-03|general|independent|state'],
    ]);
    const many = Array.from({ length: 250 }, (_, i) => ({ key: `o-${String(i)}`, label: 'x' }));
    const capped = toQueueRefs(many, [{ key: 'c', label: 'c' }]);
    expect(capped).toHaveLength(200);
    expect(capped.at(-1)?.ref).toBe('c1');
  });
});
