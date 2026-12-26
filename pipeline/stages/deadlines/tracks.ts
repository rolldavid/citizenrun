// The filing tracks of one election (PIPE-deadlines steps 1 and 2): each track the rules module
// returns, with its fee and signatures evaluated, its proof from the closing date's citation and a
// `field_meta` entry for every other column whose citation differs.
import { evaluateFee, evaluateSignatures, isOpeningDate, isOpeningNotSet } from '@citizenrun/rules';
import type { Citation, StateRules, TrackOut } from '@citizenrun/rules';
import { BFilingTrackSchema } from '@citizenrun/shared';
import type { BElection, BFilingTrack, FieldMetaRow } from '@citizenrun/shared';
import { resolve } from '../../lib/confidence.ts';
import { checkTrackDates } from '../../lib/plausibility.ts';
import { computedEvidence } from '../shared/evidence.ts';
import { toRulesOfficeRef } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { ohioMunicipalReview, reviewedMunicipalTrack } from './ohio-municipal.ts';
import type { MunicipalReview } from './ohio-municipal.ts';

export type ImplausibleRule =
  | 'closes_after_election'
  | 'opens_after_closes'
  | 'petition_after_election'
  | 'petition_opens_after_due';

export type TrackInput = {
  readonly election: BElection;
  readonly ref: OfficeRefRow;
  readonly state: string;
  readonly rules: StateRules;
  readonly now: Date;
  readonly newestRetrievedOn: string | null;
};

export type TrackResult = {
  readonly municipalReview?: MunicipalReview;
  readonly kept: readonly BFilingTrack[];
  readonly implausible: readonly { readonly sourceKey: string; readonly rule: ImplausibleRule }[];
};

/** A rules citation whose source the proof rule refuses (no https URL): a defect in the module. */
export class TrackProofMissing extends Error {
  override readonly name = 'TrackProofMissing';

  constructor(field: string) {
    super(`a computed ${field} has no https source in its citation`);
  }
}

/** The plausibility check names of `checkTrackDates`, as the rules this stage reports. */
const RULE_OF_CHECK: Readonly<Record<string, ImplausibleRule>> = Object.freeze({
  closes_before_election: 'closes_after_election',
  opens_before_closes: 'opens_after_closes',
  petition_due_before_election: 'petition_after_election',
  petition_opens_before_due: 'petition_opens_after_due',
});

/** Columns that take their own `field_meta` entry when their citation differs from the closing date's. */
type MetaColumn =
  | 'opens_on'
  | 'closes_time'
  | 'petition_opens'
  | 'petition_due'
  | 'fee_cents'
  | 'signatures'
  | 'where_to_file';

function sameCitation(a: Citation, b: Citation): boolean {
  return a.citation === b.citation && a.sourceUrl === b.sourceUrl && a.quote === b.quote;
}

/** PIPE-confidence over one computed value: its level, check time and proof. */
function computedMeta(
  field: string,
  value: unknown,
  citation: Citation,
  input: Pick<TrackInput, 'now' | 'newestRetrievedOn'>,
): FieldMetaRow {
  const { meta } = resolve(
    field,
    [computedEvidence(value, citation, input.newestRetrievedOn, input.now)],
    input.now,
  );
  if (meta === null) {
    throw new TrackProofMissing(field);
  }
  return meta;
}

const NY_DESIGNATING_CAPS = new Map([
  ['N.Y. Election Law § 6-136(1)', 15000],
  ['N.Y. Election Law § 6-136(2)(g)', 1250],
  ['N.Y. Election Law § 6-136(2)(h)', 1000],
  ['N.Y. Election Law § 6-136(2)(i)', 500],
]);
const NY_INDEPENDENT_CAPS = new Map([
  ['N.Y. Election Law § 6-142(1)', 45000],
  ['N.Y. Election Law § 6-142(2)(a)', 1500],
  ['N.Y. Election Law § 6-142(2)(e)', 3500],
  ['N.Y. Election Law § 6-142(2)(f)', 3000],
  ['N.Y. Election Law § 6-142(2)(g)', 1500],
]);

