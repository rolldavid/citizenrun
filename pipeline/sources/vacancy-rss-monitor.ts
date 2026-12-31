// Free local-newspaper RSS/Atom feed prober and daily vacancy monitor (`data/discovered/vacancy-newspaper-rss-feeds.json`).
//
// Core invariants:
// 1. 100% free: probes standard RSS/Atom feed URLs once per newspaper host, marks working feeds vs
//    no-feed hosts, and reads working feeds daily with zero paid API calls.
// 2. Trigger-only semantics: a vacancy news item ONLY opens a follow-up check against the official
//    body's page (`changesHolderDirectly: false`). A newspaper article NEVER changes an officeholder
//    on its own.
// 3. State match & deduplication: syndicated copy sites repeat out-of-state articles. Every hit must
//    match the feed's registered state (or explicitly name a US state) and duplicate headlines across
//    hosts are deduplicated.
// 4. Non-blocking error isolation: every single host probe and feed fetch is isolated so a 404,
//    402 paywall, timeout, network failure, or malformed XML on one paper NEVER blocks other papers.
import { load } from 'cheerio';
import {
  allVacancyNewspaperHosts,
  loadHeldDiscoveriesSync,
  type HeldDiscoveriesIndex,
  type VacancyNewspaperCandidateHost,
  type VacancyNewspaperRssFeed,
} from '../lib/held-discoveries.ts';
import { isForbiddenDiscoveredHost } from '../lib/exa-discovered.ts';

export const STANDARD_RSS_PROBE_PATHS: readonly string[] = Object.freeze([
  '/feed/',
  '/rss.xml',
  '/feed',
  '/rss/',
  '/atom.xml',
  '/search/?f=rss&t=article&l=25',
]);

export type FeedProbeResponse = {
  readonly status: number;
  readonly contentType?: string | null;
  readonly body: string;
  readonly finalUrl?: string;
};

export type FeedFetcher = (url: string) => Promise<FeedProbeResponse>;

export type FeedProbeVerdict =
  | {
      readonly host: string;
      readonly status: 'working_feed';
      readonly feedUrl: string;
      readonly itemCount: number;
    }
  | { readonly host: string; readonly status: 'no_feed'; readonly triedPaths: number }
  | { readonly host: string; readonly status: 'refused'; readonly httpStatus: number }
  | { readonly host: string; readonly status: 'forbidden_host' }
  | { readonly host: string; readonly status: 'error'; readonly error: string };

export type VacancySignalKind = 'resignation' | 'death' | 'appointment' | 'sworn_in' | 'vacancy';

export type RssFeedItem = {
  readonly title: string;
  readonly link: string;
  readonly description: string;
  readonly publishedOn: string | null;
};

export type VacancyCheckTrigger = {
  readonly kind: 'trigger_official_body_check';
  /** A news item NEVER mutates an officeholder directly — it only opens an official check. */
  readonly changesHolderDirectly: false;
  readonly state: string;
  readonly signalKind: VacancySignalKind;
  readonly matchedPhrase: string;
  readonly bodyTerm: string;
  readonly feedHost: string;
  readonly feedUrl: string;
  readonly itemUrl: string;
  readonly headline: string;
  readonly publishedOn: string | null;
};

export type FeedScanHostStatus = {
  readonly host: string;
  readonly feedUrl: string;
  readonly status: 'ok' | 'http_error' | 'parse_error' | 'network_error' | 'forbidden_host';
  readonly itemsRead: number;
  readonly triggersEmitted: number;
  readonly error?: string;
};

export type VacancyRssMonitorReport = {
  readonly hostsAttempted: number;
  readonly hostsSucceeded: number;
  readonly hostsIsolatedErrors: number;
  readonly triggers: readonly VacancyCheckTrigger[];
  readonly hostStatuses: readonly FeedScanHostStatus[];
};

