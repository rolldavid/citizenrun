import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { joinUnits } from '../stages/base/joins.ts';
import type { TigerGeoids } from '../stages/base/joins.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import { scriptedFetcher, scriptedRun, testContext } from './dataset.fixtures.ts';
import {
  CCD_LEA,
  CCD_LEA_HEADER,
  F33,
  F33_HEADER,
  LEA_STATUS,
  NcesLayoutError,
  SOURCE_IDS,
  loadCcdLeaDirectory,
  loadNces,
  ncesWebsite,
  readCcdLeaDirectory,
  readF33Crosswalk,
  schoolCrosswalk,
} from './nces-edge.ts';
import type { CcdLea, F33Row } from './nces-edge.ts';

const CHECKED_AT = '2026-12-14T12:00:00.000Z';

// Fixture rows: made-up agencies in made-up state 99, with example.org websites.

/** One directory row with every column of the header; `cells` sets the columns named. */
function leaLine(cells: Partial<Record<(typeof CCD_LEA_HEADER)[number], string>>): string {
  const base: Partial<Record<(typeof CCD_LEA_HEADER)[number], string>> = {
    SCHOOL_YEAR: '2024-2025',
    FIPST: '99',
    STATENAME: 'FIXTURE STATE',
    ST: 'ZZ',
    UPDATED_STATUS: '1',
    UPDATED_STATUS_TEXT: 'Open',
    LEA_TYPE: '1',
    CHARTER_LEA: 'NOTCHR',
    GSLO: 'PK',
    GSHI: '12',
    MSTREET1: '1 Fixture Way',
    PHONE: '(000)000-0000',
  };
  const row = { ...base, ...cells };
  return CCD_LEA_HEADER.map((name) => {
    const value = row[name] ?? '';
    return value.includes(',') ? `"${value}"` : value;
  }).join(',');
}

function directory(lines: readonly string[], header = CCD_LEA_HEADER.join(',')): Readable {
  return Readable.from([`${header}\r\n${lines.join('\r\n')}\r\n`]);
}

const F33_EXTRA = ['MEMBERSCH', 'TOTALREV'];

function f33Line(cells: Partial<Record<(typeof F33_HEADER)[number], string>>): string {
  const base: Partial<Record<(typeof F33_HEADER)[number], string>> = {
    UNIT_TYPE: '5',
    FIPST: '99',
    NAME: 'Fixture District',
    STABBR: 'ZZ',
    YEAR: '23',
    CCDNF: '1',
    CENFILE: '1',
    GSLO: 'KG',
    GSHI: '12',
    V33: '100',
  };
  const row = { ...base, ...cells };
  return [...F33_HEADER.map((name) => row[name] ?? ''), '100', '1000'].join('\t');
}

function f33File(lines: readonly string[], header = [...F33_HEADER, ...F33_EXTRA]): Readable {
  return Readable.from([`${header.join('\t')}\r\n${lines.join('\r\n')}\r\n`]);
}

describe('the NCES source module', () => {
  it('declares the two CCD files it reads', () => {
    expect(SOURCE_IDS).toEqual(['nces-ccd-lea', 'nces-f33']);
    expect(CCD_LEA.url.endsWith(CCD_LEA.file)).toBe(true);
    expect(F33.url.endsWith(F33.file)).toBe(true);
  });
});

