import { describe, expect, it } from 'vitest';
import type { BJurisdiction } from '@citizenrun/shared';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import type { OfficeRefRow } from '../../stages/shared/office-ref.ts';
import { carrollPartySeats } from '../../stages/local/md-carroll-party.ts';
import { MD_CARROLL_PARTY, parseCarrollParty } from './md-carroll-party.ts';

function sampleHtml(members: readonly string[], extra = ''): string {
  const blocks = members
    .map(
      (label) =>
        `<div class="paragraph" style="text-align:center;"><strong>${label}<br />&#8203;</strong><a href="mailto:test@example.org">Email&nbsp;</a></div>`,
    )
    .join('');
  return `<!doctype html><html><head><title>Carroll County Republican Central Committee Members</title></head><body>
    <h2>Carroll County Republican Central Committee Members<br />2026 - 2030 Term</h2>
    ${blocks}
    <div class="paragraph">Carroll County Republican Central Committee<br />Jordan Taylor, Treasurer</div>
    ${extra}
  </body></html>`;
}

describe('Carroll County Maryland Republican Central Committee parser and placement', () => {
  it('parses elected members, strips officer titles, drops non-member officers and email links, and places seats', () => {
    const html = sampleHtml([
      'Alex Mercer',
      'Jordan Rivera, Chair',
      'Taylor Quinn, Vice Chair',
      'Casey Parker, Secretary',
      'Morgan Ellis, Non-Member Treasurer',
    ]);
    const read = parseCarrollParty(html, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows.map((r) => r.holder?.full)).toEqual([
      'Alex Mercer',
      'Jordan Rivera',
      'Taylor Quinn',
      'Casey Parker',
    ]);
    for (const row of read.rows) {
      expect(row.quote).not.toContain('Email');
      expect(row.quote).not.toContain('@');
    }

    const holders: DirectoryHolder[] = read.rows.flatMap((r) =>
      r.holder
        ? [
            {
              directory: r.directory,
              unit_name: r.unit.name,
              unit_kind: null,
              office_title: r.officeTitle,
              body_name: null,
              seat: null,
              name: r.holder.full,
              first: r.holder.first,
              middle: r.holder.middle,
              last: r.holder.last,
              suffix: r.holder.suffix,
              role: null,
              term_start: null,
              term_end: null,
              term_years: null,
              body_size: null,
              meeting_schedule: null,
              unit_site: null,
              body_page: null,
              source_url: r.sourceUrl,
              quote: r.quote,
              read_on: '2026-12-22',
            },
          ]
        : [],
    );

    const units: BJurisdiction[] = [
      {
        source_key: 'party:MD:24013:republican',
        kind: 'party',
        name: 'Carroll County Republican Party',
        state: 'MD',
        census_id: null,
        parent_key: null,
        population: null,
        website: null,
        timezone: null,
        budget_cents: null,
        budget_year: null,
        census_active: null,
        label_lng: null,
        label_lat: null,
        field_meta: {},
      },
    ];
    const refs: OfficeRefRow[] = [
      {
        slug: 'md-carroll-gop-cc',
        jurisdiction_key: 'party:MD:24013:republican',
        jurisdiction_kind: 'party',
        county_geoid: '24013',
        district_key: 'county_approx:party:MD:24013:republican',
        origin: 's04-expand',
        office_type_id: 'party-committee',
        template_key: 'carroll-republican-central-committee',
        seats: 9,
        template_seats: 9,
        stagger: [],
        stagger_group: null,
        body_size: null,
        term_years: 4,
        pay_annual_cents: null,
        pay_range: null,
        population: null,
        identity: 'party:MD:24013:republican|carroll-republican-central-committee',
        schedule: 'md_party_central_committee',
        track_set: 'md_party_central_committee',
        partisan: true,
        party: 'republican',
        party_selection: 'primary_ballot',
      },
    ];
    const records = new Map([
      [
        'md-carroll-gop-cc',
        {
          title: 'Carroll County Republican Party Central Committee Member',
          placeholder: false,
          partisan: true,
          district_key: 'county_approx:party:MD:24013:republican',
        },
      ],
    ]);

    const placed = carrollPartySeats({ today: '2026-12-22', rows: holders, units, refs, records });
    expect(placed.size).toBe(4);
    for (const target of placed.values()) {
      expect(target).toEqual({
        unit: 'party:MD:24013:republican',
        slug: 'md-carroll-gop-cc',
        party: 'republican',
      });
    }
  });

  it('refuses pages with terms links and rejects over-capacity rosters', () => {
    expect(
      parseCarrollParty(
        sampleHtml(['Alex Mercer'], '<a href="/terms">Terms of Use</a>'),
        '2026-12-22',
      ).kind,
    ).toBe('refused');

    const ten = Array.from({ length: 10 }, (_, i) => `Sam Member${String.fromCharCode(65 + i)}`);
    expect(parseCarrollParty(sampleHtml(ten), '2026-12-22').kind).toBe('format');
    expect(MD_CARROLL_PARTY.key).toBe('md-carroll-republican-central-committee');
  });
});