const STATE_NAME_TO_CODE: Readonly<Record<string, string>> = {
  alabama: 'AL',
  alaska: 'AK',
  arizona: 'AZ',
  arkansas: 'AR',
  california: 'CA',
  colorado: 'CO',
  connecticut: 'CT',
  delaware: 'DE',
  florida: 'FL',
  georgia: 'GA',
  hawaii: 'HI',
  idaho: 'ID',
  illinois: 'IL',
  indiana: 'IN',
  iowa: 'IA',
  kansas: 'KS',
  kentucky: 'KY',
  louisiana: 'LA',
  maine: 'ME',
  maryland: 'MD',
  massachusetts: 'MA',
  michigan: 'MI',
  minnesota: 'MN',
  mississippi: 'MS',
  missouri: 'MO',
  montana: 'MT',
  nebraska: 'NE',
  nevada: 'NV',
  'new hampshire': 'NH',
  'new jersey': 'NJ',
  'new mexico': 'NM',
  'new york': 'NY',
  'north carolina': 'NC',
  'north dakota': 'ND',
  ohio: 'OH',
  oklahoma: 'OK',
  oregon: 'OR',
  pennsylvania: 'PA',
  'rhode island': 'RI',
  'south carolina': 'SC',
  'south dakota': 'SD',
  tennessee: 'TN',
  texas: 'TX',
  utah: 'UT',
  vermont: 'VT',
  virginia: 'VA',
  washington: 'WA',
  'west virginia': 'WV',
  wisconsin: 'WI',
  wyoming: 'WY',
  'district of columbia': 'DC',
};

const CIVIC_BODY_RE =
  /\b(city\s+council|town\s+council|village\s+board|borough\s+council|school\s+board|board\s+of\s+education|county\s+commission(?:ers?)?|county\s+board|board\s+of\s+supervisors|board\s+of\s+trustees|board\s+of\s+directors|township\s+(?:board|trustees|supervisors)|select\s?board|alder(?:man|woman|person)|mayor|council\s?member|trustee|commissioner)\b/iu;

const SIGNAL_PATTERNS: readonly { readonly kind: VacancySignalKind; readonly re: RegExp }[] = [
  { kind: 'resignation', re: /\b(resign(?:s|ed|ing|ation)?|step(?:s|ped)?\s+down)\b/iu },
  { kind: 'death', re: /\b(died|dies|passed\s+away|death\s+of)\b/iu },
  { kind: 'sworn_in', re: /\b(sworn\s+in|takes?\s+oath\s+of\s+office)\b/iu },
  {
    kind: 'appointment',
    re: /\b(appointed\s+to|named\s+to\s+fill|fills?\s+(?:vacant|open)\s+seat)\b/iu,
  },
  {
    kind: 'vacancy',
    re: /\b(seat\s+vacant|vacant\s+seat|board\s+vacancy|council\s+vacancy|open\s+seat|recalled|removed\s+from\s+office)\b/iu,
  },
];

