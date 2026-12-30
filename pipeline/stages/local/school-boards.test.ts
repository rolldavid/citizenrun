import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import type { GoverningBodyRow } from '../../crawl/registry-schema.ts';
import { cacheRaw, harness } from '../../crawlers/discover.fixtures.ts';
import { writePageIndex } from '../../crawlers/page-index.ts';
import { extractHtmlText } from '../../crawlers/text-html.ts';
import { textKeys, isQuoteGrounded } from '../../extract/grounding.ts';
import {
  bodyFacts,
  bodyOfficeOf,
  readBodyPages,
  type BodyOffice,
  type StoredBodyPage,
} from './bodies.ts';
import {
  schoolBoardOffice,
  txSchoolBoardPageOverrides,
  unoccupiedSchoolBoards,
} from './school-boards.ts';

const today = '2026-12-20';
const unit = jurisdiction('census:990107', {
  state: 'IL',
  kind: 'school_district',
  name: 'Sample School District 123',
  census_active: true,
});
const target = office('il-sample-school-board', {
  title: unit.name + ' Board of Education',
  office_type_id: 'school-board',
  jurisdiction_key: unit.source_key,
  district_key: 'tiger:unsd:1700123',
  seats: 7,
  body_size: 7,
});
const ref = officeRef(target.slug, {
  jurisdiction_kind: 'school_district',
  jurisdiction_key: unit.source_key,
  district_key: target.district_key,
  office_type_id: 'school-board',
  template_key: 'board-of-education',
  seats: 7,
  body_size: 7,
  template_seats: 7,
});
const site = 'https://district.example.org/';
const url = site + 'board-members';
const entry: BodyOffice = { ...bodyOfficeOf(target), schoolBoard: true };
const body: GoverningBodyRow = {
  unit_key: unit.source_key,
  office_type_ids: ['school-board'],
  site,
  name: 'Board of Education',
  platform: 'other',
  pages: [{ url, role: 'members', page_kind: 'roster' }],
  found_via: 'unit_website',
  read_on: today,
  terms: { url: null, read_on: today, decision: 'no_terms_found' },
};
const names = [
  'Avery Sample',
  'Casey Example',
  'Jordan Fixture',
  'Remy Example',
  'Skyler Sample',
  'Lee Fixture',
  'Parker Test',
];
const roles = ['President', 'Vice President', 'Secretary', 'Member', 'Member', 'Member', 'Member'];
const wrap = (text: string) =>
  '<main><h2>Board Members</h2>' + text + '<h3>Contact</h3><p>omit@example.org</p></main>';
const rows = (render: (name: string, role: string) => string) =>
  wrap(names.map((s, i) => render(s, roles[i] ?? '')).join(''));
const page = rows((n, r) => '<p>' + n + '</p><p>' + r + '</p>');
const record: StoredBodyPage = {
  url,
  checkedAt: today + 'T18:00:00.000Z',
  checkedUnit: unit.source_key,
  html: page,
};
function read(
  html = page,
  override: Partial<StoredBodyPage> = {},
  offices: BodyOffice[] = [entry],
  b = body,
  day = today,
) {
  const link = b.pages[0]?.url ?? url;
  return bodyFacts({
    bodies: [b],
    offices,
    pages: new Map([[link, { ...record, url: link, html, ...override }]]),
    today: day,
  }).members;
}