// These provisions encode bounds with a separate
// statutory formula. Never publish a bound as the required number
// without the applicable voter, party enrollment or election denominator.
function petitionLimit(state: string, out: TrackOut): Citation | null {
  const rule = out.signatures;
  // Unlike an allowed interval for petition submissions, these are bounds
  // on the required minimum. Office population is not voter registration.
  if (
    state === 'IA' &&
    out.track === 'nonpartisan' &&
    rule?.value.kind === 'range' &&
    rule.value.min === 10 &&
    rule.value.max === 50 &&
    rule.citation.citation === 'Iowa Code § 277.4(2)(a)'
  )
    return rule.citation;
  // New Jersey uses a party's previous Assembly primary vote within
  // this jurisdiction for both countywide and election-district petitions.
  if (state === 'NJ' && out.track === 'party_primary' && rule?.value.kind === 'range') {
    const { min, max } = rule.value;
    const section = rule.citation.citation;
    if (section === 'N.J.S.A. 19:23-8(b)' && min === 150 && max === 300) return rule.citation;
    if (
      min === 1 &&
      max === 10 &&
      (section === 'N.J.S.A. 19:23-8(d), (e)' ||
        section === 'N.J.S.A. 19:23-8, as amended by P.L.2023, c.288')
    )
      return rule.citation;
  }
  if (rule?.value.kind !== 'fixed') return null;
  const section = rule.citation.citation;
  // Direct nominations depend on the last Assembly general election.
  // The primary's fixed minima under 19:23-8(a) remain exact.
  if (
    state === 'NJ' &&
    out.track === 'independent' &&
    section === 'N.J.S.A. 19:13-5' &&
    (rule.value.count === 250 || rule.value.count === 2000)
  )
    return rule.citation;
  // New York P6 item 5. Section 6-164 adopts the designating threshold.
  // Signature and deadline sources differ. The run plan cites the formula
  // directly, without attaching it to the section 6-158 deadline.
  if (state === 'NY') {
    const designation = out.track === 'write_in' || out.track === 'party_primary';
    const key =
      out.track === 'write_in' ? section.replace(/^N\.Y\. Election Law § 6-164; /, '') : section;
    const cap = designation
      ? NY_DESIGNATING_CAPS.get(key)
      : out.track === 'independent'
        ? NY_INDEPENDENT_CAPS.get(key)
        : undefined;
    return cap === rule.value.count ? rule.citation : null;
  }
  if (
    state === 'MO' &&
    out.track === 'independent' &&
    rule.value.count === 10_000 &&
    section === 'RSMo 115.321.4'
  )
    return rule.citation;
  if (
    state === 'ND' &&
    out.track === 'nonpartisan' &&
    rule.value.count === 300 &&
    (section === 'N.D.C.C. § 40-21-07' || section === 'N.D.C.C. § 16.1-11-11')
  )
    return rule.citation;
  if (
    state === 'SD' &&
    out.track === 'party_primary' &&
    rule.value.count === 50 &&
    (section === 'SDCL 12-6-7' ||
      section === 'SDCL 12-6-4' ||
      section === 'SDCL 12-6-4 (before SL 2026, ch 35, § 5)')
  )
    return rule.citation;
  if (
    state === 'SC' &&
    ((out.track === 'independent' &&
      rule.value.count === 10_000 &&
      (section === 'S.C. Code § 7-13-351' || section === 'S.C. Code § 7-11-70')) ||
      (out.track === 'nonpartisan' &&
        rule.value.count === 100 &&
        section === 'S.C. Code § 48-9-1220'))
  )
    return rule.citation;
  if (
    state === 'MD' &&
    out.track === 'independent' &&
    rule.value.count === 10_000 &&
    section === 'Md. Code, Election Law § 5-703(e)(1)'
  )
    return rule.citation;
  // Texas district, county, and precinct independent petitions require the lesser of 500 or 5% of
  // the last gubernatorial vote in the territory.
  if (
    state === 'TX' &&
    out.track === 'independent' &&
    rule.value.count === 500 &&
    (section === 'Tex. Elec. Code § 142.007' || section === 'Tex. Elec. Code § 142.007(2)')
  )
    return rule.citation;
  // Colorado county unaffiliated petitions require the lesser of 1,000 or 2% of the last general
  // election vote in the county.
  if (
    state === 'CO' &&
    out.track === 'independent' &&
    rule.value.count === 1000 &&
    (section === 'C.R.S. 1-4-802(1)(f)(I)' || section === 'C.R.S. 1-4-802(1)(c)(VII)')
  )
    return rule.citation;
  // Utah county unaffiliated petitions require the lesser of 300 or 5% of registered voters.
  // The rules module cites the closing deadline section, which rolls to 20A-1-104 when June 15
  // falls on a weekend or holiday.
  if (
    state === 'UT' &&
    out.track === 'independent' &&
    rule.value.count === 300 &&
    (section === 'Utah Code 20A-9-502(5)(a)' ||
      section === 'Utah Code 20A-9-502(5)(a)(ii)(B)' ||
      section === 'Utah Code 20A-9-503(1)(a)(i)' ||
      section === 'Utah Code 20A-9-503(1)(a)(i), as amended by Laws 2022, S.B. 170' ||
      section === 'Utah Code 20A-1-104(4)' ||
      section === 'Utah Code 20A-1-104(3)(b)(iv)')
  )
    return rule.citation;
  if (state !== 'VT' || rule.value.count !== 30) return null;
  if (
    (out.track === 'nonpartisan' && section === '17 V.S.A. § 2681(b)') ||
    (out.track === 'independent' && section === '17 V.S.A. § 2402(b)(1)(E)')
  )
    return rule.citation;
  return null;
}

