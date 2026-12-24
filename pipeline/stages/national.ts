// Stage 2's national step (PIPE-known-bodies step 4b, D-943): the President and the Vice President
// on the nation, with their cited facts, one general election per presidential year of the window,
// the elector contests of each election (51 State units and the district units of Maine and
// Nebraska), each State's presidential ballot access where its rules module defines it, and the
// current holders from `executive.yaml` with their dates checked against Amendment XX. Pure.
import { isOpeningDate, isOpeningNotSet, novemberElectionDay } from '@citizenrun/rules';
import type { FeeRule, SignatureRule, StateRules, TrackOut } from '@citizenrun/rules';
import {
  BElectionSchema,
  BElectorContestSchema,
  BOfficePowerSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonSchema,
  BallotTrackSchema,
  kebab,
  personSlug,
  roundHalfAwayFromZero,
} from '@citizenrun/shared';
import type {
  BElection,
  BElectorContest,
  BOffice,
  BOfficePower,
  BOfficeholder,
  BPerson,
  BallotTrack,
  FieldMetaMap,
  FieldMetaRow,
} from '@citizenrun/shared';
import { resolve } from '../lib/confidence.ts';
import type { Evidence } from '../lib/confidence.ts';
import type { ConflictRow } from '../lib/conflicts.ts';
import type { ElectoralVotesFile, ElectoralVotesRow, PartiesFile } from '../lib/data-files.ts';
import { normaliseParty } from '../lib/party.ts';
import { officeIdentity } from '../lib/slug.ts';
import { EXECUTIVE_DATASET, EXECUTIVE_URL } from '../sources/congress-executive.ts';
import type { ExecutiveHolder, ExecutivePerson } from '../sources/congress-executive.ts';
import type { CitedNode } from '../templates/cited.ts';
import type { GroundedMark } from '../templates/ground.ts';
import { termStartDate } from '../templates/term-start.ts';
import { turnoutClasses, turnoutKey } from './expand/turnout.ts';
import {
  DC_ELECTORS,
  DISTRICT_ALLOCATION,
  ELECTORS_PER_STATE,
  PRESIDENCY_PAY,
  PRESIDENCY_PAY_AS_OF,
  PRESIDENTIAL_ELECTION_DAY,
  PRESIDENTIAL_TERM_START,
  PRESIDENT_TERM,
  PRESIDENT_TERM_LIMIT,
  VICE_PRESIDENT_TERM,
  presidencyEligibility,
} from './presidency.ts';
import type { PresidencyMarkKey, PresidencyMarks } from './presidency.ts';
import { congressWikipedia, holderDates } from './s02-known.ts';
import type { HolderDateRule, SlugAssigner } from './s02-known.ts';
import { electionWindow } from './shared/contests.ts';
import { computedEvidence, datasetEvidence, statuteEvidence } from './shared/evidence.ts';
import { PersonSourceRowSchema } from './shared/person-source.ts';
import type { PersonSourceRow } from './shared/person-source.ts';
import type { RelevanceDefaults } from './shared/reference.ts';

/** The one nation row, its district and the state code its offices carry (D-943). */
export const NATION_KEY = 'nation:US';
export const NATION_STATE = 'US';
export const NATION_NAME = 'United States';

export type NationalOfficeType = 'us-president' | 'us-vice-president';

type OfficeSpec = {
  readonly typeId: NationalOfficeType;
  readonly title: string;
  readonly term: CitedNode & { readonly value: number };
  readonly termMark: PresidencyMarkKey;
  readonly limit: (CitedNode & { readonly value: number }) | null;
  readonly limitMark: PresidencyMarkKey | null;
  readonly payMark: PresidencyMarkKey;
  readonly termType: 'prez' | 'viceprez';
};

/** The two offices, in the order they are built. */
export const NATIONAL_OFFICES: readonly OfficeSpec[] = [
  {
    typeId: 'us-president',
    title: 'President of the United States',
    term: PRESIDENT_TERM,
    termMark: 'president_term',
    limit: PRESIDENT_TERM_LIMIT,
    limitMark: 'president_term_limit',
    payMark: 'president_pay',
    termType: 'prez',
  },
  {
    typeId: 'us-vice-president',
    title: 'Vice President of the United States',
    term: VICE_PRESIDENT_TERM,
    termMark: 'vice_president_term',
    limit: null, // no provision limits the Vice President's terms
    limitMark: null,
    payMark: 'vice_president_pay',
    termType: 'viceprez',
  },
];

