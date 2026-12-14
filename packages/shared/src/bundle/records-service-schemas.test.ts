import { describe, expect, it } from 'vitest';
import {
  BCommitteeSeatSchema,
  BLegislativeCommitteeSchema,
  BMemberAttendanceSchema,
} from './records-service-schemas.ts';

// Fixture rows: the keys have the shapes of L-record-keys and name no real member.
const ORG = 'ocd-organization/5b8e8d4c-1f2a-4b3c-9d4e-5f6a7b8c9d0e';

const committee = {
  source_key: 'congress-committee:HSAG',
  scope: 'US',
  chamber: 'house',
  parent_key: null,
  classification: 'committee',
  name: 'Committee on Agriculture',
  url: 'https://agriculture.house.gov/',
  source_url: 'https://unitedstates.github.io/congress-legislators/committees-current.yaml',
  checked_at: '2026-12-13T06:43:00.000Z',
};

const seat = {
  source_key: 'congress-committee:HSAG|bioguide:X000001',
  committee_key: 'congress-committee:HSAG',
  person_key: 'bioguide:X000001',
  role: 'ranking_member',
  role_as_written: 'Ranking Member',
  side: 'minority',
  rank: 1,
  sources: ['congress-committee-membership', 'house-clerk-members'],
  conflict: false,
  checked_at: '2026-12-13T06:43:00.000Z',
};

const attendance = {
  source_key: 'us-house|bioguide:X000001|c119',
  body_key: 'us-house',
  person_key: 'bioguide:X000001',
  period_key: 'c119',
  period_kind: 'congress',
  period_from: '2025-01-03',
  period_to: '2026-12-12',
  roll_calls_held: 20,
  recorded: 19,
  present: 18,
  missed: 1,
  excused: null,
  complete: true,
  source_url: 'https://voteview.com/data',
  as_of: '2026-12-12',
};

function messages(result: { success: boolean; error?: { issues: { message: string }[] } }) {
  return result.error?.issues.map((issue) => issue.message) ?? [];
}

describe('BLegislativeCommitteeSchema', () => {
  it('accepts a committee and a subcommittee with its parent', () => {
    expect(BLegislativeCommitteeSchema.safeParse(committee).success).toBe(true);
    expect(
      BLegislativeCommitteeSchema.safeParse({
        ...committee,
        source_key: 'congress-committee:HSAG15',
        parent_key: 'congress-committee:HSAG',
        classification: 'subcommittee',
        name: 'Subcommittee on Forestry',
        url: null,
      }).success,
    ).toBe(true);
    expect(
      BLegislativeCommitteeSchema.safeParse({
        ...committee,
        source_key: `openstates:${ORG}`,
        scope: 'TX',
        chamber: 'lower',
      }).success,
    ).toBe(true);
  });

  it('a subcommittee with no parent_key fails', () => {
    const result = BLegislativeCommitteeSchema.safeParse({
      ...committee,
      source_key: 'congress-committee:HSAG15',
      classification: 'subcommittee',
    });
    expect(result.success).toBe(false);
    expect(messages(result)).toContain('legislative_committees_parent_check');
  });

  it('a committee with a parent fails', () => {
    const result = BLegislativeCommitteeSchema.safeParse({
      ...committee,
      parent_key: 'congress-committee:HSAG',
    });
    expect(messages(result)).toContain('legislative_committees_parent_check');
  });

  it('refuses a key outside the two forms, a lower-case scope, a plain-http page and an unknown field', () => {
    expect(
      messages(
        BLegislativeCommitteeSchema.safeParse({
          ...committee,
          source_key: 'congress-committee:HSAGX',
        }),
      ),
    ).toContain('legislative_committees_source_key_check');
    expect(BLegislativeCommitteeSchema.safeParse({ ...committee, scope: 'us' }).success).toBe(
      false,
    );
    expect(
      BLegislativeCommitteeSchema.safeParse({ ...committee, url: 'http://agriculture.house.gov/' })
        .success,
    ).toBe(false);
    expect(
      BLegislativeCommitteeSchema.safeParse({ ...committee, chamber: 'assembly' }).success,
    ).toBe(false);
    expect(BLegislativeCommitteeSchema.safeParse({ ...committee, name: '' }).success).toBe(false);
    expect(BLegislativeCommitteeSchema.safeParse({ ...committee, extra: 1 }).success).toBe(false);
  });
});

