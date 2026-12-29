// The Secretary of State directs readers to the public county profiles and
// the Judiciary at https://www.sos.arkansas.gov/elections/elected-officials.
// Use both. A circuit clerk is a different office from a county clerk.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { evaluateRosterTurnover } from '../../stages/local/roster-retention.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  words,
  failureOf,
  readFailure,
  holderName,
  type DirectoryRow,
  type DirectoryRead,
  type FetchFailure,
} from './types.ts';

const judgesUrl = 'https://arcourts.gov/directories/county-judge-clerk';
const clerksUrl = 'https://arcourts.gov/directories/circuit-clerks';
const titles = ['County Judge', 'County Circuit Clerk'] as const;
export const arCounties = (
  [
    ['05001', 'Arkansas', 'arkansas'],
    ['05003', 'Ashley', 'ashley'],
    ['05005', 'Baxter', 'baxter'],
    ['05007', 'Benton', 'benton'],
    ['05009', 'Boone', 'boone'],
    ['05011', 'Bradley', 'bradley'],
    ['05013', 'Calhoun', 'calhoun'],
    ['05015', 'Carroll', 'carroll'],
    ['05017', 'Chicot', 'chicot'],
    ['05019', 'Clark', 'clark'],
    ['05021', 'Clay', 'clay'],
    ['05023', 'Cleburne', 'cleburne'],
    ['05025', 'Cleveland', 'cleveland'],
    ['05027', 'Columbia', 'columbia'],
    ['05029', 'Conway', 'conway'],
    ['05031', 'Craighead', 'craighead'],
    ['05033', 'Crawford', 'crawford'],
    ['05035', 'Crittenden', 'crittenden'],
    ['05037', 'Cross', 'cross'],
    ['05039', 'Dallas', 'dallas'],
    ['05041', 'Desha', 'desha'],
    ['05043', 'Drew', 'drew'],
    ['05045', 'Faulkner', 'faulkner'],
    ['05047', 'Franklin', 'franklin'],
    ['05049', 'Fulton', 'fulton'],
    ['05051', 'Garland', 'garland'],
    ['05053', 'Grant', 'grant'],
    ['05055', 'Greene', 'greene'],
    ['05057', 'Hempstead', 'hempstead'],
    ['05059', 'Hot Spring', 'hot-spring'],
    ['05061', 'Howard', 'howard'],
    ['05063', 'Independence', 'independence'],
    ['05065', 'Izard', 'izard'],
    ['05067', 'Jackson', 'jackson'],
    ['05069', 'Jefferson', 'jefferson'],
    ['05071', 'Johnson', 'johnson'],
    ['05073', 'Lafayette', 'lafayette'],
    ['05075', 'Lawrence', 'lawrence'],
    ['05077', 'Lee', 'lee'],
    ['05079', 'Lincoln', 'lincoln'],
    ['05081', 'Little River', 'little-river'],
    ['05083', 'Logan', 'logan'],
    ['05085', 'Lonoke', 'lonoke'],
    ['05087', 'Madison', 'madison'],
    ['05089', 'Marion', 'marion'],
    ['05091', 'Miller', 'miller'],
    ['05093', 'Mississippi', 'mississippi'],
    ['05095', 'Monroe', 'monroe'],
    ['05097', 'Montgomery', 'montgomery'],
    ['05099', 'Nevada', 'nevada'],
    ['05101', 'Newton', 'newton'],
    ['05103', 'Ouachita', 'ouachita'],
    ['05105', 'Perry', 'perry'],
    ['05107', 'Phillips', 'phillips'],
    ['05109', 'Pike', 'pike'],
    ['05111', 'Poinsett', 'poinsett'],
    ['05113', 'Polk', 'polk'],
    ['05115', 'Pope', 'pope'],
    ['05117', 'Prairie', 'prairie'],
    ['05119', 'Pulaski', 'pulaski'],
    ['05121', 'Randolph', 'randolph'],
    ['05125', 'Saline', 'saline'],
    ['05127', 'Scott', 'scott'],
    ['05129', 'Searcy', 'searcy'],
    ['05131', 'Sebastian', 'sebastian'],
    ['05133', 'Sevier', 'sevier'],
    ['05135', 'Sharp', 'sharp'],
    ['05123', 'St. Francis', 'st-francis'],
    ['05137', 'Stone', 'stone'],
    ['05139', 'Union', 'union'],
    ['05141', 'Van Buren', 'van-buren'],
    ['05143', 'Washington', 'washington'],
    ['05145', 'White', 'white'],
    ['05147', 'Woodruff', 'woodruff'],
    ['05149', 'Yell', 'yell'],
  ] as const
).map(([fips, name, slug]) => ({
  fips,
  name,
  county: name + ' County',
  key: 'ar-' + fips + '-officials',
  url: 'https://www.arcounties.org/counties/' + slug + '/',
}));
type Site = (typeof arCounties)[number];
/** Arkansas county judge and circuit clerk 2025-2026 term end. */
export const AR_COUNTY_TERM_END = '2026-12-31';