export const NATIONAL_COUNTS = [
  'nation_offices',
  'presidential_elections',
  'elector_contests',
  'elector_elections_unapportioned',
  'ballot_tracks_known',
  'executive_people_invalid',
  'holders',
  'holders_since_known',
  'holders_term_end_known',
  'holders_term_end_agree',
  'holders_term_end_conflict',
] as const;
export type NationalCount = (typeof NATIONAL_COUNTS)[number];

export type NationalInput = {
  readonly today: string;
  readonly now: Date;
  /** `executive.yaml`'s people and the instant it was read; null when it could not be had. */
  readonly executive: {
    readonly people: readonly ExecutivePerson[];
    readonly holders: {
      readonly president: ExecutiveHolder | null;
      readonly vicePresident: ExecutiveHolder | null;
    };
    readonly invalid: number;
    readonly checkedAt: string;
  } | null;
  /** data/electoral-votes.yaml, validated. */
  readonly electoralVotes: ElectoralVotesFile;
  readonly marks: PresidencyMarks;
  /** Each State's rules module, by postal code; a State with none is absent. */
  readonly rulesByState: Readonly<Partial<Record<string, StateRules>>>;
  readonly relevanceDefaults: RelevanceDefaults;
  readonly parties: PartiesFile;
  readonly assignSlugs: SlugAssigner;
  readonly assignPersonSlugs: SlugAssigner;
};

