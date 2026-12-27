import { describe, expect, it } from 'vitest';
import {
  analyzeRosterAlarms,
  formatRosterAlarmsDetail,
  isJoinedOfficeTitle,
  type RosterAlarmHolding,
  type RosterAlarmOffice,
} from './roster-alarms.ts';

function office(
  slug: string,
  title: string,
  opts?: Partial<Omit<RosterAlarmOffice, 'slug' | 'title'>>,
): [string, RosterAlarmOffice] {
  return [
    slug,
    {
      slug,
      title,
      jurisdictionKey: opts?.jurisdictionKey ?? 'census:173713',
      jurisdictionKind: opts?.jurisdictionKind ?? 'county',
      seats: opts?.seats ?? 1,
      placeholder: opts?.placeholder ?? false,
    },
  ];
}

function holding(
  officeKey: string,
  name: string,
  opts?: Partial<Omit<RosterAlarmHolding, 'officeKey' | 'name'>>,
): RosterAlarmHolding {
  return {
    kind: opts?.kind ?? 'directory',
    ...(opts?.directory === undefined ? {} : { directory: opts.directory }),
    officeKey,
    name,
    first: opts?.first ?? null,
    middle: opts?.middle ?? null,
    last: opts?.last ?? null,
    suffix: opts?.suffix ?? null,
  };
}

