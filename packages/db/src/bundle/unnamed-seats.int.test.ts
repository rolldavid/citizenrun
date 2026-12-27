import { UNNAMED_SEATS_REVISION, createLogger, namedWords } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  captureLogs,
  fixtureVersion,
  getTestDb,
  loadFixture,
  zzBundle,
  zzGeometry,
} from '../testing/index.ts';
import type { FixtureBundleInput, FixtureRows } from '../testing/index.ts';
import { revertBundle } from './revert.ts';
import { fittingAnswers } from './unnamed-seats.ts';

// The check `unnamed_seats_fit`: a wrong answer for a seat without a name, or a wrong day of a holder's
// list, costs itself and never the edition. Every name and quote is invented.

const NOW = new Date('2027-01-15T06:00:00Z');
const LATER = new Date('2027-01-16T06:00:00Z');
const PAGE = 'https://www.zz.gov/minutes';

type Row = Record<string, unknown>;

function input(minute: number, files: FixtureRows, revision?: number): FixtureBundleInput {
  return {
    version: fixtureVersion(`2027-01-15T05:0${String(minute)}:00Z`, 'full'),
    files: structuredClone(files),
    geometry: zzGeometry(),
    ...(revision === undefined ? {} : { manifest: { schema_revision: revision } }),
  };
}

function answer(change: Row = {}): Row {
  return {
    seat_label: null,
    seats: 1,
    reason: 'vacant',
    as_of: '2027-01-05',
    since: null,
    other_office_key: null,
    source_url: PAGE,
    quote: 'The seat remains vacant.',
    confidence: 'high',
    checked_at: '2027-01-14T00:00:00.000Z',
    ...change,
  };
}

/** The fixture bundle, with its first held office and who holds it. */
function world(): { files: FixtureRows; office: Row; holder: Row; person: Row; other: Row } {
  const files = zzBundle({ today: '2027-01-15' });
  const holder = (files.officeholders ?? []).find((row) => (row.until ?? null) === null);
  const office = (files.offices ?? []).find((row) => row.slug === holder?.office_key);
  const person = (files.people ?? []).find((row) => row.source_key === holder?.person_key);
  const other = (files.offices ?? []).find((row) => row.slug !== office?.slug);
  if (holder === undefined || office === undefined || person === undefined || other === undefined) {
    throw new Error('The fixture has a held office and another.');
  }
  return { files, office, holder, person, other };
}

async function stored(key: unknown): Promise<unknown> {
  const [row] = await getTestDb().execute<{ seats: unknown }>(
    sql`select unnamed_seats as seats from offices where source_key = ${String(key)}`,
    'objects',
  );
  return row?.seats;
}

