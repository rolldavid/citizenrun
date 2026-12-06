import type { DonorEntityRow } from '@citizenrun/db/records';
import {
  insertCandidacy,
  insertElection,
  insertMoneyComparison,
  insertOffice,
} from '@citizenrun/db/testing';
import { CandidacyViewPageSchema, OfficeDetailSchema, PersonMoneySchema } from '@citizenrun/shared';
import type { PersonMoney } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { earlyInMinute, keysOf, okBody } from './testing/routes.ts';
import {
  insertCandidateLink,
  insertDirect,
  insertEarmarked,
  insertFederalScope,
  insertFiling,
  insertFundedPerson,
  insertGiver,
  insertSpending,
  turnFundingOn,
} from './testing/worked-examples.ts';

// TEST-money-equal (INV-76, CTL-112): a two-party fixture race in ZZ where each side's committees
// have the same rows, mirrored. Every candidate gets the same templates, floors, order and
// positions, the same pointer, and the same race rule.

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  earlyInMinute(testApp);
  await insertFederalScope(testApp.deps.db);
  await turnFundingOn(testApp);
});

type Side = {
  personId: string;
  tokens: Array<[string, string]>;
  cycleId: string;
};

function refOf(row: DonorEntityRow) {
  return { id: row.id, sourceKey: row.sourceKey, fecCommitteeId: row.fecCommitteeId };
}

async function race() {
  const db = testApp.deps.db;
  const office = await insertOffice(db, { officeTypeId: 'us-house' });
  const election = await insertElection(db, { officeId: office.id, kind: 'general' });
  const sides: Side[] = [];
  for (const [index, letter, party] of [
    [1, 'A', 'democratic'],
    [2, 'B', 'republican'],
  ] as const) {
    const campaign = {
      fecId: `C9901000${String(index)}`,
      name: `FIXTURE CAMPAIGN ${letter}`,
      candidateId: `H9ZZ0100${String(index)}`,
      group: 'house',
    };
    const person = await insertFundedPerson(db, {
      name: `Fixture Candidate ${letter}`,
      slug: `fixture-candidate-${letter.toLowerCase()}`,
      officeId: office.id,
      holder: false,
      campaign,
      cycle: { role: 'candidate', electionId: election.id, officeId: office.id },
    });
    await db.execute(sql`update people set party = ${party} where id = ${person.person.id}::uuid`);
    await insertCandidacy(db, { personId: person.person.id, electionId: election.id, party });
    await insertCandidateLink(db, person.ref, campaign.candidateId);
    const giverId = `C9901100${String(index)}`;
    const spenderId = `C9901200${String(index)}`;
    const giver = await insertGiver(db, {
      fecId: giverId,
      name: `Fixture Giver ${letter}`,
      type: 'Q',
    });
    const spender = await insertGiver(db, {
      fecId: spenderId,
      name: `Fixture Spender ${letter}`,
      type: 'O',
    });
    const files = {
      direct: 9_940_000 + index,
      earmarked: 9_940_010 + index,
      spending: 9_940_020 + index,
    };
    await insertFiling(db, files.direct, giverId);
    await insertFiling(db, files.earmarked, giverId);
    await insertFiling(db, files.spending, spenderId);
    await insertDirect(db, giver, campaign.fecId, 1_000_000, { files: [files.direct] });
    await insertEarmarked(db, giver, campaign.fecId, 4_000_000, 25, { files: [files.earmarked] });
    await insertSpending(db, spender, campaign.candidateId, 'ie_support', 1_500_000, {
      election: 'general',
      files: [files.spending],
    });
    await insertSpending(db, spender, campaign.candidateId, 'ie_oppose', 1_500_000, {
      election: 'general',
      files: [files.spending],
    });
    await insertMoneyComparison(db, {
      entity: refOf(giver),
      campaignGroup: 'house',
      campaignsCount: 20,
      medianCents: 3_000_000,
    });
    for (const channel of ['ie_support', 'ie_oppose'] as const) {
      await insertMoneyComparison(db, {
        entity: refOf(spender),
        channel,
        campaignGroup: 'all',
        campaignsCount: null,
        officeholdersHouse: 0,
        officeholdersSenate: 0,
        spenderTotalCents: 3_000_000,
        spenderCandidateCount: 2,
        spenderThrough: '2026-10-14',
      });
    }
    sides.push({
      personId: person.person.id,
      cycleId: person.cycle.id,
      tokens: [
        [person.person.id, '<person id>'],
        [person.person.sourceKey, '<person key>'],
        [person.person.name, '<name>'],
        [person.person.slug, '<slug>'],
        [campaign.name, '<campaign>'],
        [campaign.fecId, '<campaign id>'],
        [campaign.candidateId, '<candidate id>'],
        [giver.nameAsFiled, '<giver as filed>'],
        [giver.displayName ?? giverId, '<giver>'],
        [giverId, '<giver id>'],
        [spender.nameAsFiled, '<spender as filed>'],
        [spender.displayName ?? spenderId, '<spender>'],
        [spenderId, '<spender id>'],
        [String(files.direct), '<direct file>'],
        [String(files.earmarked), '<earmarked file>'],
        [String(files.spending), '<spending file>'],
      ],
    });
  }
  return { office, election, sides };
}

