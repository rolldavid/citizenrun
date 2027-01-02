import { describe, expect, it } from 'vitest';
import type { RunContext } from '../lib/runner.ts';
import { district } from '../bundle/testing/rows.ts';
import { datasetEntry } from './dataset.ts';
import {
  ME_HOUSE_URL,
  ME_SENATE_URL,
  meChamberSeatMatchesPerson,
  parseMeHouse,
  parseMeSenate,
  readMeLegislature,
  retainMeLegislatureOnFailure,
} from './me-legislature.ts';
import type { MeLegislatureRoster } from './me-legislature.ts';
import { buildKnownBodies } from '../stages/s02-known.ts';
import type { KnownInput } from '../stages/s02-known.ts';
import { federalMarks } from '../stages/s02-known.fixtures.ts';
import { loadParties } from '../lib/data-files.ts';

function buildHouseHtml(count: number, extraRows = ''): string {
  const rows: string[] = [];
  for (let d = 1; d <= count; d += 1) {
    const party = d % 2 === 0 ? 'D' : 'R';
    const photo =
      d === 3
        ? '/house/Repository/MemberProfiles/_NoPhotoHolder.jpg'
        : `/house/Repository/MemberProfiles/portrait_${String(d)}.jpg`;
    const name =
      d === 59
        ? 'Alder-Pine, Avery'
        : d === 85
          ? 'Cedar, Morgan'
          : `Member${String(d)}, Alex ${String.fromCharCode(65 + (d % 26))}.`;
    rows.push(`
      <tr>
        <td><img src="${photo}" alt="Portrait" /></td>
        <td data-order="${name}">
          <a href="/house/MemberProfiles/Details/${String(1000 + d)}">${name}</a>
          <br><small class="text-muted">State Representative</small>
        </td>
        <td><span class="badge">${party}</span></td>
        <td>${String(d)}</td>
        <td>Town ${String(d)}</td>
        <td><a href="mailto:member${String(d)}@example.gov">member${String(d)}@example.gov</a></td>
        <td>Committee A</td>
        <td>${String(d)}</td>
      </tr>`);
  }
  return `<html><body><table>
    <thead><tr>
      <th>Photo</th><th>Name</th><th>Party</th><th>District</th>
      <th>Legal Residence</th><th>Email</th><th>Committees</th><th>Seat</th>
    </tr></thead>
    <tbody>
      <tr>
        <td><img src="/house/Repository/MemberProfiles/tribal1.jpg" /></td>
        <td data-order="Birch, Jordan"><a href="/house/MemberProfiles/Details/9001">Birch, Jordan</a><br><small>Tribal Representative</small></td>
        <td><span>T</span></td>
        <td></td>
        <td>the Mi&#x27;kmaq Nation</td>
        <td><a href="mailto:tribal1@example.gov">tribal1@example.gov</a></td>
        <td></td><td></td>
      </tr>
      <tr>
        <td><img src="/house/Repository/MemberProfiles/tribal2.jpg" /></td>
        <td data-order="Spruce, Taylor"><a href="/house/MemberProfiles/Details/9002">Spruce, Taylor</a><br><small>State Representative</small></td>
        <td><span>T</span></td>
        <td></td>
        <td>the Passamaquoddy Tribe</td>
        <td><a href="mailto:tribal2@example.gov">tribal2@example.gov</a></td>
        <td></td><td></td>
      </tr>
      ${extraRows}
      ${rows.join('\n')}
    </tbody>
  </table></body></html>`;
}

function buildSenateHtml(seatedCount: number, vacantDistrict = 29): string {
  const lines: string[] = [];
  let emittedSeated = 0;
  for (let d = 1; d <= 35; d += 1) {
    if (d === vacantDistrict) {
      lines.push(
        `<p>District ${String(d)} <a href="/uploads/visual_edit/senatedistrict${String(d)}.png">(Map)</a> - <a href="/District${String(d)}">Vacant</a> (Cumberland)</p>`,
      );
      continue;
    }
    if (emittedSeated >= seatedCount) continue;
    emittedSeated += 1;
    const party = d % 2 === 0 ? 'D' : 'R';
    const member =
      d === 2
        ? 'Senator Casey "Kit" L. Rowan, III'
        : d === 17
          ? 'Senator Sam G.Linden'
          : d === 23
            ? 'Senator Robin E.L. Ash'
            : `Senator Jordan M. Elm${String(d)}`;
    const county = d === 6 ? 'Hancock ' : 'Kennebec';
    lines.push(
      `<p>District ${String(d)} <a href="/uploads/visual_edit/senatedistrict${String(d)}.png">(Map)</a> - <a href="/District${String(d)}">${member}&nbsp;</a>(${party}-${county})</p>`,
    );
  }
  return `<html><body><div class="content">${lines.join('\n')}</div></body></html>`;
}

