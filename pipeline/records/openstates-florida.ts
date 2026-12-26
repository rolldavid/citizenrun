// The Florida Senate's ByVersion view binds the posted date, full version
// caption and document link. Match every Open States ByCategory note to it.
// A vote, action or a PDF's modification timestamp never supplies a date.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { systemClock } from '../lib/fetch/clock.ts';
import type { Clock } from '../lib/fetch/clock.ts';
import type { RunContext } from '../lib/runner.ts';
import { billPageUrl } from './daily/parsers/native/fl-votes.ts';
import { bump, fullDate } from './openstates-build.ts';
import type { Counts, RawBill } from './openstates-build.ts';
import type { RecordsMeasureRow } from './rows.ts';
import type { ClassifiedRollCall, DatedVersion, VersionRow } from './types.ts';

type Subject = Pick<
  RecordsMeasureRow,
  | 'source_key'
  | 'source_url'
  | 'body_key'
  | 'scope'
  | 'identifier'
  | 'session'
  | 'measure_type'
  | 'summary_sha256'
>;
type Vote = Pick<
  ClassifiedRollCall,
  'measure_key' | 'kind' | 'contest' | 'vote_date' | 'session' | 'body_key' | 'tally_only'
>;
type Source = Pick<RawBill, 'versions' | 'sources'>;
type Candidate = {
  year: string;
  number: string;
  prefix: string;
  url: string;
  codes: string[];
  votes: string[];
};
const limit = 160;
const clean = (s: string) => s.replace(/\s+/gu, ' ').trim();

function candidate(
  m: Subject,
  v: Pick<
    VersionRow,
    | 'source_key'
    | 'version_code'
    | 'text_basis'
    | 'text_sha256'
    | 'version_date'
    | 'dated_versions'
    | 'source_url'
  >,
  b: Source,
  votes: Vote[],
  today: string,
): Candidate | 'scope' | 'notes' {
  const year = m.session;
  const [, prefix, n] = /^([HS])B ([1-9]\d{0,3})$/.exec(m.identifier) ?? [];
  if (
    !prefix ||
    !n ||
    m.scope !== 'FL' ||
    m.measure_type !== 'bill' ||
    !/^20\d{2}$/.test(year) ||
    Number(year) < 2025 ||
    fullDate(today) !== today ||
    today.slice(0, 4) < year ||
    m.body_key !== (prefix === 'H' ? 'fl-house' : 'fl-senate') ||
    m.source_url !== 'https://flsenate.gov/Session/Bill/' + year + '/' + n + '/ByCategory' ||
    !b.sources.length ||
    b.sources.some((url) => url !== m.source_url) ||
    v.text_basis !== 'abstract' ||
    !m.summary_sha256 ||
    !/^[a-f0-9]{64}$/.test(m.summary_sha256) ||
    v.source_key !== m.source_key + '@' + v.version_code ||
    !/^t[a-f0-9]{12}$/.test(v.version_code) ||
    m.summary_sha256 !== v.text_sha256 ||
    v.version_date !== null ||
    v.dated_versions.length ||
    v.source_url !== null ||
    votes.some(
      (r) =>
        r.session !== year ||
        !['fl-house', 'fl-senate'].includes(r.body_key) ||
        r.vote_date.slice(0, 4) !== year ||
        r.vote_date > today ||
        fullDate(r.vote_date) !== r.vote_date,
    )
  )
    return 'scope';
  // Closed, enrolled bills only. No proposed, reprinted, engrossed or
  // conference text, unknown suffix, duplicate label or partly dated set.
  const labels = new Set(b.versions.map((r) => r.note));
  const count = b.versions.length;
  if (
    count < 2 ||
    count > 5 ||
    labels.size !== count ||
    b.versions.some((r) => r.date !== null && r.date !== '')
  )
    return 'notes';
  const codes = [
    'Filed',
    ...Array.from({ length: count - 2 }, (_, i) => 'c' + String(i + 1)),
    'er',
  ];
  if (codes.some((code) => !labels.has(prefix + ' ' + n + ' ' + code))) return 'notes';
  return {
    year,
    number: n,
    prefix,
    url: billPageUrl(Number(year), Number(n)) + '/ByVersion',
    codes,
    votes: votes.map((v) => v.vote_date),
  };
}

