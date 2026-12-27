import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { isPublicPartyReader } from './official-affiliation.ts';
import {
  LA_DEMOCRATIC_PARISH_EXECUTIVE_COMMITTEE_DISTRICT,
  LA_FORBIDDEN_PII_COLUMNS,
  LA_PARTY_COMMITTEE_CONFIGS,
  LA_PARTY_COMMITTEE_SOURCES,
  LA_REPUBLICAN_PARISH_EXECUTIVE_COMMITTEE_DISTRICT,
  LA_REPUBLICAN_STATE_CENTRAL_COMMITTEE,
  laPartyCommitteePeriod,
  loadLaPartyRecipe,
  parseLaPartyCommitteeCsv,
  readLaPartyCommittee,
} from './la-party-committees.ts';
import type { LaPartyCommitteeConfig } from './la-party-committees.ts';

const TODAY = '2026-12-27';
const HEADER =
  'OfficeTitle,OfficeTitleDescription,FirstName,LastName,Suffix,Address,City,State,Zip,Phone,Party,Race,Gender,ExpDate,Parish ';

function buildCsv(rows: readonly (readonly string[])[]): string {
  const escape = (cell: string): string => `"${cell.replaceAll('"', '""')}"`;
  return [HEADER, ...rows.map((r) => r.map(escape).join(','))].join('\r\n');
}

function makeRsccRows(count: number): string[][] {
  const rows: string[][] = [];
  for (let i = 0; i < count; i += 1) {
    const isBlankParty = i < 15;
    const isQuotedNick = i === 15;
    const isMultiNick = i === 16;
    const isMultiParish = i === 17;
    const first = isQuotedNick
      ? "'Mike'"
      : isMultiNick
        ? "Michael 'Big Mike'"
        : `Alex ${String.fromCharCode(65 + (i % 26))}.`;
    const last = isMultiNick ? 'Sample' : `Member${String.fromCharCode(65 + (i % 26))}`;
    const suffix = i === 18 ? 'III' : '';
    rows.push([
      'RSCC Member',
      `${String((i % 39) + 1)}th Senatorial District, Division ${String.fromCharCode(65 + (i % 8))}`,
      first,
      last,
      suffix,
      `123 Private Street Apt ${String(i)}`,
      'Baton Rouge',
      'LA',
      '70801',
      '(225) 555-0199',
      isBlankParty ? '' : 'Republican',
      'White',
      'Female',
      isBlankParty ? '' : '03/18/2028',
      isMultiParish ? 'ORLEANS, ST. BERNARD, ST. TAMMANY ' : 'ST. TAMMANY ',
    ]);
  }
  return rows;
}

function makeParishDistrictRows(
  title: string,
  party: string,
  count: number,
  blankPartyCount: number,
): string[][] {
  const rows: string[][] = [];
  for (let i = 0; i < count; i += 1) {
    const isBlank = i < blankPartyCount;
    rows.push([
      i === count - 1 ? `${title} at Large` : title,
      `District  ${String((i % 12) + 1)}`,
      `Pat ${String.fromCharCode(65 + (i % 26))}.`,
      `Example${String.fromCharCode(65 + (i % 26))}`,
      '',
      '456 Secret Ave',
      'Crowley',
      'LA',
      '70526',
      '337-555-0144',
      isBlank ? '' : party,
      'Other',
      'Male',
      isBlank ? '' : '04/03/2028',
      i % 2 === 0 ? 'ACADIA ' : 'DESOTO ',
    ]);
  }
  return rows;
}

const rsccConfig = LA_PARTY_COMMITTEE_CONFIGS[0] as LaPartyCommitteeConfig;
const rpecDistConfig = LA_PARTY_COMMITTEE_CONFIGS[1] as LaPartyCommitteeConfig;
const dpecDistConfig = LA_PARTY_COMMITTEE_CONFIGS[2] as LaPartyCommitteeConfig;

