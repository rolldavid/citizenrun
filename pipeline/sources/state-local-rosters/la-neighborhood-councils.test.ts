import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { Fetcher, FetchRequest, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import { classifyDirectoryRole, matchDirectoryUnit } from '../../stages/local/directory-match.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  LA_NC_CERTIFIED_URL,
  LA_NC_RESULTS_URL,
  LA_NEIGHBORHOOD_COUNCILS,
  laNcAddedUnitEntry,
  normalizeBallotPersonName,
  parseLaNcAffirmedPdf,
  parseLaNcCanvassPdf,
  parseLaNcCertifiedIndex,
  parseLaNcResultsIndex,
  readLaNeighborhoodCouncils,
} from './la-neighborhood-councils.ts';
import { directoryRow, holderName, rowCarriesContact } from './types.ts';

const FIXTURES_DIR = join(import.meta.dirname, '__fixtures__', 'la-neighborhood-councils');

function mockRunContext(
  responses: ReadonlyMap<string, { readonly bytes: Uint8Array; readonly contentType: string }>,
  today = '2026-12-27',
) {
  const bucket = createMemoryBucket();
  const requested: string[] = [];
  const fetcher: Fetcher = {
    fetch() {
      return Promise.reject(new Error('fetch must not be called; use transientStream'));
    },
    download() {
      return Promise.reject(new Error('download must not be called; use transientStream'));
    },
    async stream(
      req: FetchRequest,
      consume: (body: Readable, meta: StreamMeta) => Promise<'done' | 'abort'>,
    ): Promise<StreamResult> {
      expect(req.transientStream).toBe(true);
      requested.push(req.url);
      const entry = responses.get(req.url);
      if (entry === undefined) {
        return { kind: 'error', status: 404, url: req.url, message: 'not found' };
      }
      const meta: StreamMeta = {
        status: 200,
        contentType: entry.contentType,
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: entry.bytes.byteLength,
      };
      const outcome = await consume(Readable.from([entry.bytes]), meta);
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: entry.bytes.byteLength,
        aborted: outcome === 'abort',
      };
    },
  };
  return {
    ctx: fixtureContext({
      bucket,
      fetcher,
      now: new Date(`${today}T12:00:00Z`),
    }),
    requested,
  };
}