describe('complete school boards on the district site', () => {
  it('keeps the district number on the district, after matching the exact office', () => {
    expect(entry.label).toBe('District 123');
    expect(schoolBoardOffice('IL', ref, target, unit)).toBe(true);
    for (const change of [
      { placeholder: true },
      { seats: 5 },
      { body_size: 5 },
      { title: target.title + ' Position 1' },
      { district_key: 'tiger:elsd:1700123' },
      { jurisdiction_key: 'census:999999' },
    ]) {
      expect(schoolBoardOffice('IL', ref, { ...target, ...change }, unit)).toBe(false);
    }
    expect(schoolBoardOffice('IL', { ...ref, template_key: 'board-president' }, target, unit)).toBe(
      false,
    );
    expect(schoolBoardOffice('IL', ref, target, { ...unit, census_active: false })).toBe(false);
    expect(schoolBoardOffice('MO', ref, target, unit)).toBe(false);
    expect(read(page, {}, [bodyOfficeOf(target)])).toHaveLength(0);
    expect(read(page, {}, [entry, { ...entry, slug: 'il-sample-second' }])).toHaveLength(0);

    // National unnumbered district-wide boards across states and CISA .gov sources.
    for (const [st, fips, seats, templateKey, suffix] of [
      ['CA', '06', 5, 'school-board', 'Governing Board Member'],
      ['NJ', '34', 9, 'board-of-education', 'Board of Education'],
      ['MN', '27', 6, 'school-board', 'School Board'],
      ['WA', '53', 5, 'school-director', 'Director'],
      ['AZ', '04', 3, 'governing-board', 'Governing Board'],
    ] as const) {
      const u = jurisdiction(`census:8800${fips}`, {
        state: st,
        kind: 'school_district',
        name: `Fixture ${st} District`,
        census_active: true,
      });
      const o = office(`${st.toLowerCase()}-fixture-school-board`, {
        title: `${u.name} ${suffix}`,
        office_type_id: 'school-board',
        jurisdiction_key: u.source_key,
        district_key: `tiger:unsd:${fips}00123`,
        seats,
        body_size: seats,
      });
      const r = officeRef(o.slug, {
        jurisdiction_kind: 'school_district',
        jurisdiction_key: u.source_key,
        district_key: o.district_key,
        office_type_id: 'school-board',
        template_key: templateKey,
        seats,
        body_size: seats,
        template_seats: seats,
      });
      expect(schoolBoardOffice(st, r, o, u)).toBe(true);
      expect(schoolBoardOffice(st, { ...r, template_key: 'trustee-area-1' }, o, u)).toBe(false);
      expect(schoolBoardOffice(st, r, { ...o, title: `${u.name} ${suffix} Seat 1` }, u)).toBe(
        false,
      );
    }
    const dotgovHtml = page.replace('<h2>Board Members</h2>', '<h2>Governing Board Members</h2>');
    expect(read(dotgovHtml, {}, [entry], { ...body, found_via: 'dotgov' })).toHaveLength(7);

    // Accepts Member suffix variants and New England /school-committee URL paths while blocking subcommittees.
    const neUnit = jurisdiction('census:880025', {
      state: 'MA',
      kind: 'school_district',
      name: 'Fixture MA Public Schools',
      census_active: true,
    });
    const neOffice = office('ma-fixture-school-committee', {
      title: `${neUnit.name} School Committee Member`,
      office_type_id: 'school-board',
      jurisdiction_key: neUnit.source_key,
      district_key: 'tiger:unsd:2500123',
      seats: 5,
      body_size: 5,
    });
    const neRef = officeRef(neOffice.slug, {
      jurisdiction_kind: 'school_district',
      jurisdiction_key: neUnit.source_key,
      district_key: neOffice.district_key,
      office_type_id: 'school-board',
      template_key: 'school-committee',
      seats: 5,
      body_size: 5,
      template_seats: 5,
    });
    expect(schoolBoardOffice('MA', neRef, neOffice, neUnit)).toBe(true);
    const scUrl = site + 'school-committee';
    const scHtml =
      '<main><h2>School Committee Members</h2>' +
      names
        .slice(0, 5)
        .map((n, i) => `<p>${n}, ${i === 0 ? 'Chair' : i === 1 ? 'Vice Chair' : 'Member'}</p>`)
        .join('') +
      '</main>';
    const scBody: GoverningBodyRow = {
      ...body,
      unit_key: neUnit.source_key,
      name: 'School Committee',
      pages: [{ url: scUrl, role: 'members', page_kind: 'roster' }],
    };
    const scEntry: BodyOffice = { ...bodyOfficeOf(neOffice), schoolBoard: true };
    expect(
      read(scHtml, { checkedUnit: neUnit.source_key, url: scUrl }, [scEntry], scBody),
    ).toHaveLength(5);
    const financeUrl = site + 'finance-committee';
    expect(
      read(scHtml, { checkedUnit: neUnit.source_key, url: financeUrl }, [scEntry], {
        ...scBody,
        pages: [{ url: financeUrl, role: 'members', page_kind: 'roster' }],
      }),
    ).toHaveLength(0);
  });
  it('reads standalone, inline and mixed titled and untitled names with grounded proof', () => {
    for (const html of [
      page,
      rows((n, r) => '<p>' + n + ', ' + r + '</p>'),
      rows((n, r) => '<p>' + n + ' (' + r + ')</p>'),
      rows((n, r) => '<p>' + r + ': ' + n + '</p>'),
      rows((n, r) => '<p>' + r + '</p><p>' + n + '</p>'),
      rows((n, r) => '<p>' + n + (r === 'Member' ? '' : ', ' + r) + '</p>'),
    ]) {
      const members = read(html);
      expect(members).toHaveLength(7);
      const keys = textKeys(extractHtmlText(html));
      for (const member of members) {
        expect(member).toMatchObject({
          office_key: target.slug,
          family: 'school_board',
          seat_label: null,
          since: null,
          term_end: null,
          member_page: null,
          source_url: url,
        });
        expect(member.quote).toContain('Board Members');
        expect(isQuoteGrounded(member.quote, keys)).toBe(true);
        expect(JSON.stringify(member)).not.toContain('omit');
      }
    }
  });
  it('retains term precision on each row without guessing starts', () => {
    const html = rows((n, r) => '<p>' + n + ', ' + r + '</p><p>Term Ends: April 2027</p>');
    expect(read(html).map((m) => m.term_end)).toEqual(Array(7).fill('2027-04'));
    const table =
      '<main><table><tr><th>Board Member</th><th>Term Expires</th></tr>' +
      names
        .map((n, i) => '<tr><td>' + n + ', ' + (roles[i] ?? '') + '</td><td>2028</td></tr>')
        .join('') +
      '</table></main>';
    expect(read(table).map((m) => m.term_end)).toEqual(Array(7).fill('2028'));
    expect(read(table.replace('2028', '2026'))).toHaveLength(0);
    const previous = read(table, {}, [{ ...entry, label: null }]);
    expect(previous).toHaveLength(7);
    expect(previous.every((m) => m.family === 'table')).toBe(true);
    expect(read(table.replace('Avery Sample', '<a href="/member">Avery Sample</a>'))).toHaveLength(
      0,
    );
    for (const v of [
      'April 2025',
      '2026',
      'December 20, 2026',
      'February 30, 2027',
      '2038',
      'unknown',
    ])
      expect(read(html.replace('April 2027', v))).toHaveLength(0);
    expect(read(html.replace('<p>Term Ends: April 2027</p>', ''))).toHaveLength(0);
  });
  it('rejects extra, ambiguous, hidden, conflicting, outdated or incomplete lists', () => {
    for (const html of [
      page.replace('Remy Example', 'Remy Example, Position 3'),
      page.replace('Casey Example', 'Avery R. Sample'),
      page.replace('Vice President', 'President'),
      page.replace('Board Members', 'Board of Education'),
      page.replace('Board Members', 'Former Board Members'),
      page.replace('Board Members', '2025 Board Members'),
      page.replace('Secretary', 'Superintendent'),
      page.replace('Secretary', 'Student Member'),
      page.replace('Parker Test', 'Parker Test (Vice President'),
      page.replace('Parker Test', 'Parker Test omit@example.org'),
      page.replace('Parker Test', 'Parker Test – Ward 1'),
      page.replace('Parker Test', 'Vacant'),
      page.replace('<p>Parker Test</p><p>Member</p>', ''),
      page.replace('<p>Parker Test</p><p>Member</p>', '<p>Parker Test, Member</p>'),
      page.replace('<h3>Contact', '<p>Sam Fixture</p><h3>Contact'),
      page.replace('<p>Lee Fixture', '<p hidden>Lee Fixture'),
      page.replace('<p>Lee Fixture', '<p style="display: none">Lee Fixture'),
      page.replace('<p>Lee Fixture', '<p aria-hidden="true">Lee Fixture'),
      '<title>Parent Teacher Association PTA</title>' + page,
      '<h1>Previous members</h1>' + page,
    ])
      expect(read(html)).toHaveLength(0);
  });
  it('requires an exact binding, a recent successful check and a reviewed period', () => {
    for (const extra of [
      { checkedAt: '2026-12-12T00:00:00.000Z' },
      { checkedAt: '2026-12-21T00:00:00.000Z' },
      { url: site },
      { checkedUnit: 'census:990000' },
    ])
      expect(read(page, extra)).toHaveLength(0);
    expect(read(page, {}, [entry], { ...body, site: 'https://other.example.org/' })).toHaveLength(
      0,
    );
    expect(
      read(page, {}, [entry], {
        ...body,
        pages: [{ url: site + 'archive', role: 'members', page_kind: 'roster' }],
      }),
    ).toHaveLength(0);
    expect(
      read(page, { checkedAt: '2027-04-01T00:00:00.000Z' }, [entry], body, '2027-04-01'),
    ).toHaveLength(0);
  });
  it('requires a successful same-unit page index result even if bytes were retained', async () => {
    const { ctx, bucket } = harness({}, new Date(record.checkedAt));
    const sha = await cacheRaw(bucket, page, 'html');
    for (const status of [200, 304, 403, 404]) {
      await writePageIndex(bucket, 'IL', [
        {
          url,
          host: new URL(url).hostname,
          jurisdiction_key: unit.source_key,
          kind: 'html',
          status,
          etag: null,
          last_modified: null,
          raw_sha256: sha,
          text_sha256: null,
          fetched_at: record.checkedAt,
          checked_at: record.checkedAt,
          selected: true,
          reason: 'body_code:members',
        },
      ]);
      const pages = await readBodyPages(ctx, 'IL', [body]);
      const found = bodyFacts({ today, bodies: [body], offices: [entry], pages });
      expect(found.members).toHaveLength(status < 400 ? 7 : 0);
    }
  });
  it('holds conflicting pages and keeps one copy of matching evidence', () => {
    const pair = (html: string) =>
      bodyFacts({
        today,
        bodies: [
          { ...body, pages: [...body.pages, { url: site, role: 'home', page_kind: 'site' }] },
        ],
        offices: [entry],
        pages: new Map([
          [url, record],
          [site, { ...record, url: site, html }],
        ]),
      }).members;
    expect(pair(page)).toHaveLength(7);
    expect(pair(page.replace('Parker Test', 'Alex Sample'))).toHaveLength(0);
  });
  it('supplements only an empty board with no conflicting assignments or stated vacancy', () => {
    const members = read(),
      office_key = target.slug;
    const seats = new Map([[office_key, 7]]);
    expect(
      unoccupiedSchoolBoards(members, seats, [{ office_key, until: '2026-01-01' }], [], []),
    ).toHaveLength(7);
    expect(
      unoccupiedSchoolBoards(members, seats, [{ office_key, until: null }], [], []),
    ).toHaveLength(0);
    expect(unoccupiedSchoolBoards(members, seats, [], [{ office_key }], [])).toHaveLength(0);
    expect(
      unoccupiedSchoolBoards(members, seats, [], [], [{ officeKey: office_key }]),
    ).toHaveLength(0);
    expect(unoccupiedSchoolBoards([...members, ...members], seats, [], [], [])).toHaveLength(0);
    expect(unoccupiedSchoolBoards(members.slice(1), seats, [], [], [])).toHaveLength(0);
  });
});

