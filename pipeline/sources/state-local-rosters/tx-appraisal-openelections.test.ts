import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  TX_APPRAISAL_2026_TERM_START,
  TX_APPRAISAL_OPENELECTIONS,
  TX_APPRAISAL_OPENELECTIONS_COUNTIES,
  matchTxAppraisalContest,
  parseTxAppraisalOpenElectionsCsv,
  pinnedTxCountyCsvUrl,
} from './tx-appraisal-openelections.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'tx-appraisal-openelections');
const PINNED_SHA = '56d11bf4093b6751770e14a94f2475aca53cbee4';
const READ_DAY = '2026-12-27';

async function loadCsv(file: string): Promise<string> {
  const { bytes } = await readSavedSample(join(FIXTURES, file));
  return new TextDecoder().decode(bytes);
}

function countyFor(slug: string) {
  const found = TX_APPRAISAL_OPENELECTIONS_COUNTIES.find((c) => c.slug === slug);
  if (found === undefined) throw new Error(`missing county config for ${slug}`);
  return found;
}

describe('tx-appraisal-openelections November 2026 county CSV parser', () => {
  it('covers all 16 November 2026 OpenElections appraisal counties and rejects unpinned SHAs', () => {
    expect(TX_APPRAISAL_OPENELECTIONS_COUNTIES).toHaveLength(16);
    expect(pinnedTxCountyCsvUrl(PINNED_SHA, 'bell')).toBe(
      `https://raw.githubusercontent.com/openelections/openelections-data-tx/${PINNED_SHA}/2026/counties/20261103__tx__general__bell__precinct.csv`,
    );
    expect(pinnedTxCountyCsvUrl('master', 'bell')).toBeNull();
    expect(pinnedTxCountyCsvUrl('HEAD', 'bell')).toBeNull();
    expect(pinnedTxCountyCsvUrl(PINNED_SHA, '../bell')).toBeNull();
  });

  it('extracts three winners per county across all 16 OpenElections county fixtures', async () => {
    const slugs = TX_APPRAISAL_OPENELECTIONS_COUNTIES.map((c) => c.slug);
    expect(slugs).toHaveLength(16);

    let totalRows = 0;
    for (const slug of slugs) {
      const target = countyFor(slug);
      const csv = await loadCsv(`${slug}.csv`);
      const url = pinnedTxCountyCsvUrl(PINNED_SHA, slug) ?? '';
      const parsed = parseTxAppraisalOpenElectionsCsv(target, csv, READ_DAY, url);
      expect(parsed.rows, slug).toHaveLength(3);
      if (target.contestMode === 'at_large_3') {
        expect(
          parsed.rows.map((r) => r.seat),
          slug,
        ).toEqual([null, null, null]);
      } else {
        expect(
          parsed.rows.map((r) => r.seat),
          slug,
        ).toEqual(['Place 1', 'Place 2', 'Place 3']);
      }
      for (const row of parsed.rows) {
        expect(row.directory).toBe(TX_APPRAISAL_OPENELECTIONS.key);
        expect(row.unit.name).toBe(`${target.county} County`);
        expect(row.officeTitle).toBe('Appraisal District Board of Directors');
        expect(row.selection).toBe('elected');
        // Never seat before January 1, 2027 and never assign one uniform staggered termEnd.
        expect(row.termStart).toBe(TX_APPRAISAL_2026_TERM_START);
        expect(row.termEnd).toBeNull();
        expect((row.holder?.full ?? '').toLowerCase()).not.toContain('under vote');
        expect((row.holder?.full ?? '').toLowerCase()).not.toContain('over vote');
      }
      totalRows += parsed.rows.length;
    }
    expect(totalRows).toBe(48);
  });

  it('filters Under Votes and Over Votes even when Under Votes exceed the unopposed candidate (Collin)', async () => {
    const collin = countyFor('collin');
    const parsed = parseTxAppraisalOpenElectionsCsv(
      collin,
      await loadCsv('collin.csv'),
      READ_DAY,
      pinnedTxCountyCsvUrl(PINNED_SHA, 'collin') ?? '',
    );
    expect(parsed.rows).toHaveLength(3);
    for (const row of parsed.rows) {
      expect(row.holder?.full ?? '').not.toMatch(/under|over|blank|total/i);
    }
  });

  it('blocks cross-county HCAD contests inside Fort Bend and non-appraisal water directors in Bexar', () => {
    const fortBend = countyFor('fort_bend');
    expect(matchTxAppraisalContest('HCAD, Director, At-Large, Place 1', fortBend)).toBeNull();
    expect(
      matchTxAppraisalContest('FORT BEND CENTRAL APPRAISAL DISTRICT BOARD OF DIRECTORS', fortBend),
    ).toEqual({ contestKey: 'at_large_3', seat: null, seatsToFill: 3 });

    const bexar = countyFor('bexar');
    expect(matchTxAppraisalContest('For Director, Place 1', bexar)).toEqual({
      contestKey: 'Place 1',
      seat: 'Place 1',
      seatsToFill: 1,
    });
    expect(
      matchTxAppraisalContest('For Director Edwards Aquifer Authority District 1', bexar),
    ).toBeNull();
    expect(
      matchTxAppraisalContest(
        'For Permanent Director Bexar Municipal Utility District No. 1',
        bexar,
      ),
    ).toBeNull();
  });

  it('drops tied contests at the winning cutoff (single-seat and 3-seat at-large)', () => {
    const bell = countyFor('bell');
    const tiedSingle = [
      'county,precinct,office,district,party,candidate,votes',
      'Bell,101,"BELL CAD, PLACE 1",,,Alice Adams,500',
      'Bell,101,"BELL CAD, PLACE 1",,,Bob Brown,500',
    ].join('\n');
    expect(
      parseTxAppraisalOpenElectionsCsv(bell, tiedSingle, READ_DAY, 'https://example.test/bell.csv')
        .rows,
    ).toEqual([]);

    const fortBend = countyFor('fort_bend');
    const tiedAtLarge = [
      'county,precinct,office,district,party,candidate,votes',
      'Fort Bend,101,FORT BEND CENTRAL APPRAISAL DISTRICT BOARD OF DIRECTORS,,,Alice Adams,900',
      'Fort Bend,101,FORT BEND CENTRAL APPRAISAL DISTRICT BOARD OF DIRECTORS,,,Bob Brown,800',
      'Fort Bend,101,FORT BEND CENTRAL APPRAISAL DISTRICT BOARD OF DIRECTORS,,,Carol Clark,700',
      'Fort Bend,101,FORT BEND CENTRAL APPRAISAL DISTRICT BOARD OF DIRECTORS,,,David Davis,700',
    ].join('\n');
    expect(
      parseTxAppraisalOpenElectionsCsv(
        fortBend,
        tiedAtLarge,
        READ_DAY,
        'https://example.test/fb.csv',
      ).rows,
    ).toEqual([]);
  });
});
