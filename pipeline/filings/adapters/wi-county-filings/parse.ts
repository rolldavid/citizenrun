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

// --- Multi-Body County Type A Scope Splitter & Strikethrough Addendum Corrections (CR-68) ------

export type WiMultiBodyTypeAGovernmentKind =
  | 'town'
  | 'village'
  | 'city'
  | 'school_district'
  | 'county'
  | 'joint_municipal_court'
  | 'special_district';

export type WiEmbeddedGovernment = {
  readonly kind: WiMultiBodyTypeAGovernmentKind;
  readonly name: string;
  readonly displayName: string;
  readonly unitKey: string;
  readonly memberMunicipalities?: readonly string[];
};

export type WiScopedTypeAPosition = {
  readonly id: string;
  readonly state: 'WI';
  readonly county: string;
  readonly governingUnit: WiEmbeddedGovernment;
  readonly officeTitle: string;
  readonly seatLabel: string | null;
  readonly incumbentName: string | null;
  readonly vacant: boolean;
  readonly termYears: number | null;
  readonly termEndDate: string | null;
  readonly electionDate: string;
  /** Publishing authority & hosting URL kept strictly separate from governingUnit. */
  readonly publishingAuthority: string;
  readonly hostingUrl: string;
  readonly editionDigest: string | null;
  readonly revisionOrder: number;
  readonly correctedFrom: string | null;
};

export type PdfPositionedTextItem = {
  readonly str: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height?: number;
  readonly page: number;
};

