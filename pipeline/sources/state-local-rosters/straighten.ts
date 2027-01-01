// Live layout-drift self-healing and universal pre-publish read guards for state/local roster
// readers. Builds zero-PII structural fingerprints using salted SHA-256 hashes, enforces a
// mandatory >=50% holder-overlap safety gate before mutating any layout, restores drifted HTML
// tables/tags and shifted PDF columns, and runs four universal pre-publish validation guards.
import { createHash, randomBytes } from 'node:crypto';
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import { displayFiledName } from '../../filings/name-parts.ts';
import { rowCarriesContact, words } from './types.ts';
import type { DirectoryRow } from './types.ts';
import type { PdfItem } from './va.ts';

/**
 * Straightens a filed-order roster or candidate name (e.g. `"Walker, Bradley Mark Mr."`) into
 * natural display order (`"Bradley Mark Walker"`), removing honorifics while keeping generational
 * suffixes (`Jr.`, `Sr.`, `II`, `III`, `IV`, `V`, `VI`).
 */
export function straightenPersonName(raw: string): string {
  return displayFiledName(raw, 'auto');
}

/** Minimum fraction of prior holder hashes required before any layout straightening may run. */
export const MIN_HOLDER_OVERLAP = 0.5;

/** Minimum Jaccard column overlap required to match a drifted table column to its prior column. */
export const MIN_COLUMN_JACCARD = 0.5;

/** Minimum matched anchor count required to apply a PDF horizontal margin shift. */
export const MIN_PDF_ANCHORS = 5;

/** Strict minimum modal agreement ratio (> 60%) required to apply a PDF horizontal shift. */
export const MIN_PDF_MODAL_AGREEMENT = 0.6;

/** HTML tags considered for structural tag-rename voting. */
const VOTED_TAGS = 'h1,h2,h3,h4,h5,h6,strong,b,p,span,div,li,a,em';

/** HTML elements inspected when scanning for salted holder hashes in a new document. */
const SCAN_ELEMENTS = 'td,th,h1,h2,h3,h4,h5,h6,strong,b,p,span,div,li,a,em';

/** Minimum and maximum normalized text lengths eligible for tag-rename voting. */
const MIN_TAG_TEXT_LEN = 3;
const MAX_TAG_TEXT_LEN = 80;

/** Minimum normalized text length for a PDF anchor item. */
const MIN_PDF_ANCHOR_LEN = 4;

/** Maximum n-gram window size when hashing text spans for holder-overlap checks. */
const MAX_NAME_NGRAM = 5;

/** Salted SHA-256 cell hash recorded by row and column without storing raw text. */
export type TableCellFingerprint = {
  readonly row: number;
  readonly col: number;
  readonly hash: string;
};

/** Zero-PII structural fingerprint of one non-nested HTML table. */
export type TableFingerprint = {
  readonly tableIndex: number;
  readonly columnCount: number;
  /** Column header labels (`<th>` in first row) that carry no contact data. */
  readonly headers: readonly string[];
  readonly cells: readonly TableCellFingerprint[];
};

/** Zero-PII mapping from a salted text hash to the HTML tag names that carried it. */
export type TagBindingFingerprint = {
  readonly textHash: string;
  readonly tags: readonly string[];
};

/** Zero-PII PDF anchor recording the X-coordinate of a uniquely placed string. */
export type PdfAnchorFingerprint = {
  readonly textHash: string;
  readonly x: number;
};

/** Zero-PII structural fingerprint captured after a verified good roster read. */
export type RosterFingerprint = {
  readonly version: 1;
  readonly directory: string;
  readonly url: string;
  readonly readOn: string;
  readonly editionDate: string | null;
  readonly byteLength: number | null;
  /** Per-fingerprint cryptographic salt used for all SHA-256 digests. */
  readonly salt: string;
  readonly rowCount: number;
  /** Salted SHA-256 hashes of normalized holder names (zero raw names stored). */
  readonly holderHashes: readonly string[];
  /** Salted SHA-256 hashes of (unit, office, holder) assignments. */
  readonly assignmentHashes: readonly string[];
  /** Holder counts keyed by normalized `<unit>|<office>` (zero personal names). */
  readonly seatCountsByPlaceOffice: Readonly<Record<string, number>>;
  readonly tables: readonly TableFingerprint[];
  readonly tagBindings: readonly TagBindingFingerprint[];
  readonly pdfAnchors: readonly PdfAnchorFingerprint[];
};

export type BuildFingerprintInput = {
  readonly directory: string;
  readonly url: string;
  readonly readOn: string;
  readonly rows: readonly DirectoryRow[];
  readonly editionDate?: string | null;
  readonly byteLength?: number | null;
  readonly salt?: string;
  readonly html?: string;
  readonly pdfItems?: readonly PdfItem[];
};

export type OverlapCheckResult = {
  readonly overlap: number;
  readonly matched: number;
  readonly total: number;
  readonly allowed: boolean;
};

export type StraightenRefusalReason = 'no_prior_holders' | 'insufficient_holder_overlap';

export type HtmlStraightenResult = {
  readonly applied: boolean;
  readonly refusedReason: StraightenRefusalReason | null;
  readonly overlap: OverlapCheckResult;
  readonly html: string;
  readonly log: readonly string[];
};

export type PdfStraightenResult = {
  readonly applied: boolean;
  readonly refusedReason: StraightenRefusalReason | null;
  readonly overlap: OverlapCheckResult;
  readonly offsetX: number;
  readonly matchedAnchors: number;
  readonly modalAgreement: number;
  readonly items: readonly PdfItem[];
};

export type RosterGuardCode =
  | 'right_page'
  | 'seat_capacity'
  | 'over_seat_book'
  | 'office_word_as_name'
  | 'place_heading_parity'
  | 'contact_pii';

export type RosterGuardStoppedRowEvent = {
  readonly word: string;
  readonly list: string;
  readonly office: string;
};

export type RosterGuardViolation = {
  readonly guard: RosterGuardCode;
  readonly message: string;
  readonly rowIndex?: number;
  /** Offending word or phrase that stopped a name-guard row (never a personal name). */
  readonly word?: string;
  /** Directory/list key of the stopped row or held office. */
  readonly list?: string;
  /** Office title or body name of the stopped row or held office. */
  readonly office?: string;
};

export type RosterGuardResult = {
  readonly ok: boolean;
  /** True when any office in the read received more names than twice its seat count. */
  readonly holdBook: boolean;
  readonly violations: readonly RosterGuardViolation[];
};

export type RosterGuardInput = {
  readonly rows: readonly DirectoryRow[];
  /** Expected hostname(s) for the source page. */
  readonly expectedHost?: string | readonly string[];
  /** Expected jurisdiction, county, or body name(s) that should identify the page. */
  readonly expectedJurisdictions?: readonly string[];
  /** Actual fetched URL of the document. */
  readonly documentUrl?: string;
  /** Opening text / heading block of the document (e.g. title, h1/h2, or first page text). */
  readonly documentHead?: string;
  /**
   * Template seat capacities keyed by normalized office title (lowercase, collapsed whitespace).
   * Always sourced from office templates rather than guessed from title keywords.
   */
  readonly seatCapacities?: Readonly<Record<string, number>>;
  /** Optional template seat-count resolver per row; takes precedence over `seatCapacities`. */
  readonly resolveSeatCapacity?: (row: DirectoryRow) => number | null;
  /** Expected count or list of place headings printed on the document. */
  readonly expectedPlaceHeadings?: number | readonly string[];
  /** Optional structured callback invoked for every row stopped by the name guard (no personal names). */
  readonly onStoppedRow?: (event: RosterGuardStoppedRowEvent) => void;
};

/** Normalizes text for deterministic hashing and comparison. */
function normalizeText(value: string): string {
  return words(value).normalize('NFC');
}

