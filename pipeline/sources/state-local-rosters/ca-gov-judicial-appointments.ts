// California judicial appointments from the Office of the Governor's public WordPress REST API
// (`www.gov.ca.gov/wp-json/wp/v2/posts?search=judicial%20appointments`).
//
// Under Cal. Const. art. VI, § 16, California Superior Court judges and appellate justices serve
// six-year/twelve-year terms, and unopposed Superior Court incumbents do not appear on the ballot
// (Cal. Elec. Code § 8203). Each Governor's judicial appointment release names both the newly
// appointed judge and the retired, resigned, elevated, or deceased judge whose seat is filled.
//
// Scope & safety guards:
// - Streams every paginated WordPress REST response strictly in memory (`transientStream: true`).
// - Tracks the chronological replacement graph across notices: extracts every departed/retired
//   predecessor judge and automatically drops earlier appointees who have themselves been
//   replaced, retired, or elevated in a newer release.
// - Strips all personal details (age, city of residence, party registration, compensation, and
//   contact information) immediately on parse and verifies every emitted row with `cleanRows`.
// - Enforces statutory per-court seat caps WITHOUT dropping an entire court when a court is
//   over-subscribed: retains the most recent appointments up to the court's cap and logs any
//   overflow seats in `unread`.
import { load } from 'cheerio';
import { nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { StoredDirectoriesSchema, readRosterState } from '../../stages/local/state.ts';
import { byteOrder, isoDatePrefix, parseJudgeName } from './judicial-helpers-batch2.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  FetchFailure,
  HolderName,
} from './types.ts';

export const SOURCE_IDS = ['ca-gov-judicial-appointments'] as const;

export const CA_GOV_JUDICIAL_API_BASE = 'https://www.gov.ca.gov/wp-json/wp/v2/posts';
export const CA_GOV_JUDICIAL_START_URL =
  'https://www.gov.ca.gov/wp-json/wp/v2/posts?search=judicial%20appointments&per_page=100&page=1&_fields=id,date,link,title,content';

export const CA_GOV_JUDICIAL_APPOINTMENTS: DirectorySource = {
  key: 'ca-gov-judicial-appointments',
  state: 'CA',
  name: 'Office of the Governor of California Judicial Appointments Releases',
  publisher: 'Office of the Governor of California',
  url: CA_GOV_JUDICIAL_START_URL,
  hosts: ['www.gov.ca.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termStart', 'selection', 'asOf'],
  notes:
    'Streams paginated California Governor judicial appointment press releases from the public WordPress REST API in memory (transientStream), dropping departed and superseded judges, stripping biographical/contact PII, and enforcing per-court seat caps without discarding an entire court on single-seat overflow.',
};

const MAX_JSON_BYTES = 5_000_000;
const MAX_PAGES = 10;
const MIN_APPOINTMENT_YEAR = 2021;
const IsoDateSchema = z.iso.date();

/** Authorized Superior Court judgeship caps across all 58 California counties (Judicial Council). */
export const CA_SUPERIOR_COURT_SEAT_CAPS: Readonly<Record<string, number>> = Object.freeze({
  alameda: 72,
  alpine: 2,
  amador: 2,
  butte: 11,
  calaveras: 2,
  colusa: 2,
  'contra costa': 40,
  'del norte': 2,
  'el dorado': 9,
  fresno: 46,
  glenn: 2,
  humboldt: 8,
  imperial: 10,
  inyo: 2,
  kern: 40,
  kings: 8,
  lake: 4,
  lassen: 2,
  'los angeles': 510,
  madera: 9,
  marin: 12,
  mariposa: 2,
  mendocino: 8,
  merced: 12,
  modoc: 2,
  mono: 2,
  monterey: 21,
  napa: 7,
  nevada: 6,
  orange: 128,
  placer: 16,
  plumas: 2,
  riverside: 82,
  sacramento: 66,
  'san benito': 2,
  'san bernardino': 80,
  'san diego': 134,
  'san francisco': 54,
  'san joaquin': 32,
  'san luis obispo': 14,
  'san mateo': 28,
  'santa barbara': 22,
  'santa clara': 82,
  'santa cruz': 13,
  shasta: 11,
  sierra: 2,
  siskiyou: 4,
  solano: 20,
  sonoma: 21,
  stanislaus: 22,
  sutter: 5,
  tehama: 4,
  trinity: 2,
  tulare: 21,
  tuolumne: 4,
  ventura: 31,
  yolo: 11,
  yuba: 5,
});