describe('la-neighborhood-councils', () => {
  it('parses the live LA City Clerk results index: 66 voted + 21 affirmed = 87 councils (not 99)', async () => {
    const { bytes } = await readSavedSample(join(FIXTURES_DIR, '2025-nc-election-results.html'));
    const index = parseLaNcResultsIndex(Buffer.from(bytes).toString('utf8'));

    expect(index.voted).toHaveLength(66);
    expect(index.affirmed).toHaveLength(21);
    expect(index.totalCouncils).toBe(87);
    // Protocol-relative link on Bel Air-Beverly Crest must normalize to https://.
    expect(index.voted.find((v) => v.slug === 'bel-air-beverly-crest')?.pdfUrl).toBe(
      'https://cityclerk.lacity.org/election/Official_Results_Bel_Air_Beverly_Crest_NC.pdf',
    );
    expect(index.affirmed.map((a) => a.councilName)).toContain('Mission Hills');
    expect(index.affirmed.map((a) => a.councilName)).toContain('North Hills East');
  });

  it('matches all 21 affirmed councils on the live Certified Candidate Lists page', async () => {
    const [resSample, certSample] = await Promise.all([
      readSavedSample(join(FIXTURES_DIR, '2025-nc-election-results.html')),
      readSavedSample(join(FIXTURES_DIR, '2025-list-certified-candidates.html')),
    ]);
    const index = parseLaNcResultsIndex(Buffer.from(resSample.bytes).toString('utf8'));
    const certMap = parseLaNcCertifiedIndex(Buffer.from(certSample.bytes).toString('utf8'));

    expect(certMap.size).toBe(87);
    for (const affirmed of index.affirmed) {
      const match = certMap.get(affirmed.slug);
      expect(match, `missing certified list for ${affirmed.councilName}`).toBeDefined();
      expect(match?.pdfUrl).toMatch(/^https:\/\/cityclerk\.lacity\.org\/election\/.*\.pdf$/);
    }
  });

  it('parses Arleta canvass PDF keeping only starred winners as elected advisory members', async () => {
    const { bytes } = await readSavedSample(join(FIXTURES_DIR, 'arleta-canvass.txt'));
    const parsed = parseLaNcCanvassPdf(Buffer.from(bytes).toString('utf8'), {
      councilName: 'Arleta',
      sourceUrl: 'https://cityclerk.lacity.org/election/Official_Results_Arleta_NC.pdf',
      readOn: '2026-12-27',
    });

    expect(parsed.contests).toBe(5);
    expect(parsed.seatsTotal).toBe(7);
    expect(parsed.electionDate).toBe('2025-05-13');
    expect(parsed.electionYear).toBe(2025);
    expect(parsed.unread).toEqual([]);
    expect(parsed.rows).toHaveLength(7);

    const names = parsed.rows.map((r) => r.holder?.full);
    expect(names).toContain('Raymond Duran');
    expect(names).toContain('Jaime Gallo');
    expect(names).toContain('David B. Hunt');
    // Unstarred losing candidates must be excluded.
    expect(names).not.toContain('Jordan Halem');
    expect(names).not.toContain('Gregory Enriquez');

    for (const row of parsed.rows) {
      expect(row.officeTitle).toBe('Neighborhood Council Board Member (Advisory)');
      expect(row.bodyName).toBe('Arleta Neighborhood Council (Advisory)');
      expect(row.selection).toBe('elected');
      expect(row.electionMethod).toBe('Vote');
      expect(row.role).toBeNull();
      expect(rowCarriesContact(row)).toBe(false);
    }
  });

  it('parses Mission Hills Board Affirmation PDF as affirmed/unopposed, never falsely elected by vote', async () => {
    const { bytes } = await readSavedSample(join(FIXTURES_DIR, 'mission-hills-affirmed.txt'));
    const parsed = parseLaNcAffirmedPdf(Buffer.from(bytes).toString('utf8'), {
      councilName: 'Mission Hills',
      sourceUrl: 'https://cityclerk.lacity.org/election/MHNC_Certified_2025_NC_List.pdf',
      readOn: '2026-12-27',
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.contests).toBe(5);
    expect(parsed?.seatsTotal).toBe(4);
    expect(parsed?.countMismatches).toEqual([]);
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows).toHaveLength(4);

    for (const row of parsed?.rows ?? []) {
      expect(row.officeTitle).toBe('Neighborhood Council Board Member (Advisory)');
      expect(row.bodyName).toBe('Mission Hills Neighborhood Council (Advisory)');
      expect(row.selection).toBeNull();
      expect(row.role).toBe('Affirmed');
      expect(row.electionMethod).toBe('Board Affirmation (Unopposed)');
      expect(rowCarriesContact(row)).toBe(false);
    }
  });

  it('refuses certified PDFs without BOARD AFFIRMATION banner and flags candidate count mismatches', () => {
    const nonAffirmed = `ARLETA NEIGHBORHOOD COUNCIL (ANC)\nAt-Large\t1 Certified Candidate(s)\nRAYMOND DURAN\t2/10/2025\n`;
    expect(
      parseLaNcAffirmedPdf(nonAffirmed, {
        councilName: 'Arleta',
        sourceUrl: 'https://cityclerk.lacity.org/election/ANC_Certified_2025_NC_List.pdf',
        readOn: '2026-12-27',
      }),
    ).toBeNull();

    const mismatched = [
      'BOARD AFFIRMATION*',
      'MISSION HILLS NEIGHBORHOOD COUNCIL (MHNC)\tCreated 03/12/25, 03:08PM',
      'At-Large Stakeholder\t2 Certified Candidate(s)',
      'Ballot Name\tCertified Date',
      'KYE HILL\t2/24/2025',
    ].join('\n');
    const parsed = parseLaNcAffirmedPdf(mismatched, {
      councilName: 'Mission Hills',
      sourceUrl: 'https://cityclerk.lacity.org/election/MHNC_Certified_2025_NC_List.pdf',
      readOn: '2026-12-27',
    });
    expect(parsed?.countMismatches).toHaveLength(1);
    expect(parsed?.countMismatches[0]).toContain('expected 2, found 1');
  });

  it('reads voted canvass and affirmed certified lists end-to-end without fetching certified PDFs for voted councils', async () => {
    const [arletaSample, mhncSample] = await Promise.all([
      readSavedSample(join(FIXTURES_DIR, 'arleta-canvass.txt')),
      readSavedSample(join(FIXTURES_DIR, 'mission-hills-affirmed.txt')),
    ]);

    const miniResultsHtml = `
      <div class="paragraph--type--graphic-menu-item">
        <div class="menu-item-title">Region 1</div>
        <div class="field--name-field-description">
          <p>
            <a href="https://cityclerk.lacity.org/election/Official_Results_Arleta_NC.pdf">Arleta</a><br>
            Mission Hills* <sup>(Board Affirmation)</sup>
          </p>
        </div>
      </div>`;
    const miniCertifiedHtml = `
      <div class="card">
        <div class="card-description">
          <p>
            <a href="https://cityclerk.lacity.org/election/ANC_Certified_2025_NC_List.pdf">Arleta</a><br>
            <a href="https://cityclerk.lacity.org/election/MHNC_Certified_2025_NC_List.pdf">Mission Hills</a>* <sup>(Board Affirmation)</sup>
          </p>
        </div>
      </div>`;

    const responses = new Map<string, { bytes: Uint8Array; contentType: string }>([
      [LA_NC_RESULTS_URL, { bytes: Buffer.from(miniResultsHtml), contentType: 'text/html' }],
      [LA_NC_CERTIFIED_URL, { bytes: Buffer.from(miniCertifiedHtml), contentType: 'text/html' }],
      [
        'https://cityclerk.lacity.org/election/Official_Results_Arleta_NC.pdf',
        { bytes: arletaSample.bytes, contentType: 'application/pdf' },
      ],
      [
        'https://cityclerk.lacity.org/election/MHNC_Certified_2025_NC_List.pdf',
        { bytes: mhncSample.bytes, contentType: 'application/pdf' },
      ],
    ]);

    const { ctx, requested } = mockRunContext(responses);
    const read = await readLaNeighborhoodCouncils(ctx, {
      minCouncils: 2,
      pdfLines: (b) => Promise.resolve(Buffer.from(b).toString('utf8')),
    });

    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    // Must NOT fetch the certified candidate PDF for Arleta (which had a voted canvass).
    expect(requested).not.toContain(
      'https://cityclerk.lacity.org/election/ANC_Certified_2025_NC_List.pdf',
    );
    expect(requested).toContain(
      'https://cityclerk.lacity.org/election/MHNC_Certified_2025_NC_List.pdf',
    );
    expect(read.rows).toHaveLength(11);
    expect(read.rows.filter((r) => r.selection === 'elected')).toHaveLength(7);
    expect(
      read.rows.filter((r) => r.electionMethod === 'Board Affirmation (Unopposed)'),
    ).toHaveLength(4);
  });

  it('preserves last-good rows on fetch error or council-count drop below floor', async () => {
    const saved = [
      directoryRow({
        directory: LA_NEIGHBORHOOD_COUNCILS.key,
        unit: {
          state: 'CA',
          name: 'Arleta Neighborhood Council',
          kind: 'special_district',
          county: 'Los Angeles',
        },
        officeTitle: 'Neighborhood Council Board Member (Advisory)',
        holder: holderName('Raymond Duran'),
        selection: 'elected',
        sourceUrl: LA_NC_RESULTS_URL,
        quote: 'Arleta Neighborhood Council | Raymond Duran',
        readOn: '2026-12-20',
      }),
    ];

    const { ctx } = mockRunContext(new Map());
    const read = await readLaNeighborhoodCouncils(ctx, { lastGood: saved });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.rows).toEqual(saved);
    }
  });

  it('normalizes ballot names and builds validated added-units entries', () => {
    expect(normalizeBallotPersonName('RAYMOND DURAN')).toBe('Raymond Duran');
    expect(normalizeBallotPersonName('MARIA DE LA CRUZ JR.')).toBe('Maria de la Cruz Jr.');
    expect(normalizeBallotPersonName("SEAN O'CONNOR III")).toBe("Sean O'Connor III");

    const unit = laNcAddedUnitEntry(
      { name: 'Mission Hills', affirmed: true },
      { verifiedOn: '2026-12-27' },
    );
    expect(unit).toMatchObject({
      key: 'la-nc:mission-hills',
      name: 'Mission Hills Neighborhood Council',
      kind: 'special_district',
      state: 'CA',
      class: 'neighborhood-council-advisory',
    });

    const parsed = parseLaNcCanvassPdf(
      [
        'ARLETA NEIGHBORHOOD COUNCIL (ANC)',
        'Tuesday, May 13, 2025',
        'At-Large Representative',
        '(Vote For 1)',
        'CANDIDATE (* Elected)\tVOTES CAST',
        '* ALEX SAMPLE\t42',
      ].join('\n'),
      { councilName: 'Arleta', sourceUrl: LA_NC_RESULTS_URL, readOn: '2026-12-27' },
    );
    const row = parsed.rows[0];
    expect(row?.unit.county).toBeNull();
    expect(row?.unit.key).toBe('la-nc:arleta');
    const matched = matchDirectoryUnit(
      {
        unit_key: row?.unit.key ?? null,
        unit_name: row?.unit.name ?? '',
        unit_kind: row?.unit.kind ?? null,
        unit_county: row?.unit.county ?? null,
      },
      [
        {
          source_key: 'la-nc:arleta',
          kind: 'special_district',
          name: 'Arleta Neighborhood Council',
          state: 'CA',
          parent_key: 'state:CA',
          county: null,
        },
      ],
    );
    expect(matched).toBe('la-nc:arleta');
    expect(
      classifyDirectoryRole(
        {
          office_title: row?.officeTitle ?? null,
          body_name: row?.bodyName ?? null,
          role: row?.role ?? null,
          unit_kind: row?.unit.kind ?? null,
        },
        'special_district',
        'CA',
      ),
    ).toBe('member');
  });
});