/** Normalizes a holder name for case-insensitive salted hashing. */
function normalizeHolderKey(fullName: string): string {
  return normalizeText(fullName).toLowerCase();
}

/** Computes a domain-separated salted SHA-256 hex digest. */
export function saltedHash(salt: string, domain: string, value: string): string {
  return createHash('sha256').update(`${salt}\0${domain}\0${value}`).digest('hex');
}

/** Deterministic ASCII sort comparator. */
function asciiOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Extracts zero-PII table and tag-binding fingerprints from an HTML document. */
function fingerprintHtml(
  html: string,
  salt: string,
): { readonly tables: TableFingerprint[]; readonly tagBindings: TagBindingFingerprint[] } {
  const $ = load(html);
  const tables: TableFingerprint[] = [];

  $('table').each((tableIndex, tableEl) => {
    if ($(tableEl).find('table').length > 0) return;
    const cells: TableCellFingerprint[] = [];
    const headers: string[] = [];
    let maxCols = 0;

    $(tableEl)
      .find('tr')
      .each((rowIndex, tr) => {
        const rowCells = $(tr).children('td,th').toArray();
        if (rowCells.length > maxCols) maxCols = rowCells.length;
        rowCells.forEach((cellEl, colIndex) => {
          const text = normalizeText($(cellEl).text());
          if (rowIndex === 0 && cellEl.tagName.toLowerCase() === 'th') {
            if (text !== '' && !looksPersonal(text)) {
              headers.push(text);
            }
          }
          if (text !== '') {
            cells.push({
              row: rowIndex,
              col: colIndex,
              hash: saltedHash(salt, 'cell', text),
            });
          }
        });
      });

    if (maxCols > 0) {
      tables.push({
        tableIndex,
        columnCount: maxCols,
        headers,
        cells,
      });
    }
  });

  const tagMap = new Map<string, Set<string>>();
  $(VOTED_TAGS).each((_, el) => {
    const text = normalizeText($(el).text());
    if (text.length < MIN_TAG_TEXT_LEN || text.length > MAX_TAG_TEXT_LEN) return;
    if ($(el).children().length > 1) return;
    const textHash = saltedHash(salt, 'tag', text);
    let set = tagMap.get(textHash);
    if (set === undefined) {
      set = new Set<string>();
      tagMap.set(textHash, set);
    }
    set.add(el.tagName.toLowerCase());
  });

  const tagBindings: TagBindingFingerprint[] = [...tagMap.entries()]
    .map(([textHash, tags]) => ({
      textHash,
      tags: [...tags].sort(asciiOrder),
    }))
    .sort((a, b) => asciiOrder(a.textHash, b.textHash));

  return { tables, tagBindings };
}

/** Extracts zero-PII unique text->X-coordinate anchors from PDF items. */
function fingerprintPdf(items: readonly PdfItem[], salt: string): PdfAnchorFingerprint[] {
  const uniqueX = new Map<string, number | null>();
  for (const item of items) {
    const text = normalizeText(item.str);
    if (text.length < MIN_PDF_ANCHOR_LEN) continue;
    const hash = saltedHash(salt, 'pdf', text);
    if (uniqueX.has(hash)) {
      uniqueX.set(hash, null);
    } else {
      uniqueX.set(hash, item.x);
    }
  }
  const anchors: PdfAnchorFingerprint[] = [];
  for (const [textHash, x] of uniqueX.entries()) {
    if (x !== null) {
      anchors.push({ textHash, x });
    }
  }
  anchors.sort((a, b) => asciiOrder(a.textHash, b.textHash));
  return anchors;
}

/**
 * Builds a compact, zero-PII structural fingerprint from a verified good roster read.
 * Personal names, raw table cells, and raw PDF text are never persisted—only salted SHA-256
 * hashes and layout geometry.
 */
export function buildRosterFingerprint(input: BuildFingerprintInput): RosterFingerprint {
  const salt = input.salt ?? randomBytes(16).toString('hex');
  const holderHashSet = new Set<string>();
  const assignmentHashSet = new Set<string>();
  const seatCounts: Record<string, number> = {};

  for (const row of input.rows) {
    const unitKey = `${normalizeText(row.unit.name).toLowerCase()}|${(row.unit.county ?? '').toLowerCase()}`;
    const officeKey = normalizeText(row.officeTitle ?? row.bodyName ?? '').toLowerCase();
    const placeOfficeKey = `${unitKey}|${officeKey}`;
    if (row.holder !== null) {
      const holderNorm = normalizeHolderKey(row.holder.full);
      holderHashSet.add(saltedHash(salt, 'holder', holderNorm));
      assignmentHashSet.add(saltedHash(salt, 'assignment', `${placeOfficeKey}|${holderNorm}`));
      seatCounts[placeOfficeKey] = (seatCounts[placeOfficeKey] ?? 0) + 1;
    }
  }

  const htmlParts =
    input.html !== undefined ? fingerprintHtml(input.html, salt) : { tables: [], tagBindings: [] };
  const pdfAnchors = input.pdfItems !== undefined ? fingerprintPdf(input.pdfItems, salt) : [];

  return {
    version: 1,
    directory: input.directory,
    url: input.url,
    readOn: input.readOn,
    editionDate: input.editionDate ?? null,
    byteLength:
      input.byteLength ?? (input.html !== undefined ? Buffer.byteLength(input.html) : null),
    salt,
    rowCount: input.rows.length,
    holderHashes: [...holderHashSet].sort(asciiOrder),
    assignmentHashes: [...assignmentHashSet].sort(asciiOrder),
    seatCountsByPlaceOffice: seatCounts,
    tables: htmlParts.tables,
    tagBindings: htmlParts.tagBindings,
    pdfAnchors,
  };
}

/** Collects salted candidate holder hashes from normalized text spans and word n-grams. */
function collectCandidateHolderHashes(
  texts: readonly string[],
  salt: string,
  targetHashes: ReadonlySet<string>,
): Set<string> {
  const matched = new Set<string>();
  const check = (candidate: string): void => {
    const norm = candidate.toLowerCase();
    if (norm === '') return;
    const digest = saltedHash(salt, 'holder', norm);
    if (targetHashes.has(digest)) {
      matched.add(digest);
    }
  };

  for (const raw of texts) {
    const normalized = normalizeText(raw);
    if (normalized === '') continue;
    check(normalized);
    const tokens = normalized.split(' ');
    const maxWindow = Math.min(MAX_NAME_NGRAM, tokens.length);
    for (let start = 0; start < tokens.length; start += 1) {
      for (let len = 2; len <= maxWindow && start + len <= tokens.length; len += 1) {
        const phrase = tokens
          .slice(start, start + len)
          .join(' ')
          .replace(/^[,;:()[\]\s-]+|[,;:()[\]\s-]+$/gu, '');
        if (phrase !== '') check(phrase);
      }
    }
  }
  return matched;
}

/**
 * Computes the fraction of prior salted holder hashes still present in a new HTML document,
 * PDF item stream, or explicit candidate holder list.
 */
export function computeHolderOverlap(
  fingerprint: RosterFingerprint,
  current: {
    readonly html?: string;
    readonly pdfItems?: readonly PdfItem[];
    readonly holderNames?: readonly string[];
  },
): OverlapCheckResult {
  const total = fingerprint.holderHashes.length;
  if (total === 0) {
    return { overlap: 0, matched: 0, total: 0, allowed: false };
  }

  const target = new Set(fingerprint.holderHashes);
  const texts: string[] = [];

  if (current.holderNames !== undefined) {
    for (const name of current.holderNames) {
      texts.push(name);
    }
  }

  if (current.html !== undefined) {
    const $ = load(current.html);
    $(SCAN_ELEMENTS).each((_, el) => {
      if ($(el).children().length <= 1) {
        const text = normalizeText($(el).text());
        if (text !== '') texts.push(text);
      }
    });
  }

  if (current.pdfItems !== undefined) {
    // Include individual items and same-line joined runs so multi-token names match cleanly.
    const byLine = new Map<number, PdfItem[]>();
    for (const item of current.pdfItems) {
      const text = normalizeText(item.str);
      if (text !== '') texts.push(text);
      const bucket = Math.round(item.y / 3) * 3;
      const line = byLine.get(bucket);
      if (line === undefined) byLine.set(bucket, [item]);
      else line.push(item);
    }
    for (const line of byLine.values()) {
      line.sort((a, b) => a.x - b.x);
      texts.push(line.map((item) => item.str).join(' '));
    }
  }

  const matchedSet = collectCandidateHolderHashes(texts, fingerprint.salt, target);
  const matched = matchedSet.size;
  const overlap = matched / total;
  return {
    overlap,
    matched,
    total,
    allowed: overlap >= MIN_HOLDER_OVERLAP,
  };
}

