// Second law publisher fallback for template quote verification across 9 states whose primary
// statute hosts intermittently challenge or refuse CI fetches (CA, NV, NC, NM, GA, HI, TN, IN, MS).
// Uses the September 2026 Vaquill open legal corpus edition (`v2026.09.1`) with July statute
// fallback ONLY for states whose September release omits statute files (GA, MS, TN), while
// always using the September edition for constitutions so superseded constitutional text is never
// accepted. Matches strictly inside the cited in-force section using `isQuoteGrounded`.
import { isQuoteGrounded, textKeys } from '../extract/grounding.ts';
import type { RunContext } from '../lib/runner.ts';
import type { CitedNode } from './cited.ts';

export const SECOND_PUBLISHER_INDEX_URL = 'https://oss-data-us.vaquill.ai/index.json';
export const SECOND_PUBLISHER_EDITION = 'v2026.09.1';
export const SECOND_PUBLISHER_EDITION_AT = '2026-09-30T00:00:00.000Z';
export const SECOND_PUBLISHER_JULY_EDITION = 'v2026.07';
export const SECOND_PUBLISHER_JULY_EDITION_AT = '2026-07-31T00:00:00.000Z';

/** The nine states covered by the verified second law publisher route. */
export const SECOND_PUBLISHER_STATES: ReadonlySet<string> = new Set([
  'CA',
  'NV',
  'NC',
  'NM',
  'GA',
  'HI',
  'TN',
  'IN',
  'MS',
]);

/** States whose September edition omits statutes and falls back to the July statute release. */
export const JULY_STATUTE_FALLBACK_STATES: ReadonlySet<string> = new Set(['GA', 'MS', 'TN']);

export type SecondPublisherFileKind = 'statutes' | 'constitutions';

export type SecondPublisherIndexEntry = {
  readonly state: string;
  readonly kind: SecondPublisherFileKind;
  readonly edition: string;
  readonly editionAt: string;
  readonly url: string;
  readonly sha256: string | null;
};

export type SecondPublisherSection = {
  readonly section_number: string;
  readonly section_title?: string | null;
  readonly text: string;
  readonly act_status?: string | null;
  readonly kind?: SecondPublisherFileKind;
  readonly edition_at?: string | null;
};

export type SecondPublisherCorpus = {
  readonly state: string;
  readonly editionAt: string;
  readonly bySection: ReadonlyMap<
    string,
    readonly { readonly text: string; readonly editionAt: string }[]
  >;
};

export type SecondPublisherMatch = {
  readonly matched: true;
  readonly sectionNumber: string;
  readonly sectionText: string;
  readonly editionAt: string;
};

export type SecondPublisherLookup = (
  ctx: RunContext,
  state: string,
) => Promise<SecondPublisherCorpus | null>;

/**
 * Parses `oss-data-us.vaquill.ai/index.json` and selects each supported state's preferred files:
 * September `v2026.09.1` for all constitutions and statutes where present, and the July statute
 * release for GA, MS, and TN statutes where the September edition omits statute files.
 */
export function parseSecondPublisherIndex(raw: unknown): SecondPublisherIndexEntry[] {
  const files = Array.isArray(raw)
    ? raw
    : typeof raw === 'object' && raw !== null && Array.isArray((raw as { files?: unknown }).files)
      ? (raw as { files: readonly unknown[] }).files
      : [];

  const preferred = new Map<string, SecondPublisherIndexEntry>();
  const pattern =
    /\/(v\d{4}\.\d{2}(?:\.\d+)?)\/us_([a-z]{2})_(statutes|constitutions)\.(?:parquet|jsonl)$/iu;

  for (const entry of files) {
    if (typeof entry !== 'object' || entry === null) continue;
    const rec = entry as {
      url?: unknown;
      path?: unknown;
      sha256?: unknown;
      edition_date?: unknown;
    };
    const rawPath =
      typeof rec.url === 'string' ? rec.url : typeof rec.path === 'string' ? rec.path : null;
    if (rawPath === null) continue;
    const url = rawPath.startsWith('https://')
      ? rawPath
      : `https://oss-data-us.vaquill.ai/${rawPath.replace(/^\/+/u, '')}`;
    const match = pattern.exec(url);
    if (!match?.[1] || !match[2] || !match[3]) continue;
    const edition = match[1];
    const state = match[2].toUpperCase();
    const kind = match[3].toLowerCase() as SecondPublisherFileKind;
    if (!SECOND_PUBLISHER_STATES.has(state)) continue;

    // Never accept July constitutions when September is required (prevents outdated Wikisource text).
    if (kind === 'constitutions' && edition !== SECOND_PUBLISHER_EDITION) continue;
    if (
      kind === 'statutes' &&
      edition !== SECOND_PUBLISHER_EDITION &&
      !(
        JULY_STATUTE_FALLBACK_STATES.has(state) && edition.startsWith(SECOND_PUBLISHER_JULY_EDITION)
      )
    ) {
      continue;
    }

    const editionAt =
      typeof rec.edition_date === 'string' && /^\d{4}-\d{2}-\d{2}/u.test(rec.edition_date)
        ? rec.edition_date.length === 10
          ? `${rec.edition_date}T00:00:00.000Z`
          : rec.edition_date
        : edition === SECOND_PUBLISHER_EDITION
          ? SECOND_PUBLISHER_EDITION_AT
          : SECOND_PUBLISHER_JULY_EDITION_AT;

    const sha256 =
      typeof rec.sha256 === 'string' && /^[0-9a-f]{64}$/iu.test(rec.sha256)
        ? rec.sha256.toLowerCase()
        : null;

    const key = `${state}:${kind}`;
    const existing = preferred.get(key);
    if (existing === undefined || edition === SECOND_PUBLISHER_EDITION) {
      preferred.set(key, { state, kind, edition, editionAt, url, sha256 });
    }
  }

  return [...preferred.values()].sort((a, b) =>
    `${a.state}:${a.kind}`.localeCompare(`${b.state}:${b.kind}`),
  );
}