export function floridaChronology(
  html: string,
  bill: Candidate,
  today: string,
): DatedVersion[] | null {
  const $ = load(html);
  const { year, number: n, prefix, codes, votes } = bill;
  const title =
    (prefix === 'H' ? 'House' : 'Senate') + ' Bill ' + n + ' (' + year + ') - The Florida Senate';
  if (clean($('title').text()) !== title) return null;
  const list = $('ul.item_list').has('span.posted');
  const items = list.children('li');
  if (
    list.length !== 1 ||
    items.length !== codes.length + 1 ||
    items.first().attr('id') !== 'bill-history' ||
    list.find('span.posted').length !== codes.length
  )
    return null;
  const base = '/Session/Bill/' + year + '/' + n + '/BillText/';
  const snap = $('#snapshot a[href*="/BillText/"]');
  const snapshot = snap.toArray().map((a) => $(a).attr('href'));
  if (
    !snapshot.includes(base + 'er/PDF') ||
    snapshot.some((a) => a !== base + 'er/PDF' && a !== base + 'er/HTML')
  )
    return null;
  const result: DatedVersion[] = [];
  let last = '';
  for (const [i, code] of codes.entries()) {
    const item = items.eq(codes.length - i);
    const head = item.children('p.item_head');
    const posted = head.children('span.posted');
    const stamp = clean(posted.text());
    const [, mm, dd, yyyy] =
      /^Posted (\d{1,2})\/(\d{1,2})\/(\d{4}) at (?:[1-9]|1[012]):[0-5]\d [AP]M$/.exec(stamp) ?? [];
    if (!mm || !dd || !yyyy || head.length !== 1 || posted.length !== 1 || item.attr('id') !== code)
      return null;
    const date = [yyyy, mm.padStart(2, '0'), dd.padStart(2, '0')].join('-');
    if (
      fullDate(date) !== date ||
      date <= last ||
      date > today ||
      (yyyy !== year && (code !== 'Filed' || Number(year) - Number(yyyy) !== 1))
    )
      return null;
    const enrolled = code === 'er';
    const caption = enrolled
      ? 'Enrolled (Current Bill Version)'
      : i === 0
        ? 'Original Filed Version'
        : 'Committee Substitute ' + String(i);
    const id = 'CS/'.repeat(enrolled ? i - 1 : i) + prefix + 'B ' + n;
    if (clean(head.text()) !== id + ', ' + caption + ' ' + stamp) return null;
    const path = base + code + '/';
    // Statute citations below the version also link to individual pages of
    // the same PDF. They cannot stand in for a document or change its identity.
    const links = item
      .find('a[href*="/BillText/"]')
      .toArray()
      .map((a) => $(a).attr('href'))
      .filter(
        (href) => !href?.includes('#') || href.replace(/#page=[1-9]\d*$/, '') !== path + 'PDF',
      );
    if (
      !links.includes(path + 'PDF') ||
      new Set(links).size !== links.length ||
      links.some((s) => s !== path + 'PDF' && s !== path + 'HTML')
    )
      return null;
    // Preserve the exact dump note. The additional word is attested on this
    // specific document, never inferred from the suffix or a bill action.
    result.push({ date, note: prefix + ' ' + n + ' ' + code + (enrolled ? ' (Enrolled)' : '') });
    last = date;
  }
  const filed = result[0]?.date;
  if (
    !filed ||
    votes.some(
      (day) => day <= filed || day > last || result.slice(1, -1).some((r) => r.date === day),
    )
  )
    return null;
  return result;
}

type Input = {
  measures: readonly Subject[];
  versions: ReadonlyMap<
    string,
    Pick<
      VersionRow,
      | 'source_key'
      | 'version_code'
      | 'measure_key'
      | 'dated_versions'
      | 'version_date'
      | 'source_url'
      | 'text_basis'
      | 'text_sha256'
    >
  >;
  bills: ReadonlyMap<string, Source>;
  rolls: readonly Vote[];
  counts: Counts;
};
type Receipt = { dates: DatedVersion[]; url: string; sha256: string };
export async function floridaVersionEvidence(
  ctx: Pick<RunContext, 'today'> & {
    fetcher: Pick<RunContext['fetcher'], 'fetch'>;
    bucket: Pick<RunContext['bucket'], 'getBytes'>;
  },
  input: Input,
  clock: Clock = systemClock,
) {
  const out = new Map<string, Receipt>();
  const { measures, versions, bills, rolls, counts } = input;
  const byKey = new Map<string, Vote[]>();
  for (const r of rolls) {
    if (!r.measure_key || r.tally_only || r.contest !== 'contested' || r.kind !== 'passage')
      continue;
    const group = byKey.get(r.measure_key) ?? [];
    group.push(r);
    byKey.set(r.measure_key, group);
  }
  const jobs = new Map<string, { key: string; bill: Candidate } | null>();
  for (const m of measures) {
    const key = m.source_key;
    const v = versions.get(key);
    const b = bills.get(key.slice('openstates:'.length));
    const votes = byKey.get(key);
    if (!key.startsWith('openstates:') || !v || !b || v.measure_key !== key || !votes) continue;
    const bill = candidate(m, v, b, votes, ctx.today);
    if (typeof bill === 'string') {
      bump(counts, 'fl_version_hold_' + bill);
      continue;
    }
    if (jobs.has(bill.url)) {
      jobs.set(bill.url, null);
      bump(counts, 'fl_version_duplicate');
      continue;
    }
    jobs.set(bill.url, { key, bill });
  }
  let attempts = 0;
  for (const job of jobs.values()) {
    if (!job) continue;
    if (attempts >= limit) {
      bump(counts, 'fl_version_deferred');
      continue;
    }
    const { key, bill } = job;
    // fl-vote-records asks for 10 seconds between requests, in addition
    // to the common fetcher's host lock, limits, holds and refusal checks.
    if (attempts) await clock.sleep(10_000);
    attempts++;
    bump(counts, 'fl_version_reads');
    const r = await ctx.fetcher.fetch({
      url: bill.url,
      class: 'adapter',
      state: 'FL',
      maxBytes: 1_000_000,
      followRedirect: () => false,
    });
    if (
      r.kind !== 'ok' ||
      r.status !== 200 ||
      r.finalUrl !== bill.url ||
      r.contentType?.split(';')[0]?.trim().toLowerCase() !== 'text/html'
    ) {
      bump(counts, 'fl_version_unavailable');
      break;
    }
    const bytes = await ctx.bucket.getBytes(r.cacheKey);
    if (!bytes || createHash('sha256').update(bytes).digest('hex') !== r.sha256)
      throw Error('Unverified Florida bill version page');
    const dates = floridaChronology(Buffer.from(bytes).toString('utf8'), bill, ctx.today);
    if (!dates) {
      bump(counts, 'fl_version_hold_chronology');
      continue;
    }
    out.set(key, { dates, url: bill.url, sha256: r.sha256 });
    bump(counts, 'fl_version_bills');
    bump(counts, 'fl_version_dates', dates.length);
  }
  return out;
}
