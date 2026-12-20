import { describe, it, expect } from 'vitest';
import { accessOf, checkedFormRoute, eligibleRecovery, formAccess } from './recovery.ts';
import type { Access } from './recovery.ts';
import type { FormEntry, FormStateRecord } from './collect.ts';
import type { FetchRequest } from '../lib/fetch/types.ts';

const url = 'https://elections.example.test/blank.pdf';
const entry: FormEntry = {
  id: 'zz-blank',
  title: 'Notice',
  kind: 'declaration',
  source_url: url,
  office_types: null,
  jurisdiction_key: null,
  ballot_line: null,
  field_map: null,
};
const time = '2026-12-18T00:00:00.000Z';
const record: FormStateRecord = {
  id: entry.id,
  source_url: url,
  sha256: null,
  etag: null,
  last_modified: null,
  validators: false,
  checked_at: null,
  origin: null,
  last_result: 'disallowed',
  last_attempt_at: time,
};
const defaults = {
  state: 'ZZ',
  entry,
  record,
  cloud: true,
  refusal: null,
  available: false,
  needsMap: false,
};
function receipt(reason: string, status: number | null = null, cloud = true) {
  const access: Access = { method: 'unavailable', reason, status };
  return formAccess({ ...defaults, cloud, access });
}
describe('form recovery routing', () => {
  it('separates access restrictions, link churn, rate limits and file changes', () => {
    expect(receipt('terms_unread').route).toBe('review-terms');
    expect(receipt('local_only').route).toBe('local-browser');
    expect(receipt('http_status', 410).route).toBe('replace-link');
    expect(receipt('http_status', 404).route).toBe('replace-link');
    expect(receipt('http_status', 429).route).toBe('retry-cloud');
    expect(receipt('challenge', 403).route).toBe('retry-local');
    expect(receipt('challenge', 403, false).route).toBe('owner');
    expect(receipt('too_large').route).toBe('review-file');
    const manual = accessOf({ kind: 'disallowed', reason: 'local_only', manualForm: true });
    expect(formAccess({ ...defaults, access: manual }).route).toBe('owner');
    expect(formAccess({ ...defaults, access: undefined, refusal: 'link_only' }).route).toBe(
      'source-policy',
    );
    const value = receipt('blocked_host');
    expect(JSON.stringify(value)).not.toContain(url);
    expect(value.links).toBe(1);
  });
  it('never treats a retained copy as a fresh observation and delays a repeat local attempt', () => {
    const value = formAccess({
      ...defaults,
      record: { ...record, checked_at: time, origin: 'fetched', sha256: 'a'.repeat(64) },
      available: true,
      access: accessOf({ kind: 'challenge', status: 403 }),
    });
    expect(value).toMatchObject({
      held: false,
      retained: true,
      checked_at: time,
      route: 'retry-local',
    });
    expect(eligibleRecovery(value, new Date('2026-12-20'))).toBe(false);
    expect(eligibleRecovery(value, new Date('2026-12-25'))).toBe(true);
    expect(eligibleRecovery(receipt('needs_browser', null, false), new Date(time))).toBe(false);
    expect(eligibleRecovery(receipt('needs_browser', null, false), new Date('2026-12-19'))).toBe(
      true,
    );
    expect(eligibleRecovery(receipt('local_only'), new Date('2026-12-17'))).toBe(false);
    for (const reason of ['daily_cap', 'host_cap', 'manual', 'terms_unread', 'too_large'])
      expect(eligibleRecovery(receipt(reason), new Date('2026-12-20'))).toBe(false);
  });
  it('rechecks an empty viewer response once after a reader upgrade but never a changed original', () => {
    const previous = { ...record, last_result: 'not_pdf' as const };
    const current = formAccess({
      ...defaults,
      record: previous,
      access: { method: 'browser-local', reason: 'ok', status: 200 },
    });
    const legacy = { ...current };
    delete legacy.pdf_reader;
    const now = new Date(time);
    expect(eligibleRecovery(legacy, now, previous)).toBe(true);
    expect(eligibleRecovery({ ...legacy, pdf_reader: 'original-file' }, now, previous)).toBe(true);
    expect(eligibleRecovery(current, now, previous)).toBe(false);
    expect(eligibleRecovery(legacy, now, { ...previous, sha256: 'b'.repeat(64) })).toBe(false);
    expect(eligibleRecovery({ ...legacy, method: 'http' }, now, previous)).toBe(false);
  });
  it('confines browser requests to explicitly registered blank form GETs', () => {
    const allow = new Set([url]);
    const request: FetchRequest = { url, class: 'adapter', formPdf: true };
    expect(checkedFormRoute(request, allow)).toBe(true);
    for (const requestUrl of [
      url + '?other',
      url + '#target',
      url.replace('https:', 'http:'),
      url.replace('https://', 'https://user@'),
    ]) {
      const urls = requestUrl.startsWith(url) ? allow : new Set([requestUrl]);
      expect(checkedFormRoute({ ...request, url: requestUrl }, urls)).toBe(false);
    }
    expect(checkedFormRoute({ url, class: 'adapter' }, allow)).toBe(false);
    expect(checkedFormRoute({ ...request, class: 'dataset' }, allow)).toBe(false);
    expect(checkedFormRoute({ ...request, headers: { 'X-Custom': 'value' } }, allow)).toBe(false);
    expect(checkedFormRoute({ ...request, method: 'POST' }, allow)).toBe(false);
  });
});
