import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  CA_COUNTY_CENTRAL_COMMITTEE_SOURCES,
  CA_COUNTY_CENTRAL_COMMITTEE_SOURCE_IDS,
  CA_PARTY_PAGE_CONFIGS,
  caCountyCentralCommitteePeriod,
  cleanCaPartyPerson,
  orangeDemSheetCsvUrl,
  parseCaAlamedaResultsHtml,
  parseCaKernDemocraticResultsHtml,
  parseCaOrangeDemocraticCsv,
  parseCaOrangeRepublicanHtml,
  parseCaPartyPageHtml,
  parseCaRiversideCanvassLines,
  parseCaSanBernardinoResultsHtml,
  parseCaSanDiegoRepublicanHtml,
  parseCaVenturaRepublicanHtml,
  parseSanDiegoRepCandidateSurnames,
} from './ca-party-county-committees.ts';

const DAY = '2026-12-27';
const FIXTURES = join(
  import.meta.dirname,
  '..',
  '__fixtures__',
  'state-local-rosters',
  'ca-party-committees',
);

async function loadFixtureText(name: string): Promise<string> {
  const { bytes } = await readSavedSample(join(FIXTURES, name));
  return new TextDecoder('utf-8').decode(bytes);
}

describe('ca-party-county-committees', () => {
  it('declares all 23 unique California county central committee sources and active period bounds', () => {
    expect(CA_COUNTY_CENTRAL_COMMITTEE_SOURCES).toHaveLength(23);
    expect(new Set(CA_COUNTY_CENTRAL_COMMITTEE_SOURCE_IDS).size).toBe(23);
    expect(caCountyCentralCommitteePeriod('2025-12-31')).toBe(false);
    expect(caCountyCentralCommitteePeriod('2026-01-01')).toBe(true);
    expect(caCountyCentralCommitteePeriod('2028-09-01')).toBe(false);
  });

  it('rejects privacy-redacted single-letter surnames like Placer initial-only entries', () => {
    expect(cleanCaPartyPerson('Beth S.')).toBeNull();
    expect(cleanCaPartyPerson('Ellen D.')).toBeNull();
    expect(cleanCaPartyPerson('JT W.')).toBeNull();
    expect(cleanCaPartyPerson('Frank Porter (Executive Vice- Chair)')?.full).toBe('Frank Porter');
    expect(cleanCaPartyPerson('Hon. Gene Hernandez')?.full).toBe('Gene Hernandez');
  });

  it('parses Orange County Democratic CSV fixture (54 elected only; excludes Ex-Officio and Associate)', async () => {
    const csv = await loadFixtureText('orange-dem-roster.csv');
    const url =
      'https://docs.google.com/spreadsheets/d/1skAMAfkkLoyHux01buajijsFAajwZ7_DP5YS3W_97ns/export?format=csv';
    expect(
      orangeDemSheetCsvUrl(
        '<a href="https://docs.google.com/spreadsheets/d/1skAMAfkkLoyHux01buajijsFAajwZ7_DP5YS3W_97ns/edit?usp=sharing">Roster</a>',
      ),
    ).toBe(url);

    const res = parseCaOrangeDemocraticCsv(csv, url, DAY);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(54);
    expect(res.counts.droppedContact).toBe(0);
    // Ex-officio legislators and associate club members must be strictly omitted.
    const names = res.rows.map((r) => r.holder?.full);
    expect(names).not.toContain('Blanca Pacheco');
    expect(names).not.toContain('Cottie Petrie-Norris');
    expect(names).not.toContain('Johnny Nguyen');
  });

  it('parses Orange County Republican HTML fixture (52 elected only; stops at Ex-Officio)', async () => {
    const html = await loadFixtureText('orange-gop-leadership.html');
    const res = parseCaOrangeRepublicanHtml(html, DAY);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(52);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows.every((r) => r.party === 'republican')).toBe(true);
    expect(res.rows.map((r) => r.holder?.full)).not.toContain('Sample Official');
  });

  it('parses Alameda certified HTML fixture across Democratic, Republican, Green County Council, and Peace & Freedom (59 winners)', async () => {
    const html = await loadFixtureText('alameda-2024-03-05.html');
    const res = parseCaAlamedaResultsHtml(html, DAY);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(59);
    expect(res.counts.droppedContact).toBe(0);
    const countsByParty = new Map<string, number>();
    for (const row of res.rows) {
      countsByParty.set(row.party ?? 'none', (countsByParty.get(row.party ?? 'none') ?? 0) + 1);
    }
    expect(Object.fromEntries(countsByParty)).toEqual({
      democratic: 33,
      republican: 12,
      green: 11,
      peace_and_freedom: 3,
    });
  });

  it('parses San Bernardino certified Dominion HTML fixture (50 winners across DEM & REP)', async () => {
    const html = await loadFixtureText('san-bernardino-2024-03-05.html');
    const res = parseCaSanBernardinoResultsHtml(html, DAY);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(50);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows.filter((r) => r.party === 'democratic')).toHaveLength(18);
    expect(res.rows.filter((r) => r.party === 'republican')).toHaveLength(32);
  });

  it('parses Kern Official Final Results fixture for Democratic contests ONLY so Kern Republicans never conflict with the sitting party roster', async () => {
    const html = await loadFixtureText('kern-2024-03-05.html');
    const res = parseCaKernDemocraticResultsHtml(html, DAY);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(13);
    expect(res.rows.every((r) => r.party === 'democratic')).toBe(true);
    expect(res.counts.droppedContact).toBe(0);
  });

  it('parses San Joaquin GOP, Stanislaus GOP table, and Lake Dem regular-seats fixtures cleanly with zero ex-officio/alternate/supervisor leakage', async () => {
    const sjCfg = CA_PARTY_PAGE_CONFIGS.find(
      (c) => c.key === 'ca-san-joaquin-republican-central-committee',
    );
    const stCfg = CA_PARTY_PAGE_CONFIGS.find(
      (c) => c.key === 'ca-stanislaus-republican-central-committee',
    );
    const lkCfg = CA_PARTY_PAGE_CONFIGS.find(
      (c) => c.key === 'ca-lake-democratic-central-committee',
    );
    expect(sjCfg && stCfg && lkCfg).toBeTruthy();
    if (!sjCfg || !stCfg || !lkCfg) return;

    const sj = parseCaPartyPageHtml(sjCfg, await loadFixtureText('san-joaquin-gop.html'), DAY);
    expect(sj.kind).toBe('ok');
    if (sj.kind === 'ok') {
      expect(sj.rows).toHaveLength(23);
      expect(sj.counts.droppedContact).toBe(0);
    }

    const st = parseCaPartyPageHtml(stCfg, await loadFixtureText('stanislaus-gop.html'), DAY);
    expect(st.kind).toBe('ok');
    if (st.kind === 'ok') {
      expect(st.rows).toHaveLength(18);
      expect(st.counts.unread).toBe(4);
      const stNames = st.rows.map((r) => r.holder?.full);
      // Ex-officio, Associate, and Alternate columns must never enter rows.
      expect(stNames).not.toContain('Alexandra Duarte');
      expect(stNames).not.toContain('Alan Shapley');
      expect(stNames).not.toContain('Todd Kleinert');
    }

    const lk = parseCaPartyPageHtml(lkCfg, await loadFixtureText('lake-dem.html'), DAY);
    expect(lk.kind).toBe('ok');
    if (lk.kind === 'ok') {
      expect(lk.rows).toHaveLength(17);
      expect(lk.counts.unread).toBe(4);
      const lkNames = lk.rows.map((r) => r.holder?.full);
      // County Supervisors printed in district headings, Alternates, and Ex-Officio must be excluded.
      expect(lkNames).not.toContain('Helen Owen');
      expect(lkNames).not.toContain('Bruno Sabatier');
      expect(lkNames).not.toContain('Douglas Harris');
      expect(lkNames).not.toContain('Charise Reynolds');
    }
  });

  it('parses San Francisco GOP cards, El Dorado Dem accordion, Ventura GOP lines, Riverside wrapped PDF lines, and San Diego GOP filing cross-check', () => {
    const sfCfg = CA_PARTY_PAGE_CONFIGS.find(
      (c) => c.key === 'ca-san-francisco-republican-central-committee',
    );
    const edCfg = CA_PARTY_PAGE_CONFIGS.find(
      (c) => c.key === 'ca-el-dorado-democratic-central-committee',
    );
    if (!sfCfg || !edCfg) throw new Error('missing configs');

    const sfHtml = `
      <html><head><title>About the San Francisco Republican Party</title></head><body>
        <h2>AD-17 Delegates</h2>
        <h4 data-ux="ContentCardHeading">ALEX RIVERA</h4>
        <h2>AD-19 Delegates</h2>
        <h4 data-ux="ContentCardHeading">JORDAN PATEL</h4>
        <h2>Ex Officio Delegates</h2>
        <h4 data-ux="ContentCardHeading">CASEY BROOKS</h4>
      </body></html>
    `;
    const sfRes = parseCaPartyPageHtml(sfCfg, sfHtml, DAY);
    expect(sfRes.kind).toBe('ok');
    if (sfRes.kind === 'ok') {
      expect(sfRes.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
        ['Assembly District 17', 'Alex Rivera'],
        ['Assembly District 19', 'Jordan Patel'],
      ]);
    }

    const edHtml = `
      <html><head><title>El Dorado County Democrats</title></head><body>
        <div class="accordion-item">
          <a class="accordion-title"><span>District 1 (5 Members)</span></a>
          <div class="accordion-inner"><ul>
            <li><strong>Member:</strong> Frank Porter (Executive Vice- Chair)<br /><em>Alternate: Taylor Smith</em></li>
            <li><strong>Member:</strong> (Vacant)<br /><em>Alternate: </em></li>
          </ul></div>
        </div>
      </body></html>
    `;
    const edRes = parseCaPartyPageHtml(edCfg, edHtml, DAY);
    expect(edRes.kind).toBe('ok');
    if (edRes.kind === 'ok') {
      expect(edRes.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
        ['Supervisorial District 1', 'Frank Porter'],
      ]);
      expect(edRes.counts.unread).toBe(1);
    }

    const venturaHtml = `
      <html><body>
        <p>1st District (Ventura): Alex Rivera*, Jordan Patel</p>
        <p>5th District (Oxnard): Morgan Chen*, Riley Kim</p>
        <p>Ex Officio Members</p>
        <p>2026 Nominee: Casey Brooks</p>
      </body></html>
    `;
    const vtRes = parseCaVenturaRepublicanHtml(venturaHtml, DAY);
    expect(vtRes.kind).toBe('ok');
    if (vtRes.kind === 'ok') {
      expect(vtRes.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
        ['Supervisorial District 1', 'Alex Rivera'],
        ['Supervisorial District 1', 'Jordan Patel'],
        ['Supervisorial District 5', 'Morgan Chen'],
        ['Supervisorial District 5', 'Riley Kim'],
      ]);
    }

    const riversideLines = [
      'Co Central Comm 47th District REP (Vote for 2)',
      'Candidate Party Total',
      'ALEX RIVERA REP 11,111 35.00%',
      'GRISEL "GRACE" SUCHOWSKI',
      'REP 8,905 28.00%',
      'JORDAN PATEL REP 4,200 15.00%',
      'Total Votes 24,216',
    ];
    const rvRes = parseCaRiversideCanvassLines(riversideLines, DAY);
    expect(rvRes.kind).toBe('ok');
    if (rvRes.kind === 'ok') {
      expect(rvRes.rows.map((r) => [r.party, r.seat, r.holder?.full])).toEqual([
        ['republican', 'Assembly District 47', 'Alex Rivera'],
        ['republican', 'Assembly District 47', 'Grisel "Grace" Suchowski'],
      ]);
    }

    // San Diego Republican filing cross-check: keep only candidates on the registrar filing list,
    // skip ex-officio legislative prefixes, and cap District 5 at 9 members.
    const sdPdfLines = [
      'REP CENTRAL COMM - 5TH SUPERVISORIAL DISTRICT',
      'RIVERA, ALEX - REP N/A 11/21/2023 12/4/2023 N/A YES',
      'PATEL, JORDAN - REP N/A 11/21/2023 12/4/2023 N/A YES',
      'City Councilmember',
      'CHEN, MORGAN - REP N/A 11/21/2023 12/4/2023 N/A YES',
    ];
    const surnames = parseSanDiegoRepCandidateSurnames(sdPdfLines);
    const sdHtml = `
      <html><body>
        <h3>Supervisorial District 5</h3>
        <p>Hon. Alex Rivera</p>
        <p>Mayor Jordan Patel</p>
        <p>Unfiled Appointee</p>
        <p>Asm. Morgan Chen</p>
        <p>Contribute to the Fight</p>
      </body></html>
    `;
    const sdRes = parseCaSanDiegoRepublicanHtml(sdHtml, surnames, DAY);
    expect(sdRes.kind).toBe('ok');
    if (sdRes.kind === 'ok') {
      expect(sdRes.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
        ['Supervisorial District 5', 'Alex Rivera'],
        ['Supervisorial District 5', 'Jordan Patel'],
      ]);
    }
  });
});