/** The B-filing_tracks rows of one election; implausible tracks are dropped and reported. */
export function tracksFor(input: TrackInput): TrackResult {
  const { election, ref, state, rules } = input;
  const office = toRulesOfficeRef(ref, state);
  const outs = rules.filingTracks({
    office,
    contest: { date: election.election_date, kind: election.kind, party: election.party },
  });
  const kept: BFilingTrack[] = [];
  const implausible: { sourceKey: string; rule: ImplausibleRule }[] = [];
  const review = state === 'OH' ? ohioMunicipalReview(ref, election) : null;
  for (const proposed of outs) {
    const out =
      review === null ? proposed : reviewedMunicipalTrack(review, proposed, ref, election);
    if (out === null) continue;
    const sourceKey = `${election.source_key}|${out.track}`;
    const openingNotSet = isOpeningNotSet(out.opensOn);
    if (openingNotSet && out.opensOn.sectionsRead.length === 0) {
      throw new RangeError(`track ${sourceKey} marks opening not_set_by_law without sectionsRead`);
    }
    const opensOnDate = isOpeningDate(out.opensOn) ? out.opensOn.value : null;
    const dates = {
      opens_on: opensOnDate,
      closes_on: out.closesOn.value,
      petition_opens: out.petitionOpens?.value ?? null,
      petition_due: out.petitionDue?.value ?? null,
    };
    const failure = checkTrackDates(dates, election.election_date);
    if (failure !== null) {
      const rule = RULE_OF_CHECK[failure.check];
      if (rule === undefined) {
        throw new TypeError(`an unknown track date check ${failure.check}`);
      }
      implausible.push({ sourceKey, rule });
      continue;
    }
    // A fee of `none` is a real 0; a percent of unknown pay is null (00 section 4.5).
    // Florida ss. 99.092(1) and 105.031(3) use 12 times the monthly salary
    // authorized on the July 1 immediately before qualifying. Chapter 99 also
    // excludes special qualification pay. OfficeRef has no such rate evidence.
    // Keep the percentage in the rules and leave direct fee notices alone.
    const needsJulyRate = state === 'FL' && out.fee?.value.kind === 'percent_of_annual_pay';
    const feeCents = out.fee === null || needsJulyRate ? null : evaluateFee(out.fee.value, office);
    const limit = petitionLimit(state, out);
    const signatures =
      out.signatures === null || limit !== null
        ? null
        : evaluateSignatures(out.signatures.value, { office });
    const due = out.petitionDue?.citation ?? null;
    // Null counts cannot carry field_meta. Keep the deadline quote verbatim and
    // separately identify the petition's signature clause only on the same source.
    const petitionCitation =
      state === 'VT' && limit && due && limit.sourceUrl === due.sourceUrl
        ? {
            ...due,
            citation: `${due.citation} (deadline). ${limit.citation} (signatures) — ${limit.quote}`,
          }
        : due;
    // Missouri's filing authority and lesser-of clause share §115.321.
    // §115.329 supplies only the window. Keep each field's quote intact.
    const filing = out.whereToFile?.citation ?? null;
    const filingCitation =
      state === 'MO' && limit && filing && limit.sourceUrl === filing.sourceUrl
        ? {
            ...filing,
            citation: `${filing.citation} (filing). ${limit.citation} (signatures) — lesser of 10,000 or 2% of voters who voted at the last election for candidates for this office.`,
          }
        : filing;
    const closing = out.closesOn.citation;
    const proof = computedMeta('closes_on', out.closesOn.value, closing, input);
    const columns: readonly {
      readonly field: MetaColumn;
      readonly value: string | number | null;
      readonly citation: Citation | null;
    }[] = [
      {
        field: 'opens_on',
        value: openingNotSet ? 'not_set_by_law' : dates.opens_on,
        citation: out.opensOn?.citation ?? null,
      },
      {
        field: 'closes_time',
        value: out.closesTime?.value ?? null,
        citation: out.closesTime?.citation ?? null,
      },
      {
        field: 'petition_opens',
        value: dates.petition_opens,
        citation: out.petitionOpens?.citation ?? null,
      },
      {
        field: 'petition_due',
        value: dates.petition_due,
        citation: petitionCitation,
      },
      { field: 'fee_cents', value: feeCents, citation: out.fee?.citation ?? null },
      { field: 'signatures', value: signatures, citation: out.signatures?.citation ?? null },
      {
        field: 'where_to_file',
        value: out.whereToFile?.value ?? null,
        citation: filingCitation,
      },
    ];
    const fieldMeta: Record<string, FieldMetaRow> = {};
    for (const column of columns) {
      if (column.value === null || column.citation === null) {
        continue;
      }
      if (
        !(column.field === 'opens_on' && openingNotSet) &&
        sameCitation(column.citation, closing)
      ) {
        continue;
      }
      fieldMeta[column.field] = computedMeta(column.field, column.value, column.citation, input);
    }
    kept.push(
      BFilingTrackSchema.parse({
        source_key: sourceKey,
        election_key: election.source_key,
        track: out.track,
        opens_on: dates.opens_on,
        ...(openingNotSet ? { opening_basis: 'not_set_by_law' as const } : {}),
        closes_on: dates.closes_on,
        // Only when the module's citation states the hour (LR-2); never assumed.
        closes_time: out.closesTime?.value ?? null,
        petition_opens: dates.petition_opens,
        petition_due: dates.petition_due,
        fee_cents: feeCents,
        signatures,
        where_to_file: out.whereToFile?.value ?? null,
        basis: 'computed',
        source_url: closing.sourceUrl,
        quote: closing.quote,
        rule_citation: closing.citation,
        confidence: proof.confidence,
        checked_at: proof.checked_at,
        field_meta: fieldMeta,
      }),
    );
  }
  return review === null ? { kept, implausible } : { kept, implausible, municipalReview: review };
}