/** Computes Jaccard similarity |A ∩ B| / |A ∪ B| between two hash sets. */
function jaccardSimilarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/** Builds per-column sets of salted cell hashes from a stored table fingerprint. */
function fingerprintColumnSets(table: TableFingerprint): Set<string>[] {
  const cols: Set<string>[] = Array.from({ length: table.columnCount }, () => new Set<string>());
  for (const cell of table.cells) {
    const set = cols[cell.col];
    if (set !== undefined) set.add(cell.hash);
  }
  return cols;
}

/**
 * Restores drifted HTML tables (dropped inserted columns and restored original column order via
 * Jaccard similarity >= 0.5) and drifted tag renames (e.g. `h3->h4`, `b->strong`) using only the
 * zero-PII `RosterFingerprint`. Refuses to mutate when holder overlap is below 50%.
 */
export function straightenHtml(
  fingerprint: RosterFingerprint,
  newHtml: string,
  opts: { readonly currentHolderNames?: readonly string[] } = {},
): HtmlStraightenResult {
  const overlap = computeHolderOverlap(fingerprint, {
    html: newHtml,
    ...(opts.currentHolderNames !== undefined ? { holderNames: opts.currentHolderNames } : {}),
  });

  if (overlap.total === 0) {
    return {
      applied: false,
      refusedReason: 'no_prior_holders',
      overlap,
      html: newHtml,
      log: [],
    };
  }
  if (!overlap.allowed) {
    return {
      applied: false,
      refusedReason: 'insufficient_holder_overlap',
      overlap,
      html: newHtml,
      log: [],
    };
  }

  const $ = load(newHtml);
  const log: string[] = [];
  const tableByIndex = new Map<number, TableFingerprint>(
    fingerprint.tables.map((table) => [table.tableIndex, table]),
  );

  // 1. HTML table column realignment (drop inserted extra columns & restore original column positions).
  $('table').each((tableIndex, tableEl) => {
    const prior = tableByIndex.get(tableIndex);
    if (prior === undefined || $(tableEl).find('table').length > 0) return;

    const oldCols = fingerprintColumnSets(prior);
    const newCols: Set<string>[] = [];
    $(tableEl)
      .find('tr')
      .each((_, tr) => {
        $(tr)
          .children('td,th')
          .each((colIndex, cellEl) => {
            const text = normalizeText($(cellEl).text());
            let set = newCols[colIndex];
            if (set === undefined) {
              set = new Set<string>();
              newCols[colIndex] = set;
            }
            if (text !== '') {
              set.add(saltedHash(fingerprint.salt, 'cell', text));
            }
          });
      });

    if (oldCols.length === 0 || newCols.length < oldCols.length) return;

    const mapping = oldCols.map((oldSet) => {
      if (oldSet.size === 0) return -1;
      let bestIndex = -1;
      let bestScore = 0;
      newCols.forEach((newSet, j) => {
        const score = jaccardSimilarity(oldSet, newSet);
        if (score > bestScore) {
          bestScore = score;
          bestIndex = j;
        }
      });
      return bestScore >= MIN_COLUMN_JACCARD ? bestIndex : -1;
    });

    const missingOldColumn = mapping.some((mapped, i) => {
      const oldSet = oldCols[i];
      return mapped < 0 && oldSet !== undefined && oldSet.size > 0;
    });
    const matchedTargets = mapping.filter((m) => m >= 0);
    const hasDuplicateTarget = new Set(matchedTargets).size !== matchedTargets.length;
    if (missingOldColumn || hasDuplicateTarget) return;

    const isIdentity =
      newCols.length === oldCols.length && mapping.every((mapped, i) => mapped === i);
    if (isIdentity) return;

    const orderChanged = matchedTargets.some(
      (target, idx) => idx > 0 && target < (matchedTargets[idx - 1] ?? -1),
    );

    if (!orderChanged && newCols.length > oldCols.length) {
      const keep = new Set(matchedTargets);
      const extra = newCols.map((_, j) => j).filter((j) => !keep.has(j));
      const spare = extra.slice(0, newCols.length - oldCols.length);
      const firstSpare = spare[0];
      if (firstSpare === undefined) return;
      log.push('col');
      $(tableEl)
        .find('tr')
        .each((_, tr) => {
          const cells = $(tr).children('td,th').toArray();
          const okRow = cells.length === newCols.length || cells.length > firstSpare;
          if (!okRow) return;
          for (const j of [...spare].reverse()) {
            if (j === newCols.length - 1 && cells.length < newCols.length) {
              const lastCell = cells.at(-1);
              if (lastCell !== undefined) $(lastCell).remove();
            } else {
              const cell = cells[j];
              if (cell !== undefined) $(cell).remove();
            }
          }
        });
    } else {
      // Reorder columns (and drop any extra inserted columns simultaneously).
      const maxMapped = Math.max(...matchedTargets);
      log.push('col');
      $(tableEl)
        .find('tr')
        .each((_, tr) => {
          const cells = $(tr).children('td,th').toArray();
          if (cells.length <= maxMapped) return;
          const ordered: typeof cells = [];
          for (const target of mapping) {
            if (target >= 0) {
              const cell = cells[target];
              if (cell !== undefined) {
                ordered.push(cell);
              }
            }
          }
          // Detach all existing cells and re-append only the aligned columns in original order.
          for (const cell of cells) {
            $(cell).remove();
          }
          for (const cell of ordered) {
            $(tr).append(cell);
          }
        });
    }
  });

  // 2. Tag-rename restoration via salted text-hash voting (e.g. h4->h3, b->strong).
  const oldTagMap = new Map<string, Set<string>>(
    fingerprint.tagBindings.map((entry) => [entry.textHash, new Set(entry.tags)]),
  );
  const newTagMap = new Map<string, Set<string>>();
  $(VOTED_TAGS).each((_, el) => {
    const text = normalizeText($(el).text());
    if (text.length < MIN_TAG_TEXT_LEN || text.length > MAX_TAG_TEXT_LEN) return;
    if ($(el).children().length > 1) return;
    const textHash = saltedHash(fingerprint.salt, 'tag', text);
    let set = newTagMap.get(textHash);
    if (set === undefined) {
      set = new Set<string>();
      newTagMap.set(textHash, set);
    }
    set.add(el.tagName.toLowerCase());
  });

  const votes: Record<string, Record<string, number>> = {};
  for (const [textHash, newTags] of newTagMap.entries()) {
    const oldTags = oldTagMap.get(textHash);
    if (oldTags === undefined) continue;
    for (const currentTag of newTags) {
      let bucket = votes[currentTag];
      if (bucket === undefined) {
        bucket = {};
        votes[currentTag] = bucket;
      }
      if (oldTags.has(currentTag)) {
        bucket[currentTag] = (bucket[currentTag] ?? 0) + 1;
      } else {
        for (const priorTag of oldTags) {
          if (!newTags.has(priorTag)) {
            bucket[priorTag] = (bucket[priorTag] ?? 0) + 1;
          }
        }
      }
    }
  }

  const renames: [string, string][] = [];
  for (const [fromTag, targetCounts] of Object.entries(votes)) {
    const ranked = Object.entries(targetCounts).sort((a, b) => b[1] - a[1]);
    const top = ranked[0];
    if (top === undefined) continue;
    const [toTag, topCount] = top;
    const sameCount = targetCounts[fromTag] ?? 0;
    if (toTag !== fromTag && topCount > sameCount) {
      renames.push([fromTag, toTag]);
    }
  }

  if (renames.length > 0) {
    log.push(`tag ${renames.map(([fromTag, toTag]) => `${fromTag}>${toTag}`).join(',')}`);
    // Snapshot elements before mutating tags so chained renames (e.g. h4->h3, h3->h2) do not collide.
    const planned = renames.map(([fromTag, toTag]) => ({
      elements: $(fromTag).toArray(),
      toTag,
    }));
    for (const { elements, toTag } of planned) {
      for (const el of elements) {
        if ('tagName' in el && 'name' in el) {
          el.tagName = toTag;
          el.name = toTag;
        }
      }
    }
  }

  return {
    applied: log.length > 0,
    refusedReason: null,
    overlap,
    html: log.length > 0 ? $.html() : newHtml,
    log,
  };
}

