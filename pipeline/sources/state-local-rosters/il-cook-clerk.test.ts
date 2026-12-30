import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  IL_COOK_CLERK_OFFICIALS,
  IL_COOK_CLERK_OFFICIALS_URL,
  SOURCE_IDS,
  classifyCookClerkRow,
  cookTermEndDate,
  parseCookElectionId,
  parseIlCookClerkOfficials,
  parseIlCookClerkOfficialsWithStats,
  readIlCookClerkOfficials,
} from './il-cook-clerk.ts';
import { rowCarriesContact } from './types.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_PATH = join(HERE, '__fixtures__', 'il-cook-clerk-officials.excerpt.json');

function mockStreamCtx(
  body: string,
  status = 200,
  finalUrl = IL_COOK_CLERK_OFFICIALS_URL,
): RunContext {
  const bytes = new TextEncoder().encode(body);
  return {
    today: '2026-12-27',
    fetcher: {
      stream: async (
        _req: unknown,
        consumer: (
          body: AsyncIterable<Uint8Array>,
          meta: Record<string, unknown>,
        ) => Promise<'done' | 'abort'>,
      ) => {
        async function* gen(): AsyncGenerator<Uint8Array> {
          await Promise.resolve();
          yield bytes;
        }
        const outcome = await consumer(gen(), {
          url: finalUrl,
          finalUrl,
          status,
          contentType: 'application/json',
          contentLength: bytes.byteLength,
          etag: null,
          lastModified: null,
        });
        return {
          kind: 'streamed',
          url: finalUrl,
          finalUrl,
          status,
          contentType: 'application/json',
          bytes: bytes.byteLength,
          aborted: outcome === 'abort',
          etag: null,
          lastModified: null,
        };
      },
    },
  } as unknown as RunContext;
}