const CA_COUNTY_DISPLAY: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(
    Object.keys(CA_SUPERIOR_COURT_SEAT_CAPS).map((lower) => [
      lower,
      lower
        .split(' ')
        .map((part) => (part[0] ?? '').toUpperCase() + part.slice(1))
        .join(' '),
    ]),
  ),
);

const WpPostSchema = z.object({
  id: z.number().int(),
  date: z.string(),
  link: z.url(),
  title: z.object({ rendered: z.string() }),
  content: z.object({ rendered: z.string() }),
});

const WpPostsSchema = z.array(WpPostSchema);

export type CaGovWpPost = z.infer<typeof WpPostSchema>;

export type CaDepartedJudge = {
  readonly courtKey: string;
  readonly courtTitle: string;
  readonly name: string;
  readonly personKey: string;
  readonly replacedOn: string;
};

type ParsedAppointment = {
  readonly postId: number;
  readonly date: string;
  readonly link: string;
  readonly holder: HolderName;
  readonly personKey: string;
  readonly courtKey: string;
  readonly courtTitle: string;
  readonly bodyName: string;
  readonly role: string;
  readonly unit: {
    readonly state: 'CA';
    readonly name: string;
    readonly kind: 'county' | null;
    readonly county: null;
  };
  readonly cap: number;
  readonly predecessor: { readonly name: string; readonly personKey: string } | null;
};

/** Builds the paginated WordPress REST API URL for California judicial appointment notices. */
export function caGovJudicialPageUrl(page: number): string {
  return `${CA_GOV_JUDICIAL_API_BASE}?search=judicial%20appointments&per_page=100&page=${String(page)}&_fields=id,date,link,title,content`;
}

const JUDICIAL_POST_RE =
  /\b(?:judicial\s+appointment|superior\s+court|court\s+of\s+appeal|supreme\s+court)\b/iu;

const SUPERIOR_APPT_RE =
  /^([^,.;]{3,70}?)(?:,\s*\d{2,3})?(?:,\s*of\s+[^,.;]{2,50})?,\s+has\s+been\s+appointed\s+to\s+(?:serve\s+as\s+a\s+(?:Judge|Superior\s+Court\s+Judge)\s+(?:in|of|on)\s+the\s+|the\s+)([A-Za-z][A-Za-z ]{1,25}?)\s+County\s+Superior\s+Court\b/iu;

const APPELLATE_APPT_RE =
  /^([^,.;]{3,70}?)(?:,\s*\d{2,3})?(?:,\s*of\s+[^,.;]{2,50})?,\s+has\s+been\s+appointed\s+to\s+serve\s+as\s+(?:a|an)\s+(Presiding|Associate)\s+Justice\s+(?:of|in)\s+the\s+(First|Second|Third|Fourth|Fifth|Sixth)\s+District\s+Court\s+of\s+Appeal(?:,\s*Division\s+(One|Two|Three|Four|Five|Six|Seven|Eight|\d+))?/iu;

const SUPREME_APPT_RE =
  /^([^,.;]{3,70}?)(?:,\s*\d{2,3})?(?:,\s*of\s+[^,.;]{2,50})?,\s+has\s+been\s+appointed\s+to\s+serve\s+as\s+(?:a|an|the)?\s*(Chief|Associate)\s+Justice\s+of\s+the\s+Supreme\s+Court\s+of\s+California/iu;

