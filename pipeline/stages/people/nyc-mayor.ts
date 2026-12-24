// A current directory establishes service, the certified recap identifies the regular
// election, and a separate city record establishes the oath. None substitutes for another.
import { createHash } from 'node:crypto';
import type { BResult } from '@citizenrun/shared';
import { load } from 'cheerio';
import { canonicalJson } from '../../lib/confidence.ts';
import type { Evidence } from '../../lib/confidence.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { TemplateOutput } from '../../templates/output.ts';
import { termStartDate } from '../../templates/term-start.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';

const office = 'ny-new-york-city-mayor';
const election = '2025-11-04';
const since = '2026-01-01';
const expires = '2029-12-31';
const book = 'https://a856-gbol.nyc.gov/GBOLWebsite/GreenBook/Details?orgId=3079';
const recap =
  'https://vote.nyc/sites/default/files/pdf/election_results/2025/20251104General%20Election/00000100000Citywide%20Mayor%20Citywide%20Recap.csv';

// The Mayor's Office biography and the citywide winner were reviewed together. Bind the
// oath to that entire certified contest, excluding only the read clock and local election FK.
// A changed return or another election requires a new review, never a projected start.
const oath: Evidence = {
  value: since,
  kind: 'page',
  source_url: 'https://www.nyc.gov/mayors-office',
  quote: 'was sworn in as Mayor of the City of New York on January 1st, 2026.',
  rule_citation: null,
  checked_at: '2026-12-21T06:47:15.000Z',
};
const reviewedContest = '2951ec2e65615c2317d78baeba6f3000323c1d82e15a1d2376436b2587d52140';

export function contestDigest(result: BResult): string {
  return createHash('sha256')
    .update(canonicalJson({ ...result, checked_at: null, election_key: null }))
    .digest('hex');
}

export type MayorTerm = {
  name: string;
  directoryElectionYear: string;
  since: Evidence;
  termEnd: Evidence[];
};

const words = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

// Accept only an exact full name or its dotted middle initial. Reject a second
// candidate sharing both outer names even if only one is marked as winner.
function sameName(name: string, full: string): boolean {
  const parts = words(full).split(' ');
  const middle = parts[1];
  if (parts.length !== 3 || !middle || !/^[a-z]+$/.test(middle)) return false;
  return (
    words(name) === words(full) ||
    words(name) === [parts[0], middle.slice(0, 1) + '.', parts[2]].join(' ')
  );
}

export function termsForMayor(
  proof: MayorTerm | null | undefined,
  ref: OfficeRefRow,
  name: string,
  start: string | null,
  end: string | null,
  today: string,
): MayorTerm | null {
  return proof &&
    mayorOffice(ref) &&
    words(name) === words(proof.name) &&
    today >= since &&
    today <= expires &&
    proof.termEnd[0]?.checked_at.slice(0, 10) === today &&
    (start === null || start === since) &&
    (end === null || end === expires || end === '2030-12-31')
    ? proof
    : null;
}

// Independently reviewed City statement, section III p.19 (PDF p.33). The city
// identifies the same incumbent with BOTH the actual start and length. This is a
// cross-check on the directory's inclusive expiration, never an S03 grounding.
const statement = {
  source_url:
    'https://www.nyc.gov/assets/investorrelations/downloads/pdf/go-bonds-statements/2027/nycgo-2027bc.pdf',
  quote:
    'the Mayor of the City, took office on January 1, 2026. The Mayor is elected in a general election for a four-year term',
  checked_at: '2026-12-21T06:50:24.000Z',
};

export function reviewedTerm(template: TemplateOutput | null, now: Date): Evidence | null {
  if (template?.state !== 'NY') return null;
  const entries = template.template.government_types.flatMap((type, i) =>
    type.offices.flatMap((item, j) =>
      type.key === 'city' && item.key === 'nyc-mayor'
        ? [{ item, path: 'government_types.' + String(i) + '.offices.' + String(j) }]
        : [],
    ),
  );
  const entry = entries[0];
  if (entries.length !== 1 || !entry || entry.item.schedule !== 'ny_muni_nyc') return null;
  const years = entry.item.term_years,
    start = entry.item.term_start;
  const dates = template.grounded[entry.path + '.term_start'],
    length = template.grounded[entry.path + '.term_years'];
  // The template's §4 text must still agree. An unavailable code host proves
  // nothing either way. A successful text check that no longer finds it vetoes.
  if (
    !dates ||
    !length ||
    dates.reason === 'not_found' ||
    length.reason === 'not_found' ||
    statement.checked_at > now.toISOString() ||
    years?.value !== 4 ||
    !start ||
    'kind' in start.value ||
    start.value.month !== 1 ||
    start.value.day !== 1 ||
    start.value.nth_weekday !== null ||
    start.value.year_offset !== 1 ||
    ![years, start].every(
      (node) =>
        node.source_url ===
          'https://codelibrary.amlegal.com/codes/newyorkcity/latest/NYCcharter/0-0-0-1' &&
        node.citation === 'New York City Charter § 4' &&
        node.quote ===
          'The mayor shall hold office for a term of 4 years commencing on the first day of January after each such election.',
    )
  )
    return null;
  const year = Number(election.slice(0, 4));
  if (
    termStartDate(start.value, year) !== since ||
    Date.parse(termStartDate(start.value, year + years.value)) !== Date.parse(expires) + 86_400_000
  )
    return null;
  return {
    ...statement,
    value: expires,
    kind: 'computed',
    rule_citation:
      'City of New York, FY 2027 Series B and C, § III, p. 19 (four years from January 1, 2026)',
  };
}

