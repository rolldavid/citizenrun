import { describe, expect, it } from 'vitest';
import { linkMinutesName, printedNameParts } from './minutes-people.ts';
import type { MinutesHolder } from './minutes-people.ts';

const ALPHA = 'openstates:ocd-person/00000000-0000-4000-8000-000000000001';
const BRAVO = 'openstates:ocd-person/00000000-0000-4000-8000-000000000002';
const OTHER_ALPHA = 'openstates:ocd-person/00000000-0000-4000-8000-000000000003';

function holder(
  person: string,
  name: string,
  since: string | null = '2024-01-02',
  until: string | null = null,
): MinutesHolder {
  const last = name.split(' ').at(-1) ?? null;
  return {
    person,
    office: `fixture-city-council-${person.slice(-1)}`,
    name,
    lastName: last,
    since,
    until,
  };
}

const MEETING = { meetingDate: '2026-01-13', today: '2026-03-01', aliases: null } as const;

describe('rule P1', () => {
  it('a unique family name in the body links with basis minutes_unique_surname', () => {
    const holders = [holder(ALPHA, 'Fixture Alpha'), holder(BRAVO, 'Fixture Bravo')];
    for (const name of ['Councilmember Alpha', 'Fixture Alpha', 'F. Alpha', 'Alpha, Fixture']) {
      expect(linkMinutesName({ ...MEETING, name, holders }), name).toEqual({
        kind: 'linked',
        person: ALPHA,
        basis: 'minutes_unique_surname',
      });
    }
  });

  it('two holders sharing it queue the name', () => {
    const holders = [holder(ALPHA, 'Fixture Alpha'), holder(OTHER_ALPHA, 'Second Alpha')];
    expect(linkMinutesName({ ...MEETING, name: 'Member Alpha', holders })).toEqual({
      kind: 'queued',
      reason: 'shared_family_name',
    });
  });

  it('a holder who began after the meeting is not linked', () => {
    const holders = [holder(ALPHA, 'Fixture Alpha', '2026-02-01')];
    expect(linkMinutesName({ ...MEETING, name: 'Fixture Alpha', holders })).toEqual({
      kind: 'queued',
      reason: 'no_holder',
    });
  });

  it('with no start known, only a meeting within a year of the run links', () => {
    const holders = [holder(ALPHA, 'Fixture Alpha', null)];
    expect(linkMinutesName({ ...MEETING, name: 'Fixture Alpha', holders }).kind).toBe('linked');
    expect(
      linkMinutesName({ ...MEETING, meetingDate: '2024-12-01', name: 'Fixture Alpha', holders }),
    ).toEqual({ kind: 'queued', reason: 'no_holder' });
  });

  it('a given initial that disagrees queues the name', () => {
    const holders = [holder(ALPHA, 'Fixture Alpha'), holder(BRAVO, 'Fixture Bravo')];
    expect(linkMinutesName({ ...MEETING, name: 'B. Alpha', holders })).toEqual({
      kind: 'queued',
      reason: 'given_name_disagrees',
    });
    expect(linkMinutesName({ ...MEETING, name: 'Other Alpha', holders })).toEqual({
      kind: 'queued',
      reason: 'given_name_disagrees',
    });
  });

  it('a title alone queues the name', () => {
    expect(linkMinutesName({ ...MEETING, name: 'Mayor', holders: [] })).toEqual({
      kind: 'queued',
      reason: 'title_only',
    });
    expect(printedNameParts('Vice Mayor')).toBeNull();
  });

  it('a reviewed alias links a holder of the body, and only a holder', () => {
    const holders = [holder(ALPHA, 'Fixture Alpha'), holder(OTHER_ALPHA, 'Second Alpha')];
    const aliases = [{ source_name: 'Member Alpha', person: OTHER_ALPHA }];
    expect(linkMinutesName({ ...MEETING, aliases, name: 'Member  Alpha', holders })).toEqual({
      kind: 'linked',
      person: OTHER_ALPHA,
      basis: 'alias',
    });
    expect(
      linkMinutesName({
        ...MEETING,
        aliases,
        name: 'Member Alpha',
        holders: [holder(ALPHA, 'Fixture Alpha')],
      }),
    ).toEqual({ kind: 'queued', reason: 'alias_not_in_body' });
  });

  it('a departed holder links before and on until, and does not link after until', () => {
    const holders = [holder(ALPHA, 'Fixture Alpha', '2023-01-01', '2026-12-31')];
    const run = { today: '2027-01-15', aliases: null, holders, name: 'Fixture Alpha' };
    expect(linkMinutesName({ ...run, meetingDate: '2026-12-01' })).toEqual({
      kind: 'linked',
      person: ALPHA,
      basis: 'minutes_unique_surname',
    });
    expect(linkMinutesName({ ...run, meetingDate: '2026-12-31' })).toEqual({
      kind: 'linked',
      person: ALPHA,
      basis: 'minutes_unique_surname',
    });
    expect(linkMinutesName({ ...run, meetingDate: '2027-01-01' })).toEqual({
      kind: 'queued',
      reason: 'no_holder',
    });
    expect(linkMinutesName({ ...run, meetingDate: '2022-12-31' })).toEqual({
      kind: 'queued',
      reason: 'no_holder',
    });
  });

  it('a departed holder with unknown start links within a year of until and never after until', () => {
    const holders = [holder(ALPHA, 'Fixture Alpha', null, '2026-12-31')];
    const run = { today: '2027-10-01', aliases: null, holders, name: 'Fixture Alpha' };
    expect(linkMinutesName({ ...run, meetingDate: '2026-06-01' })).toEqual({
      kind: 'linked',
      person: ALPHA,
      basis: 'minutes_unique_surname',
    });
    expect(linkMinutesName({ ...run, meetingDate: '2026-12-31' })).toEqual({
      kind: 'linked',
      person: ALPHA,
      basis: 'minutes_unique_surname',
    });
    expect(linkMinutesName({ ...run, meetingDate: '2027-01-01' })).toEqual({
      kind: 'queued',
      reason: 'no_holder',
    });
    expect(linkMinutesName({ ...run, meetingDate: '2025-12-30' })).toEqual({
      kind: 'queued',
      reason: 'no_holder',
    });
  });

  it('handover boundary separates outgoing and incoming members sharing a family name', () => {
    const outgoing = holder(ALPHA, 'Fixture Alpha', '2023-01-01', '2026-12-31');
    const incoming = holder(OTHER_ALPHA, 'Second Alpha', '2027-01-01', null);
    const run = { today: '2027-02-01', aliases: null, holders: [outgoing, incoming] };
    expect(linkMinutesName({ ...run, meetingDate: '2026-12-01', name: 'Member Alpha' })).toEqual({
      kind: 'linked',
      person: ALPHA,
      basis: 'minutes_unique_surname',
    });
    expect(linkMinutesName({ ...run, meetingDate: '2026-12-31', name: 'Member Alpha' })).toEqual({
      kind: 'linked',
      person: ALPHA,
      basis: 'minutes_unique_surname',
    });
    expect(linkMinutesName({ ...run, meetingDate: '2027-01-01', name: 'Member Alpha' })).toEqual({
      kind: 'linked',
      person: OTHER_ALPHA,
      basis: 'minutes_unique_surname',
    });
  });

  it('same-day handover queues an ambiguous shared family name instead of guessing', () => {
    const outgoing = holder(ALPHA, 'Fixture Alpha', '2023-01-01', '2027-01-01');
    const incoming = holder(OTHER_ALPHA, 'Second Alpha', '2027-01-01', null);
    const run = { today: '2027-02-01', aliases: null, holders: [outgoing, incoming] };
    expect(linkMinutesName({ ...run, meetingDate: '2026-12-31', name: 'Member Alpha' })).toEqual({
      kind: 'linked',
      person: ALPHA,
      basis: 'minutes_unique_surname',
    });
    expect(linkMinutesName({ ...run, meetingDate: '2027-01-01', name: 'Member Alpha' })).toEqual({
      kind: 'queued',
      reason: 'shared_family_name',
    });
    expect(linkMinutesName({ ...run, meetingDate: '2027-01-02', name: 'Member Alpha' })).toEqual({
      kind: 'linked',
      person: OTHER_ALPHA,
      basis: 'minutes_unique_surname',
    });
  });

  it('multiple holding windows for one person link across both terms without ambiguity', () => {
    const prior = holder(ALPHA, 'Fixture Alpha', '2023-01-01', '2026-12-31');
    const current = holder(ALPHA, 'Fixture Alpha', '2027-01-01', null);
    const run = { today: '2027-02-01', aliases: null, holders: [prior, current] };
    expect(linkMinutesName({ ...run, meetingDate: '2026-12-01', name: 'Fixture Alpha' })).toEqual({
      kind: 'linked',
      person: ALPHA,
      basis: 'minutes_unique_surname',
    });
    expect(linkMinutesName({ ...run, meetingDate: '2027-01-15', name: 'Fixture Alpha' })).toEqual({
      kind: 'linked',
      person: ALPHA,
      basis: 'minutes_unique_surname',
    });
  });
});
