// The purpose of a campaign's payment (D-942 O-O): the filed category code when it is one of the
// FEC's twelve, else the reviewed purpose map's entry for the payment's normalised purpose text,
// else `not_categorised`. A purpose text is read only inside `purposeOf` and the draft tally; the
// draft of the map is the one place texts are written, to a git-ignored folder, and only texts that
// 20 or more committees filed and that hold no personal data.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { looksPersonal } from '@citizenrun/shared';
import { FEC_SPENDING_CATEGORIES, SPENDING_PURPOSES } from '@citizenrun/shared/funding';
import type { SpendingBasis, SpendingPurpose } from '@citizenrun/shared/funding';
import { stringify } from 'yaml';
import { normalisePurposeText } from '../lib/data-files-spending.ts';
import type { SpendingPurposeMap } from '../lib/data-files-spending.ts';

export { normalisePurposeText };

export type PurposeDecision = { readonly purpose: SpendingPurpose; readonly basis: SpendingBasis };

/** The filed category code's purpose, or null for a blank or unknown code. */
export function filedPurpose(category: string | null): SpendingPurpose | null {
  const code = (category ?? '').trim();
  return Object.hasOwn(FEC_SPENDING_CATEGORIES, code)
    ? (FEC_SPENDING_CATEGORIES[code] ?? null)
    : null;
}

/**
 * `purposeOf(category, purposeText, map)`: the filed code's purpose (`filed_code`); else the map's
 * purpose for the normalised text (`purpose_map`); else `not_categorised` (`none`). The text is read
 * here and nowhere after.
 */
export function purposeOf(
  category: string | null,
  purposeText: string | null,
  map: SpendingPurposeMap,
): PurposeDecision {
  const filed = filedPurpose(category);
  if (filed !== null) {
    return { purpose: filed, basis: 'filed_code' };
  }
  if (purposeText !== null && map.size > 0) {
    const mapped = map.get(normalisePurposeText(purposeText));
    if (mapped !== undefined) {
      return { purpose: mapped, basis: 'purpose_map' };
    }
  }
  return { purpose: 'not_categorised', basis: 'none' };
}

// ---------------------------------------------------------------------------------------------
// The draft of the map (`money-spending-purposes --draft --out <dir>`)

/** The fewest committees that must have filed a text for the draft to list it. */
export const DRAFT_MIN_COMMITTEES = 20;
/** The most texts one draft lists, by dollars. */
export const DRAFT_MAX_ENTRIES = 2000;

export type PurposeDraftEntry = {
  /** The normalised purpose text, as a map entry keys it. */
  readonly text: string;
  /** The purpose most of the coded payments with this text were filed under; null when none was coded. */
  readonly proposed_purpose: Exclude<SpendingPurpose, 'not_categorised'> | null;
  readonly coded_payments: number;
  readonly uncoded_cents: number;
  readonly uncoded_payments: number;
  readonly committees: number;
};

type TextTally = {
  cents: number;
  payments: number;
  committees: Set<string>;
  votes: Map<SpendingPurpose, number>;
  codedPayments: number;
};

/**
 * Tallies purpose texts across every committee's payments, in memory: for each normalised text,
 * the uncoded dollars, payments and committees, and the filed codes of the coded payments that bear
 * it (the proposal's evidence).
 */
export class PurposeDraftTally {
  readonly #texts = new Map<string, TextTally>();
  readonly #map: SpendingPurposeMap;
  uncodedCents = 0;
  uncodedPayments = 0;

  constructor(map: SpendingPurposeMap) {
    this.#map = map;
  }

  add(
    committeeId: string,
    category: string | null,
    purposeText: string | null,
    cents: number,
  ): void {
    const text = normalisePurposeText(purposeText ?? '');
    const filed = filedPurpose(category);
    if (filed === null) {
      this.uncodedCents += cents;
      this.uncodedPayments += 1;
    }
    if (text === '' || this.#map.has(text)) {
      return;
    }
    let tally = this.#texts.get(text);
    if (tally === undefined) {
      tally = { cents: 0, payments: 0, committees: new Set(), votes: new Map(), codedPayments: 0 };
      this.#texts.set(text, tally);
    }
    if (filed !== null) {
      tally.votes.set(filed, (tally.votes.get(filed) ?? 0) + 1);
      tally.codedPayments += 1;
      return;
    }
    tally.cents += cents;
    tally.payments += 1;
    tally.committees.add(committeeId);
  }

  /**
   * The texts 20 or more committees filed uncoded that pass `looksPersonal`, by uncoded dollars
   * descending then text, at most DRAFT_MAX_ENTRIES.
   */
  entries(): PurposeDraftEntry[] {
    const out: PurposeDraftEntry[] = [];
    for (const [text, tally] of this.#texts) {
      if (tally.committees.size < DRAFT_MIN_COMMITTEES || looksPersonal(text)) {
        continue;
      }
      let proposed: SpendingPurpose | null = null;
      let best = 0;
      for (const purpose of SPENDING_PURPOSES) {
        const votes = tally.votes.get(purpose) ?? 0;
        if (votes > best) {
          best = votes;
          proposed = purpose;
        }
      }
      out.push({
        text,
        proposed_purpose: proposed === null || proposed === 'not_categorised' ? null : proposed,
        coded_payments: tally.codedPayments,
        uncoded_cents: tally.cents,
        uncoded_payments: tally.payments,
        committees: tally.committees.size,
      });
    }
    out.sort((a, b) =>
      a.uncoded_cents !== b.uncoded_cents
        ? b.uncoded_cents - a.uncoded_cents
        : a.text < b.text
          ? -1
          : a.text > b.text
            ? 1
            : 0,
    );
    return out.slice(0, DRAFT_MAX_ENTRIES);
  }
}

export const DRAFT_FILE = 'spending-purposes-draft.yaml';
export const DRAFT_SUMMARY_FILE = 'summary.json';

/** Writes the draft and its counts into `out` (already allowed by the caller); the file names written. */
export async function writePurposeDraft(
  out: string,
  tally: PurposeDraftTally,
  meta: { generatedAt: string; cycles: readonly number[] },
): Promise<string[]> {
  const entries = tally.entries();
  await mkdir(out, { recursive: true });
  const header =
    '# Draft of data/funding/spending-purposes.yaml for the owner (OI-funding-reviews). Each entry\n' +
    '# is a purpose text filed without a category code by 20 or more committees, with the purpose\n' +
    '# most coded payments bearing the same text were filed under. Approve or change each purpose;\n' +
    '# the approved entries become { text, purpose, decided_on } in the data file.\n';
  await writeFile(
    join(out, DRAFT_FILE),
    `${header}${stringify(entries, { lineWidth: 0 })}`,
    'utf8',
  );
  const summary = {
    generated_at: meta.generatedAt,
    cycles: [...meta.cycles],
    entries: entries.length,
    proposed: entries.filter((entry) => entry.proposed_purpose !== null).length,
    uncoded_cents: tally.uncodedCents,
    uncoded_payments: tally.uncodedPayments,
    listed_uncoded_cents: entries.reduce((sum, entry) => sum + entry.uncoded_cents, 0),
  };
  await writeFile(join(out, DRAFT_SUMMARY_FILE), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  return [DRAFT_FILE, DRAFT_SUMMARY_FILE];
}