function parseIsoDate(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const isoMatch = /^(\d{4}-\d{2}-\d{2})/u.exec(trimmed);
  if (isoMatch?.[1] !== undefined) return isoMatch[1];
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

/** True when `body` looks like a valid RSS 2.0 or Atom XML feed containing items/entries. */
export function isXmlFeedPayload(body: string): boolean {
  const head = body.slice(0, 4096);
  return /<(?:rss\b|feed\b|rdf:RDF\b)/iu.test(head) && /<(?:item\b|entry\b)/iu.test(body);
}

/** Parses RSS 2.0 (`<item>`) and Atom (`<entry>`) XML feeds into normalized items. */
export function parseVacancyFeedXml(xml: string): readonly RssFeedItem[] {
  if (!isXmlFeedPayload(xml)) return [];
  const $ = load(xml, { xmlMode: true });
  const items: RssFeedItem[] = [];

  $('item').each((_, el) => {
    const title = $(el).find('title').first().text().replace(/\s+/gu, ' ').trim();
    const link = $(el).find('link').first().text().trim();
    const description = $(el).find('description').first().text().replace(/\s+/gu, ' ').trim();
    const pubDate = $(el).find('pubDate, dc\\:date').first().text().trim();
    if (title !== '' && /^https?:\/\//iu.test(link)) {
      items.push({ title, link, description, publishedOn: parseIsoDate(pubDate) });
    }
  });

  if (items.length === 0) {
    $('entry').each((_, el) => {
      const title = $(el).find('title').first().text().replace(/\s+/gu, ' ').trim();
      const link =
        $(el).find('link[rel="alternate"]').first().attr('href')?.trim() ??
        $(el).find('link').first().attr('href')?.trim() ??
        '';
      const description = $(el)
        .find('summary, content')
        .first()
        .text()
        .replace(/\s+/gu, ' ')
        .trim();
      const updated = $(el).find('published, updated').first().text().trim();
      if (title !== '' && /^https?:\/\//iu.test(link)) {
        items.push({ title, link, description, publishedOn: parseIsoDate(updated) });
      }
    });
  }

  return items;
}

/** Discovers `<link rel="alternate" type="application/rss+xml|application/atom+xml">` from HTML. */
export function extractAlternateFeedUrls(html: string, baseUrl: string): readonly string[] {
  const $ = load(html);
  const found: string[] = [];
  const seen = new Set<string>();
  $('link[rel~="alternate"][href]').each((_, el) => {
    const type = ($(el).attr('type') ?? '').toLowerCase();
    if (!type.includes('rss') && !type.includes('atom') && !type.includes('xml')) return;
    const href = ($(el).attr('href') ?? '').trim();
    if (href === '') return;
    try {
      const resolved = new URL(href, baseUrl);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return;
      if (!seen.has(resolved.href)) {
        seen.add(resolved.href);
        found.push(resolved.href);
      }
    } catch {
      // ignore invalid URL
    }
  });
  return found;
}

/**
 * Probes standard free RSS/Atom paths on a newspaper host with strict non-blocking error isolation.
 * Checks standard feed paths first, then falls back to HTML `<link rel="alternate">` discovery.
 */
export async function probeNewspaperFeed(
  host: string,
  fetchFn: FeedFetcher,
  opts: { readonly paths?: readonly string[] } = {},
): Promise<FeedProbeVerdict> {
  const cleanHost = host.trim().toLowerCase().replace(/\.+$/u, '');
  if (cleanHost === '' || isForbiddenDiscoveredHost(cleanHost, { allowParty: true })) {
    // Allow legitimate local newspapers (only block private DBs/social/BoardDocs/parked)
    if (
      cleanHost === '' ||
      /\b(?:boarddocs|ballotpedia|ballotready|cicerodata|legiscan|littlesis|facebook|twitter|linkedin|youtube|exa\.ai)\b/iu.test(
        cleanHost,
      )
    ) {
      return { host: cleanHost, status: 'forbidden_host' };
    }
  }

  const origin = `https://${cleanHost}`;
  const paths = opts.paths ?? STANDARD_RSS_PROBE_PATHS;
  let triedPaths = 0;

  for (const path of paths) {
    const candidateUrl = `${origin}${path}`;
    triedPaths += 1;
    try {
      const res = await fetchFn(candidateUrl);
      if (res.status === 402 || res.status === 403 || res.status === 451) {
        return { host: cleanHost, status: 'refused', httpStatus: res.status };
      }
      if (res.status >= 200 && res.status < 300) {
        const items = parseVacancyFeedXml(res.body);
        if (items.length > 0 || isXmlFeedPayload(res.body)) {
          return {
            host: cleanHost,
            status: 'working_feed',
            feedUrl: res.finalUrl ?? candidateUrl,
            itemCount: items.length,
          };
        }
      }
    } catch {
      // Isolated: continue probing remaining paths before concluding.
    }
  }

  // Fallback: inspect homepage `<link rel="alternate">` tags.
  try {
    const home = await fetchFn(`${origin}/`);
    if (home.status >= 200 && home.status < 300) {
      for (const altUrl of extractAlternateFeedUrls(home.body, `${origin}/`).slice(0, 3)) {
        triedPaths += 1;
        try {
          const res = await fetchFn(altUrl);
          if (res.status >= 200 && res.status < 300 && isXmlFeedPayload(res.body)) {
            return {
              host: cleanHost,
              status: 'working_feed',
              feedUrl: res.finalUrl ?? altUrl,
              itemCount: parseVacancyFeedXml(res.body).length,
            };
          }
        } catch {
          // continue
        }
      }
    }
  } catch (error) {
    return {
      host: cleanHost,
      status: 'error',
      error: error instanceof Error ? error.message : String(error),
    };
  }

  return { host: cleanHost, status: 'no_feed', triedPaths };
}

function mentionedStatesInText(text: string): Set<string> {
  const found = new Set<string>();
  const lower = text.toLowerCase();
  for (const [name, code] of Object.entries(STATE_NAME_TO_CODE)) {
    const re = new RegExp(`\\b${name.replace(/\s+/gu, '\\s+')}\\b`, 'iu');
    if (re.test(lower)) found.add(code);
  }
  // AP/postal abbreviations preceded by comma, e.g. "Springfield, IL"
  const abbrRe = /,\s*([A-Z]{2})\b/gu;
  for (const m of text.matchAll(abbrRe)) {
    const code = m[1];
    if (code !== undefined && Object.values(STATE_NAME_TO_CODE).includes(code)) {
      found.add(code);
    }
  }
  return found;
}

function resolveMatchedState(item: RssFeedItem, feedStates: readonly string[]): string | null {
  const text = `${item.title} ${item.description}`;
  const mentioned = mentionedStatesInText(text);

  if (feedStates.length === 1) {
    const only = feedStates[0];
    if (only === undefined) return null;
    // Reject cross-state syndicated stories that explicitly mention ONLY other states!
    if (mentioned.size > 0 && !mentioned.has(only)) return null;
    return only;
  }
  if (feedStates.length > 1) {
    const overlap = feedStates.filter((st) => mentioned.has(st));
    return overlap.length === 1 ? (overlap[0] ?? null) : null;
  }
  // Untagged feed: require an explicit single state mention in the story.
  return mentioned.size === 1 ? ([...mentioned][0] ?? null) : null;
}

/**
 * Extracts state-verified, deduplicated vacancy follow-up triggers from parsed RSS/Atom items.
 * Never mutates officeholders directly (`changesHolderDirectly: false`).
 */
export function detectVacancySignals(
  items: readonly RssFeedItem[],
  feed: VacancyNewspaperRssFeed,
  opts: { readonly sinceDate?: string } = {},
): readonly VacancyCheckTrigger[] {
  const out: VacancyCheckTrigger[] = [];
  const seenHeadlines = new Set<string>();

  for (const item of items) {
    if (
      opts.sinceDate !== undefined &&
      item.publishedOn !== null &&
      item.publishedOn < opts.sinceDate
    ) {
      continue;
    }
    const combined = `${item.title} ${item.description}`;
    const bodyMatch = CIVIC_BODY_RE.exec(combined);
    if (bodyMatch === null) continue;

    let signal: { readonly kind: VacancySignalKind; readonly phrase: string } | null = null;
    for (const candidate of SIGNAL_PATTERNS) {
      const m = candidate.re.exec(combined);
      if (m !== null) {
        signal = { kind: candidate.kind, phrase: m[0] };
        break;
      }
    }
    if (signal === null) continue;

    const matchedState = resolveMatchedState(item, feed.states);
    if (matchedState === null) continue;

    const normHeadline = item.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, ' ')
      .trim();
    const dedupeKey = `${matchedState}|${normHeadline}`;
    if (seenHeadlines.has(dedupeKey)) continue;
    seenHeadlines.add(dedupeKey);

    out.push({
      kind: 'trigger_official_body_check',
      changesHolderDirectly: false,
      state: matchedState,
      signalKind: signal.kind,
      matchedPhrase: signal.phrase,
      bodyTerm: bodyMatch[0],
      feedHost: feed.host,
      feedUrl: feed.feed_url,
      itemUrl: item.link,
      headline: item.title.slice(0, 240),
      publishedOn: item.publishedOn,
    });
  }
  return out;
}