export type NationalOutput = {
  readonly offices: readonly BOffice[];
  readonly officePowers: readonly BOfficePower[];
  readonly elections: readonly BElection[];
  readonly electorContests: readonly BElectorContest[];
  readonly people: readonly BPerson[];
  readonly personSources: readonly PersonSourceRow[];
  readonly officeholders: readonly BOfficeholder[];
  readonly counts: Readonly<Record<NationalCount, number>>;
  /** The holder term ends whose two sources disagree (`reports/conflicts/s02-known/US`). */
  readonly conflicts: readonly ConflictRow[];
  /** The identities whose slug could not be assigned. */
  readonly slugFailures: readonly string[];
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function sortBy<T>(rows: readonly T[], key: (row: T) => string): T[] {
  return [...rows].sort((a, b) => byteOrder(key(a), key(b)));
}

/** A cited constant's `field_meta` entry: medium when its quote is grounded, low otherwise. */
function citedMeta(node: CitedNode, mark: GroundedMark, fallbackCheckedAt: string): FieldMetaRow {
  return {
    source_url: node.source_url,
    quote: node.quote,
    confidence: mark.grounded ? 'medium' : 'low',
    checked_at: mark.checked_at ?? fallbackCheckedAt,
    rule_citation: node.citation,
  };
}

/** The office's pay columns and their proof from its constant, or none when it is not defined. */
function payOf(
  typeId: NationalOfficeType,
  mark: GroundedMark,
): {
  columns: Pick<BOffice, 'pay_kind' | 'pay_amount_cents' | 'pay_period' | 'pay_annual_cents'>;
  fieldMeta: FieldMetaMap;
} {
  const pay = PRESIDENCY_PAY[typeId];
  if (pay === null) {
    return {
      columns: { pay_kind: null, pay_amount_cents: null, pay_period: null, pay_annual_cents: null },
      fieldMeta: {},
    };
  }
  const meta = citedMeta(pay, mark, `${PRESIDENCY_PAY_AS_OF}T00:00:00.000Z`);
  return {
    columns: {
      pay_kind: 'salary',
      pay_amount_cents: pay.value,
      pay_period: 'year',
      pay_annual_cents: pay.value,
    },
    fieldMeta: {
      pay_kind: meta,
      pay_amount_cents: meta,
      pay_period: meta,
      pay_annual_cents: meta,
    },
  };
}

function isPresidentialYear(year: number): boolean {
  return year % 4 === 0;
}

/**
 * The presidential general elections of the window of `today` (PIPE-expand step 8), and the next
 * one after the window when none of them is after `today`, like the congressional generals of
 * step 4a.
 */
export function presidentialElectionDates(today: string): readonly string[] {
  const window = electionWindow(today);
  const dates = window.years
    .filter(isPresidentialYear)
    .map((year) => novemberElectionDay(year))
    .filter((date) => date >= window.from && date <= window.to);
  if (dates.some((date) => date > today)) {
    return dates;
  }
  for (let year = Number(today.slice(0, 4)); ; year += 1) {
    const date = novemberElectionDay(year);
    if (isPresidentialYear(year) && date > today) {
      return [...dates, date];
    }
  }
}

/**
 * The year of the presidential election that elects the successor of the current holders: the
 * first presidential year, from the year before `today`, whose term under Amendment XX has not
 * begun by `today` (between an election and January 20 that is the election just held).
 */
export function presidentialSuccessorYear(today: string): number {
  for (let year = Number(today.slice(0, 4)) - 1; ; year += 1) {
    if (isPresidentialYear(year) && termStartDate(PRESIDENTIAL_TERM_START.value, year) > today) {
      return year;
    }
  }
}

/**
 * Whether the register's apportionment is the one in force for the electors of `year`: a
 * census's apportionment holds for the Congresses elected from two years after it to ten years
 * after it, so the 2020 census's serves the 2024 and 2028 elections.
 */
export function apportionmentCovers(censusYear: number, year: number): boolean {
  return year >= censusYear + 2 && year <= censusYear + 10;
}

/** A fee rule's amount: a fixed fee, a real 0 for none, a percent of the office's pay when known. */
function feeCents(rule: FeeRule, payAnnualCents: number | null): number | null {
  switch (rule.kind) {
    case 'fixed':
      return rule.cents;
    case 'none':
      return 0;
    case 'percent_of_annual_pay':
      return payAnnualCents === null
        ? null
        : roundHalfAwayFromZero((rule.percent * payAnnualCents) / 100);
  }
}

/** A signature rule's count: fixed, a range's least, a real 0 for none; a percent is not known. */
function signatureCount(rule: SignatureRule): number | null {
  switch (rule.kind) {
    case 'fixed':
      return rule.count;
    case 'range':
      return rule.min;
    case 'none':
      return 0;
    case 'percent_of_registered':
    case 'percent_of_votes':
      return null;
  }
}

/** The rules module's presidential tracks as ballot tracks, each with its closing date's proof. */
export function ballotTracksOf(
  outs: readonly TrackOut[],
  payAnnualCents: number | null,
  now: Date,
): BallotTrack[] {
  return outs.map((out) => {
    const closing = out.closesOn.citation;
    const { meta } = resolve(
      'closes_on',
      [computedEvidence(out.closesOn.value, closing, null, now)],
      now,
    );
    return BallotTrackSchema.parse({
      track: out.track,
      opens_on: isOpeningDate(out.opensOn) ? out.opensOn.value : null,
      ...(isOpeningNotSet(out.opensOn) ? { opening_basis: 'not_set_by_law' as const } : {}),
      closes_on: out.closesOn.value,
      closes_time: out.closesTime?.value ?? null,
      petition_opens: out.petitionOpens?.value ?? null,
      petition_due: out.petitionDue?.value ?? null,
      fee_cents: out.fee === null ? null : feeCents(out.fee.value, payAnnualCents),
      signatures: out.signatures === null ? null : signatureCount(out.signatures.value),
      where_to_file: out.whereToFile?.value ?? null,
      basis: 'computed',
      source_url: closing.sourceUrl,
      quote: closing.quote,
      rule_citation: closing.citation,
      confidence: meta?.confidence ?? 'low',
      checked_at: meta?.checked_at ?? now.toISOString(),
    } satisfies BallotTrack);
  });
}

/** One unit of a State's electors: the State at large or one congressional district. */
type ElectorUnit = {
  readonly state: string;
  readonly unit: 'state' | `cd:${string}`;
  readonly keySuffix: string;
  readonly allocation: 'statewide' | 'district';
  readonly electoralVotes: number;
  readonly fieldMeta: FieldMetaMap;
};

const DISTRICT_MARKS: Readonly<Record<'ME' | 'NE', PresidencyMarkKey>> = {
  ME: 'maine_allocation',
  NE: 'nebraska_allocation',
};

function districtAllocationOf(state: string): CitedNode | null {
  return state === 'ME' || state === 'NE' ? DISTRICT_ALLOCATION[state] : null;
}

/**
 * The electors of one State from the register (D-943): a statewide State is one unit; Maine and
 * Nebraska are their at-large unit and one unit of one elector per congressional district. A
 * State's elector count is proved by the Census table and the Archives' allocation page (the
 * District's by Amendment XXIII and that page), resolved with `keepSources`.
 */
function electorUnits(
  row: ElectoralVotesRow,
  register: ElectoralVotesFile,
  marks: PresidencyMarks,
  now: Date,
): ElectorUnit[] {
  const checkedAt = now.toISOString();
  const district = districtAllocationOf(row.state);
  if (district !== null && (row.state === 'ME' || row.state === 'NE')) {
    const meta = citedMeta(district, marks[DISTRICT_MARKS[row.state]], checkedAt);
    const fieldMeta: FieldMetaMap = { electoral_votes: meta, allocation: meta };
    const units: ElectorUnit[] = [
      {
        state: row.state,
        unit: 'state',
        keySuffix: row.state,
        allocation: 'district',
        electoralVotes: row.electoral_votes - row.house_seats,
        fieldMeta,
      },
    ];
    for (let n = 1; n <= row.house_seats; n += 1) {
      units.push({
        state: row.state,
        unit: `cd:${String(n)}`,
        keySuffix: `${row.state}-cd${String(n)}`,
        allocation: 'district',
        electoralVotes: 1,
        fieldMeta,
      });
    }
    return units;
  }
  const archives = datasetEvidence(row.electoral_votes, {
    source_url: register.apportionment.checked_against.source_url,
    quote: register.apportionment.checked_against.quote,
    checked_at: checkedAt,
  });
  const evidence: Evidence[] = [archives];
  if (row.state === 'DC') {
    const mark = marks.dc_electors;
    if (mark.grounded) {
      evidence.push(
        statuteEvidence(row.electoral_votes, {
          source_url: DC_ELECTORS.source_url,
          quote: DC_ELECTORS.quote,
          rule_citation: DC_ELECTORS.citation,
          checked_at: mark.checked_at ?? checkedAt,
        }),
      );
    }
  } else {
    evidence.push(
      datasetEvidence(row.electoral_votes, {
        source_url: register.apportionment.source_url,
        quote: register.apportionment.quote,
        checked_at: checkedAt,
      }),
    );
  }
  const electoral = resolve('electoral_votes', evidence, now, { keepSources: true });
  const fieldMeta: FieldMetaMap = {
    // No State statute is quoted for statewide allocation: the clause that leaves the manner to
    // each legislature is its only proof here, so the entry is low.
    allocation: {
      source_url: ELECTORS_PER_STATE.source_url,
      quote: ELECTORS_PER_STATE.quote,
      confidence: 'low',
      checked_at: marks.electors_per_state.checked_at ?? checkedAt,
      rule_citation: ELECTORS_PER_STATE.citation,
    },
  };
  if (electoral.meta !== null) {
    fieldMeta['electoral_votes'] = electoral.meta;
  }
  return [
    {
      state: row.state,
      unit: 'state',
      keySuffix: row.state,
      allocation: 'statewide',
      electoralVotes: row.electoral_votes,
      fieldMeta,
    },
  ];
}

/** A person's display name: the file's official full name, else first and last. */
function displayName(person: ExecutivePerson): string {
  return person.officialFull ?? `${person.firstName} ${person.lastName}`;
}

function zeroCounts(): Record<NationalCount, number> {
  return Object.fromEntries(NATIONAL_COUNTS.map((name) => [name, 0])) as Record<
    NationalCount,
    number
  >;
}

/** The national step of stage 2 (PIPE-known-bodies step 4b); pure. */
export function buildNational(input: NationalInput): NationalOutput {
  const { now, today, marks } = input;
  const counts = zeroCounts();
  const slugFailures: string[] = [];

  // Slugs: the office's title as its base (PIPE-slugs), so the President's slug is
  // `president-of-the-united-states`.
  const identities = new Map(
    NATIONAL_OFFICES.map((spec) => [
      spec.typeId,
      officeIdentity(NATION_KEY, spec.typeId, NATION_KEY),
    ]),
  );
  const officeSlugs = input.assignSlugs(
    NATIONAL_OFFICES.map((spec) => ({
      identity: identities.get(spec.typeId) ?? '',
      base: kebab(spec.title),
    })),
  );

  // Elections: one general per presidential year, the same dates for both offices.
  const dates = presidentialElectionDates(today);
  const classes = turnoutClasses(
    NATIONAL_OFFICES.flatMap((spec) =>
      dates.map((date) => ({
        state: NATION_STATE,
        date,
        kind: 'general' as const,
        party: null,
        officeTypeId: spec.typeId,
        statewide: false,
      })),
    ),
  );
  const nextDate = dates.find((date) => date >= today) ?? null;

  // The holders and their people.
  const holders = input.executive?.holders ?? { president: null, vicePresident: null };
  counts.executive_people_invalid = input.executive?.invalid ?? 0;
  const holderOf = (spec: OfficeSpec): ExecutiveHolder | null =>
    spec.termType === 'prez' ? holders.president : holders.vicePresident;
  const people = new Map<string, Omit<BPerson, 'slug'>>();
  const sources = new Map<string, PersonSourceRow>();
  for (const spec of NATIONAL_OFFICES) {
    const holder = holderOf(spec);
    if (holder === null || people.has(holder.personKey)) {
      continue;
    }
    const { person } = holder;
    people.set(holder.personKey, {
      source_key: holder.personKey,
      name: displayName(person),
      first_name: person.firstName,
      middle_name: null,
      last_name: person.lastName,
      suffix: null,
      party: holder.party === null ? null : normaliseParty(holder.party, input.parties),
      photo: null,
      website: null,
      roster_only: false,
      origin: { created_by: 'bundle', key: holder.personKey, datasets: [EXECUTIVE_DATASET] },
    });
    sources.set(
      holder.personKey,
      PersonSourceRowSchema.parse({
        person_key: holder.personKey,
        bioguide: person.bioguide,
        wikipedia_urls: [...congressWikipedia(person.wikipedia)],
        wikidata_qid: null,
        nickname_alias: null,
      } satisfies PersonSourceRow),
    );
  }
  const personSlugs = input.assignPersonSlugs(
    [...people.values()].map((p) => ({
      identity: p.source_key,
      base: personSlug(p.name, p.source_key),
    })),
  );

  const rule: HolderDateRule = {
    node: PRESIDENTIAL_TERM_START,
    mark: marks.term_start,
    electionYear: presidentialSuccessorYear(today),
  };

  const offices: BOffice[] = [];
  const officePowers: BOfficePower[] = [];
  const elections: BElection[] = [];
  const contests: BElectorContest[] = [];
  const officeholders: BOfficeholder[] = [];
  const conflicts: ConflictRow[] = [];
  const nowIso = now.toISOString();
  const tracksByElection = new Map<string, Map<string, BallotTrack[] | null>>();

  for (const spec of NATIONAL_OFFICES) {
    const identity = identities.get(spec.typeId) ?? '';
    const slug = officeSlugs.get(identity);
    if (slug === undefined) {
      slugFailures.push(identity);
      continue;
    }
    const pay = payOf(spec.typeId, marks[spec.payMark]);
    const fieldMeta: FieldMetaMap = {
      ...pay.fieldMeta,
      term_years: citedMeta(spec.term, marks[spec.termMark], nowIso),
    };
    if (spec.limit !== null && spec.limitMark !== null) {
      fieldMeta['term_limit_terms'] = citedMeta(spec.limit, marks[spec.limitMark], nowIso);
    }
    offices.push(
      BOfficeSchema.parse({
        source_key: slug,
        slug,
        jurisdiction_key: NATION_KEY,
        district_key: NATION_KEY,
        office_type_id: spec.typeId,
        title: spec.title,
        placeholder: false,
        seats: 1,
        body_size: null,
        seats_up_next: nextDate === null ? null : 1,
        vacant_seats_up_next: null,
        term_years: spec.term.value,
        term_limit_terms: spec.limit?.value ?? null,
        // No provision makes either office partisan; the people's party shows through their label.
        partisan: null,
        party_selection: null,
        electorate: null,
        ...pay.columns,
        pay_change_note: null,
        pay_max_cents: null,
        pay_max_period: null,
        pay_max_annual_cents: null,
        benefits: null,
        hours_per_week: null,
        full_time: null,
        meeting_times: null,
        fits_day_job: null,
        filing_fee_cents: null,
        signatures_required: null,
        where_to_file: null,
        eligibility: presidencyEligibility(spec.typeId, marks),
        field_meta: fieldMeta,
      } satisfies BOffice),
    );
    counts.nation_offices += 1;

    for (const [powerId, relevance] of input.relevanceDefaults.get(spec.typeId) ?? []) {
      officePowers.push(
        BOfficePowerSchema.parse({
          source_key: `${slug}|${powerId}`,
          office_key: slug,
          power_id: powerId,
          relevance,
          quote: null,
          source_url: null,
          confidence: 'low',
          checked_at: null,
        } satisfies BOfficePower),
      );
    }

    for (const date of dates) {
      const contestKey = { date, kind: 'general' as const, party: null };
      const { meta } = resolve(
        'election_date',
        [computedEvidence(date, PRESIDENTIAL_ELECTION_DAY, null, now)],
        now,
      );
      const electionKey = `${slug}|${turnoutKey(contestKey)}`;
      elections.push(
        BElectionSchema.parse({
          source_key: electionKey,
          office_key: slug,
          election_date: date,
          kind: 'general',
          party: null,
          turnout_class: classes.get(turnoutKey(contestKey)),
          deadline_conflict: null,
          field_meta: meta === null ? {} : { election_date: meta },
        }),
      );
      counts.presidential_elections += 1;

      const year = Number(date.slice(0, 4));
      if (!apportionmentCovers(input.electoralVotes.apportionment.census_year, year)) {
        // The register holds another census's apportionment: no contest is made up (D-088).
        counts.elector_elections_unapportioned += 1;
        continue;
      }
      let tracks = tracksByElection.get(date);
      if (tracks === undefined) {
        tracks = new Map();
        tracksByElection.set(date, tracks);
      }
      for (const row of input.electoralVotes.states) {
        let ballot = tracks.get(row.state);
        if (ballot === undefined) {
          const outs = input.rulesByState[row.state]?.presidentialTracks?.({
            state: row.state,
            electionDate: date,
          });
          ballot =
            outs === undefined
              ? null
              : ballotTracksOf(outs, PRESIDENCY_PAY['us-president']?.value ?? null, now);
          tracks.set(row.state, ballot);
        }
        for (const unit of electorUnits(row, input.electoralVotes, marks, now)) {
          if (ballot !== null) counts.ballot_tracks_known += 1;
          contests.push(
            BElectorContestSchema.parse({
              source_key: `${slug}|${date}|${unit.keySuffix}`,
              office_key: slug,
              election_key: electionKey,
              election_date: date,
              state: unit.state,
              unit: unit.unit,
              allocation: unit.allocation,
              electoral_votes: unit.electoralVotes,
              total_votes: null,
              winner_votes: null,
              margin_votes: null,
              candidates: null,
              certified: false,
              ballot_tracks: ballot,
              source_url: null,
              checked_at: null,
              field_meta: unit.fieldMeta,
            } satisfies BElectorContest),
          );
          counts.elector_contests += 1;
        }
      }
    }

    const holder = holderOf(spec);
    const checkedAt = input.executive?.checkedAt ?? nowIso;
    if (holder !== null && personSlugs.has(holder.personKey)) {
      const sourceKey = `${slug}|${holder.personKey}|`;
      const id = String(holder.person.govtrack);
      const held = holderDates(
        sourceKey,
        {
          since: holder.since,
          termEnd: holder.termEnd,
          sourceUrl: EXECUTIVE_URL,
          sinceQuote: `govtrack ${id}, start ${holder.since}`,
          termEndQuote: `govtrack ${id}, end ${holder.termEnd}`,
          checkedAt,
        },
        rule,
        now,
      );
      counts.holders += 1;
      if (held.since !== null) counts.holders_since_known += 1;
      if (held.term_end !== null) counts.holders_term_end_known += 1;
      if (held.agree) counts.holders_term_end_agree += 1;
      if (held.conflict !== null) {
        counts.holders_term_end_conflict += 1;
        conflicts.push(held.conflict);
      }
      officeholders.push(
        BOfficeholderSchema.parse({
          source_key: sourceKey,
          office_key: slug,
          person_key: holder.personKey,
          seat_label: null,
          since: held.since,
          until: null,
          term_end: held.term_end,
          seat_up_next: nextDate === null ? null : true,
          term_limited: null,
          not_running: null,
          cash_on_hand_cents: null,
          cash_as_of: null,
          cash_source_url: null,
          field_meta: held.field_meta,
        } satisfies BOfficeholder),
      );
    }
  }

  const personRows: BPerson[] = [];
  const sourceRows: PersonSourceRow[] = [];
  for (const person of people.values()) {
    const slug = personSlugs.get(person.source_key);
    if (slug === undefined) {
      slugFailures.push(person.source_key);
      continue;
    }
    personRows.push(BPersonSchema.parse({ ...person, slug } satisfies BPerson));
    const source = sources.get(person.source_key);
    if (source !== undefined) sourceRows.push(source);
  }

  return {
    offices: sortBy(offices, (o) => o.source_key),
    officePowers: sortBy(officePowers, (p) => p.source_key),
    elections: sortBy(elections, (e) => e.source_key),
    electorContests: sortBy(contests, (c) => c.source_key),
    people: sortBy(personRows, (p) => p.source_key),
    personSources: sortBy(sourceRows, (s) => s.person_key),
    officeholders: sortBy(officeholders, (h) => h.source_key),
    counts,
    conflicts: sortBy(conflicts, (row) => row.row_key),
    slugFailures,
  };
}
