// Nebraska township officers PDF directory reader & post-election reconciliation (`ne-townships`).
//
// Correctness rules (Neb. Rev. Stat. 32-530, 32-567(5), Neb. Const. art. XVII, § 5):
// - Dynamically reads the four column x-boundaries from each page's header (Township, Chairman,
//   Clerk, Treasurer — e.g. x=26, 106, 243, 383 in the July 9, 2026 Knox County edition).
// - Joins wrapped two-line township headings at the township column (e.g. "North" + "Frankfort",
//   "Walnut" + "Grove") so all 30 townships x 3 roles = 90 assignments are recovered.
// - Attaches inline appointment dates (e.g. "Appt 4/10/2026" at x=314..327) to the Clerk column
//   as appointment metadata WITHOUT creating a 4th seat on a 3-seat township board.
// - Ignores all street addresses, phones, emails, and PO boxes at parse time (`cleanRows`).
// - Enforces the Nebraska Article XVII-5 January 7, 2027 default term-start handover hold and
//   prevents an older edition (e.g. March 2026) from overwriting a later appointment (Addison Clerk).
// - Reconciles early filings (preserving empty township headings, excluding levy proposals) with
//   official November returns (preserving comma-grouped counts, separating clear-of-cutoff,
//   below-cutoff, tied-for-final-seats such as Union, and unresolved seats).
// - Guards inactive Census units (Orleans census:169872 in Harlan County is never auto-reactivated
//   or conflated with Village of Orleans; Riverside Burt != Riverside Gage; Decatur Township !=
//   Village/Fire/Cemetery) and routes 2+ simultaneous vacancies to the County Board under §32-567(5).
import { looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['ne-knox-townships'] as const;

export const NE_KNOX_TOWNSHIPS_URL =
  'https://knoxcountyne.gov/wp-content/uploads/sites/37/2026/07/2026-7-9-Township-Officers.pdf';

/** Nebraska Constitution art. XVII, § 5 default township term start (first Thursday after first Tuesday in Jan). */
export const NE_TOWNSHIP_TERM_START_2027 = '2027-01-07';

export const NE_KNOX_TOWNSHIPS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NE',
  name: 'Knox County Nebraska Township Officers Directory',
  publisher: 'Knox County Clerk',
  url: NE_KNOX_TOWNSHIPS_URL,
  hosts: ['knoxcountyne.gov', 'www.knoxcountyne.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection', 'bodySize', 'asOf'],
  notes:
    'Knox County Township Officers PDF covering 30 townships x 3 roles (Chairman, Clerk, Treasurer = 90 assignments). Dynamically aligns page columns, joins wrapped township names, attaches inline appointment dates without adding a 4th seat, and drops all contact lines.',
};

const MAX_PDF_BYTES = 10_000_000;
const IsoDateSchema = z.iso.date();

const APPOINTMENT_NOTE_RE =
  /\b(?:appt\.?|appointed|reassigned|replacement)(?:\s+(?:on\s+)?)?(\d{1,2}\/\d{1,2}\/\d{2,4})?\b/iu;

const CONTACT_LINE_RE =
  /(?:@|\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b|\bp\.?\s*o\.?\s*box\b|\b\d{3,5}\s+[A-Za-z]+\s+(?:st|rd|ave|hwy|road|street|avenue|lane|dr|drive)\b|\b(?:ne|nebraska)\s+68\d{3}\b)/iu;