describe('unnamed_seats_fit', () => {
  it('keeps the answers that fit, warns of the others and loads the edition', async () => {
    const db = getTestDb();
    const { files, office, person, other } = world();
    const holders = (files.officeholders ?? []).filter(
      (row) => row.office_key === office.slug && (row.until ?? null) === null,
    ).length;
    office.seats = holders + 2;
    office.seats_known = true;
    const [fits, last] = [answer(), answer({ quote: 'One more is open.' })];
    office.unnamed_seats = [
      answer({ quote: `The seat of ${String(person.name)} is vacant.` }),
      answer({ seats: 3 }),
      fits,
      answer({ reason: 'on_leave' }),
      last,
      answer({ quote: 'One too many.' }),
    ];
    other.unnamed_seats = [answer({ quote: '' })];
    const logs = captureLogs();
    logs.clear();
    const { result } = await loadFixture(db, input(0, files, UNNAMED_SEATS_REVISION), {
      now: NOW,
      log: createLogger({ service: 'worker', level: 'info', sink: logs.sink }),
    });
    expect(result.status).toBe('loaded');
    expect(result.stats.gates.filter((gate) => !gate.passed)).toEqual([]);
    expect(result.stats.gates).toContainEqual({
      name: 'unnamed_seats_fit',
      passed: true,
      detail: 'warning: left out names_a_person 1, no_room 2, not_valid 1, unknown_reason 1',
    });
    expect(result.stats.left_out_items).toEqual({
      offices: { names_a_person: 1, no_room: 2, not_valid: 1, unknown_reason: 1 },
    });
    expect(
      logs.lines.filter((line) => JSON.stringify(line).includes('bundle.items_left_out')),
    ).toHaveLength(1);
    expect(await stored(office.slug)).toEqual([fits, last]);
    expect(await stored(other.slug)).toBeNull();
  });

  it('withholds a quote that names somebody, and keeps the answer, its page and its days', async () => {
    const db = getTestDb();
    const { files, office } = world();
    const holders = (files.officeholders ?? []).filter(
      (row) => row.office_key === office.slug && (row.until ?? null) === null,
    ).length;
    const place = (files.jurisdictions ?? []).find(
      (row) => row.source_key === office.jurisdiction_key,
    );
    if (place === undefined) {
      throw new Error('The office has a government.');
    }
    place.name = 'Rose Dell Township';
    office.seats = holders + 3;
    office.seats_known = true;
    const [named, own, none] = [
      answer({ quote: 'Dale Whitcomb resigned from the seat.', since: '2026-12' }),
      answer({ quote: 'Town Supervisor (Rose Dell): no candidate filed.' }),
      answer(),
    ];
    office.unnamed_seats = [named, own, none];
    const { result } = await loadFixture(db, input(0, files, UNNAMED_SEATS_REVISION), { now: NOW });
    expect(result.status).toBe('loaded');
    expect(result.stats.gates).toContainEqual({
      name: 'unnamed_seats_fit',
      passed: true,
      detail: 'warning: left out quote_withheld 1',
    });
    expect(result.stats.left_out_items).toEqual({ offices: { quote_withheld: 1 } });
    expect(await stored(office.slug)).toEqual([{ ...named, quote: null }, own, none]);
  });

  it('links the site its government has in the edition, and nobody below it', async () => {
    const { files, office } = world();
    const place = (files.jurisdictions ?? []).find(
      (row) => row.source_key === office.jurisdiction_key,
    );
    if (place === undefined) {
      throw new Error('The office has a government.');
    }
    place.website = 'https://www.haldensite.example/';
    office.seats_known = false;
    office.seats = 1;
    const [own, below] = ['www', 'whitcomb'].map((name) =>
      answer({ source_url: `https://${name}.haldensite.example/minutes` }),
    );
    office.unnamed_seats = [own, below];
    await loadFixture(getTestDb(), input(0, files, UNNAMED_SEATS_REVISION), { now: NOW });
    expect(await stored(office.slug)).toEqual([
      own,
      { ...below, source_url: null, publisher: null },
    ]);
  });

  it('leaves out an answer that a newer holder, result or vote outlived, staged or live', async () => {
    const db = getTestDb();
    const { files, office, holder } = world();
    const open = (files.officeholders ?? []).filter(
      (row) => row.office_key === office.slug && (row.until ?? null) === null,
    );
    for (const row of open) {
      row.since = '2025-01-06';
    }
    office.seats = open.length + 1;
    office.seats_known = true;
    const read = (minute: number): Row =>
      answer({ checked_at: `2027-01-14T00:0${String(minute)}:00.000Z` });
    // A file as it was is not read again: each edition read the answer anew.
    const load = async (minute: number): Promise<unknown> => {
      office.unnamed_seats = [read(minute)];
      const { result } = await loadFixture(db, input(minute, files, UNNAMED_SEATS_REVISION), {
        now: LATER,
      });
      expect(result.status).toBe('loaded');
      return result.stats.left_out_items;
    };
    expect(await load(0)).toBeUndefined();
    expect(await stored(office.slug)).toEqual([read(0)]);

    holder.since = '2027-01-10';
    expect(await load(1)).toEqual({ offices: { outlived: 1 } });
    expect(await stored(office.slug)).toBeNull();

    holder.since = '2025-01-06';
    expect(await load(2)).toBeUndefined();
    // A result that arrived since the last edition, which no file of this one has.
    await db.execute(
      sql`insert into results (id, source_key, office_id, election_date, kind, turnout_class,
                               candidates, certified)
          select gen_random_uuid(), source_key || '|2027-01-12|special|', id, '2027-01-12', 'special',
                 'standalone_local', '[{"name": "Fern Okafor", "party": null, "votes": 9, "winner": true}]', false
          from offices where source_key = ${String(office.slug)}`,
    );
    expect(await load(3)).toEqual({ offices: { outlived: 1 } });
  });

  it('writes nothing where a takedown names the answers of an office', async () => {
    const db = getTestDb();
    const { files, office } = world();
    office.seats = Number(office.seats) + 1;
    office.unnamed_seats = [answer()];
    await loadFixture(db, input(0, files, UNNAMED_SEATS_REVISION), { now: NOW });
    expect(await stored(office.slug)).toEqual([answer()]);
    await db.execute(
      sql`insert into suppressions (id, target_table, target_key, field, reason)
          values (gen_random_uuid(), 'offices', ${String(office.slug)}, 'unnamed_seats', 'legal')`,
    );
    const { result } = await loadFixture(db, input(1, files, UNNAMED_SEATS_REVISION), {
      now: LATER,
    });
    expect(result.status).toBe('loaded');
    expect(await stored(office.slug)).toBeNull();
  });

  it('an edition without the field loads as before, and a revert takes the answer away', async () => {
    const db = getTestDb();
    const { files, office } = world();
    const first = await loadFixture(db, input(0, files), { now: NOW });
    expect(first.result.status).toBe('loaded');
    expect(first.result.stats.left_out_items).toBeUndefined();
    expect(first.result.stats.gates.map((gate) => gate.name)).not.toContain('unnamed_seats_fit');
    expect(await stored(office.slug)).toBeNull();

    office.seats = Number(office.seats) + 1;
    office.unnamed_seats = [answer()];
    const { bundleId, result } = await loadFixture(db, input(1, files, UNNAMED_SEATS_REVISION), {
      now: LATER,
    });
    expect(result.stats.gates.filter((gate) => !gate.passed)).toEqual([]);
    expect(result.status).toBe('loaded');
    expect(await stored(office.slug)).toEqual([answer()]);
    await revertBundle(db, bundleId, new Date('2027-01-17T06:00:00Z'));
    expect(await stored(office.slug)).toBeNull();
  });

  it('a holder keeps the day of the list, and loses a day that cannot be', async () => {
    const db = getTestDb();
    const { files, holder } = world();
    const proof = {
      source_url: PAGE,
      quote: 'Fixture roster',
      confidence: 'high',
      checked_at: '2027-01-14T00:00:00.000Z',
    };
    const read = async (): Promise<unknown> => {
      const [row] = await db.execute<{ proof: unknown }>(
        sql`select field_meta -> 'person' as proof from officeholders
            where source_key = ${String(holder.source_key)}`,
        'objects',
      );
      return row?.proof;
    };
    const listed = { ...proof, stated_on: '2026-10', stated_by: 'printed' };
    holder.field_meta = { person: listed };
    await loadFixture(db, input(0, files, UNNAMED_SEATS_REVISION), { now: NOW });
    expect(await read()).toEqual(listed);

    holder.field_meta = { person: { ...listed, stated_on: '2027-02' } };
    const { result } = await loadFixture(db, input(1, files, UNNAMED_SEATS_REVISION), {
      now: LATER,
    });
    expect(result.status).toBe('loaded');
    expect(result.stats.left_out_items).toEqual({ officeholders: { list_day: 1 } });
    expect(result.stats.gates).toContainEqual({
      name: 'list_days_valid',
      passed: true,
      detail: 'warning: left out list_day 1',
    });
    expect(await read()).toEqual(proof);
  });
});

