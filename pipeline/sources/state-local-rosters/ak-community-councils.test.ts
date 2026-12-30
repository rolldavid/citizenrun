import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { Fetcher, FetchRequest, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import { classifyDirectoryRole, matchDirectoryUnit } from '../../stages/local/directory-match.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  AK_COMMUNITY_COUNCILS,
  AK_COMMUNITY_COUNCILS_URL,
  akCcAddedUnitEntry,
  parseAkCommunityCouncilsPdf,
  readAkCommunityCouncils,
} from './ak-community-councils.ts';
import { directoryRow, holderName, rowCarriesContact } from './types.ts';

const FIXTURES_DIR = join(import.meta.dirname, '__fixtures__', 'ak-community-councils');

function mockRunContext(
  responses: ReadonlyMap<string, { readonly bytes: Uint8Array; readonly contentType: string }>,
  today = '2026-12-27',
) {
  const bucket = createMemoryBucket();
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
  return fixtureContext({
    bucket,
    fetcher,
    now: new Date(`${today}T12:00:00Z`),
  });
}

describe('ak-community-councils', () => {
  it('parses the 14-page Anchorage Community Councils PDF, strictly excluding FCC delegates and umbrella staff', async () => {
    const { bytes } = await readSavedSample(join(FIXTURES_DIR, 'fcc-contact-list-2026-12-23.txt'));
    const parsed = parseAkCommunityCouncilsPdf(Buffer.from(bytes).toString('utf8'), {
      sourceUrl: AK_COMMUNITY_COUNCILS_URL,
      readOn: '2026-12-27',
    });

    expect(parsed.asOf).toBe('2026-12-23');
    expect(parsed.councils).toHaveLength(35);
    expect(parsed.umbrellaExcluded).toBe(true);
    expect(parsed.rows).toHaveLength(154);
    expect(parsed.excludedDelegates).toBe(69);
    expect(parsed.unread).toEqual([]);

    // Zero delegate, alternate, staff, or umbrella federation rows may leak into officers.
    for (const row of parsed.rows) {
      expect(row.officeTitle).toBe('Community Council Officer (Advisory)');
      expect(row.bodyName).toContain('(Advisory)');
      expect(row.unit.name).not.toMatch(/Federation of Community Councils/i);
      expect(row.role).not.toMatch(/fcc|delegate|alternat|alternar|director|admin|liaison|past/i);
      expect(row.selection).toBe('elected');
      expect(rowCarriesContact(row)).toBe(false);
    }

    // Girdwood wrapped Supervisor / Co-Chair rows and website URL parse cleanly.
    const girdwood = parsed.rows.filter((r) => r.unit.name === 'Girdwood Board of Supervisors');
    expect(girdwood).toHaveLength(6);
    expect(girdwood.map((r) => r.holder?.full)).toContain('Jennifer Wingard');
    expect(girdwood.map((r) => r.holder?.full)).toContain('Kellie Okonek');
    expect(girdwood.every((r) => r.bodyPage === 'https://muni.org/gbos')).toBe(true);

    // Chugiak President Daryl Parks must not lose his surname.
    const chugiak = parsed.rows.find(
      (r) => r.unit.name === 'Chugiak Community Council' && r.role === 'President',
    );
    expect(chugiak?.holder?.full).toBe('Daryl Parks');
  });

  it('drops raw emails, phone numbers, PO boxes, and street addresses at parse time', () => {
    const rawWithPii = [
      'Community Councils Contact List\t1',
      '12/23/2026',
      'ABBOTT LOOP',
      'Last Thurs 6:30 pm 100 Sample Rd\tElections are in September',
      'Board Position\tName\tEmail\tPhone #\tCommittee\tMailing Address\tCity\tZip Code',
      'council@example.test\t100 Sample Lane, #100 Anchorage 99503',
      'Chair\tJane Doe\tjane@example.test\t907-555-0101\t\tPO Box 12345\tAnchorage\t99503',
      'FCC Delegate\tJohn Smith\tjohn@example.test\t(907) 555-0199',
      'FCC Alternare\tSam Lee\tsam@example.test',
      'Member-At-Large Alex Rivera\talex@example.test\t907-555-0155',
      'Secretary\tVacant',
    ].join('\n');

    const parsed = parseAkCommunityCouncilsPdf(rawWithPii, {
      sourceUrl: AK_COMMUNITY_COUNCILS_URL,
      readOn: '2026-12-27',
    });

    expect(parsed.councils).toHaveLength(1);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.excludedDelegates).toBe(2);
    expect(parsed.vacantSkipped).toBe(1);
    expect(parsed.rows.map((r) => [r.role, r.holder?.full, r.electionMonth])).toEqual([
      ['Chair', 'Jane Doe', 9],
      ['Member-At-Large', 'Alex Rivera', 9],
    ]);

    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toContain('@');
    expect(serialized).not.toContain('555-0101');
    expect(serialized).not.toContain('Fireweed');
    expect(serialized).not.toContain('12345');
  });

  it('reads end-to-end through RunContext and preserves last-good rows on failure', async () => {
    const { bytes } = await readSavedSample(join(FIXTURES_DIR, 'fcc-contact-list-2026-12-23.txt'));
    const ctx = mockRunContext(
      new Map([[AK_COMMUNITY_COUNCILS_URL, { bytes, contentType: 'application/pdf' }]]),
    );

    const read = await readAkCommunityCouncils(ctx, {
      pdfLines: (b) => Promise.resolve(Buffer.from(b).toString('utf8')),
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(154);

    // Fetch failure preserves last-good rows.
    const failCtx = mockRunContext(new Map());
    const saved = [
      directoryRow({
        directory: AK_COMMUNITY_COUNCILS.key,
        unit: {
          state: 'AK',
          name: 'Abbott Loop Community Council',
          kind: 'special_district',
          county: null,
          key: 'ak-anchorage-cc:abbott-loop',
        },
        officeTitle: 'Community Council Officer (Advisory)',
        holder: holderName('Jordan Sample'),
        role: 'Chair',
        selection: 'elected',
        sourceUrl: AK_COMMUNITY_COUNCILS_URL,
        quote: 'Abbott Loop Community Council | Chair | Jordan Sample',
        readOn: '2026-12-20',
      }),
    ];
    const preserved = await readAkCommunityCouncils(failCtx, { lastGood: saved });
    expect(preserved.kind).toBe('ok');
    if (preserved.kind === 'ok') {
      expect(preserved.rows).toEqual(saved);
    }
  });

  it('builds validated added-units entries and matches council rows end-to-end onto state-parented added units', () => {
    const unit = akCcAddedUnitEntry({ name: "HUFFMAN/O'MALLEY" }, { verifiedOn: '2026-12-27' });
    expect(unit).toMatchObject({
      key: 'ak-anchorage-cc:huffman-o-malley',
      name: "Huffman/O'Malley Community Council",
      kind: 'special_district',
      state: 'AK',
      class: 'community-council-advisory',
    });

    const parsed = parseAkCommunityCouncilsPdf(
      [
        'Community Councils Contact List\t1',
        '12/23/2026',
        'ABBOTT LOOP',
        'Board Position\tName\tEmail',
        'President\tJordan Sample\tjordan@example.test',
      ].join('\n'),
      { sourceUrl: AK_COMMUNITY_COUNCILS_URL, readOn: '2026-12-27' },
    );
    const row = parsed.rows[0];
    expect(row?.unit.county).toBeNull();
    expect(row?.unit.key).toBe('ak-anchorage-cc:abbott-loop');
    const matched = matchDirectoryUnit(
      {
        unit_key: row?.unit.key ?? null,
        unit_name: row?.unit.name ?? '',
        unit_kind: row?.unit.kind ?? null,
        unit_county: row?.unit.county ?? null,
      },
      [
        {
          source_key: 'ak-anchorage-cc:abbott-loop',
          kind: 'special_district',
          name: 'Abbott Loop Community Council',
          state: 'AK',
          parent_key: 'state:AK',
          county: null,
        },
      ],
    );
    expect(matched).toBe('ak-anchorage-cc:abbott-loop');
    expect(
      classifyDirectoryRole(
        {
          office_title: row?.officeTitle ?? null,
          body_name: row?.bodyName ?? null,
          role: row?.role ?? null,
          unit_kind: row?.unit.kind ?? null,
        },
        'special_district',
        'AK',
      ),
    ).toBe('member');
  });
});
