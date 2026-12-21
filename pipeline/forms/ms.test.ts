import { BFormSchema } from '@citizenrun/shared';
import { expect, it } from 'vitest';
import { jurisdiction, office } from '../bundle/testing/rows.ts';
import { loadFormsLibrary } from '../stages/s12-forms.ts';
import { entryRows } from './collect.ts';
import { distributableForms } from './publication.ts';

const county = jurisdiction('census:000001', {
  state: 'MS',
  name: 'Example County',
  kind: 'county',
});
const clerk = office('ms-example-county-circuit-clerk', {
  title: 'Example County Circuit Clerk',
  office_type_id: 'county-row-other',
  jurisdiction_key: county.source_key,
  district_key: 'tiger:county:28001',
  placeholder: false,
});
const commissioner = office('ms-example-county-election-commissioner-district-1', {
  ...clerk,
  slug: 'ms-example-county-election-commissioner-district-1',
  source_key: 'ms-example-county-election-commissioner-district-1',
  title: 'Example County Election Commissioner, District 1',
  office_type_id: 'county-clerk',
});
const inventory = { offices: [clerk, commissioner], jurisdictions: [county] };

async function registered() {
  const { entries } = await loadFormsLibrary('MS');
  const hash = 'a'.repeat(64);
  const forms = entries.flatMap((entry) =>
    entryRows('MS', entry).map((row) =>
      BFormSchema.parse({
        source_key: row.sourceKey,
        state: 'MS',
        office_type_id: row.officeTypeId,
        jurisdiction_key: entry.jurisdiction_key,
        kind: entry.kind,
        ballot_line: row.ballotLine,
        title: entry.title,
        source_url: row.sourceUrl,
        asset: '../../assets/forms/' + hash + '.pdf',
        sha256: hash,
        field_map: null,
        status: 'link_only',
        check_by_hand: true,
        checked_at: '2026-12-21T00:01:00.000Z',
      }),
    ),
  );
  return { forms, entries };
}

it('keeps party statements, independent petitions and the common commissioner filing distinct', async () => {
  const { forms, entries } = await registered();
  const current = distributableForms(forms, inventory, entries);
  expect(current).toEqual(forms);
  expect(new Set(current.map((r) => r.source_key)).size).toBe(current.length);
  expect(current.some((r) => r.office_type_id === 'statewide-executive-other')).toBe(false);
  const partyEntries = entries.filter((entry) => entry.id.endsWith('-party'));
  expect(partyEntries).toHaveLength(9);
  for (const entry of partyEntries) {
    expect(entry.ballot_line).toEqual(['party:democratic', 'party:republican']);
  }
  for (const [type, code] of [
    ['county-row-other', 'CO'],
    ['sheriff', 'CO'],
    ['county-commission', 'CD'],
    ['governor', 'SO'],
    ['state-house', 'SDO'],
  ] as const) {
    const scoped = current.filter((r) => r.office_type_id === type);
    expect(scoped.map((r) => [r.kind, r.ballot_line])).toEqual([
      ['declaration', 'party:democratic'],
      ['declaration', 'party:republican'],
      ['declaration', 'independent'],
      ['petition', 'independent'],
    ]);
    for (const row of scoped) expect(row.source_url).toContain('/' + code + '%20');
  }
  const common = current.filter((r) => r.office_type_id === 'county-clerk');
  expect(common.map((r) => [r.kind, r.ballot_line])).toEqual([
    ['declaration', null],
    ['petition', null],
  ]);
  for (const row of common) expect(row.source_url).toContain('/CD%20');
});

it('holds a whole type on ambiguous or unmatched scope, without removing separate county districts', async () => {
  const { forms, entries } = await registered();
  const selected = forms.filter(
    (r) => r.office_type_id === 'county-row-other' || r.office_type_id === 'county-clerk',
  );
  const allowed = selected.filter((r) => r.office_type_id === 'county-clerk');
  for (const extra of [
    { title: 'Example County Constable', slug: 'ms-example-county-constable' },
    { title: 'Another County Coroner' },
    { slug: 'ms-example-county-coroner' },
    { placeholder: true },
    { district_key: 'tiger:county:01001' },
    { jurisdiction_key: 'missing' },
  ]) {
    const offices = [...inventory.offices, { ...clerk, ...extra }];
    expect(distributableForms(selected, { ...inventory, offices }, entries)).toEqual(allowed);
  }
  expect(
    distributableForms(
      selected,
      { ...inventory, jurisdictions: [{ ...county, state: 'LA' }] },
      entries,
    ),
  ).toEqual([]);
  expect(distributableForms(selected, undefined, entries)).toEqual([]);
  expect(distributableForms(selected, inventory, [])).toEqual([]);
  const [party] = selected;
  if (!party) throw Error('expected a county declaration');
  expect(
    distributableForms(
      [
        { ...party, ballot_line: null },
        { ...party, source_key: 'old-key' },
        { ...party, office_type_id: 'statewide-executive-other' },
        { ...party, source_url: 'https://example.test/CD.pdf' },
        { ...party, jurisdiction_key: 'census:000001' },
      ],
      inventory,
      entries,
    ),
  ).toEqual([]);
});
