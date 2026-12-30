// Parser for Wisconsin county-level combined April spring election candidate listings and
// multi-town sample ballot packets (e.g., Sauk County combined Candidate Listing, Oneida/Douglas/
// Sawyer/Pepin/Forest/Crawford combined sample ballots).
//
// Reads all town, village, city, county, and school district contests from a single county list,
// preserves town-vs-city distinction, disambiguates multi-county town names using the county
// context, enforces the target April spring election year, and drops all contact PII in memory.
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow } from '@citizenrun/shared';
import {
  disambiguateWisconsinUnit,
  wiSpringElectionDate,
} from '../../../sources/wi-town-caucus.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import type { ParseResult, ParsedFiling } from '../../types.ts';

export const WI_COUNTY_FILINGS_SOURCE_PREFIX = 'wi-county-combined';

export type WiCombinedJurisdictionKind =
  'town' | 'village' | 'city' | 'school_district' | 'county' | 'special_district';

export type WiCombinedCandidateEntry = {
  readonly jurisdictionKind: WiCombinedJurisdictionKind;
  readonly jurisdictionName: string;
  readonly countyName: string;
  readonly unitKey: string | null;
  readonly officeTitle: string;
  readonly voteFor: number | null;
  readonly candidateName: string;
  readonly electionDate: string;
  readonly sourceUrl: string;
};

export type WiCountyCombinedParseResult = {
  readonly status: 'ok' | 'stale_election' | 'no_election_date';
  readonly electionYear: number | null;
  readonly electionDate: string | null;
  readonly entries: readonly WiCombinedCandidateEntry[];
  readonly jurisdictionsCovered: number;
  readonly strippedPiiCount: number;
  readonly parseResult: ParseResult;
};

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;
const PHONE_RE = /(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]?\d{3}[-.\s]?\d{4}\b/gu;
const ADDRESS_RE =
  /\b(?:[NSEW]\d{1,5}[NSEW]?\d{0,5}|\d{1,5})\s+[A-Za-z0-9'.-]+(?:\s+[A-Za-z0-9'.-]+){0,4}\s+(?:St(?:reet)?|Rd|Road|Ave(?:nue)?|Dr(?:ive)?|Ln|Lane|Ct|Court|Way|Blvd|Hwy|Highway|Cty|County\s+Rd|Trl|Trail|Cir(?:cle)?)\b.*$/iu;

const JURISDICTION_HEADER_RE =
  /^(?:(Town|Village|City)\s+of\s+([A-Z][A-Za-z'. -]{1,50})|([A-Z][A-Za-z'. -]{1,60}\s+(?:School\s+District|Area\s+School\s+District|Unified\s+School\s+District|Sanitary\s+District|Lake\s+District))|(School\s+District\s+of\s+[A-Z][A-Za-z'. -]{1,50})|([A-Z][A-Za-z'. -]{1,40}\s+County))(?:\s*(?:[-–—:]|\(|$))/iu;

const OFFICE_HEADER_RE =
  /\b(?:town\s+board\s+chair(?:person)?|town\s+chair(?:person)?|town\s+board\s+supervisor(?:\s*[1-4])?|town\s+supervisor(?:\s*[1-4])?|town\s+clerk(?:\/treasurer)?|town\s+treasurer|town\s+constable|village\s+president|village\s+trustee|village\s+clerk|village\s+treasurer|mayor|alderperson(?:\s+district\s+\d+)?|common\s+council|city\s+council|municipal\s+judge|school\s+board(?:\s+member)?|board\s+of\s+education|county\s+executive|county\s+supervisor(?:\s+district\s+\d+)?|circuit\s+court\s+judge|sanitary\s+district\s+commissioner)\b/iu;

const SKIP_LINE_RE =
  /^(?:vote\s+for\s+(?:not\s+more\s+than\s+)?(?:\d+|one|two|three|four|five)|write-?in:?|none|no\s+candidate(?:s)?\s+filed|official\s+ballot|sample\s+ballot|nonpartisan\s+office|candidate\s+listing|spring\s+election|ward\s+\d+|page\s+\d+|\(?\d+\s*-?\s*year\s+term\)?)$/iu;

const NAME_STOP_WORDS = new Set([
  'town',
  'village',
  'city',
  'county',
  'school',
  'district',
  'board',
  'supervisor',
  'chairperson',
  'chair',
  'trustee',
  'president',
  'mayor',
  'alderperson',
  'council',
  'clerk',
  'treasurer',
  'constable',
  'judge',
  'vote',
  'for',
  'write',
  'in',
  'ballot',
  'spring',
  'election',
  'candidate',
  'candidates',
  'listing',
  'office',
  'term',
  'none',
  'incumbent',
  'nonpartisan',
]);

const WORD_NUMBERS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
};

