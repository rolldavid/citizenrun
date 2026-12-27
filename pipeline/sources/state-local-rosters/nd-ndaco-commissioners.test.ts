import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import { parseNdEnrJson } from '../state-results/nd-enr.ts';
import {
  ND_AUDITOR_2026_HANDOVER,
  ND_COMMISSIONER_2026_HANDOVER,
  ND_COUNTY_JAN_2026_HANDOVER,
  ND_NDACO_COMMISSIONERS,
  ND_NDACO_COMMISSIONERS_URL,
  ND_NDACO_OFFICIALS_URL,
  ND_TREASURER_2026_HANDOVER,
  classifyNdNdacoPosition,
  evaluateNdCountyDirectoryFreshness,
  ndCountyOfficeHandoverDate,
  ndWinnersFromEnrTallies,
  parseNdNdacoCommissionersHtml,
  readNdNdacoCommissioners,
  readNdNdacoOfficials,
} from './nd-ndaco-commissioners.ts';

function mockContext(body: string, today = '2026-12-06', status = 200): RunContext {
  const store = new Map<string, Uint8Array>();
  return {
    today,
    now: new Date(`${today}T12:00:00.000Z`),
    bucket: { getBytes: (k: string) => Promise.resolve(store.get(k) ?? null) },
    fetcher: {
      fetch: (req: { url: string }) => {
        if (status !== 200) return Promise.resolve({ kind: 'error', status });
        const key = `mock:${req.url}`;
        store.set(key, new TextEncoder().encode(body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html',
        });
      },
    },
  } as unknown as RunContext;
}

const SAMPLE_HTML = `
  <h3 class="sshow" data="show_county">Adams County</h3>
  <div class="deptinfo">
    <div class="eblock" data-position="Commission Chair">
      <div class="cpaddr">
        <div class="cpname"><strong>Parker <span class="hide"> </span>Lin</strong></div>
        <div class="position"><i>Commission Chair</i></div>
        <div class="address"><div>100 Main Ave</div><div>Hettinger, ND 58639</div></div>
      </div>
      <div class="cphone">701-555-0101 plin@example.gov</div>
    </div>
    <div class="eblock" data-position="Commissioner">
      <div class="cpaddr">
        <div class="cpname"><strong>Rowan "" Foster</strong></div>
        <div class="position"><i>Commissioner</i></div>
      </div>
    </div>
    <div class="eblock" data-position="Sheriff">
      <div class="cpaddr">
        <div class="cpname"><strong>Jordan Vale</strong></div>
        <div class="position"><i>Sheriff</i></div>
      </div>
    </div>
    <div class="eblock" data-position="Auditor/Treasurer">
      <div class="cpaddr">
        <div class="cpname"><strong>Morgan Hale</strong></div>
        <div class="position"><i>Auditor/Treasurer</i></div>
      </div>
    </div>
    <div class="eblock" data-position="Recorder/Clerk of District Court">
      <div class="cpaddr">
        <div class="cpname"><strong>Casey Drew</strong></div>
        <div class="position"><i>Recorder/Clerk of District Court</i></div>
      </div>
    </div>
    <div class="eblock" data-position="Deputy Sheriff">
      <div class="cpaddr">
        <div class="cpname"><strong>Staff Person</strong></div>
        <div class="position"><i>Deputy Sheriff</i></div>
      </div>
    </div>
    <div class="eblock" data-position="Tax Director">
      <div class="cpaddr">
        <div class="cpname"><strong>Appointed Staff</strong></div>
        <div class="position"><i>Tax Director</i></div>
      </div>
    </div>
  </div>
  <h3 class="sshow" data="show_county">Traill County</h3>
  <div class="deptinfo">
    <div class="eblock" data-position="Commissioner">
      <div class="cpaddr">
        <div class="cpname"><strong>John Amb</strong></div>
        <div class="position"><i>Commissioner</i></div>
      </div>
    </div>
    <div class="eblock" data-position="Treasurer">
      <div class="cpaddr">
        <div class="cpname"><strong>Avery Sloan</strong></div>
        <div class="position"><i>Treasurer</i></div>
      </div>
    </div>
  </div>
`;

