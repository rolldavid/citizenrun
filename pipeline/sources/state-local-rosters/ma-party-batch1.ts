// Sitting Massachusetts state and local political party committee rosters:
// 1. Massachusetts Democratic Party — Town, City, and Ward Committee Chairs & Co-Chairs (M.G.L. c. 52, § 9)
// 2. Massachusetts Republican Party — City, Town, and Ward Committee Chairs (M.G.L. c. 52, § 9)
// 3. Massachusetts Republican Party — State Committee Leadership & District Members (M.G.L. c. 52, § 1)
// 4. Massachusetts Secretary of the Commonwealth (PD43+) — 2024 Certified Democratic State Committee Members (2024-2028 term)
// Drops all email addresses, mailto links, and phone/contact data at parse time.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = [
  'ma-democratic-local-committee-chairs',
  'ma-republican-local-committee-chairs',
  'ma-republican-state-committee',
  'ma-democratic-state-committee',
] as const;

const MASSDEMS_TWC_URL = 'https://www.massdems.org/townandwardcommittees';
const MASSGOP_RTC_URL = 'https://massgop.com/our-party/rtc-chairs/';
const MASSGOP_SC_URL = 'https://massgop.com/our-party/state-committee/';
const MA_ELECTIONSTATS_MAN_URL =
  'https://electionstats.state.ma.us/elections/search/year_from:2024/year_to:2024/office_id:521';
const MA_ELECTIONSTATS_WOMAN_URL =
  'https://electionstats.state.ma.us/elections/search/year_from:2024/year_to:2024/office_id:522';
const SEP = ' … ';

export const MA_DEMOCRATIC_LOCAL_COMMITTEE_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MA',
  name: 'Town and Ward Committees — Massachusetts Democratic Party',
  publisher: 'Massachusetts Democratic Party',
  url: MASSDEMS_TWC_URL,
  hosts: ['www.massdems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.massdems.org/privacy-policy',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party'],
  notes:
    'Sitting Massachusetts Democratic Town, City, and Ward Committee chairs and co-chairs (M.G.L. c. 52, § 9). Removes all mailto links and email segments at parse time.',
};

export const MA_REPUBLICAN_LOCAL_COMMITTEE_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'MA',
  name: 'City, Town, & Ward Committees — Massachusetts GOP',
  publisher: 'Massachusetts Republican Party',
  url: MASSGOP_RTC_URL,
  hosts: ['massgop.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://massgop.com/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party'],
  notes:
    'Sitting Massachusetts Republican City, Town, and Ward Committee chairs (M.G.L. c. 52, § 9). Reads only municipality/ward heading and chair name; ignores unorganized committees and drops all email elements.',
};

export const MA_REPUBLICAN_STATE_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'MA',
  name: 'State Committee — Massachusetts GOP',
  publisher: 'Massachusetts Republican Party',
  url: MASSGOP_SC_URL,
  hosts: ['massgop.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://massgop.com/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party'],
  notes:
    'Sitting Massachusetts Republican State Committee officers and elected State Senate district representatives (M.G.L. c. 52, § 1, 2024-2028 term). Strips honorifics and omits email links.',
};

export const MA_DEMOCRATIC_STATE_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'MA',
  name: 'PD43+ Certified 2024 Democratic State Committee Winners — Secretary of the Commonwealth',
  publisher: 'Secretary of the Commonwealth of Massachusetts',
  url: MA_ELECTIONSTATS_MAN_URL,
  hosts: ['electionstats.state.ma.us'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.mass.gov/terms-of-use',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party', 'termStart', 'termEnd'],
  notes:
    'Official certified March 5, 2024 Democratic Presidential Primary winners for Party State Committee Man (office_id 521) and Party State Committee Woman (office_id 522) across all 40 Massachusetts State Senate districts (four-year term 2024-2028).',
};

