// The public section PDF is the evidence a reader can open. The Senate's API republishes the
// same material. It can flag a difference, but is neither an independent source nor a fallback
// for a missing or unverified public quote.
import { z } from 'zod';
import { nyPdfPrefix } from './calendar-source.ts';
import { nyOpenLegKey } from '../env.ts';
import { tightKey } from '../extract/grounding.ts';
import { nyLawRequest } from '../lib/fetch/ny-openleg.ts';
import type { RunContext } from '../lib/runner.ts';
import type { GroundItem, GroundedMark } from './ground.ts';

const section = /^(ELN|TWN|EDN|GCN)(\d+[A-Z]?(?:-[0-9A-Z]+)*)\/$/u;

const NY_OPEN_PDF_PAGE =
  /^https:\/\/www\.nysenate\.gov\/legislation\/laws\/(ELN|PBO|VIL|CNS|TWN|EDN|GCN|CNT|GMU|JUD|UJC|UCC)\/([0-9A-Z]+(?:-[0-9A-Z]+)*)\/?$/u;

/**
 * Resolves a cited `www.nysenate.gov/legislation/laws/<LAW>/<SECTION>` HTML URL to the open public
 * Senate PDF endpoint (`https://legislation.nysenate.gov/pdf/laws/<LAW><SECTION>`), which requires
 * no API key and serves the full section text directly.
 */
export function nyOpenPdfUrl(rawUrl: string): string | null {
  const match = NY_OPEN_PDF_PAGE.exec(rawUrl);
  if (!match?.[1] || !match[2] || match[2].length > 25) return null;
  return `${nyPdfPrefix}${match[1]}${match[2]}`;
}

const law = z.object({
  success: z.literal(true),
  responseType: z.literal('law-doc-info-detail'),
  result: z.object({
    lawId: z.string(),
    locationId: z.string(),
    docType: z.literal('SECTION'),
    activeDate: z.iso.date(),
    text: z.string().trim().min(1),
  }),
});
type Text = { kind: 'ok'; key: string; hash: string; active: string };
type Outcome = Text | { kind: 'unavailable' | 'invalid' | 'limited' | 'denied' };
type Check = {
  id: string;
  result: Exclude<Outcome['kind'], 'ok'> | 'agrees' | 'differs';
  active_on: string | null;
  response_sha256: string | null;
};

async function currentSection(ctx: RunContext, lawId: string, location: string): Promise<Outcome> {
  const request = nyLawRequest(lawId, location);
  try {
    const answer = await ctx.fetcher.fetch(request);
    if (answer.kind !== 'ok') {
      if ('status' in answer && answer.status === 429) return { kind: 'limited' };
      if ('status' in answer && (answer.status === 401 || answer.status === 403))
        return { kind: 'denied' };
      return { kind: 'unavailable' };
    }
    if (
      answer.finalUrl !== request.url ||
      answer.status !== 200 ||
      answer.contentType?.split(';')[0]?.trim().toLowerCase() !== 'application/json' ||
      answer.via === 'browser'
    )
      return { kind: 'invalid' };
    const bytes = await ctx.bucket.getBytes(answer.cacheKey);
    if (!bytes) return { kind: 'unavailable' };
    const data = law.safeParse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
    if (!data.success) return { kind: 'invalid' };
    const d = data.data.result;
    if (
      d.lawId !== lawId ||
      d.locationId !== location ||
      d.activeDate > ctx.now.toISOString().slice(0, 10)
    )
      return { kind: 'invalid' };
    // The Senate's current-section payload can contain literal backslash-n
    // line wraps after JSON decoding. Decode only that known layout convention
    // on this field. Keep punctuation, omissions and unrecognised escapes
    // significant, and keep the hash of the unmodified response.
    const sectionText = d.text.replace(/(?<!\\)\\(?:r\\n|n)/gu, ' ');
    return { kind: 'ok', key: tightKey(sectionText), hash: answer.sha256, active: d.activeDate };
  } catch {
    return { kind: 'unavailable' };
  }
}

export async function crossCheckNyLaws(
  ctx: RunContext,
  state: string,
  probes: readonly GroundItem[],
  marks: Record<string, GroundedMark>,
): Promise<Check[]> {
  if (state !== 'NY' || !nyOpenLegKey(ctx.env)) return [];
  const seen = new Map<string, Outcome>();
  const checks: Check[] = [];
  let stop: 'limited' | 'denied' | undefined;
  for (const { path, node } of probes) {
    const url = node.source_url;
    if (!url.startsWith(nyPdfPrefix)) continue;
    const parts = section.exec(url.slice(nyPdfPrefix.length));
    if (!parts?.[1] || !parts[2] || parts[2].length > 25) continue;
    let read = seen.get(url);
    if (!read) {
      // Sequential reads through the normal host limiter, at most once per public section.
      read = stop ? { kind: stop } : await currentSection(ctx, parts[1], parts[2]);
      if (read.kind === 'limited' || read.kind === 'denied') stop = read.kind;
      seen.set(url, read);
    }
    const result =
      read.kind === 'ok'
        ? read.key.includes(tightKey(node.quote))
          ? 'agrees'
          : 'differs'
        : read.kind;
    const mark = marks[path];
    if (result === 'differs' && mark?.grounded) {
      // Resolve changes before moving a check date forward. Do not suppress the prior proof.
      marks[path] = { grounded: false, reason: 'not_found', checked_at: null, text_sha256: null };
    }
    checks.push({
      id: path,
      result,
      active_on: read.kind === 'ok' ? read.active : null,
      response_sha256: read.kind === 'ok' ? read.hash : null,
    });
  }
  return checks;
}