describe('the CCD LEA directory', () => {
  it('reads each agency with its website, status, type, charter mark and grade span', async () => {
    const leas = await readCcdLeaDirectory(
      directory([
        leaLine({
          LEAID: '9900001',
          LEA_NAME: 'Fixture Unified, District 1',
          WEBSITE: 'http://www.example.org/fixture-unified',
        }),
        leaLine({
          LEAID: '9900002',
          LEA_NAME: 'Fixture Charter Academy',
          WEBSITE: '',
          LEA_TYPE: '7',
          CHARTER_LEA: 'CHRTIDEAESEA',
          GSLO: '06',
          GSHI: '08',
        }),
        leaLine({
          LEAID: '9900003',
          LEA_NAME: 'Fixture Closed District',
          WEBSITE: 'https://closed.example.org',
          UPDATED_STATUS: '2',
          CHARTER_LEA: 'NA',
          GSLO: 'N',
          GSHI: 'M',
        }),
      ]),
    );
    expect([...leas.keys()]).toEqual(['9900001', '9900002', '9900003']);
    expect(leas.get('9900001')).toEqual({
      leaid: '9900001',
      fips: '99',
      name: 'Fixture Unified, District 1',
      website: 'http://www.example.org/fixture-unified',
      status: LEA_STATUS.open,
      leaType: 1,
      charter: false,
      gradeLow: 'PK',
      gradeHigh: '12',
    });
    expect(leas.get('9900002')).toMatchObject({
      website: null,
      leaType: 7,
      charter: true,
      gradeLow: '06',
      gradeHigh: '08',
    });
    // The not-applicable and missing grade marks are no grade; NA is no charter answer.
    expect(leas.get('9900003')).toMatchObject({
      status: LEA_STATUS.closed,
      charter: null,
      gradeLow: null,
      gradeHigh: null,
    });
  });

  it('never carries the address or phone columns', async () => {
    const leas = await readCcdLeaDirectory(directory([leaLine({ LEAID: '9900001' })]));
    const text = JSON.stringify([...leas.values()]);
    expect(text).not.toContain('Fixture Way');
    expect(text).not.toContain('(000)');
  });

  it('captures ST_LEAID when present and loads only CCD_LEA via loadCcdLeaDirectory', async () => {
    const ccdText = `${CCD_LEA_HEADER.join(',')}\r\n${leaLine({
      FIPST: '05',
      ST: 'AR',
      LEAID: '0500001',
      ST_LEAID: 'AR-0101000',
      LEA_NAME: 'DEWITT SCHOOL DISTRICT',
    })}\r\n`;
    const ccdZip = storedZip([{ name: CCD_LEA.entry, data: Buffer.from(ccdText) }]);
    const { ctx, fetcher } = scriptedRun((url) =>
      url === CCD_LEA.url ? { kind: 'body', contentType: ZIP, body: ccdZip } : undefined,
    );
    const first = await loadCcdLeaDirectory(ctx);
    const again = await loadCcdLeaDirectory(ctx);
    expect(again).toBe(first);
    expect(first?.get('0500001')?.stLeaid).toBe('AR-0101000');
    expect(fetcher.requests.map((r) => [r.mode, r.url])).toEqual([['download', CCD_LEA.url]]);
  });

  it('refuses a header that is not the recorded one', async () => {
    const renamed = CCD_LEA_HEADER.map((name) => (name === 'WEBSITE' ? 'WEBSITE_URL' : name));
    await expect(
      readCcdLeaDirectory(directory([leaLine({ LEAID: '9900001' })], renamed.join(','))),
    ).rejects.toThrow(NcesLayoutError);
  });

  it('refuses a row whose LEAID is not seven digits or capitals, naming its line', async () => {
    await expect(
      readCcdLeaDirectory(
        directory([leaLine({ LEAID: '9900001' }), leaLine({ LEAID: '99-0002' })]),
      ),
    ).rejects.toThrow('CCD LEA directory line 3 is not of the layout');
  });
});

describe('the F-33 crosswalk', () => {
  it('reads PID6, LEAID, year, enrollment and grade span; rows without a PID6 are passed over', async () => {
    const read = await readF33Crosswalk(
      f33File([
        f33Line({ LEAID: '9900001', PID6: '990101', V33: '5951' }),
        f33Line({ LEAID: '9900002', PID6: 'N', CENFILE: '0' }),
        f33Line({ LEAID: '9900003', PID6: '990103', V33: '-2', GSLO: 'N', GSHI: 'N' }),
      ]),
    );
    expect([...read.rows.keys()]).toEqual(['990101', '990103']);
    expect(read.rows.get('990101')).toEqual({
      pid6: '990101',
      leaid: '9900001',
      fips: '99',
      year: 2023,
      enrollment: 5951,
      gradeLow: 'KG',
      gradeHigh: '12',
    });
    // -2 is the file's not-applicable mark: no enrollment, never 0.
    expect(read.rows.get('990103')).toMatchObject({
      enrollment: null,
      gradeLow: null,
      gradeHigh: null,
    });
    expect(read.ambiguous).toEqual([]);
  });

  it('reads an agency id that holds a capital letter', async () => {
    const read = await readF33Crosswalk(f33File([f33Line({ LEAID: '99D0001', PID6: '990101' })]));
    expect(read.rows.get('990101')?.leaid).toBe('99D0001');
  });

  it('leaves out a PID6 that two rows carry', async () => {
    const read = await readF33Crosswalk(
      f33File([
        f33Line({ LEAID: '9900001', PID6: '990101' }),
        f33Line({ LEAID: '9900002', PID6: '990101' }),
        f33Line({ LEAID: '9900003', PID6: '990101' }),
        f33Line({ LEAID: '9900004', PID6: '990104' }),
      ]),
    );
    expect([...read.rows.keys()]).toEqual(['990104']);
    expect(read.ambiguous).toEqual(['990101']);
  });

  it('refuses a header that does not start with the recorded columns', async () => {
    const swapped = [...F33_HEADER];
    swapped[0] = 'PID6';
    swapped[1] = 'LEAID';
    await expect(
      readF33Crosswalk(f33File([f33Line({ LEAID: '9900001', PID6: '990101' })], swapped)),
    ).rejects.toThrow(NcesLayoutError);
  });

  it('refuses a row of another width or with an unreadable LEAID', async () => {
    const short = f33Line({ LEAID: '9900001', PID6: '990101' }).split('\t').slice(0, 10).join('\t');
    await expect(readF33Crosswalk(f33File([short]))).rejects.toThrow(
      'F-33 line 2 is not of the layout',
    );
    await expect(
      readF33Crosswalk(f33File([f33Line({ LEAID: 'N', PID6: '990101' })])),
    ).rejects.toThrow('F-33 line 2 is not of the layout');
  });
});

