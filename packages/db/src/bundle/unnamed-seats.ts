import {
  STATE_NAMES,
  addLeftOut,
  judgeUnnamedSeats,
  namedWords,
  namelessSource,
  saysNoName,
} from '@citizenrun/shared';
import type { BUnnamedSeat, HostUnit, LeftOut, NicknamePairs, SeatFacts } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db } from '../client.ts';
import { seatOfResultKeySql } from '../sql/result-seat.ts';
import { liveSeatFactsSql, resultFactSql } from '../sql/seat-facts.ts';
import type { SeatFactRow } from '../sql/seat-facts.ts';
import { loadNicknamePairs } from './match-person.ts';
import { SOURCE_HOSTS } from './source-hosts.ts';
import { recordLeftOut } from './stage.ts';
import type { StageReport } from './stage.ts';
import type { GateResult } from './stats.ts';

// The check `unnamed_seats_fit` (PIPE-loader-gates): the answers for an office's seats without a name
// fit beside its open holders, nothing newer than their proof is known of the seat, and no quote names
// one of its people. An answer that does not is left out of the staged office and counted. A quote, a
// seat's label or an address that can name anybody is withheld: its answer stands with the days. The
// check warns and never fails an edition.

const PAGE_ROWS = 5000;
const DETAIL_MAX_CHARS = 2000; // T-data_bundles

/** A staged office with answers, and the places a text or a site of it may be named for. */
type AskedOffice = {
  line: number;
  office_key: string;
  title: string;
  seats: number;
  seats_known: boolean;
  term_years: number | null;
  answers: BUnnamedSeat[];
  place: { name: string; kind: string; state: string | null; website: string | null } | null;
  county_gov_site: string | null;
  county: { name: string; website: string | null } | null;
  state_website: string | null;
  district: string | null;
};

/** What the answers of an office are held against. */
export type OfficeAnswers = {
  answers: BUnnamedSeat[];
  facts: SeatFacts;
  /** Everyone the bundle names for the office, or for the other office an answer names. */
  names: readonly string[];
  /** The words of the office's title, its government, its county, its district and its state. */
  words: ReadonlySet<string>;
  unit: HostUnit;
};

/** A page of the staged offices with answers, each with its places from the edition or the live rows. */
async function page(db: Db, bundleId: string, after: number): Promise<AskedOffice[]> {
  const b = sql`${bundleId}::uuid`;
  // index: bundle_rows pkey (bundle_id, file, line); bundle_rows_key; jurisdictions_source_key_key;
  // jurisdictions_pkey; districts_source_key_key
  return db.execute<AskedOffice>(
    sql`with asked as materialized (
          select o.line, o.source_key, o.data
          from staging.bundle_rows o
          where o.bundle_id = ${b} and o.file = 'offices' and o.line > ${after}
            and jsonb_typeof(o.data -> 'unnamed_seats') = 'array'
          order by o.line
          limit ${PAGE_ROWS}),
        states as materialized (
          select l.state::text as state, coalesce(s.data ->> 'website', l.website) as website
          from jurisdictions l
          left join staging.bundle_rows s on s.bundle_id = ${b} and s.file = 'jurisdictions'
            and s.source_key = l.source_key
          where l.kind = 'state')
        select a.line, a.source_key as office_key, a.data ->> 'title' as title,
               (a.data ->> 'seats')::int as seats,
               coalesce((a.data ->> 'seats_known')::boolean, true) as seats_known,
               (a.data ->> 'term_years')::float8 as term_years,
               a.data -> 'unnamed_seats' as answers,
               case when u.name is not null then jsonb_build_object(
                 'name', u.name, 'kind', u.kind, 'state', u.state, 'website', u.website) end as place,
               u.county_gov_site,
               case when c.kind = 'county' then jsonb_build_object(
                 'name', c.name, 'website', c.website) end as county,
               st.website as state_website,
               coalesce(sd.data ->> 'name', d.name) as district
        from asked a
        left join staging.bundle_rows sj on sj.bundle_id = ${b} and sj.file = 'jurisdictions'
          and sj.source_key = a.data ->> 'jurisdiction_key'
        left join jurisdictions j on j.source_key = a.data ->> 'jurisdiction_key'
        cross join lateral (
          select coalesce(sj.data ->> 'name', j.name) as name,
                 coalesce(sj.data ->> 'kind', j.kind) as kind,
                 coalesce(sj.data ->> 'state', j.state::text) as state,
                 coalesce(sj.data ->> 'website', j.website) as website,
                 coalesce(sj.data ->> 'county_gov_site', j.county_gov_site) as county_gov_site) u
        left join staging.bundle_rows sp on sp.bundle_id = ${b} and sp.file = 'jurisdictions'
          and sp.source_key = sj.data ->> 'parent_key'
        left join jurisdictions lsp on lsp.source_key = sj.data ->> 'parent_key'
        left join jurisdictions lp on sj.source_key is null and lp.id = j.parent_id
        cross join lateral (
          select coalesce(sp.data ->> 'name', lsp.name, lp.name) as name,
                 coalesce(sp.data ->> 'kind', lsp.kind, lp.kind) as kind,
                 coalesce(sp.data ->> 'website', lsp.website, lp.website) as website) c
        left join states st on st.state = u.state
        left join staging.bundle_rows sd on sd.bundle_id = ${b} and sd.file = 'districts'
          and sd.source_key = a.data ->> 'district_key'
        left join districts d on d.source_key = a.data ->> 'district_key'
        order by a.line`,
    'objects',
  );
}

