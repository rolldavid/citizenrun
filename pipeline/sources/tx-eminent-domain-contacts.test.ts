import { describe, expect, it } from 'vitest';
import { filterContactPoints } from '../contacts/filter.ts';
import type { ContactFilterEdition } from '../contacts/filter.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import {
  TX_EMINENT_DOMAIN_SELECT_FIELDS,
  fetchTxEminentDomain,
  matchTxEminentDomainContacts,
  parseTxEminentDomainPage,
  txEminentDomainPageUrl,
} from './tx-eminent-domain-contacts.ts';
import type { TxCensusUnit } from './tx-eminent-domain-contacts.ts';

const CHECKED_AT = '2026-12-25';

function makeMaskedTxPayload() {
  return JSON.stringify([
    // Older 2024 filing for Travis County MUD 10 — should be superseded by 2026 filing.
    {
      entity_id: 'TX-100',
      entity_name: 'Travis County MUD No. 10',
      entity_type: 'Municipal Utility District',
      entity_phone: '512-555-2000',
      entity_website: 'https://travismud10.org/',
      county: 'Travis',
      zip: '78746',
      report_year: '2024',
      status: 'Active',
      contact_name: 'Private Person',
      contact_email: 'person@gmail.com',
    },
    {
      entity_id: 'TX-100',
      entity_name: 'Travis County MUD No. 10',
      entity_type: 'Municipal Utility District',
      entity_phone: '512-555-2001',
      entity_website: 'https://travismud10.org/',
      county: 'Travis',
      zip: '78746',
      report_year: '2026',
      status: 'Active',
      contact_name: 'Private Person',
    },
    {
      entity_id: 'TX-101',
      entity_name: 'Bastrop County ESD No. 2',
      entity_type: 'Emergency Services District',
      entity_phone: '(512) 555-2002',
      entity_website: 'https://districtdirectory.org/bastrop-esd2',
      county: 'Bastrop',
      zip: '78602',
      report_year: '2026',
      status: 'Active',
    },
    // Inactive entity — must be dropped at parse.
    {
      entity_id: 'TX-102',
      entity_name: 'Dissolved Water District',
      entity_type: 'Water District',
      entity_phone: '512-555-2003',
      county: 'Travis',
      report_year: '2025',
      status: 'Inactive',
    },
    // Four districts sharing one management firm phone (713-555-2900) — must be proof-only.
    ...['1', '2', '3', '4'].map((num) => ({
      entity_id: `TX-MGR-${num}`,
      entity_name: `Harris County MUD No. ${num}`,
      entity_type: 'Municipal Utility District',
      entity_phone: '713-555-2900',
      entity_website: 'N/A',
      county: 'Harris',
      report_year: '2026',
      status: 'Active',
    })),
    // Withheld judicial/prosecutor entity — must be refused.
    {
      entity_id: 'TX-103',
      entity_name: 'Travis County District Attorney',
      entity_type: 'Prosecutor',
      entity_phone: '512-555-2009',
      county: 'Travis',
      report_year: '2026',
      status: 'Active',
    },
  ]);
}

const TX_UNITS: readonly TxCensusUnit[] = [
  {
    pid6: '445001',
    unit_name: 'Travis County Municipal Utility District 10',
    kind: 'special_district',
    state: 'TX',
    county_name: 'Travis County',
    zip: '78746',
    website: null,
  },
  {
    pid6: '445002',
    unit_name: 'Bastrop County Emergency Services District 2',
    kind: 'special_district',
    state: 'TX',
    county_name: 'Bastrop County',
    zip: '78602',
    website: null,
  },
  ...['1', '2', '3', '4'].map((num) => ({
    pid6: `44510${num}`,
    unit_name: `Harris County Municipal Utility District ${num}`,
    kind: 'special_district',
    state: 'TX',
    county_name: 'Harris County',
    website: null,
  })),
  {
    pid6: '445999',
    unit_name: 'Travis County District Attorney',
    kind: 'special_district',
    state: 'TX',
    county_name: 'Travis County',
    website: null,
  },
];

