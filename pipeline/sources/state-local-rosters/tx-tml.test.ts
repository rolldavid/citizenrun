import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { meetingClassesOf } from '../../crawlers/parsers/bodies/sentences.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  classifyTmlTitle,
  computeTmlCityChangeRatio,
  mergeTmlProfiles,
  normalizeTmlCity,
  normalizeTmlGovernmentType,
  normalizeTmlMeetingSchedule,
  parseTmlProfilePage,
  readTexasTmlMunicipal,
  TX_TML_KNOWN_PROFILE_IDS,
  TX_TML_MUNICIPAL,
  TX_TML_PROFILE_BASE_URL,
  TX_TML_PROVENANCE,
  txTmlFallback,
  txTmlProfileUrl,
} from './tx-tml.ts';

const READ_ON = '2026-12-26';

function buildTmlProfileHtml(opts: {
  readonly heading: string;
  readonly county: string;
  readonly phone?: string;
  readonly websiteText?: string;
  readonly websiteHref?: string;
  readonly governmentType?: string;
  readonly councilDate?: string;
  readonly officials: readonly {
    readonly name: string;
    readonly title: string;
    readonly address?: string;
    readonly phone?: string;
    readonly email?: string;
  }[];
}): string {
  const officialRows = opts.officials
    .map(
      (o) => `<tr>
  <td><div class="row">
    <div class="col-sm-3"><img src="/assets/images/default/person.png" /></div>
    <div class="col-sm-9">
      <p><b>${o.name}</b><br><em>${o.title}</em><br>${o.address ?? '100 Main St<br>Anytown, TX 76000'}<br><b>p: </b>${o.phone ?? '(512) 555-0199'}${o.email ? `<br>${o.email}` : ''}<br></p>
    </div>
  </div></td>
</tr>`,
    )
    .join('\n');

  return `<!doctype html>
<html>
<body>
  <div id="ste_container_ciOrgProfileSnapshotIQA">
    <table class="rgMasterTable">
      <tbody>
        <tr class="rgRow">
          <td>
            <section>
              <header class="profile-header">
                <h1>${opts.heading}</h1>
                <span class="status-badge">Member - City</span>
              </header>
              <div class="profile-grid">
                <div class="profile-section">
                  <h2>Address</h2>
                  <p>500 S Oak St<br>City, TX 76262<br><span style="font-weight: 600;">County: </span>${opts.county}</p>
                  <h2>Contact Information</h2>
                  <p>
                    <strong>Phone:</strong> ${opts.phone ?? '(817) 555-0100'}<br>
                    <strong>Website:&nbsp;</strong><a href="${opts.websiteHref ?? 'http://'}">${opts.websiteText ?? ''}</a>
                  </p>
                </div>
                <div>
                  <strong>Current Population</strong>: 10,798<br>
                  <strong>Government Type:</strong> ${opts.governmentType ?? 'Home Rule'}<br>
                  <strong>Council Date:</strong> ${opts.councilDate ?? '(2 & 4 TU 7 P.M.)'}<br>
                </div>
              </div>
            </section>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
  <div id="ste_container_ciProfileGovernmentOfficials">
    <table id="ctl01_TemplateBody_ciProfileGovernmentOfficials_ResultsGrid_Grid1_ctl00" class="rgMasterTable">
      <thead><tr><th>HideHeader</th></tr></thead>
      <tbody>
        ${officialRows}
      </tbody>
    </table>
  </div>
</body>
</html>`;
}

const EMPTY_PROFILE_HTML = `<!doctype html>
<html>
<body>
  <div id="ste_container_ciOrgProfileSnapshotIQA">
    <table class="rgMasterTable">
      <tbody>
        <tr class="rgNoRecords"><td colspan="1"><div>There are no records.</div></td></tr>
      </tbody>
    </table>
  </div>
  <div id="ste_container_ciProfileGovernmentOfficials">
    <table id="ctl01_TemplateBody_ciProfileGovernmentOfficials_ResultsGrid_Grid1_ctl00" class="rgMasterTable">
      <tbody>
        <tr class="rgNoRecords"><td colspan="1"><div>There are no records.</div></td></tr>
      </tbody>
    </table>
  </div>
</body>
</html>`;

