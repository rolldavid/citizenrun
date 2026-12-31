// Illinois 2027 local filing attachments, section-scoped write-in lists, specimen ballot updates,
// and DeKalb County spatial column/row signature requirements (CR-48).
//
// Rules enforced here:
// 1. Follow linked attachment URLs even when the parent page text has not changed; record each
//    new attachment URL + SHA-256 digest as a new edition while preserving prior effective dates.
//    Updating a specimen ballot filename (e.g., Rockford `...-updated.pdf`) updates the existing
//    special primary rather than creating a second special election.
// 2. Section boundaries are strict: an empty write-in section (e.g., zero valid write-ins for the
//    Feb 23 Consolidated Primary) is local to that stage only; a second write-in row inherits the
//    office ONLY within its own uninterrupted election section (e.g., April 6 Consolidated Election).
// 3. Accept a printed February misspelling (e.g., `Febuary 23, 2027`) ONLY when year, month, day,
//    and stage agree with the parent context; quarantine ambiguous dates.
// 4. Preserve raw ballot labels (e.g., `Democratic`, `IND`) without inferring personal affiliation.
// 5. Extract DeKalb signature requirements spatially by (y, x) cell alignment against column headers
//    so sequential PDF text order never corrupts min/max pairs (e.g., `65 / 6` -> `6 / 56`,
//    `95 / 9` -> `9 / 59`, `45 / 4` -> `4 / 54`). Reject reversed/missing sequential columns rather
//    than blind token swapping or imposing a rounding formula; keep 5% and 8% separate from min/max.
// 6. Keep parks, municipal/township libraries, library districts, fire instructions (no per-district
//    rows), and education boards strictly distinct; tag blank packets (P-7, P-21A) as blank forms
//    with zero candidacy evidence; never roll 2027-04-06 requirements into 2029.
import { createHash } from 'node:crypto';
import { looksPersonal } from '@citizenrun/shared';
import { stripIlPersonalData } from './adapter.ts';

export const IL_PRIMARY_2027_DATE = '2027-02-23';
export const IL_GENERAL_2027_DATE = '2027-04-06';

function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/gu, ' ').trim();
}

export type IlAttachmentEditionRecord = {
  readonly authorityKey: string;
  readonly electionKey: string;
  readonly parentUrl: string;
  readonly attachmentUrl: string;
  readonly sha256: string;
  readonly observedAt: string;
  readonly effectiveDate: string;
  readonly isNewEdition: boolean;
  readonly createsNewElection: false;
  readonly previousEffectiveDate: string | null;
};

/**
 * Tracks a linked Illinois attachment document (e.g., updated Rockford primary specimen ballot or
 * separate write-in PDF). Records a new edition whenever either the attachment URL or body digest
 * changes — even if the parent page HTML text did not change — while preserving prior effective
 * dates and NEVER spawning a duplicate special election on filename updates.
 */
export function trackIlAttachmentEdition(input: {
  readonly authorityKey: string;
  readonly electionKey: string;
  readonly parentUrl: string;
  readonly attachmentUrl: string;
  readonly body: Uint8Array | string;
  readonly observedAt: string;
  readonly effectiveDate: string;
  readonly previous: {
    readonly attachmentUrl: string;
    readonly sha256: string;
    readonly effectiveDate: string;
  } | null;
}): IlAttachmentEditionRecord {
  const bytes = typeof input.body === 'string' ? Buffer.from(input.body, 'utf8') : input.body;
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const isNewEdition =
    input.previous === null ||
    input.previous.sha256 !== sha256 ||
    input.previous.attachmentUrl !== input.attachmentUrl;

  return {
    authorityKey: input.authorityKey,
    electionKey: input.electionKey,
    parentUrl: input.parentUrl,
    attachmentUrl: input.attachmentUrl,
    sha256,
    observedAt: input.observedAt,
    effectiveDate: input.effectiveDate,
    isNewEdition,
    createsNewElection: false,
    previousEffectiveDate: input.previous?.effectiveDate ?? null,
  };
}

