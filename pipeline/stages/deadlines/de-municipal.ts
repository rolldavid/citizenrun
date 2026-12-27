// Delaware municipal charter and Candidate Solicitation Notice filing tracks for Stage 5
// (15 Del. C. Chapter 75 Subchapter IV: §§ 7550(d), 7550(h), 7555(a)).
import type { StateRules } from '@citizenrun/rules';
import {
  deMunicipalitySlug,
  lookupDeCharterRuleByUnitKey,
  resolveDeMunicipalFiling,
} from '@citizenrun/rules/states/de/charter-filing';
import type { DeSolicitationNoticeInput } from '@citizenrun/rules/states/de/charter-filing';
import { BFilingTrackSchema } from '@citizenrun/shared';
import type { BElection, BFilingTrack } from '@citizenrun/shared';
import { resolve } from '../../lib/confidence.ts';
import { checkTrackDates } from '../../lib/plausibility.ts';
import { computedEvidence } from '../shared/evidence.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/u;

/** Census unit keys of Delaware towns outside DE_CHARTER_FILING_RULES that may post notices. */
const EXTRA_DE_TOWN_SLUGS_BY_UNIT: Readonly<Record<string, string>> = Object.freeze({
  'census:124147': 'bellefonte',
  'census:124150': 'bethel',
  'census:161528': 'elsmere',
  'census:124146': 'houston',
  'census:101813': 'leipsic',
  'census:194930': 'middletown',
  'census:101815': 'newark',
  'census:101821': 'southbethany',
});

export type DeMunicipalTrackResult = {
  readonly kept: readonly BFilingTrack[];
  readonly implausible: readonly string[];
};

/** Whether Stage 5 resolves this election via Delaware municipal charter/notice filing rules. */
export function isDeCharterMunicipalElection(
  state: string,
  ref: OfficeRefRow,
  election: BElection,
): boolean {
  return (
    state === 'DE' &&
    ref.jurisdiction_kind === 'city' &&
    ref.track_set !== 'de_muni_wilmington' &&
    election.kind === 'general' &&
    election.party === null
  );
}

function findMatchingNotice(
  slug: string,
  electionDate: string,
  notices: readonly DeSolicitationNoticeInput[],
): DeSolicitationNoticeInput | null {
  const byTown = notices.filter((n) => deMunicipalitySlug(n.municipality) === slug);
  if (byTown.length === 0) return null;
  const exactDate = byTown.find((n) => n.electionDate === electionDate);
  if (exactDate !== undefined) return exactDate;
  const year = electionDate.slice(0, 4);
  return byTown.find((n) => n.electionDate === null || n.electionDate.startsWith(year)) ?? null;
}

/**
 * Resolves a Delaware charter municipality's nonpartisan filing track from its verified charter
 * rule (packages/rules/src/states/de/charter-filing.ts) and any posted Candidate Solicitation
 * Notice (15 Del. C. § 7555(a)). Posted notices override charter closing dates/times.
 */
export function deMunicipalTracksFor(input: {
  readonly election: BElection;
  readonly ref: OfficeRefRow;
  readonly rules: StateRules;
  readonly now: Date;
  readonly newestRetrievedOn: string | null;
  readonly notices: readonly DeSolicitationNoticeInput[];
}): DeMunicipalTrackResult {
  const charter = lookupDeCharterRuleByUnitKey(input.ref.jurisdiction_key);
  const slug = charter?.slug ?? EXTRA_DE_TOWN_SLUGS_BY_UNIT[input.ref.jurisdiction_key] ?? null;
  if (slug === null) {
    return { kept: [], implausible: [] };
  }

  const notice = findMatchingNotice(slug, input.election.election_date, input.notices);
  const resolved = resolveDeMunicipalFiling({
    municipality: charter?.name ?? notice?.municipality ?? slug,
    electionDate: input.election.election_date,
    holidays: (year) => input.rules.holidays(year),
    notice,
    officeRole: input.ref.office_type_id === 'mayor' ? 'mayor' : 'council',
  });

  if (resolved.closesOn === null || resolved.citation === null) {
    return { kept: [], implausible: [] };
  }

  const sourceKey = `${input.election.source_key}|nonpartisan`;
  const failure = checkTrackDates(
    {
      opens_on: resolved.opensOn,
      closes_on: resolved.closesOn,
      petition_opens: null,
      petition_due: null,
    },
    input.election.election_date,
  );
  if (failure !== null) {
    return { kept: [], implausible: [sourceKey] };
  }

  const { meta } = resolve(
    'closes_on',
    [computedEvidence(resolved.closesOn, resolved.citation, input.newestRetrievedOn, input.now)],
    input.now,
  );
  if (meta === null) {
    return { kept: [], implausible: [] };
  }

  const closesTime =
    resolved.closesTime !== null && HHMM.test(resolved.closesTime) ? resolved.closesTime : null;

  const track = BFilingTrackSchema.parse({
    source_key: sourceKey,
    election_key: input.election.source_key,
    track: 'nonpartisan',
    opens_on: resolved.opensOn,
    closes_on: resolved.closesOn,
    closes_time: closesTime,
    petition_opens: null,
    petition_due: null,
    fee_cents: resolved.feeCents,
    signatures: resolved.signaturesRequired,
    where_to_file: resolved.whereToFile,
    basis: 'computed',
    source_url: resolved.citation.sourceUrl,
    quote: resolved.citation.quote,
    rule_citation: resolved.citation.citation,
    confidence: meta.confidence,
    checked_at: meta.checked_at,
    field_meta: {},
  });

  return { kept: [track], implausible: [] };
}