/**
 * Computes the modal horizontal X-offset (in half-point increments) between a prior PDF
 * fingerprint and a new page's items. Returns `offsetX = 0` unless at least 5 anchors match
 * with strictly more than 60% modal agreement.
 */
export function computePdfXOffset(
  fingerprint: RosterFingerprint,
  newItems: readonly PdfItem[],
): {
  readonly offsetX: number;
  readonly matchedAnchors: number;
  readonly modalAgreement: number;
} {
  const anchorMap = new Map<string, number>(
    fingerprint.pdfAnchors.map((anchor) => [anchor.textHash, anchor.x]),
  );
  const deltaVotes = new Map<number, number>();
  let matchedAnchors = 0;

  for (const item of newItems) {
    const text = normalizeText(item.str);
    if (text.length < MIN_PDF_ANCHOR_LEN) continue;
    const oldX = anchorMap.get(saltedHash(fingerprint.salt, 'pdf', text));
    if (oldX === undefined) continue;
    const delta = Math.round((item.x - oldX) * 2) / 2;
    deltaVotes.set(delta, (deltaVotes.get(delta) ?? 0) + 1);
    matchedAnchors += 1;
  }

  let bestDelta = 0;
  let bestCount = 0;
  for (const [delta, count] of deltaVotes.entries()) {
    if (count > bestCount) {
      bestDelta = delta;
      bestCount = count;
    }
  }

  const modalAgreement = matchedAnchors > 0 ? bestCount / matchedAnchors : 0;
  const accepted = matchedAnchors >= MIN_PDF_ANCHORS && modalAgreement > MIN_PDF_MODAL_AGREEMENT;

  return {
    offsetX: accepted ? bestDelta : 0,
    matchedAnchors,
    modalAgreement,
  };
}

/**
 * Shifts a PDF's items back by the detected modal horizontal X-offset when the >=50% holder
 * overlap gate passes and >=5 anchors agree with >60% modal agreement.
 */
export function straightenPdfItems(
  fingerprint: RosterFingerprint,
  newItems: readonly PdfItem[],
  opts: { readonly currentHolderNames?: readonly string[] } = {},
): PdfStraightenResult {
  const overlap = computeHolderOverlap(fingerprint, {
    pdfItems: newItems,
    ...(opts.currentHolderNames !== undefined ? { holderNames: opts.currentHolderNames } : {}),
  });

  if (overlap.total === 0) {
    return {
      applied: false,
      refusedReason: 'no_prior_holders',
      overlap,
      offsetX: 0,
      matchedAnchors: 0,
      modalAgreement: 0,
      items: newItems,
    };
  }
  if (!overlap.allowed) {
    return {
      applied: false,
      refusedReason: 'insufficient_holder_overlap',
      overlap,
      offsetX: 0,
      matchedAnchors: 0,
      modalAgreement: 0,
      items: newItems,
    };
  }

  const { offsetX, matchedAnchors, modalAgreement } = computePdfXOffset(fingerprint, newItems);
  if (offsetX === 0) {
    return {
      applied: false,
      refusedReason: null,
      overlap,
      offsetX: 0,
      matchedAnchors,
      modalAgreement,
      items: newItems,
    };
  }

  const shifted = newItems.map((item) => ({
    ...item,
    x: item.x - offsetX,
  }));

  return {
    applied: true,
    refusedReason: null,
    overlap,
    offsetX,
    matchedAnchors,
    modalAgreement,
    items: shifted,
  };
}

// ---------------------------------------------------------------------------
// Four Universal Pre-Publish Read Guards
// ---------------------------------------------------------------------------

/** Whole-word office, title, and placeholder terms that must never be parsed as a person's name. */
const OFFICE_WORD_SET: ReadonlySet<string> = new Set([
  'acting',
  'alderman',
  'alderperson',
  'assessor',
  'attorney',
  'auditor',
  'board',
  'borough',
  'chair',
  'chairman',
  'chairperson',
  'chairwoman',
  'city',
  'clerk',
  'collector',
  'commissioner',
  'committee',
  'comptroller',
  'constable',
  'controller',
  'coroner',
  'council',
  'councilman',
  'councilmember',
  'councilperson',
  'councilwoman',
  'county',
  'director',
  'district',
  'engineer',
  'fiscal',
  'interim',
  'judge',
  'justice',
  'magistrate',
  'mayor',
  'member',
  'municipal',
  'officer',
  'position',
  'precinct',
  'president',
  'prosecutor',
  'recorder',
  'register',
  'school',
  'seat',
  'secretary',
  'selectman',
  'selectperson',
  'selectwoman',
  'sheriff',
  'solicitor',
  'superintendent',
  'supervisor',
  'surrogate',
  'surveyor',
  'tbd',
  'town',
  'township',
  'treasurer',
  'trustee',
  'unfilled',
  'vacancy',
  'vacant',
  'vice',
  'village',
  'ward',
]);

/**
 * Real surnames that happen to match an office word: permitted strictly in the surname slot
 * when no non-surname token is an office word (e.g. "Mary Ward", "Thomas Judge", "Morgan Officer").
 */
const ALLOWED_SURNAME_WORDS: ReadonlySet<string> = new Set([
  'alderman',
  'constable',
  'judge',
  'justice',
  'officer',
  'ward',
]);

/**
 * Real first names that happen to match an office word: permitted in the first-name slot when
 * followed by a real surname and no other office/non-person word (e.g. "Ward Bennett", "Justice Parker").
 */
const ALLOWED_FIRST_NAME_WORDS: ReadonlySet<string> = new Set(['justice', 'ward']);

/**
 * Unified page, navigation, menu, placeholder, and desk/department words shared across all
 * readers. A candidate string whose non-suffix tokens are ALL in `PAGE_WORD_SET` or
 * `OFFICE_WORD_SET` is rejected as a non-person phrase, while real people who carry one of these
 * words alongside a genuine name (e.g. "Sarah Parks", "Ward Bennett", "Morgan Officer") pass.
 */
