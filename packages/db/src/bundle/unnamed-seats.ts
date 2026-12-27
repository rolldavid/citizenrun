import type { BUnnamedSeat, LeftOut } from '@citizenrun/shared';
import { holdsPersonName } from '@citizenrun/shared/person-names';
import { sql } from 'drizzle-orm';
import type { Db } from '../client.ts';
import { recordLeftOut } from './stage.ts';
import type { StageReport } from './stage.ts';
import type { GateResult } from './stats.ts';

// The check `unnamed_seats_fit` (PIPE-loader-gates): the answers for an office's seats without a name
// fit beside its open holders, and no quote names one of its people. An answer that does not is left
// out of the staged office and counted. A quote that names anybody else is withheld: its answer stands
// with the page and the days. The check warns and never fails an edition.

const PAGE_ROWS = 5000;
const DETAIL_MAX_CHARS = 2000; // T-data_bundles

type OfficeAnswers = {
  line: number;
  seats: number;
  seats_known: boolean;
  answers: BUnnamedSeat[];
  /** The different people who hold a seat of the office: no last day, and no term that ran out. */
  holders: number;
  labels: string[];
  /** Everyone the bundle names for the office, or for the other office an answer names. */
  names: string[];
  /** The names of the office's government and of its district. */
  places: string[];
};

/** A page of the staged offices with answers, with who holds them; from the live rows where the file of the holders was left out. */
async function page(
  db: Db,
  bundleId: string,
  after: number,
  holdersLeftOut: boolean,
): Promise<OfficeAnswers[]> {
  const b = sql`${bundleId}::uuid`;
  const held = holdersLeftOut
    ? sql`select o.source_key as office_key, p.source_key as person_key, p.name, h.seat_label,
                 h.until is null and h.term_ended_on is null as open
          from officeholders h join offices o on o.id = h.office_id join people p on p.id = h.person_id`
    : sql`select h.data ->> 'office_key' as office_key, h.data ->> 'person_key' as person_key,
                 coalesce(sp.data ->> 'name', p.name) as name, h.data ->> 'seat_label' as seat_label,
                 h.data ->> 'until' is null and h.data ->> 'term_ended_on' is null as open
          from staging.bundle_rows h
          left join staging.bundle_rows sp on sp.bundle_id = ${b} and sp.file = 'people'
            and sp.source_key = h.data ->> 'person_key'
          left join people p on p.source_key = h.data ->> 'person_key'
          where h.bundle_id = ${b} and h.file = 'officeholders'`;
  // index: bundle_rows pkey (bundle_id, file, line); bundle_rows_key; people_source_key_key;
  // offices_source_key_key; officeholders_office; jurisdictions_source_key_key;
  // districts_source_key_key
  return db.execute<OfficeAnswers>(
    sql`with asked as materialized (
          select o.line, o.source_key, o.data
          from staging.bundle_rows o
          where o.bundle_id = ${b} and o.file = 'offices' and o.line > ${after}
            and jsonb_typeof(o.data -> 'unnamed_seats') = 'array'
          order by o.line
          limit ${PAGE_ROWS}),
        named as materialized (
          select a.line, a.source_key as office_key from asked a
          union
          select a.line, s.item ->> 'other_office_key'
          from asked a cross join lateral jsonb_array_elements(a.data -> 'unnamed_seats') as s (item)
          where s.item ->> 'other_office_key' is not null),
        held as materialized (
          select n.line, n.office_key, h.person_key, h.name, h.seat_label, h.open
          from named n join (${held}) h on h.office_key = n.office_key),
        by_line as (
          select h.line,
                 count(distinct h.person_key) filter (where h.open and a.line is not null)::int as holders,
                 array_agg(distinct h.seat_label)
                   filter (where h.open and a.line is not null and h.seat_label is not null) as labels,
                 array_agg(distinct h.name) filter (where h.name is not null) as names
          from held h left join asked a on a.line = h.line and a.source_key = h.office_key
          group by h.line)
        select a.line, (a.data ->> 'seats')::int as seats,
               coalesce((a.data ->> 'seats_known')::boolean, true) as seats_known,
               a.data -> 'unnamed_seats' as answers,
               coalesce(l.holders, 0) as holders, coalesce(l.labels, '{}') as labels,
               coalesce(l.names, '{}') as names,
               array_remove(array[coalesce(sj.data ->> 'name', j.name),
                                  coalesce(sd.data ->> 'name', d.name)], null) as places
        from asked a
        left join by_line l on l.line = a.line
        left join staging.bundle_rows sj on sj.bundle_id = ${b} and sj.file = 'jurisdictions'
          and sj.source_key = a.data ->> 'jurisdiction_key'
        left join jurisdictions j on j.source_key = a.data ->> 'jurisdiction_key'
        left join staging.bundle_rows sd on sd.bundle_id = ${b} and sd.file = 'districts'
          and sd.source_key = a.data ->> 'district_key'
        left join districts d on d.source_key = a.data ->> 'district_key'
        order by a.line`,
    'objects',
  );
}

