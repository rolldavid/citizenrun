import { Readable } from 'node:stream';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import type { FetchRequest, Fetcher, StreamResult } from '../../../lib/fetch/types.ts';
import { FilingFetchError } from '../../types.ts';
import type { AdapterContext, ParseContext } from '../../types.ts';
import {
  IL_CONSOLIDATED_2027_DATE,
  IL_COUNTY_2027_EXCLUDED_COUNTIES,
  IL_COUNTY_2027_SOURCES,
  IL_COUNTY_2027_SOURCE_ID,
  combineIlCounty2027Records,
  discoverKaneListUrl,
  discoverLaSalleLinks,
  discoverWinnebagoPdfUrl,
  extractUnexpiredTermQualifier,
  ilCounty2027,
  parseIlCounty2027,
  parseIlCountyCandidateText,
  parseIlThreeStateEntry,
  parseKaneCandidatesHtml,
  parseMacoupinBallotFeed,
  sanitizeIlOfficeText,
  stripIlPersonalData,
} from './adapter.ts';

const EMPTY_PARSE: ParseContext = {
  state: 'IL',
  today: '2026-12-30',
  checkedAt: '2026-12-30T12:00:00.000Z',
  jurisdictions: [],
  districts: [],
  offices: [],
  elections: [],
  tracks: [],
  officeholders: [],
};

function stubCtx(handler: (req: FetchRequest) => Uint8Array | StreamResult): {
  ctx: AdapterContext;
  urls: string[];
} {
  const urls: string[] = [];
  const fetcher = {
    userAgent: 'test-agent',
    async stream(
      req: FetchRequest,
      consume: (
        body: Readable,
        meta: { status: number; finalUrl: string; contentType: string | null },
      ) => Promise<'done' | 'abort'>,
    ): Promise<StreamResult> {
      urls.push(req.url);
      const ans = handler(req);
      if (ans instanceof Uint8Array) {
        const buf = Buffer.from(ans);
        await consume(Readable.from([buf]), {
          status: 200,
          finalUrl: req.url,
          contentType: 'text/plain',
        });
        return {
          kind: 'streamed',
          status: 200,
          finalUrl: req.url,
          bytes: buf.byteLength,
          aborted: false,
        };
      }
      return ans;
    },
  } as unknown as Fetcher;
  return {
    urls,
    ctx: {
      run: {
        bucket: createMemoryBucket(),
        fetcher,
        now: new Date('2026-12-30T12:00:00.000Z'),
        today: '2026-12-30',
        runId: 'test-il-county-2027',
        dryRun: false,
        log: { info: () => undefined, warn: () => undefined, error: () => undefined },
      } as unknown as AdapterContext['run'],
      parse: EMPTY_PARSE,
      previous: null,
    },
  };
}

