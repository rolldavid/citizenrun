import type { PositionSummary } from '@citizenrun/shared';

// The servable check of a stored position summary (D-943, D-948): a summary is sent only while it
// is current, every sentence cites at least one item, and every cited item is one the person's
// Record section shows on the topic and is under no hold or correction. Anything else gives null,
// and the client shows L-win-path's record sentences instead. The check reads no table: the
// caller resolves the cites (winPathSummaryRows) and the holds and overrides in force.

/** A stored summary as the check reads it (T-position_summaries). */
export type StoredPositionSummary = {
  inputHash: string;
  tier: number;
  /** The person's summary tiers now (of their current offices, else of the offices they run for). */
  currentTiers: readonly number[];
  generatedAt: Date;
  sentences: ReadonlyArray<{ readonly text: string; readonly cites: readonly string[] }>;
};

/** A cited record key the Record section shows on the topic, with its item link and label. */
export type ShownCite = {
  /** L-record-item-url's link of the item. */
  itemUrl: string;
  /** The item's identifier, or an own-words item's source domain. */
  label: string;
  /** An own-words item's verbatim quote and page; null for the other kinds. */
  ownWords: { quote: string; sourceUrl: string } | null;
};

const INPUT_HASH = /^[0-9a-f]{64}$/;
const SENTENCES_MAX = 4; // T-position_summaries
/** A span inside straight or curly double quotation marks. */
const QUOTED_SPAN = /["“][^"“”]*["”]/u;

function isTier(tier: number): tier is PositionSummary['tier'] {
  return tier === 1 || tier === 2 || tier === 3 || tier === 4;
}

/**
 * Whether a stored summary is current: its input hash is well formed and its tier, one of the
 * hash's inputs, is still one of the person's tiers. The records bundle ships a summary only for
 * a pair whose hash is current against its own records, and every load replaces them all
 * (PIPE-ai-summary), so the tier is the input that can change without a records load.
 */
export function positionSummaryCurrent(row: StoredPositionSummary): boolean {
  return INPUT_HASH.test(row.inputHash) && row.currentTiers.includes(row.tier);
}

/**
 * The summary as sent (`WinRecordTopic.positionSummary`), or null when there is none, it is stale, a
 * sentence cites nothing, or any cited key is not shown on the topic or is held (`heldKeys`: the
 * cited keys under an active hold or correction, L-record-hold). `modelTier` names the provider
 * tier, never the model version.
 */
export function servablePositionSummary(
  row: StoredPositionSummary | null | undefined,
  shownKeys: ReadonlyMap<string, ShownCite>,
  heldKeys: ReadonlySet<string>,
): PositionSummary | null {
  if (row === null || row === undefined || !positionSummaryCurrent(row) || !isTier(row.tier)) {
    return null;
  }
  if (row.sentences.length === 0 || row.sentences.length > SENTENCES_MAX) {
    return null;
  }
  const sentences: PositionSummary['sentences'] = [];
  const quotes = new Map<string, { quote: string; sourceUrl: string }>();
  for (const sentence of row.sentences) {
    if (sentence.cites.length === 0) {
      return null;
    }
    const cites: PositionSummary['sentences'][number]['cites'] = [];
    for (const key of new Set(sentence.cites)) {
      const shown = shownKeys.get(key);
      if (shown === undefined || heldKeys.has(key)) {
        return null;
      }
      cites.push({ itemUrl: shown.itemUrl, label: shown.label });
      if (shown.ownWords !== null && QUOTED_SPAN.test(sentence.text)) {
        quotes.set(`${shown.ownWords.sourceUrl}\u0000${shown.ownWords.quote}`, shown.ownWords);
      }
    }
    sentences.push({ text: sentence.text, cites });
  }
  return {
    sentences,
    tier: row.tier,
    modelTier: 'haiku',
    generatedAt: row.generatedAt.toISOString(),
    quotes: [...quotes.values()],
  };
}
