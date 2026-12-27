import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import {
  getTestDb,
  insertDistrict,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
} from '../testing/index.ts';
import { fixtureFiling, zzElection } from './match.fixtures.ts';
import type { FixtureFilingOverrides } from './match.fixtures.ts';
import { resolveElection, resolveOffice as resolveOfficeOn } from './match-office.ts';
import type { OfficeResolution } from './match-office.ts';
import type { StagedFiling } from './match-staged.ts';

// PIPE-filing-match and J-filings.match: the office and the election
// of a new filing key.

const TODAY = '2027-01-15';

let db: Db;

beforeEach(() => {
  db = getTestDb();
});

const resolveOffice = (on: Db, row: StagedFiling): Promise<OfficeResolution> =>
  resolveOfficeOn(on, row, TODAY);

function filing(overrides: FixtureFilingOverrides = {}): ReturnType<typeof fixtureFiling> {
  return fixtureFiling(overrides);
}

async function similarity(a: string, b: string): Promise<number> {
  const [row] = await db.execute<{ s: number }>(sql`select similarity(${a}, ${b}) as s`, 'objects');
  return row?.s ?? -1;
}

describe('resolveOffice', () => {
  it('a live office hint is used', async () => {
    const zz = await zzElection(db, { today: TODAY, officeSlug: 'zz-hinted-office' });
    const row = filing({ office_hint: 'zz-hinted-office', raw: { jurisdiction_text: null } });
    expect(await resolveOffice(db, row)).toEqual({ officeId: zz.officeId });
  });

  it('a hint naming no office, a retired office or another state office falls back to the text', async () => {
    const zz = await zzElection(db, {
      today: TODAY,
      jurisdictionName: 'Fixture County',
      officeTitle: 'Fixture Council',
    });
    const retired = await zzElection(db, { today: TODAY, officeSlug: 'zz-retired-office' });
    await db.execute(
      sql`update offices set retired_at = now() where id = ${retired.officeId}::uuid`,
    );
    const elsewhere = await zzElection(db, {
      today: TODAY,
      state: 'WA',
      officeSlug: 'wa-other-office',
    });
    expect(elsewhere.officeId).not.toBe(zz.officeId);
    for (const hint of ['zz-no-such-office', 'zz-retired-office', 'wa-other-office']) {
      expect(await resolveOffice(db, filing({ office_hint: hint }))).toEqual({
        officeId: zz.officeId,
      });
    }
  });

  describe('an office retired with its government', () => {
    const LAST_DAY = '2027-01-10';
    const past = { election_date: '2026-11-03' };

    async function endedOffice(name = 'Fixture County', slug = 'zz-ended-office') {
      const zz = await zzElection(db, {
        today: TODAY,
        jurisdictionName: name,
        officeTitle: 'Fixture Council',
        officeSlug: slug,
        electionDate: past.election_date,
        window: 'none',
      });
      await db.execute(
        sql`update jurisdictions set ended_on = ${LAST_DAY}::date where id = ${zz.jurisdictionId}::uuid`,
      );
      await db.execute(sql`update offices set retired_at = now() where id = ${zz.officeId}::uuid`);
      return zz;
    }

    it('still takes a filing for an election it held, by its hint or by its text', async () => {
      const zz = await endedOffice();
      const hinted = filing({
        office_hint: 'zz-ended-office',
        raw: { ...past, jurisdiction_text: null },
      });
      expect(await resolveOffice(db, hinted)).toEqual({ officeId: zz.officeId });
      expect(await resolveOffice(db, filing({ raw: past }))).toEqual({ officeId: zz.officeId });
    });

    it('takes none for an election after its last day, or for one it never held', async () => {
      await endedOffice();
      expect(await resolveOffice(db, filing({ raw: { election_date: '2027-11-02' } }))).toEqual({
        reason: 'no_office',
      });
      expect(await resolveOffice(db, filing({ raw: { election_date: '2024-11-05' } }))).toEqual({
        reason: 'no_office',
      });
    });

    it('gives way to a successor of the same name that holds the election', async () => {
      const old = await endedOffice();
      const next = await zzElection(db, {
        today: TODAY,
        jurisdictionName: 'Fixture County',
        officeTitle: 'Fixture Council',
      });
      expect(await resolveOffice(db, filing({ raw: { election_date: '2027-11-02' } }))).toEqual({
        officeId: next.officeId,
      });
      expect(await resolveOffice(db, filing({ raw: past }))).toEqual({ officeId: old.officeId });
      await zzElection(db, {
        today: TODAY,
        officeId: next.officeId,
        jurisdictionId: next.jurisdictionId,
        districtId: next.districtId,
        electionDate: past.election_date,
        window: 'none',
      });
      // Both held one that day: an admin says which, unless a hint names the live one.
      const both = { reason: 'ambiguous_office' };
      expect(await resolveOffice(db, filing({ raw: past }))).toEqual(both);
      const [slug] = await db.execute<{ slug: string }>(
        sql`select slug from offices where id = ${next.officeId}::uuid`,
        'objects',
      );
      expect(
        await resolveOffice(db, filing({ office_hint: slug?.slug ?? null, raw: past })),
      ).toEqual({ officeId: next.officeId });
    });

    it('is never put in place of the live office a hint names', async () => {
      await endedOffice();
      const town = await zzElection(db, {
        today: TODAY,
        jurisdictionName: 'Fixture County',
        officeTitle: 'Fixture Council',
        officeSlug: 'zz-live-office',
      });
      // The town has no such election on file: the filing waits for it, and names no other office.
      expect(await resolveOffice(db, filing({ office_hint: 'zz-live-office', raw: past }))).toEqual(
        { officeId: town.officeId },
      );
    });

    it('does not settle a tie of two live offices', async () => {
      await endedOffice();
      for (const officeSlug of ['zz-live-one', 'zz-live-two']) {
        await zzElection(db, {
          today: TODAY,
          jurisdictionName: 'Fixture County',
          officeTitle: 'Fixture Council',
          officeSlug,
        });
      }
      expect(await resolveOffice(db, filing({ raw: past }))).toEqual({
        reason: 'ambiguous_office',
      });
    });

    it('is not one that only went missing while its government still stands', async () => {
      const zz = await endedOffice();
      await db.execute(
        sql`update jurisdictions set ended_on = '2027-01-16' where id = ${zz.jurisdictionId}::uuid`,
      );
      for (const hint of ['zz-ended-office', null]) {
        expect(await resolveOffice(db, filing({ office_hint: hint, raw: past }))).toEqual({
          reason: 'no_office',
        });
      }
    });
  });

  it('a missing jurisdiction text is no_jurisdiction', async () => {
    await zzElection(db, { today: TODAY, jurisdictionName: 'Fixture County' });
    expect(await resolveOffice(db, filing({ raw: { jurisdiction_text: null } }))).toEqual({
      reason: 'no_jurisdiction',
    });
  });

  it('the jurisdiction by exact normalised name, case and accents aside', async () => {
    const zz = await zzElection(db, {
      today: TODAY,
      jurisdictionName: 'Ciudad de Ñandú',
      officeTitle: 'Fixture Council',
    });
    const row = filing({ raw: { jurisdiction_text: 'CIUDAD DE NANDU' } });
    expect(await resolveOffice(db, row)).toEqual({ officeId: zz.officeId });
  });

  it('the jurisdiction by trigram similarity at 0.80', async () => {
    const zz = await zzElection(db, {
      today: TODAY,
      jurisdictionName: 'Fixture Maple Grove East',
      officeTitle: 'Fixture Council',
    });
    expect((await similarity('Fixture Maple Grove East', 'Fixture Maple Grove')).toFixed(2)).toBe(
      '0.80',
    );
    const row = filing({ raw: { jurisdiction_text: 'Fixture Maple Grove' } });
    expect(await resolveOffice(db, row)).toEqual({ officeId: zz.officeId });
  });

  it('a jurisdiction at 0.79 is no_jurisdiction', async () => {
    await zzElection(db, {
      today: TODAY,
      jurisdictionName: 'Fixture Oak Hill Borough',
      officeTitle: 'Fixture Council',
    });
    expect(
      (await similarity('Fixture Oak Hill Borough', 'Fixture Oakx Hill Boroughx')).toFixed(2),
    ).toBe('0.79');
    const row = filing({ raw: { jurisdiction_text: 'Fixture Oakx Hill Boroughx' } });
    expect(await resolveOffice(db, row)).toEqual({ reason: 'no_jurisdiction' });
  });

  it('an office by title at or above 0.60, and none below', async () => {
    const zz = await zzElection(db, {
      today: TODAY,
      jurisdictionName: 'Fixture County',
      officeTitle: 'Fixture Council',
    });
    expect(await similarity('Fixture Council', 'Fixture Council Member')).toBeGreaterThanOrEqual(
      0.6,
    );
    expect(
      await resolveOffice(db, filing({ raw: { office_text: 'Fixture Council Member' } })),
    ).toEqual({ officeId: zz.officeId });
    expect(await similarity('Fixture Council', 'Fixture Council Commissioner')).toBeLessThan(0.6);
    expect(
      await resolveOffice(db, filing({ raw: { office_text: 'Fixture Council Commissioner' } })),
    ).toEqual({ reason: 'no_office' });
  });

  it('an office by an alias of its office type', async () => {
    const zz = await zzElection(db, {
      today: TODAY,
      jurisdictionName: 'Fixture County',
      officeTitle: 'Zz Review Panel',
      officeTypeId: 'board-of-review',
    });
    const row = filing({ raw: { office_text: '  BOARD of   Equalization ' } });
    expect(await resolveOffice(db, row)).toEqual({ officeId: zz.officeId });
  });

  it('district text chooses among several offices, by district name or a holder seat label', async () => {
    const jurisdiction = await insertJurisdiction(db, { name: 'Fixture County' });
    const one = await insertDistrict(db, { jurisdictionId: jurisdiction.id, name: 'District 1' });
    const two = await insertDistrict(db, { jurisdictionId: jurisdiction.id, name: 'District 2' });
    const officeOne = await insertOffice(db, {
      jurisdictionId: jurisdiction.id,
      districtId: one.id,
      title: 'Fixture Council',
    });
    const officeTwo = await insertOffice(db, {
      jurisdictionId: jurisdiction.id,
      districtId: two.id,
      title: 'Fixture Council',
    });
    expect(await resolveOffice(db, filing({ raw: { district_text: 'district  2' } }))).toEqual({
      officeId: officeTwo.id,
    });
    const person = await insertPerson(db);
    await insertOfficeholder(db, {
      officeId: officeOne.id,
      personId: person.id,
      seatLabel: 'Position 7',
    });
    expect(await resolveOffice(db, filing({ raw: { district_text: 'POSITION 7' } }))).toEqual({
      officeId: officeOne.id,
    });
  });

  it('a tie is ambiguous_office', async () => {
    const jurisdiction = await insertJurisdiction(db, { name: 'Fixture County' });
    await insertOffice(db, { jurisdictionId: jurisdiction.id, title: 'Fixture Council' });
    await insertOffice(db, { jurisdictionId: jurisdiction.id, title: 'Fixture Council' });
    expect(await resolveOffice(db, filing())).toEqual({ reason: 'ambiguous_office' });
    expect(await resolveOffice(db, filing({ raw: { district_text: 'Nowhere' } }))).toEqual({
      reason: 'ambiguous_office',
    });
  });

  it('tied jurisdictions: the one that yields exactly one office wins', async () => {
    await insertJurisdiction(db, { name: 'Fixture County' });
    const second = await zzElection(db, {
      today: TODAY,
      jurisdictionName: 'Fixture County',
      officeTitle: 'Fixture Council',
    });
    expect(await resolveOffice(db, filing())).toEqual({ officeId: second.officeId });
  });

  it('no office', async () => {
    await zzElection(db, {
      today: TODAY,
      jurisdictionName: 'Fixture County',
      officeTitle: 'Fixture Council',
    });
    expect(await resolveOffice(db, filing({ raw: { office_text: 'Harbor Master' } }))).toEqual({
      reason: 'no_office',
    });
  });

  it('a retired office is not matched by its text', async () => {
    const zz = await zzElection(db, {
      today: TODAY,
      jurisdictionName: 'Fixture County',
      officeTitle: 'Fixture Council',
    });
    await db.execute(sql`update offices set retired_at = now() where id = ${zz.officeId}::uuid`);
    expect(await resolveOffice(db, filing())).toEqual({ reason: 'no_office' });
  });
});