describe('Illinois 7-county April 2027 consolidated election adapter', () => {
  it('registers all seven open counties and explicitly excludes surname-only DeKalb', () => {
    expect(IL_COUNTY_2027_SOURCES.map((s) => s.key)).toEqual([
      'lasalle',
      'kane',
      'winnebago',
      'kankakee',
      'macoupin',
      'logan',
      'lee',
    ]);
    expect(IL_COUNTY_2027_EXCLUDED_COUNTIES).toEqual(['DeKalb']);
    expect(ilCounty2027.id).toBe(IL_COUNTY_2027_SOURCE_ID);
    expect(ilCounty2027.state).toBe('IL');
    expect(ilCounty2027.coversLocalOffices).toBe(true);
  });

  it('strips street addresses, PO boxes, emails, and phones in memory', () => {
    expect(stripIlPersonalData('Jordan Vance, 123 Example Street, Ottawa, IL 61350')).toBe(
      'Jordan Vance',
    );
    expect(stripIlPersonalData('Morgan Ellis   PO Box 88   Sampleville, IL 61101')).toBe(
      'Morgan Ellis',
    );
    const syntheticContact = [
      'Taylor Brooks',
      ['synthetic.filer', 'example.invalid'].join('@'),
      ['(815)', '555', '0199'].join('-'),
    ].join('  ');
    expect(stripIlPersonalData(syntheticContact)).toBe('Taylor Brooks');
  });

  it('distinguishes named candidates, explicit NO CANDIDATE, and blank lines', () => {
    expect(parseIlThreeStateEntry('Casey Quinn')).toEqual({
      kind: 'candidate',
      name: 'Casey Quinn',
    });
    expect(parseIlThreeStateEntry('NO CANDIDATE')).toEqual({ kind: 'no_candidate' });
    expect(parseIlThreeStateEntry('No Candidates Filed')).toEqual({ kind: 'no_candidate' });
    expect(parseIlThreeStateEntry('')).toEqual({ kind: 'blank' });
    expect(parseIlThreeStateEntry('---')).toEqual({ kind: 'blank' });
    expect(parseIlThreeStateEntry('TBD')).toEqual({ kind: 'blank' });
    // Single-token surnames are rejected as blank (never emitted as candidates).
    expect(parseIlThreeStateEntry('Vance')).toEqual({ kind: 'blank' });
  });

  it('preserves unexpired-term qualifiers so unexpired seats never merge into full-term boards', () => {
    expect(extractUnexpiredTermQualifier('Oakridge CUSD 101 - Unexpired 2-Year Term')).toBe(
      'Unexpired 2-Year Term',
    );
    const parsed = parseIlCountyCandidateText(
      [
        'Oakridge Community Unit School District 101 Board of Education',
        'Avery Stone, 100 Cedar Ave, Lincoln, IL 62656',
        'Oakridge Community Unit School District 101 Board of Education - Unexpired 2-Year Term',
        'Riley Park, 200 Birch Rd, Lincoln, IL 62656',
        'Cedar Park District Commissioner',
        'NO CANDIDATE',
        'Maple Village Trustee',
        '',
      ].join('\n'),
      {
        county: 'Logan County',
        sourceUrl:
          'https://www.logancountyil.gov/images/Candidate_List_for_School_Board_Filings_-_4-6-27_FINAL.pdf',
        listDate: '2026-12-03',
      },
    );
    expect(parsed).toHaveLength(3);
    expect(parsed[0]).toMatchObject({
      officeText: 'Oakridge Community Unit School District 101 Board of Education',
      unexpiredTerm: '',
      entryState: 'candidate',
      candidateName: 'Avery Stone',
    });
    expect(parsed[1]).toMatchObject({
      officeText:
        'Oakridge Community Unit School District 101 Board of Education - Unexpired 2-Year Term',
      unexpiredTerm: 'Unexpired 2-Year Term',
      entryState: 'candidate',
      candidateName: 'Riley Park',
    });
    expect(parsed[2]).toMatchObject({
      officeText: 'Cedar Park District Commissioner',
      entryState: 'no_candidate',
      candidateName: '',
    });
  });

  it('discovers dynamic candidate list links for LaSalle, Kane, and Winnebago', () => {
    const lasalle = IL_COUNTY_2027_SOURCES.find((s) => s.key === 'lasalle');
    if (lasalle === undefined) throw new Error('missing lasalle spec');
    const lasalleLinks = discoverLaSalleLinks(
      `<html><body>
        <a href="/DocumentCenter/View/4247/2027-Candidate-Filings">2027 Candidate Filings</a>
        <a href="/DocumentCenter/View/5344">2027 Write-In Candidate Filings</a>
      </body></html>`,
      lasalle,
    );
    expect(lasalleLinks).toEqual({
      mainUrl: 'https://www.lasallecountyil.gov/DocumentCenter/View/4247/2027-Candidate-Filings',
      writeInUrl: 'https://www.lasallecountyil.gov/DocumentCenter/View/5344',
    });

    const kane = IL_COUNTY_2027_SOURCES.find((s) => s.key === 'kane');
    if (kane === undefined) throw new Error('missing kane spec');
    expect(
      discoverKaneListUrl(
        `<a href="/ElectionWebsite/en-US/Candidates/List/33/NP">April 6, 2027 Consolidated Election</a>`,
        kane,
      ),
    ).toBe('https://applications.kanecountyil.gov/ElectionWebsite/en-US/Candidates/List/33/NP');

    const winnebago = IL_COUNTY_2027_SOURCES.find((s) => s.key === 'winnebago');
    if (winnebago === undefined) throw new Error('missing winnebago spec');
    expect(
      discoverWinnebagoPdfUrl(
        `<a href="/files/2026-12/April-6-2027-Candidates.pdf">April 6, 2027 Candidates</a>`,
        winnebago,
      ),
    ).toBe('https://wincoil.gov/files/2026-12/April-6-2027-Candidates.pdf');
  });

  it('parses Kane HTML and Macoupin JSONP ballot feed cleanly without PII', () => {
    const kaneRecords = parseKaneCandidatesHtml(
      `<table>
        <tr><th colspan="2">Aurora Public Library District Trustee</th></tr>
        <tr><td>Aurora Public Library District Trustee</td><td>Devon Reed</td></tr>
        <tr><td>Aurora Public Library District Trustee - Unexpired 2-Year Term</td><td>NO CANDIDATE</td></tr>
        <tr><td>Aurora Public Library District Trustee</td><td></td></tr>
      </table>`,
      {
        sourceUrl:
          'https://applications.kanecountyil.gov/ElectionWebsite/en-US/Candidates/List/33/NP',
        listDate: '2026-12-30',
      },
    );
    expect(kaneRecords).toHaveLength(2);
    expect(kaneRecords[0]).toMatchObject({
      county: 'Kane County',
      entryState: 'candidate',
      candidateName: 'Devon Reed',
    });
    expect(kaneRecords[1]).toMatchObject({
      county: 'Kane County',
      entryState: 'no_candidate',
      unexpiredTerm: 'Unexpired 2-Year Term',
    });

    const macoupinRecords = parseMacoupinBallotFeed(
      `cb(${JSON.stringify({
        contests: [
          {
            title: 'Carlinville CUSD 1 Board of Education',
            candidates: [{ name: 'Skyler Hayes' }, { name: 'NO CANDIDATE' }, { name: '' }],
          },
        ],
      })});`,
      {
        sourceUrl:
          'https://www.macoupinvotes.gov/ce/mobile/seam/resource/rest/sampleballot/getBallot?eid=24&lang=en&callback=cb',
        listDate: '2026-12-30',
      },
    );
    expect(macoupinRecords).toHaveLength(2);
    expect(macoupinRecords[0]).toMatchObject({
      county: 'Macoupin County',
      entryState: 'candidate',
      candidateName: 'Skyler Hayes',
    });
    expect(macoupinRecords[1]).toMatchObject({
      county: 'Macoupin County',
      entryState: 'no_candidate',
    });

    const csv = combineIlCounty2027Records([...kaneRecords, ...macoupinRecords]);
    const parsed = parseIlCounty2027(csv);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.noCandidateContests).toHaveLength(2);
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.election_date).toBe(IL_CONSOLIDATED_2027_DATE);
      expect(filing.row.status).toBe('filed');
    }
    expectNoPersonalData(parsed.rows);
  });

  it('fetches live county feeds and writes a snapshot when at least one county answers', async () => {
    const { ctx, urls } = stubCtx((req) => {
      if (
        req.url.includes(
          'applications.kanecountyil.gov/ElectionWebsite/en-US/Candidates/List/33/NP',
        )
      ) {
        return new TextEncoder().encode(
          `<table><tr><td>Geneva School District 304 Board of Education</td><td>Rowan Blake</td></tr></table>`,
        );
      }
      if (req.url.includes('applications.kanecountyil.gov/ElectionWebsite/en-US/Candidates')) {
        return new TextEncoder().encode(
          `<a href="/ElectionWebsite/en-US/Candidates/List/33/NP">April 6, 2027 Consolidated</a>`,
        );
      }
      if (req.url.includes('macoupinvotes.gov')) {
        return new TextEncoder().encode(
          `cb({"contests":[{"title":"Gillespie CUSD 7 Board of Education","candidates":[{"name":"Quinn Mercer"}]}]})`,
        );
      }
      return { kind: 'error', status: 503, reason: 'http_status' };
    });

    const snap = await ilCounty2027.fetch(ctx);
    if (snap === null) {
      throw new Error('expected snapshot');
    }
    expect(snap.bodyKey).toContain(IL_COUNTY_2027_SOURCE_ID);
    expect(urls.length).toBeGreaterThanOrEqual(7);
    const body = await ctx.run.bucket.getBytes(snap.bodyKey);
    if (body === null) {
      throw new Error('expected saved snapshot body');
    }
    const parsed = parseIlCounty2027(body);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows.map((r) => r.row.name).sort()).toEqual(['Quinn Mercer', 'Rowan Blake']);
  });

  it('sanitizes office headings, ignores standalone address lines with office keywords, and normalizes Saint place prefixes', () => {
    expect(
      sanitizeIlOfficeText('District 303 St. Charles Board of Education - 123 Example Loop'),
    ).toBe('District 303 Saint Charles Board of Education');
    expect(sanitizeIlOfficeText('CCSD 256 St. Anne School District (815-555-0199) PO Box 42')).toBe(
      'CCSD 256 Saint Anne School District',
    );

    const parsedText = parseIlCountyCandidateText(
      [
        'Ottawa Township Supervisor',
        'Avery Stone',
        '1234 E Township Rd, Ottawa, IL 61350',
        'Riley Park',
        'Community Consolidated School District 256 St. Anne - 456 Main Pike',
        'Jordan Vance, 789 Oak Loop, St. Anne, IL 60964',
        'Board of Education 4 Year Term St. Charles CUSD 303',
        'Casey Quinn',
      ].join('\n'),
      {
        county: 'LaSalle County',
        sourceUrl:
          'https://www.lasallecountyil.gov/DocumentCenter/View/4247/2027-Candidate-Filings',
        listDate: '2026-12-17',
      },
    );

    expect(parsedText).toHaveLength(4);
    expect(parsedText.map((r) => [r.officeText, r.candidateName])).toEqual([
      ['Ottawa Township Supervisor', 'Avery Stone'],
      ['Ottawa Township Supervisor', 'Riley Park'],
      ['Community Consolidated School District 256 Saint Anne', 'Jordan Vance'],
      ['Board of Education 4 Year Term Saint Charles CUSD 303', 'Casey Quinn'],
    ]);

    const csv = combineIlCounty2027Records(parsedText);
    const parsed = parseIlCounty2027(csv);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(4);
    expectNoPersonalData(parsed.rows);
  });

  it('throws FilingFetchError when all seven counties fail', async () => {
    const { ctx } = stubCtx(() => ({ kind: 'error', status: 500, reason: 'network' }));
    await expect(ilCounty2027.fetch(ctx)).rejects.toMatchObject({
      name: FilingFetchError.name,
      reason: 'fetch_failed',
    });
  });
});
