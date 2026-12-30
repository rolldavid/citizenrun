// Vendor-neutral nationwide party precinct committee canvass parsers covering Clarity ENR
// JSON/XML, Enhanced Voting JSON, and ES&S / County Summary CSV & HTML exports.
//
// Targets ~97,000 party precinct committee seats nationwide: TX Precinct Chair, WA Precinct
// Committee Officer, PA Committee Person (with Dauphin-style write-in acceptance guard), NJ
// gender-split County Committee, FL/MT gender-split Precinct Committeeman/Committeewoman, CA
// County Central Committee, and CT/MA Town & Ward Committees.
//
// Enforces three strict invariants on every parsed contest:
// 1. Anti-bleed guard: municipal, county, school, special-district, judicial, state, federal,
//    convention-delegate, ballot-measure, and election-board (Judge/Inspector of Elections)
//    contests are rejected and never classified as party precinct committee seats.
// 2. Write-in acceptance guard: aggregate write-ins are never seated; PA Committee Person
//    write-in winners must satisfy the minimum vote threshold (default 10 votes, Dauphin-style)
//    and official acceptance before seating — never seating 1-vote stray write-ins.
// 3. Zero-PII stripping: personal residential addresses, phone numbers, emails, and postal codes
//    are stripped from structured fields, CSV/HTML columns, and inline candidate text.
import { StateCodeSchema } from '@citizenrun/shared';
import type { StateCode } from '@citizenrun/shared';
import { load as loadHtml } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { z } from 'zod';
import { parseEnhancedVotingData } from '../enhanced-voting.ts';
import { choiceRole } from './aggregate.ts';
import { parseClarityDetailXml, parseClaritySummaryJson } from './clarity.ts';
import { cleanCell, decodeText, parseSeatCountFromTitle, parseVoteForInstruction } from './read.ts';
import type { ContestTally } from './types.ts';

export const PartyPrecinctPartySchema = z.enum(['DEM', 'REP']);
export type PartyPrecinctParty = z.infer<typeof PartyPrecinctPartySchema>;

export const PartyPrecinctGenderSlotSchema = z.enum(['male', 'female', 'any']);
export type PartyPrecinctGenderSlot = z.infer<typeof PartyPrecinctGenderSlotSchema>;

export const PartyPrecinctRoleKindSchema = z.enum([
  'precinct_chair',
  'precinct_committee_officer',
  'committee_person',
  'county_committee',
  'precinct_committeeman',
  'precinct_committeewoman',
  'central_committee',
  'town_committee',
  'ward_committee',
  'precinct_committeeperson',
]);
export type PartyPrecinctRoleKind = z.infer<typeof PartyPrecinctRoleKindSchema>;

export const PartyPrecinctVendorSchema = z.enum([
  'clarity_json',
  'clarity_xml',
  'enhanced_voting',
  'ess_csv',
  'county_html',
  'tally_adapter',
]);
export type PartyPrecinctVendor = z.infer<typeof PartyPrecinctVendorSchema>;

export const PartyPrecinctCandidateSchema = z.strictObject({
  name: z.string().min(1).max(200),
  votes: z.int().nonnegative(),
  writeIn: z.boolean(),
  qualifiedWriteIn: z.boolean(),
  acceptedWriteIn: z.boolean(),
  party: PartyPrecinctPartySchema.nullable(),
});
export type PartyPrecinctCandidate = z.infer<typeof PartyPrecinctCandidateSchema>;

export const PartyPrecinctWinnerSchema = z.strictObject({
  name: z.string().min(1).max(200),
  votes: z.int().positive(),
  writeIn: z.boolean(),
  seatRank: z.int().min(1),
});
export type PartyPrecinctWinner = z.infer<typeof PartyPrecinctWinnerSchema>;

export const WithheldWriteInReasonSchema = z.enum([
  'below_write_in_threshold',
  'unaccepted_write_in',
  'unqualified_write_in',
]);
export type WithheldWriteInReason = z.infer<typeof WithheldWriteInReasonSchema>;

export const WithheldWriteInWinnerSchema = z.strictObject({
  name: z.string().min(1).max(200),
  votes: z.int().positive(),
  reason: WithheldWriteInReasonSchema,
  minVotesRequired: z.int().min(1),
});
export type WithheldWriteInWinner = z.infer<typeof WithheldWriteInWinnerSchema>;

export const PartyPrecinctWinnerStatusSchema = z.enum([
  'determined',
  'partial_write_in_held',
  'held_write_in_guard',
  'held_tie',
  'held_aggregate_write_in',
  'uncontested_empty',
]);
export type PartyPrecinctWinnerStatus = z.infer<typeof PartyPrecinctWinnerStatusSchema>;

export const PartyPrecinctContestResultSchema = z.strictObject({
  state: StateCodeSchema,
  county: z.string().min(1).max(160).nullable(),
  vendor: PartyPrecinctVendorSchema,
  rawContestName: z.string().min(1).max(400),
  roleKind: PartyPrecinctRoleKindSchema,
  party: PartyPrecinctPartySchema,
  precinctCode: z.string().min(1).max(120),
  genderSlot: PartyPrecinctGenderSlotSchema,
  voteFor: z.int().min(1).max(100),
  candidates: z.array(PartyPrecinctCandidateSchema),
  writeInTotal: z.int().nonnegative(),
  winners: z.array(PartyPrecinctWinnerSchema),
  withheldWriteInWinners: z.array(WithheldWriteInWinnerSchema),
  winnerStatus: PartyPrecinctWinnerStatusSchema,
  strippedPiiFields: z.int().nonnegative(),
});
export type PartyPrecinctContestResult = z.infer<typeof PartyPrecinctContestResultSchema>;

export type WriteInGuardPolicy = {
  /** Minimum write-in votes required before a write-in winner may be seated (PA default: 10). */
  readonly minWriteInVotes: number;
  /** When true (PA default), write-in winners require official written acceptance before seating. */
  readonly requireOfficialAcceptance: boolean;
  /** When false (default), unqualified write-ins cannot be seated unless officially accepted. */
  readonly allowUnqualifiedWriteIn: boolean;
};

export type PartyPrecinctParseOptions = {
  readonly state: StateCode;
  readonly county?: string | null | undefined;
  readonly electionLabel?: string | null | undefined;
  readonly defaultParty?: PartyPrecinctParty | null | undefined;
  readonly writeInGuard?: Partial<WriteInGuardPolicy> | undefined;
  /** Optional explicit set of candidate names officially certified as accepted write-ins. */
  readonly acceptedWriteInNames?: ReadonlySet<string> | undefined;
  readonly source?: string | undefined;
};