describe('resolveElection', () => {
  it('the election by date, kind and party, then the null-party election', async () => {
    const general = await zzElection(db, { today: TODAY, kind: 'general', party: null });
    const row = filing({ raw: { party: 'democratic' } });
    expect(await resolveElection(db, general.officeId, row)).toEqual({
      electionId: general.electionId,
    });
    const dem = await zzElection(db, {
      today: TODAY,
      officeId: general.officeId,
      jurisdictionId: general.jurisdictionId,
      districtId: general.districtId,
      kind: 'primary',
      party: 'democratic',
      electionDate: '2027-08-03',
      window: 'none',
    });
    await zzElection(db, {
      today: TODAY,
      officeId: general.officeId,
      jurisdictionId: general.jurisdictionId,
      districtId: general.districtId,
      kind: 'primary',
      party: 'republican',
      electionDate: '2027-08-03',
      window: 'none',
    });
    const primary = filing({
      election_kind: 'primary',
      raw: { party: 'democratic', election_date: '2027-08-03' },
    });
    expect(await resolveElection(db, general.officeId, primary)).toEqual({
      electionId: dem.electionId,
    });
  });

  it('a primary and a general on one date are told apart by kind', async () => {
    const general = await zzElection(db, { today: TODAY, kind: 'general', window: 'none' });
    const primary = await zzElection(db, {
      today: TODAY,
      officeId: general.officeId,
      jurisdictionId: general.jurisdictionId,
      districtId: general.districtId,
      kind: 'primary',
      window: 'none',
    });
    expect(
      await resolveElection(db, general.officeId, filing({ election_kind: 'primary' })),
    ).toEqual({ electionId: primary.electionId });
    expect(
      await resolveElection(db, general.officeId, filing({ election_kind: 'general' })),
    ).toEqual({ electionId: general.electionId });
  });

  it('no_election when nothing fits, or the only election is retired', async () => {
    const zz = await zzElection(db, { today: TODAY, party: 'republican' });
    expect(
      await resolveElection(db, zz.officeId, filing({ raw: { party: 'democratic' } })),
    ).toEqual({ reason: 'no_election' });
    expect(
      await resolveElection(db, zz.officeId, filing({ raw: { election_date: '2028-11-07' } })),
    ).toEqual({ reason: 'no_election' });
    await db.execute(
      sql`update elections set retired_at = now() where id = ${zz.electionId}::uuid`,
    );
    expect(
      await resolveElection(db, zz.officeId, filing({ raw: { party: 'republican' } })),
    ).toEqual({ reason: 'no_election' });
  });

  it('matches stripped office title before mixed-type aliases so Clerk of Court never lands on Coroner', async () => {
    const parish = await insertJurisdiction(db, {
      state: 'LA',
      kind: 'county',
      name: 'Beauregard Parish',
    });
    const district = await insertDistrict(db, {
      jurisdictionId: parish.id,
      name: 'Beauregard Parish',
    });
    const clerk = await insertOffice(db, {
      jurisdictionId: parish.id,
      districtId: district.id,
      officeTypeId: 'county-clerk',
      title: 'Beauregard Parish Clerk of Court',
      slug: 'la-beauregard-parish-clerk-of-court',
    });
    await insertOffice(db, {
      jurisdictionId: parish.id,
      districtId: district.id,
      officeTypeId: 'county-row-other',
      title: 'Beauregard Parish Coroner',
      slug: 'la-beauregard-parish-coroner',
    });

    // Clerk of Court matches Beauregard Parish Clerk of Court (not Coroner via county-row-other alias).
    expect(
      await resolveOffice(
        db,
        filing({
          state: 'LA',
          office_hint: null,
          raw: {
            jurisdiction_text: 'Beauregard Parish',
            office_text: 'Clerk of Court',
            district_text: null,
          },
        }),
      ),
    ).toEqual({ officeId: clerk.id });

    // Constable with no Constable office on the parish does not fall onto Coroner.
    expect(
      await resolveOffice(
        db,
        filing({
          state: 'LA',
          office_hint: null,
          raw: {
            jurisdiction_text: 'Beauregard Parish',
            office_text: 'Constable',
            district_text: null,
          },
        }),
      ),
    ).toEqual({ reason: 'no_office' });
  });
});
