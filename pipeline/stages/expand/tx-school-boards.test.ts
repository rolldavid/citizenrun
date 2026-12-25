import { join } from 'node:path';
import { txRules } from '@citizenrun/rules/states/tx';
import { it, expect } from 'vitest';
import { groundedOutput } from '../../__fixtures__/s04/zz-template-output.ts';
import { assignSlugs } from '../../lib/slug.ts';
import { loadStatutePayFile } from '../../pay/data-files.ts';
import { texasBoards } from '../../sources/tx-school-boards.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { officeContests } from '../shared/contests.ts';
import { loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { unitOffices, placeholderOffice, type OfficeContext } from './offices.ts';
import { currentStatuteRows } from './pay.ts';
import type { ExpandUnit } from './units.ts';

it('enriches only the proven district-wide Texas boards in place and leaves uncertain splits unknown', async () => {
  const { template } = await fragmentTemplateForTest(
    join(repoRoot(), 'data/templates/tx/schools.yaml'),
  );
  const ctx: OfficeContext = {
    state: 'TX',
    out: { ...groundedOutput(template), state: 'TX' },
    today: '2026-12-20',
    now: new Date('2026-12-20T00:00:00.000Z'),
    newestRetrievedOn: null,
    rules: txRules,
    relevanceDefaults: await loadRelevanceDefaults(repoRoot()),
    districtKeys: new Set(),
    unionPopulations: new Map(),
    pay: {
      register: [],
      statute: currentStatuteRows([], await loadStatutePayFile('TX'), 'TX').rows,
    },
  };
  for (const s of texasBoards) {
    const unit: ExpandUnit = {
      key: s.pid,
      kind: 'school_district',
      name: s.name + ' Independent School District',
      population: null,
      censusActive: true,
      timezone: 'America/Chicago',
      unitTypeCode: null,
      functionName: null,
      schoolLevel: '03 - ELEMENTARY AND SECONDARY',
      countyGeoid: s.fips,
      placeGeoid: null,
      ownDistrictKey: s.tiger,
      exactViaKeys: [s.tiger],
    };
    const old = placeholderOffice(unit);
    const next = unitOffices(unit, template, ctx);
    expect(next.drafts).toHaveLength(1);
    const draft = next.drafts[0];
    if (!draft) throw Error('no board');
    expect(draft.identity).toBe(old.identity);
    const slug = 'tx-' + s.name.toLowerCase() + '-independent-school-district';
    expect(
      assignSlugs(new Map([[old.identity, slug]]), [
        { identity: draft.identity, base: slug + '-board-of-trustees' },
      ]).assigned.get(draft.identity),
    ).toBe(slug);
    expect(draft.office).toMatchObject({
      placeholder: false,
      office_type_id: 'school-board',
      seats: 7,
      body_size: 7,
      term_years: 3,
      pay_kind: 'none',
      pay_amount_cents: 0,
      field_meta: { seats: { source_url: s.source } },
    });
    expect(draft.ref).toMatchObject({
      template_key: s.key,
      schedule: 'tx_uniform_may',
      track_set: 'tx_local',
      template_seats: 7,
      elected_in_part: true,
    });
    const dates = officeContests({ ...draft.ref, slug }, 'TX', txRules, ctx.today);
    expect(dates.contests.find((c) => c.date === '2027-05-01')).toMatchObject({ seatsUp: null });
    for (const change of [
      { key: 'census:900000' },
      { name: 'Other Independent School District' },
      { countyGeoid: '48999' },
      { ownDistrictKey: 'tiger:unsd:4899999' },
      { schoolLevel: '04 - POST-SECONDARY' },
    ]) {
      const other = unitOffices({ ...unit, ...change }, template, ctx);
      expect(other.drafts.some((d) => d.ref.template_key === s.key)).toBe(false);
      expect(
        other.drafts.every((d) => d.office.placeholder || d.office.seats_known === false),
      ).toBe(true);
    }
  }
});