const VACANCY_RE =
  /\bfills\s+the\s+vacancy\s+created\s+by\s+the\s+(?:retirement|resignation|elevation|passing|death|removal|appointment|departure)\s+of\s+(?:(?:the\s+)?(?:Presiding|Associate|Chief|Retired|Late)?\s*(?:Judge|Justice)\s+)?([A-Z][A-Za-z.'’ -]{2,60}?)(?=\.|,|;|\s+and\b|\s+who\b|\s+from\b|$)/iu;

const SUCCEEDING_RE =
  /\bsucceeding\s+(?:(?:the\s+)?(?:Presiding|Associate|Chief)?\s*(?:Judge|Justice)\s+)?([A-Z][A-Za-z.'’ -]{2,60}?)(?=\.|,|;|\s+who\b|$)/iu;

function extractPredecessor(
  paragraph: string,
): { readonly name: string; readonly personKey: string } | null {
  if (/\bfills\s+a\s+new\s+position\b/iu.test(paragraph)) return null;
  const match = VACANCY_RE.exec(paragraph) ?? SUCCEEDING_RE.exec(paragraph);
  const raw = match?.[1];
  if (!raw) return null;
  const parsed = parseJudgeName(raw);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  const pKey = nameKey(parsed.first, parsed.last);
  if (!pKey) return null;
  return { name: parsed.full, personKey: pKey };
}

function parseAppointmentParagraph(
  paragraph: string,
  meta: { readonly postId: number; readonly date: string; readonly link: string },
): ParsedAppointment | null {
  const text = words(paragraph);
  if (text.length < 30 || !/\bappointed\b/iu.test(text)) return null;

  const predecessor = extractPredecessor(text);

  const superior = SUPERIOR_APPT_RE.exec(text);
  if (superior?.[1] !== undefined && superior[2] !== undefined) {
    const countyKey = words(superior[2]).toLowerCase();
    const countyDisplay = CA_COUNTY_DISPLAY[countyKey];
    const cap = CA_SUPERIOR_COURT_SEAT_CAPS[countyKey];
    if (countyDisplay === undefined || cap === undefined) return null;

    const holder = parseJudgeName(superior[1]);
    if (holder === null || holder.first === null || holder.last === null) return null;
    const pKey = nameKey(holder.first, holder.last);
    if (!pKey) return null;

    return {
      postId: meta.postId,
      date: meta.date,
      link: meta.link,
      holder,
      personKey: pKey,
      courtKey: `superior:${countyKey}`,
      courtTitle: `${countyDisplay} County Superior Court Judge`,
      bodyName: `Superior Court of California, County of ${countyDisplay}`,
      role: 'Judge',
      unit: { state: 'CA', name: `${countyDisplay} County`, kind: 'county', county: null },
      cap,
      predecessor,
    };
  }

  const appellate = APPELLATE_APPT_RE.exec(text);
  if (appellate?.[1] !== undefined && appellate[2] !== undefined && appellate[3] !== undefined) {
    const holder = parseJudgeName(appellate[1]);
    if (holder === null || holder.first === null || holder.last === null) return null;
    const pKey = nameKey(holder.first, holder.last);
    if (!pKey) return null;

    const role = `${appellate[2]} Justice`;
    const district = appellate[3];
    const division = appellate[4] ? `, Division ${appellate[4]}` : '';
    const courtKey = `appellate:${district.toLowerCase()}:${(appellate[4] ?? 'all').toLowerCase()}`;
    return {
      postId: meta.postId,
      date: meta.date,
      link: meta.link,
      holder,
      personKey: pKey,
      courtKey,
      courtTitle: `Justice of the ${district} District Court of Appeal${division}`,
      bodyName: `California Court of Appeal, ${district} Appellate District${division}`,
      role,
      unit: { state: 'CA', name: 'California', kind: null, county: null },
      cap: appellate[4] ? 6 : 32,
      predecessor,
    };
  }

  const supreme = SUPREME_APPT_RE.exec(text);
  if (supreme?.[1] !== undefined && supreme[2] !== undefined) {
    const holder = parseJudgeName(supreme[1]);
    if (holder === null || holder.first === null || holder.last === null) return null;
    const pKey = nameKey(holder.first, holder.last);
    if (!pKey) return null;

    const role = `${supreme[2]} Justice`;
    return {
      postId: meta.postId,
      date: meta.date,
      link: meta.link,
      holder,
      personKey: pKey,
      courtKey: 'supreme:ca',
      courtTitle: `${role} of the Supreme Court of California`,
      bodyName: 'Supreme Court of California',
      role,
      unit: { state: 'CA', name: 'California', kind: null, county: null },
      cap: 7,
      predecessor,
    };
  }

  return null;
}

/**
 * Parses an array of California Governor WordPress judicial appointment posts into active sitting
 * judge `DirectoryRow` entries plus the set of departed/replaced judges. Drops any appointee
 * later named as retired/replaced/elevated, strips all biographical/contact PII, and caps any
 * over-subscribed court by keeping the most recent appointments up to the statutory bench size
 * without discarding the whole court.
 */
export function parseCaGovJudicialPosts(
  posts: readonly CaGovWpPost[],
  source: { readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly departedJudges: readonly CaDepartedJudge[];
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  const parsedAppointments: ParsedAppointment[] = [];
  const unread: string[] = [];

  for (const post of posts) {
    const date = isoDatePrefix(post.date);
    if (date === null || Number(date.slice(0, 4)) < MIN_APPOINTMENT_YEAR) continue;
    const titleText = words(load(post.title.rendered).text());
    const $ = load(post.content.rendered);
    const bodyText = words($.text());
    if (!JUDICIAL_POST_RE.test(titleText) && !JUDICIAL_POST_RE.test(bodyText)) continue;

    const paragraphs = $('p, li')
      .toArray()
      .map((el) => words($(el).text()))
      .filter((p) => p !== '');

    for (const para of paragraphs) {
      const appt = parseAppointmentParagraph(para, {
        postId: post.id,
        date,
        link: post.link,
      });
      if (appt !== null) {
        parsedAppointments.push(appt);
      }
    }
  }

  if (parsedAppointments.length === 0) return null;

  // Walk chronologically oldest -> newest so newer replacements supersede earlier appointees.
  parsedAppointments.sort((a, b) => byteOrder(a.date, b.date) || a.postId - b.postId);

  const departedMap = new Map<string, CaDepartedJudge>();
  const activeByCourt = new Map<string, Map<string, ParsedAppointment>>();

  for (const appt of parsedAppointments) {
    if (appt.predecessor !== null) {
      const depKey = `${appt.courtKey}|${appt.predecessor.personKey}`;
      departedMap.set(depKey, {
        courtKey: appt.courtKey,
        courtTitle: appt.courtTitle,
        name: appt.predecessor.name,
        personKey: appt.predecessor.personKey,
        replacedOn: appt.date,
      });
      // Remove the departed judge if they were previously appointed in an earlier notice.
      activeByCourt.get(appt.courtKey)?.delete(appt.predecessor.personKey);
      // Also remove if a Superior Court judge was elevated to an Appellate/Supreme court.
      if (!appt.courtKey.startsWith('superior:')) {
        for (const [cKey, courtMap] of activeByCourt.entries()) {
          if (cKey.startsWith('superior:')) {
            courtMap.delete(appt.personKey);
          }
        }
      }
    }

    const courtMap = activeByCourt.get(appt.courtKey) ?? new Map<string, ParsedAppointment>();
    courtMap.set(appt.personKey, appt);
    activeByCourt.set(appt.courtKey, courtMap);
  }

  // Enforce per-court statutory bench caps WITHOUT dropping a whole court if over-subscribed:
  // retain the most recent `cap` appointees and record any overflow entries in `unread`.
  const rows: DirectoryRow[] = [];
  for (const [courtKey, courtMap] of activeByCourt.entries()) {
    const entries = [...courtMap.values()].sort(
      (a, b) => byteOrder(b.date, a.date) || byteOrder(a.holder.full, b.holder.full),
    );
    const cap = entries[0]?.cap ?? 0;
    const kept = cap > 0 && entries.length > cap ? entries.slice(0, cap) : entries;
    if (cap > 0 && entries.length > cap) {
      unread.push(
        `court_seat_cap_trimmed:${courtKey}:kept_${String(kept.length)}_of_${String(entries.length)}`,
      );
    }

    for (const appt of kept) {
      rows.push(
        directoryRow({
          directory: CA_GOV_JUDICIAL_APPOINTMENTS.key,
          unit: appt.unit,
          officeTitle: appt.courtTitle,
          bodyName: appt.bodyName,
          holder: appt.holder,
          role: appt.role,
          termStart: appt.date,
          selection: 'appointed',
          sourceUrl: appt.link,
          quote: words(`${appt.holder.full} appointed ${appt.courtTitle} (${appt.date})`),
          asOf: appt.date,
          readOn: source.readOn,
        }),
      );
    }
  }

  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${(a.officeTitle ?? '').toLowerCase()}|${(a.holder?.full ?? '').toLowerCase()}`,
      `${b.unit.name.toLowerCase()}|${(b.officeTitle ?? '').toLowerCase()}|${(b.holder?.full ?? '').toLowerCase()}`,
    ),
  );

  const departedJudges = [...departedMap.values()].sort((a, b) =>
    byteOrder(`${a.courtKey}|${a.name}`, `${b.courtKey}|${b.name}`),
  );

  return { rows, departedJudges, unread };
}

async function streamWpPage(
  ctx: RunContext,
  url: string,
): Promise<
  | { readonly kind: 'ok'; readonly posts: readonly CaGovWpPost[]; readonly finalUrl: string }
  | { readonly kind: 'end' }
  | { readonly kind: 'error'; readonly failure: FetchFailure }
> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'CA',
      transientStream: true,
      maxBytes: MAX_JSON_BYTES,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || total + chunk.length > MAX_JSON_BYTES) return 'abort';
        chunks.push(chunk);
        total += chunk.length;
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    if (result.kind === 'error' && result.status === 400) return { kind: 'end' };
    return { kind: 'error', failure: failureOf(url, result) };
  }
  if (result.status === 400) return { kind: 'end' };
  if (result.aborted || result.status !== 200) {
    return { kind: 'error', failure: { kind: 'fetch_error', url } };
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  try {
    const json = JSON.parse(new TextDecoder('utf-8').decode(merged)) as unknown;
    const parsed = WpPostsSchema.safeParse(json);
    if (!parsed.success) return { kind: 'error', failure: { kind: 'fetch_error', url } };
    return { kind: 'ok', posts: parsed.data, finalUrl: result.finalUrl };
  } catch {
    return { kind: 'error', failure: { kind: 'fetch_error', url } };
  }
}

/**
 * True when a live judicial appointments response contains strictly fewer than half as many
 * appointment posts as the previous accepted run, which indicates a site handover or reset.
 */
export function hasInsufficientCaGovPosts(
  currentPostCount: number,
  priorPostCount: number,
): boolean {
  return priorPostCount >= 2 && currentPostCount * 2 < priorPostCount;
}

/**
 * Streams paginated California Governor judicial appointment notices strictly in memory
 * (`transientStream: true`) and returns active sitting appointees with departed judges removed.
 * Refuses an answer that drops below half of the prior accepted run's distinct appointment posts
 * so a governor-site handover never wipes previously recorded sitting judges.
 */
export async function readCaGovJudicialAppointments(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_GOV_JUDICIAL_APPOINTMENTS.key;
  const allPosts: CaGovWpPost[] = [];
  let documents = 0;

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const url = caGovJudicialPageUrl(page);
    const res = await streamWpPage(ctx, url);
    if (res.kind === 'end') break;
    if (res.kind === 'error') {
      if (page === 1) return readFailure(directory, res.failure);
      break;
    }
    documents += 1;
    if (res.posts.length === 0) break;
    allPosts.push(...res.posts);
    if (res.posts.length < 100) break;
  }

  if (allPosts.length === 0) {
    return { kind: 'format', directory, url: CA_GOV_JUDICIAL_START_URL };
  }

  const parsed = parseCaGovJudicialPosts(allPosts, { readOn: ctx.today });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: CA_GOV_JUDICIAL_START_URL };
  }

  const stored = await readRosterState(ctx, 'CA', 'directories', StoredDirectoriesSchema).catch(
    () => null,
  );
  const priorPostUrls = new Set(
    (stored?.payload.rows ?? [])
      .filter((row) => row.directory === directory)
      .map((row) => row.source_url),
  );
  const currentPostUrls = new Set(parsed.rows.map((row) => row.sourceUrl));
  if (hasInsufficientCaGovPosts(currentPostUrls.size, priorPostUrls.size)) {
    ctx.log.warn('local.ca_gov_judicial_posts_short', {
      directory,
      priorPosts: priorPostUrls.size,
      currentPosts: currentPostUrls.size,
      fetchedPosts: allPosts.length,
    });
    return { kind: 'format', directory, url: CA_GOV_JUDICIAL_START_URL };
  }

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