describe('roster integrity alarms', () => {
  it('flags joined county row-office titles accurately without false positives on single roles', () => {
    expect(isJoinedOfficeTitle('Carbon County Prothonotary and Clerk of Courts')).toBe(true);
    expect(
      isJoinedOfficeTitle(
        "Crawford County Register of Wills, Recorder of Deeds and Clerk of Orphans' Court",
      ),
    ).toBe(true);
    expect(isJoinedOfficeTitle('Alger County Clerk and Register of Deeds')).toBe(true);
    expect(isJoinedOfficeTitle('Alameda County Sheriff-Coroner')).toBe(true);

    expect(isJoinedOfficeTitle('Adams County Prothonotary')).toBe(false);
    expect(isJoinedOfficeTitle('Adams County Clerk of Courts')).toBe(false);
    expect(isJoinedOfficeTitle('Adams County Recorder of Deeds')).toBe(false);
    expect(isJoinedOfficeTitle('Adams County Treasurer')).toBe(false);
  });

  it('raises a two-names-on-one-office alarm when two distinct people land on a single-seat office', () => {
    const offices = new Map<string, RosterAlarmOffice>([
      office(
        'pa-crawford-county-register-of-wills-recorder-of-deeds-and-clerk-of-orphans-court',
        "Crawford County Register of Wills, Recorder of Deeds and Clerk of Orphans' Court",
        { jurisdictionKey: 'census:187190' },
      ),
      office('pa-adams-county-prothonotary', 'Adams County Prothonotary', {
        jurisdictionKey: 'census:173713',
      }),
    ]);

    const report = analyzeRosterAlarms({
      state: 'PA',
      offices,
      holdings: [
        holding(
          'pa-crawford-county-register-of-wills-recorder-of-deeds-and-clerk-of-orphans-court',
          'Beth M. Forbes',
          {
            directory: 'pa-pacourts-clerks',
            first: 'Beth',
            middle: 'M.',
            last: 'Forbes',
          },
        ),
        holding(
          'pa-crawford-county-register-of-wills-recorder-of-deeds-and-clerk-of-orphans-court',
          'Marlo B. Urey',
          {
            directory: 'pa-proda-recorders',
            first: 'Marlo',
            middle: 'B.',
            last: 'Urey',
          },
        ),
        holding('pa-adams-county-prothonotary', 'Beverly Boyd', {
          directory: 'pa-pacourts-clerks',
          first: 'Beverly',
          last: 'Boyd',
        }),
      ],
    });

    expect(report.counts).toEqual({
      alarm_two_names_one_office: 1,
      alarm_two_names_one_office_joined: 1,
      alarm_one_name_two_offices: 0,
    });
    expect(report.twoNamesOnOneOffice).toEqual([
      {
        state: 'PA',
        officeKey:
          'pa-crawford-county-register-of-wills-recorder-of-deeds-and-clerk-of-orphans-court',
        officeTitle:
          "Crawford County Register of Wills, Recorder of Deeds and Clerk of Orphans' Court",
        jurisdictionKey: 'census:187190',
        jurisdictionKind: 'county',
        distinctPeople: 2,
        sources: ['pa-pacourts-clerks', 'pa-proda-recorders'],
        joinedTitle: true,
        needsPageReview: true,
      },
    ]);

    const detail = formatRosterAlarmsDetail(report);
    expect(detail).toContain('state=PA');
    expect(detail).toContain('two_names_one_office=1');
    expect(detail).toContain('joined_two_names=1');
    expect(detail).toContain(
      'pa-crawford-county-register-of-wills-recorder-of-deeds-and-clerk-of-orphans-court[joined:pa-pacourts-clerks+pa-proda-recorders]',
    );
    // Zero-PII: raw person names never appear in run-report detail.
    expect(detail).not.toContain('Forbes');
    expect(detail).not.toContain('Urey');
  });

  it('compares parsed name parts so Last, First, middle initials, and hyphenated surnames match', () => {
    const offices = new Map<string, RosterAlarmOffice>([
      office('pa-wyoming-county-register', 'Wyoming County Register of Wills', {
        jurisdictionKey: 'census:173744',
      }),
      office('pa-snyder-county-prothonotary', 'Snyder County Prothonotary', {
        jurisdictionKey: 'census:111857',
      }),
    ]);

    const report = analyzeRosterAlarms({
      state: 'PA',
      offices,
      holdings: [
        holding('pa-wyoming-county-register', 'Dennis Montross', {
          directory: 'pa-pacourts-clerks',
          first: 'Dennis',
          last: 'Montross',
        }),
        holding('pa-wyoming-county-register', 'Montross, Dennis L.', {
          directory: 'pa-proda-recorders',
        }),
        holding('pa-snyder-county-prothonotary', 'Jane Doe-Smith', {
          directory: 'list-a',
          first: 'Jane',
          last: 'Doe-Smith',
        }),
        holding('pa-snyder-county-prothonotary', 'Doe Smith, Jane', {
          directory: 'list-b',
        }),
      ],
    });

    expect(report.counts).toEqual({
      alarm_two_names_one_office: 0,
      alarm_two_names_one_office_joined: 0,
      alarm_one_name_two_offices: 0,
    });
  });

  it('does not raise two-names-on-one-office for multi-seat boards or placeholder offices', () => {
    const offices = new Map<string, RosterAlarmOffice>([
      office('pa-adams-county-commissioners', 'Adams County Commissioners', { seats: 3 }),
      office('pa-allegheny-county-governing-body', 'Allegheny County Governing Body', {
        seats: 1,
        placeholder: true,
      }),
    ]);

    const report = analyzeRosterAlarms({
      state: 'PA',
      offices,
      holdings: [
        holding('pa-adams-county-commissioners', 'Alice Carter', {
          directory: 'list-a',
          first: 'Alice',
          last: 'Carter',
        }),
        holding('pa-adams-county-commissioners', 'Bob Evans', {
          directory: 'list-a',
          first: 'Bob',
          last: 'Evans',
        }),
        holding('pa-allegheny-county-governing-body', 'Clara Diaz', {
          directory: 'list-a',
          first: 'Clara',
          last: 'Diaz',
        }),
        holding('pa-allegheny-county-governing-body', 'David Foster', {
          directory: 'list-b',
          first: 'David',
          last: 'Foster',
        }),
      ],
    });

    expect(report.counts.alarm_two_names_one_office).toBe(0);
  });

  it('flags one person on two offices in the same jurisdiction but never across different places', () => {
    const offices = new Map<string, RosterAlarmOffice>([
      office(
        'pa-adams-county-register-of-wills',
        "Adams County Register of Wills and Clerk of Orphans' Court",
        {
          jurisdictionKey: 'census:173713',
        },
      ),
      office('pa-adams-county-recorder-of-deeds', 'Adams County Recorder of Deeds', {
        jurisdictionKey: 'census:173713',
      }),
      office('pa-blair-county-sheriff', 'Blair County Sheriff', {
        jurisdictionKey: 'census:111836',
      }),
      office('pa-butler-county-sheriff', 'Butler County Sheriff', {
        jurisdictionKey: 'census:173717',
      }),
    ]);

    const report = analyzeRosterAlarms({
      state: 'PA',
      offices,
      holdings: [
        holding('pa-adams-county-register-of-wills', 'Karen Heflin', {
          directory: 'pa-pacourts-clerks',
          first: 'Karen',
          last: 'Heflin',
        }),
        holding('pa-adams-county-recorder-of-deeds', 'Heflin, Karen', {
          directory: 'pa-proda-recorders',
        }),
        holding('pa-blair-county-sheriff', 'John Smith', {
          directory: 'sheriff-list',
          first: 'John',
          last: 'Smith',
        }),
        holding('pa-butler-county-sheriff', 'John Smith', {
          directory: 'sheriff-list',
          first: 'John',
          last: 'Smith',
        }),
      ],
    });

    expect(report.counts).toEqual({
      alarm_two_names_one_office: 0,
      alarm_two_names_one_office_joined: 0,
      alarm_one_name_two_offices: 1,
    });
    expect(report.oneNameOnTwoOffices).toEqual([
      {
        state: 'PA',
        jurisdictionKey: 'census:173713',
        jurisdictionKind: 'county',
        officeKeys: ['pa-adams-county-recorder-of-deeds', 'pa-adams-county-register-of-wills'],
        officeCount: 2,
        sources: ['pa-pacourts-clerks', 'pa-proda-recorders'],
      },
    ]);

    const detail = formatRosterAlarmsDetail(report);
    expect(detail).toContain('one_name_two_offices=1');
    expect(detail).toContain('pa-adams-county-recorder-of-deeds+pa-adams-county-register-of-wills');
    expect(detail).not.toContain('Heflin');
  });
});