/** Default PA Dauphin-style write-in guard: 10-vote threshold + official acceptance required. */
export const PA_DAUPHIN_WRITE_IN_GUARD: WriteInGuardPolicy = Object.freeze({
  minWriteInVotes: 10,
  requireOfficialAcceptance: true,
  allowUnqualifiedWriteIn: false,
});

/** Default non-PA write-in guard: qualified or accepted named write-in with >= 1 vote. */
export const DEFAULT_WRITE_IN_GUARD: WriteInGuardPolicy = Object.freeze({
  minWriteInVotes: 1,
  requireOfficialAcceptance: false,
  allowUnqualifiedWriteIn: false,
});

/** Resolves the active write-in acceptance policy for `state` with optional caller overrides. */
export function resolveWriteInGuardPolicy(
  state: StateCode,
  overrides?: Partial<WriteInGuardPolicy>,
): WriteInGuardPolicy {
  const base = state === 'PA' ? PA_DAUPHIN_WRITE_IN_GUARD : DEFAULT_WRITE_IN_GUARD;
  return {
    minWriteInVotes: overrides?.minWriteInVotes ?? base.minWriteInVotes,
    requireOfficialAcceptance:
      overrides?.requireOfficialAcceptance ?? base.requireOfficialAcceptance,
    allowUnqualifiedWriteIn: overrides?.allowUnqualifiedWriteIn ?? base.allowUnqualifiedWriteIn,
  };
}

// --- Zero-PII Stripping -------------------------------------------------------------------------