export type PdfStrikethroughRect = {
  readonly page: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type MultiBodyCountyTypeADetection = {
  readonly isMultiBody: boolean;
  readonly countyHint: string | null;
  readonly embeddedGovernments: readonly WiEmbeddedGovernment[];
};

export type WiMultiBodyTypeAParseResult = {
  readonly countyName: string;
  readonly publishingAuthority: string;
  readonly hostingUrl: string;
  readonly electionDate: string;
  readonly isMultiBody: boolean;
  readonly governments: readonly WiEmbeddedGovernment[];
  readonly positions: readonly WiScopedTypeAPosition[];
  readonly strippedPiiCount: number;
};

export type WiTypeAAddendumCorrectionRecord = {
  readonly status: 'applied' | 'parked_for_review';
  readonly reason: string | null;
  readonly page: number;
  readonly strikeRect: PdfStrikethroughRect;
  readonly struckText: string;
  readonly replacementText: string | null;
  readonly targetPositionId: string | null;
  readonly governingUnitKey: string | null;
  readonly officeTitle: string | null;
  readonly seatLabel: string | null;
  readonly infersResignation: false;
  readonly infersReplacementDate: false;
};

export type WiTypeAAddendumResult = {
  readonly priorRevision: readonly WiScopedTypeAPosition[];
  readonly correctedPositions: readonly WiScopedTypeAPosition[];
  readonly appliedCorrections: readonly WiTypeAAddendumCorrectionRecord[];
  readonly parkedCorrections: readonly WiTypeAAddendumCorrectionRecord[];
  readonly correctionOrder: readonly {
    readonly revisionOrder: number;
    readonly sourceUrl: string;
    readonly digest: string;
    readonly appliedCount: number;
    readonly parkedCount: number;
  }[];
};

export type WiTypeACountyEdition = {
  readonly sourceUrl: string;
  readonly digest: string;
  readonly fetchedAt: string;
  readonly isMirror?: boolean;
  readonly hasAddendumApplied: boolean;
  readonly revisionOrder: number;
  readonly positions: readonly WiScopedTypeAPosition[];
};

export type WiTypeAReconciledResult = {
  readonly positions: readonly WiScopedTypeAPosition[];
  readonly dedupedCount: number;
  readonly staleMirrorRevertsPrevented: number;
};

const COUNTY_SLUG = (value: string): string =>
  value
    .replace(/\s+County$/iu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');

const MULTI_BODY_COUNTY_PHRASE_RE =
  /\b(?:towns,\s*villages,\s*cities,?\s*(?:wards,?\s*)?and\s+(?:election|school)\s+districts\s+of\s+(?:the\s+)?County\s+of\s+([A-Z][A-Za-z .'-]{1,35})|combined\s+type\s+a\s+notice|([A-Z][A-Za-z .'-]{1,30})\s+County\s+(?:Combined\s+)?Type\s+A\s+Notice)\b/iu;

const EMBEDDED_GOV_LINE_RE =
  /^(?:(Town|Village|City)\s+of\s+([A-Z][A-Za-z'. -]{1,45})|([A-Z][A-Za-z'. -]{1,55})\s+(?:(Area|Unified|Community|Joint|Union\s+High)\s+)?School\s+District|School\s+District\s+of\s+(?:the\s+)?([A-Z][A-Za-z'. -]{1,45})|([A-Z][A-Za-z'. -]{1,45}?\s*Joint\s+Municipal\s+Court|Joint\s+Municipal\s+Court(?:\s+(?:of|for)\s+[^(\n]+)?)|([A-Z][A-Za-z'. -]{1,35})\s+County(?:\s+Offices?)?)(?:\s*(?:[-–—:]|\([^)]*\)|$))/iu;

const JOINT_COURT_LINE_RE = /\bjoint\s+municipal\s+(?:court|judge)\b/iu;

const VACANT_CELL_RE = /^(?:vacant|vacancy|unfilled|open\s+(?:seat|position))$/iu;

const TYPE_A_OFFICE_RE =
  /\b(town\s+board\s+chair(?:person)?|town\s+chair(?:person)?|town\s+board\s+supervisor|town\s+supervisor|town\s+clerk\s*[-/]\s*treasurer|town\s+clerk|town\s+treasurer|town\s+constable|town\s+assessor|village\s+president|village\s+trustee|village\s+clerk\s*[-/]\s*treasurer|village\s+clerk|village\s+treasurer|mayor|alderperson|alderman|alderwoman|common\s+council(?:\s+member)?|city\s+council(?:\s+member)?|municipal\s+judge|school\s+board(?:\s+member)?|board\s+of\s+education(?:\s+member)?|county\s+executive|county\s+supervisor|circuit\s+court\s+judge|constable|assessor|supervisor|trustee|chair(?:person)?)\b/iu;

function normalizeCountyName(raw: string): string {
  const cleaned = raw.replace(/\s+County$/iu, '').trim();
  return cleaned === '' ? 'Unknown' : cleaned;
}

function makeUnitKey(
  kind: WiMultiBodyTypeAGovernmentKind,
  name: string,
  countyName: string,
): string {
  const countySlug = COUNTY_SLUG(countyName);
  const nameSlug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
  if (kind === 'town' || kind === 'village') {
    return (
      disambiguateWisconsinUnit({ kind, name, county: countyName }).unitKey ??
      `wi:${kind}:${nameSlug}:${countySlug}`
    );
  }
  if (kind === 'city') return `wi:city:${nameSlug}:${countySlug}`;
  if (kind === 'school_district') return `wi:school:${nameSlug}:${countySlug}`;
  if (kind === 'joint_municipal_court') return `wi:court:${nameSlug}:${countySlug}`;
  if (kind === 'county') return `wi:county:${countySlug}`;
  return `wi:special:${nameSlug}:${countySlug}`;
}

function extractMemberMunicipalities(text: string): string[] {
  const paren = /\(([^)]{3,200})\)/u.exec(text)?.[1] ?? '';
  const source =
    paren !== ''
      ? paren
      : (/\b(?:for|of|serving)\s+(?:the\s+)?(?:towns?|villages?|municipalities)\s+of\s+([^.\n]+)/iu.exec(
          text,
        )?.[1] ?? '');
  if (source === '') return [];
  const cleaned = source
    .replace(
      /^(?:towns?|villages?|cities|municipalities)(?:\s+and\s+(?:towns?|villages?|cities))?\s+of\s+/iu,
      '',
    )
    .replace(/\s+and\s+/giu, ', ');
  return cleaned
    .split(/,\s*/u)
    .map((part) => part.replace(/^(?:town|village|city)\s+of\s+/iu, '').trim())
    .filter((part) => part.length >= 2 && /^[A-Z]/u.test(part));
}

function parseEmbeddedGovernmentHeader(
  line: string,
  countyName: string,
): WiEmbeddedGovernment | null {
  const trimmed = line.replace(/\s*[-–—:]\s*$/u, '').trim();
  if (trimmed === '' || trimmed.length > 140) return null;

  if (JOINT_COURT_LINE_RE.test(trimmed) && !/\b(?:incumbent|present|vacant)\b/iu.test(trimmed)) {
    const members = extractMemberMunicipalities(trimmed);
    const label = trimmed.replace(/\s*\([^)]*\)\s*/gu, '').trim() || 'Joint Municipal Court';
    return {
      kind: 'joint_municipal_court',
      name: label,
      displayName: label,
      unitKey: makeUnitKey('joint_municipal_court', label, countyName),
      ...(members.length > 0 ? { memberMunicipalities: members } : {}),
    };
  }

  const m = EMBEDDED_GOV_LINE_RE.exec(trimmed);
  if (m === null) return null;

  if (m[1] !== undefined && m[2] !== undefined) {
    const kind = m[1].toLowerCase() as 'town' | 'village' | 'city';
    const rawName = m[2]
      .replace(/\s*[-–—:]\s*.*$/u, '')
      .replace(/\s*\(.*$/u, '')
      .trim();
    if (
      rawName === '' ||
      /\b(?:clerk|supervisor|chair|trustee|alder|mayor|judge)\b/iu.test(rawName)
    ) {
      return null;
    }
    const prefix = kind === 'town' ? 'Town' : kind === 'village' ? 'Village' : 'City';
    return {
      kind,
      name: rawName,
      displayName: `${prefix} of ${rawName}`,
      unitKey: makeUnitKey(kind, rawName, countyName),
    };
  }

  if (m[3] !== undefined) {
    const qualifier = m[4] !== undefined ? ` ${m[4].trim()}` : '';
    const baseName = m[3].trim();
    const displayName = `${baseName}${qualifier} School District`;
    return {
      kind: 'school_district',
      name: baseName,
      displayName,
      unitKey: makeUnitKey('school_district', displayName, countyName),
    };
  }

  if (m[5] !== undefined) {
    const baseName = m[5].trim();
    return {
      kind: 'school_district',
      name: baseName,
      displayName: `School District of ${baseName}`,
      unitKey: makeUnitKey('school_district', baseName, countyName),
    };
  }

  if (m[6] !== undefined) {
    const label = m[6].trim();
    const members = extractMemberMunicipalities(trimmed);
    return {
      kind: 'joint_municipal_court',
      name: label,
      displayName: label,
      unitKey: makeUnitKey('joint_municipal_court', label, countyName),
      ...(members.length > 0 ? { memberMunicipalities: members } : {}),
    };
  }

  if (m[7] !== undefined) {
    const cName = m[7].trim();
    return {
      kind: 'county',
      name: cName,
      displayName: `${cName} County`,
      unitKey: makeUnitKey('county', cName, cName),
    };
  }

  return null;
}

/**
 * Detects whether a Wisconsin Type A notice is a combined multi-body county document containing
 * multiple distinct embedded governments (keeping same-name Town vs City strictly distinct, e.g.
 * `Town of Green Bay` vs `City of Green Bay`).
 */
export function detectMultiBodyCountyTypeANotice(
  rawText: string,
  countyFallback = 'Unknown',
): MultiBodyCountyTypeADetection {
  const plain = stripHtml(rawText);
  const phraseMatch = MULTI_BODY_COUNTY_PHRASE_RE.exec(plain);
  const countyHint =
    (phraseMatch?.[1] ?? phraseMatch?.[2])?.trim() ??
    /\b([A-Z][A-Za-z .'-]{1,25})\s+County\b/u.exec(plain.slice(0, 600))?.[1]?.trim() ??
    null;
  const countyName = normalizeCountyName(countyHint ?? countyFallback);

  const seen = new Map<string, WiEmbeddedGovernment>();
  for (const rawLine of plain.split('\n')) {
    const line = rawLine.trim();
    if (line === '') continue;
    const gov = parseEmbeddedGovernmentHeader(line, countyName);
    if (gov !== null && gov.kind !== 'county') {
      if (!seen.has(gov.unitKey)) {
        seen.set(gov.unitKey, gov);
      }
    }
  }

  const embeddedGovernments = [...seen.values()];
  return {
    isMultiBody: embeddedGovernments.length >= 2 || phraseMatch !== null,
    countyHint,
    embeddedGovernments,
  };
}

function normalizeTypeAOfficeTitle(raw: string, govKind: WiMultiBodyTypeAGovernmentKind): string {
  const lower = raw.toLowerCase();
  if (/municipal\s+judge/u.test(lower)) return 'Municipal Judge';
  if (/school\s+board|board\s+of\s+education/u.test(lower)) return 'School Board Member';
  if (/town(?:\s+board)?\s+chair|chair(?:person)?/u.test(lower) && govKind === 'town') {
    return 'Town Board Chairperson';
  }
  if (/town(?:\s+board)?\s+supervisor|supervisor/u.test(lower) && govKind === 'town') {
    return 'Town Board Supervisor';
  }
  if (/clerk\s*[-/]\s*treasurer/u.test(lower)) {
    return govKind === 'town' ? 'Town Clerk-Treasurer' : 'Clerk-Treasurer';
  }
  if (/constable/u.test(lower)) return govKind === 'town' ? 'Town Constable' : 'Constable';
  if (/assessor/u.test(lower)) return govKind === 'town' ? 'Town Assessor' : 'Assessor';
  if (/village\s+president/u.test(lower)) return 'Village President';
  if (/village\s+trustee|trustee/u.test(lower) && govKind === 'village') return 'Village Trustee';
  if (/mayor/u.test(lower)) return 'Mayor';
  if (/alder(?:person|man|woman)|common\s+council/u.test(lower)) return 'Alderperson';
  if (/county\s+executive/u.test(lower)) return 'County Executive';
  if (/county\s+supervisor/u.test(lower)) return 'County Supervisor';
  if (/circuit\s+court\s+judge/u.test(lower)) return 'Circuit Court Judge';
  return raw.replace(/\s+/gu, ' ').trim();
}

function extractPrintedSeatLabel(text: string): string | null {
  const patterns: readonly RegExp[] = [
    /\b(Wards?\s+\d+(?:\s*[-–—,]\s*\d+)*(?:\s*(?:&|and)\s*\d+)?)/iu,
    /\b((?:Aldermanic\s+)?District\s*(?:No\.?\s*)?#?\s*\d+(?:\s*[-–—]\s*\d+)?)/iu,
    /\b(Seat\s*#?\s*\d+)/iu,
    /\b(Zone\s*[A-Z0-9]+)/iu,
    /\b(Area\s*[A-Z0-9]+)/iu,
    /\b(At[-\s]Large)\b/iu,
    /\b(?:Supervisor|Alderperson|Alderman|Trustee)\s*#?\s*(\d{1,2})\b/iu,
  ];
  for (const re of patterns) {
    const m = re.exec(text);
    if (m?.[1] !== undefined) {
      const captured = m[1].trim();
      if (/^\d{1,2}$/u.test(captured)) {
        return /\balder/iu.test(text) ? `District ${captured}` : `Seat ${captured}`;
      }
      return captured.replace(/\s+/gu, ' ');
    }
  }
  return null;
}

function parsePrintedTermYears(text: string): number | null {
  const m = /\b(1|2|3|4|5|6|one|two|three|four|five|six)[-\s]?year(?:\s+term)?\b/iu.exec(text);
  if (m?.[1] === undefined) return null;
  const tok = m[1].toLowerCase();
  return WORD_NUMBERS[tok] ?? (Number.isInteger(Number(tok)) ? Number(tok) : null);
}

/**
 * Converts positioned PDF text items (including two-column layouts such as Brown County where
 * left column starts near x=36/names x=144 and right column starts near x=326/names x=434) into
 * ordered column lines with `title | value` separation while keeping items within 5 PDF points
 * vertically aligned on the same row.
 */
function buildColumnLinesFromPdfItems(items: readonly PdfPositionedTextItem[]): string[] {
  const byPage = new Map<number, PdfPositionedTextItem[]>();
  for (const item of items) {
    const str = item.str.replace(/\s+/gu, ' ').trim();
    if (str === '') continue;
    const list = byPage.get(item.page) ?? [];
    list.push({ ...item, str });
    byPage.set(item.page, list);
  }

  const output: string[] = [];
  const pages = [...byPage.keys()].sort((a, b) => a - b);

  for (const page of pages) {
    const pageItems = byPage.get(page) ?? [];
    // Detect whether this page has a two-column split near the horizontal midpoint (~x=300).
    const hasLeft = pageItems.some((it) => it.x < 260);
    const hasRight = pageItems.some((it) => it.x >= 305);
    const hasRightGovHeaders = pageItems.some(
      (it) => it.x >= 305 && (EMBEDDED_GOV_LINE_RE.test(it.str) || TYPE_A_OFFICE_RE.test(it.str)),
    );
    const streams: PdfPositionedTextItem[][] =
      hasLeft && hasRight && hasRightGovHeaders
        ? [pageItems.filter((it) => it.x < 305), pageItems.filter((it) => it.x >= 305)]
        : [pageItems];

    for (const stream of streams) {
      const sorted = [...stream].sort((a, b) => b.y - a.y || a.x - b.x);
      const rows: { y: number; items: PdfPositionedTextItem[] }[] = [];
      for (const it of sorted) {
        const current = rows.at(-1);
        if (current !== undefined && Math.abs(current.y - it.y) <= 5) {
          current.items.push(it);
        } else {
          rows.push({ y: it.y, items: [it] });
        }
      }
      for (const row of rows) {
        row.items.sort((a, b) => a.x - b.x);
        const first = row.items[0];
        if (first === undefined) continue;
        if (row.items.length === 1) {
          output.push(first.str);
          continue;
        }
        // Join items separated by a large horizontal gap (>= 18 pts) with ` | ` (office vs name cell).
        let line = first.str;
        for (let i = 1; i < row.items.length; i += 1) {
          const prev = row.items[i - 1];
          const cur = row.items[i];
          if (prev === undefined || cur === undefined) continue;
          const gap = cur.x - (prev.x + prev.width);
          line += gap >= 18 ? ` | ${cur.str}` : ` ${cur.str}`;
        }
        output.push(line);
      }
    }
  }
  return output;
}

/**
 * Splits a combined Wisconsin multi-body county Type A notice by embedded government header
 * (`state + county + exact unit kind`), keeping same-name Town vs City distinct, keeping joint
 * municipal courts as a single scoped position (never multiplying across member towns), retaining
 * identical repeated vacant lines and vacant+named lines without inventing permanent slot numbers,
 * and separating publishing authority / hosting URL from each seat's governing unit.
 */
export function parseWiMultiBodyTypeANotice(input: {
  readonly text?: string;
  readonly pdfItems?: readonly PdfPositionedTextItem[];
  readonly countyName: string;
  readonly publishingAuthority: string;
  readonly hostingUrl: string;
  readonly targetYear?: number;
  readonly editionDigest?: string | null;
  readonly revisionOrder?: number;
}): WiMultiBodyTypeAParseResult {
  const targetYear = input.targetYear ?? 2027;
  const electionDate = wiSpringElectionDate(targetYear);
  const countyName = normalizeCountyName(input.countyName);
  const revisionOrder = input.revisionOrder ?? 0;

  const lines =
    input.pdfItems !== undefined && input.pdfItems.length > 0
      ? buildColumnLinesFromPdfItems(input.pdfItems)
      : stripHtml(input.text ?? '')
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => l !== '');

  const joined = lines.join('\n');
  const detection = detectMultiBodyCountyTypeANotice(joined, countyName);

  const governmentsMap = new Map<string, WiEmbeddedGovernment>();
  const positions: WiScopedTypeAPosition[] = [];
  let strippedPiiCount = 0;

  let currentGov: WiEmbeddedGovernment = {
    kind: 'county',
    name: countyName,
    displayName: `${countyName} County`,
    unitKey: makeUnitKey('county', countyName, countyName),
  };
  let pendingOffice: {
    readonly officeTitle: string;
    readonly seatLabel: string | null;
    readonly termYears: number | null;
  } | null = null;

  // Occurrence counter per (unitKey|officeTitle|seatLabel) so repeated identical vacant lines
  // get distinct position IDs WITHOUT inventing permanent slot numbers in `seatLabel`!
  const occurrenceCounter = new Map<string, number>();

  const pushPosition = (
    gov: WiEmbeddedGovernment,
    officeTitle: string,
    seatLabel: string | null,
    incumbentName: string | null,
    vacant: boolean,
    termYears: number | null,
  ): void => {
    governmentsMap.set(gov.unitKey, gov);
    const baseKey = `${gov.unitKey}|${officeTitle.toLowerCase()}|${(seatLabel ?? '').toLowerCase()}`;
    const occ = (occurrenceCounter.get(baseKey) ?? 0) + 1;
    occurrenceCounter.set(baseKey, occ);
    const termEndDate =
      officeTitle === 'Municipal Judge'
        ? `${String(targetYear)}-05-01`
        : gov.kind === 'school_district'
          ? `${String(targetYear)}-04-26`
          : `${String(targetYear)}-04-20`;
    positions.push({
      id: `${baseKey}#${String(occ)}`,
      state: 'WI',
      county: countyName,
      governingUnit: gov,
      officeTitle,
      seatLabel,
      incumbentName,
      vacant,
      termYears,
      termEndDate,
      electionDate,
      publishingAuthority: input.publishingAuthority,
      hostingUrl: input.hostingUrl,
      editionDigest: input.editionDigest ?? null,
      revisionOrder,
      correctedFrom: null,
    });
  };

  for (const rawLine of lines) {
    const { cleaned, hadPii } = stripPiiFromLine(rawLine);
    if (hadPii) strippedPiiCount += 1;
    if (cleaned === '') continue;

    // 1. Check for embedded government header (when the line isn't an office | name row).
    if (!cleaned.includes(' | ')) {
      const gov = parseEmbeddedGovernmentHeader(cleaned, countyName);
      if (gov !== null) {
        currentGov = gov;
        governmentsMap.set(gov.unitKey, gov);
        pendingOffice = null;
        continue;
      }
    }

    // 2. Check for Joint Municipal Court single-line office+members+incumbent row (NEVER multiply across member towns!).
    if (JOINT_COURT_LINE_RE.test(cleaned)) {
      const parts = cleaned.split(/\s*\|\s*/u);
      const left = parts[0] ?? cleaned;
      const right = parts.slice(1).join(' ').trim();
      const members = extractMemberMunicipalities(cleaned);
      const courtName =
        left
          .replace(/\bMunicipal\s+Judge\b/iu, '')
          .replace(/\([^)]*\)/gu, '')
          .replace(/^[-–—:\s]+|[-–—:\s]+$/gu, '')
          .trim() || `${countyName} Joint Municipal Court`;
      const courtGov: WiEmbeddedGovernment = {
        kind: 'joint_municipal_court',
        name: courtName,
        displayName: courtName,
        unitKey: makeUnitKey('joint_municipal_court', courtName, countyName),
        ...(members.length > 0 ? { memberMunicipalities: members } : {}),
      };
      currentGov = courtGov;
      const termYears = parsePrintedTermYears(cleaned);
      if (right !== '') {
        if (VACANT_CELL_RE.test(right)) {
          pushPosition(courtGov, 'Municipal Judge', null, null, true, termYears);
        } else {
          const name = cleanCandidateName(right);
          if (name !== null) {
            pushPosition(courtGov, 'Municipal Judge', null, name, false, termYears);
          }
        }
      } else {
        pendingOffice = { officeTitle: 'Municipal Judge', seatLabel: null, termYears };
      }
      continue;
    }

    // 3. Explicit two-cell row (`Office [Seat] | Incumbent or Vacant`) from coordinate split or pipe table.
    if (cleaned.includes(' | ')) {
      const segments = cleaned
        .split(/\s*\|\s*/u)
        .map((s) => s.trim())
        .filter(Boolean);
      const left = segments[0] ?? '';
      const right = segments.slice(1).join(' ').trim();

      // Check if left is a continuation seat/zone label (e.g. "Zone 5 | Morgan Reed" or "At-Large | Casey Quinn").
      const leftSeatOnly = !TYPE_A_OFFICE_RE.test(left) && extractPrintedSeatLabel(left) !== null;
      if (leftSeatOnly && pendingOffice !== null) {
        const seatLabel = extractPrintedSeatLabel(left);
        const termYears = parsePrintedTermYears(cleaned) ?? pendingOffice.termYears;
        if (VACANT_CELL_RE.test(right)) {
          pushPosition(currentGov, pendingOffice.officeTitle, seatLabel, null, true, termYears);
          continue;
        }
        const name = cleanCandidateName(right);
        if (name !== null) {
          pushPosition(currentGov, pendingOffice.officeTitle, seatLabel, name, false, termYears);
          continue;
        }
      }

      if (TYPE_A_OFFICE_RE.test(left)) {
        const officeTitle = normalizeTypeAOfficeTitle(left, currentGov.kind);
        const seatLabel = extractPrintedSeatLabel(left);
        const termYears = parsePrintedTermYears(cleaned);
        pendingOffice = { officeTitle, seatLabel, termYears };
        if (VACANT_CELL_RE.test(right)) {
          pushPosition(currentGov, officeTitle, seatLabel, null, true, termYears);
          continue;
        }
        const name = cleanCandidateName(right);
        if (name !== null) {
          pushPosition(currentGov, officeTitle, seatLabel, name, false, termYears);
          continue;
        }
      }
      continue;
    }

    // 4. Single-run line containing BOTH office/seat and incumbent/vacant (e.g. "Village Trustee Wards 11-12 Alex Mercer").
    const officeMatch = TYPE_A_OFFICE_RE.exec(cleaned);
    if (officeMatch !== null) {
      const officeTitle = normalizeTypeAOfficeTitle(cleaned, currentGov.kind);
      const seatLabel = extractPrintedSeatLabel(cleaned);
      const termYears = parsePrintedTermYears(cleaned);
      // Extract trailing text after office + optional seat/term qualifier.
      let tail = cleaned
        .slice(officeMatch.index + officeMatch[0].length)
        .replace(
          /^\s*(?:,?\s*(?:Wards?\s+\d+(?:\s*[-–—,]\s*\d+)*|(?:Aldermanic\s+)?District\s*(?:No\.?\s*)?#?\s*\d+|Seat\s*#?\s*\d+|Zone\s*[A-Z0-9]+|Area\s*[A-Z0-9]+|At[-\s]Large|#?\d+))+/iu,
          '',
        )
        .replace(/^\s*\(?[1-6][- ]?year(?:\s+term)?\)?/iu, '')
        .replace(/^[\s–—:,-]+/u, '')
        .trim();
      tail = tail.replace(/\s*\(?[1-6][- ]?year(?:\s+term)?\)?\s*$/iu, '').trim();

      pendingOffice = { officeTitle, seatLabel, termYears };
      if (tail !== '') {
        if (VACANT_CELL_RE.test(tail)) {
          pushPosition(currentGov, officeTitle, seatLabel, null, true, termYears);
        } else {
          const name = cleanCandidateName(tail);
          if (name !== null) {
            pushPosition(currentGov, officeTitle, seatLabel, name, false, termYears);
          }
        }
      }
      continue;
    }

    // 5. Continuation line following a pending office (e.g. Pulaski Zone / Howard-Suamico At-Large / stacked name or Vacant).
    if (pendingOffice !== null) {
      const seatOnly = extractPrintedSeatLabel(cleaned);
      if (seatOnly !== null) {
        const afterSeat = cleaned
          .replace(
            /\b(?:Wards?\s+\d+(?:\s*[-–—,]\s*\d+)*|(?:Aldermanic\s+)?District\s*(?:No\.?\s*)?#?\s*\d+|Seat\s*#?\s*\d+|Zone\s*[A-Z0-9]+|Area\s*[A-Z0-9]+|At[-\s]Large)\b/iu,
            '',
          )
          .replace(/^[\s–—:,-]+/u, '')
          .trim();
        const termYears = parsePrintedTermYears(cleaned) ?? pendingOffice.termYears;
        if (afterSeat === '') {
          pendingOffice = { ...pendingOffice, seatLabel: seatOnly, termYears };
          continue;
        }
        if (VACANT_CELL_RE.test(afterSeat)) {
          pushPosition(currentGov, pendingOffice.officeTitle, seatOnly, null, true, termYears);
          continue;
        }
        const name = cleanCandidateName(afterSeat);
        if (name !== null) {
          pushPosition(currentGov, pendingOffice.officeTitle, seatOnly, name, false, termYears);
          continue;
        }
      }
      if (VACANT_CELL_RE.test(cleaned)) {
        pushPosition(
          currentGov,
          pendingOffice.officeTitle,
          pendingOffice.seatLabel,
          null,
          true,
          pendingOffice.termYears,
        );
        continue;
      }
      const name = cleanCandidateName(cleaned);
      if (name !== null) {
        pushPosition(
          currentGov,
          pendingOffice.officeTitle,
          pendingOffice.seatLabel,
          name,
          false,
          pendingOffice.termYears,
        );
      }
    }
  }

  return {
    countyName,
    publishingAuthority: input.publishingAuthority,
    hostingUrl: input.hostingUrl,
    electionDate,
    isMultiBody: detection.isMultiBody || governmentsMap.size >= 2,
    governments: [...governmentsMap.values()],
    positions,
    strippedPiiCount,
  };
}

/**
 * Applies PDF vector strikethrough addendum corrections to an original county Type A notice.
 *
 * - Detects struck text intersecting a strikethrough bar rectangle (`{ page, x, y, width, height }`).
 * - Verifies struck text against the original office + full governing-unit scope.
 * - Emits ONE corrected record when unambiguous (never concatenating struck + replacement text).
 * - Parks shifted/ambiguous geometry or unverified scope matches for visual review without
 *   modifying the original position.
 * - Retains the prior revision and correction order separately, never inferring resignation,
 *   election, office creation, or replacement date.
 */
export function applyWiTypeAAddendumCorrections(input: {
  readonly originalPositions: readonly WiScopedTypeAPosition[];
  readonly addendumTextItems: readonly PdfPositionedTextItem[];
  readonly strikethroughRects: readonly PdfStrikethroughRect[];
  readonly editionMeta: {
    readonly sourceUrl: string;
    readonly digest: string;
    readonly revisionOrder: number;
  };
}): WiTypeAAddendumResult {
  const priorRevision = input.originalPositions.map((p) => ({ ...p }));
  const working = input.originalPositions.map((p) => ({ ...p }));
  const appliedCorrections: WiTypeAAddendumCorrectionRecord[] = [];
  const parkedCorrections: WiTypeAAddendumCorrectionRecord[] = [];

  for (const rect of input.strikethroughRects) {
    const pageItems = input.addendumTextItems.filter((it) => it.page === rect.page);
    const rectRight = rect.x + rect.width;
    const rectTop = rect.y + rect.height;

    const intersected: PdfPositionedTextItem[] = [];
    let partialOnly = false;

    for (const item of pageItems) {
      const itemHeight = item.height ?? 10;
      const itemRight = item.x + Math.max(item.width, 1);
      const horizOverlap = Math.min(rectRight, itemRight) - Math.max(rect.x, item.x);
      if (horizOverlap <= 0) continue;
      // Vertical intersection: strike bar crosses the text item's vertical band.
      const vertOverlaps = rectTop >= item.y - 1.5 && rect.y <= item.y + itemHeight + 1.5;
      if (!vertOverlaps) continue;

      const minWidth = Math.min(Math.max(item.width, 1), Math.max(rect.width, 1));
      if (horizOverlap / minWidth < 0.35) {
        partialOnly = true;
        continue;
      }
      intersected.push(item);
    }

    if (intersected.length === 0) {
      parkedCorrections.push({
        status: 'parked_for_review',
        reason: partialOnly ? 'ambiguous_partial_overlap' : 'no_text_intersected',
        page: rect.page,
        strikeRect: rect,
        struckText: '',
        replacementText: null,
        targetPositionId: null,
        governingUnitKey: null,
        officeTitle: null,
        seatLabel: null,
        infersResignation: false,
        infersReplacementDate: false,
      });
      continue;
    }

    // Check that all intersected items belong to a single visual line.
    const ys = intersected.map((it) => it.y);
    if (Math.max(...ys) - Math.min(...ys) > 6) {
      parkedCorrections.push({
        status: 'parked_for_review',
        reason: 'ambiguous_multi_line_overlap',
        page: rect.page,
        strikeRect: rect,
        struckText: intersected.map((it) => it.str).join(' '),
        replacementText: null,
        targetPositionId: null,
        governingUnitKey: null,
        officeTitle: null,
        seatLabel: null,
        infersResignation: false,
        infersReplacementDate: false,
      });
      continue;
    }

    intersected.sort((a, b) => a.x - b.x);
    const firstHit = intersected[0];
    if (firstHit === undefined) continue;
    const struckText = intersected
      .map((it) => it.str.trim())
      .join(' ')
      .replace(/^[,;\s]+|[,;\s]+$/gu, '')
      .trim();
    const struckY = firstHit.y;
    const struckRight = Math.max(...intersected.map((it) => it.x + it.width));

    // Find same-row non-struck items to the left (context) and right (potential replacement).
    const sameRowOthers = pageItems
      .filter((it) => !intersected.includes(it) && Math.abs(it.y - struckY) <= 5)
      .sort((a, b) => a.x - b.x);
    const leftText = sameRowOthers
      .filter((it) => it.x + it.width <= firstHit.x + 4)
      .map((it) => it.str.trim())
      .join(' ');
    const rightItems = sameRowOthers.filter((it) => it.x >= struckRight - 2);
    const rightText = rightItems
      .map((it) => it.str.trim())
      .join(' ')
      .trim();

    // Locate nearest preceding government header on the same page above struckY.
    const aboveText = pageItems
      .filter((it) => it.y > struckY + 5)
      .sort((a, b) => a.y - b.y) // closest above first
      .map((it) => it.str.trim());
    const contextHint = `${leftText} ${aboveText.slice(0, 6).join(' ')}`.toLowerCase();

    // Attempt 1: Match incumbent name replacement in originalPositions verified by office + scope.
    const struckLower = struckText.toLowerCase();
    const incumbentCandidates = working
      .map((pos, idx) => ({ pos, idx }))
      .filter(({ pos }) => {
        if (pos.incumbentName === null) return false;
        if (pos.incumbentName.toLowerCase() !== struckLower) return false;
        // Verify scope/unit and office match row/above context when context is present.
        const unitMatch = contextHint.includes(pos.governingUnit.name.toLowerCase());
        const officeMatch =
          contextHint.includes(pos.officeTitle.toLowerCase()) ||
          (pos.seatLabel !== null && contextHint.includes(pos.seatLabel.toLowerCase())) ||
          (/\bsupervisor\b/iu.test(contextHint) && /\bsupervisor\b/iu.test(pos.officeTitle));
        return unitMatch && officeMatch;
      });

    const incumbentTarget = incumbentCandidates[0];
    if (incumbentCandidates.length === 1 && incumbentTarget !== undefined) {
      const target = incumbentTarget;
      const cleanedReplacement = rightText === '' ? null : cleanCandidateName(rightText);
      if (cleanedReplacement === null) {
        parkedCorrections.push({
          status: 'parked_for_review',
          reason: 'missing_or_ambiguous_replacement_name',
          page: rect.page,
          strikeRect: rect,
          struckText,
          replacementText: rightText || null,
          targetPositionId: target.pos.id,
          governingUnitKey: target.pos.governingUnit.unitKey,
          officeTitle: target.pos.officeTitle,
          seatLabel: target.pos.seatLabel,
          infersResignation: false,
          infersReplacementDate: false,
        });
        continue;
      }

      working[target.idx] = {
        ...target.pos,
        incumbentName: cleanedReplacement,
        vacant: false,
        editionDigest: input.editionMeta.digest,
        revisionOrder: input.editionMeta.revisionOrder,
        correctedFrom: struckText,
      };
      appliedCorrections.push({
        status: 'applied',
        reason: null,
        page: rect.page,
        strikeRect: rect,
        struckText,
        replacementText: cleanedReplacement,
        targetPositionId: target.pos.id,
        governingUnitKey: target.pos.governingUnit.unitKey,
        officeTitle: target.pos.officeTitle,
        seatLabel: target.pos.seatLabel,
        infersResignation: false,
        infersReplacementDate: false,
      });
      continue;
    }

    // Attempt 2: Match member-municipality scope deletion (e.g. striking "Goodman" before "Niagara"
    // on a Joint Municipal Court scope line).
    const scopeCandidates = working
      .map((pos, idx) => ({ pos, idx }))
      .filter(({ pos }) => {
        const members = pos.governingUnit.memberMunicipalities ?? [];
        return members.some((m) => m.toLowerCase() === struckLower);
      });

    const scopeTarget = scopeCandidates[0];
    if (scopeCandidates.length === 1 && scopeTarget !== undefined) {
      const target = scopeTarget;
      const updatedMembers = (target.pos.governingUnit.memberMunicipalities ?? []).filter(
        (m) => m.toLowerCase() !== struckLower,
      );
      working[target.idx] = {
        ...target.pos,
        governingUnit: {
          ...target.pos.governingUnit,
          memberMunicipalities: updatedMembers,
        },
        editionDigest: input.editionMeta.digest,
        revisionOrder: input.editionMeta.revisionOrder,
        correctedFrom: struckText,
      };
      appliedCorrections.push({
        status: 'applied',
        reason: null,
        page: rect.page,
        strikeRect: rect,
        struckText,
        replacementText: updatedMembers.join(', '),
        targetPositionId: target.pos.id,
        governingUnitKey: target.pos.governingUnit.unitKey,
        officeTitle: target.pos.officeTitle,
        seatLabel: target.pos.seatLabel,
        infersResignation: false,
        infersReplacementDate: false,
      });
      continue;
    }

    // Unverified or ambiguous match -> park for visual review without touching original.
    parkedCorrections.push({
      status: 'parked_for_review',
      reason:
        incumbentCandidates.length > 1 || scopeCandidates.length > 1
          ? 'ambiguous_multiple_original_matches'
          : 'unverified_original_scope',
      page: rect.page,
      strikeRect: rect,
      struckText,
      replacementText: rightText || null,
      targetPositionId: null,
      governingUnitKey: null,
      officeTitle: null,
      seatLabel: null,
      infersResignation: false,
      infersReplacementDate: false,
    });
  }

  return {
    priorRevision,
    correctedPositions: working,
    appliedCorrections,
    parkedCorrections,
    correctionOrder: [
      {
        revisionOrder: input.editionMeta.revisionOrder,
        sourceUrl: input.editionMeta.sourceUrl,
        digest: input.editionMeta.digest,
        appliedCount: appliedCorrections.length,
        parkedCount: parkedCorrections.length,
      },
    ],
  };
}

/**
 * Reconciles multiple fetches/editions of a county Type A notice (e.g., an official county copy
 * with addendum applied plus an unchanged school-district mirror fetched later with a different
 * PDF hash). Dedupes identical scoped positions and NEVER reverts a corrected county position
 * from a stale mirror copy.
 */
export function reconcileWiTypeACountyEditions(
  editions: readonly WiTypeACountyEdition[],
): WiTypeAReconciledResult {
  const byId = new Map<
    string,
    {
      readonly pos: WiScopedTypeAPosition;
      readonly hasAddendum: boolean;
      readonly fetchedAt: string;
    }
  >();
  let dedupedCount = 0;
  let staleMirrorRevertsPrevented = 0;

  for (const edition of editions) {
    for (const pos of edition.positions) {
      const existing = byId.get(pos.id);
      if (existing === undefined) {
        byId.set(pos.id, {
          pos,
          hasAddendum: edition.hasAddendumApplied || pos.correctedFrom !== null,
          fetchedAt: edition.fetchedAt,
        });
        continue;
      }

      const incomingCorrected = edition.hasAddendumApplied || pos.correctedFrom !== null;
      // Never allow an uncorrected/lower-revision stale mirror to revert a corrected county edition!
      if (
        (existing.hasAddendum && !incomingCorrected) ||
        pos.revisionOrder < existing.pos.revisionOrder
      ) {
        staleMirrorRevertsPrevented += 1;
        continue;
      }

      if (
        (!existing.hasAddendum && incomingCorrected) ||
        pos.revisionOrder > existing.pos.revisionOrder
      ) {
        byId.set(pos.id, {
          pos,
          hasAddendum: incomingCorrected,
          fetchedAt: edition.fetchedAt,
        });
        continue;
      }

      // Same revision level -> deduplicate by scoped row identity.
      dedupedCount += 1;
    }
  }

  return {
    positions: [...byId.values()].map((entry) => entry.pos),
    dedupedCount,
    staleMirrorRevertsPrevented,
  };
}