export function currentMayor(
  html: string,
  winner: string,
  now: Date,
): (Pick<MayorTerm, 'name' | 'directoryElectionYear'> & { end: Evidence }) | null {
  const $ = load(html);
  $('script,style,noscript,template,[hidden]').remove();
  const cells = $('._item-and-desc > .portlet-body > .row > div > table')
    .toArray()
    .map((e) => $(e).text().trim().replace(/\s+/g, ' '))
    .filter((t) => /^Mayor\s/.test(t));
  if (cells.length !== 1) return null;
  // The original Green Book entry prints 2029 in BOTH year positions. Never use
  // that election date. Retain its year in the stage check even after correction.
  const m =
    /^Mayor ([A-Za-z. -]+?)\s*, Mayor of the City of New York\. The 112th Mayor of the City of New York\. Elected at the general election held November 4, (2025|2029), (for a term of four years, expiring December 31, 2029\.)(?: Party Affiliation \([A-Za-z]+\))?$/.exec(
      cells[0] ?? '',
    );
  if (!m?.[1] || !m[2] || !m[3] || !sameName(m[1], winner)) return null;
  return {
    name: m[1],
    directoryElectionYear: m[2],
    end: {
      kind: 'dataset',
      value: expires,
      source_url: book,
      quote: m[3],
      rule_citation: null,
      checked_at: now.toISOString(),
    },
  };
}

function mayorOffice(ref: OfficeRefRow): boolean {
  return !(
    ref.slug !== office ||
    ref.identity !== 'census:194805|nyc-mayor|tiger:place:3651000' ||
    ref.origin !== 's04-expand' ||
    ref.template_key !== 'nyc-mayor' ||
    ref.jurisdiction_kind !== 'city' ||
    ref.jurisdiction_key !== 'census:194805' ||
    ref.district_key !== 'tiger:place:3651000' ||
    ref.office_type_id !== 'mayor' ||
    ref.schedule !== 'ny_muni_nyc' ||
    ref.seats !== 1 ||
    ref.party !== null ||
    ref.stagger.length ||
    ref.stagger_group !== null ||
    ref.term_years !== 4
  );
}

export function mayorReturn(
  ref: OfficeRefRow,
  results: readonly BResult[],
  now: Date,
  digest: string,
): string | null {
  if (!mayorOffice(ref)) return null;
  const cycle = ref.derived_cycle;
  if (
    cycle?.basis !== 'result' ||
    !cycle.checked_at ||
    cycle.checked_at.slice(0, 10) < election ||
    cycle.checked_at > now.toISOString() ||
    cycle.first !== 2025 ||
    cycle.every !== 4 ||
    cycle.citation.sourceUrl !== recap ||
    cycle.result_key !== office + '|' + election + '|general|'
  )
    return null;
  const latest = results.filter((r) => r.office_key === office && r.election_date >= election);
  const result = latest[0];
  if (
    latest.length !== 1 ||
    !result?.certified ||
    result.source_key !== cycle.result_key ||
    result.source_url !== recap ||
    result.election_date !== election ||
    result.kind !== 'general' ||
    result.party !== null ||
    !result.checked_at ||
    result.checked_at.slice(0, 10) < election ||
    result.checked_at > now.toISOString() ||
    contestDigest(result) !== digest
  )
    return null;
  const candidates = result.candidates ?? [];
  const winners = candidates.filter((c) => c.winner);
  const winner = winners[0];
  if (
    winners.length !== 1 ||
    !winner ||
    winner.party !== null ||
    winner.votes !== result.winner_votes
  )
    return null;
  const outer = (s: string) =>
    words(s)
      .split(' ')
      .filter((_, i, a) => i === 0 || i === a.length - 1)
      .join(' ');
  return candidates.filter((c) => outer(c.name) === outer(winner.name)).length === 1
    ? winner.name
    : null;
}

export async function readMayorTerm(
  ctx: RunContext,
  refs: readonly OfficeRefRow[],
  results: readonly BResult[],
  template: TemplateOutput | null,
): Promise<MayorTerm | null> {
  if (ctx.now.toISOString() < oath.checked_at || ctx.today > expires) return null;
  const matches = refs.filter((ref) => ref.slug === office);
  const ref = matches[0];
  if (matches.length !== 1 || !ref) return null;
  const winner = mayorReturn(ref, results, ctx.now, reviewedContest);
  const rule = reviewedTerm(template, ctx.now);
  if (!winner || !rule) return null;
  const found = await readCurrentMayor(ctx.fetcher, winner, ctx.now);
  return found
    ? {
        name: found.name,
        directoryElectionYear: found.directoryElectionYear,
        since: oath,
        termEnd: [found.end, rule],
      }
    : null;
}

export async function readCurrentMayor(
  fetcher: Pick<Fetcher, 'stream'>,
  winner: string,
  now: Date,
): Promise<ReturnType<typeof currentMayor>> {
  const chunks: Uint8Array[] = [];
  const response = await fetcher.stream(
    {
      url: book,
      class: 'adapter',
      state: 'NY',
      maxBytes: 350_000,
      followRedirect: () => false,
      transientStream: true,
    },
    async (stream, meta) => {
      if (meta.contentType?.split(';')[0]?.trim().toLowerCase() !== 'text/html') return 'abort';
      for await (const chunk of stream) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (
    response.kind !== 'streamed' ||
    response.aborted ||
    response.status !== 200 ||
    response.finalUrl !== book
  )
    return null;
  return currentMayor(Buffer.concat(chunks).toString('utf8'), winner, now);
}