type FactRow = { office_key: string } & Record<'staged' | 'live', SeatFactRow>;

/**
 * What is known of the seats of these offices, staged and live. The staged rows of one office are found
 * through an index: an edition has far more holders than a page of offices.
 */
async function factsOf(
  db: Db,
  bundleId: string,
  keys: readonly string[],
): Promise<Map<string, FactRow>> {
  const b = sql`${bundleId}::uuid`;
  const staged = (file: SQL, item: SQL): SQL =>
    sql`(select coalesce(jsonb_agg(${item}), '[]'::jsonb) from staging.bundle_rows s
         where s.bundle_id = ${b} and s.file = ${file} and s.data ->> 'office_key' = k.office_key)`;
  const data = (column: string): SQL => sql`s.data ->> ${column}::text`;
  // index: bundle_rows_office; offices_source_key_key; officeholders_office; people_pkey;
  // results_contest_key; elections_contest_key
  const rows = await db.execute<FactRow>(
    sql`select k.office_key,
               jsonb_build_object(
                 'holders', ${staged(
                   sql`'officeholders'`,
                   sql`jsonb_build_object(
                         'personKey', ${data('person_key')}, 'seatLabel', ${data('seat_label')},
                         'since', ${data('since')}, 'name', null,
                         'listedOn', s.data -> 'field_meta' -> 'person' ->> 'stated_on',
                         'until', coalesce(${data('until')}, ${data('term_ended_on')}),
                         'open', ${data('until')} is null and ${data('term_ended_on')} is null)`,
                 )},
                 'results', ${staged(
                   sql`'results'`,
                   resultFactSql({
                     electionDate: data('election_date'),
                     takesOfficeOn: data('takes_office_on'),
                     kind: data('kind'),
                     party: data('party'),
                     seat: seatOfResultKeySql(sql`s.source_key`),
                     candidates: sql`s.data -> 'candidates'`,
                     winnerVotes: data('winner_votes'),
                     retained: sql`(${data('retained')})::boolean`,
                   }),
                 )},
                 'votes', ${staged(
                   sql`'elections'`,
                   sql`jsonb_build_object('electionDate', ${data('election_date')}, 'kind', ${data('kind')})`,
                 )}) as staged,
               jsonb_build_object('holders', coalesce(l.holders, '[]'::jsonb),
                                  'results', coalesce(l.results, '[]'::jsonb),
                                  'votes', coalesce(l.votes, '[]'::jsonb)) as live
        from unnest(${sql.param(keys)}::text[]) as k (office_key)
        left join offices o on o.source_key = k.office_key
        left join lateral (select ${liveSeatFactsSql(sql`o.id`)}) l on o.id is not null`,
    'objects',
  );
  return new Map(rows.map((row) => [row.office_key, row]));
}

