import { describe, expect, it } from 'vitest';
import { jurisdiction, office } from '../../bundle/testing/rows.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import {
  OR_METRO_COUNCIL,
  OR_METRO_COUNCIL_URL,
  parseOrMetroCouncilHtml,
} from './or-metro-council.ts';
import { cleanRows } from './types.ts';

const SAMPLE_HTML = `
<html><body>
  <h3 class="card__title"><a href="/president"><span>Metro Council President Alex González</span></a></h3>
  <h3 class="card__title"><a href="/d1"><span>Metro Councilor Morgan Chen - District 1</span></a></h3>
  <h3 class="card__title"><a href="/d2"><span>Metro Councilor Vacant - District 2</span></a></h3>
  <h3 class="card__title"><a href="/lobby"><span>Metro lobbyist registration</span></a></h3>
</body></html>
`;

describe('or-metro-council', () => {
  it('parses Metro Council President and District Councilors while skipping vacant seats and non-member cards', () => {
    const parsed = parseOrMetroCouncilHtml(SAMPLE_HTML, {
      sourceUrl: OR_METRO_COUNCIL_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.unread).toHaveLength(1);
    const pres = parsed.rows.find((r) => r.officeTitle === 'Council President');
    expect(pres?.directory).toBe(OR_METRO_COUNCIL.key);
    expect(pres?.holder?.full).toBe('Alex González');
    const d1 = parsed.rows.find((r) => r.seat === 'District 1');
    expect(d1?.holder?.full).toBe('Morgan Chen');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(2);
  });

  it('rejects duplicate districts and invalid dates', () => {
    expect(
      parseOrMetroCouncilHtml(SAMPLE_HTML, {
        sourceUrl: OR_METRO_COUNCIL_URL,
        readOn: 'bad',
      }),
    ).toBeNull();
    const dup = `
      <h3 class="card__title">Metro Councilor Alex Rivera - District 1</h3>
      <h3 class="card__title">Metro Councilor Morgan Chen - District 1</h3>
    `;
    expect(
      parseOrMetroCouncilHtml(dup, {
        sourceUrl: OR_METRO_COUNCIL_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
  });

  it('places Council President and Districts 1-6 onto Metro Council offices', () => {
    const fullHtml = `
      <html><body>
        <h3 class="card__title"><a href="/president"><span>Metro Council President Alex Rivera</span></a></h3>
        <h3 class="card__title"><a href="/d1"><span>Metro Councilor Morgan Chen - District 1</span></a></h3>
        <h3 class="card__title"><a href="/d2"><span>Metro Councilor Casey Patel - District 2</span></a></h3>
        <h3 class="card__title"><a href="/d3"><span>Metro Councilor Jordan Vance - District 3</span></a></h3>
        <h3 class="card__title"><a href="/d4"><span>Metro Councilor Taylor Brooks - District 4</span></a></h3>
        <h3 class="card__title"><a href="/d5"><span>Metro Councilor Robin Ellis - District 5</span></a></h3>
        <h3 class="card__title"><a href="/d6"><span>Metro Councilor Quinn Alvarez - District 6</span></a></h3>
      </body></html>
    `;
    const parsed = parseOrMetroCouncilHtml(fullHtml, {
      sourceUrl: OR_METRO_COUNCIL_URL,
      readOn: '2026-12-23',
    });
    expect(parsed?.rows).toHaveLength(7);
    const unit = jurisdiction('census:155003', {
      state: 'OR',
      kind: 'special_district',
      name: 'Metro',
      census_active: true,
    });
    const records = [
      office('or-metro-council-president', {
        title: 'Metro Council President',
        jurisdiction_key: unit.source_key,
        office_type_id: 'special-district-other',
        seats: 1,
      }),
      ...[1, 2, 3, 4, 5, 6].map((n) =>
        office(`or-metro-councilor-district-${String(n)}`, {
          title: `Metro Councilor, District ${String(n)}`,
          jurisdiction_key: unit.source_key,
          office_type_id: 'special-district-other',
          seats: 1,
        }),
      ),
    ];
    const holders = (parsed?.rows ?? [])
      .map(directoryHolderOf)
      .filter((r): r is NonNullable<typeof r> => r !== null);
    const placed = placeDirectoryRows({
      today: '2026-12-23',
      checkedAt: '2026-12-23T09:00:00.000Z',
      units: [unit],
      records: new Map(records.map((r) => [r.slug, r])),
      offices: records.map(bodyOfficeOf),
      rows: holders,
    });
    expect(placed.holdings).toHaveLength(7);
    expect(placed.holdings.map((h) => h.officeKey).sort()).toEqual(
      records.map((r) => r.slug).sort(),
    );
  });
});