describe('BCommitteeSeatSchema', () => {
  it('accepts a seat with two sources and one with no role title, side or rank', () => {
    expect(BCommitteeSeatSchema.safeParse(seat).success).toBe(true);
    expect(
      BCommitteeSeatSchema.safeParse({
        ...seat,
        role: 'member',
        role_as_written: null,
        side: null,
        rank: null,
        sources: ['openstates-people'],
      }).success,
    ).toBe(true);
  });

  it('a seat with empty sources fails', () => {
    expect(BCommitteeSeatSchema.safeParse({ ...seat, sources: [] }).success).toBe(false);
  });

  it('refuses a key that is not the committee and person keys, a rank of 0 and an unknown role', () => {
    expect(
      messages(BCommitteeSeatSchema.safeParse({ ...seat, source_key: 'bioguide:X000001' })),
    ).toContain('source_key must be the committee seat key');
    expect(BCommitteeSeatSchema.safeParse({ ...seat, rank: 0 }).success).toBe(false);
    expect(BCommitteeSeatSchema.safeParse({ ...seat, role: 'co_chair' }).success).toBe(false);
    expect(BCommitteeSeatSchema.safeParse({ ...seat, side: 'neither' }).success).toBe(false);
    expect(BCommitteeSeatSchema.safeParse({ ...seat, sources: ['Not An Id'] }).success).toBe(false);
    expect(
      BCommitteeSeatSchema.safeParse({ ...seat, role_as_written: 'x'.repeat(121) }).success,
    ).toBe(false);
  });
});

describe('BMemberAttendanceSchema', () => {
  it('excused null with present + missed = recorded passes', () => {
    expect(BMemberAttendanceSchema.safeParse(attendance).success).toBe(true);
  });

  it('an attendance row whose present + missed + excused differs from recorded fails', () => {
    const result = BMemberAttendanceSchema.safeParse({ ...attendance, excused: 1 });
    expect(result.success).toBe(false);
    expect(messages(result)).toContain('member_attendance_counts_check');
    expect(
      BMemberAttendanceSchema.safeParse({ ...attendance, present: 17, missed: 1, excused: 1 })
        .success,
    ).toBe(true);
  });

  it('complete true at 18 of 20 fails and at 19 of 20 passes', () => {
    const at18 = BMemberAttendanceSchema.safeParse({
      ...attendance,
      recorded: 18,
      present: 17,
      missed: 1,
      complete: true,
    });
    expect(messages(at18)).toContain('member_attendance_complete_check');
    expect(
      BMemberAttendanceSchema.safeParse({
        ...attendance,
        recorded: 18,
        present: 17,
        missed: 1,
        complete: false,
      }).success,
    ).toBe(true);
    expect(BMemberAttendanceSchema.safeParse({ ...attendance, complete: true }).success).toBe(true);
    expect(
      messages(BMemberAttendanceSchema.safeParse({ ...attendance, complete: false })),
    ).toContain('member_attendance_complete_check');
  });

  it('a period kind must match its key', () => {
    expect(
      messages(BMemberAttendanceSchema.safeParse({ ...attendance, period_kind: 'session' })),
    ).toContain('member_attendance_key_check');
    expect(
      BMemberAttendanceSchema.safeParse({
        ...attendance,
        source_key: 'us-house|bioguide:X000001|term',
        period_key: 'term',
        period_kind: 'term',
      }).success,
    ).toBe(true);
    expect(
      messages(
        BMemberAttendanceSchema.safeParse({
          ...attendance,
          source_key: 'us-house|bioguide:X000001|term',
          period_key: 'term',
          period_kind: 'session',
        }),
      ),
    ).toContain('member_attendance_key_check');
    expect(
      BMemberAttendanceSchema.safeParse({
        ...attendance,
        source_key: 'tx-house|openstates:p|s89-1-',
        body_key: 'tx-house',
        person_key: 'openstates:p',
        period_key: 's89-1-',
        period_kind: 'session',
      }).success,
    ).toBe(true);
  });

  it('refuses no roll calls held, recorded above held, reversed dates and a wrong key', () => {
    expect(
      messages(
        BMemberAttendanceSchema.safeParse({
          ...attendance,
          roll_calls_held: 0,
          recorded: 0,
          present: 0,
          missed: 0,
          complete: true,
        }),
      ),
    ).toContain('member_attendance_counts_check');
    expect(
      messages(
        BMemberAttendanceSchema.safeParse({
          ...attendance,
          recorded: 21,
          present: 20,
          complete: true,
        }),
      ),
    ).toContain('member_attendance_counts_check');
    expect(
      messages(BMemberAttendanceSchema.safeParse({ ...attendance, period_to: '2025-01-02' })),
    ).toContain('member_attendance_dates_check');
    expect(
      messages(
        BMemberAttendanceSchema.safeParse({
          ...attendance,
          source_key: 'us-house|bioguide:X000001',
        }),
      ),
    ).toContain('source_key must be the attendance key');
    expect(BMemberAttendanceSchema.safeParse({ ...attendance, excused: -1 }).success).toBe(false);
  });
});
