import { UNNAMED_SEATS_REVISION, createLogger } from '@citizenrun/shared';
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
const PAGE = 'https://zz.example.gov/minutes';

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
  const OFFICE = {
    seats: 3,
    seats_known: true,
    holders: 2,
    labels: ['Ward 1'],
    names: [],
    places: [],
  };
  const fit = (change: Partial<Parameters<typeof fittingAnswers>[0]>) =>
    fittingAnswers({
      ...OFFICE,
      answers: [answer()] as Parameters<typeof fittingAnswers>[0]['answers'],
      ...change,
    });

  it('counts the room beside the holders, only where the number of seats is known', () => {
    expect(fit({}).kept).toHaveLength(1);
    expect(fit({ holders: 3 })).toEqual({ kept: [], leftOut: { no_room: 1 } });
    expect(fit({ holders: 5, seats_known: false }).kept).toHaveLength(1);
  });

  it('a seat somebody holds has no answer', () => {
    const answers = [answer({ seat_label: 'Ward 1' })] as Parameters<
      typeof fittingAnswers
    >[0]['answers'];
    expect(fit({ answers })).toEqual({ kept: [], leftOut: { no_room: 1 } });
  });

  it('withholds a quote only of an answer that stands, and takes an answer without a quote', () => {
    const quote = 'Mr. Hargrove has moved away.';
    const answers = [answer({ quote }), answer({ quote }), answer({ quote: null })] as Parameters<
      typeof fittingAnswers
    >[0]['answers'];
    expect(fit({ answers, holders: 2 })).toEqual({
      kept: [answer({ quote: null })],
      leftOut: { no_room: 2, quote_withheld: 1 },
    });
    expect(fit({ answers: answers.slice(2) }).leftOut).toEqual({});
  });

  it('finds a person as they are written, and no word inside another', () => {
    const says = (quote: string) =>
      fit({
        names: ['José Q. Fixture', 'Ann Lee'],
        answers: [answer({ quote })] as Parameters<typeof fittingAnswers>[0]['answers'],
      }).kept.length === 0;
    expect(says('Jose Fixture resigned.')).toBe(true);
    expect(says('FIXTURE, JOSÉ resigned.')).toBe(true);
    expect(says('The annual lee side seat is vacant.')).toBe(false);
    expect(says('Fixtures were replaced.')).toBe(false);
  });
});
