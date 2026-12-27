import { join } from 'node:path';
import { wvRules } from '@citizenrun/rules/states/wv';
import { describe, expect, it } from 'vitest';
import { holder as makeOfficeholder, person as makePerson } from '../../bundle/testing/rows.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { repoRoot } from '../shared/repo.ts';
import { loadPilotUnits, officesOf, runPilotExpansion } from '../pilots/harness.ts';
import { resolveTermStarts } from '../s10-derive.ts';
import { deriveHolders } from './holders.ts';
import { result as makeResult } from './zz-derive.fixtures.ts';

const MERGED_WV = join(repoRoot(), 'data', 'templates', 'wv');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wv', 'municipal');
const CHARLESTON = 'census:176983';

describe('West Virginia Charleston January 4, 2027 municipal handover', () => {
  it('expands all 29 elected Charleston seats with 2027-01-04 term start and seats 2026 winners cleanly on handover', async () => {
    const run = await runPilotExpansion({
      templatePath: MERGED_WV,
      rules: wvRules,
      units: await loadPilotUnits(FIXTURE),
      today: '2026-12-27',
      now: new Date('2026-12-27T12:00:00.000Z'),
    });

    const charlestonOffices = officesOf(run, CHARLESTON);
    const totalSeats = charlestonOffices.reduce((sum, office) => sum + office.seats, 0);
    expect(charlestonOffices).toHaveLength(24); // Mayor, Treasurer, Municipal Judge, Council At-Large (6), 20 Wards
    expect(totalSeats).toBe(29);

    const byTitle = new Map(charlestonOffices.map((o) => [o.title, o]));
    const mayor = byTitle.get('Charleston city Mayor');
    const treasurer = byTitle.get('Charleston city Treasurer');
    const judge = byTitle.get('Charleston city Municipal Judge');
    const atLarge = byTitle.get('Charleston city Council At-Large');
    const ward1 = byTitle.get('Charleston city Council, Ward 1');
    const ward20 = byTitle.get('Charleston city Council, Ward 20');
    expect(mayor?.seats).toBe(1);
    expect(treasurer?.seats).toBe(1);
    expect(treasurer?.office_type_id).toBe('city-officer');
    expect(judge?.seats).toBe(1);
    expect(judge?.office_type_id).toBe('trial-judge');
    expect(atLarge?.seats).toBe(6);
    expect(atLarge?.body_size).toBe(26);
    expect(ward1?.seats).toBe(1);
    expect(ward20?.seats).toBe(1);
    // Charleston appoints its city clerk rather than electing a general-law recorder.
    expect(byTitle.has('Charleston city Recorder')).toBe(false);

    const termStarts = resolveTermStarts(
      charlestonOffices,
      run.expand.officeRefs,
      run.template.template,
    );
    expect(termStarts.size).toBe(24);
    for (const office of charlestonOffices) {
      const rule = termStarts.get(office.slug);
      expect(rule, office.title).toBeDefined();
      if (rule === undefined) continue;
      expect(termStartDate(rule, 2026, { electionDate: '2026-11-03' }), office.title).toBe(
        '2027-01-04',
      );
    }

    if (
      mayor === undefined ||
      treasurer === undefined ||
      judge === undefined ||
      atLarge === undefined ||
      ward1 === undefined
    ) {
      throw new Error('missing expected Charleston offices');
    }

    const outgoingWard8 = byTitle.get('Charleston city Council, Ward 8');
    if (outgoingWard8 === undefined) throw new Error('missing Ward 8');
    const outgoingHolderPerson = makePerson('roster:wv-charleston-ward-8:kathy-rubio', {
      name: 'Kathy Rubio',
      first_name: 'Kathy',
      last_name: 'Rubio',
    });
    const staleHolders = [
      makeOfficeholder(outgoingWard8.slug, outgoingHolderPerson.source_key, {
        since: '2023-01-03',
        term_end: '2027-01-03',
        field_meta: {
          person: {
            source_url: 'https://www.wvsao.gov/ChiefInspector/Default',
            quote: 'Ward 8 Kathy Rubio',
            confidence: 'medium',
            checked_at: '2026-12-27T06:00:00Z',
          },
        },
      }),
    ];

    const results = [
      makeResult(mayor.slug, '2026-11-03', {
        certified: true,
        kind: 'general',
        party: null,
        candidates: [
          { name: 'Amy Goodwin', party: 'democratic', votes: 10230, winner: true },
          { name: 'Brian Hunt', party: 'republican', votes: 4664, winner: false },
        ],
      }),
      makeResult(treasurer.slug, '2026-11-03', {
        certified: true,
        kind: 'general',
        party: null,
        candidates: [{ name: 'Ben Adams', party: 'democratic', votes: 11281, winner: true }],
      }),
      makeResult(judge.slug, '2026-11-03', {
        certified: true,
        kind: 'general',
        party: null,
        candidates: [{ name: 'Matt Smith', party: 'democratic', votes: 10969, winner: true }],
      }),
      makeResult(atLarge.slug, '2026-11-03', {
        certified: true,
        kind: 'general',
        party: null,
        candidates: [
          { name: 'Shawn Taylor', party: 'democratic', votes: 8672, winner: true },
          { name: 'Patrick Salango', party: 'democratic', votes: 8584, winner: true },
          { name: 'Caitlin Cook', party: 'democratic', votes: 8279, winner: true },
          { name: 'Jennifer Pharr', party: 'democratic', votes: 8234, winner: true },
          { name: 'Emmett Pepper', party: 'democratic', votes: 8001, winner: true },
          { name: 'Linda Bodie', party: 'democratic', votes: 7842, winner: true },
          { name: 'Will Pack', party: 'republican', votes: 4130, winner: false },
        ],
      }),
      makeResult(outgoingWard8.slug, '2026-11-03', {
        certified: true,
        kind: 'general',
        party: null,
        candidates: [
          { name: 'Malyka Knapp-Smith', party: 'democratic', votes: 311, winner: true },
          { name: 'Linda Suson', party: 'republican', votes: 81, winner: false },
        ],
      }),
    ];

    const people = new Map([[outgoingHolderPerson.source_key, outgoingHolderPerson]]);
    const targetOffices = [mayor, treasurer, judge, atLarge, outgoingWard8];

    // On 2027-01-03: winners are held as elect with takes_office_on 2027-01-04.
    const jan3 = deriveHolders({
      today: '2027-01-03',
      state: 'WV',
      offices: targetOffices,
      termStarts,
      results,
      resultsCheckedAt: '2026-12-27T06:00:00Z',
      datasetOf: () => 'wv-kanawha-results',
      holders: staleHolders,
      people,
    });
    expect(jan3.officeholders).toHaveLength(0);
    expect(jan3.elects).toHaveLength(10); // Mayor + Treasurer + Judge + 6 At-Large + Ward 8
    expect(jan3.elects.every((e) => e.takes_office_on === '2027-01-04')).toBe(true);

    // On 2027-01-04: all 10 certified winners take office with since 2027-01-04 and term_end
    // 2031-01-06, superseding the outgoing Ward 8 holder cleanly.
    const jan4 = deriveHolders({
      today: '2027-01-04',
      state: 'WV',
      offices: targetOffices,
      termStarts,
      results,
      resultsCheckedAt: '2026-12-27T06:00:00Z',
      datasetOf: () => 'wv-kanawha-results',
      holders: staleHolders,
      people,
    });
    expect(jan4.elects).toEqual([]);
    expect(jan4.officeholders).toHaveLength(10);
    expect(
      jan4.officeholders.every((h) => h.since === '2027-01-04' && h.term_end === '2031-01-06'),
    ).toBe(true);
    expect(jan4.people.map((p) => p.name)).toContain('Ben Adams');
    expect(jan4.people.map((p) => p.name)).toContain('Matt Smith');
    expect(jan4.people.map((p) => p.name)).toContain('Malyka Knapp-Smith');
    expect(jan4.people.map((p) => p.name)).not.toContain('Kathy Rubio');
  });
});