/**
 * Runs the daily free newspaper RSS vacancy monitor with strict per-host error isolation.
 * Deduplicates syndicated headlines across hosts so copy sites never flood official checks.
 */
export async function runVacancyRssMonitor(
  feeds: readonly VacancyNewspaperRssFeed[],
  fetchFn: FeedFetcher,
  opts: { readonly sinceDate?: string } = {},
): Promise<VacancyRssMonitorReport> {
  const hostStatuses: FeedScanHostStatus[] = [];
  const allTriggers: VacancyCheckTrigger[] = [];
  const globalSeenHeadlines = new Set<string>();
  let hostsSucceeded = 0;
  let hostsIsolatedErrors = 0;

  for (const feed of feeds) {
    try {
      const res = await fetchFn(feed.feed_url);
      if (res.status < 200 || res.status >= 300) {
        hostsIsolatedErrors += 1;
        hostStatuses.push({
          host: feed.host,
          feedUrl: feed.feed_url,
          status: 'http_error',
          itemsRead: 0,
          triggersEmitted: 0,
          error: `HTTP ${String(res.status)}`,
        });
        continue;
      }
      if (!isXmlFeedPayload(res.body)) {
        hostsIsolatedErrors += 1;
        hostStatuses.push({
          host: feed.host,
          feedUrl: feed.feed_url,
          status: 'parse_error',
          itemsRead: 0,
          triggersEmitted: 0,
          error: 'response_not_rss_or_atom_xml',
        });
        continue;
      }
      const items = parseVacancyFeedXml(res.body);
      const signals = detectVacancySignals(items, feed, opts);
      let emitted = 0;
      for (const sig of signals) {
        const key = `${sig.state}|${sig.headline
          .toLowerCase()
          .replace(/[^a-z0-9]+/gu, ' ')
          .trim()}`;
        if (globalSeenHeadlines.has(key)) continue;
        globalSeenHeadlines.add(key);
        allTriggers.push(sig);
        emitted += 1;
      }
      hostsSucceeded += 1;
      hostStatuses.push({
        host: feed.host,
        feedUrl: feed.feed_url,
        status: 'ok',
        itemsRead: items.length,
        triggersEmitted: emitted,
      });
    } catch (error) {
      hostsIsolatedErrors += 1;
      hostStatuses.push({
        host: feed.host,
        feedUrl: feed.feed_url,
        status: 'network_error',
        itemsRead: 0,
        triggersEmitted: 0,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    hostsAttempted: feeds.length,
    hostsSucceeded,
    hostsIsolatedErrors,
    triggers: allTriggers,
    hostStatuses,
  };
}

/** Loads all registered newspaper feeds and untested candidate hosts for a state (or nationwide). */
export function loadVacancyMonitorInventory(
  opts: {
    readonly state?: string;
    readonly index?: HeldDiscoveriesIndex;
  } = {},
): {
  readonly workingFeeds: readonly VacancyNewspaperRssFeed[];
  readonly candidateHostsToProbe: readonly VacancyNewspaperCandidateHost[];
  readonly totalNewspapers: number;
} {
  const index = opts.index ?? loadHeldDiscoveriesSync();
  const { feeds, candidateHosts } = allVacancyNewspaperHosts(opts.state, index);
  const toProbe = candidateHosts.filter((c) => c.probe_status === 'untested');
  return {
    workingFeeds: feeds,
    candidateHostsToProbe: toProbe,
    totalNewspapers: feeds.length + candidateHosts.length,
  };
}