describe('fittingAnswers', () => {
  type Office = Parameters<typeof fittingAnswers>[0];
  let people = 0;
  const holder = (seatLabel: string | null, since = '2025-01-06') => ({
    personKey: `person-${String((people += 1))}`,
    name: null,
    seatLabel,
    since,
    listedOn: null,
    until: null,
    open: true,
  });
  const FACTS: Office['facts'] = {
    seats: 3,
    termYears: 4,
    today: '2027-01-15',
    holders: [holder('Ward 1'), holder('Ward 3')],
    results: [],
    votes: [],
  };
  const OFFICE: Office = {
    facts: FACTS,
    names: [],
    words: namedWords(['Council Member', 'Wren County']),
    unit: { name: 'Wren County', kind: 'county', state: 'ZZ', website: null, countyWebsite: null },
    answers: [answer()] as Office['answers'],
  };
  const fit = (change: Partial<Office>) => fittingAnswers({ ...OFFICE, ...change });
  const of = (...answers: Row[]) => answers as Office['answers'];

  it('counts the room beside the holders, only where the number of seats is known', () => {
    expect(fit({}).kept).toHaveLength(1);
    expect(fit({ facts: { ...FACTS, seats: 2 } })).toEqual({ kept: [], leftOut: { no_room: 1 } });
    expect(fit({ facts: { ...FACTS, seats: null } }).kept).toHaveLength(1);
  });

  it('a seat somebody holds has no answer, however its label is written', () => {
    for (const seat_label of ['Ward 1', 'WARD 1', 'Ward One']) {
      expect(fit({ answers: of(answer({ seat_label })) })).toEqual({
        kept: [],
        leftOut: { no_room: 1 },
      });
    }
    expect(fit({ answers: of(answer({ seat_label: 'Ward 2' })) }).kept).toHaveLength(1);
  });

  it('tells the numeral of a seat from its letter by the other labels of the office', () => {
    const left = (seat_label: string, ...held: string[]) =>
      fit({
        facts: { ...FACTS, holders: held.map((label) => holder(label)) },
        answers: of(answer({ seat_label })),
      }).leftOut;
    expect(left('Ward 5', 'Ward V', 'Ward II')).toEqual({ no_room: 1 });
    expect(left('Ward 1', 'First Ward', '2nd Ward')).toEqual({ no_room: 1 });
    expect(left('Seat 1', 'Seat I', 'Seat H')).toEqual({});
  });

  it('an answer that something newer outlived is left out', () => {
    // The result names the winner after all, who takes the seat next month.
    const named: Office['facts']['results'][number] = {
      electionDate: '2026-12-29',
      takesOfficeOn: '2027-02-01',
      kind: 'general',
      seat: null,
      winners: ['Fern Okafor'],
      isWon: true,
    };
    const one = { ...FACTS, seats: 1, holders: [], results: [named] };
    for (const reason of ['tie', 'elected_not_named', 'too_few_filed']) {
      expect(fit({ facts: one, answers: of(answer({ reason })) })).toEqual({
        kept: [],
        leftOut: { outlived: 1 },
      });
    }
    const facts = { ...FACTS, holders: [holder('Ward 1'), holder(null, '2027-01-10')] };
    expect(fit({ facts, answers: of(answer({ seat_label: 'Ward 2' })) })).toEqual({
      kept: [],
      leftOut: { outlived: 1 },
    });
  });

  it('withholds a quote only of an answer that stands, and takes an answer without a quote', () => {
    const quote = 'Mr. Hargrove has moved away.';
    const answers = of(answer({ quote }), answer({ quote }), answer({ quote: null }));
    expect(fit({ answers })).toEqual({
      kept: [answer({ quote: null })],
      leftOut: { no_room: 2, quote_withheld: 1 },
    });
    expect(fit({ answers: answers.slice(2) }).leftOut).toEqual({});
  });

  it('withholds a label and an address that can name somebody, and keeps the answer', () => {
    const answers = of(
      answer({ seat_label: "Dale Whitcomb's seat" }),
      answer({ source_url: 'https://www.facebook.com/dale.whitcomb/posts/12345' }),
      answer({ source_url: 'https://www.zz.gov/docs/Dale-Whitcomb-letter.pdf' }),
      answer({ source_url: 'https://www.dalewhitcomb.example/news' }),
      answer({ source_url: 'https://whitcomb.legistar.com/Calendar.aspx' }),
    );
    expect(fit({ answers, facts: { ...FACTS, seats: 9 } })).toEqual({
      kept: [
        answer(),
        answer({ source_url: null, publisher: 'facebook.com' }),
        answer({ source_url: null, publisher: 'zz.gov' }),
        answer({ source_url: null, publisher: null }),
        answer({ source_url: null, publisher: null }),
      ],
      leftOut: { label_withheld: 1, link_withheld: 4 },
    });
  });

  it('finds a person as they are written, and no word inside another', () => {
    const says = (quote: string) =>
      fit({ names: ['José Q. Fixture', 'Ann Lee'], answers: of(answer({ quote })) }).kept.length ===
      0;
    expect(says('Jose Fixture resigned.')).toBe(true);
    expect(says('FIXTURE, JOSÉ resigned.')).toBe(true);
    expect(says('The annual lee side seat is vacant.')).toBe(false);
    expect(says('Fixtures were replaced.')).toBe(false);
  });
});
