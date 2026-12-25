import { describe, expect, it } from 'vitest';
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
});