export const MA_PARTY_BATCH1_SOURCES: readonly DirectorySource[] = [
  MA_DEMOCRATIC_LOCAL_COMMITTEE_CHAIRS,
  MA_REPUBLICAN_LOCAL_COMMITTEE_CHAIRS,
  MA_REPUBLICAN_STATE_COMMITTEE,
  MA_DEMOCRATIC_STATE_COMMITTEE,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none|no\s+organized|no\s+candidates?|coming\s+soon|spot\s+could\s+be)\b/iu;

const HONORIFIC_RE =
  /^(?:(?:State\s+)?(?:Rep(?:resentative)?|Sen(?:ator)?|Congress(?:man|woman)|Councilor|Commissioner|Dr|Hon|Mr|Mrs|Ms|Rev)\.?)\s+/iu;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function maPartyPeriod(day: string): boolean {
  return validDay(day) && day >= '2024-04-01' && day < '2028-07-01';
}

function cleanPerson(raw: string): HolderName | null {
  let s = raw
    .replaceAll('\u00a0', ' ')
    .replace(/[‘’]/gu, "'")
    .replace(/[“”]/gu, '"')
    .replace(/\([^)]*\)/gu, ' ');
  // Normalize patterns like "John, JR Cowie" -> "John Cowie Jr."
  const midJr =
    /^([A-Za-z.'-]+),\s*(Jr\.?|Sr\.?|II|III|IV)\s+([A-Za-z.'-]+(?:\s+[A-Za-z.'-]+)*)$/iu.exec(
      words(s),
    );
  if (midJr?.[1] && midJr[2] && midJr[3]) {
    s = `${midJr[1]} ${midJr[3]} ${midJr[2]}`;
  }
  s = words(s.replace(/,\s*$/u, ''));
  for (let i = 0; i < 3; i++) {
    const next = words(s.replace(HONORIFIC_RE, ''));
    if (next === s) break;
    s = next;
  }
  // Remove trailing credentials like ", PhD" or ", Esq."
  s = words(s.replace(/,\s*(?:Ph\.?D\.?|M\.?D\.?|J\.?D\.?|Esq\.?|Ed\.?D\.?)$/iu, ''));
  if (!s || s.includes('@') || NON_INCUMBENT.test(s)) return null;
  const holder = holderName(s);
  if (!holder || holder.full !== s || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(s, holder)) return null;
  return holder;
}

function personId(holder: HolderName): string {
  return (
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '')
  );
}

async function fetchText(
  ctx: RunContext,
  key: string,
  url: string,
  maxBytes: number,
): Promise<string | DirectoryRead> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'MA',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > maxBytes) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(key, failureOf(url, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== url) {
    return { kind: 'fetch_error', directory: key, url };
  }
  return new TextDecoder().decode(Buffer.concat(parts));
}