export type IlBallotChoiceRef = {
  readonly electionDate: string;
  readonly stage: 'consolidated_primary' | 'consolidated_general';
  readonly contestTitle: string;
  readonly termYears: number | null;
  readonly unexpired: boolean;
  readonly selectUpTo: number | null;
  readonly action: 'specimen' | 'valid_write_in' | 'primary_list';
  readonly candidateName: string;
  readonly printedBallotLabel: string | null;
  readonly personalAffiliationInferred: false;
  readonly ordinal: number;
  readonly sourceUrl: string;
};

export type IlEmptyWriteInSection = {
  readonly electionDate: string;
  readonly stage: 'consolidated_primary' | 'consolidated_general';
  readonly state: 'zero_valid_write_ins';
  readonly rawHeading: string;
};

export type IlQuarantinedDateSection = {
  readonly rawHeading: string;
  readonly reason: 'ambiguous_or_mismatched_date';
};

export type IlSectionedWriteInParseResult = {
  readonly choices: readonly IlBallotChoiceRef[];
  readonly emptySections: readonly IlEmptyWriteInSection[];
  readonly quarantinedSections: readonly IlQuarantinedDateSection[];
};

const FEBRUARY_SPELLING_RE = /\bFebr?uary\s+(\d{1,2}),?\s+(20\d{2})\b/iu;
const APRIL_SPELLING_RE = /\bApril\s+(\d{1,2}),?\s+(20\d{2})\b/iu;
const NO_WRITE_INS_RE =
  /\b(?:no\s+valid\s+write[\s-]?ins?|none\s+filed|no\s+write[\s-]?in\s+candidates?)\b/iu;
const WRITE_IN_PARTY_TAG_RE = /\((DEM|REP|IND|Democratic|Republican|Independent)\)\s*$/iu;

function parseSectionDateWithParentGuard(
  heading: string,
  expectedDates: { readonly primaryDate: string; readonly generalDate: string },
):
  | {
      readonly ok: true;
      readonly electionDate: string;
      readonly stage: 'consolidated_primary' | 'consolidated_general';
    }
  | { readonly ok: false } {
  const feb = FEBRUARY_SPELLING_RE.exec(heading);
  if (feb !== null) {
    const iso = `${feb[2] ?? ''}-02-${(feb[1] ?? '').padStart(2, '0')}`;
    const isPrimaryHeading = /\bprimary\b/iu.test(heading);
    // Accept printed February misspelling ("Febuary") ONLY when year, month, day, and stage agree.
    if (iso === expectedDates.primaryDate && isPrimaryHeading) {
      return { ok: true, electionDate: iso, stage: 'consolidated_primary' };
    }
    return { ok: false };
  }
  const apr = APRIL_SPELLING_RE.exec(heading);
  if (apr !== null) {
    const iso = `${apr[2] ?? ''}-04-${(apr[1] ?? '').padStart(2, '0')}`;
    const isGeneralHeading =
      /\b(?:consolidated\s+election|general)\b/iu.test(heading) && !/\bprimary\b/iu.test(heading);
    if (iso === expectedDates.generalDate && isGeneralHeading) {
      return { ok: true, electionDate: iso, stage: 'consolidated_general' };
    }
    return { ok: false };
  }
  return { ok: false };
}

/**
 * Parses an Illinois multi-section write-in PDF (e.g., Rockford `VALID-WRITE-INS-2027-ELECTIONS.pdf`):
 * - Keeps empty sections local to their own stage (zero primary write-ins never suppresses April);
 * - Allows continuation rows to inherit the office ONLY within the same uninterrupted section;
 * - Accepts printed `Febuary` misspelling ONLY when year, month, day, and stage agree with parent;
 * - Preserves printed ballot labels (`IND`, `Democratic`) without inferring personal party.
 */