/** Normalizes a statutory or constitutional section identifier for lookup. */
export function normaliseSectionNumber(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/gu, ' ');
}

/**
 * Extracts candidate section numbers from a template citation (e.g. `G.S. 7A-61`, `NRS 293.177`,
 * `NMSA 1978, § 35-2-1(A)`, `Const. art. VI, sec. IV, para. I`) so quote verification is strictly
 * scoped to the cited section rather than matching arbitrary text elsewhere in the state code.
 */
export function extractCitationSectionNumbers(citation: string, sourceUrl?: string): string[] {
  const found = new Set<string>();
  const addTokens = (text: string): void => {
    const lower = text.toLowerCase();
    for (const match of lower.matchAll(/\b\d+[a-z]?(?:[-.:]\d+[a-z]*)*\b/gu)) {
      const token = match[0];
      // Skip bare 4-digit years such as "1978" or "2026" unless punctuated as a section.
      if (/^(?:18|19|20)\d{2}$/u.test(token)) continue;
      found.add(token);
    }
    // Constitutional Roman/Arabic section markers such as "sec. IV", "section 154", "s. 15".
    for (const match of lower.matchAll(/\b(?:sec(?:tion)?\.?|s\.)\s*([ivxlcdm]+|\d+[a-z]?)\b/gu)) {
      if (match[1]) found.add(match[1]);
    }
    // Article + Section compound keys (e.g. "art. vi, sec. iv" -> "vi-iv", "art. 4, s. 3" -> "4-3").
    const artSec =
      /\bart(?:icle)?\.?\s*([ivxlcdm]+|\d+[a-z]?)\b[^;]{0,30}?\b(?:sec(?:tion)?\.?|s\.)\s*([ivxlcdm]+|\d+[a-z]?)\b/iu.exec(
        lower,
      );
    if (artSec?.[1] && artSec[2]) {
      found.add(`${artSec[1]}-${artSec[2]}`);
      found.add(`${artSec[1]}.${artSec[2]}`);
    }
  };
  addTokens(citation);
  if (sourceUrl !== undefined) {
    try {
      const parsed = new URL(sourceUrl);
      addTokens(`${parsed.pathname} ${parsed.search}`);
    } catch {
      // Ignore malformed URL; citation tokens still apply.
    }
  }
  return [...found];
}

/**
 * Indexes JSONL section records into a lookup corpus, keeping ONLY `act_status === 'in_force'`
 * sections so repealed or superseded text can never ground a quote.
 */
export function buildSecondPublisherCorpus(
  state: string,
  sections: readonly SecondPublisherSection[],
  defaultEditionAt = SECOND_PUBLISHER_EDITION_AT,
): SecondPublisherCorpus {
  const bySection = new Map<string, { readonly text: string; readonly editionAt: string }[]>();
  for (const section of sections) {
    // Strictly require active in-force status (never accept repealed/amended-out sections).
    if (section.act_status !== 'in_force') continue;
    const key = normaliseSectionNumber(section.section_number);
    if (key === '') continue;
    const combined = `${section.section_title ?? ''} ${section.text}`.trim();
    if (combined === '') continue;
    const editionAt = section.edition_at ?? defaultEditionAt;
    const list = bySection.get(key) ?? [];
    list.push({ text: combined, editionAt });
    bySection.set(key, list);
  }
  return {
    state: state.toUpperCase(),
    editionAt: defaultEditionAt,
    bySection,
  };
}

