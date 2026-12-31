import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { looksPersonal } from '@citizenrun/shared';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  AL_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE,
  AL_GOP_SEC_QUALIFIED_URL,
  AL_REPUBLICAN_STATE_EXECUTIVE_COMMITTEE,
  AL_SOS_2026_PRIMARY_ZIP_URL,
  CT_DEMOCRATIC_STATE_CENTRAL_COMMITTEE,
  CT_REPUBLICAN_STATE_CENTRAL_COMMITTEE,
  SOURCE_IDS,
  STATE_PARTY_COMMITTEE_SOURCES,
  alStatePartyPeriod,
  buildAlRepublicanStateExecutiveCommitteeRows,
  canonicalAlGopPlaceKey,
  ctStatePartyPeriod,
  loadAlDemSecUnopposed,
  parseAlDemocraticStateExecutiveCommittee,
  parseAlGopQualifiedTable,
  parseCtDemocraticStateCentralCommittee,
  parseCtRepublicanStateCentralCommittee,
} from './state-party-committees.ts';
import type { AlSrecContestTally } from './state-party-committees.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, '__fixtures__');
const TODAY = '2026-12-27';

async function buildSdecWorkbook(
  rows: readonly (readonly [string, string, string, number, number])[],
): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('SDEC');
  ws.addRow(['Office', 'District/Place', 'Ballot Name', 'Autauga', 'Baldwin', 'TOTAL']);
  for (const [office, distPlace, name, c1, c2] of rows) {
    ws.addRow([office, distPlace, name, c1, c2, { formula: 'SUM(D2:E2)', result: c1 + c2 }]);
  }
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