export function parseIlSectionedWriteInSheet(
  text: string,
  options: {
    readonly sourceUrl: string;
    readonly primaryDate?: string;
    readonly generalDate?: string;
  },
): IlSectionedWriteInParseResult {
  const expectedDates = {
    primaryDate: options.primaryDate ?? IL_PRIMARY_2027_DATE,
    generalDate: options.generalDate ?? IL_GENERAL_2027_DATE,
  };

  const choices: IlBallotChoiceRef[] = [];
  const emptySections: IlEmptyWriteInSection[] = [];
  const quarantinedSections: IlQuarantinedDateSection[] = [];

  let activeSection: {
    readonly electionDate: string;
    readonly stage: 'consolidated_primary' | 'consolidated_general';
    readonly rawHeading: string;
  } | null = null;
  let sectionQuarantined = false;
  let currentOffice: string | null = null;
  let ordinal = 0;

  for (const rawLine of text.split(/\r?\n/u)) {
    const line = clean(rawLine);
    if (line === '') continue;

    // Detect an election section heading whenever a line carries a month/year date or election stage.
    if (
      /\b(?:Febr?uary|April|January|March|May|June|November)\s+\d{1,2},?\s+20\d{2}\b/iu.test(line)
    ) {
      const resolved = parseSectionDateWithParentGuard(line, expectedDates);
      currentOffice = null; // NEVER inherit office across a section boundary.
      ordinal = 0;
      if (resolved.ok) {
        activeSection = {
          electionDate: resolved.electionDate,
          stage: resolved.stage,
          rawHeading: line,
        };
        sectionQuarantined = false;
      } else {
        activeSection = null;
        sectionQuarantined = true;
        quarantinedSections.push({ rawHeading: line, reason: 'ambiguous_or_mismatched_date' });
      }
      continue;
    }

    if (sectionQuarantined || activeSection === null) continue;

    if (NO_WRITE_INS_RE.test(line)) {
      emptySections.push({
        electionDate: activeSection.electionDate,
        stage: activeSection.stage,
        state: 'zero_valid_write_ins',
        rawHeading: activeSection.rawHeading,
      });
      currentOffice = null;
      continue;
    }

    // Format: "Mayor | Alex Rivera (IND)" or continuation "| Jordan Patel (IND)" or "Jordan Patel (IND)"
    const parts = rawLine.split(/\t|\s*\|\s*/u).map(clean);
    let officeCell = '';
    let candidateCell = '';
    if (parts.length >= 2) {
      officeCell = parts[0] ?? '';
      candidateCell = parts[1] ?? '';
    } else {
      candidateCell = line;
    }

    if (officeCell !== '') {
      currentOffice = officeCell;
      ordinal = 0;
    }
    if (currentOffice === null) continue;

    let printedBallotLabel: string | null = null;
    const partyMatch = WRITE_IN_PARTY_TAG_RE.exec(candidateCell);
    if (partyMatch?.[1] !== undefined) {
      printedBallotLabel = partyMatch[1];
      candidateCell = clean(candidateCell.slice(0, partyMatch.index));
    } else if (
      parts.length >= 3 &&
      /^(?:DEM|REP|IND|Democratic|Republican|Independent)$/iu.test(parts[2] ?? '')
    ) {
      printedBallotLabel = parts[2] ?? null;
    }

    const stripped = stripIlPersonalData(candidateCell);
    if (stripped === '' || looksPersonal(stripped) || stripped.split(/\s+/u).length < 2) {
      continue;
    }

    ordinal += 1;
    choices.push({
      electionDate: activeSection.electionDate,
      stage: activeSection.stage,
      contestTitle: currentOffice,
      termYears: null,
      unexpired: /\bunexpired\b/iu.test(currentOffice),
      selectUpTo: 1,
      action: 'valid_write_in',
      candidateName: stripped,
      printedBallotLabel,
      personalAffiliationInferred: false,
      ordinal,
      sourceUrl: options.sourceUrl,
    });
  }

  return { choices, emptySections, quarantinedSections };
}

/**
 * Parses specimen ballot or primary list contest choices (e.g., Rockford Feb 23, 2027 Democratic
 * 2-year unexpired Mayor with 4 choices, or Milan Feb 23, 2027 Village Trustee 4-year vote-for-3
 * with 4 choices), keeping only one printed candidate label per permitted choice row and stripping
 * all contact/voter form fields.
 */
