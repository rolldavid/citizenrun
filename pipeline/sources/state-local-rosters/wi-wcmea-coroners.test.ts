import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { NO_FETCHER } from '../../lib/runner.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { WI_COUNTIES } from './wi-circuit-pdf.ts';
import {
  SOURCE_IDS,
  VERIFIED_WI_COUNTY_CORONER_PAGES,
  WI_ABOLISHED_CORONER_2027_COUNTIES,
  WI_CORONER_TERM_END,
  WI_CORONER_TURNOVER_DATE,
  WI_ELECTED_CORONER_COUNTIES,
  WI_ELECTED_CORONER_COUNTY_SET,
  WI_MEDICAL_EXAMINER_COUNTIES,
  WI_WCMEA_CORONERS,
  inWiWcmeaCoronerScope,
  parseWiCountyCoronerPage,
  parseWiWcmeaCountyPage,
  readWiWcmeaCoroners,
  retainWiWcmeaCoronersOnFailure,
  wiWcmeaCoronerTitle,
  wiWcmeaCountyUrl,
} from './wi-wcmea-coroners.ts';

const FIXTURES_DIR = join(import.meta.dirname, '__fixtures__', 'wi-wcmea');

async function loadWcmeaFixture(slug: string): Promise<string> {
  const { bytes } = await readSavedSample(join(FIXTURES_DIR, `${slug}.html`));
  return new TextDecoder('utf-8').decode(bytes);
}