export function arPeriod(day: string) {
  return day >= '2026-12-20';
}
/**
 * Per-row active term window plus the 60-day post-term-end hold window for undated listings.
 * Newly observed, result-confirmed, or refreshed-list rows remain active past day 60.
 */
export function arHoldPeriod(
  day: string,
  holdDays = 60,
  row?: {
    readonly firstSeenOn?: string | null;
    readonly readOn?: string | null;
    readonly confirmedByResult?: boolean;
    readonly contradictedByResult?: boolean;
    readonly listRefreshedAfterTermEnd?: boolean;
  },
): boolean {
  if (!arPeriod(day)) return false;
  return (
    evaluateRosterTurnover({
      termEnd: AR_COUNTY_TERM_END,
      today: day,
      holdDays,
      ...(row !== undefined ? row : {}),
    }).status !== 'expired'
  );
}
export function arOfficer(value: string) {
  if (
    /\b(?:office|county|vacant|vacancy|acting|elect|interim|commissioner|clerk|judge|district|sheriff|retired|deputy|temporary|pending|unknown|tbd|resigned|former|contact|treasurer|assessor|phone|address)\b/iu.test(
      value,
    )
  )
    return null;
  const person = holderName(value);
  return person?.first && person.last && person.full === value ? person : null;
}
export function arQuote(county: string, title: string, name: string) {
  return [county, title, name].join(' … ');
}
const norm = (s: string) => words(s).replaceAll('’', "'").toLowerCase();
type Book = Map<string, string | null>;
function put(index: Book, county: string, title: string, name: string) {
  const key = county + '|' + title;
  index.set(key, index.has(key) || !arOfficer(name) ? null : name);
}
export function arJudiciary(judges: string, clerks: string): Book | null {
  const index: Book = new Map();
  const j = load(judges);
  if (words(j('h1').text()) !== 'County Judges & County Clerks' || j('table').length !== 1)
    return null;
  for (const e of j('table tbody tr').toArray()) {
    const row = j(e),
      cells = row.children('td');
    if (cells.length !== 7) return null;
    const role = cells.eq(0);
    if (
      !role.hasClass('views-field-field-position-county-staff') ||
      !cells.eq(1).hasClass('views-field-title') ||
      !cells.eq(6).hasClass('views-field-field-county')
    )
      return null;
    if (words(role.text()) === 'Judge')
      put(index, words(cells.eq(6).text()), titles[0], words(cells.eq(1).text()));
  }
  const c = load(clerks);
  if (words(c('h1').text()) !== 'Circuit Clerks') return null;
  for (const e of c('table').toArray()) {
    const cap = c(e).children('caption');
    const county = words(cap.text());
    if (cap.length !== 1 || !county) return null;
    for (const row of c(e).find('tbody tr').toArray()) {
      const cells = c(row).children('td');
      if (cells.length !== 7 || !cells.eq(0).hasClass('views-field-title')) return null;
      put(index, county, titles[1], words(cells.eq(0).text()));
    }
  }
  return index;
}
export function arProfile(html: string, site: Site, book: Book, today: string): DirectoryRead {
  const { key: directory, url, county } = site;
  const $ = load(html);
  if (
    $('a')
      .toArray()
      .some((e) =>
        /\b(?:terms|conditions|disclaimer|use policy)\b/iu.test(
          $(e).text() + ' ' + ($(e).attr('href') ?? ''),
        ),
      )
  )
    return { kind: 'terms_refused', directory, sentence: 'County use policy requires review.' };
  const blocks = $('.content-grid p strong');
  if (
    words($('title').text()) !== site.name + ' | Association of Arkansas Counties' ||
    $('h2').filter((_, t) => words($(t).text()) === county).length !== 1 ||
    blocks.length === 0
  )
    return { kind: 'format', directory, url };
  const records: DirectoryRow[] = [];
  for (const title of titles) {
    const field = blocks.filter((_, t) => words($(t).text()) === title);
    const nodes = field.parent().contents().toArray();
    const name = nodes[2];
    if (
      field.length !== 1 ||
      nodes[0] !== field.get(0) ||
      !nodes[1] ||
      !('tagName' in nodes[1]) ||
      nodes[1].tagName !== 'br' ||
      name?.nodeType !== 3 ||
      !('data' in name) ||
      !nodes[3] ||
      !('tagName' in nodes[3]) ||
      nodes[3].tagName !== 'br'
    )
      continue;
    const stated = book.get(site.name + '|' + title),
      holder = arOfficer(words(name.data));
    if (!holder || !stated || norm(holder.full) !== norm(stated)) continue;
    records.push(
      directoryRow({
        directory,
        unit: { state: 'AR', name: county, kind: 'county', county: null },
        officeTitle: title,
        holder,
        sourceUrl: url,
        readOn: today,
        quote: arQuote(county, title, holder.full),
      }),
    );
  }
  const { rows, droppedContact } = cleanRows(records);
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, 2 - rows.length),
    unreadLines: [],
    failed: [],
    refused: [],
  };
}
async function readHtml(ctx: RunContext, url: string): Promise<string | FetchFailure> {
  const chunks: Uint8Array[] = [];
  const r = await ctx.fetcher.stream(
    {
      url,
      state: 'AR',
      class: 'adapter',
      transientStream: true,
      maxBytes: 500_000,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (r.kind !== 'streamed') return failureOf(url, r);
  if (r.status !== 200 || r.finalUrl !== url || r.aborted) return { kind: 'fetch_error', url };
  return Buffer.concat(chunks).toString('utf8');
}
async function readCourts(ctx: RunContext) {
  const judges = await readHtml(ctx, judgesUrl);
  if (typeof judges !== 'string') return judges;
  const clerks = await readHtml(ctx, clerksUrl);
  if (typeof clerks !== 'string') return clerks;
  const index = arJudiciary(judges, clerks);
  if (!index || arCounties.some((s) => titles.some((title) => !index.has(s.name + '|' + title))))
    return null;
  return index;
}
const courts = new WeakMap<RunContext, ReturnType<typeof readCourts>>();
export async function readArkansas(ctx: RunContext, site: Site): Promise<DirectoryRead> {
  const directory = site.key;
  if (!arPeriod(ctx.today)) return { kind: 'not_found', directory, url: site.url };
  const pending = courts.get(ctx) ?? readCourts(ctx);
  courts.set(ctx, pending);
  const book = await pending;
  if (!book) return { kind: 'format', directory, url: judgesUrl };
  if ('kind' in book) return readFailure(directory, book);
  const html = await readHtml(ctx, site.url);
  if (typeof html !== 'string') return readFailure(directory, html);
  return arProfile(html, site, book, ctx.today);
}