export const PAGE_WORD_SET: ReadonlySet<string> = new Set([
  'about',
  'above',
  'accessibility',
  'address',
  'administration',
  'administrative',
  'administrator',
  'adult',
  'advocacy',
  'affairs',
  'agenda',
  'agendas',
  'aging',
  'airport',
  'alert',
  'alerts',
  'all',
  'ambulance',
  'and',
  'animal',
  'announced',
  'annual',
  'application',
  'apply',
  'appointed',
  'appraiser',
  'archive',
  'archives',
  'as',
  'asked',
  'assessment',
  'assignments',
  'assistance',
  'at',
  'audits',
  'available',
  'ballot',
  'be',
  'behavioral',
  'bids',
  'bio',
  'biography',
  'birth',
  'brochure',
  'budget',
  'building',
  'buildings',
  'bureau',
  'business',
  'businesses',
  'by',
  'calendar',
  'candidate',
  'care',
  'career',
  'careers',
  'carolina',
  'center',
  'certificate',
  'certificates',
  'chart',
  'child',
  'children',
  'circuit',
  'citizen',
  'citizens',
  'civic',
  'civil',
  'claim',
  'click',
  'closures',
  'code',
  'commission',
  'commissioners',
  'committees',
  'communication',
  'communications',
  'community',
  'connect',
  'conservation',
  'constituent',
  'contact',
  'content',
  'control',
  'cooperative',
  'coordinator',
  'copyright',
  'correction',
  'corrections',
  'counsel',
  'court',
  'courthouse',
  'courts',
  'crime',
  'current',
  'currently',
  'daily',
  'death',
  'deeds',
  'defender',
  'delinquent',
  'democratic',
  'department',
  'departments',
  'deputy',
  'designated',
  'details',
  'determined',
  'development',
  'directions',
  'directory',
  'disclaimer',
  'dispatch',
  'districts',
  'division',
  'divisions',
  'document',
  'documents',
  'dog',
  'domestic',
  'download',
  'drug',
  'duty',
  'east',
  'economic',
  'eighth',
  'elected',
  'election',
  'elections',
  'email',
  'emergency',
  'employee',
  'employees',
  'employment',
  'ends',
  'enforcement',
  'environmental',
  'estate',
  'event',
  'events',
  'examiner',
  'executive',
  'expires',
  'extension',
  'facebook',
  'facilities',
  'facts',
  'family',
  'faq',
  'faqs',
  'fax',
  'fifth',
  'file',
  'filed',
  'files',
  'finance',
  'financial',
  'fire',
  'first',
  'follow',
  'for',
  'foreclosure',
  'form',
  'former',
  'forms',
  'fourth',
  'frequently',
  'full',
  'gallery',
  'general',
  'get',
  'goals',
  'governing',
  'government',
  'governor',
  'hall',
  'handbook',
  'heads',
  'health',
  'help',
  'helpful',
  'here',
  'historical',
  'history',
  'holiday',
  'holidays',
  'home',
  'homepage',
  'hours',
  'housing',
  'human',
  'if',
  'in',
  'index',
  'information',
  'initiative',
  'initiatives',
  'inspector',
  'interest',
  'investigator',
  'jersey',
  'job',
  'jobs',
  'judges',
  'judicial',
  'jury',
  'juvenile',
  'know',
  'land',
  'landfill',
  'language',
  'large',
  'latest',
  'law',
  'learn',
  'legal',
  'legislator',
  'library',
  'license',
  'licenses',
  'licensing',
  'link',
  'links',
  'list',
  'live',
  'local',
  'location',
  'locations',
  'login',
  'lookup',
  'mail',
  'main',
  'maintenance',
  'management',
  'manager',
  'manual',
  'map',
  'maps',
  'marriage',
  'measures',
  'media',
  'medical',
  'meet',
  'meeting',
  'meetings',
  'members',
  'memorial',
  'mental',
  'menu',
  'minutes',
  'mission',
  'mobile',
  'monthly',
  'more',
  'motor',
  'museum',
  'navigation',
  'new',
  'news',
  'newsletter',
  'newspaper',
  'newspapers',
  'next',
  'no',
  'non',
  'north',
  'not',
  'notice',
  'notices',
  'noxious',
  'of',
  'office',
  'offices',
  'official',
  'officials',
  'one',
  'online',
  'open',
  'opportunities',
  'ordinance',
  'ordinances',
  'other',
  'our',
  'overview',
  'page',
  'parking',
  'parks',
  'partisan',
  'party',
  'passport',
  'past',
  'pay',
  'payment',
  'payments',
  'permit',
  'permits',
  'phone',
  'photo',
  'photos',
  'places',
  'plan',
  'planning',
  'points',
  'police',
  'policy',
  'polling',
  'portal',
  'post',
  'powered',
  'press',
  'prev',
  'previous',
  'print',
  'privacy',
  'probate',
  'probation',
  'procedure',
  'procedures',
  'process',
  'procurement',
  'profile',
  'program',
  'programs',
  'project',
  'projects',
  'property',
  'proposals',
  'public',
  'purchasing',
  'questions',
  'quick',
  'read',
  'real',
  'record',
  'records',
  'recreation',
  'recycling',
  'redemption',
  'registrar',
  'registration',
  'related',
  'relations',
  'releases',
  'report',
  'reports',
  'represent',
  'representative',
  'representing',
  'represents',
  'republican',
  'request',
  'requests',
  'rescue',
  'reserved',
  'resident',
  'residents',
  'resolution',
  'resolutions',
  'resources',
  'results',
  'right',
  'rights',
  'road',
  'room',
  'safety',
  'sale',
  'sales',
  'same',
  'sample',
  'sanitation',
  'scam',
  'schedule',
  'seal',
  'search',
  'second',
  'section',
  'security',
  'select',
  'senator',
  'send',
  'senior',
  'service',
  'services',
  'serving',
  'settlement',
  'seventh',
  'sewer',
  'share',
  'shelter',
  'site',
  'sitemap',
  'sixth',
  'size',
  'skip',
  'social',
  'society',
  'soil',
  'solid',
  'south',
  'special',
  'staff',
  'state',
  'statement',
  'states',
  'statistics',
  'statute',
  'statutes',
  'strategic',
  'street',
  'submit',
  'subscribe',
  'summary',
  'superior',
  'support',
  'switch',
  'system',
  'table',
  'tax',
  'taxes',
  'team',
  'technology',
  'telephone',
  'term',
  'terms',
  'text',
  'the',
  'third',
  'three',
  'title',
  'to',
  'topics',
  'tour',
  'transit',
  'translate',
  'transportation',
  'trash',
  'twitter',
  'two',
  'united',
  'upcoming',
  'us',
  'use',
  'utilities',
  'vehicle',
  'vehicles',
  'veteran',
  'veterans',
  'victim',
  'video',
  'videos',
  'view',
  'virtual',
  'vision',
  'visitor',
  'visitors',
  'vital',
  'vote',
  'voter',
  'voters',
  'voting',
  'warning',
  'waste',
  'watch',
  'water',
  'we',
  'weather',
  'web',
  'website',
  'weekly',
  'weights',
  'west',
  'what',
  'where',
  'works',
  'write',
  'york',
  'you',
  'your',
  'youth',
  'zoning',
]);

/**
 * Unambiguous non-person website/navigation/bureaucracy tokens that never appear as a real
 * person's name even when paired with a county or place name (e.g. "Susquehanna Juvenile Probation").
 */
