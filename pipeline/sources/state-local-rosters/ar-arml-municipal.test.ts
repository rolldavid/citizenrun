import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  AR_ARML_DIRECTORY_URL,
  AR_ARML_MUNICIPAL,
  classifyArArmlTitle,
  extractArArmlCityUrls,
  parseArArmlCityHtml,
  readArArmlMunicipal,
} from './ar-arml-municipal.ts';
import { isNonPersonDirectoryPhrase, rowCarriesContact } from './types.ts';

const INDEX_HTML = `<!doctype html><html><body>
  <nav>
    <a href="/login">Member Login</a>
    <a href="/portal/dashboard">Portal</a>
  </nav>
  <main>
    <a href="/cities/cedar-ridge">City of Cedar Ridge</a>
    <a href="https://local.arml.org/cities/oak-hollow/">Town of Oak Hollow</a>
    <a href="https://external.example.org/cities/ignore-me">External</a>
  </main>
</body></html>`;

const CEDAR_RIDGE_HTML = `<!doctype html><html><body>
  <h1>City of Cedar Ridge</h1>
  <p>County: Garland County</p>
  <p><a href="https://www.cedarridge.example.gov">Official Website</a></p>
  <p>City Hall: 100 Fixture Ave, Cedar Ridge, AR 71901 | 501-555-0100</p>
  <table>
    <tr><th>Title</th><th>Name</th><th>Email</th></tr>
    <tr><td>Mayor</td><td>Hon. Elena Vance</td><td><a href="mailto:mayor@cedarridge.example.invalid">mayor@cedarridge.example.invalid</a></td></tr>
    <tr><td>Alderman, Ward 1 Position 1</td><td>Marcus Holloway</td><td><a href="mailto:w1@cedarridge.example.invalid">w1@cedarridge.example.invalid</a></td></tr>
    <tr><td>Council Member, Ward 2</td><td>Vacant</td><td></td></tr>
    <tr><td>City Clerk/Treasurer</td><td>Nadia Sterling</td><td><a href="mailto:clerk@cedarridge.example.invalid">clerk@cedarridge.example.invalid</a></td></tr>
    <tr><td>Recorder/Treasurer</td><td>Owen Prescott</td><td></td></tr>
    <tr><td>City Attorney</td><td>Victor Staffer</td><td></td></tr>
    <tr><td>Police Chief</td><td>Gavin Patrol</td><td></td></tr>
    <tr><td>Fire Chief</td><td>Caleb Ladder</td><td></td></tr>
    <tr><td>Alderman, Ward 3</td><td>To Be Determined</td><td></td></tr>
  </table>
</body></html>`;

describe('ar-arml-municipal', () => {
  it('discovers public ARML city links and excludes login and external URLs', () => {
    const urls = extractArArmlCityUrls(INDEX_HTML, AR_ARML_DIRECTORY_URL);
    expect(urls).toEqual([
      'https://local.arml.org/cities/cedar-ridge',
      'https://local.arml.org/cities/oak-hollow/',
    ]);
  });

  it('classifies elected Arkansas municipal offices and excludes appointed staff', () => {
    expect(classifyArArmlTitle('Mayor')).toMatchObject({ officeTitle: 'Mayor' });
    expect(classifyArArmlTitle('Alderman, Ward 2 Pos. 1')).toMatchObject({
      officeTitle: 'Alderman',
      bodyName: 'City Council',
      seat: 'Ward 2 Position 1',
    });
    expect(classifyArArmlTitle('City Clerk/Treasurer')).toMatchObject({
      officeTitle: 'Clerk/Treasurer',
    });
    expect(classifyArArmlTitle('Recorder/Treasurer')).toMatchObject({
      officeTitle: 'Recorder/Treasurer',
    });
    expect(classifyArArmlTitle('City Attorney')).toBeNull();
    expect(classifyArArmlTitle('Chief of Police')).toBeNull();
    expect(classifyArArmlTitle('Public Works Director')).toBeNull();
  });

  it('parses elected AR officials, explicit vacancies, official site, and strips staff & PII', () => {
    expect(isNonPersonDirectoryPhrase('To Be Determined')).toBe(true);
    const parsed = parseArArmlCityHtml(CEDAR_RIDGE_HTML, {
      sourceUrl: 'https://local.arml.org/cities/cedar-ridge',
      readOn: '2026-12-30',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;

    expect(parsed.rows).toHaveLength(5);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(parsed.rows.every((r) => r.directory === AR_ARML_MUNICIPAL.key)).toBe(true);
    expect(parsed.rows.every((r) => r.unitSite === 'https://www.cedarridge.example.gov')).toBe(
      true,
    );

    const byOffice = new Map(parsed.rows.map((r) => [`${r.officeTitle ?? ''}|${r.seat ?? ''}`, r]));
    expect(byOffice.get('Mayor|')?.holder?.full).toBe('Elena Vance');
    expect(byOffice.get('Alderman|Ward 1 Position 1')?.holder?.full).toBe('Marcus Holloway');
    expect(byOffice.get('Clerk/Treasurer|')?.holder?.full).toBe('Nadia Sterling');
    expect(byOffice.get('Recorder/Treasurer|')?.holder?.full).toBe('Owen Prescott');
    expect(byOffice.get('Council Member|Ward 2')).toMatchObject({
      holder: null,
      vacant: true,
    });
    expect(parsed.unread.length).toBe(1);
  });

  it('reads index and city directory pages through ctx.fetcher', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [AR_ARML_DIRECTORY_URL]: { body: INDEX_HTML, contentType: 'text/html' },
      'https://local.arml.org/cities/cedar-ridge': {
        body: CEDAR_RIDGE_HTML,
        contentType: 'text/html',
      },
      'https://local.arml.org/cities/oak-hollow/': {
        body: `<h1>Town of Oak Hollow</h1><dl><dt>Mayor</dt><dd>Clara Benson</dd><dt>City Attorney</dt><dd>Skip Counsel</dd></dl>`,
        contentType: 'text/html',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T00:00:00Z') });
    const res = await readArArmlMunicipal(ctx);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows.length).toBe(6);
    expect(res.counts.documents).toBe(3);
    expect(res.counts.droppedContact).toBe(0);
  });
});
