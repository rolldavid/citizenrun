import {
  MONEY_MARKER_CENTS,
  captureStatements,
  getTestDb,
  insertMoneySurfaceFixture,
} from '@citizenrun/db/testing';
import type { MoneySurfaceFixture } from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { recordSitemapPaths } from './record-paths.ts';

// The sitemap's record-page reader (CTL-109, D-949) on the money surface fixture.

let fixture: MoneySurfaceFixture;

beforeEach(async () => {
  fixture = await insertMoneySurfaceFixture(getTestDb());
});

async function listed(): Promise<string[]> {
  const paths: string[] = [];
  for await (const path of recordSitemapPaths(getTestDb())) {
    paths.push(path);
  }
  return paths;
}

describe('recordSitemapPaths', () => {
  it("a shown person's funding page and a shown committee page are listed", async () => {
    expect(await listed()).toEqual([
      `/c/${fixture.personSlugs[0] ?? ''}/funding`,
      `/c/${fixture.personSlugs[1] ?? ''}/funding`,
      `/committees/${fixture.fecId}`,
    ]);
  });

  it('a held or switched-off person is not listed', async () => {
    const db = getTestDb();
    const holder = fixture.personIds[0] ?? '';
    // Every finance link of the officeholder held.
    await db.execute(
      sql`insert into record_holds (id, target_type, target_id, person_id, target_key, status, placed_by)
          select gen_random_uuid(), 'finance_link', l.id, l.person_id, l.source_key, 'active', 'admin'
          from finance_filer_links l where l.person_id = ${holder}::uuid`,
    );
    expect(await listed()).toEqual([
      `/c/${fixture.personSlugs[1] ?? ''}/funding`,
      `/committees/${fixture.fecId}`,
    ]);
    await db.execute(sql`update app_flags set enabled = false where key = 'funding_on'`);
    expect(await listed()).toEqual([]);
  });

  it('a person or committee whose subject is gone is not listed', async () => {
    const db = getTestDb();
    await db.execute(
      sql`update people set retired_at = now() where id = ${fixture.personIds[1] ?? ''}::uuid`,
    );
    await db.execute(
      sql`update donor_entities set retired_at = now() where fec_committee_id = ${fixture.fecId}`,
    );
    expect(await listed()).toEqual([`/c/${fixture.personSlugs[0] ?? ''}/funding`]);
  });

  it('nothing is listed while the federal money scope holds no period', async () => {
    await getTestDb().execute(sql`delete from money_scopes`);
    expect(await listed()).toEqual([]);
  });

  it('the statement reads no amount', async () => {
    const { result, statements } = await captureStatements(listed);
    expect(result).toHaveLength(3);
    const marked = statements.filter((text) => text.includes('/* sitemap-record-paths */'));
    expect(marked).toHaveLength(1);
    expect(statements.filter((text) => !text.startsWith('/* sitemap-record-paths */'))).toEqual([]);
    const text = marked[0] ?? '';
    expect(text).not.toMatch(/amount|_cents|count\b|name/i);
    expect(text).not.toMatch(/money_receipts|money_comparisons|money_filers/);
    expect(result.join('\n')).not.toContain(String(MONEY_MARKER_CENTS));
  });
});
