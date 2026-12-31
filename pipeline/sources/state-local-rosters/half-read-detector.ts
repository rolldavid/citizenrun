// Automated half-read county-list detector: counts printed elected-office titles grouped by unit
// kind on saved county directory pages and flags any printed kind that produces zero extracted
// rows or is omitted from `expected_kinds` in `data/county-local-directories.yaml`.
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { DirectoryRow, DirectoryUnitKind } from './types.ts';

export type TrackedTitleKind = 'mayor' | 'trustee' | 'clerk' | 'council' | 'board';

export type PrintedKindEvidence = {
  readonly kind: DirectoryUnitKind;
  readonly headingCount: number;
  readonly titleCounts: Readonly<Record<TrackedTitleKind, number>>;
  readonly totalTitles: number;
};

export type HalfReadWarning = {
  readonly directory: string;
  readonly printedKind: DirectoryUnitKind;
  readonly reason: 'not_in_expected_kinds' | 'zero_extracted_rows';
  readonly headingCount: number;
  readonly titleCounts: Readonly<Record<TrackedTitleKind, number>>;
};

export type HalfReadAuditResult = {
  readonly directory: string;
  readonly printedKinds: Readonly<Partial<Record<DirectoryUnitKind, PrintedKindEvidence>>>;
  readonly extractedByKind: Readonly<Partial<Record<DirectoryUnitKind, number>>>;
  readonly warnings: readonly HalfReadWarning[];
};

const STAFF_ONLY_LINE_RE =
  /\b(?:executive\s+director|library\s+director|park\s+director|village\s+administrator|city\s+administrator|city\s+manager|zoning\s+officer|road\s+superintendent|superintendent|finance\s+officer|police\s+chief|fire\s+chief|solicitor|attorney|engineer)\b/iu;

