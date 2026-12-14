import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BrowserExportError } from '../../lib/fetch/browser.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  PA_COUNTY_SELECT,
  PA_CSV_EXPORT,
  PA_DCED_OFFICIALS,
  PA_PRESSES,
  PA_REPORT_PAGE,
  officialName,
  parsePaOfficials,
  readPennsylvaniaOfficials,
  updatedDate,
} from './pa.ts';
import type { PaExportSession } from './pa.ts';
import type { DirectoryRow } from './types.ts';

const DIR = join(import.meta.dirname, '..', '__fixtures__', 'state-local-rosters', 'pa');
const NOW = new Date('2026-12-14T16:00:00.000Z');
const SOURCE = { sourceUrl: PA_REPORT_PAGE, readOn: '2026-12-14' };

async function savedCsv(): Promise<string> {
  const { bytes } = await readSavedSample(join(DIR, 'local-officials-fulton.csv'));
  return Buffer.from(bytes).toString('utf8');
}

function find(rows: readonly DirectoryRow[], unit: string, title: string): DirectoryRow[] {
  return rows.filter((row) => row.unit.name === unit && row.officeTitle === title);
}

describe('parsePaOfficials', () => {
  it('reads each official with the office, party, term end and last update', async () => {
    const parsed = parsePaOfficials(await savedCsv(), SOURCE);
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    const { rows, unread } = parsed;
    expect(rows).toHaveLength(73);
    const [chair] = find(rows, 'FULTON', 'President / Chairperson');
    expect(chair).toMatchObject({
      directory: 'pa-dced-local-officials',
      unit: { state: 'PA', name: 'FULTON', kind: 'county', county: null },
      holder: { full: 'Randy H. Bunch', first: 'Randy', last: 'Bunch' },
      role: 'Chairman',
      party: 'Republican',
      termEnd: '2028',
      selection: null,
      asOf: '2024-01-25',
      sourceUrl: PA_REPORT_PAGE,
      readOn: '2026-12-14',
      quote:
        'FULTON COUNTY, Counties, President / Chairperson, Randy H. Bunch, Chairman, Republican, 2028',
    });
    expect(find(rows, 'FULTON', 'Sheriff')[0]).toMatchObject({
      holder: { full: 'Michael Sprague' },
      termEnd: '2028',
    });
    expect(find(rows, 'MCCONNELLSBURG', 'Mayor / Executive')[0]).toMatchObject({
      unit: { name: 'MCCONNELLSBURG', kind: 'borough', county: 'FULTON' },
      holder: { full: 'Jeremy Hollinshead' },
    });
    // A suffix after a comma stays with the name.
    expect(find(rows, 'MCCONNELLSBURG', 'Council Member').map((row) => row.holder?.full)).toContain(
      'David Washabaugh IV',
    );
    expect(find(rows, 'VALLEY-HI', 'Appointed Treasurer')[0]).toMatchObject({
      unit: { name: 'VALLEY-HI', kind: 'borough' },
      selection: 'appointed',
      termEnd: null,
    });
    expect(find(rows, 'MCCONNELLSBURG', 'Elected Auditor')[0]).toMatchObject({
      selection: 'elected',
      termEnd: '2030',
    });
    expect(find(rows, 'AYR', 'Supervisor')[0]?.unit).toEqual({
      state: 'PA',
      name: 'AYR',
      kind: 'township',
      county: 'FULTON',
    });
    // The county's own site is kept; a firm's site is not the unit's.
    expect(find(rows, 'FULTON', 'Director, Voter Services')[0]?.unitSite).toBe(
      'https://www.co.fulton.pa.us',
    );
    expect(rows.filter((row) => row.unitSite !== null).map((row) => row.unitSite)).toEqual([
      'https://www.co.fulton.pa.us',
    ]);
    // Firms are listed as unread, with the unit and title only.
    expect(unread).toContain('FULTON COUNTY: Independent Auditor / CPA: RKL LLP');
    expect(unread).toContain('MCCONNELLSBURG BORO: Solicitor: DSS Law');
    expect(unread).toContain('TODD TWP: Building Code Official: PMCA');
  });

  it('never lets an address, phone, fax, email or sex into a row', async () => {
    const csv = await savedCsv();
    expect(csv).toMatch(/1 Example Road/u);
    expect(csv).toMatch(/official@example\.test/u);
    const parsed = parsePaOfficials(csv, SOURCE);
    const text = JSON.stringify(parsed);
    expect(text).not.toMatch(/Example Road|PO Box|Exampleville|00000|555555|example\.test/u);
    expect(text).not.toMatch(/"(?:Male|Female)"/u);
  });

  it('is null for text that is not the report export', () => {
    expect(parsePaOfficials('<html>Report error</html>', SOURCE)).toBeNull();
    expect(parsePaOfficials('A,B\n1,2\n', SOURCE)).toBeNull();
  });
});