function f33Row(pid6: string, leaid: string): F33Row {
  return {
    pid6,
    leaid,
    fips: '99',
    year: 2023,
    enrollment: null,
    gradeLow: null,
    gradeHigh: null,
  };
}

const NO_FEATURES: ReadonlySet<string> = new Set();

function tigerWith(unsd: readonly string[], elsd: readonly string[] = []): TigerGeoids {
  return {
    county: new Set(['99001']),
    place: NO_FEATURES,
    cousub: NO_FEATURES,
    concity: NO_FEATURES,
    unsd: new Set(unsd),
    elsd: new Set(elsd),
    scsd: NO_FEATURES,
  };
}

describe('the NCES to Census PID6 join', () => {
  const tiger = tigerWith(['9900001', '9900002', '9900004'], ['9900005']);
  const inLayer = (geoid: string): boolean =>
    tiger.unsd.has(geoid) || tiger.elsd.has(geoid) || tiger.scsd.has(geoid);
  // 990101: the Census file's NCESID has a feature; F-33 names another agency.
  // 990102: the Census file has no row; F-33's LEAID has a feature.
  // 990103: the Census NCESID has no feature (a charter agency); F-33 names one that has.
  // 990104: neither id has a feature.
  // 990105: only the Census file, with a feature in ELSD.
  const census = new Map([
    ['990101', '9900001'],
    ['990103', '9900077'],
    ['990104', '9900088'],
    ['990105', '9900005'],
  ]);
  const f33 = new Map([
    ['990101', f33Row('990101', '9900009')],
    ['990102', f33Row('990102', '9900002')],
    ['990103', f33Row('990103', '9900004')],
    ['990104', f33Row('990104', '9900099')],
  ]);

  it('takes the Census id when it has a feature, else the F-33 LEAID that has one', () => {
    const crosswalk = schoolCrosswalk(census, f33, inLayer);
    expect(Object.fromEntries(crosswalk.ids)).toEqual({
      '990101': '9900001',
      '990102': '9900002',
      '990103': '9900004',
      '990104': '9900088',
      '990105': '9900005',
    });
    expect([...crosswalk.fromF33].sort()).toEqual(['990102', '990103']);
  });

  it('joins school districts through either file, by codes only', () => {
    const crosswalk = schoolCrosswalk(census, f33, inLayer);
    const units = ['990101', '990102', '990103', '990104', '990105'].map((pid6) => ({
      pid6,
      tab: 'School District' as const,
      fips_state: '99',
      fips_county: '001',
      fips_place: null,
      kind: 'school_district' as const,
    }));
    const joined = joinUnits(units, tiger, crosswalk.ids);
    expect(Object.fromEntries(joined.joins)).toEqual({
      '990101': { layer: 'unsd', geoid: '9900001' },
      '990102': { layer: 'unsd', geoid: '9900002' },
      '990103': { layer: 'unsd', geoid: '9900004' },
      '990105': { layer: 'elsd', geoid: '9900005' },
    });
    expect(joined.counts.school_district).toEqual({ units: 5, matched: 4 });
    // Without F-33 the Census file alone joins two of the five.
    const censusOnly = joinUnits(units, tiger, schoolCrosswalk(census, null, inLayer).ids);
    expect(censusOnly.counts.school_district).toEqual({ units: 5, matched: 2 });
  });

  it('works with neither file', () => {
    const crosswalk = schoolCrosswalk(null, null, inLayer);
    expect(crosswalk.ids.size).toBe(0);
    expect(crosswalk.fromF33.size).toBe(0);
  });
});

