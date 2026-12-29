import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { looksPersonal } from '@citizenrun/shared';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { describe, expect, it } from 'vitest';
import {
  DC_ANC,
  ancCertifiedNov2026WinnersBySeat,
  ancDailyDue,
  ancProfileUrl,
  ancProfiles,
  ancTitle,
  decodeCfEmail,
  evaluateAncCommissionTurnover,
  expectedAncMailbox,
  extractAncSeatMailbox,
  fetchDcAncSeatMailboxes,
  inAncPeriod,
  matchDcAncSeatMailboxes,
  readAncDirectory,
  readAncDirectoryWithTurnover,
  readAncProfile,
  readAncProfileMailboxes,
  type AncPersonName,
  type AncTurnoverContext,
} from './dc-anc.ts';
import { holderName } from './types.ts';

const FIXTURES_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '__fixtures__', 'dc-anc');
const today = '2026-12-18';
const title = 'Advisory Neighborhood Commissioner, Single Member District ';
type Profile = (typeof ancProfiles)[number];

function encodeCfEmail(plain: string, key = 0x42): string {
  let out = key.toString(16).padStart(2, '0');
  for (let i = 0; i < plain.length; i += 1) {
    out += (plain.charCodeAt(i) ^ key).toString(16).padStart(2, '0');
  }
  return out;
}

function person(full: string): AncPersonName {
  const parsed = holderName(full);
  if (parsed === null) throw new Error('Invalid fixture person ' + full);
  return {
    first: parsed.first,
    middle: parsed.middle,
    last: parsed.last,
    suffix: parsed.suffix,
  };
}

function profile(id: string): Profile {
  const found = ancProfiles.find((p) => p.id === id);
  if (!found) throw new Error('Missing test profile ' + id);
  return found;
}

function fixtureName(index: number): string {
  return 'Rowan Sample' + String.fromCharCode(97 + index);
}

function roster(
  heading: string,
  seats: readonly string[],
  names: readonly string[] = [],
  opts: {
    readonly mailboxes?: readonly (string | null)[];
    readonly encodeCf?: boolean;
  } = {},
): string {
  const rows = seats.map((seat, index) => {
    const name = names[index] ?? fixtureName(index);
    const label =
      index % 2 === 0 ? '<a href="mailto:link-only@example.invalid">' + name + '</a>' : name;
    const mailbox =
      opts.mailboxes !== undefined ? (opts.mailboxes[index] ?? null) : expectedAncMailbox(seat);
    const emailCell =
      mailbox === null
        ? ''
        : opts.encodeCf === true
          ? `<a href="/cdn-cgi/l/email-protection#${encodeCfEmail(mailbox)}"><span class="__cf_email__" data-cfemail="${encodeCfEmail(mailbox)}">[email&#160;protected]</span></a>`
          : 'POSITION-MARKER';
    return (
      '<tr><td>' +
      seat +
      '</td><td>' +
      label +
      '</td><td>1234 Oak Street NW, Washington, DC 20010</td><td>(202) 555-0199</td><td>' +
      emailCell +
      '</td></tr>'
    );
  });
  return (
    '<h1>ANC ' +
    heading +
    '</h1><table><thead><tr><th>SMD</th><th>Name</th>' +
    '<th>Address</th><th>Phone</th><th>Email</th></tr></thead><tbody>' +
    rows.join('') +
    '</tbody></table>'
  );
}

