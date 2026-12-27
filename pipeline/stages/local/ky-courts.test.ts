import { Readable } from 'node:stream';
import { BResultSchema, nameKey, type BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { harness } from '../../crawlers/discover.fixtures.ts';
import {
  KY_COURTS,
  kyCourtRows,
  kyDistrictHoldStatus,
  kyPages,
  kyPosition,
  readKyCourts,
  type KyPage,
} from '../../sources/state-local-rosters/ky-courts.ts';
import { directoryHolderOf, mergeRosterHolders } from '../s09-local.ts';
import { StoredDirectoriesSchema } from './state.ts';
import { kyCourtSeats } from './ky-courts.ts';

const day = '2026-12-21',
  at = day + 'T14:00:00.000Z',
  now = new Date(at);
const { key } = KY_COURTS;

function resultRow(officeKey: string, extra: Partial<BResult> = {}): BResult {
  return BResultSchema.parse({
    source_key: `${officeKey}:${extra.election_date ?? '2026-11-03'}:${extra.kind ?? 'general'}`,
    office_key: officeKey,
    election_key: null,
    election_date: '2026-11-03',
    kind: 'general',
    party: null,
    turnout_class: 'midterm_general',
    total_votes: null,
    winner_votes: null,
    margin_votes: null,
    contested: true,
    candidates: [],
    certified: true,
    source_url: 'https://elect.ky.gov/results/2020-2029/Pages/2026.aspx',
    checked_at: '2026-12-01T00:00:00.000Z',
    ...extra,
  });
}
function page(code: string) {
  const p = kyPages.find((p) => p.fips === code);
  if (!p) throw new Error('Missing fixture county');
  return p;
}
const one = page('21001'),
  two = page('21045');
function card(full: string, position: string, body: string, title = 'Judge') {
  return (
    '<div class="card"><div class="media"><div class="media-body"><h3>' +
    full +
    '</h3>' +
    (body ? '<h4>' + title + '<span class="court-name">' + body + '</span></h4>' : '') +
    '<p>' +
    position +
    '</p></div></div></div>'
  );
}
const judge = card(
  'Robin Example',
  '29th Judicial Circuit<br> Division 1',
  'Circuit Court',
  'Chief Circuit Judge',
);
const family = card('Alex Sample', '29th Judicial Circuit<br> Division 2', 'Family Court');
const district = card('Sky Fiction', '29th Judicial District', 'District Court');
const clerk = card('Jamie Fixture', 'Circuit Court Clerk', '');
function html(p: KyPage, items = judge + family + district + clerk) {
  return (
    '<h1>' + p.label + '</h1><div class="card-row">' + items + '</div><p>unrelated@example.org</p>'
  );
}
const unit = jurisdiction('census:980001', {
  kind: 'county',
  state: 'KY',
  census_active: true,
  name: one.county,
});
const areas = ['Circuit', 'District'].map((t) => ({
  id: 'court-' + t.toLowerCase() + '-29',
  name: 'Twenty-ninth Judicial ' + t,
  counties: [one.fips, two.fips],
}));
const positions = ['circuit', 'district', 'clerk'].map((t, i) => {
  const c = t === 'clerk',
    seats = i === 0 ? 2 : 1;
  const a = areas[i];
  const o = office('ky-test-' + t, {
    office_type_id: c ? 'county-row-other' : 'trial-judge',
    jurisdiction_key: c ? unit.source_key : 'state:KY',
    district_key: a ? 'county_union:KY:' + a.id : 'tiger:county:' + one.fips,
    partisan: c,
    seats,
    body_size: seats,
    term_years: c ? 6 : i === 0 ? 8 : 4,
    title: a
      ? (i === 0 ? 'Circuit' : 'District') + ' Judge, ' + a.name
      : one.county + ' Circuit Court Clerk',
  });
  const r = officeRef(o.slug, {
    office_type_id: o.office_type_id,
    jurisdiction_kind: c ? 'county' : 'state',
    jurisdiction_key: o.jurisdiction_key,
    template_key: c ? 'circuit-court-clerk' : t + '-judge-' + t + '-29',
    district_key: o.district_key,
    county_geoid: c ? one.fips : null,
    seats,
    template_seats: seats,
    body_size: seats,
    term_years: o.term_years,
    partisan: c,
    track_set: c ? 'ky_county_partisan' : 'ky_court_judicial',
    schedule: c ? 'ky_county_partisan' : 'ky_court_' + t,
  });
  return { o, r };
});
const refs = positions.map((p) => p.r),
  records = new Map(positions.map(({ o }) => [o.slug, o]));
function fixture(b = judge + family + district) {
  const source = [
    ...(kyCourtRows(html(one), one, day) ?? []),
    ...(kyCourtRows(html(two, b), two, day) ?? []),
  ];
  const rows = source.map(directoryHolderOf).filter((r) => r !== null);
  const payload = StoredDirectoriesSchema.parse({
    rows,
    outcomes: { [key]: 'ok' },
    attempted_at: { [key]: at },
  });
  return {
    read: { state: 'KY', source: 'directories' as const, read_at: at, read_on: day, payload },
    now,
    areas,
    units: [unit],
    refs,
    records,
    blocked: new Set<string>(),
  };
}
describe('Kentucky Court of Justice county reports', () => {
  it('confirms the official county menu and stops on a challenge without caching', async () => {
    const { ctx } = harness({}, now);
    const menu =
      '<select id="ddCounty">' +
      kyPages.map((p) => '<option value="' + p.label + '">' + p.label + '</option>').join('') +
      '</select>';
    const calls: string[] = [];
    const result = await readKyCourts({
      ...ctx,
      fetcher: {
        ...ctx.fetcher,
        async stream(req, consume) {
          calls.push(req.url);
          expect(req.transientStream).toBe(true);
          expect(req.followRedirect?.('https://other.test/')).toBe(false);
          if (calls.length > 1) return { kind: 'challenge', status: 403 };
          const bytes = Buffer.from(menu + html(one));
          await consume(Readable.from([bytes]), {
            status: 200,
            contentType: 'text/html',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: bytes.length,
          });
          return {
            kind: 'streamed',
            bytes: bytes.length,
            status: 200,
            finalUrl: req.url,
            aborted: false,
          };
        },
      },
    });
    expect(result.kind).toBe('refused');
    expect(calls).toHaveLength(2);
  });
  it('requires current, complete cards and distinct court types', () => {
    const text = html(one);
    expect(kyCourtRows(text, one, day)).toHaveLength(4);
    expect(JSON.stringify(kyCourtRows(text, one, day))).not.toContain('@');
    expect(kyCourtRows(text, two, day)).toBeNull();
    expect(kyCourtRows(text.replace('</div><p>unrelated', '<p>unrelated'), one, day)).toBeNull();
    // District judges stay readable across the January 4, 2027 handover for the new 4-year term
    // (2027-2031) alongside 8-year circuit judges and 6-year circuit clerks, stopping on 2031-01-06.
    expect(kyCourtRows(text, one, '2027-01-01')).toHaveLength(4);
    expect(kyCourtRows(text, one, '2027-01-04')?.map((r) => r.officeTitle)).toEqual([
      'Chief Circuit Judge',
      'Judge',
      'Judge',
      'Circuit Court Clerk',
    ]);
    expect(kyCourtRows(text, one, '2031-01-06')).toBeNull();
    for (const name of [
      'Vacant',
      'Robin Judge-Elect',
      'Acting Robin',
      'Retired Robin',
      'unsafe@example.org',
    ])
      expect(kyCourtRows(text.replace('Robin Example', name), one, day)).toHaveLength(2);
    expect(kyCourtRows(text.replace('Family Court', 'District Court'), one, day)).toHaveLength(2);
    expect(kyPosition('22th Judicial District')).toBeNull();
    expect(
      kyCourtRows(text.replace('Robin Example', 'Robin Example, V'), one, day)?.find(
        (r) => r.holder?.suffix === 'v',
      )?.holder?.full,
    ).toBe('Robin Example, V');
  });
  it('counts the two county reports once per division and separates the clerk', () => {
    const input = fixture(),
      holdings = kyCourtSeats(input);
    expect(holdings.map((h) => h.officeKey).sort()).toEqual([
      'ky-test-circuit',
      'ky-test-circuit',
      'ky-test-clerk',
      'ky-test-district',
    ]);
    expect(
      holdings.every((h) => h.since === null && h.termEnd === null && h.proof.checked_at === at),
    ).toBe(true);
    const args = {
      people: [],
      officeholders: [],
      holdings,
      seats: new Map(refs.map((r) => [r.slug, r.seats])),
      derived: [],
      vacancies: [],
    };
    const first = mergeRosterHolders(args);
    expect(first.officeholders).toHaveLength(4);
    expect(
      mergeRosterHolders({ ...args, people: first.people, officeholders: first.officeholders })
        .counts['roster_new'],
    ).toBe(0);
  });
  it('holds the entire affected group on partial, ambiguous, conflicting or mismatched inputs', () => {
    for (const block of [
      judge,
      family,
      judge + judge,
      judge + family + family,
      judge + family.replace('Alex Sample', 'Other Example'),
      judge + family.replace('Division 2', 'Division 1'),
      judge + family.replace('Division 2', 'Division 3'),
      judge + family.replace('29th', '30th'),
    ])
      expect(
        kyCourtSeats(fixture(block + district))
          .map((h) => h.officeKey)
          .sort(),
      ).toEqual(['ky-test-clerk', 'ky-test-district']);
    const input = fixture();
    expect(kyCourtSeats({ ...input, units: [], areas: [] })).toEqual([]);
    expect(
      kyCourtSeats({ ...input, refs: refs.map((r) => ({ ...r, template_seats: 9 })) }),
    ).toEqual([]);
    expect(kyCourtSeats({ ...input, blocked: new Set(records.keys()) })).toEqual([]);
    const read = input.read;
    expect(kyCourtSeats({ ...input, now: new Date('2026-12-20') })).toEqual([]);
    // Past day 7 stays preserved within December; on Jan 4 a pre-handover read keeps district
    // judges in 60-day handover hold (termEndedOn: '2027-01-03') rather than hard-dropping them,
    // and expires unrefreshed district judges after 60 days (2027-03-05) while keeping circuit/clerks.
    expect(kyCourtSeats({ ...input, now: new Date('2026-12-29') }).length).toBeGreaterThan(0);
    const heldOnJan4 = kyCourtSeats({ ...input, now: new Date('2027-01-04T18:00:00.000Z') });
    expect(heldOnJan4.map((h) => h.officeKey).sort()).toEqual([
      'ky-test-circuit',
      'ky-test-circuit',
      'ky-test-clerk',
      'ky-test-district',
    ]);
    const heldDistrict = heldOnJan4.find((h) => h.officeKey === 'ky-test-district');
    expect(heldDistrict?.termEndedOn).toBe('2027-01-03');
    expect(heldDistrict?.termEndedProof).toEqual(heldDistrict?.proof);
    expect(
      heldOnJan4
        .filter((h) => h.officeKey !== 'ky-test-district')
        .every((h) => h.termEndedOn === undefined),
    ).toBe(true);
    // Still held on day 60 (2027-03-04), expired on day 61 (2027-03-05).
    expect(
      kyCourtSeats({ ...input, now: new Date('2027-03-04T18:00:00.000Z') }).map((h) => h.officeKey),
    ).toContain('ky-test-district');
    expect(
      kyCourtSeats({ ...input, now: new Date('2027-03-05T18:00:00.000Z') })
        .map((h) => h.officeKey)
        .sort(),
    ).toEqual(['ky-test-circuit', 'ky-test-circuit', 'ky-test-clerk']);
    for (const payload of [
      { ...read.payload, retained_checks: { [key]: at } },
      {
        ...read.payload,
        rows: read.payload.rows.map((r) => ({ ...r, quote: r.quote + ' changed' })),
      },
      { ...read.payload, rows: read.payload.rows.map((r) => ({ ...r, term_end: '2027' })) },
    ])
      expect(kyCourtSeats({ ...input, read: { ...read, payload } })).toEqual([]);
  });

  it('keeps the January 3 district hold on Jan 4 and Jan 15 reads until the printed name changes or matches the certified Nov winner', () => {
    // Reading a county page on Jan 4 or Jan 15 alone MUST NOT clear the term-ended hold.
    expect(kyDistrictHoldStatus('2027-01-04', '2027-01-04')).toEqual({
      status: 'held',
      termEndedOn: '2027-01-03',
    });
    expect(kyDistrictHoldStatus('2027-01-15', '2027-01-15')).toEqual({
      status: 'held',
      termEndedOn: '2027-01-03',
    });
    expect(
      kyDistrictHoldStatus('2027-01-04', '2027-01-04', { matchesCertifiedWinner: true }),
    ).toEqual({ status: 'current' });
    expect(kyDistrictHoldStatus('2027-01-15', '2027-01-15', { nameChanged: true })).toEqual({
      status: 'current',
    });

    const buildRead = (checkDay: string, districtCard = district) => {
      const checkAt = checkDay + 'T14:00:00.000Z';
      const source = [
        ...(kyCourtRows(html(one, judge + family + districtCard + clerk), one, checkDay) ?? []),
        ...(kyCourtRows(html(two, judge + family + districtCard), two, checkDay) ?? []),
      ];
      const rows = source.map(directoryHolderOf).filter((r) => r !== null);
      const payload = StoredDirectoriesSchema.parse({
        rows,
        outcomes: { [key]: 'ok' },
        attempted_at: { [key]: checkAt },
      });
      return {
        read: {
          state: 'KY',
          source: 'directories' as const,
          read_at: checkAt,
          read_on: checkDay,
          payload,
        },
        now: new Date(checkAt),
        areas,
        units: [unit],
        refs,
        records,
        blocked: new Set<string>(),
      };
    };

    // Pre-handover read (2027-01-01): current with no term-ended mark.
    const jan1Holdings = kyCourtSeats(buildRead('2027-01-01'));
    expect(jan1Holdings).toHaveLength(4);
    expect(jan1Holdings.every((h) => h.termEndedOn === undefined)).toBe(true);

    // On Jan 4 and Jan 15, an unedited page printing the unchanged judge WITHOUT a matching
    // certified Nov winner MUST remain held (`termEndedOn: '2027-01-03'`).
    const priorBaseline = new Map<string, string>([
      ['29th Judicial District', nameKey('Sky', 'Fiction') ?? ''],
    ]);
    for (const checkDay of ['2027-01-04', '2027-01-15'] as const) {
      const unconfirmed = kyCourtSeats({
        ...buildRead(checkDay),
        priorDistrictNames: priorBaseline,
      });
      expect(unconfirmed).toHaveLength(4);
      const dist = unconfirmed.find((h) => h.officeKey === 'ky-test-district');
      expect(dist?.termEndedOn).toBe('2027-01-03');
      expect(
        unconfirmed
          .filter((h) => h.officeKey !== 'ky-test-district')
          .every((h) => h.termEndedOn === undefined),
      ).toBe(true);

      // Even if a certified Nov winner exists for a DIFFERENT person (outgoing judge was beaten),
      // the unchanged printed judge MUST stay held (`termEndedOn: '2027-01-03'`).
      const beatenHoldings = kyCourtSeats({
        ...buildRead(checkDay),
        priorDistrictNames: priorBaseline,
        results: [
          resultRow('ky-test-district', {
            election_date: '2026-11-03',
            kind: 'general',
            certified: true,
            candidates: [
              { name: 'Morgan Challenger', party: null, votes: 8200, winner: true },
              { name: 'Sky Fiction', party: null, votes: 7100, winner: false },
            ],
          }),
        ],
      });
      expect(beatenHoldings.find((h) => h.officeKey === 'ky-test-district')?.termEndedOn).toBe(
        '2027-01-03',
      );

      // When the printed judge matches the certified Nov 2026 winner, the hold clears cleanly.
      const reelectedHoldings = kyCourtSeats({
        ...buildRead(checkDay),
        priorDistrictNames: priorBaseline,
        results: [
          resultRow('ky-test-district', {
            election_date: '2026-11-03',
            kind: 'general',
            certified: true,
            candidates: [
              { name: 'Sky Fiction', party: null, votes: 9500, winner: true },
              { name: 'Morgan Challenger', party: null, votes: 6100, winner: false },
            ],
          }),
        ],
      });
      expect(
        reelectedHoldings.find((h) => h.officeKey === 'ky-test-district')?.termEndedOn,
      ).toBeUndefined();

      // When the printed name changes on a post-handover read, the hold clears cleanly.
      const updatedCard = card('Morgan Challenger', '29th Judicial District', 'District Court');
      const changedHoldings = kyCourtSeats({
        ...buildRead(checkDay, updatedCard),
        priorDistrictNames: priorBaseline,
      });
      const changedDist = changedHoldings.find((h) => h.officeKey === 'ky-test-district');
      expect(changedDist?.name).toBe('Morgan Challenger');
      expect(changedDist?.termEndedOn).toBeUndefined();
    }
  });
});
