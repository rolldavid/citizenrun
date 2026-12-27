import { describe, expect, it } from 'vitest';
import { repoRoot } from '../../lib/paths.ts';
import {
  FIRST_DAY_2027_BY_CHAMBER,
  HELD_LEADER_CHAMBERS,
  leaderSourceFor,
} from '../leaders-states.ts';
import {
  EX_OFFICIO_LG_SENATES,
  PresidingOfficerEntrySchema,
  dayBeforeIso,
  guardPresidingTransition,
  isLieutenantGovernorTitle,
  loadPresidingOfficers,
  presidingAliasesForState,
  validatePresidingSchedule,
} from './presiding.ts';
import type { PresidingOfficerEntry } from './presiding.ts';

const SAMPLE_PERSON = 'openstates:ocd-person/00000000-0000-4000-8000-0000000000a1';
const SAMPLE_PERSON_2 = 'openstates:ocd-person/00000000-0000-4000-8000-0000000000a2';

describe('data/records/presiding.yaml validation', () => {
  it('loads cleanly with every old-session row end-dated, zero Lt. Gov. senates, and zero held chambers', () => {
    const entries = loadPresidingOfficers(repoRoot());
    expect(entries.length).toBeGreaterThanOrEqual(50);

    const problems = validatePresidingSchedule(entries, {
      sessionStarts: FIRST_DAY_2027_BY_CHAMBER,
      continuousChambers: new Set(['fl-senate', 'nj-house', 'nj-senate']),
      heldChambers: HELD_LEADER_CHAMBERS,
    });
    expect(problems).toEqual([]);

    // Explicit sanity checks on key traps.
    expect(entries.some((e) => e.chamber === 'ri-house')).toBe(false);
    expect(entries.some((e) => e.chamber === 'hi-house')).toBe(false);
    expect(entries.some((e) => e.chamber === 'mt-house' || e.chamber === 'mt-senate')).toBe(false);
    expect(entries.some((e) => EX_OFFICIO_LG_SENATES.has(e.chamber))).toBe(false);

    // Nevada Speaker-Designate must not start before the 2027 session opens on 2027-02-01.
    const nvHouse = entries.find((e) => e.chamber === 'nv-house');
    expect(nvHouse?.from).toBe('2027-02-01');
    expect(nvHouse?.to).toBeNull();

    // Old-session rows (e.g. MA, AR, KY, MI House, TX House) carry explicit end dates before 2027.
    const maSenate = entries.find((e) => e.chamber === 'ma-senate');
    expect(maSenate?.to).toBe('2027-01-05');
    const txHouse = entries.find((e) => e.chamber === 'tx-house');
    expect(txHouse?.to).toBe('2027-01-11');
  });

  it('records Alabama organizational session on 2027-01-12, not 2027-02-02', () => {
    expect(leaderSourceFor('al-house')?.firstDay2027).toBe('2027-01-12');
    expect(leaderSourceFor('al-senate')?.firstDay2027).toBe('2027-01-12');
    expect(dayBeforeIso('2027-01-12')).toBe('2027-01-11');
    expect(dayBeforeIso('2027-01-01')).toBe('2026-12-31');
  });
});

describe('PresidingOfficerEntrySchema and schedule guards', () => {
  it('rejects Lieutenant Governor titles and ex officio Lieutenant Governor senates', () => {
    expect(isLieutenantGovernorTitle('Lieutenant Governor')).toBe(true);
    expect(isLieutenantGovernorTitle('Lt. Gov.')).toBe(true);
    expect(isLieutenantGovernorTitle('President of the Senate')).toBe(false);

    const lgSenate = PresidingOfficerEntrySchema.safeParse({
      state: 'MI',
      chamber: 'mi-senate',
      title: 'president',
      person: SAMPLE_PERSON,
      from: '2025-01-08',
      to: '2027-01-12',
    });
    expect(lgSenate.success).toBe(false);

    const lgTitle = PresidingOfficerEntrySchema.safeParse({
      state: 'MA',
      chamber: 'ma-senate',
      titles: ['Lieutenant Governor'],
      person: SAMPLE_PERSON,
      from: '2025-01-01',
      to: '2027-01-05',
    });
    expect(lgTitle.success).toBe(false);
  });

  it('flags old-session rows missing an end date, overruns, non-members, held sources, and overlaps', () => {
    const entries: PresidingOfficerEntry[] = [
      {
        state: 'AL',
        chamber: 'al-house',
        title: 'speaker',
        person: SAMPLE_PERSON,
        from: '2025-02-04',
        to: null,
      },
      {
        state: 'AL',
        chamber: 'al-house',
        title: 'speaker',
        person: SAMPLE_PERSON_2,
        from: '2025-02-04',
        to: '2027-02-01',
      },
      {
        state: 'RI',
        chamber: 'ri-house',
        title: 'speaker',
        person: SAMPLE_PERSON,
        from: '2025-01-02',
        to: '2027-01-04',
      },
    ];
    const problems = validatePresidingSchedule(entries, {
      sessionStarts: FIRST_DAY_2027_BY_CHAMBER,
      heldChambers: HELD_LEADER_CHAMBERS,
      chamberMembers: new Map([['al-house', new Set([SAMPLE_PERSON_2])]]),
    });
    const codes = problems.map((p) => p.code);
    expect(codes).toContain('old_session_missing_end_date');
    expect(codes).toContain('old_session_overruns_new_session');
    expect(codes).toContain('non_member_person');
    expect(codes).toContain('held_source_chamber');
    expect(codes).toContain('overlapping_date_range');
  });

  it('filters out non-member presiding entries in presidingAliasesForState when roster is provided', () => {
    const entries: PresidingOfficerEntry[] = [
      {
        state: 'MA',
        chamber: 'ma-house',
        title: 'speaker',
        person: SAMPLE_PERSON,
        from: '2025-01-01',
        to: '2027-01-05',
      },
    ];
    const chambers = { 'ma-house': 'ocd-organization/house' };
    expect(
      presidingAliasesForState(entries, 'MA', chambers, {
        members: new Map([['ma-house', new Set([SAMPLE_PERSON_2])]]),
      }),
    ).toEqual([]);
    expect(
      presidingAliasesForState(entries, 'MA', chambers, {
        members: new Map([['ma-house', new Set([SAMPLE_PERSON])]]),
      }).length,
    ).toBeGreaterThan(0);
  });
});