export function parseIlSpecimenBallotChoices(input: {
  readonly text: string;
  readonly electionDate: string;
  readonly stage: 'consolidated_primary' | 'consolidated_general';
  readonly action: 'specimen' | 'primary_list';
  readonly sourceUrl: string;
}): readonly IlBallotChoiceRef[] {
  const choices: IlBallotChoiceRef[] = [];
  let contestTitle = '';
  let printedBallotLabel: string | null = null;
  let termYears: number | null = null;
  let unexpired = false;
  let selectUpTo: number | null = null;
  let ordinal = 0;

  for (const rawLine of input.text.split(/\r?\n/u)) {
    const line = clean(rawLine);
    if (line === '') continue;

    const partyHeading = /^(democratic|republican|independent)\s+party$/iu.exec(line);
    if (partyHeading?.[1] !== undefined) {
      const lower = partyHeading[1].toLowerCase();
      printedBallotLabel = lower.charAt(0).toUpperCase() + lower.slice(1);
      continue;
    }

    const voteFor =
      /\bvote\s+for\s+(?:not\s+more\s+than\s+)?(\d+|one|two|three|four|five)\b/iu.exec(line);
    if (voteFor?.[1] !== undefined) {
      const wordsMap: Readonly<Record<string, number>> = {
        one: 1,
        two: 2,
        three: 3,
        four: 4,
        five: 5,
      };
      const tok = voteFor[1].toLowerCase();
      selectUpTo = wordsMap[tok] ?? Number(tok);
      continue;
    }

    if (/\b(?:for\s+mayor|mayor|village\s+trustee|alderman|alderperson)\b/iu.test(line)) {
      contestTitle = clean(line.replace(/^for\s+/iu, '').replace(/\([^)]*\)/gu, ''));
      const yr = /\b(\d+)\s*[- ]?year\b/iu.exec(line);
      termYears = yr?.[1] !== undefined ? Number(yr[1]) : null;
      unexpired = /\bunexpired\b/iu.test(line);
      ordinal = 0;
      continue;
    }

    if (
      contestTitle === '' ||
      /\b(?:write[\s-]?in|specimen\s+ballot|official\s+ballot|precinct|ward\s+\d+|instructions?)\b/iu.test(
        line,
      )
    ) {
      continue;
    }

    const stripped = stripIlPersonalData(line);
    if (stripped === '' || looksPersonal(stripped) || stripped.split(/\s+/u).length < 2) {
      continue;
    }

    ordinal += 1;
    choices.push({
      electionDate: input.electionDate,
      stage: input.stage,
      contestTitle,
      termYears,
      unexpired,
      selectUpTo,
      action: input.action,
      candidateName: stripped,
      printedBallotLabel,
      personalAffiliationInferred: false,
      ordinal,
      sourceUrl: input.sourceUrl,
    });
  }

  return choices;
}

// --- DeKalb County Spatial Signature Requirement Extraction (CR-48) ---------------------------

export type PdfGlyphToken = {
  readonly text: string;
  readonly x: number;
  readonly y: number;
};

export type DeKalbRequirementCategory =
  | 'independent'
  | 'park'
  | 'municipal_or_township_library'
  | 'library_district'
  | 'school_board'
  | 'community_college'
  | 'regional_board';

export type DeKalbRequirementRow = {
  readonly unitLabel: string;
  readonly category: DeKalbRequirementCategory;
  readonly contestDate: '2027-04-06';
  readonly authorityBase: number | null;
  readonly printedPct5: number | null;
  readonly printedPct8: number | null;
  readonly printedMin: number;
  readonly printedMax: number | null;
  readonly expandedOfficeWatches: readonly string[];
  readonly crossCountyNote: string | null;
  readonly requiresEntityCheck: boolean;
  readonly sourceUrl: string;
};

export type SequentialPairValidation =
  | { readonly ok: true; readonly min: number; readonly max: number }
  | {
      readonly ok: false;
      readonly reason: 'reversed_or_corrupted_columns' | 'missing_column';
      readonly rawMin: number | null;
      readonly rawMax: number | null;
      readonly action: 'require_spatial_reextraction';
    };

/**
 * Validates a pair of minimum/maximum signature numbers extracted in sequential PDF text order.
 * Rejects reversed (`min > max`, such as the 6 corrupted DeKalb rows: `65 / 6`, `95 / 9`, `45 / 4`)
 * or missing columns and requires spatial `(y, x)` re-extraction rather than blind token swapping.
 */