function lea(overrides: Partial<CcdLea>): CcdLea {
  return {
    leaid: '9900001',
    fips: '99',
    name: 'Fixture Unified',
    website: 'http://www.example.org/fixture-unified',
    status: LEA_STATUS.open,
    leaType: 1,
    charter: false,
    gradeLow: 'PK',
    gradeHigh: '12',
    ...overrides,
  };
}

describe('the directory website of a school unit', () => {
  it('cites the directory file and the agency row', () => {
    expect(ncesWebsite(lea({}), CHECKED_AT)).toEqual({
      address: 'http://www.example.org/fixture-unified',
      meta: {
        source_url: CCD_LEA.url,
        quote: 'LEAID 9900001: WEBSITE http://www.example.org/fixture-unified',
        confidence: 'medium',
        checked_at: CHECKED_AT,
      },
    });
    expect(ncesWebsite(lea({ status: LEA_STATUS.new }), CHECKED_AT)).not.toBeNull();
  });

  it('gives none for a closed, inactive or future agency, one with no website, or none at all', () => {
    for (const status of [LEA_STATUS.closed, LEA_STATUS.inactive, LEA_STATUS.future]) {
      expect(ncesWebsite(lea({ status }), CHECKED_AT)).toBeNull();
    }
    expect(ncesWebsite(lea({ website: null }), CHECKED_AT)).toBeNull();
    expect(ncesWebsite(undefined, CHECKED_AT)).toBeNull();
  });
});

const ZIP = 'application/x-zip-compressed';

function zips(): { f33: Buffer; ccd: Buffer } {
  const f33Text = `${[...F33_HEADER, ...F33_EXTRA].join('\t')}\r\n${f33Line({ LEAID: '9900002', PID6: '990102' })}\r\n`;
  const ccdText = `${CCD_LEA_HEADER.join(',')}\r\n${leaLine({ LEAID: '9900002', WEBSITE: 'https://www.example.org' })}\r\n`;
  return {
    f33: storedZip([{ name: F33.entry, data: Buffer.from(f33Text) }]),
    ccd: storedZip([{ name: CCD_LEA.entry, data: Buffer.from(ccdText) }]),
  };
}

/** The page the host answered once in place of a file: HTML with no content type. */
const HIGH_LOAD_PAGE =
  '<!doctype html><html><head><title>NCES.ED.GOV Currently Experiencing High Load</title></head></html>';

describe('loading the NCES files', () => {
  it('downloads and reads both files once per run', async () => {
    const files = zips();
    const { ctx, fetcher } = scriptedRun((url) => {
      if (url === F33.url) return { kind: 'body', contentType: ZIP, body: files.f33 };
      if (url === CCD_LEA.url) return { kind: 'body', contentType: ZIP, body: files.ccd };
      return undefined;
    });
    const first = await loadNces(ctx);
    const again = await loadNces(ctx);
    expect(again).toBe(first);
    expect(first.f33?.rows.get('990102')?.leaid).toBe('9900002');
    expect(first.leas?.get('9900002')?.website).toBe('https://www.example.org');
    expect(first.needsSeed).toEqual([]);
    expect(fetcher.requests.map((request) => [request.mode, request.url])).toEqual([
      ['download', F33.url],
      ['download', CCD_LEA.url],
    ]);
  });

  it('goes on without a file the host does not give, and names a terms gate as needs_seed', async () => {
    const { ctx } = scriptedRun((url) => {
      if (url === F33.url) return { kind: 'body', contentType: '', body: HIGH_LOAD_PAGE };
      if (url === CCD_LEA.url) {
        return { kind: 'body', contentType: 'text/html; charset=utf-8', body: HIGH_LOAD_PAGE };
      }
      return undefined;
    });
    const read = await loadNces(ctx);
    expect(read.f33).toBeNull();
    expect(read.leas).toBeNull();
    expect(read.needsSeed).toEqual([CCD_LEA.dataset]);
  });

  it('falls back on the stored copy when a later request fails', async () => {
    const files = zips();
    const { ctx: first, bucket } = scriptedRun((url) => {
      if (url === F33.url) return { kind: 'body', contentType: ZIP, body: files.f33 };
      if (url === CCD_LEA.url) return { kind: 'body', contentType: ZIP, body: files.ccd };
      return undefined;
    });
    await loadNces(first);
    // A later run over the same bucket, whose requests all fail.
    const down = scriptedFetcher(bucket, () => ({
      kind: 'error',
      status: 503,
      reason: 'http_status',
    }));
    const later = await loadNces(testContext(bucket, down));
    expect(down.requests).toHaveLength(2);
    expect(later.f33?.rows.size).toBe(1);
    expect(later.leas?.size).toBe(1);
    expect(later.needsSeed).toEqual([]);
  });
});