describe('Louisiana SOS party committee exports (RSCC + RPEC/DPEC district)', () => {
  it('declares all three party committee sources and excludes them from public-office party readers', () => {
    expect(LA_PARTY_COMMITTEE_SOURCES.map((s) => s.key)).toEqual([
      LA_REPUBLICAN_STATE_CENTRAL_COMMITTEE.key,
      LA_REPUBLICAN_PARISH_EXECUTIVE_COMMITTEE_DISTRICT.key,
      LA_DEMOCRATIC_PARISH_EXECUTIVE_COMMITTEE_DISTRICT.key,
    ]);
    for (const source of LA_PARTY_COMMITTEE_SOURCES) {
      expect(isPublicPartyReader(source.key)).toBe(false);
    }
  });

  it('validates all declarative YAML recipes under data/rosters/recipes/LA/', async () => {
    for (const cfg of LA_PARTY_COMMITTEE_CONFIGS) {
      const recipe = await loadLaPartyRecipe(cfg.key);
      expect(recipe.id).toBe(cfg.key);
      expect(recipe.office_id).toBe(cfg.officeId);
      expect(recipe.url).toBe(cfg.url);
      expect(recipe.party_post).toBe(true);
      expect(recipe.unit_kind).toBeNull();
      expect(recipe.cycle_term_end).toBe(cfg.cycleTermEnd);
      expect(recipe.guards.leave_party_empty_when_blank).toBe(true);
      expect(recipe.columns.forbidden_pii).toEqual([...LA_FORBIDDEN_PII_COLUMNS]);
    }
  });

  it('parses 226 RSCC rows, leaves 15 empty party cells null, strips all PII, and tags as party posts', () => {
    const csv = buildCsv(makeRsccRows(226));
    const read = parseLaPartyCommitteeCsv(rsccConfig, csv, TODAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    expect(read.rows).toHaveLength(226);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.counts.unread).toBe(0);

    // Every row is tagged as a party post (`unit.kind === null`), never a public seat.
    for (const row of read.rows) {
      expect(row.unit.kind).toBeNull();
      expect(row.unit.name).toBe('Louisiana Republican Party');
      expect(row.officeTitle).toBe('Republican State Central Committee Member');
      expect(row.bodyName).toBe('Louisiana Republican State Central Committee');
    }

    // Critical guard: 15 rows with empty party cell keep party=null and termEnd=null.
    const blankPartyRows = read.rows.filter((r) => r.party === null);
    const republicanRows = read.rows.filter((r) => r.party === 'Republican');
    expect(blankPartyRows).toHaveLength(15);
    expect(republicanRows).toHaveLength(211);
    expect(blankPartyRows.every((r) => r.termEnd === null && r.selection === null)).toBe(true);
    expect(
      republicanRows.every((r) => r.termEnd === '2028-03-18' && r.selection === 'elected'),
    ).toBe(true);

    // Nicknames & multi-parish handling preserved cleanly.
    expect(read.rows[15]?.holder?.full).toBe("'Mike' MemberP");
    expect(read.rows[15]?.holder?.first).toBe('Mike');
    expect(read.rows[16]?.holder?.full).toBe("Michael 'Big Mike' Sample");
    expect(read.rows[16]?.holder?.first).toBe('Michael');
    expect(read.rows[17]?.unit.county).toBeNull();
    expect(read.rows[18]?.unit.county).toBe('St. Tammany Parish');

    // Zero PII leakage: address, city, zip, phone, race, gender never appear anywhere in output.
    const serialized = JSON.stringify(read);
    expect(serialized).not.toMatch(/Private Street|70801|555-0199|White|Female/);
  });

  it('supports parish district party committees (RPEC 066_0 and DPEC 056_0) with the same guards', () => {
    const rpecCsv = buildCsv(makeParishDistrictRows('RPEC Member', 'Republican', 60, 12));
    const rpecRead = parseLaPartyCommitteeCsv(rpecDistConfig, rpecCsv, TODAY);
    expect(rpecRead.kind).toBe('ok');
    if (rpecRead.kind === 'ok') {
      expect(rpecRead.rows).toHaveLength(60);
      expect(rpecRead.rows.filter((r) => r.party === null)).toHaveLength(12);
      expect(rpecRead.rows.filter((r) => r.party === 'Republican')).toHaveLength(48);
      expect(rpecRead.rows[0]?.unit).toEqual({
        state: 'LA',
        kind: null,
        name: 'Acadia Parish Republican Party',
        county: 'Acadia Parish',
      });
      expect(rpecRead.rows[1]?.unit.name).toBe('De Soto Parish Republican Party');
      expect(rpecRead.rows[0]?.seat).toBe('District 1');
      expect(JSON.stringify(rpecRead)).not.toMatch(/Secret Ave|70526|555-0144|Other|Male/);
    }

    const dpecCsv = buildCsv(makeParishDistrictRows('DPEC Member', 'Democrat', 55, 8));
    const dpecRead = parseLaPartyCommitteeCsv(dpecDistConfig, dpecCsv, TODAY);
    expect(dpecRead.kind).toBe('ok');
    if (dpecRead.kind === 'ok') {
      expect(dpecRead.rows).toHaveLength(55);
      expect(dpecRead.rows.filter((r) => r.party === null)).toHaveLength(8);
      expect(dpecRead.rows.filter((r) => r.party === 'Democrat')).toHaveLength(47);
      expect(dpecRead.rows[0]?.bodyName).toBe('Acadia Parish Democratic Executive Committee');
    }
  });

  it('rejects expired cycle dates, malformed headers, and wrong office files', () => {
    expect(laPartyCommitteePeriod(rsccConfig, '2028-03-18')).toBe(true);
    expect(laPartyCommitteePeriod(rsccConfig, '2028-03-19')).toBe(false);
    expect(laPartyCommitteePeriod(rpecDistConfig, '2028-04-03')).toBe(true);
    expect(laPartyCommitteePeriod(rpecDistConfig, '2028-04-04')).toBe(false);

    const csv = buildCsv(makeRsccRows(60));
    expect(parseLaPartyCommitteeCsv(rsccConfig, csv, '2028-03-19').kind).toBe('format');
    expect(
      parseLaPartyCommitteeCsv(rsccConfig, csv.replace('OfficeTitle', 'BadColumn'), TODAY).kind,
    ).toBe('format');
    expect(
      parseLaPartyCommitteeCsv(rsccConfig, csv.replaceAll('RSCC Member', 'Sheriff'), TODAY).kind,
    ).toBe('format');
  });

  it('streams transiently in memory and enforces period gate in readLaPartyCommittee', async () => {
    const csv = buildCsv(makeRsccRows(60));
    const seenTransient: boolean[] = [];
    const fetcher = {
      fetch: () =>
        Promise.reject(new Error('fetch should not be called; stream must be used transiently')),
      download: () =>
        Promise.reject(new Error('download should not be called; stream must be used transiently')),
      stream: async (req, consume) => {
        seenTransient.push(req.transientStream === true);
        const body = Readable.from([Buffer.from(csv, 'utf8')]);
        const bytes = Buffer.byteLength(csv, 'utf8');
        const decision = await consume(body, {
          status: 200,
          contentType: 'text/csv',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes,
        });
        return {
          kind: 'streamed' as const,
          finalUrl: req.url,
          status: 200,
          bytes,
          aborted: decision === 'abort',
        };
      },
    } satisfies Fetcher;

    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      fetcher,
      bucket,
      now: new Date(`${TODAY}T12:00:00.000Z`),
    });
    const res = await readLaPartyCommittee(ctx, rsccConfig);
    expect(res.kind).toBe('ok');
    expect(seenTransient).toEqual([true]);

    // After term expires, reader returns not_found without issuing any network call.
    const expiredCtx = fixtureContext({
      fetcher,
      bucket,
      now: new Date('2028-03-19T12:00:00.000Z'),
    });
    const expiredRes = await readLaPartyCommittee(expiredCtx, rsccConfig);
    expect(expiredRes.kind).toBe('not_found');
  });
});
