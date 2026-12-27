import { HolderRowSchema } from '../extract/stage6-files.ts';
import type { HolderRow } from '../extract/stage6-files.ts';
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

describe('localHeld on an office whose list a later vote replaced', () => {
  const council = 'zz-city-council';
  /** The names of the crawl that stage 9 adds beside what stage 9b wrote. */
  const added = async (
    laterVote: { winners?: string[]; replaced?: string[]; moved?: string[]; voted?: boolean },
    crawled: readonly string[],
    refused: readonly string[] = [],
    holderRows: readonly HolderRow[] = [],
  ) => {
    const bucket = createMemoryBucket();
    const kept = makePerson('legistar:zz:1', 'Ben Birch', 'Ben', 'Birch');
    await writeStageOutput(bucket, 's09-local', STATE, {
      people: [kept],
      officeholders: [makeHolder(council, kept.source_key)],
      listed_holders: refused.map((name) => ({
        source: 'roster_page',
        unit_key: null,
        office_key: council,
        name,
        seat_label: null,
        reason: 'over_seats',
        source_url: 'https://example.test/council',
      })),
      later_votes: [
        {
          office_key: council,
          election_date: laterVote.voted === false ? null : '2026-11-03',
          list_row: `${council}|${kept.source_key}|`,
          winners: laterVote.winners ?? [],
          replaced: laterVote.replaced ?? [],
          moved: laterVote.moved ?? [],
        },
      ],
    });
    const ctx = s09Context(
      bucket,
      scriptFetcher(bucket, () => undefined),
      { now: '2027-01-20T03:17:00.000Z' },
    );
    const people = crawled.map((name) => {
      const parts = name.split(' ');
      return makePerson(
        `roster:${council}:${name.toLowerCase()}`,
        name,
        parts[0] ?? null,
        parts.at(-1) ?? null,
      );
    });
    const out = applyLocalRosters({
      state: STATE,
      built: builtOf(
        people,
        people.map((person) => makeHolder(council, person.source_key)),
      ),
      holderRows,
      officeRefs: [officeRef(council, { office_type_id: 'city-council', seats: 5 })],
      local: await localHeld(ctx, STATE),
    });
    return out.people.map((person) => person.name);
  };

  const vote = { winners: ['Gus Q. Hazel', 'Ivy Larch'], replaced: ['Lee Sitting'] };

  it('brings in no name but the winners from a page that lacks one of them', async () => {
    expect(await added(vote, ['Lee Sitting', 'Zed Past', 'Gus Hazel'], ['Zed Past'])).toEqual([
      'Gus Hazel',
    ]);
  });

  it('brings in every name of a page that names all the winners', async () => {
    const page = ['Gus Hazel', 'Ivy Larch', 'Ben Birch', 'Cal Cedar', 'Dee Elder'];
    // Ben Birch is held by stage 9b.
    expect(await added(vote, page)).toEqual(['Gus Hazel', 'Ivy Larch', 'Cal Cedar', 'Dee Elder']);
    // Of an office that the winners fill, they alone.
    const all = { winners: ['Aa Bay', 'Bo Cork', 'Cy Dogwood', 'Di Ebony', 'Ed Fig'] };
    expect(await added({ ...all, replaced: [] }, [...all.winners.slice(0, 4), 'Zed Past'])).toEqual(
      all.winners.slice(0, 4),
    );
  });

  it('judges each page by its own names', async () => {
    const [oldPage, newPage] = ['https://example.test/old', 'https://example.test/new'];
    const rows = [
      ...['Gus Hazel', 'Zed Past'].map((name) => [name, oldPage] as const),
      ...['Gus Hazel', 'Ivy Larch', 'Cal Cedar'].map((name) => [name, newPage] as const),
    ].map(([name, url]) =>
      HolderRowSchema.parse({
        office_key: council,
        name,
        unit_sha256: 'a'.repeat(64),
        url,
        quote: `${name}, Council Member`,
        evidence_kind: 'page',
        checked_at: '2027-01-18T08:00:00.000Z',
      }),
    );
    const names = ['Gus Hazel', 'Ivy Larch', 'Cal Cedar', 'Zed Past'];
    expect(await added(vote, names, [], rows)).toEqual(['Gus Hazel', 'Ivy Larch', 'Cal Cedar']);
  });

  it('brings in no member who took another seat, nor a name stage 9b refused there', async () => {
    const moved = { moved: ['Cal Cedar'], voted: false };
    expect(await added(moved, ['Cal Q. Cedar', 'Zed Past', 'Avery Quill'], ['Zed Past'])).toEqual([
      'Avery Quill',
    ]);
  });
});