const STRONG_NON_PERSON_WORDS: ReadonlySet<string> = new Set([
  'about',
  'absence',
  'academic',
  'academy',
  'access',
  'accessibility',
  'accident',
  'administration',
  'administrative',
  'adult',
  'advocacy',
  'agendas',
  'agreements',
  'alternate',
  'alumni',
  'ambulance',
  'announced',
  'annual',
  'anonymous',
  'application',
  'archived',
  'asbestos',
  'assignments',
  'assistance',
  'association',
  'athletics',
  'audit',
  'availability',
  'ballots',
  'bargaining',
  'behavioral',
  'biography',
  'brochure',
  'budget',
  'bullying',
  'calendar',
  'candidate',
  'capital',
  'career',
  'catalog',
  'central',
  'certificates',
  'childhood',
  'claim',
  'classified',
  'clinic',
  'closures',
  'club',
  'collective',
  'comment',
  'comments',
  'committees',
  'communications',
  'community',
  'comparisons',
  'competency',
  'connect',
  'connected',
  'conservation',
  'constituent',
  'content',
  'cooperative',
  'copyright',
  'corrections',
  'counseling',
  'courthouse',
  'curriculum',
  'dates',
  'deliberative',
  'delinquent',
  'departments',
  'descriptions',
  'design',
  'designated',
  'desk',
  'determined',
  'development',
  'digital',
  'directories',
  'directory',
  'disclaimer',
  'discrimination',
  'dispatch',
  'documents',
  'download',
  'dual',
  'education',
  'educational',
  'election',
  'elections',
  'electronic',
  'elementary',
  'email',
  'embedded',
  'employee',
  'employment',
  'enforcement',
  'enrollment',
  'enter',
  'environmental',
  'evaluation',
  'event',
  'events',
  'executive',
  'expand',
  'expires',
  'extended',
  'extension',
  'facebook',
  'facilities',
  'families',
  'family',
  'faq',
  'faqs',
  'financial',
  'find',
  'fingerprinting',
  'flexible',
  'flyer',
  'food',
  'foreclosure',
  'form',
  'forms',
  'frequent',
  'funding',
  'gallery',
  'governance',
  'groups',
  'guide',
  'guidelines',
  'guides',
  'handbook',
  'handbooks',
  'harassment',
  'header',
  'help',
  'helpdesk',
  'helping',
  'homepage',
  'homework',
  'impact',
  'improvements',
  'incident',
  'ineligible',
  'info',
  'information',
  'initiative',
  'inspector',
  'instructional',
  'insurance',
  'integration',
  'join',
  'juvenile',
  'landfill',
  'leadership',
  'learning',
  'library',
  'licenses',
  'loading',
  'login',
  'logins',
  'lookup',
  'maintenance',
  'management',
  'meal',
  'media',
  'meeting',
  'meetings',
  'members',
  'membership',
  'memorial',
  'mentoring',
  'menu',
  'middle',
  'minutes',
  'modification',
  'monthly',
  'multilingual',
  'navigate',
  'navigation',
  'negotiations',
  'news',
  'newsletter',
  'newspapers',
  'notice',
  'notices',
  'office',
  'offices',
  'open',
  'openings',
  'opportunities',
  'options',
  'ordinances',
  'original',
  'packet',
  'parking',
  'parties',
  'pathways',
  'paving',
  'payments',
  'pdf',
  'permits',
  'personnel',
  'petitions',
  'plan',
  'planning',
  'plans',
  'policies',
  'policy',
  'political',
  'popular',
  'portal',
  'posting',
  'postings',
  'potential',
  'preparation',
  'preschool',
  'prevention',
  'probation',
  'procedures',
  'procurement',
  'professional',
  'proficiency',
  'program',
  'programs',
  'project',
  'property',
  'proposed',
  'pupil',
  'purchasing',
  'questions',
  'received',
  'recordings',
  'recreation',
  'recycling',
  'redemption',
  'reference',
  'regional',
  'registrar',
  'registration',
  'releases',
  'remote',
  'renovation',
  'report',
  'reporting',
  'reports',
  'representative',
  'representatives',
  'required',
  'requirements',
  'residency',
  'resource',
  'resources',
  'safety',
  'sanitation',
  'scam',
  'secondary',
  'select',
  'services',
  'serving',
  'sheet',
  'site',
  'sitemap',
  'social',
  'something',
  'special',
  'specialized',
  'standards',
  'statements',
  'statistical',
  'statistics',
  'status',
  'strategic',
  'students',
  'subscribe',
  'substance',
  'support',
  'systems',
  'teacher',
  'team',
  'technology',
  'title',
  'together',
  'tools',
  'trainings',
  'translate',
  'translation',
  'transparency',
  'transportation',
  'turnout',
  'twitter',
  'unclaimed',
  'update',
  'utilities',
  'veterans',
  'view',
  'violation',
  'visual',
  'volunteer',
  'voted',
  'voter',
  'warrant',
  'website',
  'wellness',
  'workplace',
  'youtube',
  'zoning',
]);

/**
 * Menu/navigation words that also occur as real family names: rejected anywhere EXCEPT the final
 * surname slot (after stripping generational suffixes like Jr./Sr./III).
 */
const NON_PERSON_EXCEPT_SURNAME_WORDS: ReadonlySet<string> = new Set([
  'arts',
  'breach',
  'chamber',
  'channel',
  'close',
  'current',
  'data',
  'files',
  'joint',
  'level',
  'links',
  'meals',
  'nurse',
  'plaza',
  'public',
  'quick',
  'rail',
  'roof',
  'schools',
  'search',
  'service',
  'session',
  'space',
  'stay',
  'student',
]);

/**
 * Leading menu/question/action words that never begin a real person's name (e.g. "Our Mission",
 * "How To Apply", "Load More").
 */
const LEADING_MENU_WORDS: ReadonlySet<string> = new Set([
  'how',
  'load',
  'our',
  'what',
  'where',
  'who',
  'why',
]);

const SUFFIX_TOKENS: ReadonlySet<string> = new Set([
  'jr',
  'junior',
  'sr',
  'senior',
  'ii',
  'iii',
  'iv',
  'v',
  'vi',
]);

/**
 * Trailing office/role suffix appended after a person's full name in local directories
 * (e.g. "Jane Doe Chairperson", "John Smith Vice Chairperson", "Alice Brown, Chair").
 */
const TRAILING_ROLE_RE =
  /(?:(?:\s*[,–—-]\s*|\s*\(\s*|\s+)(?:(?:vice|deputy|assistant|acting|interim|co[\s-]?)\s+)?(?:chair(?:person|man|woman)?|president(?:\s+pro\s+tem(?:pore)?)?|mayor(?:\s+pro\s+tem(?:pore)?)?|secretary\s*[/&-]\s*treasurer|clerk\s*[/&-]\s*treasurer|secretary|treasurer|clerk|commissioner|council\s*member|councilmember|councilperson|councilman|councilwoman|trustee|supervisor|alder(?:man|woman|person)|select(?:man|woman|person)|member|alternate|pro\s+tem(?:pore)?)\s*\)?)+$/iu;

const LEADING_EMAIL_PREFIX_RE = /^email(?:\s*[:–—-]\s*|\s+)/iu;

/**
 * Strips a leading `"Email"` link prefix glued onto a real person's name (e.g. `"Email Jane Doe"`
 * from a contact button) when at least two non-suffix name tokens remain. Leaves phrases like
 * `"Email Us"` or `"Email Address"` intact so the name guard rejects them.
 */
export function stripLeadingEmailPrefix(fullName: string): string {
  const normalized = normalizeText(fullName);
  if (normalized === '') return normalized;
  const match = LEADING_EMAIL_PREFIX_RE.exec(normalized);
  if (match === null) return normalized;
  const rest = normalizeText(normalized.slice(match[0].length));
  const restTokens = nameTokens(rest);
  let end = restTokens.length - 1;
  while (end > 0 && SUFFIX_TOKENS.has(restTokens[end] ?? '')) {
    end -= 1;
  }
  return end >= 1 ? rest : normalized;
}

/**
 * Strips a trailing office or board role suffix from a holder string (such as `"Chairperson"` or
 * `"Vice Chairperson"`) when a valid multi-token person name remains. Leaves pure role labels
 * (e.g. `"Vice Chair"`, `"County Clerk"`) and leading titles (e.g. `"Judge Mary Smith"`) untouched.
 */