async function moneyOf(personId: string): Promise<PersonMoney> {
  return PersonMoneySchema.parse(
    await okBody(await testApp.request.get(`/v1/people/${personId}/money`)),
  );
}

/** The body with every name, committee name, id and key part of the side replaced by a placeholder. */
function placeholders(body: unknown, side: Side): unknown {
  let text = JSON.stringify(body);
  const tokens = [...side.tokens].sort((a, b) => b[0].length - a[0].length);
  for (const [token, placeholder] of tokens) {
    text = text.split(token).join(placeholder);
    text = text.split(encodeURIComponent(token)).join(placeholder);
  }
  return JSON.parse(text);
}

describe('TEST-money-equal', () => {
  it('both candidates get the same templates, floors, order and positions', async () => {
    const { sides } = await race();
    const [a, b] = sides;
    if (a === undefined || b === undefined) throw new Error('two sides');
    const moneyA = await moneyOf(a.personId);
    const moneyB = await moneyOf(b.personId);
    expect(moneyA.coverage).toBe('covered');
    const rows = moneyA.periods[0]?.groups.flatMap((g) => g.rows) ?? [];
    expect(rows.map((r) => r.channel)).toEqual([
      'direct',
      'earmarked_through',
      'ie_support',
      'ie_oppose',
    ]);
    expect(placeholders(moneyA, a)).toEqual(placeholders(moneyB, b));
  });

  it('both pointers on the office page are the same object', async () => {
    const { office } = await race();
    const detail = OfficeDetailSchema.parse(
      await (await testApp.request.get(`/v1/offices/${office.id}`)).json(),
    );
    const pointers = detail.candidates.map((c) => c.fundingPointer);
    expect(pointers).toEqual([{ cycle: 2026 }, { cycle: 2026 }]);
    const page = CandidacyViewPageSchema.parse(
      await (await testApp.request.get(`/v1/offices/${office.id}/candidates`)).json(),
    );
    expect(page.items.map((item) => item.fundingPointer)).toEqual(pointers);
  });

  it('a race pending for one is pending for both', async () => {
    const { sides, office } = await race();
    const [a, b] = sides;
    if (a === undefined || b === undefined) throw new Error('two sides');
    await testApp.deps.db.execute(
      sql`update money_person_cycles set coverage = 'race_pending' where id = ${b.cycleId}::uuid`,
    );
    const moneyA = await moneyOf(a.personId);
    const moneyB = await moneyOf(b.personId);
    expect(moneyA.coverage).toBe('race_pending');
    expect(moneyA.periods[0]?.groups).toEqual([]);
    expect(placeholders(moneyA, a)).toEqual(placeholders(moneyB, b));
    const detail = OfficeDetailSchema.parse(
      await (await testApp.request.get(`/v1/offices/${office.id}`)).json(),
    );
    expect(detail.candidates.map((c) => c.fundingPointer)).toEqual([
      { cycle: null },
      { cycle: null },
    ]);
  });

  it('no line names a party', async () => {
    const { sides } = await race();
    for (const side of sides) {
      const money = await moneyOf(side.personId);
      const text = JSON.stringify(money).toLowerCase();
      expect(text).not.toContain('democratic');
      expect(text).not.toContain('republican');
      expect(keysOf(money).has('party')).toBe(false);
    }
  });
});
