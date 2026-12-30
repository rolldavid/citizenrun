import { getTestDb, insertDeclaration, insertOffice, insertUser } from '@citizenrun/db/testing';
import { describe, expect, it } from 'vitest';
import { loadRuns, rulingRun } from './runs.ts';

// Which run decides whether a push may name an office (D-1172).

const day = (date: number) => new Date(Date.UTC(2027, 0, date));

describe('the runs of a recipient', () => {
  it('the open run decides, else the newest that ended, and only one for that office', async () => {
    const db = getTestDb();
    const [me, other] = [await insertUser(db), await insertUser(db)];
    const [again, over, none] = [
      await insertOffice(db),
      await insertOffice(db),
      await insertOffice(db),
    ];
    const ran = async (officeId: string, date: number, ended: boolean, userId = me.id) =>
      (
        await insertDeclaration(db, {
          userId,
          officeId,
          createdAt: day(date),
          endedAt: ended ? day(date + 1) : null,
        })
      ).id;
    const open = await ran(again.id, 1, false);
    await ran(again.id, 5, true);
    await ran(over.id, 1, true);
    const newest = await ran(over.id, 5, true);
    await ran(none.id, 1, false, other.id);

    const runs = await loadRuns(db, me.id, [again.id, over.id, none.id]);
    expect(runs).toHaveLength(4);
    expect(rulingRun(runs, again.id)).toMatchObject({ id: open, open: true });
    expect(rulingRun(runs, over.id)).toMatchObject({ id: newest, open: false });
    expect(rulingRun(runs, none.id)).toBeNull();
    expect(await loadRuns(db, me.id, [])).toEqual([]);
  });
});