export function stripTrailingOfficeRole(fullName: string): {
  readonly name: string;
  readonly role: string | null;
} {
  const normalized = normalizeText(fullName);
  if (normalized === '') return { name: normalized, role: null };
  const match = TRAILING_ROLE_RE.exec(normalized);
  if (match === null || match.index === 0) {
    return { name: normalized, role: null };
  }
  const candidate = normalizeText(normalized.slice(0, match.index).replace(/[\s,;–—-]+$/u, ''));
  const candidateTokens = nameTokens(candidate);
  // Require at least two non-suffix tokens (first + last) and no embedded office word in the
  // remaining person name so pure role strings like "County Clerk" or "Vice Chair" are never kept.
  let end = candidateTokens.length - 1;
  while (end > 0 && SUFFIX_TOKENS.has(candidateTokens[end] ?? '')) {
    end -= 1;
  }
  if (end < 1) {
    return { name: normalized, role: null };
  }
  for (let i = 0; i <= end; i += 1) {
    const token = candidateTokens[i];
    if (token === undefined || !OFFICE_WORD_SET.has(token)) continue;
    if (i === end && ALLOWED_SURNAME_WORDS.has(token)) continue;
    return { name: normalized, role: null };
  }
  const role = normalizeText(match[0].replace(/^[\s,;–—(-]+|[\s)]+$/gu, ''));
  return { name: candidate, role: role !== '' ? role : null };
}

