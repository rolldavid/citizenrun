import { createHash } from 'node:crypto';
import { BundlePointerSchema } from '@citizenrun/shared';
import type { BForm } from '@citizenrun/shared';
import { describe, it, expect } from 'vitest';
import { entryRows } from '../../forms/collect.ts';
import type { FormEntry, FormStateRecord } from '../../forms/collect.ts';
import { formAccess } from '../../forms/recovery.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { Observation } from './feedback.ts';
import { NO_FETCHER } from '../../lib/runner.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { bit } from './engine.ts';
import {
  assessForm,
  FORM_REPORT,
  FormReportSchema,
  formEditionAlarmLines,
  orderFormRun,
  rankFormRun,
} from './form-feedback.ts';

const day = '2026-12-20';
const stamp = day + 'T01:00:00.000Z';
const version = '20261220T040000Z-full';
const state = 'OH';
const url = 'https://elections.example.gov/form.pdf';
const form: FormEntry = {
  id: 'oh-example',
  title: 'Blank filing form',
  kind: 'petition',
  source_url: url,
  office_types: ['governor', 'mayor'],
  jurisdiction_key: null,
  ballot_line: null,
  field_map: null,
};
const sha = 'c'.repeat(64);
const entry: FormStateRecord = {
  id: form.id,
  source_url: url,
  sha256: sha,
  checked_at: stamp,
  last_attempt_at: stamp,
  origin: 'fetched',
  last_modified: null,
  etag: null,
  validators: false,
  last_result: 'ok',
};
function fixture(formEntry: FormEntry = form) {
  const links = entryRows(state, formEntry).map((row): BForm => ({
    state,
    title: form.title,
    kind: form.kind,
    ballot_line: row.ballotLine,
    jurisdiction_key: null,
    office_type_id: row.officeTypeId,
    source_url: row.sourceUrl,
    source_key: row.sourceKey,
    sha256: sha,
    asset: '../../assets/forms/' + sha + '.pdf',
    field_map: null,
    status: 'link_only',
    check_by_hand: true,
    checked_at: stamp,
  }));
  const check = formAccess({
    state,
    entry: formEntry,
    record: entry,
    access: { method: 'browser-local', reason: 'ok', status: 200 },
    refusal: null,
    cloud: false,
    available: true,
    needsMap: true,
  });
  const office = {
    type: 'mayor',
    unit: 'census:013456',
    district: null,
    page: false,
    hits: bit('nonPlaceholder'),
    due: '2027-01-11',
  };
  const offices = new Map<string, Observation>([
    ['example', office],
    ['governor', { ...office, type: 'governor', due: null }],
    ['clerk', { ...office, type: 'clerk' }],
    ['unresolved', { ...office, hits: 0 }],
  ]);
  const staged = new Map(links.map((row) => [row.source_key, row]));
  return {
    state,
    entry: formEntry,
    record: entry,
    check,
    refusal: null,
    previous: undefined,
    day,
    offices,
    staged,
    published: new Map(staged),
    classified: true,
    complete: true,
  };
}
describe('official form reconciliation', () => {
  it('requires each intended office and ballot line on both staged and published copies', () => {
    const f = fixture({ ...form, ballot_line: ['party:alpha', 'party:beta'] });
    expect(assessForm(f)).toMatchObject({ staged: 4, published: 4, links: 4, offices: 2 });
    const row = [...f.staged.values()][0];
    if (!row) throw Error('missing scoped form');
    f.published.set(row.source_key, { ...row, ballot_line: null });
    expect(assessForm(f)).toMatchObject({ published: 3, next: 'publish' });
    f.staged.set(row.source_key, { ...row, ballot_line: 'write_in' });
    expect(assessForm(f)).toMatchObject({ staged: 3, next: 'inspect-stage' });
  });
  it('distinguishes a refresh from a missing owner copy and flags an obsolete publication', () => {
    const f = fixture();
    const check = { ...f.check, retained: true, route: 'owner' as const };
    expect(assessForm({ ...f, check })).toMatchObject({ next: 'refresh-copy', verifiedAt: null });
    const online = {
      ...f,
      entry: { ...f.entry, distribution: 'online-only' as const },
      check: { ...check, held: true, route: 'online-only' as const },
    };
    expect(assessForm(online)).toMatchObject({ next: 'inspect-stage', staged: 0, published: 0 });
    expect(assessForm({ ...online, staged: new Map() })).toMatchObject({
      next: 'publish',
      published: 0,
    });
    expect(assessForm({ ...online, staged: new Map(), published: new Map() })).toMatchObject({
      next: 'online-only',
      staged: 0,
    });
    const held = {
      ...f,
      entry: { ...f.entry, past_sha256: sha },
      staged: new Map(),
      published: new Map(),
      check: { ...check, held: true, route: 'past-edition' as const },
    };
    expect(assessForm(held)).toMatchObject({ next: 'past-edition', verifiedAt: null });
    expect(assessForm({ ...held, check: { ...held.check, route: 'review-file' } })).toMatchObject({
      next: 'review-file',
      verifiedAt: null,
    });
  });
  it('counts every intended link, excludes placeholders and credits only an identical publication', () => {
    const f = fixture();
    const first = assessForm(f);
    expect(first).toMatchObject({
      staged: 2,
      published: 2,
      sameFile: 2,
      fillable: 0,
      offices: 2,
      closing: 1,
      deadline: '2027-01-11',
      next: 'field-map',
      movement: 'baseline',
      previousSuccess: 'browser-local',
      verifiedAt: stamp,
    });
    expect(JSON.stringify(first)).not.toContain('example.gov');
    const head = [...f.published][0];
    if (!head) throw Error('missing fixture');
    const [key, row] = head;
    f.published.set(key, { ...row, checked_at: '2026-12-17T01:00:00.000Z' });
    expect(assessForm({ ...f, previous: first })).toMatchObject({
      sameFile: 2,
      published: 1,
      next: 'publish',
      movement: 'unchanged',
    });
    f.published.set(key, { ...row, sha256: 'e'.repeat(64) });
    expect(assessForm({ ...f, previous: first })).toMatchObject({
      sameFile: 1,
      published: 1,
      next: 'publish',
      movement: 'lost',
    });
    expect(assessForm(f).previousSuccess).toBeNull();
    f.published.set(key, { ...row, jurisdiction_key: 'census:999999' });
    expect(assessForm(f).sameFile).toBe(1);
    f.published.set(key, { ...row, ballot_line: 'independent' });
    expect(assessForm(f).published).toBe(1);
  });
  it('refuses unrelated, partial, stale or failed receipts and never promotes a retained copy as fresh', () => {
    const f = fixture();
    const hit = assessForm(f);
    expect(assessForm({ ...f, complete: false })).toMatchObject({
      next: 'inspect-stage',
      previousSuccess: null,
    });
    expect(assessForm({ ...f, check: { ...f.check, source: 'f'.repeat(64) } })).toMatchObject({
      next: 'inspect-stage',
      previousSuccess: null,
    });
    expect(
      assessForm({ ...f, check: { ...f.check, retained: true, route: 'retry-local' } }),
    ).toMatchObject({ next: 'local-browser', previousSuccess: null });
    expect(
      assessForm({ ...f, previous: { ...hit, source: 'd'.repeat(64) }, published: new Map() }),
    ).toMatchObject({ movement: 'replaced', previousSuccess: null });
    expect(assessForm({ ...f, entry: { ...form, reviewed_sha256: 'd'.repeat(64) } })).toMatchObject(
      { next: 'inspect-stage', published: 0 },
    );
    expect(assessForm({ ...f, day: '2026-12-18' })).toMatchObject({
      next: 'inspect-stage',
      published: 0,
    });
    const key = [...f.staged.keys()][0];
    if (!key) throw Error('missing fixture');
    f.staged.delete(key);
    expect(assessForm(f)).toMatchObject({ next: 'inspect-stage', previousSuccess: null });
    f.staged.clear();
    expect(assessForm({ ...f, refusal: 'terms' })).toMatchObject({
      next: 'source-policy',
      previousSuccess: null,
    });
  });
  it('prioritizes losses, imminent filings and previously successful routes without adding any states', () => {
    const base = { ...assessForm(fixture()), next: 'local-browser' as const, deadline: null };
    const rows = [
      base,
      { ...base, state: 'NY', movement: 'lost' as const },
      { ...base, state: 'MI', deadline: '2026-12-21' },
      { ...base, state: 'CA', previousSuccess: null },
    ];
    const selected = ['CA', 'MD', 'OH', 'NY', 'MI'];
    expect(rankFormRun(selected, rows, true)).toEqual(['MI', 'NY', 'OH', 'CA', 'MD']);
    expect(rankFormRun(selected, rows, false)).toEqual(selected);
    expect(rankFormRun(['MD', 'CA'], rows, true)).toEqual(['CA', 'MD']);
  });
  it('ignores a stale plan, a changed edition or a manifest replacement', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: new Date(stamp) });
    const manifest = bucketKeys.bundleFile(version, 'manifest.json');
    const bytes = Buffer.from('test manifest');
    await bucket.putBytes(manifest, bytes, 'application/json');
    await bucket.putJson(
      bucketKeys.pointer('full'),
      { kind: 'full', version, manifest, published_at: stamp },
      BundlePointerSchema,
    );
    await bucket.putJson(
      FORM_REPORT,
      {
        day,
        version,
        manifest: createHash('sha256').update(bytes).digest('hex'),
        removed: 0,
        rows: [{ ...assessForm(fixture()), next: 'retry-cloud' as const }],
      },
      FormReportSchema,
    );
    const chosen = ['TX', 'OH'];
    expect(await orderFormRun(ctx, chosen, false)).toEqual(['OH', 'TX']);
    expect(await orderFormRun({ ...ctx, today: '2027-01-12' }, chosen, false)).toEqual(chosen);
    expect(await orderFormRun({ ...ctx, today: '2026-12-19' }, chosen, false)).toEqual(chosen);
    await bucket.putBytes(manifest, Buffer.from('changed bytes'), 'application/json');
    expect(await orderFormRun(ctx, chosen, false)).toEqual(chosen);
  });

  it('routes edition-guard alarms to past-edition/review-file and formats zero-PII summary lines', () => {
    const f = fixture();
    const staleAlarm = {
      state: 'OH',
      formId: form.id,
      title: form.title,
      reason: 'stale_edition' as const,
      detectedYear: 2026,
      nextElectionYear: 2027,
      listPageUrl: 'https://elections.example.gov/forms',
    };
    // Held and unpublished -> past-edition
    expect(
      assessForm({
        ...f,
        staged: new Map(),
        published: new Map(),
        check: { ...f.check, held: true, route: 'past-edition' },
        editionAlarm: staleAlarm,
      }),
    ).toMatchObject({ next: 'past-edition', staged: 0, published: 0 });
    // Still published -> publish (withdraw)
    expect(
      assessForm({
        ...f,
        staged: new Map(),
        check: { ...f.check, held: true, route: 'past-edition' },
        editionAlarm: staleAlarm,
      }),
    ).toMatchObject({ next: 'publish' });

    const lines = formEditionAlarmLines([staleAlarm]).join('\n');
    expect(lines).toContain('stale_edition=1');
    expect(lines).toContain('| OH | oh-example | stale_edition | 2026 | 2027 |');
  });
});