const SECTION_HEADING_PATTERNS: readonly {
  readonly kind: DirectoryUnitKind;
  readonly pattern: RegExp;
}[] = [
  {
    kind: 'special_district',
    pattern:
      /\b(?:public\s+library\s+district|community\s+(?:district\s+)?library|library\s+district|district\s+library|township\s+library|public\s+library|park\s+district|fire\s+protection\s+district|special\s+road\s+district|library\s+boards?|park\s+boards?)\b/iu,
  },
  {
    kind: 'school_district',
    pattern:
      /\b(?:school\s+district|board\s+of\s+education|unified\s+school\s+district|usd\s+\d+|cusd\s+\d+)\b/iu,
  },
  {
    kind: 'township',
    pattern:
      /\b(?:township\s+(?:officials|officers|trustees|board)|[a-z][a-z .'-]{1,28}\s+township)\b/iu,
  },
  {
    kind: 'village',
    pattern: /\b(?:village\s+officials|village\s+of\s+[a-z]|[a-z][a-z .'-]{1,28}\s+village)\b/iu,
  },
  {
    kind: 'city',
    pattern:
      /\b(?:city\s+officials|city\s+councils?|city\s+of\s+[a-z]|[a-z][a-z .'-]{1,28}\s+city)\b/iu,
  },
  {
    kind: 'town',
    pattern: /\b(?:town\s+officials|town\s+of\s+[a-z]|[a-z][a-z .'-]{1,28}\s+town)\b/iu,
  },
];

const TITLE_PATTERNS: readonly {
  readonly title: TrackedTitleKind;
  readonly pattern: RegExp;
}[] = [
  { title: 'mayor', pattern: /\b(?:mayor|village\s+president)\b/iu },
  { title: 'trustee', pattern: /\b(?:trustees?|supervisors?|fiscal\s+officers?)\b/iu },
  { title: 'clerk', pattern: /\b(?:township\s+clerk|clerk\s*[/&-]\s*treasurer|\bclerk\b)\b/iu },
  {
    title: 'council',
    pattern: /\b(?:council(?:\s*members?)?|alder(?:man|men|person)|city\s+commissioners?)\b/iu,
  },
  {
    title: 'board',
    pattern:
      /\b(?:board\s+members?|board\s+of\s+(?:trustees|commissioners|education)|park\s+commissioners?|library\s+trustees?|commissioners?|president|vice\s+president)\b/iu,
  },
];

const EXCLUDED_HEADING_NOISE_RE =
  /^(?:county\s+(?:officers|board|clerk|treasurer|auditor|sheriff)|state\s+officials|federal\s+officials|circuit\s+court|precinct\s+committee)/iu;

function emptyTitleCounts(): Record<TrackedTitleKind, number> {
  return { mayor: 0, trustee: 0, clerk: 0, council: 0, board: 0 };
}

function classifyHeadingKind(line: string): DirectoryUnitKind | null {
  if (EXCLUDED_HEADING_NOISE_RE.test(line)) return null;
  for (const { kind, pattern } of SECTION_HEADING_PATTERNS) {
    if (pattern.test(line)) return kind;
  }
  return null;
}

/**
 * Counts printed headings and elected-office titles (`mayor`, `trustee`, `clerk`, `council`,
 * `board`) per inferred unit kind across plain text extracted from a county directory page or PDF.
 * Lines naming only appointed staff (such as `Library Director` or `Village Administrator`) are
 * excluded so staff-only blocks do not trigger false half-read warnings.
 */
export function detectPrintedUnitKinds(
  text: string,
): Readonly<Partial<Record<DirectoryUnitKind, PrintedKindEvidence>>> {
  const lines = text
    .replace(/\u00a0/gu, ' ')
    .replace(/\r/gu, '')
    .split('\n')
    .map((l) => l.trim().replace(/\s+/gu, ' '))
    .filter((l) => l !== '');

  const acc = new Map<
    DirectoryUnitKind,
    { headingCount: number; titleCounts: Record<TrackedTitleKind, number> }
  >();
  let activeKind: DirectoryUnitKind | null = null;

  const ensure = (kind: DirectoryUnitKind) => {
    let bucket = acc.get(kind);
    if (bucket === undefined) {
      bucket = { headingCount: 0, titleCounts: emptyTitleCounts() };
      acc.set(kind, bucket);
    }
    return bucket;
  };

  for (const line of lines) {
    if (EXCLUDED_HEADING_NOISE_RE.test(line)) {
      activeKind = null;
      continue;
    }

    const headingKind = classifyHeadingKind(line);
    if (headingKind !== null) {
      activeKind = headingKind;
      ensure(headingKind).headingCount += 1;
    }

    if (activeKind === null) continue;
    if (STAFF_ONLY_LINE_RE.test(line)) continue;

    // Ignore municipal appointed clerks (only count township clerks or OH Clerk/Treasurer)
    const bucket = ensure(activeKind);
    for (const { title, pattern } of TITLE_PATTERNS) {
      if (!pattern.test(line)) continue;
      if (
        title === 'clerk' &&
        (activeKind === 'city' || activeKind === 'town') &&
        !/clerk\s*[/&-]\s*treasurer/iu.test(line)
      ) {
        continue;
      }
      bucket.titleCounts[title] += 1;
    }

    // In special-district (library/park) sections that print plain person names under a board
    // heading without repeating "Trustee"/"Commissioner" on every line, count non-address member
    // lines as board evidence.
    if (
      activeKind === 'special_district' &&
      headingKind === null &&
      !/\b(?:vacant|open\s+position|phone|fax|email|address|p\.?\s*o\.?\s*box)\b/iu.test(line) &&
      !/@/u.test(line) &&
      !/^\d+\s+[A-Za-z]/u.test(line) &&
      /^[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3}\b/u.test(line)
    ) {
      bucket.titleCounts.board += 1;
    }
  }

  const result: Partial<Record<DirectoryUnitKind, PrintedKindEvidence>> = {};
  for (const [kind, bucket] of acc) {
    const totalTitles =
      bucket.titleCounts.mayor +
      bucket.titleCounts.trustee +
      bucket.titleCounts.clerk +
      bucket.titleCounts.council +
      bucket.titleCounts.board;
    if (bucket.headingCount > 0 && totalTitles > 0) {
      result[kind] = {
        kind,
        headingCount: bucket.headingCount,
        titleCounts: { ...bucket.titleCounts },
        totalTitles,
      };
    }
  }
  return result;
}

/**
 * Compares the unit kinds printed on a county directory page against its configured
 * `expectedKinds` and the actual `extractedRows` emitted by its reader, warning whenever a
 * printed kind is omitted from `expectedKinds` or yields zero extracted rows.
 */
export function findHalfReadKinds(input: {
  readonly directory: string;
  readonly expectedKinds: readonly DirectoryUnitKind[];
  readonly printedText: string;
  readonly extractedRows: readonly Pick<DirectoryRow, 'unit'>[];
}): HalfReadAuditResult {
  const printedKinds = detectPrintedUnitKinds(input.printedText);
  const expectedSet = new Set<DirectoryUnitKind>(input.expectedKinds);

  const extractedByKind: Partial<Record<DirectoryUnitKind, number>> = {};
  for (const row of input.extractedRows) {
    const k = row.unit.kind;
    if (k === null) continue;
    extractedByKind[k] = (extractedByKind[k] ?? 0) + 1;
  }

  const warnings: HalfReadWarning[] = [];
  for (const evidence of Object.values(printedKinds)) {
    const extracted = extractedByKind[evidence.kind] ?? 0;
    if (!expectedSet.has(evidence.kind)) {
      warnings.push({
        directory: input.directory,
        printedKind: evidence.kind,
        reason: 'not_in_expected_kinds',
        headingCount: evidence.headingCount,
        titleCounts: evidence.titleCounts,
      });
    } else if (extracted === 0) {
      warnings.push({
        directory: input.directory,
        printedKind: evidence.kind,
        reason: 'zero_extracted_rows',
        headingCount: evidence.headingCount,
        titleCounts: evidence.titleCounts,
      });
    }
  }

  return {
    directory: input.directory,
    printedKinds,
    extractedByKind,
    warnings,
  };
}

export type DirectoryPageSample = {
  readonly directory: string;
  readonly printedText: string;
  readonly extractedRows: readonly Pick<DirectoryRow, 'unit'>[];
};

/**
 * Audits all registered entries in `data/county-local-directories.yaml` against saved page
 * samples, returning per-entry half-read results and every directory flagged with at least one
 * unread printed unit kind.
 */
export function auditRegisteredDirectorySamples(
  entries: readonly CountyLocalDirectoryEntry[],
  samples: readonly DirectoryPageSample[],
): {
  readonly totalRegisteredEntries: number;
  readonly auditedSamples: readonly HalfReadAuditResult[];
  readonly flaggedDirectories: readonly string[];
} {
  const byDir = new Map(entries.map((entry) => [entry.directory, entry]));
  const auditedSamples: HalfReadAuditResult[] = [];
  const flaggedDirectories: string[] = [];

  for (const sample of samples) {
    const entry = byDir.get(sample.directory);
    if (entry === undefined) continue;
    const result = findHalfReadKinds({
      directory: entry.directory,
      expectedKinds: entry.expected_kinds,
      printedText: sample.printedText,
      extractedRows: sample.extractedRows,
    });
    auditedSamples.push(result);
    if (result.warnings.length > 0) {
      flaggedDirectories.push(entry.directory);
    }
  }

  return {
    totalRegisteredEntries: entries.length,
    auditedSamples,
    flaggedDirectories: [...new Set(flaggedDirectories)].sort(),
  };
}