/** The names of the people of these keys, from the edition or the live rows. */
async function namesOf(
  db: Db,
  bundleId: string,
  keys: readonly string[],
): Promise<Map<string, string>> {
  // index: bundle_rows_key; people_source_key_key
  const rows = await db.execute<{ key: string; name: string }>(
    sql`select k.key, coalesce(s.data ->> 'name', p.name) as name
        from unnest(${sql.param(keys)}::text[]) as k (key)
        left join staging.bundle_rows s on s.bundle_id = ${bundleId}::uuid and s.file = 'people'
          and s.source_key = k.key
        left join people p on p.source_key = k.key
        where coalesce(s.data ->> 'name', p.name) is not null`,
    'objects',
  );
  return new Map(rows.map(({ key, name }) => [key, name]));
}

/** The files of the edition this load does not stage: what they say is what is live. */
export type LeftOutFiles = { officeholders: boolean; elections: boolean };

/** The offices of a page with everything their answers are held against. */
async function withFacts(
  db: Db,
  bundleId: string,
  offices: readonly AskedOffice[],
  input: { today: string; leftOut: LeftOutFiles; nicknames: NicknamePairs },
): Promise<(OfficeAnswers & { line: number })[]> {
  const { today, leftOut, nicknames } = input;
  const others = offices.flatMap(({ answers }) =>
    answers.flatMap(({ other_office_key: key }) => key ?? []),
  );
  const facts = await factsOf(db, bundleId, [
    ...new Set([...offices.map(({ office_key: key }) => key), ...others]),
  ]);
  const holdersOf = (key: string): SeatFactRow['holders'] => {
    const row = facts.get(key);
    return (leftOut.officeholders ? row?.live.holders : row?.staged.holders) ?? [];
  };
  const names = await namesOf(db, bundleId, [
    ...new Set([...facts.keys()].flatMap((key) => holdersOf(key).map((each) => each.personKey))),
  ]);
  return offices.map((office) => {
    const { office_key: key, seats, seats_known, answers, place, county } = office;
    const row = facts.get(key);
    const holders = holdersOf(key);
    // Whoever is live and not in the edition leaves with this load; the day they came is still a fact.
    const listed = new Set(holders.map(({ personKey }) => personKey));
    const former = (row?.live.holders ?? []).filter(({ personKey }) => !listed.has(personKey));
    const contestOf = ({ electionDate, kind, seat }: SeatFactRow['results'][number]): string =>
      `${electionDate}|${kind}|${seat ?? ''}`;
    const results = row?.staged.results ?? [];
    const contests = new Set(results.map(contestOf));
    const arrived = (row?.live.results ?? []).filter((each) => !contests.has(contestOf(each)));
    const people = [key, ...answers.flatMap(({ other_office_key: other }) => other ?? [])].flatMap(
      (each) => holdersOf(each).flatMap(({ personKey }) => names.get(personKey) ?? []),
    );
    return {
      line: office.line,
      answers,
      facts: {
        seats: seats_known ? seats : null,
        termYears: office.term_years,
        today,
        nicknames,
        holders: [
          ...holders.map((each) => ({ ...each, name: names.get(each.personKey) ?? null })),
          ...former.map((each) => ({ ...each, until: each.until ?? today, open: false })),
        ],
        results: [...results, ...arrived],
        votes: (leftOut.elections ? row?.live.votes : row?.staged.votes) ?? [],
      },
      names: people,
      words: namedWords([
        office.title,
        office.district,
        place?.name ?? null,
        county?.name ?? null,
        STATE_NAMES[place?.state ?? ''] ?? null,
      ]),
      unit: {
        name: place?.name ?? '',
        kind: place?.kind ?? '',
        state: place?.state ?? null,
        website: place?.website ?? null,
        countyWebsite: county?.website ?? null,
        countyGovSite: office.county_gov_site,
        stateWebsite: office.state_website,
      },
    };
  });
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

/** An answer without what can name a person: its quote, its seat's label, the address of its source. */
function withoutNames(
  answer: BUnnamedSeat,
  office: Pick<OfficeAnswers, 'words' | 'unit'>,
): { answer: BUnnamedSeat; leftOut: LeftOut } {
  const leftOut: LeftOut = {};
  const kept = { ...answer };
  if (answer.quote !== null && !saysNoName(answer.quote, office.words)) {
    kept.quote = null;
    leftOut.quote_withheld = 1;
  }
  if (answer.seat_label !== null && !saysNoName(answer.seat_label, office.words, 'every')) {
    kept.seat_label = null;
    leftOut.label_withheld = 1;
  }
  if (answer.source_url !== null) {
    const { url, publisher } = namelessSource(
      answer.source_url,
      office.words,
      office.unit,
      SOURCE_HOSTS,
    );
    if (url === null) {
      kept.source_url = null;
      kept.publisher = publisher;
      leftOut.link_withheld = 1;
    }
  }
  return { answer: kept, leftOut };
}

/** The answers of an office that stand, in their order, without what can name a person, and what was left out. */
export function fittingAnswers(office: OfficeAnswers): {
  kept: BUnnamedSeat[];
  leftOut: LeftOut;
} {
  const leftOut: LeftOut = {};
  const unnamed = office.answers.filter(
    ({ quote }) => quote === null || !namesOneOf(quote, office.names),
  );
  if (unnamed.length < office.answers.length) {
    addLeftOut(leftOut, { names_a_person: office.answers.length - unnamed.length });
  }
  const verdicts = judgeUnnamedSeats(unnamed, office.facts);
  const kept = unnamed.flatMap((answer, at) => {
    const verdict = verdicts[at]?.is ?? 'no_room';
    if (verdict !== 'stands') {
      addLeftOut(leftOut, { [verdict]: 1 });
      return [];
    }
    const nameless = withoutNames(answer, office);
    addLeftOut(leftOut, nameless.leftOut);
    return [nameless.answer];
  });
  return { kept, leftOut };
}

/** Runs the check over the staged offices and counts what it left out in `report`. */
export async function fitUnnamedSeats(
  db: Db,
  bundleId: string,
  report: StageReport,
  input: { today: string; leftOut: LeftOutFiles },
): Promise<void> {
  let after = 0;
  let nicknames: NicknamePairs | null = null;
  for (;;) {
    const asked = await page(db, bundleId, after);
    if (asked.length === 0) {
      return;
    }
    nicknames ??= await loadNicknamePairs(db);
    const offices = await withFacts(db, bundleId, asked, { ...input, nicknames });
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
    after = asked.at(-1)?.line ?? after;
    if (asked.length < PAGE_ROWS) {
      return;
    }
  }
}

/**
 * What of the rows' items was left out or withheld, as a warning that passes: one entry for the answers of
 * `offices`, one for the list days and one for the roles of `officeholders`. None where nothing was.
 */
export function leftOutWarnings(report: StageReport): GateResult[] {
  const { list_day: listDay, ...roles } = report.leftOut.officeholders ?? {};
  const named: [string, LeftOut][] = [
    ['unnamed_seats_fit', report.leftOut.offices ?? {}],
    ['list_days_valid', listDay === undefined ? {} : { list_day: listDay }],
    ['roles_valid', roles],
  ];
  return named.flatMap(([name, leftOut]) => {
    const reasons = Object.entries(leftOut).sort(([a], [b]) => (a < b ? -1 : 1));
    return reasons.length === 0
      ? []
      : [
          {
            name,
            passed: true,
            detail: `warning: left out ${reasons
              .map(([reason, count]) => `${reason} ${String(count)}`)
              .join(', ')}`.slice(0, DETAIL_MAX_CHARS),
          },
        ];
  });
}
