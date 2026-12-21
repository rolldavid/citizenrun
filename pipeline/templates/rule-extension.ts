// S03 reads the previous calendar. A rule revision can add the rest of a sentence (for
// example a local exception) before S04 or S05 runs. Validate the full new quote now
// using the actual S03 document, without a second source request or a new clock.
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import type { BElection, BFilingTrack, FieldMetaRow } from '@citizenrun/shared';
import { tightKey } from '../extract/grounding.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { calendarSource } from './calendar-source.ts';
import type { RuleCheck } from './rule-checks.ts';

export const EXTENDED_CHECKS_FILE = 'calendar_extended_checks';
export type ExtendedCheck = {
  state: string;
  id: string;
  prior_id: string;
  checked_at: string;
  text_sha256: string;
};
type Evidence = FieldMetaRow | BFilingTrack;
type Policy = {
  identity: (state: string, val: Evidence) => string | null;
  current: (url: string) => boolean;
  currentCheck: (checked: string, now: Date) => boolean;
  changed: () => Promise<ReadonlyMap<string, string>>;
};
type Candidate = ExtendedCheck & { url: string; quote: string };

// Only an exact older citation to this publisher and provision, at a word boundary,
// can identify the source document. The prefix alone proves nothing about the new text.
function prefixReceipt(
  state: string,
  proof: Evidence,
  receipts: ReadonlyMap<string, RuleCheck>,
  policy: Policy,
) {
  const quote = proof.quote;
  if (!quote || quote.length > 2048) return;
  for (const match of quote.matchAll(/[\s,;:.!?()]/gu)) {
    if (match.index < 20) continue;
    const prefix = quote.slice(0, match.index);
    if (prefix.replace(/[^\p{L}\p{N}]/gu, '').length < 20) continue;
    const id = policy.identity(state, { ...proof, quote: prefix });
    if (!id) continue;
    const receipt = receipts.get(id);
    if (
      receipt?.reason === 'grounded' &&
      !receipt.carried_uses &&
      receipt.text_sha256 &&
      receipt.checked_at
    )
      return receipt;
  }
  return;
}

export async function extensionChecks(
  ctx: RunContext,
  state: string,
  rows: { elections?: readonly BElection[]; tracks?: readonly BFilingTrack[] },
  prior: ReadonlyMap<string, RuleCheck>,
  policy: Policy,
): Promise<ExtendedCheck[]> {
  const seen = new Set<string>();
  const documents = new Map<string, Candidate[]>();
  const collect = (p: Evidence | undefined) => {
    if (!p?.source_url || !p.quote || !p.rule_citation) return;
    const id = policy.identity(state, p);
    if (!id || prior.has(id) || seen.has(id)) return;
    seen.add(id);
    const url = calendarSource(state, p.source_url);
    if (!policy.current(url) || /\(deadline\)\. .*\(signatures\)/u.test(p.rule_citation)) return;
    const original = prefixReceipt(state, p, prior, policy);
    if (
      !original?.checked_at ||
      !original.text_sha256 ||
      !policy.currentCheck(original.checked_at, ctx.now)
    )
      return;
    const group = documents.get(original.text_sha256) ?? [];
    group.push({
      state,
      id,
      prior_id: original.id,
      checked_at: original.checked_at,
      text_sha256: original.text_sha256,
      url,
      quote: p.quote,
    });
    documents.set(original.text_sha256, group);
  };
  for (const row of rows.elections ?? [])
    if (!row.deadline_conflict) collect(row.field_meta.election_date);
  for (const row of rows.tracks ?? []) {
    if (row.basis !== 'computed') continue;
    collect(row);
    for (const val of Object.values(row.field_meta)) collect(val);
  }
  if (!documents.size) return [];
  const changed = await policy.changed();
  const verified: ExtendedCheck[] = [];
  for (const [sha, group] of documents) {
    const candidates = group.filter((item) => (changed.get(item.url) ?? '') < item.checked_at);
    if (!candidates.length) continue;
    try {
      const bytes = await ctx.bucket.getBytes(bucketKeys.textCache(sha));
      if (!bytes) continue;
      const raw = gunzipSync(bytes, { maxOutputLength: 32 * 1024 * 1024 });
      if (createHash('sha256').update(raw).digest('hex') !== sha) continue;
      const text = tightKey(raw.toString('utf8'));
      for (const item of candidates) {
        if (text.includes(tightKey(item.quote))) {
          const { id, prior_id, text_sha256, checked_at } = item;
          verified.push({ state, id, prior_id, checked_at, text_sha256 });
        }
      }
    } catch {
      ctx.log.warn('templates.calendar_text_unavailable', { state });
    }
  }
  return verified.sort((a, b) => a.id.localeCompare(b.id));
}