/** Parses newline-delimited JSON section rows (e.g., pre-extracted from Vaquill parquet files). */
export function parseSecondPublisherJsonl(
  text: string,
  state: string,
  defaultEditionAt = SECOND_PUBLISHER_EDITION_AT,
): SecondPublisherCorpus {
  const sections: SecondPublisherSection[] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (typeof parsed !== 'object' || parsed === null) continue;
    const rec = parsed as Record<string, unknown>;
    if (typeof rec['section_number'] !== 'string' || typeof rec['text'] !== 'string') continue;
    sections.push({
      section_number: rec['section_number'],
      section_title: typeof rec['section_title'] === 'string' ? rec['section_title'] : null,
      text: rec['text'],
      act_status: typeof rec['act_status'] === 'string' ? rec['act_status'] : null,
      edition_at: typeof rec['edition_at'] === 'string' ? rec['edition_at'] : defaultEditionAt,
    });
  }
  return buildSecondPublisherCorpus(state, sections, defaultEditionAt);
}

/**
 * Verifies a cited quote against the cited in-force section(s) of the second-publisher corpus
 * using the pipeline's exact `isQuoteGrounded` matcher. Returns `null` when the cited section is
 * absent, not in force, or does not contain the quote.
 */
export function matchSecondPublisherQuote(
  corpus: SecondPublisherCorpus,
  node: Pick<CitedNode, 'citation' | 'quote' | 'source_url'>,
): SecondPublisherMatch | null {
  const candidates = extractCitationSectionNumbers(node.citation, node.source_url);
  for (const num of candidates) {
    const entries = corpus.bySection.get(num);
    if (entries === undefined) continue;
    for (const entry of entries) {
      if (isQuoteGrounded(node.quote, textKeys(entry.text))) {
        return {
          matched: true,
          sectionNumber: num,
          sectionText: entry.text,
          editionAt: entry.editionAt,
        };
      }
    }
  }
  return null;
}

/** Bucket key for a state's cached second-publisher JSONL sections. */
export function secondPublisherBucketKey(
  state: string,
  edition = SECOND_PUBLISHER_EDITION,
): string {
  return `datasets/second-publisher/${edition}/${state.toLowerCase()}.jsonl`;
}

/**
 * Loads a state's cached second-publisher corpus from the run bucket (if synced). Returns `null`
 * for states outside the 9-state set or when no cached edition file is present.
 */
export async function loadSecondPublisherCorpus(
  ctx: RunContext,
  state: string,
): Promise<SecondPublisherCorpus | null> {
  const upper = state.toUpperCase();
  if (!SECOND_PUBLISHER_STATES.has(upper)) return null;
  const rawSep = await ctx.bucket.getBytes(
    secondPublisherBucketKey(upper, SECOND_PUBLISHER_EDITION),
  );
  const rawJuly = JULY_STATUTE_FALLBACK_STATES.has(upper)
    ? await ctx.bucket.getBytes(
        `datasets/second-publisher/${SECOND_PUBLISHER_JULY_EDITION}/statutes/${upper.toLowerCase()}.jsonl`,
      )
    : null;
  if (rawSep === null && rawJuly === null) return null;

  const decoder = new TextDecoder('utf-8');
  const combinedSections: SecondPublisherSection[] = [];
  const collect = (bytes: Uint8Array, defaultEditionAt: string): void => {
    for (const line of decoder.decode(bytes).split('\n')) {
      const trimmed = line.trim();
      if (trimmed === '') continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (typeof parsed !== 'object' || parsed === null) continue;
      const rec = parsed as Record<string, unknown>;
      if (typeof rec['section_number'] !== 'string' || typeof rec['text'] !== 'string') continue;
      combinedSections.push({
        section_number: rec['section_number'],
        section_title: typeof rec['section_title'] === 'string' ? rec['section_title'] : null,
        text: rec['text'],
        act_status: typeof rec['act_status'] === 'string' ? rec['act_status'] : null,
        edition_at: typeof rec['edition_at'] === 'string' ? rec['edition_at'] : defaultEditionAt,
      });
    }
  };
  if (rawSep !== null) collect(rawSep, SECOND_PUBLISHER_EDITION_AT);
  if (rawJuly !== null) collect(rawJuly, SECOND_PUBLISHER_JULY_EDITION_AT);
  return buildSecondPublisherCorpus(upper, combinedSections, SECOND_PUBLISHER_EDITION_AT);
}