describe('tx-eminent-domain-contacts', () => {
  it('requests strictly entity-level fields in $select and never contact-person columns', () => {
    const url = txEminentDomainPageUrl(0);
    const select = (new URL(url).searchParams.get('$select') ?? '').split(',');
    expect(select).toEqual([...TX_EMINENT_DOMAIN_SELECT_FIELDS]);
    for (const col of select) {
      expect(col).not.toMatch(/contact|person|email|first|last/i);
    }
  });

  it('deduplicates newest report year, holds shared manager phones, refuses management portals & withheld roles, and passes live contactPointSet', () => {
    const parsed = parseTxEminentDomainPage(makeMaskedTxPayload());
    expect(JSON.stringify(parsed.rows)).not.toContain('Private Person');
    expect(parsed.rows.some((r) => r.entity_name.includes('Dissolved'))).toBe(false);

    const result = matchTxEminentDomainContacts(parsed.rows, TX_UNITS, { checkedAt: CHECKED_AT });

    // Travis MUD 10 kept 2026 phone (512-555-2001) + unique website candidate.
    const travisPhone = result.contacts.find((c) => c.owner_key === 'census:445001');
    expect(travisPhone?.value).toBe('(512) 555-2001');
    expect(travisPhone?.label).toBe('water district');
    expect(result.websiteCandidates).toEqual([
      {
        owner_key: 'census:445001',
        url: 'https://travismud10.org/',
        source_id: 'tx-eminent-domain',
      },
    ]);

    // Bastrop ESD 2 kept phone with fire district label; districtdirectory.org website was dropped.
    const bastropPhone = result.contacts.find((c) => c.owner_key === 'census:445002');
    expect(bastropPhone?.value).toBe('(512) 555-2002');
    expect(bastropPhone?.label).toBe('fire district');

    // All 4 Harris MUDs sharing 713-555-2900 were held as proof-only (not emitted in contacts).
    expect(result.refusedByReason['shared_manager_phone']).toBe(4);
    expect(result.contacts.some((c) => c.value === '(713) 555-2900')).toBe(false);
    expect(
      result.phoneObservations.filter(
        (obs) => obs.raw_phone === '7135552900' && obs.publish_alone === false,
      ),
    ).toHaveLength(4);

    // Withheld prosecutor refused.
    expect(result.refusedByReason['office_withheld']).toBe(1);

    // Live @citizenrun/shared contactPointSet verification: 0 refusals!
    const edition: ContactFilterEdition = {
      today: CHECKED_AT,
      jurisdictions: TX_UNITS.map((u) => ({
        source_key: `census:${u.pid6}`,
        name: u.unit_name,
        kind: 'special_district',
        state: 'TX',
        parent_key: null,
        website: u.website ?? null,
      })),
      offices: [],
      people: [],
      officeholders: [],
      results: [],
      electorContests: [],
    };
    const filtered = filterContactPoints(result.contacts, edition);
    expect(filtered.refusedByReason).toEqual({});
    expect(filtered.refusedCount).toBe(0);
    expect(filtered.kept).toHaveLength(result.contacts.length);
  });

  it('retains last-good snapshot when upstream returns 500 or triggers row-count alarm', async () => {
    let broken = false;
    const { ctx } = scriptedRun(() => {
      if (broken) return { kind: 'error', status: 500, reason: 'http_status' };
      return {
        kind: 'body',
        contentType: 'application/json',
        etag: '"tx-1"',
        body: makeMaskedTxPayload(),
      };
    }, new Date('2026-12-25T12:00:00Z'));

    const first = await fetchTxEminentDomain(ctx, { pageSize: 50, minRows: 5 });
    expect(first.status).toBe('updated');
    expect(first.rows.length).toBeGreaterThanOrEqual(5);

    broken = true;
    const second = await fetchTxEminentDomain(ctx, { pageSize: 50, minRows: 5 });
    expect(second.status).toBe('retained_on_error');
    expect(second.rows).toHaveLength(first.rows.length);
  });
});