function mockStreamContext(
  pages: Readonly<Record<string, { status: number; body: string; contentType?: string }>>,
  today = '2027-01-05',
): RunContext {
  return {
    today,
    now: new Date(`${today}T12:00:00.000Z`),
    fetcher: {
      stream: async (
        req: { url: string },
        consume: (
          body: AsyncIterable<Uint8Array>,
          meta: { status: number; contentType: string | null },
        ) => Promise<'done' | 'abort'>,
      ) => {
        const match = pages[req.url];
        if (match === undefined) {
          return { kind: 'error', status: 404 };
        }
        const bytes = new TextEncoder().encode(match.body);
        const iter: AsyncIterable<Uint8Array> = {
          [Symbol.asyncIterator]() {
            let done = false;
            return {
              next() {
                if (done) return Promise.resolve({ done: true, value: undefined });
                done = true;
                return Promise.resolve({ done: false, value: bytes });
              },
            };
          },
        };
        const outcome = await consume(iter, {
          status: match.status,
          contentType: match.contentType ?? 'text/html; charset=utf-8',
        });
        return {
          kind: 'streamed',
          aborted: outcome === 'abort',
          status: match.status,
          finalUrl: req.url,
        };
      },
    },
  } as unknown as RunContext;
}

describe('Maine legislative chamber daily member lists', () => {
  it('parses all 151 House members, excludes tribal rows including State Representative title, drops emails, and ignores placeholder photos', () => {
    const seats = parseMeHouse(buildHouseHtml(151));
    expect(seats).not.toBeNull();
    expect(seats).toHaveLength(151);

    const d59 = seats?.find((s) => s.district === '59');
    expect(d59).toMatchObject({
      chamber: 'lower',
      district: '59',
      vacant: false,
      name: 'Avery Alder-Pine',
      party: 'Republican',
      locality: 'Town 59',
      photoUrl: 'https://legislature.maine.gov/house/Repository/MemberProfiles/portrait_59.jpg',
      profileUrl: 'https://legislature.maine.gov/house/MemberProfiles/Details/1059',
    });

    const d3 = seats?.find((s) => s.district === '3');
    expect(d3?.photoUrl).toBeNull();

    for (const seat of seats ?? []) {
      expect(seat.quote).not.toContain('@');
      expect(seat.quote).not.toContain('Mi');
      expect(seat.quote).not.toContain('Passamaquoddy');
    }
  });

  it('fails closed when House count drops below 145 or a district is duplicated', () => {
    expect(parseMeHouse(buildHouseHtml(140))).toBeNull();
    const dupRow = `<tr><td></td><td><a href="/house/MemberProfiles/Details/99">Dup, Pat</a></td><td>D</td><td>1</td><td>Town 1</td><td></td><td></td><td></td></tr>`;
    expect(parseMeHouse(buildHouseHtml(151, dupRow))).toBeNull();
  });

  it('parses 34 sitting Senators and 1 explicit Vacant seat (District 29), repairing glued middle initials', () => {
    const seats = parseMeSenate(buildSenateHtml(34, 29));
    expect(seats).not.toBeNull();
    expect(seats).toHaveLength(35);
    expect(seats?.filter((s) => !s.vacant)).toHaveLength(34);

    const d2 = seats?.find((s) => s.district === '2');
    expect(d2?.name).toBe('Casey "Kit" L. Rowan, III');
    expect(d2?.party).toBe('Democratic');

    const d17 = seats?.find((s) => s.district === '17');
    expect(d17?.name).toBe('Sam G. Linden');

    const d23 = seats?.find((s) => s.district === '23');
    expect(d23?.name).toBe('Robin E.L. Ash');

    const d29 = seats?.find((s) => s.district === '29');
    expect(d29).toMatchObject({
      chamber: 'upper',
      district: '29',
      vacant: true,
      name: null,
      party: null,
      locality: 'Cumberland',
    });

    expect(parseMeSenate(buildSenateHtml(30, 29))).toBeNull();
  });

  it('streams both chamber pages and retains the prior roster with an alarm on read failure', async () => {
    const ctx = mockStreamContext({
      [ME_HOUSE_URL]: { status: 200, body: buildHouseHtml(151) },
      [ME_SENATE_URL]: { status: 200, body: buildSenateHtml(34, 29) },
    });
    const roster = await readMeLegislature(ctx);
    expect(roster).not.toBeNull();
    expect(roster?.house).toHaveLength(151);
    expect(roster?.senate).toHaveLength(35);
    expect(roster?.alarm).toBeNull();
    expect(datasetEntry(ctx, 'me-legislature-members', ctx.today)).toEqual({
      edition: ctx.today,
      downloaded_on: ctx.today,
      source_url: ME_HOUSE_URL,
    });

    const failedCtx = mockStreamContext({});
    const failed = await readMeLegislature(failedCtx);
    expect(failed).toBeNull();

    const retained = retainMeLegislatureOnFailure(failed, roster);
    expect(retained.retained).toBe(true);
    expect(retained.alarm).toBe('retained_previous_roster');
    expect(retained.roster?.checkedAt).toBe(roster?.checkedAt);
  });

  it('matches same-district legislators across hyphenated surnames and last-name changes without confirming defeated incumbents', () => {
    const seat85 = parseMeHouse(buildHouseHtml(151))?.find((s) => s.district === '85');
    const seat59 = parseMeHouse(buildHouseHtml(151))?.find((s) => s.district === '59');
    if (!seat85 || !seat59) throw new Error('missing test seats');

    // Changed last name on District 85 (same given name): matches cleanly.
    expect(
      meChamberSeatMatchesPerson(seat85, {
        name: 'Morgan Maple',
        givenName: 'Morgan',
        familyName: 'Maple',
      }),
    ).toBe(true);

    // Hyphenated double surname on District 59: ignores hyphens.
    expect(
      meChamberSeatMatchesPerson(seat59, {
        name: 'Avery Alder Pine',
        givenName: 'Avery',
        familyName: 'Alder Pine',
      }),
    ).toBe(true);

    // Different person who lost re-election in District 85: does not match.
    expect(
      meChamberSeatMatchesPerson(seat85, {
        name: 'Quinn Birch',
        givenName: 'Quinn',
        familyName: 'Birch',
      }),
    ).toBe(false);
  });

  it('prevents sitting Maine legislators confirmed on their chamber list from being marked gone or term-ended on January 5, 2027', async () => {
    const parties = await loadParties();
    const houseSeats = parseMeHouse(buildHouseHtml(151));
    const senateSeats = parseMeSenate(buildSenateHtml(34, 29));
    if (!houseSeats || !senateSeats) throw new Error('fixture parse failed');

    const meLegislature: MeLegislatureRoster = {
      house: houseSeats,
      senate: senateSeats,
      checkedAt: '2027-01-05T12:00:00.000Z',
      houseUrl: ME_HOUSE_URL,
      senateUrl: ME_SENATE_URL,
      alarm: null,
    };

    const assigner = (reqs: readonly { identity: string; base: string }[]) =>
      new Map(reqs.map((r) => [r.identity, r.base]));

    const input: KnownInput = {
      state: 'ME',
      stateFips: '23',
      stateName: 'Maine',
      today: '2027-01-05',
      now: new Date('2027-01-05T12:00:00.000Z'),
      districts: [
        district('tiger:state:23', { jurisdiction_key: 'state:ME', name: 'Maine', level: 'state' }),
        district('tiger:sldl:23059', {
          jurisdiction_key: 'state:ME',
          name: 'State House District 59',
          level: 'state',
        }),
        district('tiger:sldl:23085', {
          jurisdiction_key: 'state:ME',
          name: 'State House District 85',
          level: 'state',
        }),
        district('tiger:sldu:23002', {
          jurisdiction_key: 'state:ME',
          name: 'State Senate District 2',
          level: 'state',
        }),
        district('tiger:sldu:23029', {
          jurisdiction_key: 'state:ME',
          name: 'State Senate District 29',
          level: 'state',
        }),
      ],
      template: null,
      rules: null,
      openStates: [
        // District 59 incumbent whose archive role ended 2026-12-02 (would otherwise be held/term-ended).
        {
          id: 'ocd-person/me-59',
          name: 'Avery Alder Pine',
          givenName: 'Avery',
          familyName: 'Alder Pine',
          currentParty: 'Republican',
          currentDistrict: '59',
          currentChamber: 'lower',
          links: [],
          sources: [],
          wikidata: null,
        },
        // District 85 incumbent listed under new last name on chamber page; archive role ended 2026-12-02.
        {
          id: 'ocd-person/me-85',
          name: 'Morgan Maple',
          givenName: 'Morgan',
          familyName: 'Maple',
          currentParty: 'Republican',
          currentDistrict: '85',
          currentChamber: 'lower',
          links: [],
          sources: [],
          wikidata: null,
        },
        // Senate District 2 defeated prior incumbent whose archive role ended 2026-12-02.
        {
          id: 'ocd-person/me-s2-old',
          name: 'Pat Former',
          givenName: 'Pat',
          familyName: 'Former',
          currentParty: 'Democratic',
          currentDistrict: '2',
          currentChamber: 'upper',
          links: [],
          sources: [],
          wikidata: null,
        },
        // Senate District 29 former senator: seat is now explicitly Vacant on the Senate page.
        {
          id: 'ocd-person/me-s29-vacated',
          name: 'Taylor Departed',
          givenName: 'Taylor',
          familyName: 'Departed',
          currentParty: 'Democratic',
          currentDistrict: '29',
          currentChamber: 'upper',
          links: [],
          sources: [],
          wikidata: null,
        },
      ],
      legislators: [],
      federalMarks: federalMarks(),
      relevanceDefaults: new Map(),
      parties,
      assignSlugs: assigner,
      assignPersonSlugs: assigner,
      openStatesCheckedAt: '2026-12-01T00:00:00.000Z',
      legislatorsCheckedAt: '2026-12-01T00:00:00.000Z',
      legislature: {
        checkedAt: '2026-12-05T00:00:00.000Z',
        rows: new Map([
          [
            'ocd-person/me-59',
            {
              id: 'ocd-person/me-59',
              state: 'ME',
              links: [],
              roles: [
                { type: 'lower', district: '59', startDate: '2024-12-04', endDate: '2026-12-02' },
              ],
            },
          ],
          [
            'ocd-person/me-85',
            {
              id: 'ocd-person/me-85',
              state: 'ME',
              links: [],
              roles: [
                { type: 'lower', district: '85', startDate: '2024-12-04', endDate: '2026-12-02' },
              ],
            },
          ],
          [
            'ocd-person/me-s2-old',
            {
              id: 'ocd-person/me-s2-old',
              state: 'ME',
              links: [],
              roles: [
                { type: 'upper', district: '2', startDate: '2024-12-04', endDate: '2026-12-02' },
              ],
            },
          ],
          [
            'ocd-person/me-s29-vacated',
            {
              id: 'ocd-person/me-s29-vacated',
              state: 'ME',
              links: [],
              roles: [
                { type: 'upper', district: '29', startDate: '2024-12-04', endDate: '2026-12-02' },
              ],
            },
          ],
        ]),
      },
      meLegislature,
    };

    const out = buildKnownBodies(input);

    // Confirmed members on D59 and D85 remain seated with NO term_ended_on mark and fresh chamber proof.
    const h59 = out.officeholders.find((h) => h.person_key === 'openstates:ocd-person/me-59');
    expect(h59).toBeDefined();
    expect(h59?.term_ended_on).toBeUndefined();
    expect(h59?.field_meta['person']?.source_url).toBe(ME_HOUSE_URL);

    const h85 = out.officeholders.find((h) => h.person_key === 'openstates:ocd-person/me-85');
    expect(h85).toBeDefined();
    expect(h85?.term_ended_on).toBeUndefined();
    expect(out.officeholders.filter((h) => h.office_key === h85?.office_key)).toHaveLength(1);

    // Defeated Senate District 2 incumbent is replaced by the sitting member from the Senate list.
    expect(
      out.officeholders.find((h) => h.person_key === 'openstates:ocd-person/me-s2-old'),
    ).toBeUndefined();
    const s2New = out.officeholders.find((h) => h.person_key === 'me-legislature:upper-2');
    expect(s2New).toBeDefined();
    expect(s2New?.term_ended_on).toBeUndefined();
    expect(s2New?.field_meta['person']?.source_url).toBe(ME_SENATE_URL);

    // Explicitly vacant Senate District 29 has no current officeholder.
    const s29Office = out.offices.find((o) => o.district_key === 'tiger:sldu:23029');
    expect(s29Office).toBeDefined();
    expect(out.officeholders.filter((h) => h.office_key === s29Office?.slug)).toHaveLength(0);

    expect(out.counts.legislator_held_past_term_end).toBe(0);
    expect(out.counts.me_chamber_confirmed).toBe(3);
    expect(out.counts.me_chamber_vacancies).toBe(1);
  });
});