const ROANOKE_PROFILE_HTML = buildTmlProfileHtml({
  heading: 'City of Roanoke',
  county: 'Denton, Tarrant',
  phone: '(817) 555-2411',
  websiteText: 'www.roanoketexas.com',
  websiteHref: 'http://',
  governmentType: 'Home Rule',
  councilDate: '(2 & 4 TU 7 P.M.)',
  officials: [
    { name: 'Carl E. Gierisch', title: 'Mayor', phone: '(817) 555-0101' },
    { name: 'Holly Gray', title: 'Mayor Pro Tem - Ward 1', phone: '(817) 555-0102' },
    { name: 'Ernie Adams', title: 'City Councilmember - Ward 2', phone: '(817) 555-0103' },
    { name: 'Gay Donnell Willis, CFRE', title: 'Deputy Mayor Pro Tem, Dist 13' },
    { name: 'Position Vacant', title: 'City Councilmember, Ward 3' },
    { name: 'Cody Petree, CPM', title: 'City Manager', email: 'manager@example.test' },
    { name: 'Lindsay Rawlinson, TRMC', title: 'City Secretary', email: 'sec@example.test' },
    { name: 'Cynthia Wilson', title: "Chief of Staff, Mayor's Office" },
    { name: 'Pat Planner', title: 'P&Z Commissioner' },
  ],
});

const CARBON_PROFILE_HTML = buildTmlProfileHtml({
  heading: 'City of Carbon',
  county: 'Eastland',
  phone: '(254) 555-1600',
  websiteText: 'https://cityofcarbon.example.org/',
  governmentType: 'General Law Type B',
  councilDate: '(3 M 6:30 P.M.)',
  officials: [
    { name: 'Corey Hull', title: 'Mayor' },
    { name: 'Lindsey McGaha, II', title: 'Alderperson, Place One' },
    { name: 'Christina Rainey', title: 'Alderman, Place 5 / Treasurer' },
    { name: 'Position Vacant', title: 'Alderman Place 2' },
    { name: 'Sylvia Gosnell', title: 'City Secretary' },
    { name: 'Chad Gosnell', title: 'Waterworks Superintendent' },
  ],
});

const DUPLICATE_MPT_PROFILE_HTML = buildTmlProfileHtml({
  heading: 'Town of Quintana',
  county: 'Brazoria',
  websiteText: 'www.quintanatx.org',
  governmentType: 'General Law Type A',
  councilDate: '(3 TU 6 P.M.)',
  officials: [
    { name: 'Mike Cassata', title: 'Mayor' },
    { name: 'Adam I. Valadez', title: 'City Councilmember, Position 4' },
    { name: 'Adam I. Valadez', title: 'Mayor Pro Tem' },
    { name: 'Jana Henderson', title: 'City Council Memeber, At Large Pos 1' },
  ],
});

const TWO_MAYORS_PROFILE_HTML = buildTmlProfileHtml({
  heading: 'City of Splitville',
  county: 'Travis',
  websiteText: 'https://www.facebook.com/splitvilletx',
  governmentType: 'General Law Type C',
  councilDate: '(1 & 3 TH 6 P.M.)',
  officials: [
    { name: 'Alex First', title: 'Mayor' },
    { name: 'Morgan Second', title: 'City Mayor' },
    { name: 'Taylor Council', title: 'City Commissioner - Place 1' },
  ],
});