export function parseMassDemsLocalChairs(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: MASSDEMS_TWC_URL } as const;
  if (!maPartyPeriod(day)) return invalid;

  const $ = load(html);
  if (!/Town and Ward Committees/iu.test(words($('title').text()))) return invalid;

  const titleBlocks = $('[data-field="title"]').toArray();
  const parsed: {
    readonly municipality: string;
    readonly role: string;
    readonly seat: string | null;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let totalRaw = 0;

  for (const titleEl of titleBlocks) {
    const municipality = words($(titleEl).find('h5').first().text());
    if (!municipality) continue;
    const valueEl = $(titleEl).next('[data-field="value"]');
    if (valueEl.length === 0) continue;

    for (const li of valueEl.find('li').toArray()) {
      const clone = $(li).clone();
      clone.find('a').remove();
      const rawLine = words(clone.text().replaceAll('\u00a0', ' '));
      if (!rawLine) continue;
      totalRaw++;

      // Strip everything from first pipe or email onward
      const beforePipe = words(rawLine.split('|')[0] ?? '');
      if (!beforePipe || beforePipe.includes('@')) continue;

      // Common patterns:
      // "Carol Dolan, Chair"
      // "Heather O'Brien, Ward 1 Co-Chair"
      // "Bob Isadore Chair"
      // "Jane Doe, Acting Chair" (filtered by NON_INCUMBENT)
      let rawName = '';
      let rawRole = 'Chair';
      const commaIdx = beforePipe.indexOf(',');
      if (commaIdx > 0) {
        const left = words(beforePipe.slice(0, commaIdx));
        const right = words(beforePipe.slice(commaIdx + 1));
        if (/^(?:Jr\.?|Sr\.?|II|III|IV)\b/iu.test(right)) {
          // Suffix after first comma, e.g. "John Smith, Jr., Ward 2 Chair"
          const secondComma = right.indexOf(',');
          if (secondComma > 0) {
            rawName = words(left + ', ' + right.slice(0, secondComma));
            rawRole = words(right.slice(secondComma + 1));
          } else {
            const roleMatch = /^((?:Jr\.?|Sr\.?|II|III|IV))\s+(.+)$/iu.exec(right);
            if (roleMatch?.[1] && roleMatch[2]) {
              rawName = words(left + ' ' + roleMatch[1]);
              rawRole = words(roleMatch[2]);
            }
          }
        } else {
          rawName = left;
          rawRole = right;
        }
      } else {
        const roleMatch =
          /^(.+?)\s+((?:Ward\s+\w+\s+)?(?:Co-?)?Chair(?:man|woman|person)?)$/iu.exec(beforePipe);
        if (roleMatch?.[1] && roleMatch[2]) {
          rawName = words(roleMatch[1]);
          rawRole = words(roleMatch[2]);
        }
      }

      if (!rawName || !rawRole || NON_INCUMBENT.test(rawRole)) continue;
      const holder = cleanPerson(rawName);
      if (!holder) continue;

      const wardMatch = /\b(Ward\s+[A-Z0-9-]+)\b/iu.exec(rawRole);
      const seat = wardMatch?.[1] ? `${municipality} — ${words(wardMatch[1])}` : municipality;
      const officeTitle = /Co-?Chair/iu.test(rawRole)
        ? 'Democratic Town/Ward Committee Co-Chair'
        : 'Democratic Town/Ward Committee Chair';

      parsed.push({
        municipality,
        role: officeTitle,
        seat,
        holder,
        quote: [municipality, holder.full, rawRole].join(SEP),
      });
    }
  }

  if (parsed.length < 10) return invalid;

  const seen = new Set<string>();
  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    const dedup =
      item.municipality.toLowerCase() +
      ':' +
      (item.seat ?? '').toLowerCase() +
      ':' +
      personId(item.holder);
    if (seen.has(dedup)) continue;
    seen.add(dedup);
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'MA',
        kind: null,
        name: `${item.municipality} Democratic Committee`,
        county: null,
      },
      officeTitle: item.role,
      seat: item.seat,
      holder: item.holder,
      party: 'democratic',
      sourceUrl: MASSDEMS_TWC_URL,
      quote: item.quote,
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 1, droppedContact, Math.max(0, totalRaw - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export function parseMassGopLocalChairs(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: MASSGOP_RTC_URL } as const;
  if (!maPartyPeriod(day)) return invalid;

  const $ = load(html);
  if (!/City, Town, & Ward Committees/iu.test(words($('title').text()))) return invalid;

  const parsed: {
    readonly locality: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let totalRaw = 0;

  $('h3').each((_, h3) => {
    const locality = words($(h3).text());
    if (!locality || /contact your local committee/iu.test(locality)) return;
    const chairEl = $(h3).parent().find('p.rtc-chair').first();
    if (chairEl.length === 0) return;
    totalRaw++;
    const rawChair = words(chairEl.text());
    if (!rawChair || NON_INCUMBENT.test(rawChair)) return;
    const holder = cleanPerson(rawChair);
    if (!holder) return;
    parsed.push({
      locality,
      holder,
      quote: [locality, holder.full, 'Chair'].join(SEP),
    });
  });

  if (parsed.length < 10) return invalid;

  const seen = new Set<string>();
  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    const dedup = item.locality.toLowerCase() + ':' + personId(item.holder);
    if (seen.has(dedup)) continue;
    seen.add(dedup);
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'MA',
        kind: null,
        name: `${item.locality} Republican Committee`,
        county: null,
      },
      officeTitle: 'Republican City/Town/Ward Committee Chair',
      seat: item.locality,
      holder: item.holder,
      party: 'republican',
      sourceUrl: MASSGOP_RTC_URL,
      quote: item.quote,
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 1, droppedContact, Math.max(0, totalRaw - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export function parseMassGopStateCommittee(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[2];
  const invalid = { kind: 'format', directory: key, url: MASSGOP_SC_URL } as const;
  if (!maPartyPeriod(day)) return invalid;

  const $ = load(html);
  if (!/State Committee/iu.test(words($('title').text()))) return invalid;

  const unit = {
    state: 'MA',
    kind: null,
    name: 'Massachusetts Republican State Committee',
    county: null,
  } as const;

  const parsed: {
    readonly officeTitle: string;
    readonly seat: string | null;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let totalRaw = 0;

  // 1. Leadership cards
  $('.committee-leadership-section')
    .find('h3, h4')
    .each((_, h) => {
      const nameText = words($(h).text());
      const roleText = words($(h).prev('p').text());
      if (!nameText || !roleText) return;
      totalRaw++;
      const holder = cleanPerson(nameText);
      if (!holder || NON_INCUMBENT.test(roleText)) return;
      parsed.push({
        officeTitle: roleText,
        seat: null,
        holder,
        quote: ['State Committee Leadership', roleText, holder.full].join(SEP),
      });
    });

  // 2. Senate District State Committee Members
  $('.committee-members-section h3').each((_, h3) => {
    const district = words($(h3).text());
    if (!district) return;
    const card = $(h3).parent();
    card.find('strong').each((__, strong) => {
      const nameText = words($(strong).text());
      if (!nameText) return;
      totalRaw++;
      const holder = cleanPerson(nameText);
      if (!holder) return;
      parsed.push({
        officeTitle: 'State Committee Member',
        seat: district,
        holder,
        quote: ['State Committee', district, holder.full].join(SEP),
      });
    });
  });

  if (parsed.length < 10) return invalid;

  const seen = new Set<string>();
  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    const dedup =
      item.officeTitle.toLowerCase() +
      ':' +
      (item.seat ?? '').toLowerCase() +
      ':' +
      personId(item.holder);
    if (seen.has(dedup)) continue;
    seen.add(dedup);
    const row = directoryRow({
      directory: key,
      unit,
      officeTitle: item.officeTitle,
      seat: item.seat,
      holder: item.holder,
      party: 'republican',
      sourceUrl: MASSGOP_SC_URL,
      quote: item.quote,
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 1, droppedContact, Math.max(0, totalRaw - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

function parseElectionStatsWinners(
  html: string,
  expectedOffice: string,
  sourceUrl: string,
): {
  readonly seat: string;
  readonly officeTitle: string;
  readonly holder: HolderName;
  readonly sourceUrl: string;
  readonly quote: string;
}[] {
  const $ = load(html);
  const out: {
    readonly seat: string;
    readonly officeTitle: string;
    readonly holder: HolderName;
    readonly sourceUrl: string;
    readonly quote: string;
  }[] = [];

  $('#search_results_table > tbody > tr').each((_, tr) => {
    const tds = $(tr).children('td');
    if (tds.length < 5) return;
    const year = words(tds.eq(0).text());
    const office = words(tds.eq(1).text());
    const district = words(tds.eq(2).text());
    const stage = words(tds.eq(3).text());
    if (year !== '2024' || office !== expectedOffice || !/^Democratic Primary$/iu.test(stage)) {
      return;
    }
    const summaryText = words(tds.eq(4).text());
    const wonMatch = /^(.+?)\s+won(?:\s+\([^)]*\))?\s+against\b/iu.exec(summaryText);
    if (!wonMatch?.[1]) return;
    const holder = cleanPerson(wonMatch[1]);
    if (!holder || !district) return;
    out.push({
      seat: district,
      officeTitle: office,
      holder,
      sourceUrl,
      quote: ['2024 Democratic Primary', office, district, holder.full].join(SEP),
    });
  });

  return out;
}

export function parseMassDemsStateCommittee(
  manHtml: string,
  womanHtml: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[3];
  const invalid = { kind: 'format', directory: key, url: MA_ELECTIONSTATS_MAN_URL } as const;
  if (!maPartyPeriod(day)) return invalid;

  const parsed = [
    ...parseElectionStatsWinners(manHtml, 'Party State Committee Man', MA_ELECTIONSTATS_MAN_URL),
    ...parseElectionStatsWinners(
      womanHtml,
      'Party State Committee Woman',
      MA_ELECTIONSTATS_WOMAN_URL,
    ),
  ];

  if (parsed.length < 10) return invalid;

  const unit = {
    state: 'MA',
    kind: null,
    name: 'Massachusetts Democratic State Committee',
    county: null,
  } as const;

  const seen = new Set<string>();
  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    const dedup = item.officeTitle.toLowerCase() + ':' + item.seat.toLowerCase();
    if (seen.has(dedup)) continue;
    seen.add(dedup);
    const row = directoryRow({
      directory: key,
      unit,
      officeTitle: item.officeTitle,
      seat: item.seat,
      holder: item.holder,
      party: 'democratic',
      termStart: '2024-04-01',
      termEnd: '2028-04-01',
      sourceUrl: item.sourceUrl,
      quote: item.quote,
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 2, droppedContact, Math.max(0, parsed.length - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readMassDemsLocalChairs(ctx: RunContext): Promise<DirectoryRead> {
  if (!maPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: SOURCE_IDS[0], url: MASSDEMS_TWC_URL };
  }
  const body = await fetchText(ctx, SOURCE_IDS[0], MASSDEMS_TWC_URL, 3_000_000);
  if (typeof body !== 'string') return body;
  return parseMassDemsLocalChairs(body, ctx.today);
}

export async function readMassGopLocalChairs(ctx: RunContext): Promise<DirectoryRead> {
  if (!maPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: SOURCE_IDS[1], url: MASSGOP_RTC_URL };
  }
  const body = await fetchText(ctx, SOURCE_IDS[1], MASSGOP_RTC_URL, 2_000_000);
  if (typeof body !== 'string') return body;
  return parseMassGopLocalChairs(body, ctx.today);
}

export async function readMassGopStateCommittee(ctx: RunContext): Promise<DirectoryRead> {
  if (!maPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: SOURCE_IDS[2], url: MASSGOP_SC_URL };
  }
  const body = await fetchText(ctx, SOURCE_IDS[2], MASSGOP_SC_URL, 1_500_000);
  if (typeof body !== 'string') return body;
  return parseMassGopStateCommittee(body, ctx.today);
}

export async function readMassDemsStateCommittee(ctx: RunContext): Promise<DirectoryRead> {
  if (!maPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: SOURCE_IDS[3], url: MA_ELECTIONSTATS_MAN_URL };
  }
  const manHtml = await fetchText(ctx, SOURCE_IDS[3], MA_ELECTIONSTATS_MAN_URL, 2_000_000);
  if (typeof manHtml !== 'string') return manHtml;
  const womanHtml = await fetchText(ctx, SOURCE_IDS[3], MA_ELECTIONSTATS_WOMAN_URL, 2_000_000);
  if (typeof womanHtml !== 'string') return womanHtml;
  return parseMassDemsStateCommittee(manHtml, womanHtml, ctx.today);
}