describe('guardPresidingTransition old-session and non-member guards', () => {
  it('end-dates old-session pages observed before firstDay2027 and refuses them on or after firstDay2027', () => {
    const before = guardPresidingTransition({
      state: 'AL',
      chamber: 'al-house',
      title: 'speaker',
      rawTitle: 'Speaker of the House',
      person: SAMPLE_PERSON,
      isChamberMember: true,
      firstDayNewSession: '2027-01-12',
      priorSessionStart: '2025-02-04',
      observedOn: '2026-12-27',
      pageSession: 'old',
    });
    expect(before).toEqual({
      allowed: true,
      session: 'old',
      entry: {
        state: 'AL',
        chamber: 'al-house',
        title: 'speaker',
        person: SAMPLE_PERSON,
        from: '2025-02-04',
        to: '2027-01-11',
      },
    });

    // Same old-session page observed on or after Alabama's Jan 12 organization day must NEVER open a 2027 role.
    const onOrAfter = guardPresidingTransition({
      state: 'AL',
      chamber: 'al-house',
      title: 'speaker',
      rawTitle: 'Speaker of the House',
      person: SAMPLE_PERSON,
      isChamberMember: true,
      firstDayNewSession: '2027-01-12',
      priorSessionStart: '2025-02-04',
      observedOn: '2027-01-12',
      pageSession: 'old',
    });
    expect(onOrAfter).toEqual({ allowed: false, reason: 'stale_old_session_page' });

    // Unspecified page with unchanged hash on/after firstDay2027 is also refused.
    const unchanged = guardPresidingTransition({
      state: 'MA',
      chamber: 'ma-house',
      title: 'speaker',
      rawTitle: 'Speaker of the House',
      person: SAMPLE_PERSON,
      isChamberMember: true,
      firstDayNewSession: '2027-01-06',
      priorSessionStart: '2025-01-01',
      observedOn: '2027-01-07',
      pageSession: 'unspecified',
      pageHash: 'aaa111',
      previousSessionHash: 'aaa111',
    });
    expect(unchanged).toEqual({ allowed: false, reason: 'stale_old_session_page' });

    // Once the page hash changes after firstDay2027, it opens the new session role.
    const updated = guardPresidingTransition({
      state: 'MA',
      chamber: 'ma-house',
      title: 'speaker',
      rawTitle: 'Speaker of the House',
      person: SAMPLE_PERSON,
      isChamberMember: true,
      firstDayNewSession: '2027-01-06',
      priorSessionStart: '2025-01-01',
      observedOn: '2027-01-07',
      pageSession: 'unspecified',
      pageHash: 'bbb222',
      previousSessionHash: 'aaa111',
    });
    expect(updated).toMatchObject({
      allowed: true,
      session: 'new',
      entry: { from: '2027-01-06', to: null },
    });
  });

  it('holds Designate titles until firstDayNewSession and blocks held sources and Lieutenant Governors', () => {
    const designate = guardPresidingTransition({
      state: 'NV',
      chamber: 'nv-house',
      title: 'speaker',
      rawTitle: 'Speaker - Designate',
      person: SAMPLE_PERSON,
      isChamberMember: true,
      designate: true,
      firstDayNewSession: '2027-02-01',
      priorSessionStart: '2025-02-01',
      observedOn: '2026-12-27',
      pageSession: 'unspecified',
    });
    expect(designate).toMatchObject({
      allowed: true,
      session: 'new',
      entry: { from: '2027-02-01', to: null },
    });

    const held = guardPresidingTransition({
      state: 'HI',
      chamber: 'hi-house',
      title: 'speaker',
      rawTitle: 'Speaker',
      person: SAMPLE_PERSON,
      isChamberMember: true,
      held: true,
      firstDayNewSession: '2027-01-20',
      priorSessionStart: '2025-01-15',
      observedOn: '2026-12-27',
      pageSession: 'old',
    });
    expect(held).toEqual({ allowed: false, reason: 'source_held' });

    const ltGov = guardPresidingTransition({
      state: 'MI',
      chamber: 'mi-senate',
      title: 'president',
      rawTitle: 'President',
      person: SAMPLE_PERSON,
      isChamberMember: false,
      firstDayNewSession: '2027-01-13',
      priorSessionStart: '2025-01-08',
      observedOn: '2026-12-27',
      pageSession: 'old',
    });
    expect(ltGov).toEqual({ allowed: false, reason: 'lieutenant_governor' });
  });
});