describe('North Dakota NDACo County Officials adapter', () => {
  it('uses the unfiltered Current directory URL with percent-encoded brackets and classifies elected county roles', () => {
    expect(ND_NDACO_COMMISSIONERS_URL).toBe(ND_NDACO_OFFICIALS_URL);
    expect(ND_NDACO_OFFICIALS_URL).toContain('12%5Bvalue%5D=&');
    expect(ND_NDACO_OFFICIALS_URL).not.toContain('[');
    expect(ND_NDACO_OFFICIALS_URL).not.toContain(']');

    expect(classifyNdNdacoPosition('Commission Chair')).toEqual({
      officeTitle: 'County Commissioner',
      bodyName: 'Board of County Commissioners',
      role: 'Chair',
    });
    expect(classifyNdNdacoPosition('Auditor / Treasurer')).toEqual({
      officeTitle: 'Auditor/Treasurer',
      bodyName: null,
      role: null,
    });
    expect(classifyNdNdacoPosition('Treasurer-Recorder-Clerk of District Court')).toEqual({
      officeTitle: 'Treasurer/Recorder/Clerk of District Court',
      bodyName: null,
      role: null,
    });
    expect(classifyNdNdacoPosition('Deputy Sheriff')).toBeNull();
    expect(classifyNdNdacoPosition('Assistant State’s Attorney')).toBeNull();
    expect(classifyNdNdacoPosition('Emergency Manager')).toBeNull();

    expect(ndCountyOfficeHandoverDate('County Commissioner')).toBe(ND_COMMISSIONER_2026_HANDOVER);
    expect(ndCountyOfficeHandoverDate('Sheriff')).toBe(ND_COUNTY_JAN_2026_HANDOVER);
    expect(ndCountyOfficeHandoverDate("State's Attorney")).toBe(ND_COUNTY_JAN_2026_HANDOVER);
    expect(ndCountyOfficeHandoverDate('Recorder/Clerk of District Court')).toBe(
      ND_COUNTY_JAN_2026_HANDOVER,
    );
    expect(ndCountyOfficeHandoverDate('Auditor/Treasurer')).toBe(ND_AUDITOR_2026_HANDOVER);
    expect(ndCountyOfficeHandoverDate('Treasurer')).toBe(ND_TREASURER_2026_HANDOVER);
  });

  it('parses commissioners and single/combined elected row officers pre-handover and drops staff and contact PII', async () => {
    const parsed = parseNdNdacoCommissionersHtml(SAMPLE_HTML, {
      sourceUrl: ND_NDACO_OFFICIALS_URL,
      readOn: '2026-12-06',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.heldPostHandover).toBe(0);
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.role, r.selection]),
    ).toEqual([
      ['Adams County', 'Auditor/Treasurer', 'Morgan Hale', null, 'elected'],
      ['Adams County', 'County Commissioner', 'Parker Lin', 'Chair', 'elected'],
      ['Adams County', 'County Commissioner', 'Rowan Foster', null, 'elected'],
      ['Adams County', 'Recorder/Clerk of District Court', 'Casey Drew', null, 'elected'],
      ['Adams County', 'Sheriff', 'Jordan Vale', null, 'elected'],
      ['Traill County', 'County Commissioner', 'John Amb', null, 'elected'],
      ['Traill County', 'Treasurer', 'Avery Sloan', null, 'elected'],
    ]);
    expect(JSON.stringify(parsed?.rows)).not.toMatch(/555-0101|Main Ave|example\.gov/iu);

    const read = await readNdNdacoCommissioners(mockContext(SAMPLE_HTML, '2026-12-06'));
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(ND_NDACO_COMMISSIONERS.key);
      expect(read.counts.rows).toBe(7);
      expect(read.counts.holders).toBe(7);
      expect(read.counts.droppedContact).toBe(0);
    }
  });

  it('holds unverified commissioners on/after Dec 7 while keeping pre-handover row officers until Jan 1, Apr 1, and May 1', async () => {
    // Dec 26: commissioners turned over Dec 7 -> held; Jan 1 / Apr 1 / May 1 officers remain current.
    const dec26 = parseNdNdacoCommissionersHtml(SAMPLE_HTML, {
      sourceUrl: ND_NDACO_OFFICIALS_URL,
      readOn: '2026-12-26',
    });
    expect(dec26?.heldPostHandover).toBe(3);
    expect(dec26?.rows.map((r) => [r.unit.name, r.officeTitle])).toEqual([
      ['Adams County', 'Auditor/Treasurer'],
      ['Adams County', 'Recorder/Clerk of District Court'],
      ['Adams County', 'Sheriff'],
      ['Traill County', 'Treasurer'],
    ]);

    // Jan 4: Sheriff and Recorder/Clerk turned over Jan 1 -> held; Auditor/Treasurer (Apr 1) and Treasurer (May 1) remain.
    const jan4 = parseNdNdacoCommissionersHtml(SAMPLE_HTML, {
      sourceUrl: ND_NDACO_OFFICIALS_URL,
      readOn: '2027-01-04',
    });
    expect(jan4?.rows.map((r) => [r.unit.name, r.officeTitle])).toEqual([
      ['Adams County', 'Auditor/Treasurer'],
      ['Traill County', 'Treasurer'],
    ]);

    // Apr 2: Auditor/Treasurer turned over Apr 1 -> held; Treasurer (May 1) remains.
    const apr2 = parseNdNdacoCommissionersHtml(SAMPLE_HTML, {
      sourceUrl: ND_NDACO_OFFICIALS_URL,
      readOn: '2027-04-02',
    });
    expect(apr2?.rows.map((r) => [r.unit.name, r.officeTitle])).toEqual([
      ['Traill County', 'Treasurer'],
    ]);

    // May 2: all county offices have turned over -> strict readNdNdacoOfficials returns not_found,
    // while readNdNdacoCommissioners keeps commissioners until winners are wired by the caller.
    const may2Strict = await readNdNdacoOfficials(mockContext(SAMPLE_HTML, '2027-05-02'));
    expect(may2Strict.kind).toBe('not_found');
    const may2Default = await readNdNdacoCommissioners(mockContext(SAMPLE_HTML, '2027-05-02'));
    expect(may2Default.kind).toBe('ok');
  });

  it('verifies NDACo against certified Nov 3, 2026 ENR winners, holding stale counties and keeping updated ones', () => {
    const enrRaw = new TextEncoder().encode(
      JSON.stringify({
        ElectionData: { ElectionID: '348', IsOfficial: true },
        ContestData: [
          {
            ContestID: '21710',
            ContestName: 'County Commissioner At Large Adams',
            DistrictID: 'Adams',
            Choices: [
              { Name: 'Parker Lin', PartyID: 'NON', TotalVotes: 510, IsWinner: true },
              { Name: 'Other Candidate', PartyID: 'NON', TotalVotes: 200, IsWinner: false },
            ],
            Locations: { '38001': { LocationName: 'Adams' } },
          },
          {
            ContestID: '21719',
            ContestName: 'County Commissioner By District District 5',
            DistrictID: 'District 5',
            Choices: [
              { Name: 'Edson Grindeland', PartyID: 'NON', TotalVotes: 400, IsWinner: true },
              { Name: 'John Amb', PartyID: 'NON', TotalVotes: 201, IsWinner: false },
            ],
            Locations: { '38097': { LocationName: 'Traill' } },
          },
          {
            ContestID: '21916',
            ContestName: 'County Sheriff Adams',
            DistrictID: 'Adams',
            Choices: [{ Name: 'Jordan Vale Jr.', PartyID: 'NON', TotalVotes: 480, IsWinner: true }],
            Locations: { '38001': { LocationName: 'Adams' } },
          },
          {
            ContestID: '21999',
            ContestName: 'County Sheriff Hettinger',
            DistrictID: 'Hettinger',
            Choices: [{ Name: '  write-in ', PartyID: 'NON', TotalVotes: 150, IsWinner: true }],
            Locations: { '38041': { LocationName: 'Hettinger' } },
          },
        ],
      }),
    );

    const winners = ndWinnersFromEnrTallies(parseNdEnrJson(enrRaw, '2026-11-03'), '2026-11-03');
    expect(winners.map((w) => [w.county, w.winnerName, w.handoverDate])).toEqual([
      ['Adams County', 'Parker Lin', '2026-12-07'],
      ['Adams County', 'Jordan Vale Jr.', '2027-01-01'],
      ['Traill County', 'Edson Grindeland', '2026-12-07'],
    ]);

    // On Dec 26: Adams County commissioner winner (Parker Lin) IS on NDACo -> Adams commissioners kept;
    // Traill County commissioner winner (Edson Grindeland) is MISSING (stale John Amb still printed) -> Traill commissioner held!
    const dec26 = parseNdNdacoCommissionersHtml(
      SAMPLE_HTML,
      { sourceUrl: ND_NDACO_OFFICIALS_URL, readOn: '2026-12-26' },
      { winners },
    );
    expect(dec26?.freshness?.totalTestedWinners).toBe(2);
    expect(dec26?.freshness?.totalMatchedWinners).toBe(1);
    expect(dec26?.freshness?.totalMissingWinners).toBe(1);
    expect(dec26?.freshness?.staleKeys).toEqual(['traill county|commissioner']);
    expect(
      dec26?.rows
        .filter((r) => r.officeTitle === 'County Commissioner')
        .map((r) => [r.unit.name, r.holder?.full]),
    ).toEqual([
      ['Adams County', 'Parker Lin'],
      ['Adams County', 'Rowan Foster'],
    ]);
    expect(dec26?.heldPostHandover).toBe(1);

    // Father/son generational suffix check: "Jordan Vale Sr." does not confirm "Jordan Vale Jr.".
    const fatherHtml = SAMPLE_HTML.replace('Jordan Vale', 'Jordan Vale Sr.');
    const rawFather = parseNdNdacoCommissionersHtml(
      fatherHtml,
      { sourceUrl: ND_NDACO_OFFICIALS_URL, readOn: '2027-01-04' },
      { allowUnverifiedPostHandover: true },
    );
    const freshness = evaluateNdCountyDirectoryFreshness({
      rows: rawFather?.rows ?? [],
      winners,
      readOn: '2027-01-04',
    });
    expect(freshness.staleKeys).toContain('adams county|sheriff');
    expect(freshness.staleKeys).toContain('traill county|commissioner');
  });
});