function stripHtml(raw: string): string {
  return raw
    .replace(/<script[\s\S]*?<\/script>/giu, ' ')
    .replace(/<style[\s\S]*?<\/style>/giu, ' ')
    .replace(/<\/?(?:tr|p|div|li|br|h[1-6]|section|article)[^>]*>/giu, '\n')
    .replace(/<\/t[dh]>\s*<t[dh][^>]*>/giu, ' | ')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/&nbsp;/giu, ' ')
    .replace(/&amp;/giu, '&')
    .replace(/&rsquo;|&#8217;/giu, "'")
    .replace(/\r\n?/gu, '\n')
    .replace(/[ \t]+/gu, ' ')
    .replace(/\n[ \t]+/gu, '\n')
    .trim();
}

function detectSpringElectionYear(plain: string): number | null {
  const head = plain.split('\n').slice(0, 30).join('\n');
  const aprilMatch = /\bApril\s+\d{1,2}(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu.exec(head);
  if (aprilMatch?.[1] !== undefined) return Number(aprilMatch[1]);
  const springMatch = /\b(20\d{2})\s+Spring\s+(?:Election|Candidate|Ballot)\b/iu.exec(head);
  if (springMatch?.[1] !== undefined) return Number(springMatch[1]);
  const revSpringMatch = /\bSpring\s+Election\b[^.\n]{0,40}\b(20\d{2})\b/iu.exec(head);
  if (revSpringMatch?.[1] !== undefined) return Number(revSpringMatch[1]);
  return null;
}

function parseVoteFor(line: string): number | null {
  const m = /\bvote\s+for\s+(?:not\s+more\s+than\s+)?(\d+|one|two|three|four|five|six)\b/iu.exec(
    line,
  );
  if (m?.[1] === undefined) return null;
  const token = m[1].toLowerCase();
  if (token in WORD_NUMBERS) return WORD_NUMBERS[token] ?? null;
  const n = Number(token);
  return Number.isInteger(n) && n >= 1 && n <= 20 ? n : null;
}

function stripPiiFromLine(line: string): { readonly cleaned: string; readonly hadPii: boolean } {
  let hadPii = false;
  let value = line;
  for (const re of [EMAIL_RE, PHONE_RE]) {
    re.lastIndex = 0;
    if (re.test(value)) {
      hadPii = true;
      re.lastIndex = 0;
      value = value.replace(re, ' ');
    }
  }
  if (ADDRESS_RE.test(value)) {
    hadPii = true;
    value = value.replace(ADDRESS_RE, ' ');
  }
  return { cleaned: value.replace(/\s+/gu, ' ').trim(), hadPii };
}

function cleanCandidateName(raw: string): string | null {
  const primary = raw.split(/\s*\|\s*|\t+|\s{2,}/u)[0] ?? raw;
  const trimmed = primary
    .replace(/^\d+[.)]\s*/u, '')
    .replace(/\((?:incumbent|i|filed|caucus|nomination\s+papers)[^)]*\)/giu, '')
    .replace(/\b(?:incumbent)\b$/iu, '')
    .replace(/^[-•*–—\s]+|[-•*–—.,;:\s]+$/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (trimmed === '' || looksPersonal(trimmed)) return null;
  const parts = trimmed.split(/\s+/u);
  if (parts.length < 2 || parts.length > 4) return null;
  if (parts.some((p) => !/^[A-Z][A-Za-z'.-]*$/u.test(p) && !/^"[A-Za-z]+"$/u.test(p))) {
    return null;
  }
  if (parts.some((p) => NAME_STOP_WORDS.has(p.toLowerCase().replace(/\.$/u, '')))) {
    return null;
  }
  return trimmed;
}

function parseJurisdictionHeader(
  line: string,
  countyName: string,
): {
  readonly kind: WiCombinedJurisdictionKind;
  readonly name: string;
  readonly unitKey: string | null;
} | null {
  const trimmed = line.replace(/\s*[-–—:]\s*$/u, '').trim();
  if (trimmed.length > 100) return null;
  const m = JURISDICTION_HEADER_RE.exec(trimmed);
  if (m === null) return null;

  if (m[1] !== undefined && m[2] !== undefined) {
    const kindWord = m[1].toLowerCase();
    const rawName = m[2].trim();
    if (kindWord === 'town' || kindWord === 'village') {
      const unit = disambiguateWisconsinUnit({ kind: kindWord, name: rawName, county: countyName });
      return {
        kind: kindWord,
        name: `${kindWord === 'town' ? 'Town' : 'Village'} of ${unit.name}`,
        unitKey: unit.unitKey,
      };
    }
    return {
      kind: 'city',
      name: `City of ${rawName}`,
      unitKey: `wi:city:${rawName.toLowerCase().replace(/[^a-z0-9]+/gu, '-')}`,
    };
  }
  if (m[3] !== undefined) {
    const name = m[3].trim();
    const isSchool = /school\s+district/iu.test(name);
    return {
      kind: isSchool ? 'school_district' : 'special_district',
      name,
      unitKey: null,
    };
  }
  if (m[4] !== undefined) {
    return { kind: 'school_district', name: m[4].trim(), unitKey: null };
  }
  if (m[5] !== undefined) {
    return { kind: 'county', name: m[5].trim(), unitKey: null };
  }
  return null;
}

/**
 * Parses a Wisconsin county-level combined April candidate listing or multi-town sample ballot
 * packet into structured candidates across towns, villages, cities, school districts, and county
 * offices.
 */
export function parseWiCountyCombinedCandidateList(input: {
  readonly text: string;
  readonly countyName: string;
  readonly sourceUrl: string;
  readonly targetYear: number;
  readonly sourceId?: string;
}): WiCountyCombinedParseResult {
  const plain = stripHtml(input.text);
  const detectedYear = detectSpringElectionYear(plain);
  const expectedDate = wiSpringElectionDate(input.targetYear);

  if (detectedYear === null) {
    return {
      status: 'no_election_date',
      electionYear: null,
      electionDate: null,
      entries: [],
      jurisdictionsCovered: 0,
      strippedPiiCount: 0,
      parseResult: { rows: [], errors: 0, partyLabels: [], statusLabels: [], withheld: 0 },
    };
  }

  if (detectedYear !== input.targetYear) {
    return {
      status: 'stale_election',
      electionYear: detectedYear,
      electionDate: wiSpringElectionDate(detectedYear),
      entries: [],
      jurisdictionsCovered: 0,
      strippedPiiCount: 0,
      parseResult: { rows: [], errors: 0, partyLabels: [], statusLabels: [], withheld: 0 },
    };
  }

  const sourceId =
    input.sourceId ??
    `${WI_COUNTY_FILINGS_SOURCE_PREFIX}-${input.countyName.toLowerCase().replace(/[^a-z0-9]+/gu, '-')}`;
  const lines = plain
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

  let currentJurisdiction: {
    readonly kind: WiCombinedJurisdictionKind;
    readonly name: string;
    readonly unitKey: string | null;
  } = {
    kind: 'county',
    name: input.countyName,
    unitKey: null,
  };
  let currentOffice: string | null = null;
  let currentVoteFor: number | null = null;

  const entries: WiCombinedCandidateEntry[] = [];
  const rows: ParsedFiling[] = [];
  const seen = new Set<string>();
  const jurisdictions = new Set<string>();
  let strippedPiiCount = 0;

  for (const line of lines) {
    const vf = parseVoteFor(line);
    if (vf !== null && currentOffice !== null && line.length <= 60) {
      currentVoteFor = vf;
      if (SKIP_LINE_RE.test(line)) continue;
    }

    const jur = parseJurisdictionHeader(line, input.countyName);
    if (jur !== null) {
      currentJurisdiction = jur;
      currentOffice = null;
      currentVoteFor = null;
      continue;
    }

    if (SKIP_LINE_RE.test(line)) continue;

    if (OFFICE_HEADER_RE.test(line) && line.length <= 120) {
      const inlineVf = parseVoteFor(line);
      currentOffice = line
        .replace(/\(?\s*vote\s+for\s+[^)]+\)?/giu, '')
        .replace(/\s*[-–—:]\s*$/u, '')
        .trim();
      currentVoteFor = inlineVf;
      continue;
    }

    if (currentOffice === null) continue;

    const { cleaned, hadPii } = stripPiiFromLine(line);
    if (hadPii) strippedPiiCount += 1;

    const candidateName = cleanCandidateName(cleaned);
    if (candidateName === null) continue;

    const officeText = `${currentJurisdiction.name} - ${currentOffice}`;
    const row: AllowedFilingRow = {
      name: candidateName,
      ...nameParts(candidateName, 'first_last'),
      office_text: currentOffice,
      district_text: null,
      jurisdiction_text: currentJurisdiction.name,
      party: null,
      filed_on: null,
      status: 'on_ballot',
      election_date: expectedDate,
      source_url: input.sourceUrl,
    };

    if (Object.values(row).some((val) => typeof val === 'string' && looksPersonal(val))) {
      strippedPiiCount += 1;
      continue;
    }

    const key = filingKey({
      state: 'WI',
      source: sourceId,
      electionDate: expectedDate,
      officeText,
      rawName: candidateName,
    });
    if (seen.has(key)) continue;
    seen.add(key);

    jurisdictions.add(`${currentJurisdiction.kind}:${currentJurisdiction.name.toLowerCase()}`);
    entries.push({
      jurisdictionKind: currentJurisdiction.kind,
      jurisdictionName: currentJurisdiction.name,
      countyName: input.countyName,
      unitKey: currentJurisdiction.unitKey,
      officeTitle: currentOffice,
      voteFor: currentVoteFor,
      candidateName,
      electionDate: expectedDate,
      sourceUrl: input.sourceUrl,
    });
    rows.push({
      row,
      electionKind: 'general',
      officeHint: null,
      facts: [],
    });
  }

  return {
    status: 'ok',
    electionYear: input.targetYear,
    electionDate: expectedDate,
    entries,
    jurisdictionsCovered: jurisdictions.size,
    strippedPiiCount,
    parseResult: {
      rows,
      errors: 0,
      partyLabels: [],
      statusLabels: rows.length > 0 ? ['on_ballot'] : [],
      withheld: 0,
    },
  };
}