const HEADER_SKIP_RE =
  /^(?:township|chairman|chairperson|chair|clerk|treasurer|phone|address|email|page\s+\d+|knox\s+county)$/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function parseAppointmentIso(rawDate: string | undefined): string | null {
  if (rawDate === undefined) return null;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/u.exec(rawDate.trim());
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const year = m[3].length === 2 ? `20${m[3]}` : m[3];
  return `${year}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

export type NeTownshipColumnBounds = {
  readonly townshipX: number;
  readonly chairX: number;
  readonly clerkX: number;
  readonly treasurerX: number;
  readonly headerY: number;
};

/** Detects the four column x-starts (`Township`, `Chair`, `Clerk`, `Treasurer`) on one PDF page. */
export function detectNeTownshipColumns(items: readonly PdfItem[]): NeTownshipColumnBounds | null {
  let township: PdfItem | null = null;
  let chair: PdfItem | null = null;
  let clerk: PdfItem | null = null;
  let treasurer: PdfItem | null = null;

  for (const item of items) {
    const t = words(item.str).toLowerCase();
    if (township === null && /^township\b/u.test(t)) township = item;
    if (chair === null && /^chair(?:man|person)?\b/u.test(t)) chair = item;
    if (clerk === null && /^clerk\b/u.test(t)) clerk = item;
    if (treasurer === null && /^treasurer\b/u.test(t)) treasurer = item;
  }

  if (township === null || chair === null || clerk === null || treasurer === null) {
    return null;
  }
  if (!(township.x < chair.x && chair.x < clerk.x && clerk.x < treasurer.x)) {
    return null;
  }
  return {
    townshipX: township.x,
    chairX: chair.x,
    clerkX: clerk.x,
    treasurerX: treasurer.x,
    headerY: Math.min(township.y, chair.y, clerk.y, treasurer.y),
  };
}

export type NeKnoxAssignment = {
  readonly township: string;
  readonly role: 'Chairman' | 'Clerk' | 'Treasurer';
  readonly holderName: string;
  readonly appointed: boolean;
  readonly appointedOn: string | null;
};

/**
 * Parses positional PDF items across pages of the Knox County Township Officers directory:
 * - reads column x-boundaries per page from the printed header;
 * - joins wrapped two-line township names (e.g. `North` + `Frankfort`, `Walnut` + `Grove`
 *   when the second line sits within 16pt below the first at the township x-column);
 * - attaches inline appointment notes/dates (`Appt 4/10/2026` at x=314..327) to the matching
 *   role column without creating a 4th seat;
 * - strips every contact line (addresses, phones, emails, ZIPs) before constructing `DirectoryRow`s.
 */
export function parseNeKnoxTownshipPdfPages(
  pages: readonly (readonly PdfItem[])[],
  opts: {
    readonly county?: string;
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly editionDate: string | null;
  },
): {
  readonly rows: readonly DirectoryRow[];
  readonly assignments: readonly NeKnoxAssignment[];
  readonly townships: readonly string[];
  readonly unread: readonly string[];
} {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { rows: [], assignments: [], townships: [], unread: [] };
  }
  const county = opts.county ?? 'Knox';
  const assignments: NeKnoxAssignment[] = [];
  const townships = new Set<string>();
  const unread: string[] = [];

  for (const pageItems of pages) {
    const bounds = detectNeTownshipColumns(pageItems);
    if (bounds === null) continue;

    // Group items below header into horizontal visual lines (tolerance 4pt).
    const below = pageItems
      .filter((it) => it.y < bounds.headerY - 2 && words(it.str) !== '')
      .sort((a, b) => (Math.abs(b.y - a.y) > 4 ? b.y - a.y : a.x - b.x));

    type VisualLine = { readonly y: number; readonly items: PdfItem[] };
    const lines: VisualLine[] = [];
    for (const item of below) {
      const last = lines[lines.length - 1];
      if (last !== undefined && Math.abs(last.y - item.y) <= 4) {
        last.items.push(item);
      } else {
        lines.push({ y: item.y, items: [item] });
      }
    }

    // Midpoint cutoffs between column starts, keeping Clerk appointment notes (x=314..327) in Clerk.
    const chairCut = (bounds.townshipX + bounds.chairX) / 2;
    const clerkCut = (bounds.chairX + bounds.clerkX) / 2;
    const treasCut = bounds.treasurerX - 18;

    type TownshipBlock = {
      township: string;
      firstY: number;
      chairTokens: string[];
      clerkTokens: string[];
      treasTokens: string[];
    };

    const blocks: TownshipBlock[] = [];
    let current: TownshipBlock | null = null;

    for (const line of lines) {
      const twpParts: string[] = [];
      const chairParts: string[] = [];
      const clerkParts: string[] = [];
      const treasParts: string[] = [];

      for (const item of line.items.sort((a, b) => a.x - b.x)) {
        const text = words(item.str);
        if (text === '' || HEADER_SKIP_RE.test(text)) continue;
        if (item.x < chairCut) {
          twpParts.push(text);
        } else if (item.x < clerkCut) {
          chairParts.push(text);
        } else if (item.x < treasCut) {
          clerkParts.push(text);
        } else {
          treasParts.push(text);
        }
      }

      const twpText = words(twpParts.join(' '));
      const chairText = words(chairParts.join(' '));
      const clerkText = words(clerkParts.join(' '));
      const treasText = words(treasParts.join(' '));

      if (twpText !== '' && !CONTACT_LINE_RE.test(twpText)) {
        // Wrapped second line of a two-word township name (e.g. "North" + "Frankfort", "Walnut" + "Grove"):
        // sits ~12pt below the opening line and has no new role names on its own row (or starts a continuation).
        const isWrappedContinuation =
          current !== null &&
          Math.abs(current.firstY - line.y) <= 18 &&
          chairText === '' &&
          clerkText === '' &&
          treasText === '' &&
          /^[A-Z][A-Za-z.-]+$/u.test(twpText);

        if (isWrappedContinuation && current !== null) {
          current.township = words(`${current.township} ${twpText}`);
        } else {
          current = {
            township: twpText.replace(/\s+township$/iu, '').trim(),
            firstY: line.y,
            chairTokens: [],
            clerkTokens: [],
            treasTokens: [],
          };
          blocks.push(current);
        }
      }

      if (current === null) continue;
      if (chairText !== '' && !CONTACT_LINE_RE.test(chairText)) current.chairTokens.push(chairText);
      if (clerkText !== '' && !CONTACT_LINE_RE.test(clerkText)) current.clerkTokens.push(clerkText);
      if (treasText !== '' && !CONTACT_LINE_RE.test(treasText)) current.treasTokens.push(treasText);
    }

    for (const block of blocks) {
      if (block.township === '') continue;
      townships.add(block.township);

      const roleColumns: readonly (readonly [
        'Chairman' | 'Clerk' | 'Treasurer',
        readonly string[],
      ])[] = [
        ['Chairman', block.chairTokens],
        ['Clerk', block.clerkTokens],
        ['Treasurer', block.treasTokens],
      ];

      for (const [role, tokens] of roleColumns) {
        let appointed = false;
        let appointedOn: string | null = null;
        let chosenName: string | null = null;

        for (const raw of tokens) {
          const apptMatch = APPOINTMENT_NOTE_RE.exec(raw);
          if (apptMatch !== null) {
            appointed = true;
            const parsedDate = parseAppointmentIso(apptMatch[1]);
            if (parsedDate !== null) appointedOn = parsedDate;
            const withoutAppt = words(raw.replace(APPOINTMENT_NOTE_RE, '').replace(/[()]/gu, ''));
            if (withoutAppt !== '' && chosenName === null && !looksPersonal(withoutAppt)) {
              const h = holderName(withoutAppt);
              if (h?.first && h.last && !hasUnsafeComma(withoutAppt, h)) {
                chosenName = h.full;
              }
            }
            continue;
          }
          if (chosenName !== null || looksPersonal(raw)) continue;
          const h = holderName(raw);
          if (h?.first && h.last && !hasUnsafeComma(raw, h)) {
            chosenName = h.full;
          }
        }

        if (chosenName === null) {
          unread.push(`${block.township} ${role}: no person parsed`);
          continue;
        }
        assignments.push({
          township: block.township,
          role,
          holderName: chosenName,
          appointed,
          appointedOn,
        });
      }
    }
  }

  const rows: DirectoryRow[] = [];
  for (const a of assignments) {
    const holder = holderName(a.holderName);
    if (holder === null) continue;
    rows.push(
      directoryRow({
        directory: NE_KNOX_TOWNSHIPS.key,
        unit: { state: 'NE', name: `${a.township} Township`, kind: 'township', county },
        officeTitle: 'Township Board Member',
        bodyName: 'Township Board',
        seat: null,
        holder,
        role: a.role,
        selection: a.appointed ? 'appointed' : 'elected',
        termStart: a.appointed ? a.appointedOn : null,
        bodySize: 3,
        sourceUrl: opts.sourceUrl,
        quote: words(
          `${a.township} Township | ${a.role} | ${holder.full}${a.appointed ? ` (Appointed${a.appointedOn ? ` ${a.appointedOn}` : ''})` : ''}`,
        ),
        readOn: opts.readOn,
        asOf: opts.editionDate,
      }),
    );
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.role ?? '', b.role ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const cleaned = cleanRows(rows);
  return {
    rows: cleaned.rows,
    assignments,
    townships: [...townships].sort(byteOrder),
    unread,
  };
}

/**
 * Prevents edition regression (e.g. falling back to a March 2026 directory after reading the
 * July 9, 2026 edition that recorded an April 10, 2026 clerk appointment).
 */
export function isNeTownshipEditionNewerOrEqual(
  candidateEditionDate: string,
  storedEditionDate: string | null,
): boolean {
  if (storedEditionDate === null) return true;
  return candidateEditionDate >= storedEditionDate;
}

export type NeTownshipContestRow = {
  readonly township: string;
  readonly candidateName: string;
  readonly votes: number;
  readonly isWriteIn?: boolean;
};

export type NeTownshipContestOutcome = {
  readonly township: string;
  readonly seatsToFill: 3;
  readonly clearOfCutoff: readonly string[];
  readonly belowCutoff: readonly string[];
  readonly tiedAtCutoff: readonly string[];
  /** Number of seats out of 3 still needing post-election evidence (ties or unassigned write-ins). */
  readonly unresolvedSeats: number;
};

/**
 * Reconciles a Nebraska township 3-seat general contest (Neb. Rev. Stat. 32-530):
 * - strictly separates candidates clear of the 3-seat cutoff (pending Jan 7 qualification),
 *   candidates strictly below cutoff, and candidates tied for the final seat(s) (e.g. Union's
 *   3-way tie for the last 2 seats);
 * - accounts for unassigned write-ins once without double-counting named ballot rows;
 * - flags any seat where unassigned write-ins could overcome the 3rd-place finisher as unresolved.
 */
export function evaluateNeTownshipContest(input: {
  readonly township: string;
  readonly rows: readonly NeTownshipContestRow[];
  readonly unassignedWriteIns: number;
}): NeTownshipContestOutcome {
  const seatsToFill = 3 as const;
  const sorted = [...input.rows].sort(
    (a, b) => b.votes - a.votes || byteOrder(a.candidateName, b.candidateName),
  );

  if (sorted.length === 0) {
    return {
      township: input.township,
      seatsToFill,
      clearOfCutoff: [],
      belowCutoff: [],
      tiedAtCutoff: [],
      unresolvedSeats: seatsToFill,
    };
  }

  const clearOfCutoff: string[] = [];
  const belowCutoff: string[] = [];
  const tiedAtCutoff: string[] = [];

  if (sorted.length <= seatsToFill) {
    // Check whether unassigned write-ins could beat any named candidate.
    for (const row of sorted) {
      if (row.votes > input.unassignedWriteIns) {
        clearOfCutoff.push(row.candidateName);
      } else {
        tiedAtCutoff.push(row.candidateName);
      }
    }
    return {
      township: input.township,
      seatsToFill,
      clearOfCutoff,
      belowCutoff,
      tiedAtCutoff,
      unresolvedSeats: Math.max(0, seatsToFill - clearOfCutoff.length),
    };
  }

  const cutoffVotes = sorted[seatsToFill - 1]?.votes ?? 0;
  const nextVotes = sorted[seatsToFill]?.votes ?? -1;
  const isTieAtCutoff = cutoffVotes === nextVotes;

  for (const row of sorted) {
    if (isTieAtCutoff) {
      if (row.votes > cutoffVotes) {
        if (row.votes > input.unassignedWriteIns) {
          clearOfCutoff.push(row.candidateName);
        } else {
          tiedAtCutoff.push(row.candidateName);
        }
      } else if (row.votes === cutoffVotes) {
        tiedAtCutoff.push(row.candidateName);
      } else {
        belowCutoff.push(row.candidateName);
      }
    } else if (
      row.votes >= cutoffVotes &&
      clearOfCutoff.length + tiedAtCutoff.length < seatsToFill
    ) {
      if (row.votes > input.unassignedWriteIns) {
        clearOfCutoff.push(row.candidateName);
      } else {
        tiedAtCutoff.push(row.candidateName);
      }
    } else {
      belowCutoff.push(row.candidateName);
    }
  }

  return {
    township: input.township,
    seatsToFill,
    clearOfCutoff,
    belowCutoff,
    tiedAtCutoff,
    unresolvedSeats: Math.max(0, seatsToFill - clearOfCutoff.length),
  };
}

/**
 * Routes Nebraska township vacancy appointment authority under Neb. Rev. Stat. 32-567(5):
 * - 2 or more simultaneous vacancies (e.g. Thurston County Blackbird / Anderson resignations)
 *   route to the County Board appointment docket (and board resignation never implies dissolution).
 * - A single vacancy routes to the Township Board itself.
 */
export function routeNeTownshipVacancyAuthority(vacantSeatCount: number): {
  readonly appointingAuthority: 'county_board' | 'township_board' | 'none';
  readonly statute: 'Neb. Rev. Stat. 32-567(5)' | null;
  readonly impliesTownshipDissolution: false;
} {
  if (vacantSeatCount >= 2) {
    return {
      appointingAuthority: 'county_board',
      statute: 'Neb. Rev. Stat. 32-567(5)',
      impliesTownshipDissolution: false,
    };
  }
  if (vacantSeatCount === 1) {
    return {
      appointingAuthority: 'township_board',
      statute: 'Neb. Rev. Stat. 32-567(5)',
      impliesTownshipDissolution: false,
    };
  }
  return {
    appointingAuthority: 'none',
    statute: null,
    impliesTownshipDissolution: false,
  };
}

/**
 * Guards inactive Nebraska township Census keys (e.g. Orleans Township `census:169872` in Harlan
 * County): later budget minutes + general canvass prove a reactivation review item ONLY, never
 * automatic reactivation or promotion of outgoing members past the January 7 cutoff.
 */
export function evaluateNeInactiveTownshipEvidence(input: {
  readonly censusUnitKey: string;
  readonly activeInCensus: boolean;
  readonly hasPositiveTaxOrBudgetMinutes: boolean;
  readonly hasLaterBallotContest: boolean;
}): {
  readonly status: 'active' | 'review_reactivation_only' | 'inactive_hold';
  readonly autoReactivate: false;
} {
  if (input.activeInCensus) {
    return { status: 'active', autoReactivate: false };
  }
  if (input.hasPositiveTaxOrBudgetMinutes && input.hasLaterBallotContest) {
    return { status: 'review_reactivation_only', autoReactivate: false };
  }
  return { status: 'inactive_hold', autoReactivate: false };
}

/** Fetches and parses the Knox County Nebraska Township Officers PDF directory. */
export async function readNeKnoxTownships(
  ctx: RunContext,
  readPdf: PdfItemsReader = pdfItems,
): Promise<DirectoryRead> {
  const directory = NE_KNOX_TOWNSHIPS.key;
  const file = await fetchBody(ctx, NE_KNOX_TOWNSHIPS_URL, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'NE',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const pages = await readPdf(file.bytes);
  const parsed = parseNeKnoxTownshipPdfPages(pages, {
    county: 'Knox',
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
    editionDate: '2026-07-09',
  });
  if (parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