describe('Suburban Cook County Clerk elected-officials JSON feed reader', () => {
  it('declares source metadata cleanly', () => {
    expect(SOURCE_IDS).toEqual(['il-cook-clerk-officials']);
    expect(IL_COOK_CLERK_OFFICIALS.key).toBe('il-cook-clerk-officials');
    expect(IL_COOK_CLERK_OFFICIALS.hosts).toEqual(['www.cookcountyclerkil.gov']);
    expect(IL_COOK_CLERK_OFFICIALS.url).toBe(IL_COOK_CLERK_OFFICIALS_URL);
  });

  it('parses MMDDYY ElectionId values and rejects malformed or impossible dates', () => {
    expect(parseCookElectionId('040125')).toEqual({
      iso: '2025-04-01',
      year: 2025,
      month: 4,
      day: 1,
    });
    expect(parseCookElectionId('040423')).toEqual({
      iso: '2023-04-04',
      year: 2023,
      month: 4,
      day: 4,
    });
    expect(parseCookElectionId('040621')).toEqual({
      iso: '2021-04-06',
      year: 2021,
      month: 4,
      day: 6,
    });
    expect(parseCookElectionId('022925')).toBeNull();
    expect(parseCookElectionId('bad')).toBeNull();
    expect(parseCookElectionId(null)).toBeNull();
  });

  it('computes exact Illinois statutory term-end dates by office category', () => {
    // Township Assessor: January 1 following election year (35 ILCS 200/2-45(a))
    expect(cookTermEndDate('township', 2029, 'Assessor')).toBe('2030-01-01');
    // Other township offices: 3rd Monday of May (60 ILCS 1/50-15(b))
    expect(cookTermEndDate('township', 2029, 'Supervisor')).toBe('2029-05-21');
    expect(cookTermEndDate('township', 2027, 'Trustee')).toBe('2027-05-17');
    // Public Library Districts: 3rd Monday of May (75 ILCS 16/30-10)
    expect(cookTermEndDate('library', 2027, 'Trustee')).toBe('2027-05-17');
    expect(cookTermEndDate('library', 2029, 'Trustee')).toBe('2029-05-21');
    expect(cookTermEndDate('library', 2031, 'Trustee')).toBe('2031-05-19');
    // Park & Fire Districts: 1st Monday of May (70 ILCS 1205/2-12; 70 ILCS 705/4a)
    expect(cookTermEndDate('park', 2027, 'Commissioner')).toBe('2027-05-03');
    expect(cookTermEndDate('fire', 2029, 'Trustee')).toBe('2029-05-07');
    // School Districts: 40 days after 1st Tuesday of April (105 ILCS 5/10-16)
    expect(cookTermEndDate('school', 2027, 'Board Member')).toBe('2027-05-16');
    expect(cookTermEndDate('school', 2029, 'Board Member')).toBe('2029-05-13');
    // Municipalities: June 30 window end (65 ILCS 5/3.1-10-15)
    expect(cookTermEndDate('municipal', 2027, 'Trustee')).toBe('2027-06-30');
    expect(cookTermEndDate('municipal', 2029, 'Mayor')).toBe('2029-06-30');
  });

  it('classifies suburban offices kind-first and excludes village/township library trustees and Chicago', () => {
    expect(classifyCookClerkRow('Village of Oak Park', 'Library Trustee')).toEqual({
      kind: 'skip',
      reason: 'village_library_trustee',
    });
    expect(classifyCookClerkRow('Cicero Township', 'Library Trustee')).toEqual({
      kind: 'skip',
      reason: 'township_library_trustee',
    });
    expect(classifyCookClerkRow('Acorn Public Library District', 'Trustee')).toMatchObject({
      kind: 'keep',
      category: 'library',
      unitKind: 'special_district',
      officeTitle: 'Trustee',
      bodyName: 'Board of Trustees',
      role: null,
    });
    expect(
      classifyCookClerkRow('Alsip-Merrionette Park Public Library District', 'President'),
    ).toMatchObject({
      kind: 'keep',
      category: 'library',
      unitKind: 'special_district',
      officeTitle: 'Trustee',
      role: 'President',
    });
    expect(classifyCookClerkRow('Chicago Heights Park District', 'Commissioner')).toMatchObject({
      kind: 'keep',
      category: 'park',
      unitName: 'Chicago Heights Park District',
    });
    expect(classifyCookClerkRow('Chicago Park District', 'Commissioner')).toEqual({
      kind: 'skip',
      reason: 'out_of_scope',
    });
    expect(classifyCookClerkRow('Village of Elk Grove Village', 'Mayor')).toMatchObject({
      kind: 'keep',
      category: 'municipal',
      unitName: 'Elk Grove Village',
      unitKind: 'village',
      officeTitle: 'President',
    });
    expect(classifyCookClerkRow('City of Countryside, Ward 1', 'Alderperson')).toMatchObject({
      kind: 'keep',
      category: 'municipal',
      unitName: 'Countryside',
      unitKind: 'city',
      officeTitle: 'Alderperson',
      seat: 'Ward 1',
    });
  });

  it('parses the real PII-redacted live Cook County Clerk fixture with exact exclusions and term ends', async () => {
    const sample = await readSavedSample(FIXTURE_PATH);
    const jsonText = new TextDecoder('utf-8').decode(sample.bytes);

    const parsed = parseIlCookClerkOfficialsWithStats(jsonText, {
      sourceUrl: IL_COOK_CLERK_OFFICIALS_URL,
      readOn: '2026-12-27',
    });

    expect(parsed.ok).toBe(true);
    expect(parsed.unread).toEqual([]);
    expect(parsed.stats.totalInputRows).toBe(98);
    expect(parsed.stats.skippedVillageLibraryTrustees).toBe(4);
    expect(parsed.stats.skippedTownshipLibraryTrustees).toBe(2);
    expect(parsed.stats.skippedExpiredTerm).toBe(6);
    expect(parsed.stats.skippedOutOfScope).toBe(4);
    expect(parsed.stats.droppedContact).toBe(0);
    expect(parsed.stats.emitted).toBe(82);
    expect(parsed.stats.byCategory).toEqual({
      municipal: 19,
      township: 8,
      park: 14,
      library: 21,
      fire: 5,
      school: 15,
    });

    // Every emitted row has an exact ISO termEnd within the 1-year reader floor, no fabricated termStart, and zero PII.
    expect(parsed.rows.every((r) => r.termStart === null)).toBe(true);
    expect(parsed.rows.every((r) => r.termEnd !== null && r.termEnd > '2025-12-27')).toBe(true);
    expect(parsed.rows.every((r) => r.electionYears.length === 1)).toBe(true);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(parsed.rows.some((r) => (r.officeTitle ?? '').toLowerCase() === 'library trustee')).toBe(
      false,
    );

    // Oak Park SD 97 had 8 raw rows including 1 Secretary whose term ended in 2026 (within the 1-year floor for stage 9).
    const oakParkSchools = parsed.rows.filter(
      (r) => r.unit.kind === 'school_district' && r.unit.name === 'Oak Park School District 97',
    );
    expect(oakParkSchools).toHaveLength(8);

    // Barrington Hills Park District had 5 raw rows including 1 expired Commissioner; 4 remain.
    const bhPark = parsed.rows.filter(
      (r) => r.unit.kind === 'special_district' && r.unit.name === 'Barrington Hills Park District',
    );
    expect(bhPark).toHaveLength(4);
    expect(bhPark.some((r) => r.role === 'President')).toBe(true);

    // Countryside Ward 1 has both staggered seats (2027 and 2029).
    const countrysideW1 = parsed.rows.filter(
      (r) => r.unit.name === 'Countryside' && r.seat === 'Ward 1',
    );
    expect(countrysideW1.map((r) => r.electionYears[0]).sort()).toEqual([2027, 2029]);
  });

  it('drops personal contact columns on ingest and fails closed on HTML or empty payloads', async () => {
    const payloadWithPii = JSON.stringify({
      Status: false,
      Message: null,
      Officials: [
        {
          Office: 'President',
          Jurisdiction: 'Village of Alsip',
          FirstName: 'Dr. Jordan',
          MiddleName: 'A.',
          LastName: 'Mercer',
          SuffixName: 'Jr.',
          NickName: 'Jordy',
          ElectionId: '040125',
          Term: 4,
          Address1_1: '123 Private Home Ln',
          City1: 'Alsip',
          State1: 'IL',
          Zip1: '60803',
          Phone1: '708-555-0199',
          Email1: 'private@example.com',
          Url1: 'https://private.example.com',
        },
        {
          Office: 'Library Trustee',
          Jurisdiction: 'Village of Alsip',
          FirstName: 'Alex',
          MiddleName: null,
          LastName: 'Vance',
          SuffixName: null,
          ElectionId: '040125',
          Term: 4,
          Phone1: '708-555-0100',
        },
      ],
    });

    const read = await readIlCookClerkOfficials(mockStreamCtx(payloadWithPii));
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(1);
    const row = read.rows[0];
    expect(row).toBeDefined();
    if (row === undefined) return;
    expect(row.holder?.full).toBe('Jordan A. Mercer Jr.');
    expect(row.termStart).toBeNull();
    expect(row.termEnd).toBe('2029-06-30');
    expect(row.quote).not.toContain('708-555-0199');
    expect(row.quote).not.toContain('private@example.com');
    expect(row.quote).not.toContain('123 Private Home Ln');
    expect(rowCarriesContact(row)).toBe(false);

    expect(
      parseIlCookClerkOfficials('<html><body>Maintenance</body></html>', {
        sourceUrl: IL_COOK_CLERK_OFFICIALS_URL,
        readOn: '2026-12-27',
      }).kind,
    ).toBe('format');

    const errRead = await readIlCookClerkOfficials(mockStreamCtx('', 503));
    expect(errRead.kind).toBe('fetch_error');
  });
});