/** Escapes a literal string for use inside a regular expression. */
function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** True when `needle` appears in `haystack` as a whole word (case-insensitive). */
function containsWholePhrase(haystack: string, needle: string): boolean {
  const clean = normalizeText(needle);
  if (clean === '') return false;
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(clean)}(?![\\p{L}\\p{N}])`, 'iu');
  return pattern.test(haystack);
}

/** Normalizes a hostname for comparison (lowercase, strips optional leading `www.`). */
function normalizeHost(host: string): string {
  return host
    .trim()
    .toLowerCase()
    .replace(/^www\./u, '');
}

/** Extracts the normalized hostname from a URL string, or null if invalid. */
function urlHost(rawUrl: string): string | null {
  try {
    return normalizeHost(new URL(rawUrl).hostname);
  } catch {
    return null;
  }
}

/** Tokenizes a holder name into lowercase alphabetic/alphanumeric word tokens. */
function nameTokens(fullName: string): string[] {
  return normalizeText(fullName)
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token !== '');
}

/**
 * Guard 3 helper: returns the offending office or page/menu word if a holder name embeds a title,
 * office word, or non-person navigation/desk phrase, while permitting:
 * - genuine surnames (`Ward`, `Judge`, `Justice`, `Officer`, `Alderman`, `Constable`) in the
 *   surname slot (including `Ward` inside a double/hyphenated surname);
 * - `Ward` and `Justice` in the first-name slot when followed by a real surname and no other
 *   office/non-person word;
 * - trailing board/office role suffixes (e.g. `"Jane Doe Chairperson"`) when a full person name
 *   remains.
 */
export function findOfficeWordInName(fullName: string, parsedLast?: string | null): string | null {
  const withoutEmail = stripLeadingEmailPrefix(fullName);
  const stripped = stripTrailingOfficeRole(withoutEmail);
  const effectiveName = stripped.role !== null ? stripped.name : withoutEmail;
  const effectiveLast = stripped.role !== null ? undefined : parsedLast;
  const tokens = nameTokens(effectiveName);
  if (tokens.length === 0) return null;

  // Strip trailing generational suffix tokens to locate the surname token cleanly.
  let end = tokens.length - 1;
  while (end > 0 && SUFFIX_TOKENS.has(tokens[end] ?? '')) {
    end -= 1;
  }

  const coreTokens = tokens.slice(0, end + 1);
  if (coreTokens.length === 0) return null;

  // 1. Unified all-page/office-words rule: reject when every token is a page/menu/desk/office word.
  if (coreTokens.every((t) => PAGE_WORD_SET.has(t) || OFFICE_WORD_SET.has(t))) {
    return coreTokens.find((t) => OFFICE_WORD_SET.has(t)) ?? coreTokens[0] ?? null;
  }

  // 2. Leading menu/question/action words never start a person's name.
  const firstToken = coreTokens[0];
  if (firstToken !== undefined && LEADING_MENU_WORDS.has(firstToken)) {
    return firstToken;
  }

  // 3. Unambiguous non-person website/navigation/bureaucracy word anywhere in the name, or a
  //    menu word that is also a real surname appearing outside the final surname slot.
  for (let i = 0; i <= end; i += 1) {
    const token = coreTokens[i];
    if (token === undefined) continue;
    if (STRONG_NON_PERSON_WORDS.has(token)) {
      return token;
    }
    if (i < end && NON_PERSON_EXCEPT_SURNAME_WORDS.has(token)) {
      return token;
    }
  }

  // Identify surname slot tokens (handles both single surnames and double/hyphenated surnames like
  // "Ward-Miller", "Smith-Ward", or parsedLast "Ward Miller").
  const parsedLastTokens =
    effectiveLast !== undefined && effectiveLast !== null ? nameTokens(effectiveLast) : [];
  const lastRawWord = normalizeText(effectiveName)
    .split(/\s+/u)
    .filter((w) => !SUFFIX_TOKENS.has(w.toLowerCase().replace(/\.$/u, '')))
    .at(-1);
  const hyphenLastParts =
    lastRawWord !== undefined && lastRawWord.includes('-') ? nameTokens(lastRawWord) : [];
  const doubleSurnameStartIndex =
    parsedLastTokens.length >= 2 &&
    coreTokens.length >= parsedLastTokens.length &&
    parsedLastTokens.every(
      (pt, idx) => coreTokens[coreTokens.length - parsedLastTokens.length + idx] === pt,
    )
      ? coreTokens.length - parsedLastTokens.length
      : hyphenLastParts.length >= 2 &&
          coreTokens.length >= hyphenLastParts.length &&
          hyphenLastParts.every(
            (pt, idx) => coreTokens[coreTokens.length - hyphenLastParts.length + idx] === pt,
          )
        ? coreTokens.length - hyphenLastParts.length
        : end;

  const surnameToken = parsedLastTokens.at(-1) ?? coreTokens[end] ?? '';

  for (let i = 0; i <= end; i += 1) {
    const token = coreTokens[i];
    if (token === undefined || !OFFICE_WORD_SET.has(token)) continue;

    // Permit allowed surnames in the final surname slot.
    if (i === end && token === surnameToken && ALLOWED_SURNAME_WORDS.has(token)) {
      continue;
    }
    // Permit `Ward` inside a double or hyphenated surname (including space-separated double
    // surnames like "Elena Ward Miller" where `holderName` parses `last` as "Miller") when
    // surrounded by genuine non-office, non-page, non-numeric name tokens.
    if (
      token === 'ward' &&
      ((i >= doubleSurnameStartIndex &&
        doubleSurnameStartIndex < end &&
        coreTokens
          .slice(doubleSurnameStartIndex, end + 1)
          .some(
            (part, offset) => doubleSurnameStartIndex + offset !== i && !OFFICE_WORD_SET.has(part),
          )) ||
        (i >= 1 &&
          i < end &&
          coreTokens.every(
            (part, idx) =>
              idx === i ||
              (!/^\d+$/u.test(part) && !OFFICE_WORD_SET.has(part) && !PAGE_WORD_SET.has(part)),
          )))
    ) {
      continue;
    }
    // Permit `Ward` and `Justice` in the first-name slot when followed by real alphabetic non-office words.
    if (
      i === 0 &&
      ALLOWED_FIRST_NAME_WORDS.has(token) &&
      end >= 1 &&
      coreTokens.slice(1).every((rest) => !/^\d+$/u.test(rest) && !OFFICE_WORD_SET.has(rest))
    ) {
      continue;
    }
    return token;
  }
  return null;
}

/** Normalizes a place identifier for heading-parity checks. */
function normalizePlaceKey(name: string, county: string | null): string {
  const cleanName = normalizeText(name)
    .toLowerCase()
    .replace(/^(?:city|town|village|borough|township|county)\s+of\s+/u, '')
    .replace(/\s+(?:city|town|village|borough|township|county)$/u, '')
    .trim();
  const cleanCounty = county === null ? '' : normalizeText(county).toLowerCase();
  return `${cleanName}|${cleanCounty}`;
}

/**
 * Runs all four universal pre-publish read guards over a roster read:
 * 1. Right-Page Guard (expected jurisdiction/county name or host present in document head / URL).
 * 2. Template Seat-Capacity Guard (no 1-seat office gets 2 holders; no board exceeds template capacity).
 * 3. Office-Word-as-Name Guard (whole-word rejection of titles in names; allows surnames like Ward, Judge).
 * 4. Place-Heading Parity + Zero-PII Guard (`rowCarriesContact`).
 */
export function validateRosterRead(input: RosterGuardInput): RosterGuardResult {
  const violations: RosterGuardViolation[] = [];

  // Guard 1: Right-Page Guard.
  const expectedHosts =
    input.expectedHost === undefined
      ? []
      : (Array.isArray(input.expectedHost) ? input.expectedHost : [input.expectedHost])
          .map(normalizeHost)
          .filter((h) => h !== '');
  const expectedJurisdictions = (input.expectedJurisdictions ?? [])
    .map(normalizeText)
    .filter((j) => j !== '');

  if (expectedHosts.length > 0 || expectedJurisdictions.length > 0) {
    const head = input.documentHead !== undefined ? normalizeText(input.documentHead) : null;
    const actualHost = input.documentUrl !== undefined ? urlHost(input.documentUrl) : null;

    const urlMatchesHost = actualHost !== null && expectedHosts.includes(actualHost);
    const headMatchesHost =
      head !== null && expectedHosts.some((host) => containsWholePhrase(head, host));
    const headMatchesJurisdiction =
      head !== null &&
      expectedJurisdictions.some((jurisdiction) => containsWholePhrase(head, jurisdiction));

    let rightPageOk = true;
    if (expectedJurisdictions.length > 0 && head !== null) {
      rightPageOk = headMatchesJurisdiction || headMatchesHost;
    } else if (expectedHosts.length > 0) {
      rightPageOk = headMatchesHost || urlMatchesHost;
    }

    if (!rightPageOk) {
      violations.push({
        guard: 'right_page',
        message: 'document head/host does not match expected jurisdiction or source host',
      });
    }
  }

  // Guard 2: Template Seat-Capacity Guard.
  const normalizedCapacities = new Map<string, number>();
  if (input.seatCapacities !== undefined) {
    for (const [officeKey, capacity] of Object.entries(input.seatCapacities)) {
      normalizedCapacities.set(normalizeText(officeKey).toLowerCase(), capacity);
    }
  }

  const officeBuckets = new Map<
    string,
    {
      readonly directory: string;
      readonly unitLabel: string;
      readonly officeLabel: string;
      count: number;
      capacity: number | null;
      bookSeats: number | null;
    }
  >();

  input.rows.forEach((row, rowIndex) => {
    // Guard 4b: Zero-PII Guard (`rowCarriesContact`).
    if (rowCarriesContact(row)) {
      violations.push({
        guard: 'contact_pii',
        rowIndex,
        message: `row ${String(rowIndex)} carries contact or personal address data`,
      });
    }

    if (row.holder !== null) {
      const officeLabel = normalizeText(row.officeTitle ?? row.bodyName ?? '');
      // Guard 3: Office-Word-as-Name & Unified Menu/Page-Word Guard.
      const offendingWord = findOfficeWordInName(row.holder.full, row.holder.last);
      if (offendingWord !== null) {
        const stoppedEvent: RosterGuardStoppedRowEvent = {
          word: offendingWord,
          list: row.directory,
          office: officeLabel,
        };
        input.onStoppedRow?.(stoppedEvent);
        violations.push({
          guard: 'office_word_as_name',
          rowIndex,
          word: offendingWord,
          list: row.directory,
          office: officeLabel,
          message: `row ${String(rowIndex)} stopped in ${row.directory} (${officeLabel || 'unknown office'}) on word "${offendingWord}"`,
        });
        return;
      }

      // Guard 2 & over-seat book guard accumulation.
      const officeKey = officeLabel.toLowerCase();
      const resolvedCapacity =
        input.resolveSeatCapacity?.(row) ?? normalizedCapacities.get(officeKey) ?? null;
      const bookSeats =
        resolvedCapacity ?? (row.bodySize !== null && row.bodySize >= 1 ? row.bodySize : null);

      if (
        ((resolvedCapacity !== null && resolvedCapacity >= 1) || bookSeats !== null) &&
        officeKey !== ''
      ) {
        const placeKey = normalizePlaceKey(row.unit.name, row.unit.county);
        const bucketKey = `${row.directory}|${placeKey}|${officeKey}`;
        const existing = officeBuckets.get(bucketKey);
        if (existing === undefined) {
          officeBuckets.set(bucketKey, {
            directory: row.directory,
            unitLabel: row.unit.name,
            officeLabel,
            count: 1,
            capacity: resolvedCapacity !== null && resolvedCapacity >= 1 ? resolvedCapacity : null,
            bookSeats,
          });
        } else {
          existing.count += 1;
          if (existing.capacity === null && resolvedCapacity !== null && resolvedCapacity >= 1) {
            existing.capacity = resolvedCapacity;
          }
          if (existing.bookSeats === null && bookSeats !== null) {
            existing.bookSeats = bookSeats;
          }
        }
      }
    }
  });

  let holdBook = false;
  for (const bucket of officeBuckets.values()) {
    if (bucket.capacity !== null && bucket.count > bucket.capacity) {
      violations.push({
        guard: 'seat_capacity',
        list: bucket.directory,
        office: bucket.officeLabel,
        message: `${bucket.unitLabel} ${bucket.officeLabel} has ${String(bucket.count)} holders for ${String(bucket.capacity)} template seat(s)`,
      });
    }
    if (bucket.bookSeats !== null && bucket.count > bucket.bookSeats * 2) {
      holdBook = true;
      violations.push({
        guard: 'over_seat_book',
        list: bucket.directory,
        office: bucket.officeLabel,
        message: `${bucket.unitLabel} ${bucket.officeLabel} has ${String(bucket.count)} names (> 2x ${String(bucket.bookSeats)} seat(s)); holding book`,
      });
    }
  }

  // Guard 4a: Place-Heading Parity Guard.
  if (input.expectedPlaceHeadings !== undefined) {
    const returnedPlaces = new Set(
      input.rows.map((row) => normalizePlaceKey(row.unit.name, row.unit.county)),
    );
    if (typeof input.expectedPlaceHeadings === 'number') {
      if (returnedPlaces.size !== input.expectedPlaceHeadings) {
        violations.push({
          guard: 'place_heading_parity',
          message: `place heading parity mismatch: expected ${String(input.expectedPlaceHeadings)} places, returned ${String(returnedPlaces.size)}`,
        });
      }
    } else {
      const expectedNormalized = new Set(
        input.expectedPlaceHeadings
          .map((heading) => normalizePlaceKey(heading, null))
          .filter((key) => key !== '|'),
      );
      const returnedByNameOnly = new Set(
        input.rows.map((row) => normalizePlaceKey(row.unit.name, null)),
      );
      if (returnedByNameOnly.size !== expectedNormalized.size) {
        violations.push({
          guard: 'place_heading_parity',
          message: `place heading parity mismatch: expected ${String(expectedNormalized.size)} headings, returned ${String(returnedByNameOnly.size)} places`,
        });
      } else {
        let missing = 0;
        for (const key of expectedNormalized) {
          if (!returnedByNameOnly.has(key)) missing += 1;
        }
        if (missing > 0) {
          violations.push({
            guard: 'place_heading_parity',
            message: `place heading parity mismatch: ${String(missing)} expected heading(s) missing from returned places`,
          });
        }
      }
    }
  }

  return {
    ok: violations.length === 0,
    holdBook,
    violations,
  };
}