describe('tx-tml cookie-free city profile reader', () => {
  it('maintains curated active Texas city profile IDs and builds cookie-free profile URLs', () => {
    expect(TX_TML_KNOWN_PROFILE_IDS.length).toBeGreaterThanOrEqual(1194);
    expect(new Set(TX_TML_KNOWN_PROFILE_IDS).size).toBe(TX_TML_KNOWN_PROFILE_IDS.length);
    for (let i = 1; i < TX_TML_KNOWN_PROFILE_IDS.length; i += 1) {
      const curr = TX_TML_KNOWN_PROFILE_IDS[i] ?? 0;
      const prev = TX_TML_KNOWN_PROFILE_IDS[i - 1] ?? 0;
      expect(curr).toBeGreaterThan(prev);
    }
    expect(TX_TML_KNOWN_PROFILE_IDS).toContain(300);
    expect(TX_TML_KNOWN_PROFILE_IDS).toContain(60);
    expect(TX_TML_KNOWN_PROFILE_IDS).toContain(812);
    expect(TX_TML_KNOWN_PROFILE_IDS).not.toContain(7);
    expect(txTmlProfileUrl(300)).toBe(`${TX_TML_PROFILE_BASE_URL}?ID=300`);
    expect(TX_TML_PROVENANCE).toEqual({
      undated: true,
      fillEmptyOnly: true,
      leagueFallback: true,
      estimatedStaleRate: 0.18,
    });
  });

  it('classifies elected municipal titles, maps Mayor Pro Tem to council member, and rejects staff/P&Z', () => {
    expect(classifyTmlTitle('Mayor')).toEqual({
      officeTitle: 'Mayor',
      bodyName: 'City Council',
      seat: null,
      role: null,
    });
    expect(classifyTmlTitle('Mayor Pro Tem - Ward 1')).toEqual({
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      seat: 'Ward 1',
      role: 'Mayor Pro Tem',
    });
    expect(classifyTmlTitle('Mayor Pro-Tem Position 2')).toEqual({
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      seat: 'Position 2',
      role: 'Mayor Pro Tem',
    });
    expect(classifyTmlTitle('Deputy Mayor Pro Tem, Dist 13')).toEqual({
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      seat: 'District 13',
      role: 'Deputy Mayor Pro Tem',
    });
    expect(classifyTmlTitle('Council Member Place Five')).toEqual({
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      seat: 'Place 5',
      role: null,
    });
    expect(classifyTmlTitle('Council Member, At Large Pos 1')).toEqual({
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      seat: 'At-Large Position 1',
      role: null,
    });
    expect(classifyTmlTitle('City Council Memeber')).toEqual({
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      seat: null,
      role: null,
    });
    expect(classifyTmlTitle('Alderman, Place 5 / Treasurer')).toEqual({
      officeTitle: 'Alderman',
      bodyName: 'Board of Aldermen',
      seat: 'Place 5',
      role: null,
    });
    expect(classifyTmlTitle('Alderperson, Place One')).toEqual({
      officeTitle: 'Alderman',
      bodyName: 'Board of Aldermen',
      seat: 'Place 1',
      role: null,
    });
    expect(classifyTmlTitle('City Commissioner - Place 1')).toEqual({
      officeTitle: 'Commissioner',
      bodyName: 'City Commission',
      seat: 'Place 1',
      role: null,
    });
    expect(classifyTmlTitle('City Representative, District 3')).toEqual({
      officeTitle: 'City Representative',
      bodyName: 'City Council',
      seat: 'District 3',
      role: null,
    });

    for (const staffTitle of [
      'City Manager',
      'Assistant City Manager',
      'City Secretary',
      'Police Chief',
      'Fire Chief',
      'City Attorney',
      'Finance Director',
      'Municipal Court Judge',
      'P&Z Commissioner',
      'PZC Commissioner',
      'Planning Commissioner',
      "Chief of Staff, Mayor's Office",
      'Waterworks Superintendent',
      'Utility Board Member',
    ]) {
      expect(classifyTmlTitle(staffTitle), staffTitle).toBeNull();
    }
  });

  it('normalizes city names, government types, and TML meeting schedules compatible with meetingClassesOf', () => {
    expect(normalizeTmlCity('City of DeCordova')).toEqual({ name: 'DeCordova', kind: 'city' });
    expect(normalizeTmlCity('Town of Quintana')).toEqual({ name: 'Quintana', kind: 'town' });
    expect(normalizeTmlCity('Village of Bee Cave')).toEqual({ name: 'Bee Cave', kind: 'village' });
    expect(normalizeTmlCity('El Paso Utility Board')).toBeNull();
    expect(normalizeTmlCity('Travis County MUD 12')).toBeNull();

    expect(normalizeTmlGovernmentType('Home Rule')).toBe('Home Rule');
    expect(normalizeTmlGovernmentType('General Law Type A')).toBe('General Law Type A');
    expect(normalizeTmlGovernmentType('General Law Type B')).toBe('General Law Type B');
    expect(normalizeTmlGovernmentType('General Law Type C')).toBe('General Law Type C');

    const tueEvening = normalizeTmlMeetingSchedule('(2 & 4 TU 7 P.M.)');
    expect(tueEvening).toBe('2nd & 4th Tuesday 7:00 PM');
    if (tueEvening !== null) {
      expect(meetingClassesOf(tueEvening)).toMatchObject({ classes: 'evenings' });
    }

    const monEvening = normalizeTmlMeetingSchedule('(3 M 6:30 P.M.)');
    expect(monEvening).toBe('3rd Monday 6:30 PM');
    if (monEvening !== null) {
      expect(meetingClassesOf(monEvening)).toMatchObject({ classes: 'evenings' });
    }

    const altTueDay = normalizeTmlMeetingSchedule('(ALT TU 9 A.M.)');
    expect(altTueDay).toBe('Alternate Tuesday 9:00 AM');
    if (altTueDay !== null) {
      expect(meetingClassesOf(altTueDay)).toMatchObject({ classes: 'daytime' });
    }
  });

  it('parses real TML profile HTML with Mayor Pro Tem, Position Vacant signals, city metadata, and zero PII', () => {
    const parsed = parseTmlProfilePage(ROANOKE_PROFILE_HTML, {
      profileId: 812,
      sourceUrl: txTmlProfileUrl(812),
      readOn: READ_ON,
    });
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;

    // Multi-county city ("Denton, Tarrant") clears county so single-county matcher succeeds.
    expect(parsed.metadata).toEqual({
      profileId: 812,
      unit: { state: 'TX', name: 'Roanoke', kind: 'city', county: null },
      unitSite: 'https://www.roanoketexas.com/',
      meetingSchedule: '2nd & 4th Tuesday 7:00 PM',
      formOfGovernment: 'Home Rule',
    });
    expect(parsed.skippedStaff).toBe(4);
    expect(parsed.heldMultiMayor).toBe(false);

    // Explicit Position Vacant signal (never parsed as a person name!).
    expect(parsed.vacancies).toHaveLength(1);
    expect(parsed.vacancies[0]).toMatchObject({
      profileId: 812,
      officeTitle: 'Council Member',
      seat: 'Ward 3',
      reason: 'position_vacant',
    });

    // Rows include: 1 unit metadata row + 1 holder-null vacancy row + 1 Mayor + 3 council members.
    const mayors = parsed.rows.filter((r) => r.officeTitle === 'Mayor');
    expect(mayors).toHaveLength(1);
    expect(mayors[0]?.holder?.full).toBe('Carl E. Gierisch');

    const councilHolders = parsed.rows.filter(
      (r) => r.officeTitle === 'Council Member' && r.holder !== null,
    );
    expect(councilHolders.map((r) => [r.holder?.full, r.role, r.seat])).toEqual([
      ['Gay Donnell Willis', 'Deputy Mayor Pro Tem', 'District 13'],
      ['Holly Gray', 'Mayor Pro Tem', 'Ward 1'],
      ['Ernie Adams', null, 'Ward 2'],
    ]);

    const vacantRow = parsed.rows.find(
      (r) => r.officeTitle === 'Council Member' && r.holder === null,
    );
    expect(vacantRow?.seat).toBe('Ward 3');
    expect(vacantRow?.quote).toContain('Position Vacant');

    // Every row is undated (`asOf: null`) with `readOn` stamped.
    expect(parsed.rows.every((r) => r.asOf === null && r.readOn === READ_ON)).toBe(true);

    // Zero contact PII or appointed staff anywhere in parsed output.
    const serialized = JSON.stringify(parsed);
    for (const forbidden of [
      '555-0101',
      '555-0102',
      '555-0103',
      '555-2411',
      '555-0199',
      '500 S Oak St',
      '100 Main St',
      'manager@example.test',
      'sec@example.test',
      'Cody Petree',
      'Lindsay Rawlinson',
      'Cynthia Wilson',
      'Pat Planner',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('deduplicates Mayor Pro Tem listed twice on the same council and holds cities with two mayors', () => {
    const quintana = parseTmlProfilePage(DUPLICATE_MPT_PROFILE_HTML, {
      profileId: 790,
      sourceUrl: txTmlProfileUrl(790),
      readOn: READ_ON,
    });
    expect(quintana.kind).toBe('ok');
    if (quintana.kind === 'ok') {
      const holders = quintana.rows.filter((r) => r.holder !== null);
      // Adam I. Valadez is merged into ONE council seat with both Position 4 and Mayor Pro Tem.
      expect(holders.map((r) => [r.officeTitle, r.role, r.seat, r.holder?.full])).toEqual([
        ['Mayor', null, null, 'Mike Cassata'],
        ['Council Member', null, 'At-Large Position 1', 'Jana Henderson'],
        ['Council Member', 'Mayor Pro Tem', 'Position 4', 'Adam I. Valadez'],
      ]);
    }

    const splitville = parseTmlProfilePage(TWO_MAYORS_PROFILE_HTML, {
      profileId: 999,
      sourceUrl: txTmlProfileUrl(999),
      readOn: READ_ON,
    });
    expect(splitville.kind).toBe('ok');
    if (splitville.kind === 'ok') {
      expect(splitville.heldMultiMayor).toBe(true);
      // Zero mayors emitted when two distinct people are titled Mayor.
      expect(splitville.rows.filter((r) => r.officeTitle === 'Mayor')).toHaveLength(0);
      // Social media URL (facebook.com) rejected from unitSite.
      expect(splitville.metadata.unitSite).toBeNull();
      // Non-mayor elected commissioner still preserved.
      expect(splitville.rows.filter((r) => r.officeTitle === 'Commissioner')).toHaveLength(1);
    }
  });

  it('skips empty and 404 profiles, retries rate limits with backoff, and merges end-to-end', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {}),
      now: new Date('2026-12-26T12:00:00.000Z'),
    });

    let roanokeAttempts = 0;
    const sleepCalls: number[] = [];

    const result = await readTexasTmlMunicipal(ctx, {
      profileIds: [7, 60, 404, 812, 999],
      retryDelayMs: 25,
      maxRetries: 2,
      sleep: (ms) => {
        sleepCalls.push(ms);
        return Promise.resolve();
      },
      fetchHtml: (url) => {
        if (url.endsWith('ID=7')) {
          return Promise.resolve({ kind: 'ok', html: EMPTY_PROFILE_HTML, finalUrl: url });
        }
        if (url.endsWith('ID=404')) {
          return Promise.resolve({ kind: 'not_found', url });
        }
        if (url.endsWith('ID=60')) {
          return Promise.resolve({ kind: 'ok', html: CARBON_PROFILE_HTML, finalUrl: url });
        }
        if (url.endsWith('ID=812')) {
          roanokeAttempts += 1;
          if (roanokeAttempts === 1) {
            return Promise.resolve({ kind: 'rate_limited', url, retryAfterMs: 10 });
          }
          return Promise.resolve({ kind: 'ok', html: ROANOKE_PROFILE_HTML, finalUrl: url });
        }
        if (url.endsWith('ID=999')) {
          return Promise.resolve({ kind: 'ok', html: TWO_MAYORS_PROFILE_HTML, finalUrl: url });
        }
        return Promise.resolve({ kind: 'not_found', url });
      },
    });

    expect(roanokeAttempts).toBe(2);
    expect(sleepCalls).toEqual([10]);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;

    expect(result.directory).toBe(TX_TML_MUNICIPAL.key);
    expect(result.undated).toBe(true);
    expect(result.fillEmptyOnly).toBe(true);
    expect(result.leagueFallback).toBe(true);
    expect(result.citiesRead).toBe(3);
    expect(result.skippedEmptyProfiles).toBe(2);
    expect(result.activeProfileIds).toEqual([60, 812, 999]);
    expect(result.heldMultiMayorCities).toEqual(['Splitville']);
    expect(result.vacancies).toHaveLength(2);
    expect(result.counts.droppedContact).toBe(0);
    expect(result.failed).toEqual([]);
    expect(result.refused).toEqual([]);

    // Confirm Carbon Aldermen + Roanoke Mayor/Council + Splitville Commissioner (0 mayors for Splitville).
    expect(
      result.rows.filter((r) => r.unit.name === 'Splitville' && r.officeTitle === 'Mayor'),
    ).toHaveLength(0);
    expect(
      result.rows.filter(
        (r) => r.unit.name === 'Carbon' && r.officeTitle === 'Alderman' && r.holder !== null,
      ),
    ).toHaveLength(2);
  });

  it('supports numeric discovery range and streams via ctx.fetcher without cookies', async () => {
    const bucket = createMemoryBucket();
    const pages: Record<string, { readonly status: number; readonly body: string }> = {
      [txTmlProfileUrl(1)]: { status: 200, body: EMPTY_PROFILE_HTML },
      [txTmlProfileUrl(2)]: { status: 200, body: CARBON_PROFILE_HTML },
      [txTmlProfileUrl(3)]: { status: 404, body: 'Not Found' },
    };
    const seenTransient: boolean[] = [];
    const baseFetcher = fakeFetcher(bucket, {});
    const streamFetcher: typeof baseFetcher = {
      ...baseFetcher,
      stream: async (req, consumer) => {
        seenTransient.push(req.transientStream === true);
        const entry = pages[req.url];
        if (entry === undefined) {
          return { kind: 'error', status: 404, reason: 'http_status' };
        }
        if (entry.status !== 200) {
          return { kind: 'error', status: entry.status, reason: 'http_status' };
        }
        const payload = Buffer.from(entry.body, 'utf8');
        const chunks = Readable.from([payload]);
        const action = await consumer(chunks, {
          status: 200,
          contentType: 'text/html; charset=utf-8',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: payload.byteLength,
        });
        return {
          kind: 'streamed',
          status: 200,
          finalUrl: req.url,
          contentType: 'text/html; charset=utf-8',
          bytes: payload.byteLength,
          aborted: action === 'abort',
        };
      },
    };
    const ctx = fixtureContext({
      bucket,
      fetcher: streamFetcher,
      now: new Date('2026-12-26T12:00:00.000Z'),
    });

    const result = await readTexasTmlMunicipal(ctx, {
      discoverRange: { start: 1, end: 3 },
      retryDelayMs: 0,
    });

    expect(seenTransient).toEqual([true, true, true]);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.citiesRead).toBe(1);
    expect(result.skippedEmptyProfiles).toBe(2);
    expect(result.activeProfileIds).toEqual([2]);
    expect(result.counts.holders).toBe(3);
  });

  it('enforces undated fill-empty-only league fallback so certified results and city pages outrank TML', () => {
    const tmlMayor = {
      kind: 'directory',
      directory: TX_TML_MUNICIPAL.key,
      officeKey: 'tx-roanoke-mayor',
      proof: { source_url: txTmlProfileUrl(812) },
    };
    const cityPageMayor = {
      kind: 'body_page',
      officeKey: 'tx-roanoke-mayor',
      proof: { source_url: 'https://www.roanoketexas.com/city-council' },
    };
    const tmlEmptySeat = {
      kind: 'directory',
      directory: TX_TML_MUNICIPAL.key,
      officeKey: 'zz-fixture-council-ward-2',
      proof: { source_url: txTmlProfileUrl(812) },
    };
    const tmlExistingSeat = {
      kind: 'directory',
      directory: TX_TML_MUNICIPAL.key,
      officeKey: 'zz-fixture-council-ward-1',
      proof: { source_url: txTmlProfileUrl(812) },
    };
    const tmlVacantSeat = {
      kind: 'directory',
      directory: TX_TML_MUNICIPAL.key,
      officeKey: 'zz-fixture-council-ward-3',
      proof: { source_url: txTmlProfileUrl(812) },
    };

    const filtered = txTmlFallback(
      [tmlMayor, cityPageMayor, tmlEmptySeat, tmlExistingSeat, tmlVacantSeat],
      [
        { office_key: 'zz-fixture-council-ward-1', until: null },
        { office_key: 'zz-fixture-council-ward-2', until: '2025-05-01' }, // ended term -> empty seat!
      ],
      [{ office_key: 'zz-fixture-council-ward-3' }],
    );

    // City page wins Mayor; existing sitting incumbent & recorded vacancy block TML; TML fills empty seat!
    expect(filtered).toEqual([cityPageMayor, tmlEmptySeat]);
  });

  it('preserves last-good read when city count falls below floor or daily change exceeds threshold', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {}),
      now: new Date('2026-12-26T12:00:00.000Z'),
    });

    const prevRead = mergeTmlProfiles(
      [
        parseTmlProfilePage(ROANOKE_PROFILE_HTML, {
          profileId: 812,
          sourceUrl: txTmlProfileUrl(812),
          readOn: '2026-12-19',
        }),
        parseTmlProfilePage(CARBON_PROFILE_HTML, {
          profileId: 60,
          sourceUrl: txTmlProfileUrl(60),
          readOn: '2026-12-19',
        }),
      ],
      { sourceUrl: TX_TML_PROFILE_BASE_URL, readOn: '2026-12-19' },
    );
    expect(prevRead.kind).toBe('ok');
    if (prevRead.kind !== 'ok') return;

    // Floor violation (only 1 city read when floor is 2) -> preserves last-good read with its original readOn.
    const floorHeld = await readTexasTmlMunicipal(ctx, {
      profileIds: [60],
      minExpectedCities: 2,
      previousRead: prevRead,
      fetchHtml: (url) => Promise.resolve({ kind: 'ok', html: CARBON_PROFILE_HTML, finalUrl: url }),
    });
    expect(floorHeld.kind).toBe('ok');
    if (floorHeld.kind === 'ok') {
      expect(floorHeld.preservedLastGood).toBe(true);
      expect(floorHeld.anomalyReason).toContain('city_count_below_floor');
      expect(floorHeld.rows).toEqual(prevRead.rows);
      expect(floorHeld.rows[0]?.readOn).toBe('2026-12-19');
    }

    // Daily change > 3% -> preserves last-good read.
    const mutatedCarbon = CARBON_PROFILE_HTML.replace('Corey Hull', 'Different Mayor');
    const changedRatio = computeTmlCityChangeRatio(
      prevRead.rows,
      mergeTmlProfiles(
        [
          parseTmlProfilePage(ROANOKE_PROFILE_HTML, {
            profileId: 812,
            sourceUrl: txTmlProfileUrl(812),
            readOn: READ_ON,
          }),
          parseTmlProfilePage(mutatedCarbon, {
            profileId: 60,
            sourceUrl: txTmlProfileUrl(60),
            readOn: READ_ON,
          }),
        ],
        { sourceUrl: TX_TML_PROFILE_BASE_URL, readOn: READ_ON },
      ).kind === 'ok'
        ? (
            mergeTmlProfiles(
              [
                parseTmlProfilePage(ROANOKE_PROFILE_HTML, {
                  profileId: 812,
                  sourceUrl: txTmlProfileUrl(812),
                  readOn: READ_ON,
                }),
                parseTmlProfilePage(mutatedCarbon, {
                  profileId: 60,
                  sourceUrl: txTmlProfileUrl(60),
                  readOn: READ_ON,
                }),
              ],
              { sourceUrl: TX_TML_PROFILE_BASE_URL, readOn: READ_ON },
            ) as Extract<ReturnType<typeof mergeTmlProfiles>, { kind: 'ok' }>
          ).rows
        : [],
    );
    expect(changedRatio).toBe(0.5);

    const diffHeld = await readTexasTmlMunicipal(ctx, {
      profileIds: [60, 812],
      minExpectedCities: 2,
      maxDailyChangeRatio: 0.03,
      previousRead: prevRead,
      fetchHtml: (url) =>
        Promise.resolve({
          kind: 'ok',
          html: url.endsWith('ID=60') ? mutatedCarbon : ROANOKE_PROFILE_HTML,
          finalUrl: url,
        }),
    });
    expect(diffHeld.kind).toBe('ok');
    if (diffHeld.kind === 'ok') {
      expect(diffHeld.preservedLastGood).toBe(true);
      expect(diffHeld.anomalyReason).toContain('daily_change_above_threshold');
      expect(diffHeld.rows).toEqual(prevRead.rows);
    }
  });
});
