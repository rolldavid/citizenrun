import { describe, expect, it } from 'vitest';
import { jurisdiction, office } from '../../bundle/testing/rows.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import {
  AZ_AZLEAGUE_MUNICIPAL,
  AZ_LGD_MAYORS_URL,
  parseAzLeaguePageHtml,
} from './az-azleague-municipal.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

const SAMPLE_HTML = `<!DOCTYPE html>
<html>
<body>
  <div id="results">
    <div class="titleResults">
      <div class="title">
        <div class="name"><strong>The Hon Jordan Vance </strong><br/></div>
        Mayor of Red Mesa<br><br>
        <a href="mailto:jvance@redmesa.example.gov">jvance@redmesa.example.gov</a><br/>
        Term Expires: 2030
        <hr>
      </div>
      <div class="title">
        <div class="name"><strong>The Hon Morgan Hale</strong><br/></div>
        Vice Mayor of Red Mesa<br><br>
        <a href="mailto:mhale@redmesa.example.gov">mhale@redmesa.example.gov</a><br/>
        Term Expires: 2028
        <hr>
      </div>
      <div class="title">
        <div class="name"><strong>The Hon Avery Brooks Jr</strong><br/></div>
        Councilmember of Silver Canyon<br><br>
        <a href="mailto:abrooks@silvercanyon.example.gov">abrooks@silvercanyon.example.gov</a><br/>
        Term Expires: 2028
        <hr>
      </div>
      <div class="title">
        <div class="name"><strong>Vacant Seat</strong><br/></div>
        Councilmember of Silver Canyon<br><br>
        Term Expires: 2028
        <hr>
      </div>
    </div>
  </div>
</body>
</html>`;

describe('az-azleague-municipal', () => {
  it('extracts mayors, vice mayors, and councilmembers with termEnd and zero contact PII', () => {
    const parsed = parseAzLeaguePageHtml(SAMPLE_HTML, {
      sourceUrl: AZ_LGD_MAYORS_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.unread).toHaveLength(1);

    const [mayor, viceMayor, member] = parsed.rows;
    expect(mayor?.directory).toBe(AZ_AZLEAGUE_MUNICIPAL.key);
    expect(mayor?.unit).toEqual({
      state: 'AZ',
      name: 'Red Mesa',
      kind: 'municipality',
      county: null,
    });
    expect(mayor?.officeTitle).toBe('Mayor');
    expect(mayor?.bodyName).toBeNull();
    expect(mayor?.holder?.full).toBe('Jordan Vance');
    expect(mayor?.termEnd).toBe('2030');

    expect(viceMayor?.officeTitle).toBe('Council Member');
    expect(viceMayor?.bodyName).toBe('City Council');
    expect(viceMayor?.role).toBe('Vice Mayor');
    expect(viceMayor?.holder?.full).toBe('Morgan Hale');
    expect(viceMayor?.termEnd).toBe('2028');

    expect(member?.unit.name).toBe('Silver Canyon');
    expect(member?.officeTitle).toBe('Council Member');
    expect(member?.holder?.full).toBe('Avery Brooks, Jr.');
    expect(member?.holder?.suffix).toBe('jr');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    for (const row of cleaned.rows) {
      expect(rowCarriesContact(row)).toBe(false);
      expect(row.quote).not.toContain('@');
    }
  });

  it('returns null for invalid dates or missing results container', () => {
    expect(
      parseAzLeaguePageHtml(SAMPLE_HTML, {
        sourceUrl: AZ_LGD_MAYORS_URL,
        readOn: 'not-a-date',
      }),
    ).toBeNull();
    expect(
      parseAzLeaguePageHtml('<html><body>empty</body></html>', {
        sourceUrl: AZ_LGD_MAYORS_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
  });

  it('normalizes known source municipality typos (Builhead City -> Bullhead City)', () => {
    const html = `
      <div class="titleResults">
        <div class="title">
          <div class="name"><strong>Taylor Rivera</strong></div>
          Mayor of Builhead City<br/>
          Term Ends: 2028
        </div>
      </div>
    `;
    const parsed = parseAzLeaguePageHtml(html, {
      sourceUrl: AZ_LGD_MAYORS_URL,
      readOn: '2026-12-23',
    });
    expect(parsed?.rows[0]?.unit.name).toBe('Bullhead City');
  });

  it('holds 2026-expiring officials through the 60-day term hold while keeping 2028 officials current', () => {
    const html = `
      <div class="titleResults">
        <div class="title">
          <div class="name"><strong>The Hon Jordan Vance</strong></div>
          Mayor of Red Mesa<br/>
          Term Expires: 2026
        </div>
        <div class="title">
          <div class="name"><strong>The Hon Morgan Hale</strong></div>
          Councilmember of Red Mesa<br/>
          Term Expires: 2028
        </div>
      </div>
    `;
    const parsed = parseAzLeaguePageHtml(html, {
      sourceUrl: AZ_LGD_MAYORS_URL,
      readOn: '2026-12-30',
    });
    expect(parsed).not.toBeNull();
    const rows = (parsed?.rows ?? []).map(directoryHolderOf).filter((r) => r !== null);
    const unit = jurisdiction('census:990401', {
      state: 'AZ',
      kind: 'city',
      name: 'Red Mesa city',
      census_active: true,
    });
    const mayorOffice = office('az-red-mesa-mayor', {
      jurisdiction_key: unit.source_key,
      office_type_id: 'mayor',
      title: 'Red Mesa Mayor',
      seats: 1,
    });
    const councilOffice = office('az-red-mesa-council', {
      jurisdiction_key: unit.source_key,
      office_type_id: 'city-council',
      title: 'Red Mesa City Council',
      seats: 6,
      body_size: 6,
    });
    const base = {
      rows,
      units: [unit],
      offices: [bodyOfficeOf(mayorOffice), bodyOfficeOf(councilOffice)],
      records: new Map([
        [mayorOffice.slug, mayorOffice],
        [councilOffice.slug, councilOffice],
      ]),
      checkedAt: '2026-12-30T12:00:00.000Z',
      outcomes: { [AZ_AZLEAGUE_MUNICIPAL.key]: 'ok' } as const,
    };

    const dec31 = placeDirectoryRows({ ...base, today: '2026-12-31' }).holdings;
    expect(dec31).toHaveLength(2);
    expect(dec31.every((h) => h.termEndedOn === undefined)).toBe(true);

    const jan1 = placeDirectoryRows({ ...base, today: '2027-01-01' }).holdings;
    expect(jan1).toHaveLength(2);
    expect(jan1.find((h) => h.officeKey === mayorOffice.slug)?.termEndedOn).toBe('2026-12-31');
    expect(jan1.find((h) => h.officeKey === councilOffice.slug)?.termEndedOn).toBeUndefined();

    const mar1 = placeDirectoryRows({ ...base, today: '2027-03-01' }).holdings;
    expect(mar1.find((h) => h.officeKey === mayorOffice.slug)?.termEndedOn).toBe('2026-12-31');

    const mar2 = placeDirectoryRows({ ...base, today: '2027-03-02' }).holdings;
    expect(mar2.map((h) => h.officeKey)).toEqual([councilOffice.slug]);
  });
});