const PII_COLUMN_PATTERNS: readonly RegExp[] = [
  /^e?-?mail(?:[_\s-]?address)?$/iu,
  /^(?:home|work|cell|mobile|day|evening|contact)?[_\s-]*(?:phone|tel|telephone)(?:[_\s-]*(?:number|no|#))?$/iu,
  /^(?:street|residential|mailing|home|physical|candidate)?[_\s-]*addr(?:ess)?(?:\s*[12])?$/iu,
  /^(?:residence|street|city[_\s-]*state[_\s-]*zip|zip(?:[_\s-]*code)?|postal[_\s-]*code)$/iu,
];

const INLINE_EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;
const INLINE_PHONE_RE = /(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\b\d{3})[-.\s]\d{3}[-.\s]\d{4}\b/gu;
const INLINE_LABELED_PII_RE =
  /(?:^|[\s,;|(-]+)(?:e?-?mail|phone|tel|telephone|cell|mobile|addr(?:ess)?|residence)\s*[:=]\s*[^;|)]+/giu;
const INLINE_STREET_ADDRESS_RE =
  /(?:,\s*|\s*\|\s*|\s+-\s+)\d{1,6}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,4}\s+(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Blvd|Boulevard|Dr(?:ive)?|Ln|Lane|Ct|Court|Way|Cir(?:cle)?|Pl(?:ace)?|Ter(?:race)?|Pkwy|Parkway|Hwy|Highway)\b.*$/iu;

/** True when a structured key or CSV/HTML column header carries personal contact PII. */
export function isPiiColumnName(header: string): boolean {
  const normalized = header.trim().replace(/\s+/gu, ' ');
  return PII_COLUMN_PATTERNS.some((pattern) => pattern.test(normalized));
}

/**
 * Strips inline personal contact PII (emails, phone numbers, labeled contact segments, and
 * trailing street addresses) from candidate names or labels, returning the clean text and count
 * of stripped PII fragments.
 */
export function stripContactPiiFromText(raw: string): {
  readonly text: string;
  readonly strippedCount: number;
} {
  let text = cleanCell(raw);
  let strippedCount = 0;

  const stripPattern = (re: RegExp): void => {
    const matches = text.match(re);
    if (matches !== null && matches.length > 0) {
      strippedCount += matches.length;
      text = text.replace(re, ' ');
    }
  };

  stripPattern(INLINE_LABELED_PII_RE);
  stripPattern(INLINE_EMAIL_RE);
  stripPattern(INLINE_PHONE_RE);
  stripPattern(INLINE_STREET_ADDRESS_RE);

  text = text
    .replace(/\(\s*\)/gu, ' ')
    .replace(/[\s,;|/-]+$/u, '')
    .replace(/^[\s,;|/-]+/u, '')
    .replace(/\s+/gu, ' ')
    .trim();

  return { text, strippedCount };
}

/** Strips PII keys from an arbitrary JSON/CSV record object and returns the count removed. */
export function stripContactPiiFromRecord<V>(record: Readonly<Record<string, V>>): {
  readonly clean: Record<string, V>;
  readonly strippedCount: number;
} {
  const clean: Record<string, V> = {};
  let strippedCount = 0;
  for (const [key, value] of Object.entries(record)) {
    if (isPiiColumnName(key)) {
      const nonEmpty =
        typeof value === 'string' ? value.trim() !== '' : value !== null && value !== undefined;
      if (nonEmpty) {
        strippedCount += 1;
      }
      continue;
    }
    clean[key] = value;
  }
  return { clean, strippedCount };
}

// --- Anti-Bleed Classifier & Contest Metadata Extraction ----------------------------------------

/**
 * Strict anti-bleed guard: any contest mentioning municipal, county, township, school, special
 * district, judicial, state, federal, ballot-measure, convention-delegate, or precinct election
 * board offices (Judge/Inspector of Elections) is NEVER classified as a party precinct committee.
 */
const ANTI_BLEED_NON_PARTY_OFFICE_RE =
  /\b(?:mayor|city\s+council|town\s+council|village\s+(?:board|trustee|president)|borough\s+council|alderm[ae]n|selectboard|selectm[ae]n|council\s*(?:member|man|woman|person)|board\s+of\s+supervisors|county\s+(?:commission(?:er)?|board|executive|clerk|treasurer|assessor|auditor|recorder|coroner|surveyor|attorney|council|judge)|sheriff|constable|prosecut(?:or|ing\s+attorney)|district\s+attorney|state(?:'s)?\s+attorney|register\s+of\s+deeds|prothonotary|clerk\s+of\s+(?:the\s+)?(?:district\s+|circuit\s+|superior\s+)?court|tax\s+collector|highway\s+commissioner|road\s+commissioner|school\s+(?:board|director|trustee|committee)|board\s+of\s+education|superintendent|fire\s+district|water\s+(?:and\s+sewer\s+)?district|municipal\s+utility|emergency\s+services\s+district|\bmud\b|\besd\b|hospital\s+district|library\s+(?:board|trustee|district)|park\s+(?:board|district|commissioner)|soil\s+(?:and|&)\s+water|conservation\s+district|drainage\s+district|sanitation\s+district|irrigation\s+district|port\s+commissioner|township\s+(?:supervisor|trustee|clerk|assessor|auditor|collector)|judge\s+of\s+elections?|inspector\s+of\s+elections?|majority\s+inspector|minority\s+inspector|supreme\s+court|superior\s+court|commonwealth\s+court|court\s+of\s+common\s+pleas|circuit\s+court|district\s+judge|municipal\s+judge|magistrate|justice\s+of\s+the\s+peace|governor|lieutenant\s+governor|secretary\s+of\s+state|attorney\s+general|state\s+treasurer|comptroller|auditor\s+general|state\s+senat(?:or|e)|state\s+representative|general\s+assembly|assembly\s*member|u\.?s\.?\s+senat(?:or|e)|united\s+states\s+senat(?:or|e)|u\.?s\.?\s+representative|representative\s+in\s+congress|president\s+of\s+the\s+united\s+states|national\s+convention|alternate\s+delegate|delegate\s+to\s+the|proposition|ballot\s+(?:measure|question)|referendum|constitutional\s+amendment|charter\s+amendment|school\s+bond|tax\s+levy|retention|recall)\b/iu;

const POSITIVE_PARTY_COMMITTEE_RE =
  /\b(?:precinct\s+chair(?:person|man|woman)?|chair(?:person|man|woman)?\s*,?\s*(?:precinct|pct\.?)|precinct\s+committee\s+officer|\bpco\b|precinct\s+committee\s*(?:man|woman|men|women|person|member)s?|committee\s*(?:man|woman|men|women|person|member)s?\b|county\s+central\s+committee|county\s+committee|town\s+committee|ward\s+(?:\d+[a-z]?\s+)?committee|democratic\s+central\s+committee|republican\s+central\s+committee)\b/iu;

export type PartyPrecinctClassification = {
  readonly roleKind: PartyPrecinctRoleKind;
  readonly party: PartyPrecinctParty;
  readonly precinctCode: string;
  readonly genderSlot: PartyPrecinctGenderSlot;
};

/** Normalizes a party token or text snippet into `'DEM'`, `'REP'`, or `null`. */
export function normalizeMajorParty(raw: string | null | undefined): PartyPrecinctParty | null {
  if (raw == null) return null;
  const text = raw.trim();
  if (text === '') return null;
  const hasDem = /\b(?:democratic|democrat|dem|d)\b/iu.test(text);
  const hasRep = /\b(?:republican|rep|gop|r)\b/iu.test(text);
  if (hasDem && hasRep) return null;
  if (hasDem) return 'DEM';
  if (hasRep) return 'REP';
  return null;
}

/** Extracts an unambiguous party from contest title, party metadata, election label, or candidate parties. */
function extractContestParty(input: {
  readonly contestName: string;
  readonly partyText?: string | null | undefined;
  readonly electionLabel?: string | null | undefined;
  readonly defaultParty?: PartyPrecinctParty | null | undefined;
  readonly candidateParties?: readonly (string | null | undefined)[] | undefined;
}): PartyPrecinctParty | null {
  const fromPartyField = normalizeMajorParty(input.partyText);
  const fromTitle = (() => {
    const hasDem = /\b(?:democratic|democrat|dem)\b|\(\s*d\s*\)|[-–—]\s*d\s*$/iu.test(
      input.contestName,
    );
    const hasRep = /\b(?:republican|rep|gop)\b|\(\s*r\s*\)|[-–—]\s*r\s*$/iu.test(input.contestName);
    if (hasDem && hasRep) return null;
    if (hasDem) return 'DEM' as const;
    if (hasRep) return 'REP' as const;
    return null;
  })();

  if (fromPartyField !== null && fromTitle !== null && fromPartyField !== fromTitle) {
    return null;
  }
  if (fromPartyField !== null) return fromPartyField;
  if (fromTitle !== null) return fromTitle;

  const candidateNormalized = new Set<PartyPrecinctParty>();
  for (const p of input.candidateParties ?? []) {
    const norm = normalizeMajorParty(p);
    if (norm !== null) candidateNormalized.add(norm);
  }
  if (candidateNormalized.size === 1) {
    return [...candidateNormalized][0] ?? null;
  }

  const fromLabel = (() => {
    const label = input.electionLabel ?? '';
    const hasDem = /\b(?:democratic|dem)\b/iu.test(label);
    const hasRep = /\b(?:republican|rep)\b/iu.test(label);
    if (hasDem && !hasRep) return 'DEM' as const;
    if (hasRep && !hasDem) return 'REP' as const;
    return null;
  })();
  if (fromLabel !== null) return fromLabel;

  return input.defaultParty ?? null;
}

/** Extracts legally mandated gender seat slots strictly from explicit ballot title markers. */
export function extractGenderSlot(contestName: string): PartyPrecinctGenderSlot {
  const hasFemale =
    /\bcommittee\s*wom[ae]n\b|\bfemale\b|\bwomen(?:'s)?\b|\(\s*f\s*\)|[-–—]\s*f\b/iu.test(
      contestName,
    );
  const hasMale = /\bcommittee\s*m[ae]n\b|\bmale\b|\bmen(?:'s)?\b|\(\s*m\s*\)|[-–—]\s*m\b/iu.test(
    contestName,
  );
  if (hasFemale && !hasMale) return 'female';
  if (hasMale && !hasFemale) return 'male';
  return 'any';
}

function classifyRoleKind(
  contestName: string,
  genderSlot: PartyPrecinctGenderSlot,
): PartyPrecinctRoleKind {
  if (
    /\bprecinct\s+chair|\bchair(?:person|man|woman)?\b.*\b(?:precinct|pct\.?)\b/iu.test(contestName)
  ) {
    return 'precinct_chair';
  }
  if (/\bprecinct\s+committee\s+officer\b|\bpco\b/iu.test(contestName)) {
    return 'precinct_committee_officer';
  }
  if (/\bcentral\s+committee\b/iu.test(contestName)) {
    return 'central_committee';
  }
  if (/\bcounty\s+committee\b/iu.test(contestName)) {
    return 'county_committee';
  }
  if (/\btown\s+committee\b/iu.test(contestName)) {
    return 'town_committee';
  }
  if (/\bward\s+(?:\d+[a-z]?\s+)?committee\b/iu.test(contestName)) {
    return 'ward_committee';
  }
  if (/\bprecinct\s+committee\s*wom[ae]n\b/iu.test(contestName)) {
    return 'precinct_committeewoman';
  }
  if (/\bprecinct\s+committee\s*m[ae]n\b/iu.test(contestName)) {
    return 'precinct_committeeman';
  }
  if (/\bcommittee\s*person\b/iu.test(contestName)) {
    return 'committee_person';
  }
  if (genderSlot === 'female') return 'precinct_committeewoman';
  if (genderSlot === 'male') return 'precinct_committeeman';
  return 'precinct_committeeperson';
}

function normalizePrecinctCode(raw: string): string {
  return raw
    .replace(/^(?:precinct|pct\.?|district|dist\.?)\s+/iu, '')
    .replace(
      /\s*\((?:dem|democratic|rep|republican|d|r|male|female|m|f|vote\s+for\s+\d+)\)\s*/giu,
      ' ',
    )
    .replace(/\s*[-–—]\s*(?:dem|democratic|rep|republican|d|r|male|female|m|f)\s*$/iu, '')
    .replace(
      /\s*\bvote\s+for\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b.*$/iu,
      '',
    )
    .replace(/^[\s,:-]+|[\s,:-]+$/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Extracts a canonical precinct, ward-precinct, ward-district, or assembly/district code from the contest title. */
export function extractPrecinctCode(
  contestName: string,
  explicitPrecinct?: string | null,
): string | null {
  if (explicitPrecinct != null && explicitPrecinct.trim() !== '') {
    const cleaned = normalizePrecinctCode(explicitPrecinct);
    if (cleaned !== '') return cleaned;
  }

  // Strip leading/trailing party and gender markers before parsing the geographic code.
  const stripped = contestName
    .replace(/^(?:democratic|republican|dem|rep)(?:\s+party)?(?:\s*[-–—:]\s*|\s+)/iu, '')
    .replace(/\s*\((?:democratic|republican|dem|rep|d|r|male|female|m|f)\)\s*/giu, ' ')
    .replace(/\s*[-–—]\s*(?:democratic|republican|dem|rep|male|female)(?:\s+party)?\s*$/giu, '')
    .replace(
      /\s*\bvote\s+for\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b.*$/iu,
      '',
    )
    .replace(/\s+/gu, ' ')
    .trim();

  // 1. Ward + Precinct or Ward + District (PA / NJ): "Ward 04 Precinct 02", "Ward 2 District 5", "Lower Paxton Twp Pct 12"
  const wardPrecinct =
    /\b((?:[A-Za-z][A-Za-z.'-]+\s+){0,3}(?:twp\.?|township|boro\.?|borough|city)?\s*(?:ward\s+0*[A-Za-z0-9-]+(?:\s*,?\s*(?:precinct|pct\.?|district|dist\.?|div\.?)\s+0*[A-Za-z0-9-]+)?|\d+(?:st|nd|rd|th)\s+ward(?:\s*,?\s*(?:precinct|pct\.?|district|dist\.?)\s+0*[A-Za-z0-9-]+)?))/iu.exec(
      stripped,
    );
  if (wardPrecinct?.[1] !== undefined) {
    const code = normalizePrecinctCode(wardPrecinct[1]);
    if (code !== '') return code;
  }

  // 2. Named township/municipality + Precinct/District: "Lower Paxton Twp Pct 12", "Maplewood Dist 03"
  const muniDist =
    /(?:[-–—,:]\s*)([A-Za-z][A-Za-z.'-]*(?:\s+[A-Za-z0-9.'-]+){0,3}\s+(?:precinct|pct\.?|district|dist\.?)\s*#?0*[A-Za-z0-9][A-Za-z0-9.-]*)$/iu.exec(
      stripped,
    );
  if (muniDist?.[1] !== undefined) {
    const code = normalizePrecinctCode(muniDist[1]);
    if (code !== '') return code;
  }

  // 3. Explicit Precinct / Pct code: "Precinct 0142", "Pct 12A", "Precinct 3-4"
  // Iterate all matches so leading role titles ("Precinct Chair, Precinct 0142") skip "Chair"
  // and capture the real precinct identifier.
  const explicitPctRe = /\b(?:precinct|pct\.?)\s*#?\s*([0-9A-Za-z][0-9A-Za-z.-]{0,20})\b/giu;
  for (const match of stripped.matchAll(explicitPctRe)) {
    const candidate = match[1]?.trim() ?? '';
    if (
      candidate !== '' &&
      !/^(?:chair|chairperson|chairman|chairwoman|committee|committeeman|committeewoman|committeeperson|committeemen|committeewomen|officer|executive)$/iu.test(
        candidate,
      )
    ) {
      return candidate;
    }
  }

  // 4. Assembly / Supervisorial / Legislative District (CA Central Committee, CT/MA Town Committee)
  const numberedDist =
    /\b(\d{1,3}(?:st|nd|rd|th)\s+(?:assembly|supervisorial|senate|congressional|aldermanic)\s+district|(?:assembly|supervisorial|senate)\s+district\s+#?0*[0-9A-Za-z-]+|district\s+#?0*[0-9A-Za-z-]+|dist\.?\s+#?0*[0-9A-Za-z-]+)\b/iu.exec(
      stripped,
    );
  if (numberedDist?.[1] !== undefined) {
    const code = numberedDist[1].replace(/\s+/gu, ' ').trim();
    if (code !== '') return code;
  }

  // 5. PCO numeric/hyphenated code: "PCO - 14-0210" or "Precinct Committee Officer 105"
  const pcoCode =
    /\b(?:precinct\s+committee\s+officer|pco)\s*(?:[-–—,:]\s*|\s+)#?([0-9]{1,6}(?:-[0-9A-Za-z]{1,6})?|[0-9]{1,4}[A-Za-z])\b/iu.exec(
      stripped,
    );
  if (pcoCode?.[1] !== undefined) {
    return pcoCode[1].trim();
  }

  // 6. Town Committee At-Large (CT/MA)
  if (/\b(?:town|ward)\s+committee\b/iu.test(stripped)) {
    if (/\bat[\s-]?large\b/iu.test(stripped)) return 'At-Large';
    const townPrefix =
      /^(?:(?:democratic|republican|dem|rep)\s+)?([A-Za-z][A-Za-z.'-]*(?:\s+[A-Za-z.'-]+){0,2})\s+(?:democratic|republican|dem|rep)?\s*town\s+committee/iu.exec(
        stripped,
      );
    if (townPrefix?.[1] !== undefined) {
      const cleaned = townPrefix[1].trim();
      if (cleaned !== '' && normalizeMajorParty(cleaned) === null) return cleaned;
    }
    return 'At-Large';
  }

  // 7. Leading precinct code before role: "101 Precinct Committeeman" or "04-12 Precinct Chair"
  const leadingCode =
    /^(?:(?:democratic|republican|dem|rep)\s+)?([0-9]{1,6}(?:-[0-9A-Za-z]{1,6})?|[0-9]{1,4}[A-Za-z])\s+(?:precinct\s+)?(?:chair|committee)/iu.exec(
      stripped,
    );
  if (leadingCode?.[1] !== undefined) {
    return leadingCode[1].trim();
  }

  return null;
}

/**
 * Classifies a ballot contest title as a party precinct committee contest, or returns `null` when
 * the contest belongs to a non-party public office (anti-bleed guard) or lacks an unambiguous
 * major party (`DEM`/`REP`) or precinct/district identifier.
 */
export function classifyPartyPrecinctContest(input: {
  readonly contestName: string;
  readonly partyText?: string | null | undefined;
  readonly electionLabel?: string | null | undefined;
  readonly defaultParty?: PartyPrecinctParty | null | undefined;
  readonly explicitPrecinct?: string | null | undefined;
  readonly candidateParties?: readonly (string | null | undefined)[] | undefined;
}): PartyPrecinctClassification | null {
  const contestName = cleanCell(input.contestName).replace(/\s+/gu, ' ');
  if (contestName === '') return null;
  if (ANTI_BLEED_NON_PARTY_OFFICE_RE.test(contestName)) return null;
  if (!POSITIVE_PARTY_COMMITTEE_RE.test(contestName)) return null;

  const party = extractContestParty({
    contestName,
    partyText: input.partyText,
    electionLabel: input.electionLabel,
    defaultParty: input.defaultParty,
    candidateParties: input.candidateParties,
  });
  if (party === null) return null;

  const precinctCode = extractPrecinctCode(contestName, input.explicitPrecinct);
  if (precinctCode === null || precinctCode === '') return null;

  const genderSlot = extractGenderSlot(contestName);
  const roleKind = classifyRoleKind(contestName, genderSlot);

  return {
    roleKind,
    party,
    precinctCode,
    genderSlot,
  };
}

// --- Winner Determination & PA Dauphin-Style Write-In Acceptance Guard --------------------------

export type WinnerDeterminationResult = {
  readonly winners: readonly PartyPrecinctWinner[];
  readonly withheldWriteInWinners: readonly WithheldWriteInWinner[];
  readonly winnerStatus: PartyPrecinctWinnerStatus;
};

/**
 * Evaluates a single write-in candidate against the active write-in acceptance guard (e.g., PA
 * Dauphin-style minimum 10-vote threshold + official acceptance). Returns `null` when eligible to
 * seat, or the exact withholding reason when blocked.
 */
export function evaluateWriteInAcceptanceGuard(
  candidate: Pick<
    PartyPrecinctCandidate,
    'votes' | 'writeIn' | 'qualifiedWriteIn' | 'acceptedWriteIn'
  >,
  policy: WriteInGuardPolicy,
): WithheldWriteInReason | null {
  if (!candidate.writeIn) return null;
  if (candidate.votes < policy.minWriteInVotes) {
    return 'below_write_in_threshold';
  }
  if (policy.requireOfficialAcceptance && !candidate.acceptedWriteIn) {
    return 'unaccepted_write_in';
  }
  if (
    !policy.allowUnqualifiedWriteIn &&
    !candidate.qualifiedWriteIn &&
    !candidate.acceptedWriteIn
  ) {
    return 'unqualified_write_in';
  }
  return null;
}

/**
 * Determines winners for single-seat and multi-winner (`Vote for N`) party precinct committee
 * contests while enforcing:
 * - Zero-vote candidates never win.
 * - Ties at the N-th seat boundary hold the tied slots instead of picking arbitrarily.
 * - Aggregate unresolved write-in totals (`writeInTotal`) that equal or beat a candidate's vote
 *   total block seating for the contested slot(s) (`held_aggregate_write_in`).
 * - Write-in candidates must satisfy the state's write-in acceptance guard (PA Dauphin-style
 *   minimum vote threshold + official acceptance).
 */
export function determinePartyPrecinctWinners(input: {
  readonly candidates: readonly PartyPrecinctCandidate[];
  readonly writeInTotal: number;
  readonly voteFor: number;
  readonly policy: WriteInGuardPolicy;
}): WinnerDeterminationResult {
  const positive = input.candidates
    .filter((c) => c.votes > 0)
    .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));

  if (positive.length === 0) {
    if (input.writeInTotal > 0) {
      return {
        winners: [],
        withheldWriteInWinners: [],
        winnerStatus: 'held_aggregate_write_in',
      };
    }
    return {
      winners: [],
      withheldWriteInWinners: [],
      winnerStatus: 'uncontested_empty',
    };
  }

  const voteFor = Math.max(1, input.voteFor);

  // Detect a tie across the N-th seat cutoff before seating anyone at the tied vote count.
  let tieCutoffVotes: number | null = null;
  if (positive.length > voteFor) {
    const nthVotes = positive[voteFor - 1]?.votes ?? 0;
    const nextVotes = positive[voteFor]?.votes ?? 0;
    if (nthVotes > 0 && nthVotes === nextVotes) {
      tieCutoffVotes = nthVotes;
    }
  }

  const winners: PartyPrecinctWinner[] = [];
  const withheld: WithheldWriteInWinner[] = [];
  let blockedByAggregateWriteIn = false;
  let blockedByTie = false;

  const contenders = positive.slice(0, voteFor);
  for (const contender of contenders) {
    if (tieCutoffVotes !== null && contender.votes === tieCutoffVotes) {
      blockedByTie = true;
      continue;
    }
    if (input.writeInTotal > 0 && input.writeInTotal >= contender.votes) {
      blockedByAggregateWriteIn = true;
      continue;
    }
    if (contender.writeIn) {
      const reason = evaluateWriteInAcceptanceGuard(contender, input.policy);
      if (reason !== null) {
        withheld.push({
          name: contender.name,
          votes: contender.votes,
          reason,
          minVotesRequired: input.policy.minWriteInVotes,
        });
        continue;
      }
    }
    winners.push({
      name: contender.name,
      votes: contender.votes,
      writeIn: contender.writeIn,
      seatRank: winners.length + 1,
    });
  }

  let winnerStatus: PartyPrecinctWinnerStatus;
  if (withheld.length > 0 && winners.length === 0) {
    winnerStatus = 'held_write_in_guard';
  } else if (withheld.length > 0) {
    winnerStatus = 'partial_write_in_held';
  } else if (blockedByTie) {
    winnerStatus = 'held_tie';
  } else if (blockedByAggregateWriteIn) {
    winnerStatus = 'held_aggregate_write_in';
  } else if (winners.length === 0) {
    winnerStatus = 'uncontested_empty';
  } else {
    winnerStatus = 'determined';
  }

  return {
    winners,
    withheldWriteInWinners: withheld,
    winnerStatus,
  };
}

// --- Shared Builder from Normalized Contest Rows ------------------------------------------------

type RawCandidateInput = {
  readonly rawName: string;
  readonly votes: number;
  readonly partyText?: string | null | undefined;
  readonly writeIn?: boolean | undefined;
  readonly qualifiedWriteIn?: boolean | undefined;
  readonly acceptedWriteIn?: boolean | undefined;
  readonly extraStrippedPii?: number | undefined;
};

type RawContestInput = {
  readonly contestName: string;
  readonly partyText?: string | null | undefined;
  readonly explicitPrecinct?: string | null | undefined;
  readonly county?: string | null | undefined;
  readonly voteFor?: number | null | undefined;
  readonly writeInTotal?: number | undefined;
  readonly candidates: readonly RawCandidateInput[];
  readonly extraStrippedPii?: number | undefined;
};

const NAMED_WRITE_IN_SUFFIX_RE = /^(.+?)\s*\((?:write[- ]?in|w\/?i)\)$/iu;
const AGGREGATE_WRITE_IN_RE =
  /^(?:write[- ]?ins?|unresolved\s+write[- ]?ins?|scattered(?:\s+write[- ]?ins?)?|unqualified\s+write[- ]?ins?|total\s+write[- ]?ins?)$/iu;

function normalizeAcceptedSet(names: ReadonlySet<string> | undefined): ReadonlySet<string> {
  if (names === undefined || names.size === 0) return new Set();
  return new Set([...names].map((n) => n.trim().toLowerCase().replace(/\s+/gu, ' ')));
}

function buildPartyPrecinctResult(
  raw: RawContestInput,
  vendor: PartyPrecinctVendor,
  options: PartyPrecinctParseOptions,
  acceptedLower: ReadonlySet<string>,
  policy: WriteInGuardPolicy,
): PartyPrecinctContestResult | null {
  const classification = classifyPartyPrecinctContest({
    contestName: raw.contestName,
    partyText: raw.partyText,
    electionLabel: options.electionLabel,
    defaultParty: options.defaultParty,
    explicitPrecinct: raw.explicitPrecinct,
    candidateParties: raw.candidates.map((c) => c.partyText),
  });
  if (classification === null) return null;

  let strippedPiiFields = raw.extraStrippedPii ?? 0;
  let writeInTotal = Math.max(0, raw.writeInTotal ?? 0);
  const candidateMap = new Map<string, PartyPrecinctCandidate>();

  for (const item of raw.candidates) {
    strippedPiiFields += item.extraStrippedPii ?? 0;
    const rawTrimmed = cleanCell(item.rawName);
    if (rawTrimmed === '') continue;

    // Ignore non-candidate summary lines (overvotes, undervotes, ballots cast).
    const role = choiceRole(rawTrimmed);
    if (role === 'non_vote') continue;
    if (role === 'aggregate_writein' || AGGREGATE_WRITE_IN_RE.test(rawTrimmed)) {
      writeInTotal += Math.max(0, item.votes);
      continue;
    }

    const namedWiMatch = NAMED_WRITE_IN_SUFFIX_RE.exec(rawTrimmed);
    const isWriteIn = item.writeIn === true || namedWiMatch !== null;
    const nameBeforePii = namedWiMatch?.[1] ?? rawTrimmed;
    const stripped = stripContactPiiFromText(nameBeforePii);
    strippedPiiFields += stripped.strippedCount;
    const cleanName = stripped.text;
    if (cleanName === '' || AGGREGATE_WRITE_IN_RE.test(cleanName)) {
      writeInTotal += Math.max(0, item.votes);
      continue;
    }

    const acceptedByList = acceptedLower.has(cleanName.toLowerCase());
    const acceptedWriteIn = item.acceptedWriteIn === true || acceptedByList;
    const qualifiedWriteIn = item.qualifiedWriteIn === true || acceptedWriteIn;
    const candParty = normalizeMajorParty(item.partyText);

    const key = `${cleanName.toLowerCase()}|${isWriteIn ? 'wi' : 'ballot'}`;
    const existing = candidateMap.get(key);
    if (existing !== undefined) {
      candidateMap.set(key, {
        ...existing,
        votes: existing.votes + Math.max(0, item.votes),
        qualifiedWriteIn: existing.qualifiedWriteIn || qualifiedWriteIn,
        acceptedWriteIn: existing.acceptedWriteIn || acceptedWriteIn,
      });
    } else {
      candidateMap.set(key, {
        name: cleanName,
        votes: Math.max(0, item.votes),
        writeIn: isWriteIn,
        qualifiedWriteIn,
        acceptedWriteIn,
        party: candParty,
      });
    }
  }

  const candidates = [...candidateMap.values()].sort(
    (a, b) => b.votes - a.votes || a.name.localeCompare(b.name),
  );
  const voteFor =
    raw.voteFor !== undefined && raw.voteFor !== null && raw.voteFor > 0
      ? raw.voteFor
      : (parseSeatCountFromTitle(raw.contestName) ?? 1);

  const determined = determinePartyPrecinctWinners({
    candidates,
    writeInTotal,
    voteFor,
    policy,
  });

  const county = cleanCell(raw.county ?? options.county ?? undefined) || null;

  return PartyPrecinctContestResultSchema.parse({
    state: options.state,
    county,
    vendor,
    rawContestName: cleanCell(raw.contestName).replace(/\s+/gu, ' '),
    roleKind: classification.roleKind,
    party: classification.party,
    precinctCode: classification.precinctCode,
    genderSlot: classification.genderSlot,
    voteFor,
    candidates,
    writeInTotal,
    winners: determined.winners,
    withheldWriteInWinners: determined.withheldWriteInWinners,
    winnerStatus: determined.winnerStatus,
    strippedPiiFields,
  });
}

function sortPartyPrecinctResults(
  results: PartyPrecinctContestResult[],
): readonly PartyPrecinctContestResult[] {
  return results.sort(
    (a, b) =>
      a.state.localeCompare(b.state) ||
      (a.county ?? '').localeCompare(b.county ?? '') ||
      a.party.localeCompare(b.party) ||
      a.precinctCode.localeCompare(b.precinctCode) ||
      a.genderSlot.localeCompare(b.genderSlot) ||
      a.roleKind.localeCompare(b.roleKind),
  );
}

// --- Vendor Parser 1: Existing `ContestTally[]` Adapter -----------------------------------------

/** Extracts validated party precinct committee results from pre-parsed `ContestTally[]`. */
export function parsePartyPrecinctFromTallies(
  tallies: readonly ContestTally[],
  options: PartyPrecinctParseOptions,
  vendor: PartyPrecinctVendor = 'tally_adapter',
): readonly PartyPrecinctContestResult[] {
  const acceptedLower = normalizeAcceptedSet(options.acceptedWriteInNames);
  const policy = resolveWriteInGuardPolicy(options.state, options.writeInGuard);
  const results: PartyPrecinctContestResult[] = [];

  for (const tally of tallies) {
    const built = buildPartyPrecinctResult(
      {
        contestName: tally.contestName,
        partyText: tally.partyText,
        explicitPrecinct: tally.districtText,
        county: tally.jurisdictionText ?? options.county,
        voteFor: tally.magnitude,
        writeInTotal: tally.writeInTotal,
        candidates: tally.candidates.map((c) => ({
          rawName: c.name,
          votes: c.votes,
          partyText: c.partyText,
          writeIn: c.writeIn,
          qualifiedWriteIn: c.writeIn,
        })),
      },
      vendor,
      {
        ...options,
        electionLabel: tally.electionLabel ?? options.electionLabel,
      },
      acceptedLower,
      policy,
    );
    if (built !== null) results.push(built);
  }

  return sortPartyPrecinctResults(results);
}

// --- Vendor Parser 2: Clarity ENR JSON & XML ----------------------------------------------------

/**
 * Parses Clarity ENR `summary.json` / `sum.json` payloads into party precinct committee contest
 * results. Strips any extra PII properties if present on contest objects and enforces anti-bleed
 * and write-in acceptance guards.
 */
export function parseClarityJsonPartyPrecincts(
  raw: string | Uint8Array,
  options: PartyPrecinctParseOptions,
): readonly PartyPrecinctContestResult[] {
  const bytes = typeof raw === 'string' ? new TextEncoder().encode(raw) : raw;
  const source = options.source ?? 'clarity-party-precinct-json';
  const tallies = parseClaritySummaryJson(
    bytes,
    source,
    options.electionLabel ?? null,
    options.county ?? null,
  );
  return parsePartyPrecinctFromTallies(tallies, options, 'clarity_json');
}

/**
 * Parses Clarity ENR `detail.xml` payloads into party precinct committee contest results, enforcing
 * strict anti-bleed and write-in acceptance guards.
 */
export function parseClarityXmlPartyPrecincts(
  raw: string | Uint8Array,
  options: PartyPrecinctParseOptions,
): readonly PartyPrecinctContestResult[] {
  const bytes = typeof raw === 'string' ? new TextEncoder().encode(raw) : raw;
  const source = options.source ?? 'clarity-party-precinct-xml';
  const tallies = parseClarityDetailXml(bytes, undefined, source);
  return parsePartyPrecinctFromTallies(tallies, options, 'clarity_xml');
}

// --- Vendor Parser 3: Enhanced Voting JSON ------------------------------------------------------

/**
 * Parses Enhanced Voting `/data` JSON payloads (e.g. WA VoteWA Precinct Committee Officers, ID, FL)
 * into party precinct committee contest results, preserving `isQualifiedWriteIn` flags and
 * enforcing anti-bleed, write-in acceptance, and zero-PII invariants.
 */
export function parseEnhancedVotingPartyPrecincts(
  raw: string | Uint8Array,
  options: PartyPrecinctParseOptions,
): readonly PartyPrecinctContestResult[] {
  const bytes = typeof raw === 'string' ? new TextEncoder().encode(raw) : raw;
  const source = options.source ?? 'enhanced-voting-party-precinct';
  const parsedExport = parseEnhancedVotingData(
    bytes,
    options.county ? 'county' : 'statewide',
    source,
  );
  return parsePartyPrecinctFromTallies(
    parsedExport.tallies,
    {
      ...options,
      county: options.county ?? parsedExport.jurisdictionName,
      electionLabel: options.electionLabel ?? parsedExport.name,
    },
    'enhanced_voting',
  );
}

// --- Vendor Parser 4: ES&S / County Summary CSV -------------------------------------------------

function findHeaderKey(headers: readonly string[], patterns: readonly RegExp[]): string | null {
  for (const pattern of patterns) {
    const found = headers.find((h) => pattern.test(h.trim()));
    if (found !== undefined) return found;
  }
  return null;
}

function parseBoolCell(raw: string | undefined): boolean {
  const lower = cleanCell(raw).toLowerCase();
  return (
    lower === 'true' || lower === 'yes' || lower === 'y' || lower === '1' || lower === 'accepted'
  );
}

function parseIntCell(raw: string | undefined): number {
  const cleaned = cleanCell(raw).replace(/,/gu, '');
  if (!/^\d{1,10}$/u.test(cleaned)) return 0;
  return Number.parseInt(cleaned, 10);
}

/**
 * Parses ES&S / County Summary CSV election exports into party precinct committee contest results.
 * Automatically identifies contest, candidate, party, votes, vote-for, precinct, county, write-in,
 * and write-in acceptance columns while dropping & counting any PII columns (address/phone/email).
 */
export function parseEssCountyCsvPartyPrecincts(
  csvText: string | Uint8Array,
  options: PartyPrecinctParseOptions,
): readonly PartyPrecinctContestResult[] {
  const text = typeof csvText === 'string' ? csvText : decodeText(csvText);
  const rows = parseCsv<Record<string, string>>(text, {
    columns: true,
    skip_empty_lines: true,
    relax_column_count: true,
    trim: true,
  });

  if (rows.length === 0) return [];
  const firstRow = rows[0] ?? {};
  const headers = Object.keys(firstRow);

  const contestCol = findHeaderKey(headers, [
    /^contest(?:[_\s-]*(?:name|title))?$/iu,
    /^(?:office|race)(?:[_\s-]*(?:name|title))?$/iu,
  ]);
  const candidateCol = findHeaderKey(headers, [
    /^candidate(?:[_\s-]*name)?$/iu,
    /^(?:choice|selection)(?:[_\s-]*name)?$/iu,
    /^name$/iu,
  ]);
  const votesCol = findHeaderKey(headers, [
    /^(?:total[_\s-]*)?votes?$/iu,
    /^vote[_\s-]*count$/iu,
    /^tally$/iu,
  ]);
  const partyCol = findHeaderKey(headers, [/^party(?:[_\s-]*(?:code|name|abbr))?$/iu]);
  const voteForCol = findHeaderKey(headers, [/^vote[_\s-]*for$/iu, /^seats?$/iu, /^magnitude$/iu]);
  const precinctCol = findHeaderKey(headers, [
    /^precinct(?:[_\s-]*(?:name|code|id|number))?$/iu,
    /^(?:ward[_\s-]*precinct|district)$/iu,
  ]);
  const countyCol = findHeaderKey(headers, [/^county(?:[_\s-]*name)?$/iu]);
  const writeInCol = findHeaderKey(headers, [/^is[_\s-]*write[_\s-]*in$/iu, /^write[_\s-]*in$/iu]);
  const qualifiedWiCol = findHeaderKey(headers, [
    /^(?:is[_\s-]*)?qualified[_\s-]*write[_\s-]*in$/iu,
  ]);
  const acceptedWiCol = findHeaderKey(headers, [
    /^(?:write[_\s-]*in[_\s-]*)?accepted$/iu,
    /^official[_\s-]*acceptance$/iu,
  ]);

  if (contestCol === null || candidateCol === null || votesCol === null) {
    return [];
  }

  const groups = new Map<
    string,
    {
      contestName: string;
      partyText: string | null;
      explicitPrecinct: string | null;
      county: string | null;
      voteFor: number | null;
      candidates: RawCandidateInput[];
      extraStrippedPii: number;
    }
  >();

  for (const row of rows) {
    const { clean, strippedCount } = stripContactPiiFromRecord(row);
    const contestName = cleanCell(clean[contestCol]);
    const candidateName = cleanCell(clean[candidateCol]);
    if (contestName === '' || candidateName === '') continue;

    const partyText = partyCol !== null ? cleanCell(clean[partyCol]) || null : null;
    const explicitPrecinct = precinctCol !== null ? cleanCell(clean[precinctCol]) || null : null;
    const county =
      countyCol !== null
        ? cleanCell(clean[countyCol]) || options.county || null
        : (options.county ?? null);
    const rawVoteFor = voteForCol !== null ? (clean[voteForCol] ?? '') : '';
    const parsedVoteFor =
      parseVoteForInstruction(rawVoteFor) ??
      (/^\d{1,3}$/u.test(rawVoteFor.trim()) ? Number.parseInt(rawVoteFor.trim(), 10) : null);

    const groupKey = `${(county ?? '').toLowerCase()}|${contestName.toLowerCase()}|${(explicitPrecinct ?? '').toLowerCase()}|${(partyText ?? '').toLowerCase()}`;
    let group = groups.get(groupKey);
    if (group === undefined) {
      group = {
        contestName,
        partyText,
        explicitPrecinct,
        county,
        voteFor: parsedVoteFor,
        candidates: [],
        extraStrippedPii: 0,
      };
      groups.set(groupKey, group);
    }
    if (group.voteFor === null && parsedVoteFor !== null) {
      group.voteFor = parsedVoteFor;
    }
    group.extraStrippedPii += strippedCount;
    group.candidates.push({
      rawName: candidateName,
      votes: parseIntCell(clean[votesCol]),
      partyText,
      writeIn: writeInCol !== null ? parseBoolCell(clean[writeInCol]) : false,
      qualifiedWriteIn: qualifiedWiCol !== null ? parseBoolCell(clean[qualifiedWiCol]) : false,
      acceptedWriteIn: acceptedWiCol !== null ? parseBoolCell(clean[acceptedWiCol]) : false,
    });
  }

  const acceptedLower = normalizeAcceptedSet(options.acceptedWriteInNames);
  const policy = resolveWriteInGuardPolicy(options.state, options.writeInGuard);
  const results: PartyPrecinctContestResult[] = [];

  for (const group of groups.values()) {
    const built = buildPartyPrecinctResult(group, 'ess_csv', options, acceptedLower, policy);
    if (built !== null) results.push(built);
  }

  return sortPartyPrecinctResults(results);
}

// --- Vendor Parser 5: County Summary HTML -------------------------------------------------------

/**
 * Parses county election summary HTML tables into party precinct committee contest results.
 * Supports per-contest `<table>` blocks with `<caption>` / preceding heading (`h2`/`h3`/`h4`)
 * and strips any PII columns (address/phone/email) and inline PII from candidate cells.
 */
export function parseCountySummaryHtmlPartyPrecincts(
  html: string,
  options: PartyPrecinctParseOptions,
): readonly PartyPrecinctContestResult[] {
  const $ = loadHtml(html);
  const acceptedLower = normalizeAcceptedSet(options.acceptedWriteInNames);
  const policy = resolveWriteInGuardPolicy(options.state, options.writeInGuard);
  const results: PartyPrecinctContestResult[] = [];

  $('table').each((_, tableEl) => {
    const $table = $(tableEl);
    const caption = cleanCell($table.find('caption').first().text());
    const dataContest = cleanCell($table.attr('data-contest') ?? '');
    const prevHeading = cleanCell($table.prevAll('h1, h2, h3, h4, h5').first().text());
    const contestHeading = dataContest || caption || prevHeading;
    if (contestHeading === '') return;

    const headerCells: string[] = [];
    const $headerRow = $table.find('thead tr').first().length
      ? $table.find('thead tr').first()
      : $table.find('tr').first();
    $headerRow.find('th, td').each((__, cell) => {
      headerCells.push(cleanCell($(cell).text()));
    });

    const piiIndices = new Set<number>();
    headerCells.forEach((h, idx) => {
      if (isPiiColumnName(h)) piiIndices.add(idx);
    });

    const candIdx = headerCells.findIndex((h) => /^(?:candidate|choice|name)$/iu.test(h));
    const partyIdx = headerCells.findIndex((h) => /^party$/iu.test(h));
    const votesIdx = headerCells.findIndex((h) => /^(?:total\s+)?votes?$/iu.test(h));
    const wiIdx = headerCells.findIndex((h) => /^write[- ]?in$/iu.test(h));
    const acceptedIdx = headerCells.findIndex((h) => /^(?:accepted|status)$/iu.test(h));

    if (candIdx === -1 || votesIdx === -1) return;

    const candidates: RawCandidateInput[] = [];
    let extraStrippedPii = 0;

    const $bodyRows = $table.find('tbody tr').length
      ? $table.find('tbody tr')
      : $table.find('tr').slice(1);

    $bodyRows.each((__, tr) => {
      const cells: string[] = [];
      $(tr)
        .find('td, th')
        .each((___, td) => {
          cells.push(cleanCell($(td).text()));
        });
      if (cells.length === 0) return;

      for (const idx of piiIndices) {
        if ((cells[idx] ?? '').trim() !== '') extraStrippedPii += 1;
      }

      const rawName = cells[candIdx] ?? '';
      if (rawName === '') return;
      const votes = parseIntCell(cells[votesIdx]);
      const partyText = partyIdx >= 0 ? cells[partyIdx] || null : null;
      const writeIn = wiIdx >= 0 ? parseBoolCell(cells[wiIdx]) : false;
      const acceptedWriteIn = acceptedIdx >= 0 ? parseBoolCell(cells[acceptedIdx]) : false;

      candidates.push({
        rawName,
        votes,
        partyText,
        writeIn,
        acceptedWriteIn,
      });
    });

    const dataVoteFor = $table.attr('data-vote-for');
    const voteFor =
      (dataVoteFor !== undefined ? parseVoteForInstruction(dataVoteFor) : null) ??
      (dataVoteFor !== undefined && /^\d{1,3}$/u.test(dataVoteFor.trim())
        ? Number.parseInt(dataVoteFor.trim(), 10)
        : null) ??
      parseVoteForInstruction(contestHeading) ??
      parseSeatCountFromTitle(contestHeading);

    const built = buildPartyPrecinctResult(
      {
        contestName: contestHeading,
        county: $table.attr('data-county') ?? options.county,
        voteFor,
        candidates,
        extraStrippedPii,
      },
      'county_html',
      options,
      acceptedLower,
      policy,
    );
    if (built !== null) results.push(built);
  });

  return sortPartyPrecinctResults(results);
}