describe('individually labelled school board cards', () => {
  const cards = names.map((name, i) => {
    const n = i === 3 ? 'Dr. ' + name : name;
    return (
      '<p>' +
      n +
      '</p><p>Board ' +
      (i === 0 ? 'President' : i === 1 ? 'Vice President' : 'Member') +
      '</p><p><a href="mailto:omit@example.org">Email ' +
      n +
      '</a></p>'
    );
  });
  const html = '<main><p>Welcome to our school board</p>' + cards.join('') + '</main>';
  it('requires direct title evidence for each seat and discards link text and destinations', () => {
    const members = read(html);
    const keys = textKeys(extractHtmlText(html));
    expect(members.map((r) => r.name).sort()).toEqual([...names].sort());
    for (const row of members) {
      expect(row.quote).toContain(row.name + ' Board ');
      expect(isQuoteGrounded(row.quote, keys)).toBe(true);
      expect(JSON.stringify(row)).not.toMatch(/email|omit|@/i);
      expect(row.member_page).toBeNull();
    }
    expect(read(html.replaceAll(/<p><a [^>]+>[^<]+<\/a><\/p>/g, ''))).toHaveLength(7);
  });
  it('does not infer membership across unrelated headings, seat labels, dates or mixed profiles', () => {
    for (const bad of [
      html.replace('Board President', 'President'),
      html.replace('Board Member', 'Board Secretary'),
      html.replace('Board Member', 'Board Member Area 1'),
      html.replace('Board Member', 'Board Vice President'),
      html.replace('Board Member', 'Student Board Member'),
      html.replace('Email Avery Sample', 'Email Casey Example'),
      html.replace('Email Avery Sample', 'Former Member'),
      html.replace('Avery Sample', 'Lee Fixture'),
      html.replace('Avery Sample', '2024 Board Member'),
      html.replace('Welcome to our school board', 'Historical Members'),
      html.replace('Welcome to our school board', '2023'),
      html.replace('Welcome to our school board', 'Foundation'),
      html.replace('Welcome to our school board', 'Governing body'),
      html.replace('<p>Casey Example', '<p hidden>Casey Example'),
      html.replace('</main>', '<p>Alta Example</p><p>Board Member</p></main>'),
      html.replace('</main>', '<p>Term ends 2025</p></main>'),
      html.replace('</main>', '<p>Vacant</p></main>'),
      html.replace(cards[1] ?? '', ''),
      html + html,
    ])
      expect(read(bad), bad).toHaveLength(0);
  });
});