describe('Wisconsin county coroners (wi-wcmea-coroners)', () => {
  it('partitions all 72 Wisconsin counties into 20 active elected coroners and 52 appointed medical examiners', async () => {
    expect(SOURCE_IDS).toEqual(['wi-wcmea-coroners']);
    expect(WI_COUNTIES.size).toBe(72);
    expect(WI_ELECTED_CORONER_COUNTIES).toHaveLength(20);
    expect(WI_ABOLISHED_CORONER_2027_COUNTIES).toHaveLength(6);
    expect(WI_MEDICAL_EXAMINER_COUNTIES.size).toBe(52);

    // Zero overlap and complete coverage of all 72 counties.
    for (const c of WI_ELECTED_CORONER_COUNTIES) {
      expect(WI_COUNTIES.has(c), c).toBe(true);
      expect(WI_MEDICAL_EXAMINER_COUNTIES.has(c), c).toBe(false);
    }
    for (const c of WI_ABOLISHED_CORONER_2027_COUNTIES) {
      expect(WI_MEDICAL_EXAMINER_COUNTIES.has(c), c).toBe(true);
      expect(WI_ELECTED_CORONER_COUNTY_SET.has(c), c).toBe(false);
    }
    const union = new Set([...WI_ELECTED_CORONER_COUNTIES, ...WI_MEDICAL_EXAMINER_COUNTIES]);
    expect(union.size).toBe(72);
    for (const county of WI_COUNTIES) {
      expect(union.has(county), county).toBe(true);
    }

    // Registered cleanly in data/sources.yaml.
    const sources = await loadSources();
    expect(sources.some((s) => s.id === WI_WCMEA_CORONERS.key)).toBe(true);

    // Title resolver accepts only the 20 elected-coroner counties and rejects all 52 ME counties.
    expect(wiWcmeaCoronerTitle('Wood County', 'Coroner')).toBe('Wood County Coroner');
    expect(wiWcmeaCoronerTitle('Sauk County', 'Coroner')).toBe('Sauk County Coroner');
    expect(wiWcmeaCoronerTitle('Wood County', 'Medical Examiner')).toBeNull();
    expect(wiWcmeaCoronerTitle('Dane County', 'Coroner')).toBeNull();
    expect(wiWcmeaCoronerTitle('Jackson County', 'Coroner')).toBeNull();
    expect(wiWcmeaCoronerTitle('Sawyer County', 'Coroner')).toBeNull();
    for (const abolished of WI_ABOLISHED_CORONER_2027_COUNTIES) {
      expect(wiWcmeaCoronerTitle(`${abolished} County`, 'Coroner'), abolished).toBeNull();
    }
  });

  it('parses real saved WCMEA fixtures while rejecting appointed ME counties and non-coroner titles', async () => {
    const woodHtml = await loadWcmeaFixture('wood-county');
    const wood = parseWiWcmeaCountyPage(woodHtml, {
      county: 'Wood',
      sourceUrl: wiWcmeaCountyUrl('Wood'),
      readOn: '2026-12-27',
    });
    expect(wood.kind).toBe('ok');
    if (wood.kind !== 'ok') throw new Error('expected Wood ok');
    expect(wood.row).toMatchObject({
      directory: WI_WCMEA_CORONERS.key,
      unit: { state: 'WI', kind: 'county', name: 'Wood County', county: null },
      officeTitle: 'Coroner',
      holder: { full: 'David Patton' },
      selection: 'elected',
      sourceUrl: 'https://wcmea.com/find-your-coroner-or-medical-examiner/wood-county',
      readOn: '2026-12-27',
    });
    expect(JSON.stringify(wood.row)).not.toMatch(/@|\d{3}-\d{3}-\d{4}/);

    // Dane County: Chief Medical Examiner -> rejected.
    const daneHtml = await loadWcmeaFixture('dane-county');
    const dane = parseWiWcmeaCountyPage(daneHtml, {
      county: 'Dane',
      sourceUrl: wiWcmeaCountyUrl('Dane'),
      readOn: '2026-12-27',
    });
    expect(dane).toMatchObject({ kind: 'skipped' });

    // Jackson County: WCMEA mislabels as "Coroner", but Blue Book confirms appointed ME -> rejected.
    const jacksonHtml = await loadWcmeaFixture('jackson-county');
    const jackson = parseWiWcmeaCountyPage(jacksonHtml, {
      county: 'Jackson',
      sourceUrl: wiWcmeaCountyUrl('Jackson'),
      readOn: '2026-12-27',
    });
    expect(jackson).toEqual({
      kind: 'skipped',
      reason: 'Jackson | appointed_medical_examiner_county',
    });

    // Manitowoc County: abolished elected coroner effective Jan 4, 2027 -> rejected.
    const manitowocHtml = await loadWcmeaFixture('manitowoc-county');
    const manitowoc = parseWiWcmeaCountyPage(manitowocHtml, {
      county: 'Manitowoc',
      sourceUrl: wiWcmeaCountyUrl('Manitowoc'),
      readOn: '2026-12-27',
    });
    expect(manitowoc).toEqual({
      kind: 'skipped',
      reason: 'Manitowoc | appointed_medical_examiner_county',
    });
  });

  it('rejects deputies, medical examiners, swapped headings, and strips inline contact fields', async () => {
    const woodHtml = await loadWcmeaFixture('wood-county');

    const deputy = parseWiWcmeaCountyPage(
      woodHtml.replace('<p>Coroner</p>', '<p>Deputy Coroner</p>'),
      { county: 'Wood', sourceUrl: wiWcmeaCountyUrl('Wood'), readOn: '2026-12-27' },
    );
    expect(deputy.kind).toBe('skipped');

    const me = parseWiWcmeaCountyPage(
      woodHtml.replace('<p>Coroner</p>', '<p>Medical Examiner</p>'),
      { county: 'Wood', sourceUrl: wiWcmeaCountyUrl('Wood'), readOn: '2026-12-27' },
    );
    expect(me.kind).toBe('skipped');

    const swapped = parseWiWcmeaCountyPage(woodHtml, {
      county: 'Sauk',
      sourceUrl: wiWcmeaCountyUrl('Sauk'),
      readOn: '2026-12-27',
    });
    expect(swapped.kind).toBe('skipped');

    // Extra contact fields in raw HTML are ignored completely.
    const withPii = woodHtml.replace(
      '</article>',
      '<div class="field--name-field-phone-number">715-555-0199</div><a href="mailto:coroner@example.gov">coroner@example.gov</a></article>',
    );
    const parsed = parseWiWcmeaCountyPage(withPii, {
      county: 'Wood',
      sourceUrl: wiWcmeaCountyUrl('Wood'),
      readOn: '2026-12-27',
    });
    expect(parsed.kind).toBe('ok');
    expect(JSON.stringify(parsed)).not.toMatch(/715-555-0199|coroner@example\.gov/);
  });

  it('enforces post-Jan-4 rollover mismatch holds and official county page corroboration', async () => {
    const saukHtml = await loadWcmeaFixture('sauk-county');
    const winners = new Map<string, string>([
      ['Sauk', 'Don Skrabel'],
      ['Wood', 'David A. Patton'],
    ]);

    // Before January 4, 2027 rollover: outgoing Sauk County Coroner Greg L Hahn is still sitting.
    const preRollover = parseWiWcmeaCountyPage(saukHtml, {
      county: 'Sauk',
      sourceUrl: wiWcmeaCountyUrl('Sauk'),
      readOn: '2026-12-27',
      postTurnoverWinners: winners,
    });
    expect(preRollover.kind).toBe('ok');

    // On or after January 4, 2027 rollover: stale WCMEA page still showing outgoing Greg L Hahn
    // is held when certified Nov 2026 winner Don Skrabel disagrees.
    const postRolloverStale = parseWiWcmeaCountyPage(saukHtml, {
      county: 'Sauk',
      sourceUrl: wiWcmeaCountyUrl('Sauk'),
      readOn: WI_CORONER_TURNOVER_DATE,
      postTurnoverWinners: winners,
    });
    expect(postRolloverStale).toEqual({
      kind: 'skipped',
      reason: 'Sauk | held_turnover_mismatch:Greg L Hahn',
    });

    // Once WCMEA updates Sauk County to Don Skrabel on/after Jan 4, 2027, it is accepted cleanly.
    const postRolloverUpdated = parseWiWcmeaCountyPage(
      saukHtml.replace('<p>Greg L Hahn</p>', '<p>Don Skrabel</p>'),
      {
        county: 'Sauk',
        sourceUrl: wiWcmeaCountyUrl('Sauk'),
        readOn: '2027-01-05',
        postTurnoverWinners: winners,
      },
    );
    expect(postRolloverUpdated.kind).toBe('ok');
    if (postRolloverUpdated.kind === 'ok') {
      expect(postRolloverUpdated.row.holder?.full).toBe('Don Skrabel');
    }

    // Re-elected incumbent matching middle-initial difference ("David Patton" vs "David A. Patton") passes.
    const woodHtml = await loadWcmeaFixture('wood-county');
    const woodPost = parseWiWcmeaCountyPage(woodHtml, {
      county: 'Wood',
      sourceUrl: wiWcmeaCountyUrl('Wood'),
      readOn: '2027-01-05',
      postTurnoverWinners: winners,
    });
    expect(woodPost.kind).toBe('ok');

    // Official county disagreement (e.g., stale WCMEA listing vs official county coroner page) holds row.
    const priceDisagreement = parseWiWcmeaCountyPage(
      woodHtml
        .replace('Wood County', 'Price County')
        .replace('<p>David Patton</p>', '<p>James D Dalbesio III</p>'),
      {
        county: 'Price',
        sourceUrl: wiWcmeaCountyUrl('Price'),
        readOn: '2026-12-27',
        officialCountyCoroners: new Map([['Price', 'Amy Casey']]),
      },
    );
    expect(priceDisagreement.kind).toBe('skipped');
  });

  it('extracts sitting coroner names from verified official county coroner webpages', () => {
    expect(Object.keys(VERIFIED_WI_COUNTY_CORONER_PAGES).sort()).toEqual([
      'Buffalo',
      'Langlade',
      'Pepin',
      'Sauk',
      'Wood',
    ]);
    expect(
      parseWiCountyCoronerPage(
        '<html><body><main><h1>Wood County Coroner</h1><p>The Wood County Coroner is Jordan Patel. If you need to contact the office call 715-555-0100.</p></main></body></html>',
        'Wood',
      ),
    ).toBe('Jordan Patel');
    expect(
      parseWiCountyCoronerPage(
        '<html><body><main><h1>Buffalo County</h1><div>Contact Information Morgan Ellis Coroner 608-555-0100</div></main></body></html>',
        'Buffalo',
      ),
    ).toBe('Morgan Ellis');
    expect(
      parseWiCountyCoronerPage(
        '<html><body><main><h1>Pepin County</h1><div>Coroner - Taylor Brooks 715-555-0100</div></main></body></html>',
        'Pepin',
      ),
    ).toBe('Taylor Brooks');
    expect(
      parseWiCountyCoronerPage(
        '<html><body><main><h1>Sauk County</h1><div>Contact Information Alex R. Parker (R), Coroner: 123 Main St</div></main></body></html>',
        'Sauk',
      ),
    ).toBe('Alex R. Parker');
    expect(
      parseWiCountyCoronerPage(
        '<html><body><main><h1>Langlade County</h1><p>Coroner Casey Morgan is trained in Death Investigation.</p></main></body></html>',
        'Langlade',
      ),
    ).toBe('Casey Morgan');
    // Rejects appointed ME counties.
    expect(
      parseWiCountyCoronerPage(
        '<html><body><main><h1>Dane County</h1><p>The Dane County Coroner is Example Name.</p></main></body></html>',
        'Dane',
      ),
    ).toBeNull();
  });

  it('places rows in s09-local and holds pre-Jan-4 reads cleanly across January 4, 2027 rollover', async () => {
    const woodHtml = await loadWcmeaFixture('wood-county');
    const parsed = parseWiWcmeaCountyPage(woodHtml, {
      county: 'Wood',
      sourceUrl: wiWcmeaCountyUrl('Wood'),
      readOn: '2026-12-27',
    });
    if (parsed.kind !== 'ok') throw new Error('expected Wood ok');
    const row = directoryHolderOf(parsed.row);
    if (!row) throw new Error('expected directory row');

    const office = {
      slug: 'wi-wood-county-coroner',
      jurisdictionKey: 'census:184235',
      officeTypeId: 'county-row-other',
      seats: 1,
      label: null,
    };
    const record = { title: 'Wood County Coroner', placeholder: false };
    const unit = {
      source_key: office.jurisdictionKey,
      state: 'WI',
      kind: 'county' as const,
      name: 'Wood County',
      website: null,
      census_id: '184235',
      parent_key: null,
      population: null,
      timezone: null,
      budget_cents: null,
      budget_year: null,
      census_active: true,
      label_lng: null,
      label_lat: null,
      field_meta: {},
    };

    const baseInput = {
      rows: [row],
      offices: [office],
      records: new Map([[office.slug, record]]),
      units: [unit],
      outcomes: { [WI_WCMEA_CORONERS.key]: 'ok' as const },
    };

    // Pre-rollover (2026-12-27): current, no termEndedOn mark.
    const pre = placeDirectoryRows({
      ...baseInput,
      today: '2026-12-27',
      checkedAt: '2026-12-27T12:00:00.000Z',
    });
    expect(pre.holdings).toHaveLength(1);
    expect(pre.holdings[0]?.termEndedOn).toBeUndefined();

    // Post-rollover (2027-01-04): pre-Jan-4 row is held with termEndedOn='2027-01-03' (seat does
    // not abruptly empty, while certified winner or post-Jan-4 refresh supersedes it cleanly).
    const held = placeDirectoryRows({
      ...baseInput,
      rows: [{ ...row, first_seen_on: '2026-12-27', read_on: '2027-01-04' }],
      today: '2027-01-04',
      checkedAt: '2027-01-04T12:00:00.000Z',
    });
    expect(held.holdings).toHaveLength(1);
    expect(held.holdings[0]?.termEndedOn).toBe(WI_CORONER_TERM_END);

    // Post-rollover newly observed name (first_seen_on='2027-01-05'): seated as current!
    const freshPost = placeDirectoryRows({
      ...baseInput,
      rows: [
        {
          ...row,
          name: 'Don Skrabel',
          first_seen_on: '2027-01-05',
          read_on: '2027-01-05',
        },
      ],
      today: '2027-01-05',
      checkedAt: '2027-01-05T12:00:00.000Z',
    });
    expect(freshPost.holdings).toHaveLength(1);
    expect(freshPost.holdings[0]?.termEndedOn).toBeUndefined();

    // Past the 60-day post-term hold window (2027-03-10): unconfirmed pre-Jan-4 row expires.
    const expired = placeDirectoryRows({
      ...baseInput,
      rows: [{ ...row, first_seen_on: '2026-12-27', read_on: '2027-03-10' }],
      today: '2027-03-10',
      checkedAt: '2027-03-10T12:00:00.000Z',
    });
    expect(expired.holdings).toHaveLength(0);

    // Wrong URL fails scope guard.
    expect(
      inWiWcmeaCoronerScope({ ...row, source_url: 'https://example.org/coroner' }, '2026-12-27'),
    ).toBe(false);
  });

  it('stops immediately on host refusal and retains last-good rows on failure or sudden drop', async () => {
    const woodHtml = await loadWcmeaFixture('wood-county');
    const saukHtml = await loadWcmeaFixture('sauk-county');
    const bucket = createMemoryBucket();

    // Refusal stops immediately on the first request without hammering the host.
    let requests = 0;
    const refusedCtx = fixtureContext({
      bucket,
      fetcher: {
        ...NO_FETCHER,
        stream: (req) => {
          requests += 1;
          expect(req.transientStream).toBe(true);
          return Promise.resolve({ kind: 'challenge', status: 403 });
        },
      },
      now: new Date('2026-12-27T12:00:00Z'),
    });
    const refused = await readWiWcmeaCoroners(refusedCtx);
    expect(refused.read.kind).toBe('refused');
    expect(requests).toBe(1);

    // Live stream path over a subset of counties parses cleanly and computes deterministic hash.
    const htmlByUrl = new Map<string, string>([
      [wiWcmeaCountyUrl('Wood'), woodHtml],
      [wiWcmeaCountyUrl('Sauk'), saukHtml],
    ]);
    const okCtx = fixtureContext({
      bucket,
      fetcher: {
        ...NO_FETCHER,
        async stream(req, consume) {
          const body = htmlByUrl.get(req.url);
          if (body === undefined) {
            return { kind: 'error', status: 404, reason: 'http_status' };
          }
          const payload = Buffer.from(body, 'utf8');
          await consume(Readable.from([payload]), {
            status: 200,
            contentType: 'text/html; charset=utf-8',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: payload.length,
          });
          return {
            kind: 'streamed',
            status: 200,
            finalUrl: req.url,
            bytes: payload.length,
            aborted: false,
          };
        },
      },
      now: new Date('2026-12-27T12:00:00Z'),
    });
    const result = await readWiWcmeaCoroners(okCtx, {
      counties: ['Wood', 'Sauk', 'Dane', 'Jackson', 'Manitowoc'],
    });
    expect(result.read.kind).toBe('ok');
    if (result.read.kind !== 'ok') throw new Error('expected ok');
    expect(result.read.rows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
      ['Sauk County', 'Greg L Hahn'],
      ['Wood County', 'David Patton'],
    ]);
    expect(result.change?.countiesParsed).toBe(2);
    expect(result.change?.contentHash).toMatch(/^[0-9a-f]{64}$/u);

    // Last-good retention on failure and >20% count drop.
    const retainedOnFailure = retainWiWcmeaCoronersOnFailure(refused.read, result.read.rows);
    expect(retainedOnFailure.retainedPrevious).toBe(true);
    expect(retainedOnFailure.read.kind === 'ok' && retainedOnFailure.read.rows).toHaveLength(2);

    const droppedRead: typeof result.read = {
      ...result.read,
      rows: result.read.rows.slice(0, 1),
    };
    const retainedOnDrop = retainWiWcmeaCoronersOnFailure(droppedRead, result.read.rows);
    expect(retainedOnDrop.retainedPrevious).toBe(true);
    expect(retainedOnDrop.alarm).toContain('retained_last_good:count_drop_1_of_2');
  });
});
