import { BOfficeholderSchema, BPersonSchema, personSlug } from '@citizenrun/shared';
import type { BOfficeholder, BPerson } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher, zzStatewideRef } from '../__fixtures__/s09/zz-s09.ts';
import { writeStageOutput } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { HoldersOutput } from './people/holders.ts';
import { applyLocalRosters, localHeld } from './s09-people.ts';
import { OfficeRefRowSchema } from './shared/office-ref.ts';
import type { OfficeRefRow } from './shared/office-ref.ts';

const STATE = 'ZZ';

function officeRef(slug: string, overrides: Partial<OfficeRefRow> = {}): OfficeRefRow {
  return OfficeRefRowSchema.parse({
    ...zzStatewideRef(slug, 'state-appellate-judge', overrides.seats ?? 5),
    slug,
    identity: `state:${STATE}|${slug}|state:${STATE}`,
    ...overrides,
  });
}

function makePerson(
  key: string,
  name: string,
  first: string | null,
  last: string | null,
  middle: string | null = null,
): BPerson {
  return BPersonSchema.parse({
    source_key: key,
    slug: personSlug(name, key),
    name,
    first_name: first,
    middle_name: middle,
    last_name: last,
    suffix: null,
    party: null,
    photo: null,
    website: null,
    roster_only: false,
    origin: {
      created_by: 'bundle',
      key,
      datasets: [key.startsWith('wikidata:') ? 'wikidata' : 'crawl'],
    },
  });
}

function makeHolder(officeKey: string, personKey: string): BOfficeholder {
  return BOfficeholderSchema.parse({
    source_key: `${officeKey}|${personKey}|`,
    office_key: officeKey,
    person_key: personKey,
    seat_label: null,
    since: null,
    until: null,
    term_end: null,
    seat_up_next: null,
    term_limited: null,
    not_running: null,
    cash_on_hand_cents: null,
    cash_as_of: null,
    cash_source_url: null,
  });
}

function builtOf(people: BPerson[], officeholders: BOfficeholder[]): HoldersOutput {
  return {
    people,
    aliases: [],
    officeholders,
    committees: [],
    committeeMemberships: [],
    candidates: people.map((p) => ({
      personKey: p.source_key,
      bioguide: null,
      wikipediaTitles: [],
    })),
    counts: {},
    conflicts: [],
    partyEvidence: new Map(),
  };
}