describe('Texas school board page override over short or ended TEA lists', () => {
  const txOfficeKey = 'tx-sample-isd-school-board';
  const txMembers = names.map((full, idx) => {
    const [first = '', last = ''] = full.split(' ');
    return {
      office_key: txOfficeKey,
      unit_key: 'census:900901',
      family: 'school_board' as const,
      name: full,
      first_name: first,
      middle_name: null,
      last_name: last,
      suffix: null,
      nickname: null,
      seat_label: null,
      role: 'member' as const,
      title: idx === 0 ? 'Board President' : 'Board Member',
      since: null,
      term_end: null,
      member_page: null,
      source_url: 'https://sample-isd.example.org/board',
      quote: `${full} Board Member`,
      term_quote: null,
      checked_at: '2026-12-29T00:00:00.000Z',
    };
  });
  const seats = new Map([[txOfficeKey, 7]]);
  const unitNameByOffice = new Map([[txOfficeKey, 'Sample Independent School District']]);

  it('accepts a full Texas board page when the TEA list is short and at least 2 known trustees match', () => {
    const shortTea = txMembers.slice(0, 4).map((m) => ({
      officeKey: txOfficeKey,
      directory: 'tx-tea-school-boards',
      name: m.name,
      first: m.first_name,
      last: m.last_name,
      termEnd: '2028-05-01',
    }));

    const res = txSchoolBoardPageOverrides({
      state: 'TX',
      today: '2026-12-29',
      rows: txMembers,
      seats,
      existing: [],
      vacancies: [],
      holdings: shortTea,
      unitNameByOffice,
    });
    expect(res.replacedOfficeKeys.has(txOfficeKey)).toBe(true);
    expect(res.overrideMembers).toHaveLength(7);
  });

  it('accepts a full Texas board page when the TEA list has ended terms and at least 2 known trustees match', () => {
    const endedTea = txMembers.map((m) => ({
      officeKey: txOfficeKey,
      directory: 'tx-tea-school-boards',
      name: m.name,
      first: m.first_name,
      last: m.last_name,
      termEnd: '2026-05-01',
    }));

    const res = txSchoolBoardPageOverrides({
      state: 'TX',
      today: '2026-12-29',
      rows: txMembers,
      seats,
      existing: [],
      vacancies: [],
      holdings: endedTea,
      unitNameByOffice,
    });
    expect(res.replacedOfficeKeys.has(txOfficeKey)).toBe(true);
    expect(res.overrideMembers).toHaveLength(7);
  });

  it('rejects override when fewer than 2 trustees match, when TEA is full and current, or on the 3 military boards', () => {
    const firstTrustee = txMembers[0];
    if (firstTrustee === undefined) throw new Error('missing fixture member');
    // Only 1 known trustee matches.
    const oneMatch = [
      {
        officeKey: txOfficeKey,
        directory: 'tx-tea-school-boards',
        name: firstTrustee.name,
        first: firstTrustee.first_name,
        last: firstTrustee.last_name,
        termEnd: '2028-05-01',
      },
      {
        officeKey: txOfficeKey,
        directory: 'tx-tea-school-boards',
        name: 'Different Trustee',
        first: 'Different',
        last: 'Trustee',
        termEnd: '2028-05-01',
      },
    ];
    expect(
      txSchoolBoardPageOverrides({
        state: 'TX',
        today: '2026-12-29',
        rows: txMembers,
        seats,
        existing: [],
        vacancies: [],
        holdings: oneMatch,
        unitNameByOffice,
      }).overrideMembers,
    ).toHaveLength(0);

    // Full and current TEA list is kept.
    const fullCurrentTea = txMembers.map((m) => ({
      officeKey: txOfficeKey,
      directory: 'tx-tea-school-boards',
      name: m.name,
      first: m.first_name,
      last: m.last_name,
      termEnd: '2028-05-01',
    }));
    expect(
      txSchoolBoardPageOverrides({
        state: 'TX',
        today: '2026-12-29',
        rows: txMembers,
        seats,
        existing: [],
        vacancies: [],
        holdings: fullCurrentTea,
        unitNameByOffice,
      }).overrideMembers,
    ).toHaveLength(0);

    // All three military school boards are strictly excluded.
    const shortTea = txMembers.slice(0, 3).map((m) => ({
      officeKey: txOfficeKey,
      directory: 'tx-tea-school-boards',
      name: m.name,
      first: m.first_name,
      last: m.last_name,
      termEnd: '2028-05-01',
    }));
    for (const militaryName of [
      'Randolph Field Independent School District',
      'Lackland Independent School District',
      'Fort Sam Houston Independent School District',
    ]) {
      expect(
        txSchoolBoardPageOverrides({
          state: 'TX',
          today: '2026-12-29',
          rows: txMembers,
          seats,
          existing: [],
          vacancies: [],
          holdings: shortTea,
          unitNameByOffice: new Map([[txOfficeKey, militaryName]]),
        }).overrideMembers,
        militaryName,
      ).toHaveLength(0);
    }
  });
});
