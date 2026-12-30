import { insertElection, insertOffice } from '@citizenrun/db/testing';
import { OfficeDetailSchema } from '@citizenrun/shared';
import type { OfficeDetail } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';

// Why the next election has no date, as the office page gets it. The law is invented.

const REASON = { reason: 'set_locally' as const, from: null, to: null };
const LAW = {
  source_url: 'https://www.wrencounty.example/code/7',
  quote: 'The board shall set the date of the annual meeting.',
  confidence: 'high',
  checked_at: '2026-12-20T09:00:00.000Z',
  rule_citation: 'Fixture Code 7',
};

describe('noDate', () => {
  it('is sent with its law while no election is ahead, and never beside one', async () => {
    const testApp = await createTestApp();
    const { db } = testApp.deps;
    const read = async (id: string): Promise<OfficeDetail> => {
      const response = await testApp.request.get(`/v1/offices/${id}`);
      expect(response.status).toBe(200);
      return OfficeDetailSchema.parse(await response.json());
    };
    const office = await insertOffice(db, { noDate: REASON, fieldMeta: { no_date: LAW } });
    const said = await read(office.id);
    expect(said.noDate).toEqual({ ...REASON, dates: null, filingWindows: null });
    expect(said.filingStatus).toBe('no_election');
    expect(said.fieldMeta.noDate).toMatchObject({
      sourceUrl: LAW.source_url,
      quote: LAW.quote,
      ruleCitation: LAW.rule_citation,
    });

    const plain = await insertOffice(db, {});
    expect((await read(plain.id)).noDate).toBeNull();

    const dated = await insertOffice(db, { noDate: REASON, fieldMeta: { no_date: LAW } });
    await insertElection(db, { officeId: dated.id });
    const known = await read(dated.id);
    expect(known.nextElection).not.toBeNull();
    expect(known.noDate).toBeNull();
    expect(known.fieldMeta.noDate).toBeUndefined();
  });
});
