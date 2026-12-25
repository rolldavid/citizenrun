import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  ID_SOIL_WATER,
  ID_SOIL_WATER_MAX_SEATS,
  ID_SOIL_WATER_URL,
  SOURCE_IDS,
  normalizeIdahoDistrictName,
  parseIdSoilWaterHtml,
  readIdSoilWater,
} from './id-soil-water.ts';

const SAMPLE_HTML = `<!doctype html>
<html>
<head><title>Idaho Association of Soil Conservation Districts - District Info</title></head>
<body>
  <header><h1>Idaho Association of Soil Conservation Districts</h1></header>
  <main>
    <section>
      <h2>Ada Soil &amp; Water Conservation District</h2>
      <p>Supervisors: Alex Rivera (Chair), Jordan Patel (Vice Chair), Morgan Chen, Taylor Brooks, Casey Morales</p>
      <p>Phone: 208-555-0101</p>
      <p>Email: ada@example.invalid</p>
      <p>Address: 123 Main St, Boise, ID 83702</p>
    </section>

    <section>
      <h2>Bingham SWCD</h2>
      <p>Supervisors: Avery Grant, Quinn Foster, Samira Ortiz (Secretary/Treasurer), Devon Kim, Riley Nguyen, Jamie Park, Parker Reed</p>
      <p>Meetings: First Tuesday of each month</p>
    </section>

    <section>
      <h2>Kootenai-Shoshone Soil &amp; Water Conservation District</h2>
      <p>Supervisors: Elena Vance, Marcus Bell, Clara Hayes, Owen Price, Nora Ross, Felix Webb, Tessa Long, Victor Cruz</p>
      <p>Website: https://ksswcd.example.gov</p>
    </section>

    <section>
      <h2>Latah Soil and Water Conservation District</h2>
      <p>Supervisors: Robin Ellis, Jr. (Chair), Drew Baker - Treasurer, Alex Rivera, Vacant, Robin Ellis, Jr.</p>
      <p>Staff: Admin Coordinator</p>
    </section>
  </main>
</body>
</html>`;

describe('id-soil-water', () => {
  it('exports metadata matching the IASCD directory', () => {
    expect(SOURCE_IDS).toEqual(['id-soil-water']);
    expect(ID_SOIL_WATER.key).toBe('id-soil-water');
    expect(ID_SOIL_WATER.state).toBe('ID');
    expect(ID_SOIL_WATER_MAX_SEATS).toBe(7);
  });

  it('normalizes Idaho conservation district headings', () => {
    expect(normalizeIdahoDistrictName('Ada Soil & Water Conservation District')).toBe(
      'Ada Soil and Water Conservation District',
    );
    expect(normalizeIdahoDistrictName('Bingham SWCD')).toBe(
      'Bingham Soil and Water Conservation District',
    );
    expect(normalizeIdahoDistrictName('District 3: Valley SCD')).toBe(
      'Valley Soil Conservation District',
    );
  });

  it('parses 5-seat and 7-seat districts, extracts roles, deduplicates, and holds 8-name Kootenai-Shoshone', () => {
    const parsed = parseIdSoilWaterHtml(SAMPLE_HTML, {
      sourceUrl: ID_SOIL_WATER_URL,
      readOn: '2026-12-24',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;

    // Ada (5) + Bingham (7) + Latah (3 valid after skipping Vacant & duplicate) = 15 rows.
    // Kootenai-Shoshone (8 names > 7 max) is held whole rather than truncated.
    expect(parsed.rows).toHaveLength(15);
    expect(parsed.heldDistricts).toEqual([
      {
        district: 'Kootenai-Shoshone Soil and Water Conservation District',
        count: 8,
        reason: 'exceeds_max_seats',
      },
    ]);
    expect(parsed.rows.some((r) => r.unit.name.includes('Kootenai-Shoshone'))).toBe(false);

    const ada = parsed.rows.filter(
      (r) => r.unit.name === 'Ada Soil and Water Conservation District',
    );
    expect(ada).toHaveLength(5);
    expect(ada.find((r) => r.holder?.full === 'Alex Rivera')).toMatchObject({
      officeTitle: 'Board of Supervisors',
      bodyName: 'Board of Supervisors',
      role: 'Chair',
      selection: 'elected',
    });
    expect(ada.find((r) => r.holder?.full === 'Jordan Patel')?.role).toBe('Vice Chair');

    const bingham = parsed.rows.filter(
      (r) => r.unit.name === 'Bingham Soil and Water Conservation District',
    );
    expect(bingham).toHaveLength(7);
    expect(bingham.find((r) => r.holder?.full === 'Samira Ortiz')?.role).toBe(
      'Secretary/Treasurer',
    );

    const latah = parsed.rows.filter(
      (r) => r.unit.name === 'Latah Soil and Water Conservation District',
    );
    expect(latah.map((r) => [r.holder?.full, r.role])).toEqual([
      ['Alex Rivera', null],
      ['Drew Baker', 'Treasurer'],
      ['Robin Ellis, Jr.', 'Chair'],
    ]);

    // Zero contact information leaks into quotes or unread lines.
    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toContain('208-555-0101');
    expect(serialized).not.toContain('ada@example.invalid');
    expect(serialized).not.toContain('123 Main St');
  });

  it('fetches, persists last good rows, and preserves them on subsequent fetch failure', async () => {
    const firstRun = scriptedRun((url) =>
      url === ID_SOIL_WATER_URL
        ? {
            kind: 'body',
            contentType: 'text/html; charset=utf-8',
            body: new TextEncoder().encode(SAMPLE_HTML),
          }
        : undefined,
    );
    const ok = await readIdSoilWater(firstRun.ctx);
    expect(ok.kind).toBe('ok');
    if (ok.kind !== 'ok') return;
    expect(ok.rows).toHaveLength(15);
    expect(ok.counts.documents).toBe(1);
    expect(ok.failed).toEqual([]);
    const originalReadOn = ok.rows[0]?.readOn;

    // Second run on the same bucket with a network failure keeps the last good board with its original date.
    const failingFetcher: typeof firstRun.ctx.fetcher = {
      fetch: () => Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' }),
      download: () => Promise.reject(new Error('unused')),
      stream: () => Promise.reject(new Error('unused')),
    };
    const preserved = await readIdSoilWater({
      ...firstRun.ctx,
      today: '2026-12-25',
      fetcher: failingFetcher,
    });
    expect(preserved.kind).toBe('ok');
    if (preserved.kind !== 'ok') return;
    expect(preserved.rows).toHaveLength(15);
    expect(preserved.rows[0]?.readOn).toBe(originalReadOn);
    expect(preserved.counts.documents).toBe(0);
    expect(preserved.failed).toEqual([ID_SOIL_WATER_URL]);
  });

  it('returns fetch_error when no prior good board exists', async () => {
    const run = scriptedRun(() => undefined);
    const result = await readIdSoilWater(run.ctx);
    expect(result.kind).toBe('fetch_error');
  });
});