describe('DC Advisory Neighborhood Commissioners', () => {
  it('covers exactly 46 lowercase profile IDs and 345 distinct single-member districts', () => {
    const ids = ancProfiles.map((p) => p.id);
    expect(ids).toHaveLength(46);
    expect(new Set(ids).size).toBe(46);
    for (const id of ids) expect(id).toMatch(/^(?:[1-8][a-g]|34g|68f)$/u);
    const seats = ancProfiles.flatMap((p) => p.seats);
    expect(seats).toHaveLength(345);
    expect(new Set(seats).size).toBe(345);
    for (const seat of ['1A10', '4B10', '7D10', '3G01', '6/8F01']) {
      expect(seats).toContain(seat);
      expect(ancTitle(seat)).toBe(title + seat);
    }
    expect(seats).not.toContain('3/4G01');
    expect(seats).not.toContain('6F01');
  });

  it.each([
    ['1a', '1A', '1A', 10],
    ['34g', '3/4G', '3G', 7],
    ['68f', '6/8F', '6/8F', 5],
    ['4b', '4B', '4B', 10],
    ['7d', '7D', '7D', 10],
  ] as const)('grounds each seat in its own row on profile %s', (id, heading, prefix, count) => {
    const p = profile(id);
    const seats = Array.from({ length: count }, (_, i) => prefix + String(i + 1).padStart(2, '0'));
    expect([...p.seats].sort()).toEqual(seats);
    const rows = readAncProfile(roster(heading, seats), p, today);
    expect(rows).toHaveLength(count);
    for (const [i, seat] of seats.entries()) {
      const row = rows?.find((r) => r.seat === seat);
      expect(row).toMatchObject({
        seat,
        officeTitle: title + seat,
        holder: { full: fixtureName(i) },
        sourceUrl: 'https://oanc.dc.gov/anc-profile/anc-' + id,
        readOn: today,
      });
      expect(row?.quote).toContain(seat);
      expect(row?.quote).toContain(fixtureName(i));
    }
    expect(JSON.stringify(rows)).not.toMatch(
      /mailto:|@|example\.invalid|1234 Oak Street|555-0199|link-only|POSITION-MARKER/iu,
    );
  });

  it('withholds both copies of a repeated name, vacant seats and unsafe names without losing other rows', () => {
    const p = profile('1a');
    const html = roster('1A', p.seats, [
      'Taylor Fixture',
      'Vacant',
      'Invalid 123',
      'Taylor Fixture',
      'unsafe@example.invalid',
    ]);
    const rows = readAncProfile(html, p, today);
    expect(rows?.map((row) => row.seat).sort()).toEqual([...p.seats.slice(5)].sort());
    expect(JSON.stringify(rows)).not.toMatch(/Taylor Fixture|Vacant|Invalid 123|unsafe@/iu);
  });

  it('recognizes labelled data cells in the header of the ANC 5F profile', () => {
    const p = profile('5f');
    const html = roster('5F', p.seats).replaceAll('<th>', '<td>').replaceAll('</th>', '</td>');
    expect(readAncProfile(html, p, today)).toHaveLength(p.seats.length);
  });

  it('rejects wrong headings, a missing table, column changes and malformed seat sets', () => {
    const p = profile('1a');
    const html = roster('1A', p.seats);
    for (const changed of [
      html.replace('ANC 1A', 'ANC 1B'),
      html.replace('<h1>ANC 1A</h1>', ''),
      '<h1>ANC 1A</h1>',
      html.replace('<th>SMD</th>', '<th>Ward</th>'),
      html.replace('<th>Name</th>', '<th>Candidate</th>'),
      html.replace('<th>Address</th>', ''),
      html.replace('<td>(202) 555-0199</td>', ''),
      roster('1A', p.seats.slice(1)),
      roster('1A', [...p.seats, '1A01']),
      html.replace('1A02', '1A01'),
      html.replace('1A02', '1B02'),
      html.replace('1A10', '1A11'),
      html.replace('1A01', '1A1'),
    ]) {
      expect(readAncProfile(changed, p, today)).toBeNull();
    }
  });

  it('does not reinterpret cross-ward district numbers as ordinary labels', () => {
    const p = profile('68f');
    const html = roster('6/8F', p.seats);
    expect(readAncProfile(html.replace('6/8F01', '6F01'), p, today)).toBeNull();
    expect(readAncProfile(html.replace('6/8F01', '8F01'), p, today)).toBeNull();
    expect(readAncProfile(roster('3/4G', profile('34g').seats), p, today)).toBeNull();
  });

  it('continues reading profiles past the January 2 term start when turnover is verified while rejecting pre-period and unverified post-term reads', () => {
    const p = profile('1a');
    const html = roster('1A', p.seats);
    expect(readAncProfile(html, p, '2026-12-17')).toBeNull();
    expect(readAncProfile(html, p, '2026-12-31')).toHaveLength(10);
    expect(readAncProfile(html, p, '2027-01-01')).toHaveLength(10);
    // Without verified 2027 turnover context, post-term reads stay gated.
    expect(readAncProfile(html, p, '2027-01-02')).toBeNull();
    const verifiedTurnover = {
      certifiedWinners: new Map(p.seats.map((seat, i) => [seat, person(fixtureName(i))])),
      priorHolders: new Map(),
    };
    expect(readAncProfile(html, p, '2027-01-02', verifiedTurnover)).toHaveLength(10);
    expect(readAncProfile(html, p, '2027-01-10', verifiedTurnover)).toHaveLength(10);
  });
  it('requires an exact district, date, source, city and single-seat record even for cached rows', () => {
    const p = profile('1a');
    const raw = readAncProfile(roster('1A', p.seats), p, today)?.[0];
    const row = raw && directoryHolderOf(raw);
    if (!row) throw Error('invalid fixture');
    const office = {
      slug: 'anc-seat',
      jurisdictionKey: 'census:124214',
      officeTypeId: 'city-council',
      seats: 1,
      label: null,
    };
    const record = {
      title: 'Advisory Neighborhood Commissioner, Single Member District 1A01',
      placeholder: false,
    };
    const unit = {
      source_key: office.jurisdictionKey,
      state: 'DC',
      kind: 'city' as const,
      name: 'Washington city',
      website: null,
      census_id: '124214',
      parent_key: null,
      population: null,
      timezone: null,
      budget_cents: null,
      budget_year: null,
      census_active: true,
      label_lng: null,
      label_lat: null,
      field_meta: {},
    };
    const input = {
      rows: [row],
      offices: [office],
      records: new Map([[office.slug, record]]),
      units: [unit],
      today,
      checkedAt: today + 'T12:00:00.000Z',
    };
    expect(placeDirectoryRows(input).holdings).toMatchObject([
      { officeKey: 'anc-seat', seatLabel: '1A01' },
    ]);
    for (const changed of [
      { ...input, rows: [{ ...row, seat: '1B01' }] },
      { ...input, offices: [{ ...office, officeTypeId: 'county-commission' }] },
      {
        ...input,
        offices: [office, { ...office, slug: 'duplicate' }],
        records: new Map([
          [office.slug, record],
          ['duplicate', record],
        ]),
      },
      {
        ...input,
        units: [{ ...unit, source_key: 'census:999999' }],
        offices: [{ ...office, jurisdictionKey: 'census:999999' }],
      },
      { ...input, today: '2026-12-17' },
      { ...input, rows: [{ ...row, source_url: 'https://example.gov/' }] },
      { ...input, units: [{ ...unit, state: 'IL' }] },
      { ...input, records: new Map([[office.slug, { ...record, title: 'Other' }]]) },
      { ...input, records: new Map([[office.slug, { ...record, placeholder: true }]]) },
      { ...input, offices: [{ ...office, seats: 2 }] },
      { ...input, today: '2026-12-26' },
      {
        ...input,
        today: '2027-03-03',
        checkedAt: '2027-03-03T12:00:00.000Z',
        rows: [{ ...row, first_seen_on: '2026-12-20', read_on: '2027-03-02' }],
      },
    ])
      expect(placeDirectoryRows(changed).holdings).toHaveLength(0);

    // Past 1 January, both saved Dec rows and fresh Jan 2-10 reads stay held cleanly with
    // termEndedOn: '2027-01-01' through day 60 (2027-03-02) and expire on day 61 (2027-03-03).
    const heldAfterJan1 = placeDirectoryRows({
      ...input,
      today: '2027-01-05',
      checkedAt: '2027-01-05T12:00:00.000Z',
    });
    expect(heldAfterJan1.holdings).toHaveLength(1);
    expect(heldAfterJan1.holdings[0]).toMatchObject({
      officeKey: 'anc-seat',
      seatLabel: '1A01',
      termEndedOn: '2027-01-01',
    });
    const currentNewJan4 = placeDirectoryRows({
      ...input,
      today: '2027-01-04',
      checkedAt: '2027-01-04T12:00:00.000Z',
      dcAncTurnover: {
        certifiedWinners: new Map([['1A01', person(row.name ?? '')]]),
        priorHolders: new Map(),
      },
      rows: [{ ...row, read_on: '2027-01-03' }],
    });
    expect(currentNewJan4.holdings).toHaveLength(1);
    expect(currentNewJan4.holdings[0]?.termEndedOn).toBeUndefined();
    const unverifiedJan4 = placeDirectoryRows({
      ...input,
      today: '2027-01-04',
      checkedAt: '2027-01-04T12:00:00.000Z',
      rows: [{ ...row, first_seen_on: '2026-12-20', read_on: '2027-01-03' }],
    });
    expect(unverifiedJan4.holdings).toEqual([]);
    expect(
      placeDirectoryRows({
        ...input,
        today: '2027-03-02',
        checkedAt: '2027-03-02T12:00:00.000Z',
      }).holdings[0]?.termEndedOn,
    ).toBe('2027-01-01');
    expect(
      placeDirectoryRows({
        ...input,
        today: '2027-03-03',
        checkedAt: '2027-03-03T12:00:00.000Z',
      }).holdings,
    ).toHaveLength(0);
  });

  it('strips trailing Chairperson / Vice Chairperson roles and keeps fetching profiles after January 1', async () => {
    const p = profile('1a');
    const html = roster('1A', p.seats, [
      'Avery Sample Chairperson',
      'Jordan Fixture Vice Chairperson',
      '<div>Quinn Mercer</div><div><em>Vice-Chairperson</em></div>',
    ]);
    const rows = readAncProfile(html, p, today);
    expect(rows?.find((r) => r.seat === '1A01')).toMatchObject({
      holder: { full: 'Avery Sample', first: 'Avery', last: 'Sample' },
      role: 'Chairperson',
    });
    expect(rows?.find((r) => r.seat === '1A02')).toMatchObject({
      holder: { full: 'Jordan Fixture', first: 'Jordan', last: 'Fixture' },
      role: 'Vice Chairperson',
    });
    expect(rows?.find((r) => r.seat === '1A03')).toMatchObject({
      holder: { full: 'Quinn Mercer', first: 'Quinn', last: 'Mercer' },
      role: 'Vice-Chairperson',
    });

    const prePeriod = await readAncDirectory({ today: '2026-12-17' } as RunContext);
    expect(prePeriod).toEqual({ kind: 'deferred', directory: 'dc-oanc' });
  });

  it('parses sanitized official OANC HTML fixtures (1A and 6/8F) with roles, Cloudflare seat mailboxes, and zero PII', () => {
    const html1a = readFileSync(join(FIXTURES_DIR, 'anc-1a.html'), 'utf8');
    const html68f = readFileSync(join(FIXTURES_DIR, 'anc-68f.html'), 'utf8');
    expect(looksPersonal(html1a)).toBe(false);
    expect(looksPersonal(html68f)).toBe(false);

    const p1a = profile('1a');
    const rows1a = readAncProfile(html1a, p1a, today);
    expect(rows1a).toHaveLength(10);
    expect(rows1a?.find((r) => r.seat === '1A01')).toMatchObject({
      holder: { full: 'Jaspal Bhatia', first: 'Jaspal', last: 'Bhatia' },
      role: 'Treasurer',
    });
    expect(rows1a?.find((r) => r.seat === '1A02')).toMatchObject({
      holder: { full: 'Dieter Lehmann Morales' },
      role: 'Vice Chairperson',
    });
    expect(rows1a?.find((r) => r.seat === '1A04')).toMatchObject({
      holder: { full: 'Jeremy Sherman', first: 'Jeremy', last: 'Sherman' },
      role: 'Chairperson',
    });
    expect(rows1a?.find((r) => r.seat === '1A08')).toMatchObject({
      holder: { full: 'Shira Davidson', first: 'Shira', last: 'Davidson' },
      role: 'Secretary',
    });
    // DirectoryRow outputs must never carry any email, phone, or address.
    expect(JSON.stringify(rows1a)).not.toMatch(/@|OMITTED|mailto:/iu);

    const mailboxes1a = readAncProfileMailboxes(html1a, p1a, '2027-01-03');
    expect(mailboxes1a).toHaveLength(10);
    expect(mailboxes1a?.map((m) => [m.seat, m.mailbox])).toEqual(
      p1a.seats.map((seat) => [seat, `${seat.toLowerCase()}@anc.dc.gov`]),
    );

    const p68f = profile('68f');
    const rows68f = readAncProfile(html68f, p68f, today);
    expect(rows68f).toHaveLength(5);
    expect(rows68f?.find((r) => r.seat === '6/8F02')).toMatchObject({
      holder: { full: 'Markita Bryant' },
      role: 'Vice Chairperson',
    });
    expect(rows68f?.find((r) => r.seat === '6/8F03')).toMatchObject({
      holder: { full: 'Brian Strege' },
      role: 'Chairperson',
    });
    expect(rows68f?.find((r) => r.seat === '6/8F05')).toMatchObject({
      holder: { full: 'Dayan Reynolds' },
      role: 'Treasurer',
    });

    const mailboxes68f = readAncProfileMailboxes(html68f, p68f, '2027-01-03');
    expect(mailboxes68f).toHaveLength(5);
    expect(mailboxes68f?.map((m) => [m.seat, m.mailbox])).toEqual([
      ['6/8F01', '8f01@anc.dc.gov'],
      ['6/8F02', '8f02@anc.dc.gov'],
      ['6/8F03', '8f03@anc.dc.gov'],
      ['6/8F04', '8f04@anc.dc.gov'],
      ['6/8F05', '8f05@anc.dc.gov'],
    ]);
  });

  it('decodes Cloudflare data-cfemail seat mailboxes, keeps vacant-seat mailboxes, and strips personal emails/addresses/phones', () => {
    const encoded = encodeCfEmail('1A01@anc.dc.gov', 0x5a);
    expect(decodeCfEmail(encoded)).toBe('1A01@anc.dc.gov');
    expect(decodeCfEmail('not-hex')).toBeNull();
    expect(decodeCfEmail('5a')).toBeNull();

    // Accepts exact @anc.dc.gov seat mailbox (case-insensitive) and rejects personal/mismatched emails.
    expect(
      extractAncSeatMailbox(
        `<span data-cfemail="${encodeCfEmail('1A01@anc.dc.gov')}"></span>`,
        '1A01',
      ),
    ).toBe('1a01@anc.dc.gov');
    expect(
      extractAncSeatMailbox(
        `<span data-cfemail="${encodeCfEmail('8F03@anc.dc.gov')}"></span>`,
        '6/8F03',
      ),
    ).toBe('8f03@anc.dc.gov');
    expect(
      extractAncSeatMailbox(
        `<span data-cfemail="${encodeCfEmail('personal@gmail.com')}"></span>`,
        '1A01',
      ),
    ).toBeNull();
    expect(
      extractAncSeatMailbox(
        `<span data-cfemail="${encodeCfEmail('1A02@anc.dc.gov')}"></span>`,
        '1A01',
      ),
    ).toBeNull();

    // Vacant seats still yield their permanent official seat mailbox, while personal emails are dropped.
    const p = profile('2c');
    const html = roster('2C', p.seats, ['Morgan Alpha', 'Vacant', 'Riley Gamma', 'Casey Delta'], {
      encodeCf: true,
      mailboxes: ['2C01@anc.dc.gov', '2C02@anc.dc.gov', 'personal@gmail.com', '2C04@anc.dc.gov'],
    });
    const mailboxes = readAncProfileMailboxes(html, p, '2027-01-05');
    expect(mailboxes?.map((m) => [m.seat, m.mailbox])).toEqual([
      ['2C01', '2c01@anc.dc.gov'],
      ['2C02', '2c02@anc.dc.gov'],
      ['2C04', '2c04@anc.dc.gov'],
    ]);
    expect(JSON.stringify(mailboxes)).not.toMatch(
      /1234 Oak Street|555-0199|personal@gmail\.com|Morgan Alpha/iu,
    );
  });

  it('reopens a commission after 2 January ONLY when >=80% of changing seats show certified Nov 2026 winners', () => {
    const p = profile('68f'); // 5 seats: 6/8F01..6/8F05
    const priorHolders = new Map<string, AncPersonName>([
      ['6/8F01', person('Old One')],
      ['6/8F02', person('Old Two')],
      ['6/8F03', person('Old Three')],
      ['6/8F04', person('Old Four')],
      ['6/8F05', person('Old Five')],
    ]);
    const certifiedWinners = new Map<string, AncPersonName>([
      ['6/8F01', person('New One')],
      ['6/8F02', person('New Two')],
      ['6/8F03', person('New Three')],
      ['6/8F04', person('New Four')],
      ['6/8F05', person('New Five')],
    ]);
    const turnover: AncTurnoverContext = { certifiedWinners, priorHolders };

    // 3 of 5 changing seats (60% < 80%) -> BLOCKED.
    const html60 = roster('6/8F', p.seats, [
      'New One',
      'New Two',
      'New Three',
      'Old Four',
      'Old Five',
    ]);
    expect(readAncProfile(html60, p, '2027-01-03', turnover)).toBeNull();
    const eval60 = evaluateAncCommissionTurnover(
      p,
      new Map([
        ['6/8F01', person('New One')],
        ['6/8F02', person('New Two')],
        ['6/8F03', person('New Three')],
        ['6/8F04', person('Old Four')],
        ['6/8F05', person('Old Five')],
      ]),
      turnover,
    );
    expect(eval60).toMatchObject({
      accepted: false,
      reason: 'below_changing_threshold',
      changingSeats: 5,
      matchedChangingSeats: 3,
    });

    // 4 of 5 changing seats (80% >= 80%) -> ACCEPTED.
    const html80 = roster('6/8F', p.seats, [
      'New One',
      'New Two',
      'New Three',
      'New Four',
      'Old Five',
    ]);
    const accepted80 = readAncProfile(html80, p, '2027-01-03', turnover);
    expect(accepted80).toHaveLength(5);
    expect(accepted80?.find((r) => r.seat === '6/8F01')?.holder?.full).toBe('New One');

    // 4 changing seats: 3 of 4 (75% < 80%) -> BLOCKED; 4 of 4 (100%) -> ACCEPTED.
    const fourChangePrior = new Map(priorHolders);
    fourChangePrior.set('6/8F05', person('New Five')); // incumbent re-elected
    const fourChangeTurnover: AncTurnoverContext = {
      certifiedWinners,
      priorHolders: fourChangePrior,
    };
    const html75 = roster('6/8F', p.seats, [
      'New One',
      'New Two',
      'New Three',
      'Old Four',
      'New Five',
    ]);
    expect(readAncProfile(html75, p, '2027-01-03', fourChangeTurnover)).toBeNull();
    const html100 = roster('6/8F', p.seats, [
      'New One',
      'New Two',
      'New Three',
      'New Four',
      'New Five',
    ]);
    expect(readAncProfile(html100, p, '2027-01-03', fourChangeTurnover)).toHaveLength(5);
  });

  it('requires exact winner agreement when zero seats change hands and rejects stale outgoing holders on open seats', () => {
    const p = profile('2d'); // 2 seats: 2D01, 2D02
    const priorHolders = new Map<string, AncPersonName>([
      ['2D01', person('Ashley Warren')],
      ['2D02', person('Outgoing Holder')],
    ]);
    // 2D01 re-elected (0 changing winner seats); 2D02 had no certified winner (open seat).
    const certifiedWinners = new Map<string, AncPersonName>([['2D01', person('Ashley Warren')]]);
    const turnover: AncTurnoverContext = { certifiedWinners, priorHolders };

    // Stale page still prints Outgoing Holder on open seat 2D02 -> BLOCKED.
    const staleHtml = roster('2D', p.seats, ['Ashley Warren', 'Outgoing Holder']);
    expect(readAncProfile(staleHtml, p, '2027-01-04', turnover)).toBeNull();

    // Updated page shows Vacant on 2D02 -> ACCEPTED (1 row for 2D01).
    const openHtml = roster('2D', p.seats, ['Ashley Warren', 'Vacant']);
    const openRows = readAncProfile(openHtml, p, '2027-01-04', turnover);
    expect(openRows?.map((r) => [r.seat, r.holder?.full])).toEqual([['2D01', 'Ashley Warren']]);

    // Later appointment of a new person on open seat 2D02 -> ACCEPTED (both seats).
    const appointedHtml = roster('2D', p.seats, ['Ashley Warren', 'Jordan Appointee']);
    const appointedRows = readAncProfile(appointedHtml, p, '2027-02-15', turnover);
    expect(appointedRows?.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['2D01', 'Ashley Warren'],
      ['2D02', 'Jordan Appointee'],
    ]);
  });

  it('gates readAncDirectoryWithTurnover and placeDirectoryRows per commission and refreshes daily in January', async () => {
    expect(inAncPeriod('2026-12-17')).toBe(false);
    expect(inAncPeriod('2027-01-02')).toBe(true);
    expect(inAncPeriod('2027-06-01')).toBe(true);
    expect(ancDailyDue('2027-01-01', null)).toBe(false);
    expect(ancDailyDue('2027-01-02', null)).toBe(true);
    expect(ancDailyDue('2027-01-31', null)).toBe(true);
    expect(ancDailyDue('2027-02-01', null)).toBe(false);

    const p2d = profile('2d');
    const p2c = profile('2c');
    const priorHolders = new Map<string, AncPersonName>([
      ['2D01', person('Old One')],
      ['2D02', person('Old Two')],
      ['2C01', person('Old Three')],
      ['2C02', person('Old Four')],
      ['2C03', person('Old Five')],
      ['2C04', person('Old Six')],
    ]);
    const certifiedWinners = ancCertifiedNov2026WinnersBySeat(
      [
        {
          office_key: 'anc-2d01',
          election_date: '2026-11-03',
          kind: 'general',
          certified: true,
          candidates: [{ name: 'New One', party: null, votes: 200, winner: true }],
        },
        {
          office_key: 'anc-2d02',
          election_date: '2026-11-03',
          kind: 'general',
          certified: true,
          candidates: [{ name: 'New Two', party: null, votes: 180, winner: true }],
        },
        {
          office_key: 'anc-2c01',
          election_date: '2026-11-03',
          kind: 'general',
          certified: true,
          candidates: [{ name: 'New Three', party: null, votes: 210, winner: true }],
        },
        {
          office_key: 'anc-2c02',
          election_date: '2026-11-03',
          kind: 'general',
          certified: true,
          candidates: [{ name: 'New Four', party: null, votes: 190, winner: true }],
        },
      ],
      new Map([
        ['anc-2d01', { title: ancTitle('2D01') }],
        ['anc-2d02', { title: ancTitle('2D02') }],
        ['anc-2c01', { title: ancTitle('2C01') }],
        ['anc-2c02', { title: ancTitle('2C02') }],
      ]),
    );
    const turnover: AncTurnoverContext = { certifiedWinners, priorHolders };

    // 2D has turned over (2/2 = 100%); 2C is still stale (0/2 = 0%).
    const streamFake = (
      b: ReturnType<typeof createMemoryBucket>,
      map: Readonly<Record<string, { readonly body: string; readonly contentType: string }>>,
    ): Fetcher => {
      const base = fakeFetcher(b, map);
      return {
        ...base,
        async stream(req, consume) {
          const hit = map[req.url];
          if (hit === undefined) {
            return {
              kind: 'error',
              status: 404,
              reason: 'http_status',
            };
          }
          const bytes = new TextEncoder().encode(hit.body);
          const verdict = await consume(Readable.from([bytes]), {
            status: 200,
            contentType: hit.contentType,
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: bytes.byteLength,
          });
          return {
            kind: 'streamed',
            finalUrl: req.url,
            status: 200,
            bytes: bytes.byteLength,
            aborted: verdict === 'abort',
          };
        },
      };
    };
    const bucket = createMemoryBucket();
    const responses = {
      [ancProfileUrl('2d')]: {
        body: roster('2D', p2d.seats, ['New One', 'New Two'], { encodeCf: true }),
        contentType: 'text/html; charset=utf-8',
      },
      [ancProfileUrl('2c')]: {
        body: roster('2C', p2c.seats, ['Old Three', 'Old Four', 'Old Five', 'Old Six'], {
          encodeCf: true,
        }),
        contentType: 'text/html; charset=utf-8',
      },
    };
    const ctx = fixtureContext({
      bucket,
      fetcher: streamFake(bucket, responses),
      now: new Date('2027-01-04T12:00:00.000Z'),
    });
    const dirRead = await readAncDirectoryWithTurnover(ctx, turnover);
    expect(dirRead.kind).toBe('ok');
    if (dirRead.kind === 'ok') {
      expect(dirRead.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
        ['2D01', 'New One'],
        ['2D02', 'New Two'],
      ]);
      // Verify placement as current (no termEndedOn) when turnover is verified in placeDirectoryRows.
      const holders = dirRead.rows
        .map(directoryHolderOf)
        .filter((r): r is NonNullable<typeof r> => r !== null);
      const offices = [
        {
          slug: 'anc-2d01',
          jurisdictionKey: 'census:124214',
          officeTypeId: 'city-council',
          seats: 1,
          label: null,
        },
        {
          slug: 'anc-2d02',
          jurisdictionKey: 'census:124214',
          officeTypeId: 'city-council',
          seats: 1,
          label: null,
        },
      ];
      const records = new Map([
        ['anc-2d01', { title: ancTitle('2D01'), placeholder: false }],
        ['anc-2d02', { title: ancTitle('2D02'), placeholder: false }],
      ]);
      const unit = {
        source_key: 'census:124214',
        state: 'DC',
        kind: 'city' as const,
        name: 'Washington city',
        website: 'https://dc.gov/',
        census_id: '124214',
        parent_key: null,
        population: null,
        timezone: null,
        budget_cents: null,
        budget_year: null,
        census_active: true,
        label_lng: null,
        label_lat: null,
        field_meta: {},
      };
      const placed = placeDirectoryRows({
        rows: holders,
        offices,
        records,
        units: [unit],
        today: '2027-01-04',
        checkedAt: '2027-01-04T12:00:00.000Z',
        dcAncTurnover: turnover,
      });
      expect(placed.holdings).toHaveLength(2);
      expect(placed.holdings[0]?.termEndedOn).toBeUndefined();
      expect(placed.holdings[1]?.termEndedOn).toBeUndefined();

      // Without turnover context, post-Jan-2 rows fail closed and are never placed.
      const blocked = placeDirectoryRows({
        rows: holders,
        offices,
        records,
        units: [unit],
        today: '2027-01-04',
        checkedAt: '2027-01-04T12:00:00.000Z',
      });
      expect(blocked.holdings).toHaveLength(0);
    }

    // Seat mailboxes are extracted for ALL valid commission pages (both 2D and 2C = 6 seats).
    const mailboxes = await fetchDcAncSeatMailboxes(ctx);
    expect(mailboxes).toHaveLength(6);
    const matched = matchDcAncSeatMailboxes(
      mailboxes,
      [
        {
          slug: 'anc-2d01',
          jurisdiction_key: 'census:124214',
          office_type_id: 'city-council',
          title: ancTitle('2D01'),
          placeholder: false,
        },
        {
          slug: 'anc-2c01',
          jurisdiction_key: 'census:124214',
          office_type_id: 'city-council',
          title: ancTitle('2C01'),
          placeholder: false,
        },
      ],
      { checkedAt: '2027-01-04' },
    );
    expect(matched.contacts).toHaveLength(2);
    expect(matched.contacts.map((c) => [c.owner_key, c.value, c.source_id])).toEqual([
      ['anc-2c01', '2c01@anc.dc.gov', DC_ANC.key],
      ['anc-2d01', '2d01@anc.dc.gov', DC_ANC.key],
    ]);

    // When zero commissions pass the >=80% gate, readAncDirectoryWithTurnover returns deferred.
    const staleBucket = createMemoryBucket();
    const allStaleCtx = fixtureContext({
      bucket: staleBucket,
      fetcher: streamFake(staleBucket, {
        [ancProfileUrl('2c')]: {
          body: roster('2C', p2c.seats, ['Old Three', 'Old Four', 'Old Five', 'Old Six']),
          contentType: 'text/html; charset=utf-8',
        },
      }),
      now: new Date('2027-01-04T12:00:00.000Z'),
    });
    expect(await readAncDirectoryWithTurnover(allStaleCtx, turnover)).toEqual({
      kind: 'deferred',
      directory: DC_ANC.key,
    });

    // Both fetchDcAncSeatMailboxes and readAncDirectoryWithTurnover stream transiently and never
    // store raw OANC HTML pages (which carry home addresses and personal phones) in the bucket.
    const storedKeys: string[] = [];
    for await (const obj of staleBucket.list('')) {
      storedKeys.push(obj.key);
    }
    expect(storedKeys.filter((k) => k.includes('raw') || k.includes('oanc.dc.gov'))).toEqual([]);
  });
});
