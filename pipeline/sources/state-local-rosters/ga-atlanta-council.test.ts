import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../../__fixtures__/s09/zz-s09.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  GA_ATLANTA_COUNCIL,
  GA_ATLANTA_COUNCIL_URL,
  GA_ATLANTA_MAYOR_URL,
  GA_ATLANTA_SEAT_COUNT,
  atlantaCouncilOfficeTitle,
  parseAtlantaCouncilHtml,
  parseAtlantaMayorHtml,
  parseAtlantaRosterPages,
  readGaAtlantaCouncil,
} from './ga-atlanta-council.ts';

const COUNCIL_HTML_16_SEATS = `<!doctype html>
<html>
<body>
  <section class="council-grid">
    <div class="council-member">
      <h3 class="member-name">Council President Elena Vance</h3>
      <span class="member-district">City Council President</span>
      <a href="mailto:fixture-contact@example.test">Email</a>
    </div>
    <div class="council-member">
      <h3 class="member-name">Jordan Brooks</h3>
      <span class="member-district">Post 1 At Large</span>
    </div>
    <div class="council-member">
      <h3 class="member-name">Taylor Cho</h3>
      <span class="member-district">Post 2 At Large</span>
    </div>
    <div class="council-member">
      <h3 class="member-name">Avery Kim</h3>
      <span class="member-district">Post 3 At Large</span>
    </div>
    <div class="council-member"><h3 class="member-name">Morgan Lee</h3><span class="member-district">District 1</span></div>
    <div class="council-member"><h3 class="member-name">Samira Patel</h3><span class="member-district">District 2</span></div>
    <div class="council-member"><h3 class="member-name">Devon Grant</h3><span class="member-district">District 3</span></div>
    <div class="council-member"><h3 class="member-name">Casey Morales</h3><span class="member-district">District 4</span></div>
    <div class="council-member"><h3 class="member-name">Riley Chen</h3><span class="member-district">District 5</span></div>
    <div class="council-member"><h3 class="member-name">Jamie Park</h3><span class="member-district">District 6</span></div>
    <div class="council-member"><h3 class="member-name">Quinn Diaz</h3><span class="member-district">District 7</span></div>
    <div class="council-member"><h3 class="member-name">Nia Carter</h3><span class="member-district">District 8</span></div>
    <div class="council-member"><h3 class="member-name">Alex Rivera</h3><span class="member-district">District 9</span></div>
    <div class="council-member"><h3 class="member-name">Dana Ellis</h3><span class="member-district">District 10</span></div>
    <div class="council-member"><h3 class="member-name">Marcus Reed</h3><span class="member-district">District 11</span></div>
    <div class="council-member"><h3 class="member-name">Harper Blake</h3><span class="member-district">District 12</span></div>
  </section>
</body>
</html>`;

const MAYOR_HTML = `<!doctype html>
<html>
<head><title>Office of the Mayor | City of Atlanta</title></head>
<body>
  <main>
    <h1>Mayor Robin Alvarez</h1>
    <p>Contact the Mayor's Office at 555-0199 or mayor-fixture@example.test.</p>
  </main>
</body>
</html>`;

describe('Atlanta City Council and Mayor official roster reader', () => {
  it('extracts all 17 Atlanta charter seats with exact template title mapping and zero PII', () => {
    const read = parseAtlantaRosterPages({
      councilHtml: COUNCIL_HTML_16_SEATS,
      mayorHtml: MAYOR_HTML,
      day: '2026-12-30',
    });

    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    expect(read.rows).toHaveLength(GA_ATLANTA_SEAT_COUNT);
    expect(read.counts.droppedContact).toBe(0);

    const mappedTitles = read.rows.map((r) =>
      atlantaCouncilOfficeTitle(r.unit.name, r.officeTitle ?? '', r.seat),
    );
    expect(mappedTitles).toContain('Atlanta city Mayor');
    expect(mappedTitles).toContain('Atlanta city City Council President');
    expect(mappedTitles).toContain('Atlanta city City Council Member, Post 1 At Large');
    expect(mappedTitles).toContain('Atlanta city City Council Member, Post 2 At Large');
    expect(mappedTitles).toContain('Atlanta city City Council Member, Post 3 At Large');
    for (let d = 1; d <= 12; d += 1) {
      expect(mappedTitles).toContain(`Atlanta city City Council Member, District ${String(d)}`);
    }
    expect(mappedTitles.every((t) => t !== null)).toBe(true);

    const mayor = read.rows.find((r) => r.officeTitle === 'Mayor');
    expect(mayor?.holder?.full).toBe('Robin Alvarez');
    expect(mayor?.quote).not.toContain('555-0199');
    expect(mayor?.quote).not.toContain('@');

    const president = read.rows.find((r) => r.officeTitle === 'City Council President');
    expect(president?.holder?.full).toBe('Elena Vance');
    expect(president?.role).toBe('President');
  });

  it('supports table layout and explicit vacant seats', () => {
    const tableHtml = `<table>
      <tr><th>Seat</th><th>Member</th></tr>
      <tr><td>City Council President</td><td>Elena Vance</td></tr>
      <tr><td>District 3</td><td>Vacant</td></tr>
    </table>`;
    const parsed = parseAtlantaCouncilHtml(tableHtml, '2026-12-30');
    expect(parsed?.rows).toHaveLength(2);
    const vacant = parsed?.rows.find((r) => r.seat === 'District 3');
    expect(vacant?.holder).toBeNull();
    expect(vacant?.vacant).toBe(true);
    expect(
      parseAtlantaMayorHtml('<html><body><p>No mayor listed</p></body></html>', '2026-12-30'),
    ).toBeNull();
  });

  it('supports browser-compatible fetchHtml callback and stops cleanly on HTTP challenge/403', async () => {
    const bucket = createMemoryBucket();
    const ctx = s09Context(
      bucket,
      scriptFetcher(bucket, () => ({ kind: 'challenge', status: 403 })),
    );

    // Direct HTTP challenge stops immediately with kind: refused.
    const refused = await readGaAtlantaCouncil(ctx);
    expect(refused).toEqual({
      kind: 'refused',
      directory: GA_ATLANTA_COUNCIL.key,
      url: GA_ATLANTA_COUNCIL_URL,
      status: 403,
    });

    // Browser-rendered callback succeeds cleanly with all 17 seats.
    const browserRead = await readGaAtlantaCouncil(ctx, {
      fetchHtml: (url) => {
        if (url === GA_ATLANTA_COUNCIL_URL) {
          return Promise.resolve({
            kind: 'ok',
            html: COUNCIL_HTML_16_SEATS,
            finalUrl: GA_ATLANTA_COUNCIL_URL,
          });
        }
        if (url === GA_ATLANTA_MAYOR_URL) {
          return Promise.resolve({
            kind: 'ok',
            html: MAYOR_HTML,
            finalUrl: GA_ATLANTA_MAYOR_URL,
          });
        }
        return Promise.resolve({ kind: 'error' });
      },
    });
    expect(browserRead.kind).toBe('ok');
    if (browserRead.kind === 'ok') {
      expect(browserRead.rows).toHaveLength(17);
    }
  });
});