export function validateSequentialSigPair(
  rawMin: number | null,
  rawMax: number | null,
): SequentialPairValidation {
  if (rawMin === null || rawMax === null) {
    return {
      ok: false,
      reason: 'missing_column',
      rawMin,
      rawMax,
      action: 'require_spatial_reextraction',
    };
  }
  if (rawMin > rawMax || rawMin < 0 || rawMax <= 0) {
    return {
      ok: false,
      reason: 'reversed_or_corrupted_columns',
      rawMin,
      rawMax,
      action: 'require_spatial_reextraction',
    };
  }
  return { ok: true, min: rawMin, max: rawMax };
}

function parseNumericToken(raw: string): number | null {
  const cleaned = raw.replace(/[,%\s]/gu, '').trim();
  if (!/^\d+(?:\.\d+)?$/u.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/**
 * Extracts DeKalb County April 6, 2027 independent municipal signature rows by grouping PDF glyph
 * tokens into visual rows (`y` tolerance) and aligning each token to its nearest column header
 * (`area`, `priorBallots`, `pct5`, `pct8`, `min`, `max`) by `x` coordinate.
 *
 * Prevents PDF stream ordering bugs that corrupt `6 / 56` into `65 / 6`, `9 / 59` into `95 / 9`,
 * and `4 / 54` into `45 / 4`; keeps printed 5% and 8% calculated values distinct from min/max;
 * expands joint `President/Trustees` rows (Shabbona, Somonauk) into two office watches; and flags
 * cross-county municipalities (Lee, Sandwich, Somonauk) and entity-check labels (Franklin).
 */
export function parseDeKalbSpatialRequirements(input: {
  readonly tokens: readonly PdfGlyphToken[];
  readonly columnCenters: {
    readonly areaX: number;
    readonly priorBallotsX: number;
    readonly pct5X: number;
    readonly pct8X: number;
    readonly minX: number;
    readonly maxX: number;
  };
  readonly sourceUrl: string;
  readonly contestDate?: string;
  readonly yTolerance?: number;
}): {
  readonly rows: readonly DeKalbRequirementRow[];
  readonly rejectedRows: readonly { readonly unitLabel: string; readonly reason: string }[];
} {
  const contestDate = input.contestDate ?? IL_GENERAL_2027_DATE;
  if (contestDate !== IL_GENERAL_2027_DATE) {
    return {
      rows: [],
      rejectedRows: [{ unitLabel: '*', reason: `cycle_locked_to_2027_04_06_got_${contestDate}` }],
    };
  }

  const tol = input.yTolerance ?? 3;
  const sorted = [...input.tokens].sort((a, b) => a.y - b.y || a.x - b.x);
  const visualRows: PdfGlyphToken[][] = [];
  for (const tok of sorted) {
    const last = visualRows.at(-1);
    if (last === undefined || Math.abs((last[0]?.y ?? 0) - tok.y) > tol) {
      visualRows.push([tok]);
    } else {
      last.push(tok);
    }
  }

  const cols: readonly (readonly [
    'area' | 'priorBallots' | 'pct5' | 'pct8' | 'min' | 'max',
    number,
  ])[] = [
    ['area', input.columnCenters.areaX],
    ['priorBallots', input.columnCenters.priorBallotsX],
    ['pct5', input.columnCenters.pct5X],
    ['pct8', input.columnCenters.pct8X],
    ['min', input.columnCenters.minX],
    ['max', input.columnCenters.maxX],
  ];

  const assignColumn = (x: number): 'area' | 'priorBallots' | 'pct5' | 'pct8' | 'min' | 'max' => {
    let bestKey: 'area' | 'priorBallots' | 'pct5' | 'pct8' | 'min' | 'max' = 'area';
    let bestDist = Number.POSITIVE_INFINITY;
    for (const [key, cx] of cols) {
      const dist = Math.abs(x - cx);
      if (dist < bestDist) {
        bestDist = dist;
        bestKey = key;
      }
    }
    return bestKey;
  };

  const rows: DeKalbRequirementRow[] = [];
  const rejectedRows: { readonly unitLabel: string; readonly reason: string }[] = [];

  for (const rowTokens of visualRows) {
    const buckets: Record<'area' | 'priorBallots' | 'pct5' | 'pct8' | 'min' | 'max', string[]> = {
      area: [],
      priorBallots: [],
      pct5: [],
      pct8: [],
      min: [],
      max: [],
    };
    for (const tok of [...rowTokens].sort((a, b) => a.x - b.x)) {
      const col = assignColumn(tok.x);
      buckets[col].push(tok.text);
    }
    const unitLabel = clean(buckets.area.join(' '));
    if (unitLabel === '' || /^(?:municipality|jurisdiction|office|area|unit)/iu.test(unitLabel)) {
      continue;
    }

    const authorityBase = parseNumericToken(buckets.priorBallots.join(''));
    const printedPct5 = parseNumericToken(buckets.pct5.join(''));
    const printedPct8 = parseNumericToken(buckets.pct8.join(''));
    const printedMin = parseNumericToken(buckets.min.join(''));
    const printedMax = parseNumericToken(buckets.max.join(''));

    const checked = validateSequentialSigPair(printedMin, printedMax);
    if (!checked.ok) {
      rejectedRows.push({ unitLabel, reason: checked.reason });
      continue;
    }

    const crossCountyMatch = /\((Includes\s+[^)]+)\)/iu.exec(unitLabel);
    const expandedOfficeWatches = /President\s*\/\s*Trustees/iu.test(unitLabel)
      ? [
          unitLabel.replace(/President\s*\/\s*Trustees/iu, 'President'),
          unitLabel.replace(/President\s*\/\s*Trustees/iu, 'Trustees'),
        ]
      : [unitLabel];

    rows.push({
      unitLabel,
      category: 'independent',
      contestDate: IL_GENERAL_2027_DATE,
      authorityBase,
      printedPct5,
      printedPct8,
      printedMin: checked.min,
      printedMax: checked.max,
      expandedOfficeWatches,
      crossCountyNote: crossCountyMatch?.[1] ?? null,
      requiresEntityCheck: /\bFranklin\b/iu.test(unitLabel),
      sourceUrl: input.sourceUrl,
    });
  }

  return { rows, rejectedRows };
}

export type DeKalbAttachmentClassification =
  | {
      readonly kind: 'requirements_table';
      readonly categories: readonly DeKalbRequirementCategory[];
      readonly perDistrictRowsExpected: true;
    }
  | {
      readonly kind: 'aggregate_instructions_only';
      readonly perDistrictRowsExpected: false;
      readonly reason: string;
    }
  | {
      readonly kind: 'blank_petition_packet';
      readonly formCode: 'P-7' | 'P-21A';
      readonly candidacyEvidence: false;
      readonly distinguishesUnexpiredTerms: true;
    };

/**
 * Classifies DeKalb County's 2027 attachment families so fire district aggregate instructions never
 * fabricate per-district numbers, parks stay strictly separate from municipal/district libraries,
 * and blank petition packets (P-7, P-21A) never create candidacy evidence.
 */
export function classifyDeKalbAttachment(urlOrFilename: string): DeKalbAttachmentClassification {
  const lower = urlOrFilename.toLowerCase();
  if (lower.includes('2027firesig')) {
    return {
      kind: 'aggregate_instructions_only',
      perDistrictRowsExpected: false,
      reason: 'Fire district sheet states multi-county aggregate rule only; no per-district counts',
    };
  }
  if (lower.includes('04062027cusd')) {
    return {
      kind: 'blank_petition_packet',
      formCode: 'P-7',
      candidacyEvidence: false,
      distinguishesUnexpiredTerms: true,
    };
  }
  if (lower.includes('04062027roe')) {
    return {
      kind: 'blank_petition_packet',
      formCode: 'P-21A',
      candidacyEvidence: false,
      distinguishesUnexpiredTerms: true,
    };
  }
  if (lower.includes('2027parksig')) {
    return {
      kind: 'requirements_table',
      categories: ['park'],
      perDistrictRowsExpected: true,
    };
  }
  if (lower.includes('2027librarysig')) {
    return {
      kind: 'requirements_table',
      categories: ['municipal_or_township_library', 'library_district'],
      perDistrictRowsExpected: true,
    };
  }
  if (lower.includes('2027boe_college_roesig')) {
    return {
      kind: 'requirements_table',
      categories: ['school_board', 'community_college', 'regional_board'],
      perDistrictRowsExpected: true,
    };
  }
  return {
    kind: 'requirements_table',
    categories: ['independent'],
    perDistrictRowsExpected: true,
  };
}
