import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CT_SOTS_BASE_URL,
  CT_SOTS_REGISTER,
  CT_SOTS_REGIONAL_URL,
  ctStaleTownsByWinnerMatch,
  parseCtOfficerNames,
  parseCtRegionalSchoolBoards,
  parseCtRegisterTownPage,
  readCtSotsRegister,
  splitCtOfficerBlocks,
} from './ct-sots-register.ts';

function streamFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  responses: Readonly<
    Record<string, { readonly status?: number; readonly body: string } | 'challenge'>
  >,
): Fetcher & { readonly streamRequests: FetchRequest[] } {
  const base = fakeFetcher(bucket, {});
  const streamRequests: FetchRequest[] = [];
  return {
    ...base,
    streamRequests,
    async stream(req, consumer) {
      streamRequests.push(req);
      const ans = responses[req.url];
      if (ans === undefined) return { kind: 'error', status: 404, reason: 'http_status' };
      if (ans === 'challenge') return { kind: 'challenge', status: 403 };
      const status = ans.status ?? 200;
      const bytes = new TextEncoder().encode(ans.body);
      const result = await consumer(Readable.from([bytes]), {
        status,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status,
        bytes: bytes.byteLength,
        aborted: result === 'abort',
      };
    },
  };
}

const SAMPLE_TOWN_HTML = `<!doctype html>
<html>
<body>
<main>
  <p>Register and Manual Spring 2026</p>
  <h2>Choose The Town You Wish To View</h2>
  <p>TOWN OFFICERS.--Board of Selectmen.--First Selectman, Ignored Banner [R].</p>
  <h2>ANDOVER. Tolland County.</h2>
  <p>Tel., (860) 555-0101. P.O. Box 100, Andover 06000. clerk@example.test</p>
  <p>TOWN OFFICERS.--Board of Selectmen.--First Selectman, Jordan Example [R]; Morgan Sample [D]; Taylor Placeholder [R].
  Board of Education.--Casey Fiction [D], Chm.; Avery Testcase [R]; Quinn Synthetic [U]; Riley St. Pierre [D]; Skyler Mockup [R].
  Regional Board of Education.--Should Be Skipped [D].
  Town Clerk.--Devon Sample [R].
  Town Manager.--Ellis Appointed.
  Chief of Police.--Finley Patrol.
  Inland Wetlands Commission.--Harper Wetland [D].</p>

  <h2>HARTFORD. Hartford County.</h2>
  <p>CITY OFFICERS.--Mayor.--Avery Mayor [D].
  City Council.--Rowan Pres [D], Pres.; Cameron Clarke II [D]; Dakota Council [D]; Emerson Working [W].
  Corporation Counsel.--Logan Counsel.</p>

  <h2>BOROUGH OF BANTAM. Litchfield County.</h2>
  <p>BOROUGH OFFICERS.--Warden.--Parker Warden [R].
  Board of Burgesses.--Reese Burgess [D]; Sawyer Member [R]; Sidney Sample [U].</p>

  <h2>HADDAM. Middlesex County.</h2>
  <p>TOWN OFFICERS.--Board of Selectmen.--First Selectman, Stale First [R]; Stale Second [D].</p>
</main>
</body>
</html>`;

const SAMPLE_REGIONAL_HTML = `<!doctype html>
<html>
<body>
<main>
  <p>Register and Manual Spring 2026</p>
  <h3>Regional School District No. 1</h3>
  <p>Bd. Members.--Peyton Chair [D], Chm.; Kendall Board [R]; Hayden Member [D]; Drew Sample [R]; Blake Testcase [U]; Jamie Fiction [D]. Supt.--Toby Supt.</p>
  <h3>Region 2</h3>
  <p>Bd. Members.--Only One [D]; Too Few [R]. Supt.--Sam Hill.</p>
</main>
</body>
</html>`;

describe('Connecticut SOTS Register and Manual Section VII reader', () => {
  it('splits officer blocks while preserving St. surnames and abbreviations', () => {
    const blocks = splitCtOfficerBlocks(
      'Board of Selectmen.--First Selectman, Riley St. Pierre [D]; Morgan Sample [R]. Board of Finance.--Dana St. John [R], Chm.',
    );
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toContain('Riley St. Pierre');
    expect(blocks[1]).toContain('Dana St. John');
  });

  it('parses towns, consolidated cities, and boroughs while excluding appointed staff, stale towns, non-town headings, regional duplicates, and PII', () => {
    const parsed = parseCtRegisterTownPage(SAMPLE_TOWN_HTML, {
      sourceUrl: `${CT_SOTS_BASE_URL}towns---a-b`,
      readOn: '2026-12-24',
    });

    const summary = parsed.rows.map((r) => [
      r.unit.kind,
      r.unit.name,
      r.officeTitle,
      r.holder?.full,
      r.party,
      r.role,
    ]);

    expect(summary).toContainEqual([
      'town',
      'Andover',
      'First Selectman',
      'Jordan Example',
      'Republican',
      'First Selectman',
    ]);
    expect(summary).toContainEqual([
      'school_district',
      'Andover School District',
      'Board of Education Member',
      'Riley St. Pierre',
      'Democratic',
      null,
    ]);
    expect(summary).toContainEqual([
      'school_district',
      'Andover School District',
      'Board of Education Member',
      'Casey Fiction',
      'Democratic',
      'Chair',
    ]);
    expect(summary).toContainEqual([
      'city',
      'Hartford',
      'Mayor',
      'Avery Mayor',
      'Democratic',
      null,
    ]);
    expect(summary).toContainEqual([
      'borough',
      'Bantam',
      'Warden',
      'Parker Warden',
      'Republican',
      null,
    ]);
    expect(summary).toContainEqual([
      'borough',
      'Bantam',
      'Burgess',
      'Reese Burgess',
      'Democratic',
      null,
    ]);

    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toContain('Choose The Town');
    expect(serialized).not.toContain('Ignored Banner');
    expect(serialized).not.toContain('Should Be Skipped');
    expect(serialized).not.toContain('Ellis Appointed');
    expect(serialized).not.toContain('Finley Patrol');
    expect(serialized).not.toContain('Logan Counsel');
    expect(serialized).not.toContain('Harper Wetland');
    expect(serialized).not.toContain('Stale First');
    expect(serialized).not.toContain('555-0101');
    expect(serialized).not.toContain('example.test');
    expect(serialized).not.toContain('Box 100');
    expect(parsed.unread.some((line) => line.includes('Haddam'))).toBe(true);
  });

  it('parses linked strong/b town headings, loose-text towns, br-preceded headings, and boards after Representative Town Meeting', () => {
    const complexHtml = `<!doctype html><html><body><main>
      <p>Register and Manual Spring 2026</p>
      <p><a href="#farmington"><strong>FARMINGTON</strong></a>. Hartford County. TOWN OFFICERS. Town Council, Jordan Linked, Morgan Linked.--Board of Education, Taylor School, Casey School.</p>
      <p><a href="#glastonbury"><b>GLASTONBURY</b></a>. Hartford County. TOWN OFFICERS. Town Council, Avery Bold, Quinn Bold.</p>
      <p>PLAINVILLE. Hartford County. TOWN OFFICERS. Town Council, Riley Plain.<br>PLYMOUTH. Litchfield County. TOWN OFFICERS. Mayor, Skyler Plymouth.--Town Council, Devon Plymouth, Ellis Plymouth.</p>
      DARIEN. Fairfield County. TOWN OFFICERS. Board of Selectmen, 1st, Finley Darien, Harper Darien.--Representative Town Meeting, Ignored Rtm One, Ignored Rtm Two.--Board of Finance, Logan Finance, Parker Finance.--Board of Education, Reese Darien, Sawyer Darien.
      EASTFORD. Windham County. TOWN OFFICERS. Board of Selectmen, 1st, Sidney Eastford, Peyton Eastford.
      KILLINGWORTH. Middlesex County. TOWN OFFICERS. Board of Selectmen, 1st, Kendall Killing, Hayden Killing.
      PRESTON. New London County. TOWN OFFICERS. Board of Selectmen, 1st, Drew Preston, Blake Preston.
      WINCHESTER. (Consolidated Town and City of Winsted) Litchfield County. TOWN OFFICERS. Board of Finance, Jamie Winsted, Toby Winsted.
    </main></body></html>`;

    const parsed = parseCtRegisterTownPage(complexHtml, {
      sourceUrl: `${CT_SOTS_BASE_URL}towns---f-g`,
      readOn: '2026-12-29',
    });

    const summary = parsed.rows.map((r) => [
      r.unit.kind,
      r.unit.name,
      r.officeTitle,
      r.holder?.full,
    ]);
    expect(summary).toContainEqual(['town', 'Farmington', 'Council Member', 'Jordan Linked']);
    expect(summary).toContainEqual([
      'school_district',
      'Farmington School District',
      'Board of Education Member',
      'Taylor School',
    ]);
    expect(summary).toContainEqual(['town', 'Glastonbury', 'Council Member', 'Avery Bold']);
    expect(summary).toContainEqual(['town', 'Plainville', 'Council Member', 'Riley Plain']);
    expect(summary).toContainEqual(['town', 'Plymouth', 'Mayor', 'Skyler Plymouth']);
    expect(summary).toContainEqual(['town', 'Plymouth', 'Council Member', 'Devon Plymouth']);
    // Ensure Plymouth did not bleed into Plainville.
    expect(
      summary.some((entry) => entry[1] === 'Plainville' && entry[3] === 'Skyler Plymouth'),
    ).toBe(false);
    // Loose-text towns + boards listed after Representative Town Meeting in Darien.
    expect(summary).toContainEqual(['town', 'Darien', 'First Selectman', 'Finley Darien']);
    expect(summary).toContainEqual(['town', 'Darien', 'Board of Finance Member', 'Logan Finance']);
    expect(summary).toContainEqual([
      'school_district',
      'Darien School District',
      'Board of Education Member',
      'Reese Darien',
    ]);
    expect(JSON.stringify(parsed.rows)).not.toContain('Ignored Rtm');
    expect(summary).toContainEqual(['town', 'Eastford', 'First Selectman', 'Sidney Eastford']);
    expect(summary).toContainEqual(['town', 'Killingworth', 'First Selectman', 'Kendall Killing']);
    expect(summary).toContainEqual(['town', 'Preston', 'First Selectman', 'Drew Preston']);
    expect(summary).toContainEqual([
      'town',
      'Winchester',
      'Board of Finance Member',
      'Jamie Winsted',
    ]);
  });

  it('parses inline uppercase town headings including Shelton and Winchester and routes Board of Education to school districts', () => {
    const inlineHtml = `<!doctype html><html><body><main>
      <p>Register and Manual Spring 2026</p>
      <p>SHELTON. Fairfield County. CITY OFFICERS.--Mayor.--Jordan Shelton [R].
      Board of Education.--Morgan Shelton [R], Chm.; Taylor Shelton [D].</p>
      <p>WINCHESTER. (Consolidated Town and City of Winsted) Litchfield County.
      TOWN OFFICERS.--Board of Finance.--Casey Winsted [D]; Avery Winsted [R].
      Board of Assessment Appeals.--Quinn Winsted [D]; Riley Winsted [R].
      Constables.--Skyler Winsted [R]; Devon Winsted [D].</p>
    </main></body></html>`;

    const parsed = parseCtRegisterTownPage(inlineHtml, {
      sourceUrl: `${CT_SOTS_BASE_URL}towns---w`,
      readOn: '2026-12-24',
    });
    const summary = parsed.rows.map((r) => [
      r.unit.kind,
      r.unit.name,
      r.officeTitle,
      r.holder?.full,
    ]);
    expect(summary).toContainEqual(['city', 'Shelton', 'Mayor', 'Jordan Shelton']);
    expect(summary).toContainEqual([
      'school_district',
      'Shelton School District',
      'Board of Education Member',
      'Morgan Shelton',
    ]);
    expect(summary).toContainEqual([
      'town',
      'Winchester',
      'Board of Finance Member',
      'Casey Winsted',
    ]);
    expect(summary).toContainEqual([
      'town',
      'Winchester',
      'Board of Assessment Appeals Member',
      'Quinn Winsted',
    ]);
    expect(summary).toContainEqual(['town', 'Winchester', 'Constable', 'Skyler Winsted']);
  });

  it('parses regional school boards with colon, dash, and comma delimiters and holds undersized boards', () => {
    const parsed = parseCtRegionalSchoolBoards(SAMPLE_REGIONAL_HTML, {
      sourceUrl: CT_SOTS_REGIONAL_URL,
      readOn: '2026-12-24',
    });
    expect(parsed.rows).toHaveLength(6);
    expect(parsed.rows[0]?.unit).toEqual({
      state: 'CT',
      name: 'Regional School District 1',
      kind: 'school_district',
      county: null,
    });
    expect(parsed.rows[0]?.termYears).toBe(4);
    expect(parsed.rows[0]?.bodySize).toBe(6);
    expect(JSON.stringify(parsed.rows)).not.toContain('Toby Supt');
    expect(parsed.unread.some((line) => line.includes('Regional School District 2'))).toBe(true);

    const commaRegionalHtml = `<!doctype html><html><body><main>
      <p>Register and Manual Spring 2026</p>
      <p>Region 4. Bd. Members, Chm., Jordan Region [D]; Morgan Region [R]; Taylor Region [D]; Casey Region [R]; Avery Region [U]; Quinn Region [D]. Supt., Ignored Supt.</p>
    </main></body></html>`;
    const commaParsed = parseCtRegionalSchoolBoards(commaRegionalHtml, {
      sourceUrl: CT_SOTS_REGIONAL_URL,
      readOn: '2026-12-29',
    });
    expect(commaParsed.rows).toHaveLength(6);
    expect(commaParsed.rows.find((r) => r.holder?.full === 'Jordan Region')?.role).toBe('Chair');
    expect(commaParsed.rows[0]?.unit.name).toBe('Regional School District 4');
    expect(JSON.stringify(commaParsed.rows)).not.toContain('Ignored Supt');
  });

  it('flags towns as stale when fewer than 60% of recent ballot winners appear in Register rows', () => {
    const parsed = parseCtRegisterTownPage(
      `<!doctype html><html><body><main>
        <h2>ANDOVER. Tolland County.</h2>
        <p>TOWN OFFICERS.--Board of Selectmen.--First Selectman, Jordan Fresh [R]; Morgan Fresh [D]; Taylor Fresh [R].</p>
        <h2>ASHFORD. Tolland County.</h2>
        <p>TOWN OFFICERS.--Board of Selectmen.--First Selectman, Old Alpha [R]; Old Beta [D]; Taylor Shared [R].</p>
      </main></body></html>`,
      {
        sourceUrl: `${CT_SOTS_BASE_URL}towns---a-b`,
        readOn: '2026-12-29',
      },
    );
    const stale = ctStaleTownsByWinnerMatch(
      parsed.rows,
      new Map([
        ['Andover', ['Jordan Fresh', 'Morgan Fresh', 'Taylor Fresh']],
        ['Ashford', ['New Winner One', 'New Winner Two', 'Taylor Shared']],
      ]),
    );
    expect(stale.has('ashford')).toBe(true);
    expect(stale.has('andover')).toBe(false);
  });

  it('streams town and regional pages strictly in memory without caching to bucket', async () => {
    const bucket = createMemoryBucket();
    const fetcher = streamFetcher(bucket, {
      [`${CT_SOTS_BASE_URL}towns---a-b`]: { body: SAMPLE_TOWN_HTML },
      [CT_SOTS_REGIONAL_URL]: { body: SAMPLE_REGIONAL_HTML },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-24T12:00:00Z') });

    const result = await readCtSotsRegister(ctx, {
      slugs: ['towns---a-b'],
      includeRegional: true,
    });
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;

    expect(result.directory).toBe(CT_SOTS_REGISTER.key);
    expect(result.counts.documents).toBe(2);
    expect(result.rows.length).toBeGreaterThanOrEqual(20);
    expect(fetcher.streamRequests.every((r) => r.transientStream === true)).toBe(true);
    const keys: string[] = [];
    for await (const entry of bucket.list('')) keys.push(entry.key);
    expect(keys).toEqual([]);
  });

  it('returns refused immediately when the first page returns a challenge', async () => {
    const bucket = createMemoryBucket();
    const fetcher = streamFetcher(bucket, {
      [`${CT_SOTS_BASE_URL}towns---a-b`]: 'challenge',
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-24T12:00:00Z') });
    const result = await readCtSotsRegister(ctx, { slugs: ['towns---a-b'] });
    expect(result.kind).toBe('refused');
  });

  it('parses live Register comma-separated office blocks, strips comma alternates, and classifies all elected town boards', () => {
    const liveFormatHtml = `<!doctype html><html><body><main>
      <p>Register and Manual Spring 2026</p>
      <h2>ASHFORD. Tolland County.</h2>
      <p>TOWN OFFICERS. Town Clerk, Jordan Clerk.--Board of Selectmen, 1st, Morgan First, Taylor Select, Casey Silver-Sample.--Planning &amp; Zoning Commission, Avery Silver-Sample, Quinn Planner, Riley Planner; Alternates, Skip Alternate, Second Alternate.--Zoning Board of Appeals, Alice Parker, Robert Green, Dana White.--Library Board of Directors, Carol Stone, David Reed.--Police Commission, Helen Brooks, Thomas Gray.--Water Pollution Control Authority, Frank Miller, Linda Cole.</p>
    </main></body></html>`;

    const parsed = parseCtRegisterTownPage(liveFormatHtml, {
      sourceUrl: `${CT_SOTS_BASE_URL}towns---a-b`,
      readOn: '2026-12-27',
    });

    const summary = parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.role]);
    expect(summary).toContainEqual([
      'Ashford',
      'First Selectman',
      'Morgan First',
      'First Selectman',
    ]);
    expect(summary).toContainEqual(['Ashford', 'Selectman', 'Taylor Select', null]);
    expect(summary).toContainEqual([
      'Ashford',
      'Planning and Zoning Commission Member',
      'Quinn Planner',
      null,
    ]);
    expect(summary).toContainEqual([
      'Ashford',
      'Zoning Board of Appeals Member',
      'Alice Parker',
      null,
    ]);
    expect(summary).toContainEqual(['Ashford', 'Library Board Member', 'Carol Stone', null]);
    expect(summary).toContainEqual([
      'Ashford',
      'Police and Fire Commission Member',
      'Helen Brooks',
      null,
    ]);
    expect(summary).toContainEqual([
      'Ashford',
      'Sewer and Water Commission Member',
      'Frank Miller',
      null,
    ]);
    expect(JSON.stringify(parsed.rows)).not.toContain('Skip Alternate');
    expect(JSON.stringify(parsed.rows)).not.toContain('Second Alternate');
  });

  it('drops staff job titles behind a comma and the staff person in front of them while keeping elected members', () => {
    const sewer = parseCtOfficerNames(
      'Alice Fixture, Chm., Bob Staffperson, Business Mgr., Carol Operatorperson, Chief Operator, Dave Elected, Treas.',
    );
    expect(sewer.map((p) => [p.full, p.role])).toEqual([
      ['Alice Fixture', 'Chair'],
      ['Dave Elected', 'Treasurer'],
    ]);

    const library = parseCtOfficerNames(
      'Erin Trustee, Pres., Finley Stafflib, Head Librarian, Gray Trustee',
    );
    expect(library.map((p) => [p.full, p.role])).toEqual([
      ['Erin Trustee', 'President'],
      ['Gray Trustee', null],
    ]);

    const finance = parseCtOfficerNames(
      'Harper Member, Chm., Jordan Finperson, Financial Dir., Morgan Member',
    );
    expect(finance.map((p) => [p.full, p.role])).toEqual([
      ['Harper Member', 'Chair'],
      ['Morgan Member', null],
    ]);
  });
});