describe('applyLocalRosters appellate and capacity reconciliation', () => {
  it('defers uncited roster: and wikidata: judicial rows when s09-local already holds the court', () => {
    const supreme = 'zz-supreme-court-justice';
    const appeals = 'zz-court-of-appeals-judge';
    const unheld = 'zz-other-appellate-court';
    const rosterOther = makePerson(
      `roster:${supreme}:bill former`,
      'Bill Former',
      'Bill',
      'Former',
    );
    const wdJustice = makePerson('wikidata:Q90001', 'Avery Quill', 'Avery', 'Quill');
    const wdUnheld = makePerson('wikidata:Q90002', 'Blake Marrow', 'Blake', 'Marrow');
    const out = applyLocalRosters({
      state: STATE,
      built: builtOf(
        [rosterOther, wdJustice, wdUnheld],
        [
          makeHolder(supreme, rosterOther.source_key),
          makeHolder(appeals, wdJustice.source_key),
          makeHolder(unheld, wdUnheld.source_key),
        ],
      ),
      holderRows: [],
      officeRefs: [
        officeRef(supreme, { seats: 5 }),
        officeRef(appeals, { seats: 7 }),
        officeRef(unheld, { seats: 5 }),
      ],
      local: new Map([
        // s09-local holds cited courtlistener judges on supreme & appeals, even if one name differs.
        [supreme, { names: new Set(['william current']), people: new Set(['courtlistener:101']) }],
        [appeals, { names: new Set(['avery quill']), people: new Set(['courtlistener:202']) }],
      ]),
    });
    expect(out.officeholders.map((h) => h.office_key)).toEqual([unheld]);
    expect(out.people.map((p) => p.source_key)).toEqual(['wikidata:Q90002']);
    expect(out.candidates.map((c) => c.personKey)).toEqual(['wikidata:Q90002']);
    expect(out.counts).toMatchObject({ roster_in_local: 1, wikidata_in_local: 1 });
  });

  it('matches two-part and hyphenated surnames across s09-people and s09-local', () => {
    const council = 'zz-city-council';
    const person = makePerson(
      `roster:${council}:elisa dellapianna`,
      'Elisa Marie Della-Pianna',
      'Elisa',
      'Della-Pianna',
      'Marie',
    );
    const out = applyLocalRosters({
      state: STATE,
      built: builtOf([person], [makeHolder(council, person.source_key)]),
      holderRows: [],
      officeRefs: [
        officeRef(council, {
          jurisdiction_key: 'census:990001',
          jurisdiction_kind: 'city',
          office_type_id: 'city-council',
          seats: 5,
        }),
      ],
      local: new Map([
        [council, { names: new Set(['elisa della pianna']), people: new Set(['legistar:x:1']) }],
      ]),
    });
    expect(out.officeholders).toEqual([]);
    expect(out.counts).toMatchObject({ roster_in_local: 1 });
  });

  it('withholds unmatched local roster: rows that would push a stage 9b-held office over seats', () => {
    const mayor = 'zz-fixtureville-mayor';
    const rosterMayor = makePerson(`roster:${mayor}:bob smith`, 'Bob Smith', 'Bob', 'Smith');
    const osMayor = makePerson('openstates:ocd-person/1', 'Robert Smith', 'Robert', 'Smith');
    const out = applyLocalRosters({
      state: STATE,
      built: builtOf(
        [rosterMayor, osMayor],
        [makeHolder(mayor, rosterMayor.source_key), makeHolder(mayor, osMayor.source_key)],
      ),
      holderRows: [],
      officeRefs: [
        officeRef(mayor, {
          jurisdiction_key: 'census:990001',
          jurisdiction_kind: 'city',
          office_type_id: 'mayor',
          seats: 1,
        }),
      ],
      local: new Map([
        [mayor, { names: new Set(['robert smith']), people: new Set(['wikidata:Q555']) }],
      ]),
    });
    // The unmatched roster: row is withheld (1 + 1 > 1); openstates: mayor stays untouched for mayorAssignments.
    expect(out.officeholders.map((h) => h.person_key)).toEqual(['openstates:ocd-person/1']);
    expect(out.counts).toMatchObject({ roster_in_local: 1 });
  });
});

describe('localHeld', () => {
  it('leaves out a crawled name stage 9b held back for a later vote', async () => {
    const council = 'zz-city-council';
    const bucket = createMemoryBucket();
    await writeStageOutput(bucket, 's09-local', STATE, {
      people: [],
      officeholders: [],
      later_votes: [
        {
          office_key: council,
          election_date: '2026-11-03',
          list_row: `${council}|roster:${council}:lee sitting|`,
          replaced: [`roster:${council}:lee sitting`],
          moved: [],
        },
      ],
    });
    const ctx = s09Context(
      bucket,
      scriptFetcher(bucket, () => undefined),
      { now: '2027-01-20T03:17:00.000Z' },
    );
    const crawled = ['Lee Sitting', 'Avery Quill'].map((name) => {
      const [first = '', last = ''] = name.split(' ');
      return makePerson(`roster:${council}:${name.toLowerCase()}`, name, first, last);
    });
    const out = applyLocalRosters({
      state: STATE,
      built: builtOf(
        crawled,
        crawled.map((person) => makeHolder(council, person.source_key)),
      ),
      holderRows: [],
      officeRefs: [officeRef(council, { office_type_id: 'city-council', seats: 5 })],
      local: await localHeld(ctx, STATE),
    });
    expect(out.people.map((person) => person.name)).toEqual(['Avery Quill']);
  });
});
