import { describe, expect, it } from 'vitest';
import {
  AGREED_TEXT,
  DOCUMENT_URL,
  OPTIONS,
  answer,
  item,
} from './__fixtures__/minutes/zz-minutes.ts';
import { assembleMinutes } from './minutes-assemble.ts';
import type { MinutesBody } from './minutes-index.ts';
import { linkMinutesName } from './minutes-people.ts';
import { buildMinutesBodyRows } from './minutes-rows.ts';
import { bodyHolders } from './minutes.ts';
import { buildPeopleFacts } from './own-words-people.ts';
import type { PeopleFacts } from './own-words-people.ts';

const JURISDICTION = 'census:999006';
const OTHER_JURISDICTION = 'census:999007';

const BODY: MinutesBody = {
  key: 'legistar:minutes-fixture-town-zz-city-council',
  jurisdiction_key: JURISDICTION,
  name: 'Fixture Town City Council',
  office_type_ids: ['city-council'],
  minutes_url: 'https://fixture-town.example.test/minutes',
  official_hosts: ['fixture-town.example.test'],
  discovered_on: '2026-03-01',
};

function person(n: number): string {
  return `openstates:ocd-person/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

describe('bodyHolders with current and former council members', () => {
  it('includes pastOffices with until so pre-handover votes still link after a member leaves', () => {
    const leaving = person(1);
    const successor = person(2);
    const outsider = person(3);
    const mayor = person(4);

    const facts = buildPeopleFacts({
      fullVersion: 'fixture',
      people: [
        {
          source_key: leaving,
          name: 'Fixture Alpha',
          last_name: 'Alpha',
          party: null,
          website: null,
        },
        {
          source_key: successor,
          name: 'Fixture Bravo',
          last_name: 'Bravo',
          party: null,
          website: null,
        },
        {
          source_key: outsider,
          name: 'Fixture Charlie',
          last_name: 'Charlie',
          party: null,
          website: null,
        },
        {
          source_key: mayor,
          name: 'Fixture Delta',
          last_name: 'Delta',
          party: null,
          website: null,
        },
      ],
      offices: [
        {
          source_key: 'fixture-city-council-1',
          office_type_id: 'city-council',
          jurisdiction_key: JURISDICTION,
        },
        {
          source_key: 'other-city-council-1',
          office_type_id: 'city-council',
          jurisdiction_key: OTHER_JURISDICTION,
        },
        {
          source_key: 'fixture-city-mayor',
          office_type_id: 'mayor',
          jurisdiction_key: JURISDICTION,
        },
      ],
      officeholders: [
        {
          person_key: leaving,
          office_key: 'fixture-city-council-1',
          since: '2023-01-01',
          until: '2026-12-31',
        },
        {
          person_key: successor,
          office_key: 'fixture-city-council-1',
          since: '2027-01-01',
          until: null,
        },
        {
          person_key: outsider,
          office_key: 'other-city-council-1',
          since: '2023-01-01',
          until: '2026-12-31',
        },
        {
          person_key: mayor,
          office_key: 'fixture-city-mayor',
          since: '2023-01-01',
          until: '2026-12-31',
        },
      ],
    });

    const holders = bodyHolders(facts, BODY, 'ZZ');
    expect(holders).toEqual([
      {
        person: leaving,
        office: 'fixture-city-council-1',
        name: 'Fixture Alpha',
        lastName: 'Alpha',
        since: '2023-01-01',
        until: '2026-12-31',
      },
      {
        person: successor,
        office: 'fixture-city-council-1',
        name: 'Fixture Bravo',
        lastName: 'Bravo',
        since: '2027-01-01',
        until: null,
      },
    ]);

    // A council vote on 1 December 2026 still links to the member who left on 31 December 2026.
    expect(
      linkMinutesName({
        name: 'Councilmember Alpha',
        meetingDate: '2026-12-01',
        today: '2027-01-15',
        holders,
        aliases: null,
      }),
    ).toEqual({ kind: 'linked', person: leaving, basis: 'minutes_unique_surname' });

    // On the last day in office, the departing member still links; the incoming successor does not.
    expect(
      linkMinutesName({
        name: 'Councilmember Alpha',
        meetingDate: '2026-12-31',
        today: '2027-01-15',
        holders,
        aliases: null,
      }),
    ).toEqual({ kind: 'linked', person: leaving, basis: 'minutes_unique_surname' });
    expect(
      linkMinutesName({
        name: 'Councilmember Bravo',
        meetingDate: '2026-12-31',
        today: '2027-01-15',
        holders,
        aliases: null,
      }),
    ).toEqual({ kind: 'queued', reason: 'no_holder' });

    // After until (1 January 2027), the departed member no longer links and the successor does.
    expect(
      linkMinutesName({
        name: 'Councilmember Alpha',
        meetingDate: '2027-01-01',
        today: '2027-01-15',
        holders,
        aliases: null,
      }),
    ).toEqual({ kind: 'queued', reason: 'no_holder' });
    expect(
      linkMinutesName({
        name: 'Councilmember Bravo',
        meetingDate: '2027-01-01',
        today: '2027-01-15',
        holders,
        aliases: null,
      }),
    ).toEqual({ kind: 'linked', person: successor, basis: 'minutes_unique_surname' });
  });

  it('links across a handover when outgoing and incoming members share a family name', () => {
    const outgoing = person(1);
    const incoming = person(2);
    const facts = buildPeopleFacts({
      fullVersion: 'fixture',
      people: [
        {
          source_key: outgoing,
          name: 'Alice Alpha',
          last_name: 'Alpha',
          party: null,
          website: null,
        },
        { source_key: incoming, name: 'Bob Alpha', last_name: 'Alpha', party: null, website: null },
      ],
      offices: [
        {
          source_key: 'fixture-city-council-1',
          office_type_id: 'city-council',
          jurisdiction_key: JURISDICTION,
        },
      ],
      officeholders: [
        {
          person_key: outgoing,
          office_key: 'fixture-city-council-1',
          since: '2023-01-01',
          until: '2026-12-31',
        },
        {
          person_key: incoming,
          office_key: 'fixture-city-council-1',
          since: '2027-01-01',
          until: null,
        },
      ],
    });

    const holders = bodyHolders(facts, BODY, 'ZZ');
    expect(
      linkMinutesName({
        name: 'Councilmember Alpha',
        meetingDate: '2026-12-01',
        today: '2027-01-15',
        holders,
        aliases: null,
      }),
    ).toEqual({ kind: 'linked', person: outgoing, basis: 'minutes_unique_surname' });
    expect(
      linkMinutesName({
        name: 'Councilmember Alpha',
        meetingDate: '2027-01-01',
        today: '2027-01-15',
        holders,
        aliases: null,
      }),
    ).toEqual({ kind: 'linked', person: incoming, basis: 'minutes_unique_surname' });
  });

  it('keeps both windows when one person moves between seats in the same body', () => {
    const member = person(1);
    const facts = buildPeopleFacts({
      fullVersion: 'fixture',
      people: [
        {
          source_key: member,
          name: 'Fixture Alpha',
          last_name: 'Alpha',
          party: null,
          website: null,
        },
      ],
      offices: [
        {
          source_key: 'fixture-city-council-1',
          office_type_id: 'city-council',
          jurisdiction_key: JURISDICTION,
        },
        {
          source_key: 'fixture-city-council-2',
          office_type_id: 'city-council',
          jurisdiction_key: JURISDICTION,
        },
      ],
      officeholders: [
        {
          person_key: member,
          office_key: 'fixture-city-council-1',
          since: '2023-01-01',
          until: '2026-12-31',
        },
        {
          person_key: member,
          office_key: 'fixture-city-council-2',
          since: '2027-01-01',
          until: null,
        },
      ],
    });

    const holders = bodyHolders(facts, BODY, 'ZZ');
    expect(holders).toHaveLength(2);
    expect(
      linkMinutesName({
        name: 'Fixture Alpha',
        meetingDate: '2026-12-01',
        today: '2027-01-15',
        holders,
        aliases: null,
      }),
    ).toEqual({ kind: 'linked', person: member, basis: 'minutes_unique_surname' });
    expect(
      linkMinutesName({
        name: 'Fixture Alpha',
        meetingDate: '2027-01-15',
        today: '2027-01-15',
        holders,
        aliases: null,
      }),
    ).toEqual({ kind: 'linked', person: member, basis: 'minutes_unique_surname' });
  });

  it('handles PeopleFacts without office on pastOffices safely when building minutes rows', () => {
    const leaving = person(1);
    const facts: PeopleFacts = {
      fullVersion: 'fixture',
      known: new Set([leaving]),
      partyOf: () => null,
      websiteOf: () => null,
      nameOf: (key) => (key === leaving ? 'Fixture Alpha' : null),
      lastNameOf: (key) => (key === leaving ? 'Alpha' : null),
      currentOffices: () => new Map(),
      currentSince: () => null,
      pastOffices: () => new Map([[leaving, { from: '2023-01-01', to: '2026-12-31' }]]),
    };

    const holders = bodyHolders(facts, BODY, 'ZZ');
    expect(holders).toEqual([
      {
        person: leaving,
        office: null,
        name: 'Fixture Alpha',
        lastName: 'Alpha',
        since: '2023-01-01',
        until: '2026-12-31',
      },
    ]);

    const pass = answer([item()]);
    const [assembled] = assembleMinutes(AGREED_TEXT, pass, pass, OPTIONS).items;
    if (!assembled) throw new Error('missing fixture item');

    const dec2026 = {
      ...assembled,
      meetingDate: '2026-12-01',
      votes: [{ name: 'Fixture Alpha', option: 'yes' as const }],
    };
    const linkedOut = buildMinutesBodyRows({
      bodyKey: BODY.key,
      scope: 'ZZ',
      units: [{ textSha256: '1'.repeat(64), documentUrl: DOCUMENT_URL, items: [dec2026] }],
      holders,
      aliases: null,
      salience: [],
      checkedAt: '2027-01-15T12:00:00.000Z',
      today: '2027-01-15',
    });
    expect(linkedOut.memberVotes).toMatchObject([{ person_key: leaving, option: 'yes' }]);

    const jan2027 = {
      ...assembled,
      meetingDate: '2027-01-05',
      votes: [{ name: 'Fixture Alpha', option: 'yes' as const }],
    };
    const unlinkedOut = buildMinutesBodyRows({
      bodyKey: BODY.key,
      scope: 'ZZ',
      units: [{ textSha256: '2'.repeat(64), documentUrl: DOCUMENT_URL, items: [jan2027] }],
      holders,
      aliases: null,
      salience: [],
      checkedAt: '2027-01-15T12:00:00.000Z',
      today: '2027-01-15',
    });
    expect(unlinkedOut.memberVotes).toEqual([]);
    expect(unlinkedOut.personMatches).toMatchObject([
      { source_name: 'Fixture Alpha', candidates: [] },
    ]);
  });
});
