import { describe, expect, it } from 'vitest';
import { loadFormsLibrary } from '../stages/s12-forms.ts';
import { entryRows } from './collect.ts';

const parties = ['party:democratic', 'party:republican'];

async function registry(state: string) {
  const { entries, maps } = await loadFormsLibrary(state);
  const rows = entries.flatMap((e) => entryRows(state, e).map((r) => ({ ...r, id: e.id })));
  expect(new Set(rows.map((r) => r.sourceKey)).size).toBe(rows.length);
  function matches(type: string, line: string | null) {
    return rows
      .filter(
        (r) =>
          (!r.officeTypeId || r.officeTypeId === type) && (!r.ballotLine || r.ballotLine === line),
      )
      .map((r) => r.id);
  }
  return { entries, maps, rows, matches };
}

describe('party primary paperwork', () => {
  it.each([
    ['KS', 3, 40],
    ['IA', 1, 30],
    ['TX', 6, 74],
  ] as const)(
    'serves %s primary blanks once per eligible party and office',
    async (state, blanks, n) => {
      const { entries, maps, rows, matches } = await registry(state);
      const primary = entries.filter(
        (e) => e.id.includes('primary') || e.id === 'tx-application-precinct-county-chair',
      );
      expect(primary).toHaveLength(blanks);
      expect(rows.filter((r) => primary.some((e) => e.id === r.id))).toHaveLength(n);
      for (const e of primary) {
        expect(e.ballot_line).toEqual(parties);
        expect(rows.filter((r) => r.id === e.id).every((r) => r.sourceUrl === e.source_url)).toBe(
          true,
        );
        if (e.field_map) expect(maps.get(e.id)?.form_id).toBe(e.id);
        for (const type of e.office_types ?? []) {
          for (const party of parties)
            expect(matches(type, party).filter((id) => id === e.id)).toHaveLength(1);
          for (const other of [null, 'independent', 'write_in', 'party:other'])
            expect(matches(type, other)).not.toContain(e.id);
        }
      }
    },
  );

  it('preserves Kansas committee declarations on the office and both independent petitions', async () => {
    const { matches } = await registry('KS');
    expect(matches('party-precinct-committee', null)).toContain(
      'ks-precinct-committee-declaration',
    );
    expect(matches('township-officer', 'independent')).toContain(
      'ks-independent-nomination-petition',
    );
    expect(matches('governor', 'independent')).toContain(
      'ks-independent-nomination-petition-governor',
    );
  });

  it('keeps the Iowa affidavit and independent paper alongside the appropriate nomination path', async () => {
    const { matches } = await registry('IA');
    expect(matches('sheriff', 'independent')).toEqual(
      expect.arrayContaining(['ia-affidavit-of-candidacy', 'ia-nomination-petition-partisan']),
    );
    for (const party of parties)
      expect(matches('sheriff', party)).not.toContain('ia-nomination-petition-partisan');
  });

  it('separates Texas federal and state applications and keeps the alternative petition', async () => {
    const { matches, entries } = await registry('TX');
    expect(entries.find((e) => e.id === 'tx-application-federal-primary')).toMatchObject({
      source_url: 'https://www.sos.texas.gov/sites/default/files/form-library/documents/2-5f.pdf',
      reviewed_sha256: '7c9ae6481fb04899165ee14b8ca222392ac2ec7bf20f7ba3f5e63e3e2cb6dd66',
      field_map: null,
    });
    for (const e of entries) {
      if (e.source_url.startsWith('https://www.sos.texas.gov/')) {
        expect(e.source_url).toMatch(
          /^https:\/\/www\.sos\.texas\.gov\/sites\/default\/files\/form-library\/documents\//,
        );
      }
    }
    for (const party of parties) {
      for (const office of ['us-senate', 'us-house']) {
        expect(matches(office, party)).toEqual(
          expect.arrayContaining(['tx-application-federal-primary', 'tx-petition-in-lieu-primary']),
        );
        expect(matches(office, party)).not.toContain('tx-application-general-primary');
      }
      expect(matches('state-education-board', party)).toEqual(
        expect.arrayContaining(['tx-application-general-primary', 'tx-petition-in-lieu-primary']),
      );
      for (const type of ['state-education-board', 'state-senate', 'school-board', 'trial-judge'])
        expect(matches(type, party)).not.toContain('tx-application-federal-primary');
      expect(matches('school-board', party)).not.toContain('tx-application-general-primary');
    }
    expect(matches('party-precinct-committee', 'write_in')).toContain(
      'tx-write-in-precinct-county-chair',
    );
    expect(matches('state-house', 'independent')).toContain('tx-application-independent');
    expect(matches('state-house', 'write_in')).toContain('tx-write-in-general');
  });
});
