// Wisconsin Legislature daily veto messages RSS reader:
// reads `https://docs.legis.wisconsin.gov/feed/<year>/related/veto_messages`, extracting full bill
// vetoes and partial/act vetoes with their veto date, bill identifier, and official message URL,
// and converts them into StateBillAction rows compatible with executiveActionsFromBillActions.
import { load } from 'cheerio';
import { IsoDateSchema } from '@citizenrun/shared';
import type { RunContext } from '../lib/runner.ts';
import type { StateBillAction } from '../records/executive-states.ts';

export const WI_VETO_FEED_HOST = 'docs.legis.wisconsin.gov';

/** Builds the Wisconsin Legislature veto messages RSS URL for a legislative session year (e.g. 2025, 2027). */
export function wiVetoMessagesUrl(sessionYear: number): string {
  if (!Number.isInteger(sessionYear) || sessionYear < 2011 || sessionYear > 2100) {
    throw new RangeError(`invalid Wisconsin session year: ${String(sessionYear)}`);
  }
  return `https://${WI_VETO_FEED_HOST}/feed/${String(sessionYear)}/related/veto_messages`;
}

export type WiVetoMessage = {
  readonly guid: string;
  /** Bill identifier from the document link or title, e.g. `AB 1027` or `SB 45`. */
  readonly billIdentifier: string;
  /** Compact code matching the URL tail, e.g. `AB1027`. */
  readonly billCode: string;
  /** Act number when the governor issued a partial/line-item veto on an enacted Act, e.g. `2025 Wisconsin Act 203`. */
  readonly actLabel: string | null;
  /** True when the message is a partial veto of an enacted Act rather than a full bill veto. */
  readonly isPartialVeto: boolean;
  /** Veto date (`YYYY-MM-DD`). */
  readonly vetoDate: string;
  /** Full RSS item title. */
  readonly title: string;
  /** Official HTTPS URL to the veto message document. */
  readonly url: string;
  /** Session year of the feed. */
  readonly sessionYear: number;
};

export class WiVetoFeedParseError extends Error {
  override readonly name = 'WiVetoFeedParseError';
}

function normalizeBillCode(raw: string): { code: string; identifier: string } | null {
  const m = /\b([AS]B)\s*0*(\d+)\b/iu.exec(raw.toUpperCase());
  if (m?.[1] === undefined || m[2] === undefined) return null;
  return { code: `${m[1]}${m[2]}`, identifier: `${m[1]} ${m[2]}` };
}

function parseVetoDate(title: string, updated: string, pubDate: string): string | null {
  const fromTitle = /(\d{4}-\d{2}-\d{2})\s*$/u.exec(title.trim());
  if (fromTitle?.[1] !== undefined && IsoDateSchema.safeParse(fromTitle[1]).success) {
    return fromTitle[1];
  }
  const fromUpdated = /^(\d{4}-\d{2}-\d{2})/u.exec(updated.trim());
  if (fromUpdated?.[1] !== undefined && IsoDateSchema.safeParse(fromUpdated[1]).success) {
    return fromUpdated[1];
  }
  const parsed = Date.parse(pubDate.trim());
  if (Number.isFinite(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return null;
}

/** Parses Wisconsin's veto messages RSS 2.0 XML into structured veto message entries. */
export function parseWiVetoMessagesFeed(xml: string, fallbackSessionYear = 2025): WiVetoMessage[] {
  if (!/<rss\b/iu.test(xml) || !/<channel\b/iu.test(xml)) {
    throw new WiVetoFeedParseError('not a Wisconsin veto RSS feed');
  }
  const $ = load(xml, { xmlMode: true });
  const out: WiVetoMessage[] = [];
  const seen = new Set<string>();

  $('item').each((_, item) => {
    const guid = $(item).find('guid').first().text().trim();
    const link = $(item).find('link').first().text().trim();
    const title = $(item).find('title').first().text().trim();
    const updated = $(item).find('a10\\:updated, updated').first().text().trim();
    const pubDate = $(item).find('pubDate').first().text().trim();

    if (!link.startsWith(`https://${WI_VETO_FEED_HOST}/`)) return;
    const urlMatch = /\/vetomessages\/(\d{4})\/([A-Z]+\d+)/iu.exec(link);
    const sessionYear = urlMatch?.[1] !== undefined ? Number(urlMatch[1]) : fallbackSessionYear;
    const bill = normalizeBillCode(urlMatch?.[2] ?? title);
    const vetoDate = parseVetoDate(title, updated, pubDate);
    if (bill === null || vetoDate === null) return;

    const actMatch = /^(\d{4}\s+Wisconsin\s+Act\s+\d+)\s*:/iu.exec(title);
    const actLabel = actMatch?.[1] ?? null;
    const isPartialVeto = actLabel !== null;
    const dedupeKey = `${String(sessionYear)}|${bill.code}|${vetoDate}|${isPartialVeto ? 'partial' : 'full'}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    out.push({
      guid: guid || dedupeKey,
      billIdentifier: bill.identifier,
      billCode: bill.code,
      actLabel,
      isPartialVeto,
      vetoDate,
      title,
      url: link,
      sessionYear,
    });
  });

  return out;
}

/**
 * Converts Wisconsin veto messages into `StateBillAction` rows for `executiveActionsFromBillActions`,
 * mapping each bill identifier (e.g. `AB 1027`) to its Open States `ocd-bill/...` id via `billIdByIdentifier`.
 */
export function wiVetoMessagesToStateActions(
  messages: readonly WiVetoMessage[],
  billIdByIdentifier: ReadonlyMap<string, string>,
): StateBillAction[] {
  const out: StateBillAction[] = [];
  for (const msg of messages) {
    const billId =
      billIdByIdentifier.get(msg.billIdentifier) ?? billIdByIdentifier.get(msg.billCode);
    if (billId === undefined) continue;
    out.push({
      billId,
      description: msg.title,
      date: msg.vetoDate,
      classification: [msg.isPartialVeto ? 'executive-veto-line-item' : 'executive-veto'],
      order: null,
    });
  }
  return out;
}

export type WiVetoMessagesRead =
  | { readonly status: 'ok'; readonly messages: readonly WiVetoMessage[]; readonly url: string }
  | { readonly status: 'refused' }
  | { readonly status: 'unavailable' };

/** Reads Wisconsin's veto messages RSS feed for `sessionYear` through the run context fetcher. */
export async function readWiVetoMessages(
  ctx: RunContext,
  sessionYear: number,
): Promise<WiVetoMessagesRead> {
  const url = wiVetoMessagesUrl(sessionYear);
  const result = await ctx.fetcher.fetch({ url, class: 'crawl' });
  if (
    result.kind === 'challenge' ||
    (result.kind === 'error' && result.status === 403) ||
    (result.kind === 'disallowed' && result.reason === 'blocked_host')
  ) {
    return { status: 'refused' };
  }
  if (result.kind !== 'ok') {
    return { status: 'unavailable' };
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  try {
    const messages = parseWiVetoMessagesFeed(
      bytes === null ? '' : Buffer.from(bytes).toString('utf8'),
      sessionYear,
    );
    return { status: 'ok', messages, url };
  } catch (error) {
    if (!(error instanceof WiVetoFeedParseError)) throw error;
    return { status: 'unavailable' };
  }
}
