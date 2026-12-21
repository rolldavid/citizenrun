import type { Db } from '@citizenrun/db';
import {
  captureStatements,
  insertCandidacy,
  insertPerson,
  insertPersonQuote,
  setOfficeIssues,
} from '@citizenrun/db/testing';
import { CandidacyViewPageSchema } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { resetRecordContextCache } from '../records/context.ts';
import { insertRecordFixture, turnRecordSwitches } from '../records/testing/record-fixture.ts';
import { listOfficeCandidates } from './list-candidates.ts';

// E-OFF-02's service: every candidacy of a page carries the person's positions (D-949 item 4),
// read in one batch whatever the number of candidates.

let testApp: TestApp;
let db: Db;

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
  db = testApp.deps.db;
});

function page(officeId: string, limit: number) {
  return listOfficeCandidates(testApp.deps, {
    officeId,
    electionId: null,
    cursor: null,
    limit,
    viewerId: null,
    now: testApp.deps.clock.now(),
  });
}

describe('listOfficeCandidates positions', () => {
  it('every holder and candidate carries positions from one read', async () => {
    const f = await insertRecordFixture(db, { stage: 'listed', auditStatus: 'none' });
    const off = await page(f.officeId, 20);
    expect(off.items.map((item) => item.positions)).toEqual([null]);
    await turnRecordSwitches(db, testApp.deps.clock, { records: true, lists: { US: 'on' } });
    await setOfficeIssues(db, f.officeId, [{ issueId: f.issueId, relevance: 3 }]);
    const [election] = await db.execute<{ id: string }>(
      sql`select id from elections where office_id = ${f.officeId}::uuid`,
      'objects',
    );
    // Two more filed candidates, one with own words on the office's issue.
    for (const name of ['Fixture Candidate D', 'Fixture Candidate E']) {
      const person = await insertPerson(db, { name });
      await insertCandidacy(db, { personId: person.id, electionId: election?.id ?? '' });
      if (name.endsWith('D')) {
        await insertPersonQuote(db, {
          person: { id: person.id, sourceKey: person.sourceKey },
          issueId: f.issueId,
        });
      }
    }
    // The switches and scope rules are read once per 30 seconds; read them before counting.
    await page(f.officeId, 1);
    const one = await captureStatements(() => page(f.officeId, 1));
    const three = await captureStatements(() => page(f.officeId, 20));
    const marked = (statements: readonly string[]) =>
      statements.filter((text) => text.trimStart().startsWith('/* positions */'));
    expect(marked(one.statements)).toHaveLength(3);
    expect(marked(three.statements)).toHaveLength(3);
    const items = CandidacyViewPageSchema.parse(three.result).items;
    expect(items).toHaveLength(3);
    const byName = new Map(
      items.map((item) => [
        item.person.name,
        item.positions?.map((entry) => [entry.issueId, entry.method, entry.basis.statements]),
      ]),
    );
    // Logged out, each candidate is read on the office's impact issue under the same rule.
    expect(byName.get('Fixture Candidate C')).toEqual([]);
    expect(byName.get('Fixture Candidate D')).toEqual([[f.issueId, 'template', 1]]);
    expect(byName.get('Fixture Candidate E')).toEqual([]);
  });
});
