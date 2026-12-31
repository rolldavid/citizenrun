// The earlier-office record inside `records-build` (PIPE-prior-office; PIPE-records-claims step 8):
// links applied per body, the current holders of every body, and the former memberships the
// queue proposes from. The fixture people of the local stage's tests on a memory bucket; fixture
// keys only.
import { describe, expect, it } from 'vitest';
import type { RecordsBodyEntry } from '../lib/data-files-records.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  applyBodyLinks,
  buildVerifiedCrossIds,
  earlierOfficeInputs,
  earlierOfficeQueue,
  formerMemberships,
  isVerifiedPriorId,
  verifiedCrossIdPriorOfficeLinks,
  verifiedPriorOfficeWindows,
} from './build-prior-office.ts';
import { buildBodyMembers } from './claims-members.ts';
import { buildContext } from './build-testing.ts';
import { readPeopleFacts } from './own-words-people.ts';
import type { PeopleFacts } from './own-words-people.ts';
import type { PriorOfficeLink } from './prior-office.ts';
import { cityBody, cityRoot } from './__fixtures__/local-bundle/zz-local-bundle.ts';
import { person, publishLocalPeople } from './__fixtures__/local/zz-local-stage.ts';

const EARLIER = 'openstates:ocd-person/00000000-0000-4000-8000-000000000096';
const RC = (n: number): string =>
  `openstates:ocd-vote/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A ZZ state chamber of the fixture tree's shape. */
function zzSenate(over: Partial<RecordsBodyEntry> = {}): RecordsBodyEntry {
  return {
    key: 'zz-senate',
    name: 'Fixture State Senate',
    tier: 'state',
    scope: 'ZZ',
    state: 'ZZ',
    office_type_ids: ['state-senate'],
    jurisdiction: null,
    legistar_client: null,
    source: 'openstates',
    screen: 'on',
    clerk_contact_url: null,
    coverage: 'votes',
    coverage_reason: null,
    stage_target: 'directed',
    window_from: '2023-01-09',
    minutes_url: null,
    official_hosts: ['zz-senate.example.test'],
    sort: 900,
    ...over,
  };
}

function link(over: Partial<PriorOfficeLink> = {}): PriorOfficeLink {
  return {
    person: person(6),
    earlierPerson: EARLIER,
    body: 'zz-senate',
    from: '2023-01-09',
    to: '2024-12-31',
    reviewedOn: '2025-12-15',
    ...over,
  };
}

async function people(): Promise<PeopleFacts> {
  const bucket = createMemoryBucket();
  await publishLocalPeople(bucket);
  return readPeopleFacts(buildContext(bucket));
}

const DATES = new Map([
  [RC(1), '2023-03-01'],
  [RC(2), '2024-02-01'],
  [RC(3), '2025-03-01'],
]);

function votesOf(personKey: string) {
  return [...DATES.keys()].map((rollCall) => ({
    source_key: `${rollCall}|${personKey}`,
    roll_call_key: rollCall,
    person_key: personKey,
    option: 'yes' as const,
  }));
}

describe('the earlier-office record in records-build', () => {
  it('links of another scope’s body do not apply', async () => {
    const facts = await people();
    const votes = votesOf(EARLIER);
    const service = [{ personKey: EARLIER, firstDay: '2023-01-09', lastDay: '2025-12-31' }];
    // A link of zz-senate applied to the city council's rows changes nothing there.
    const elsewhere = applyBodyLinks({
      bodyKey: 'legistar:fixture-city',
      links: [link()],
      votes,
      rollCallDates: DATES,
      service,
      known: facts.known,
    });
    expect(elsewhere.votes).toEqual(votes);
    expect(elsewhere.windows.size).toBe(0);
    expect(elsewhere.counts).toEqual({ links_applied: 0, person_unknown: 0, moved: 0 });
    // In its own body the link moves the votes inside its dates, re-keyed to the person.
    const own = applyBodyLinks({
      bodyKey: 'zz-senate',
      links: [link()],
      votes,
      rollCallDates: DATES,
      service,
      known: facts.known,
    });
    expect(own.counts).toEqual({ links_applied: 1, person_unknown: 0, moved: 2 });
    expect(own.votes.filter((vote) => vote.person_key === person(6))).toEqual([
      {
        source_key: `${RC(1)}|${person(6)}`,
        roll_call_key: RC(1),
        person_key: person(6),
        option: 'yes',
      },
      {
        source_key: `${RC(2)}|${person(6)}`,
        roll_call_key: RC(2),
        person_key: person(6),
        option: 'yes',
      },
    ]);
    expect(
      own.votes.filter((vote) => vote.person_key === EARLIER).map((v) => v.roll_call_key),
    ).toEqual([RC(3)]);
    expect(own.windows.get(person(6))).toEqual({ from: '2023-01-09', to: '2024-12-31' });
    // A link whose person is in no people file is counted and not applied.
    const unknown = applyBodyLinks({
      bodyKey: 'zz-senate',
      links: [link({ person: person(99) })],
      votes,
      rollCallDates: DATES,
      service,
      known: facts.known,
    });
    expect(unknown.counts).toEqual({ links_applied: 0, person_unknown: 1, moved: 0 });
  });

  it('current holders of every body are listed with since', async () => {
    const facts = await people();
    const { files } = await cityRoot('none');
    const zzHouse = zzSenate({ key: 'zz-house', office_type_ids: ['state-house'], sort: 901 });
    const bodies = [...(files.bodies ?? []), zzSenate(), zzHouse];
    const inputs = earlierOfficeInputs(files, facts, bodies);
    expect(inputs.links).toEqual([
      {
        person: person(6),
        earlierPerson: person(6),
        body: 'legistar:fixture-city',
        from: '2025-01-01',
        to: '2025-12-31',
        reviewedOn: '2025-12-15',
      },
    ]);
    const byBody = (key: string) =>
      inputs.current.filter((holder) => holder.bodyKey === key).map((holder) => holder.personKey);
    expect(byBody('legistar:fixture-city')).toEqual([1, 2, 3, 4, 5].map(person));
    expect(byBody('zz-house')).toEqual([person(6)]);
    expect(byBody('zz-senate')).toEqual([]);
    for (const holder of inputs.current) {
      expect(holder.since, holder.personKey).toBe('2024-01-02');
      expect(holder.state).toBe('ZZ');
    }
    expect(cityBody(files).jurisdiction).toBe('census:999004');
  });

  it('former memberships are taken before the known-people filter', async () => {
    const facts = await people();
    const { files } = await cityRoot('none');
    expect(facts.known.has(EARLIER)).toBe(false);
    const body = zzSenate();
    const former = formerMemberships({
      body,
      service: [
        { personKey: EARLIER, firstDay: '2023-01-09', lastDay: null },
        { personKey: person(11), firstDay: '2023-01-09', lastDay: '2024-06-30' },
        { personKey: person(12), firstDay: '2023-01-09', lastDay: null },
      ],
      current: new Map([[person(12), 'zz-senate-12']]),
      votes: votesOf(EARLIER).slice(0, 2),
      rollCallDates: DATES,
    });
    // The unknown earlier key is a former member, its last day its last roll call's date; the
    // current member is not. Sorted by person key.
    expect(former).toEqual([
      {
        personKey: person(11),
        bodyKey: 'zz-senate',
        state: 'ZZ',
        firstDay: '2023-01-09',
        lastDay: '2024-06-30',
      },
      {
        personKey: EARLIER,
        bodyKey: 'zz-senate',
        state: 'ZZ',
        firstDay: '2023-01-09',
        lastDay: '2024-02-01',
      },
    ]);
    // The queue proposes from them; Fixture Member 6's earlier key shares no name, so it is unnamed.
    const inputs = earlierOfficeInputs(files, facts, [...(files.bodies ?? []), body]);
    const queue = earlierOfficeQueue('ZZ', inputs, former, facts);
    expect(queue.scope).toBe('ZZ');
    expect(queue.counts['former']).toBe(2);
    expect(queue.unnamed.map((row) => row.earlier_person)).toContain(EARLIER);
  });

  it('auto-emits past memberships for matching bioguide and openstates IDs while keeping unverified keys manual', () => {
    const formerStateRep = 'openstates:ocd-person/00000000-0000-4000-8000-000000000055';
    const formerHouseRep = 'bioguide:Z900055';
    const unverifiedLocal = 'legistar:fixture-city:55';
    const currentMember = 'openstates:ocd-person/00000000-0000-4000-8000-000000000001';

    expect(isVerifiedPriorId(formerStateRep)).toBe(true);
    expect(isVerifiedPriorId(formerHouseRep)).toBe(true);
    expect(isVerifiedPriorId(unverifiedLocal)).toBe(false);

    const known = new Set([formerStateRep, formerHouseRep, unverifiedLocal, currentMember]);
    const current = new Map([[currentMember, 'zz-house-1']]);
    const votes = [
      ...votesOf(currentMember),
      ...votesOf(formerStateRep).slice(0, 2),
      ...votesOf(formerHouseRep).slice(0, 2),
      ...votesOf(unverifiedLocal).slice(0, 2),
    ];
    const windows = verifiedPriorOfficeWindows({
      known,
      current,
      votes,
      rollCallDates: DATES,
      service: [
        { personKey: formerStateRep, firstDay: '2023-01-09', lastDay: '2024-12-31' },
        { personKey: formerHouseRep, firstDay: '2023-01-03', lastDay: '2024-12-31' },
      ],
      reviewed: new Map(),
    });
    expect(windows.get(formerStateRep)).toEqual({ from: '2023-01-09', to: '2024-12-31' });
    expect(windows.get(formerHouseRep)).toEqual({ from: '2023-01-03', to: '2024-12-31' });
    expect(windows.has(unverifiedLocal)).toBe(false);
    expect(windows.has(currentMember)).toBe(false);

    const chamberRollCalls = [...DATES.entries()].map(([key, date]) => ({
      key,
      date,
      hasMemberVotes: true,
    }));
    const members = buildBodyMembers({
      body: { key: 'zz-house', windowFrom: '2023-01-09' },
      chamberRollCalls,
      votes: votes.map((v) => ({
        rollCallKey: v.roll_call_key,
        personKey: v.person_key,
        option: v.option,
      })),
      service: [
        { personKey: currentMember, firstDay: '2023-01-09', lastDay: null },
        { personKey: formerStateRep, firstDay: '2023-01-09', lastDay: '2024-12-31' },
      ],
      current,
      priorOffice: windows,
    });
    expect(members.find((m) => m.person_key === formerStateRep)).toMatchObject({
      body_key: 'zz-house',
      person_key: formerStateRep,
      office_key: null,
      is_current: false,
      first_day: '2023-01-09',
      last_day: '2024-12-31',
      votes_cast: 2,
    });
    expect(members.find((m) => m.person_key === formerHouseRep)).toMatchObject({
      body_key: 'zz-house',
      person_key: formerHouseRep,
      office_key: null,
      is_current: false,
      votes_cast: 2,
    });
    expect(members.some((m) => m.person_key === unverifiedLocal)).toBe(false);
  });

  it('builds strict 1-to-1 verified cross-IDs from direct bioguide/openstates IDs and Wikidata QIDs while dropping ambiguities', () => {
    const osDirect = 'ocd-person/00000000-0000-4000-8000-000000000607';
    const osWikidata = 'ocd-person/00000000-0000-4000-8000-000000000608';
    const osAmbiguous1 = 'ocd-person/00000000-0000-4000-8000-000000000609';
    const osAmbiguous2 = 'ocd-person/00000000-0000-4000-8000-000000000610';
    const osQidCollision1 = 'ocd-person/00000000-0000-4000-8000-000000000611';
    const osQidCollision2 = 'ocd-person/00000000-0000-4000-8000-000000000612';

    const crossIds = buildVerifiedCrossIds({
      openstates: [
        { id: osDirect, bioguideId: 'Z000607' },
        { id: osWikidata, wikidataQid: 'Q99000608' },
        // Two different Open States people claiming the same bioguide ID -> both rejected.
        { id: osAmbiguous1, bioguideId: 'Z000609' },
        { id: osAmbiguous2, bioguideId: 'Z000609' },
        // Two different Open States people sharing one Wikidata QID -> both rejected.
        { id: osQidCollision1, wikidataQid: 'Q99000611' },
        { id: osQidCollision2, wikidataQid: 'Q99000611' },
      ],
      congress: [
        { bioguide: 'Z000607' },
        { bioguide: 'Z000608', wikidata: 'Q99000608' },
        { bioguide: 'Z000609' },
        { bioguide: 'Z000611', wikidata: 'Q99000611' },
      ],
    });
    expect(crossIds).toEqual([
      {
        openstatesKey: `openstates:${osDirect}`,
        bioguideKey: 'bioguide:Z000607',
        basis: 'openstates_bioguide',
      },
      {
        openstatesKey: `openstates:${osWikidata}`,
        bioguideKey: 'bioguide:Z000608',
        basis: 'wikidata_qid',
      },
    ]);
  });

  it('auto-links state legislative votes as prior_office for a mid-term special-election U.S. Representative via verified cross-ID', () => {
    const stateOcd = 'ocd-person/00000000-0000-4000-8000-000000000607';
    const stateKey = `openstates:${stateOcd}`;
    const congressKey = 'bioguide:Z000607';
    const otherCurrent = 'openstates:ocd-person/00000000-0000-4000-8000-000000000001';

    const rollDates = new Map([
      [RC(1), '2025-03-15'],
      [RC(2), '2026-04-20'],
      [RC(3), '2026-06-05'],
      [RC(4), '2026-06-18'],
    ]);
    const rawVotes = [
      {
        source_key: `${RC(1)}|${stateKey}`,
        roll_call_key: RC(1),
        person_key: stateKey,
        option: 'yes' as const,
      },
      {
        source_key: `${RC(2)}|${stateKey}`,
        roll_call_key: RC(2),
        person_key: stateKey,
        option: 'no' as const,
      },
      {
        source_key: `${RC(3)}|${stateKey}`,
        roll_call_key: RC(3),
        person_key: stateKey,
        option: 'yes' as const,
      },
      ...[RC(1), RC(2), RC(3), RC(4)].map((rc) => ({
        source_key: `${rc}|${otherCurrent}`,
        roll_call_key: rc,
        person_key: otherCurrent,
        option: 'yes' as const,
      })),
    ];
    const crossIds = buildVerifiedCrossIds({
      openstates: [{ id: stateOcd, bioguideId: 'Z000607' }],
      congress: [{ bioguide: 'Z000607' }],
    });
    const known = new Set([congressKey, otherCurrent]);
    const currentInState = new Map([[otherCurrent, 'zz-house-1']]);
    const currentHolders = [
      { personKey: congressKey, bodyKey: 'us-house', state: null, since: '2026-06-10' },
      { personKey: otherCurrent, bodyKey: 'zz-house', state: 'ZZ', since: '2025-01-06' },
    ];
    const service = [
      { personKey: stateKey, firstDay: '2025-01-06', lastDay: '2026-06-09' },
      { personKey: otherCurrent, firstDay: '2025-01-06', lastDay: null },
    ];

    const autoLinks = verifiedCrossIdPriorOfficeLinks({
      bodyKey: 'zz-house',
      crossIds,
      votes: rawVotes,
      rollCallDates: rollDates,
      service,
      known,
      currentInBody: currentInState,
      currentHolders,
      reviewed: [],
    });
    expect(autoLinks).toEqual([
      {
        person: congressKey,
        earlierPerson: stateKey,
        body: 'zz-house',
        from: '2025-01-06',
        to: '2026-06-09',
        reviewedOn: '2026-06-09',
      },
    ]);

    const applied = applyBodyLinks({
      bodyKey: 'zz-house',
      links: autoLinks,
      votes: rawVotes,
      rollCallDates: rollDates,
      service,
      known,
    });
    expect(applied.counts).toEqual({ links_applied: 1, person_unknown: 0, moved: 3 });
    const keptVotes = applied.votes.filter((v) => known.has(v.person_key));
    const priorOffice = verifiedPriorOfficeWindows({
      known,
      current: currentInState,
      votes: keptVotes,
      rollCallDates: rollDates,
      service: applied.service,
      reviewed: applied.windows,
    });
    const chamberRollCalls = [...rollDates.entries()].map(([key, date]) => ({
      key,
      date,
      hasMemberVotes: true,
    }));
    const members = buildBodyMembers({
      body: { key: 'zz-house', windowFrom: '2025-01-06' },
      chamberRollCalls,
      votes: keptVotes.map((v) => ({
        rollCallKey: v.roll_call_key,
        personKey: v.person_key,
        option: v.option,
      })),
      service: applied.service,
      current: currentInState,
      priorOffice,
    });
    expect(members.find((m) => m.person_key === congressKey)).toEqual({
      source_key: `zz-house|${congressKey}`,
      body_key: 'zz-house',
      person_key: congressKey,
      office_key: null,
      first_day: '2025-01-06',
      last_day: '2026-06-09',
      is_current: false,
      roll_calls_in_service: 3,
      roll_calls_linked: 3,
      complete: true,
      votes_cast: 3,
    });

    // Reviewed prior-office.yaml entry takes precedence over auto cross-ID link.
    const reviewedOverride: PriorOfficeLink = {
      person: congressKey,
      earlierPerson: stateKey,
      body: 'zz-house',
      from: '2026-01-01',
      to: '2026-06-09',
      reviewedOn: '2026-07-01',
    };
    expect(
      verifiedCrossIdPriorOfficeLinks({
        bodyKey: 'zz-house',
        crossIds,
        votes: rawVotes,
        rollCallDates: rollDates,
        service,
        known,
        currentInBody: currentInState,
        currentHolders,
        reviewed: [reviewedOverride],
      }),
    ).toEqual([]);

    // Overlapping actual vote after the federal swear-in date is never auto-linked.
    const overlappingVotes = [
      ...rawVotes,
      {
        source_key: `${RC(4)}|${stateKey}`,
        roll_call_key: RC(4),
        person_key: stateKey,
        option: 'yes' as const,
      },
    ];
    expect(
      verifiedCrossIdPriorOfficeLinks({
        bodyKey: 'zz-house',
        crossIds,
        votes: overlappingVotes,
        rollCallDates: rollDates,
        service: [{ personKey: stateKey, firstDay: '2025-01-06', lastDay: null }],
        known,
        currentInBody: currentInState,
        currentHolders,
        reviewed: [],
      }),
    ).toEqual([]);
  });
});