describe('officialName', () => {
  it('splits a role or a suffix from the name and refuses firms', () => {
    expect(officialName('Steven L. Wible, Vice-Chairman')).toMatchObject({
      holder: { full: 'Steven L. Wible' },
      role: 'Vice-Chairman',
    });
    expect(officialName('Rick Leese, Acting Chair').role).toBe('Acting Chair');
    expect(officialName('Mrs. M. Wildena Truax').holder?.last).toBe('Truax');
    expect(officialName('Keller Engineers').holder).toBeNull();
    expect(officialName('DSS Law/Paul Schemel').holder).toBeNull();
    expect(officialName('Jim Stein, DSS Law').holder).toBeNull();
    expect(officialName('Ritchie, Ritchie, and Koontz').holder).toBeNull();
    expect(officialName('PMCA').holder).toBeNull();
  });
});

describe('updatedDate', () => {
  it('reads the report date and refuses anything else', () => {
    expect(updatedDate('1/4/2024 3:16:48 PM')).toBe('2024-01-04');
    expect(updatedDate('2/30/2024 1:00:00 AM')).toBeNull();
    expect(updatedDate('')).toBeNull();
  });
});

type ExportArgs = Parameters<PaExportSession['exportAfterChoices']>[0];

function fakeSession(
  options: readonly { value: string; label: string }[],
  answer: (county: string) => Promise<Uint8Array>,
): PaExportSession & { calls: ExportArgs[] } {
  const calls: ExportArgs[] = [];
  return {
    calls,
    readSelectOptions: () => Promise.resolve(options),
    async exportAfterChoices(args) {
      calls.push(args);
      const bytes = await answer(args.choices[0]?.value ?? '');
      return {
        bytes,
        suggestedName: 'LocalOfficial_Excel.csv',
        finalUrl: PA_REPORT_PAGE,
        status: 200,
      };
    },
  };
}

const OPTIONS = [
  { value: '-1', label: '[Select a Value]' },
  { value: 'NULL', label: '[All Counties]' },
  { value: '29', label: 'FULTON' },
  { value: '30', label: 'GREENE' },
];

function context() {
  const bucket = createMemoryBucket();
  return fixtureContext({ bucket, fetcher: fakeFetcher(bucket, {}), now: NOW });
}

describe('readPennsylvaniaOfficials', () => {
  it('exports each county with the page own controls and lists a challenged county', async () => {
    const csv = new TextEncoder().encode(await savedCsv());
    const session = fakeSession(OPTIONS, (county) =>
      county === '29'
        ? Promise.resolve(csv)
        : Promise.reject(new BrowserExportError('challenge', 'robots_challenge')),
    );
    const read = await readPennsylvaniaOfficials(context(), {
      session: () => Promise.resolve(session),
    });
    expect(session.calls).toEqual(
      ['29', '30'].map((county) => ({
        pageUrl: PA_REPORT_PAGE,
        state: 'PA',
        choices: [{ select: PA_COUNTY_SELECT, value: county }],
        presses: [...PA_PRESSES],
        buttonText: PA_CSV_EXPORT,
      })),
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.refused).toEqual([`${PA_REPORT_PAGE}#county=30`]);
    expect(read.failed).toEqual([]);
    expect(read.counts).toEqual({
      documents: 1,
      rows: 73,
      holders: 73,
      droppedContact: 0,
      unread: read.unreadLines.length,
    });
    expect(read.unreadLines.length).toBeGreaterThan(5);
  });

  it('reads only the counties asked for, and lists an export that is not the report as failed', async () => {
    const session = fakeSession(OPTIONS, () =>
      Promise.resolve(new TextEncoder().encode('<p>error</p>')),
    );
    const read = await readPennsylvaniaOfficials(context(), {
      session: () => Promise.resolve(session),
      counties: ['30'],
    });
    expect(session.calls.map((call) => call.choices[0]?.value)).toEqual(['30']);
    expect(read).toMatchObject({ kind: 'ok', failed: [`${PA_REPORT_PAGE}#county=30`], rows: [] });
  });

  it('reports a challenge on the first page as refused and a spent day as deferred', async () => {
    const challenged: PaExportSession = {
      readSelectOptions: () =>
        Promise.reject(new BrowserExportError('challenge', 'robots_challenge')),
      exportAfterChoices: () => Promise.reject(new Error('not used')),
    };
    expect(
      await readPennsylvaniaOfficials(context(), { session: () => Promise.resolve(challenged) }),
    ).toEqual({
      kind: 'refused',
      directory: PA_DCED_OFFICIALS.key,
      url: PA_REPORT_PAGE,
      status: null,
    });
    const spent = fakeSession(OPTIONS, () =>
      Promise.reject(new BrowserExportError('disallowed', 'daily_cap')),
    );
    expect(
      await readPennsylvaniaOfficials(context(), { session: () => Promise.resolve(spent) }),
    ).toEqual({ kind: 'deferred', directory: PA_DCED_OFFICIALS.key });
    const empty = fakeSession([{ value: '-1', label: '[Select a Value]' }], () =>
      Promise.reject(new Error('not used')),
    );
    expect(
      await readPennsylvaniaOfficials(context(), { session: () => Promise.resolve(empty) }),
    ).toEqual({ kind: 'not_found', directory: PA_DCED_OFFICIALS.key, url: PA_REPORT_PAGE });
  });
});
