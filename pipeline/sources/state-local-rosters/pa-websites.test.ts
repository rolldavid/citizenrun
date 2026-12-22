import { describe, expect, it } from 'vitest';
import {
  PA_COUNTY_WEBSITES,
  PA_COUNTY_WEBSITES_URL,
  officialPaCountyLinks,
  parsePennsylvaniaCountyWebsites,
} from './pa-websites.ts';

const SAMPLE_HTML = `<!DOCTYPE html>
<html lang="en">
<body>
  <div class="cmp-accordion__item">
    <h2><button><span class="cmp-accordion__title">Adams County</span></button></h2>
    <div class="cmp-accordion__panel">
      <p><b>Alex Fixture<br>Director of Elections</b></p>
      <p>230 Main Lane, Gettysburg, PA 17325</p>
      <p>(717) 555-0100</p>
      <p><a href="mailto:elections@example.pa.gov">elections@example.pa.gov</a></p>
      <p><a href="https://adamscountypa.gov/departments/elections">Adams County Website</a></p>
    </div>
  </div>
  <div class="cmp-accordion__item">
    <h2><button><span class="cmp-accordion__title">Philadelphia County</span></button></h2>
    <div class="cmp-accordion__panel">
      <p><b>Blair Fixture</b></p>
      <p><a href="https://vote.phila.gov/">Philadelphia County Website</a></p>
    </div>
  </div>
  <div class="cmp-accordion__item">
    <h2><button><span class="cmp-accordion__title">Union County</span></button></h2>
    <div class="cmp-accordion__panel">
      <p><a href="https://sites.google.com/unionco.org/unioncoelections/home">Union County Website</a></p>
    </div>
  </div>
  <div class="cmp-accordion__item">
    <h2><button><span class="cmp-accordion__title">York County</span></button></h2>
    <div class="cmp-accordion__panel">
      <p><a href="http://yorkcountypa.gov/elections">York County Website</a></p>
    </div>
  </div>
</body>
</html>`;

describe('pa-websites', () => {
  it('parses official Pennsylvania county websites, preserves dedicated election subdomains on officePage only, and drops personal data and Google Sites links', () => {
    const result = parsePennsylvaniaCountyWebsites(SAMPLE_HTML, '2026-12-22');
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;

    expect(result.directory).toBe(PA_COUNTY_WEBSITES.key);
    expect(result.counts.documents).toBe(1);
    expect(result.counts.droppedContact).toBe(0);
    expect(result.counts.unread).toBe(1);
    expect(result.rows).toHaveLength(3);

    const adams = result.rows.find((r) => r.unit.name === 'Adams County');
    expect(adams?.unitSite).toBe('https://adamscountypa.gov/');
    expect(adams?.officePage).toBe('https://adamscountypa.gov/departments/elections');
    expect(adams?.holder).toBeNull();
    expect(adams?.sourceUrl).toBe(PA_COUNTY_WEBSITES_URL);

    const phila = result.rows.find((r) => r.unit.name === 'Philadelphia County');
    expect(phila?.unitSite).toBeNull();
    expect(phila?.officePage).toBe('https://vote.phila.gov/');

    const york = result.rows.find((r) => r.unit.name === 'York County');
    expect(york?.unitSite).toBe('https://yorkcountypa.gov/');

    for (const row of result.rows) {
      expect(row.quote).not.toMatch(/Fixture|555-|Main Lane|@/iu);
    }
  });

  it('distinguishes county root hosts from dedicated election hosts and blocked hosts', () => {
    expect(officialPaCountyLinks('https://www.buckscounty.gov/1252/Board-of-Elections')).toEqual({
      unitSite: 'https://www.buckscounty.gov/',
      officePage: 'https://www.buckscounty.gov/1252/Board-of-Elections',
    });
    expect(officialPaCountyLinks('https://vote.phila.gov/')).toEqual({
      unitSite: null,
      officePage: 'https://vote.phila.gov/',
    });
    expect(officialPaCountyLinks('https://www.pa.gov/agencies/vote')).toEqual({
      unitSite: null,
      officePage: null,
    });
    expect(officialPaCountyLinks('https://sites.google.com/unionco.org/elections')).toEqual({
      unitSite: null,
      officePage: null,
    });
  });

  it('returns format error when no county accordion items are found', () => {
    const empty = parsePennsylvaniaCountyWebsites(
      '<html><body><p>Empty</p></body></html>',
      '2026-12-22',
    );
    expect(empty.kind).toBe('format');
  });
});