describe('state-party-committees (AL & CT state party executive/central committees)', () => {
  it('declares all four AL and CT state party sources and active period bounds', () => {
    expect(STATE_PARTY_COMMITTEE_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(AL_REPUBLICAN_STATE_EXECUTIVE_COMMITTEE.state).toBe('AL');
    expect(AL_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE.state).toBe('AL');
    expect(CT_REPUBLICAN_STATE_CENTRAL_COMMITTEE.state).toBe('CT');
    expect(CT_DEMOCRATIC_STATE_CENTRAL_COMMITTEE.state).toBe('CT');

    expect(alStatePartyPeriod('2026-05-18')).toBe(false);
    expect(alStatePartyPeriod('2026-05-19')).toBe(true);
    expect(alStatePartyPeriod('2026-12-27')).toBe(true);
    expect(alStatePartyPeriod('2030-05-22')).toBe(false);

    expect(ctStatePartyPeriod('2024-12-31')).toBe(false);
    expect(ctStatePartyPeriod('2026-12-27')).toBe(true);
    expect(ctStatePartyPeriod('2029-01-01')).toBe(false);
  });

  it('normalizes ALGOP county/district/place keys across inverted Jefferson and abbreviated ballot forms', () => {
    const alSampleKey = 'Jefferson County District 3 Place 1';
    expect(canonicalAlGopPlaceKey(alSampleKey)).toBe('jefferson county district 3 place 1');
    expect(
      canonicalAlGopPlaceKey(
        'STATE REPUBLICAN EXEC. COMMITTEE JEFFERSON COUNTY, PL 1, DIST 3 (REP)',
      ),
    ).toBe('jefferson county district 3 place 1');
    expect(
      canonicalAlGopPlaceKey(
        'STATE REPUBLICAN EXEC COMMITTEE MADISON COUNTY, DIST 4 & 6, PL 2 (REP)',
      ),
    ).toBe('madison county district 4 & 6 place 2');
    expect(canonicalAlGopPlaceKey('St. Clair County Place 1')).toBe('saint clair county place 1');
  });

  it('combines ALGOP qualified 2026 SEC candidates with contested primary winners, tracks empties, and drops ties', () => {
    const html = readFileSync(join(FIXTURES, 'al-gop-sec-qualified.html'), 'utf8');
    const places = parseAlGopQualifiedTable(html);
    expect(places).not.toBeNull();
    if (places === null) return;
    expect(places).toHaveLength(7);

    const contests = new Map<string, AlSrecContestTally>([
      [
        'autauga county place 2',
        {
          rawContest: 'STATE REPUBLICAN EXECUTIVE COMMITTEE AUTAUGA COUNTY, PLACE 2 (REP)',
          votesByCandidate: new Map([
            ['Bob Contender', 2100],
            ['Carol Winner', 4300],
          ]),
        },
      ],
      [
        'jefferson county district 3 place 1',
        {
          rawContest: 'STATE REPUBLICAN EXEC. COMMITTEE JEFFERSON COUNTY, PL 1, DIST 3 (REP)',
          votesByCandidate: new Map([
            ['Dan Example', 5200],
            ['Eve Example', 3900],
          ]),
        },
      ],
      // Tied race must never guess a winner.
      [
        'madison county district 4 & 6 place 2',
        {
          rawContest: 'STATE REPUBLICAN EXEC COMMITTEE MADISON COUNTY, DIST 4 & 6, PL 2 (REP)',
          votesByCandidate: new Map([
            ['Grace Sample', 2500],
            ['Henry Sample', 2500],
          ]),
        },
      ],
    ]);

    const res = buildAlRepublicanStateExecutiveCommitteeRows({
      places,
      contests,
      day: TODAY,
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    // 3 unopposed (Autauga Pl 1, Madison At Large Pl 1, St. Clair Pl 1) + 2 contested winners = 5;
    // 1 empty (Blount, seat 2) + 1 tie (Madison Dist 4 & 6, seat 2) = 2 unread.
    expect(res.rows).toHaveLength(5);
    expect(res.counts.unread).toBe(2);
    expect(res.counts.droppedContact).toBe(0);

    expect(
      res.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.sourceUrl, r.termStart]),
    ).toEqual([
      [
        'Autauga County Republican Party',
        'Place 1',
        'Alice Autauga',
        AL_GOP_SEC_QUALIFIED_URL,
        '2026-05-19',
      ],
      [
        'Autauga County Republican Party',
        'Place 2',
        'Carol Winner',
        AL_SOS_2026_PRIMARY_ZIP_URL,
        '2026-05-19',
      ],
      [
        'Jefferson County Republican Party',
        'District 3, Place 1',
        'Dan Example',
        AL_SOS_2026_PRIMARY_ZIP_URL,
        '2026-05-19',
      ],
      [
        'Madison County Republican Party',
        'At Large, Place 1',
        'Frank Madison',
        AL_GOP_SEC_QUALIFIED_URL,
        '2026-05-19',
      ],
      [
        'St. Clair County Republican Party',
        'Place 1',
        'Irene Pell',
        AL_GOP_SEC_QUALIFIED_URL,
        '2026-05-19',
      ],
    ]);
  });

  it('validates data/al-democratic-sec-2026-unopposed.yaml and merges contested SDEC workbook winners with primary precedence', async () => {
    const unopposed = await loadAlDemSecUnopposed();
    expect(unopposed.unopposed).toHaveLength(112);
    for (const entry of unopposed.unopposed) {
      expect(looksPersonal(entry.name), entry.name).toBe(false);
    }

    const xlsxBytes = await buildSdecWorkbook([
      ['State Democratic Executive Committee', '1 Female', 'Audrey Sample', 700, 400],
      ['State Democratic Executive Committee', '1 Female', 'Traci Runnerup', 300, 200],
      // Contested 1 Male overrides unopposed 1 Male if ever present in both.
      ['State Democratic Executive Committee', '1 Male', 'Primary Winner', 900, 100],
      ['State Democratic Executive Committee', '1 Male', 'Primary Runnerup', 400, 100],
    ]);

    const res = await parseAlDemocraticStateExecutiveCommittee(xlsxBytes, unopposed, TODAY);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    // 2 contested (1 Female, 1 Male) + 111 non-overlapping unopposed = 113 rows;
    // 210 total seats - 113 filled = 97 unread.
    expect(res.rows).toHaveLength(113);
    expect(res.counts.documents).toBe(2);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.counts.unread).toBe(97);

    const dist1Female = res.rows.find((r) => r.seat === 'House District 1 (Female)');
    const dist1Male = res.rows.find((r) => r.seat === 'House District 1 (Male)');
    const dist3Female = res.rows.find((r) => r.seat === 'House District 3 (Female)');
    expect(dist1Female?.holder?.full).toBe('Audrey Sample');
    expect(dist1Female?.officeTitle).toBe('State Executive Committee Member, House District 1');
    expect(dist1Male?.holder?.full).toBe('Primary Winner');
    expect(dist3Female?.holder?.full).toBe('Tori Bailey');
    expect(dist3Female?.termStart).toBe('2026-05-19');
    expect(dist3Female?.termEnd).toBe('2030-05-21');
  });

  it('parses CT Republican officers and Senate district members while ignoring biographies, mailto links, and stale pages', () => {
    const html = readFileSync(join(FIXTURES, 'ct-gop-state-central.html'), 'utf8');
    const res = parseCtRepublicanStateCentralCommittee(html, TODAY);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(10);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows.every((r) => r.asOf === '2026-12-18')).toBe(true);
    expect(res.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['State Party Chair', 'Chair', 'Arthur Chair'],
      ['Vice Chair', 'Vice Chair', 'Brenda Vice'],
      ['Treasurer', 'Treasurer', 'Charles Treasurer'],
      ['Secretary', 'Secretary', 'Diana Secretary'],
      ['RNC Committeeman', 'RNC Committeeman', 'Edward National'],
      ['RNC Committeewoman', 'RNC Committeewoman', 'Fiona National'],
      ['State Central Committee Member, Senate District 1', 'Senate District 1', 'Grace Hartford'],
      [
        'State Central Committee Member, Senate District 1',
        'Senate District 1',
        'Henry Wethersfield',
      ],
      [
        'State Central Committee Member, Senate District 36',
        'Senate District 36',
        'Irene Greenwich',
      ],
      ['State Central Committee Member, Senate District 36', 'Senate District 36', 'Jack Stamford'],
    ]);
    // Verify no email or mailto text leaked into any quote.
    for (const row of res.rows) {
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('mailto:');
    }

    // Stale pre-2025 page is rejected.
    const staleHtml = html.replace('2026-12-18T20:24:50+00:00', '2023-04-01T12:00:00+00:00');
    expect(parseCtRepublicanStateCentralCommittee(staleHtml, TODAY).kind).toBe('format');
  });

  it('parses CT Democratic officers and Senate district members while stripping all personal emails', () => {
    const html = readFileSync(join(FIXTURES, 'ct-dem-state-central.html'), 'utf8');
    const res = parseCtDemocraticStateCentralCommittee(html, TODAY);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(9);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['State Party Chair', 'Chair', 'Karen Chair'],
      ['Vice Chair', 'Vice Chair', 'Liam Vice'],
      ['Secretary', 'Secretary', 'Mona Secretary'],
      ['Treasurer', 'Treasurer', 'Noah Treasurer'],
      ['DNC Member', 'DNC Member', 'Olivia National'],
      ['State Central Committee Member, Senate District 1', 'Senate District 1', 'Paul Hartford'],
      ['State Central Committee Member, Senate District 1', 'Senate District 1', 'Quinn Hartford'],
      [
        'State Central Committee Member, Senate District 36',
        'Senate District 36',
        'Rachel Greenwich',
      ],
      [
        'State Central Committee Member, Senate District 36',
        'Senate District 36',
        'Samuel Stamford',
      ],
    ]);
    for (const row of res.rows) {
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('example.invalid');
    }
  });
});
