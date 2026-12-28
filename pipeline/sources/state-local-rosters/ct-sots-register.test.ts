import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CT_SOTS_BASE_URL,
  CT_SOTS_REGISTER,
  CT_SOTS_REGIONAL_URL,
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
  <h2>ANDOVER. Tolland County.</h2>
  <p>Tel., (860) 742-7305. P.O. Box 328, Andover 06232. clerk@andoverct.org</p>
  <p>TOWN OFFICERS.--Board of Selectmen.--First Selectman, Jeffrey Maguire [R]; Paula King [D]; Adrian Mandeville [R].
  Board of Education.--Shannon Louden [D], Chm.; Gerard Cremé [R]; Celeste Willard [U]; Brian St. Pierre [D]; Caitlin Greenhouse [R].
  Regional Board of Education.--Should Be Skipped [D].
  Town Clerk.--Carol Lee [R].
  Town Manager.--Eric Anderson.
  Chief of Police.--John Patrol.
  Inland Wetlands Commission.--Wayne Marsh [D].</p>

  <h2>HARTFORD. Hartford County.</h2>
  <p>CITY OFFICERS.--Mayor.--Arunan Arulampalam [D].
  City Council.--Shirley Surgeon [D], Pres.; Thomas Clarke II [D]; Kelly Bilodeau [D]; Joshua Michtom [W].
  Corporation Counsel.--Howard Rifkin.</p>

  <h2>BOROUGH OF BANTAM. Litchfield County.</h2>
  <p>BOROUGH OFFICERS.--Warden.--Richard Sheldon [R].
  Board of Burgesses.--Curtis Banno [D]; Laura Mitchell [R]; David Park [U].</p>

  <h2>HADDAM. Middlesex County.</h2>
  <p>TOWN OFFICERS.--Board of Selectmen.--First Selectman, Robert McGarry [R]; Kate Anderson [D].</p>
</main>
</body>
</html>`;

const SAMPLE_REGIONAL_HTML = `<!doctype html>
<html>
<body>
<main>
  <p>Register and Manual Spring 2026</p>
  <h3>Regional School District No. 1</h3>
  <p>Bd. Members.--Patricia Mechare [D], Chm.; Jonathan Moore [R]; Jennifer Weigel [D]; Scott Fellows [R]; Keith Bond [U]; Margaret Rice [D]. Supt.--Lisa Carter.</p>
  <h3>Region 2</h3>
  <p>Bd. Members.--Only One [D]; Too Few [R]. Supt.--Sam Hill.</p>
</main>
</body>
</html>`;

describe('Connecticut SOTS Register and Manual Section VII reader', () => {
  it('splits officer blocks while preserving St. surnames and abbreviations', () => {
    const blocks = splitCtOfficerBlocks(
      'Board of Selectmen.--First Selectman, Brian St. Pierre [D]; Paula King [R]. Board of Finance.--Diane St. John [R], Chm.',
    );
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toContain('Brian St. Pierre');
    expect(blocks[1]).toContain('Diane St. John');
  });

  it('parses towns, consolidated cities, and boroughs while excluding appointed staff, stale towns, regional duplicates, and PII', () => {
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
      'Jeffrey Maguire',
      'Republican',
      'First Selectman',
    ]);
    expect(summary).toContainEqual([
      'school_district',
      'Andover School District',
      'Board of Education Member',
      'Brian St. Pierre',
      'Democratic',
      null,
    ]);
    expect(summary).toContainEqual([
      'school_district',
      'Andover School District',
      'Board of Education Member',
      'Shannon Louden',
      'Democratic',
      'Chair',
    ]);
    expect(summary).toContainEqual([
      'city',
      'Hartford',
      'Mayor',
      'Arunan Arulampalam',
      'Democratic',
      null,
    ]);
    expect(summary).toContainEqual([
      'borough',
      'Bantam',
      'Warden',
      'Richard Sheldon',
      'Republican',
      null,
    ]);
    expect(summary).toContainEqual([
      'borough',
      'Bantam',
      'Burgess',
      'Curtis Banno',
      'Democratic',
      null,
    ]);

    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toContain('Should Be Skipped');
    expect(serialized).not.toContain('Eric Anderson');
    expect(serialized).not.toContain('John Patrol');
    expect(serialized).not.toContain('Howard Rifkin');
    expect(serialized).not.toContain('Wayne Marsh');
    expect(serialized).not.toContain('Robert McGarry');
    expect(serialized).not.toContain('742-7305');
    expect(serialized).not.toContain('andoverct.org');
    expect(serialized).not.toContain('Box 328');
    expect(parsed.unread.some((line) => line.includes('Haddam'))).toBe(true);
  });

  it('parses inline uppercase town headings including Shelton and Winchester and routes Board of Education to school districts', () => {
    const inlineHtml = `<!doctype html><html><body><main>
      <p>Register and Manual Spring 2026</p>
      <p>SHELTON. Fairfield County. CITY OFFICERS.--Mayor.--Mark Lauretti [R].
      Board of Education.--Kathy Yolish [R], Chm.; Amy Romano [D].</p>
      <p>WINCHESTER. (Consolidated Town and City of Winsted) Litchfield County.
      TOWN OFFICERS.--Board of Finance.--Nora Mocarski [D]; Steven Sedlack [R].
      Board of Assessment Appeals.--Linda Groppo [D]; John Wiarda [R].
      Constables.--George Closson [R]; David Villa [D].</p>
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
    expect(summary).toContainEqual(['city', 'Shelton', 'Mayor', 'Mark Lauretti']);
    expect(summary).toContainEqual([
      'school_district',
      'Shelton School District',
      'Board of Education Member',
      'Kathy Yolish',
    ]);
    expect(summary).toContainEqual([
      'town',
      'Winchester',
      'Board of Finance Member',
      'Nora Mocarski',
    ]);
    expect(summary).toContainEqual([
      'town',
      'Winchester',
      'Board of Assessment Appeals Member',
      'Linda Groppo',
    ]);
    expect(summary).toContainEqual(['town', 'Winchester', 'Constable', 'George Closson']);
  });

  it('parses regional school boards with minimum five members and holds undersized boards', () => {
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
    expect(JSON.stringify(parsed.rows)).not.toContain('Lisa Carter');
    expect(parsed.unread.some((line) => line.includes('Regional School District 2'))).toBe(true);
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
      <p>TOWN OFFICERS. Town Clerk, Sherri Mutch.--Board of Selectmen, 1st, William Falletti, Roger Phillips, Cathryn Silver-Smith.--Planning &amp; Zoning Commission, Jeffrey Silver-Smith, Alex Hastillo, Mark Brault; Alternates, Skip Alternate, Second Alternate.--Zoning Board of Appeals, Alice Parker, Robert Green, Dana White.--Library Board of Directors, Carol Stone, David Reed.--Police Commission, Helen Brooks, Thomas Gray.--Water Pollution Control Authority, Frank Miller, Linda Cole.</p>
    </main></body></html>`;

    const parsed = parseCtRegisterTownPage(liveFormatHtml, {
      sourceUrl: `${CT_SOTS_BASE_URL}towns---a-b`,
      readOn: '2026-12-27',
    });

    const summary = parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.role]);
    expect(summary).toContainEqual([
      'Ashford',
      'First Selectman',
      'William Falletti',
      'First Selectman',
    ]);
    expect(summary).toContainEqual(['Ashford', 'Selectman', 'Roger Phillips', null]);
    expect(summary).toContainEqual([
      'Ashford',
      'Planning and Zoning Commission Member',
      'Alex Hastillo',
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