const wordsOf = (text: string): string =>
  ` ${text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;

/** Whether a text has a person's name in it, as it is written or with the last name first. */
function namesOneOf(text: string, names: readonly string[]): boolean {
  const words = wordsOf(text);
  return names.some((name) => {
    const parts = wordsOf(name).trim().split(' ');
    const [first, last] = [parts[0], parts.at(-1)];
    if (first === undefined || last === undefined || parts.length < 2) {
      return false;
    }
    return [parts.join(' '), `${first} ${last}`, `${last} ${first}`].some((said) =>
      words.includes(` ${said} `),
    );
  });
}

/** The answers of an office that stand, in their order, without a quote that names a person, and what was left out. */
export function fittingAnswers(office: Omit<OfficeAnswers, 'line'>): {
  kept: BUnnamedSeat[];
  leftOut: LeftOut;
} {
  // Of an office whose number of seats is not known nothing can be counted.
  let room = office.seats_known ? office.seats - office.holders : Number.POSITIVE_INFINITY;
  const leftOut: LeftOut = {};
  const kept = office.answers.flatMap((answer) => {
    const { quote } = answer;
    if (quote !== null && namesOneOf(quote, office.names)) {
      leftOut.names_a_person = (leftOut.names_a_person ?? 0) + 1;
      return [];
    }
    const taken = answer.seat_label !== null && office.labels.includes(answer.seat_label);
    if (taken || answer.seats > room) {
      leftOut.no_room = (leftOut.no_room ?? 0) + 1;
      return [];
    }
    room -= answer.seats;
    if (quote !== null && holdsPersonName(quote, office.places)) {
      leftOut.quote_withheld = (leftOut.quote_withheld ?? 0) + 1;
      return [{ ...answer, quote: null }];
    }
    return [answer];
  });
  return { kept, leftOut };
}

/** Runs the check over the staged offices and counts what it left out in `report`. */
export async function fitUnnamedSeats(
  db: Db,
  bundleId: string,
  report: StageReport,
  holdersLeftOut: boolean,
): Promise<void> {
  let after = 0;
  for (;;) {
    const offices = await page(db, bundleId, after, holdersLeftOut);
    const changed = offices.flatMap((office) => {
      const { kept, leftOut } = fittingAnswers(office);
      recordLeftOut(report, 'offices', leftOut);
      return Object.keys(leftOut).length === 0
        ? []
        : [{ line: office.line, answers: kept.length === 0 ? null : kept }];
    });
    if (changed.length > 0) {
      // index: bundle_rows pkey (bundle_id, file, line)
      await db.execute(
        sql`update staging.bundle_rows r
            set data = jsonb_set(r.data, '{unnamed_seats}', coalesce(v.answers, 'null'::jsonb))
            from jsonb_to_recordset(${JSON.stringify(changed)}::jsonb) as v (line int, answers jsonb)
            where r.bundle_id = ${bundleId}::uuid and r.file = 'offices' and r.line = v.line`,
      );
    }
    after = offices.at(-1)?.line ?? after;
    if (offices.length < PAGE_ROWS) {
      return;
    }
  }
}

/**
 * What of the rows' items was left out or withheld, as a warning that passes: one entry for the answers of
 * `offices` and one for the list days of `officeholders`. None where nothing was.
 */
export function leftOutWarnings(report: StageReport): GateResult[] {
  const names = { offices: 'unnamed_seats_fit', officeholders: 'list_days_valid' } as const;
  return (['offices', 'officeholders'] as const).flatMap((file) => {
    const reasons = Object.entries(report.leftOut[file] ?? {}).sort(([a], [b]) => (a < b ? -1 : 1));
    return reasons.length === 0
      ? []
      : [
          {
            name: names[file],
            passed: true,
            detail: `warning: left out ${reasons
              .map(([reason, count]) => `${reason} ${String(count)}`)
              .join(', ')}`.slice(0, DETAIL_MAX_CHARS),
          },
        ];
  });
}
