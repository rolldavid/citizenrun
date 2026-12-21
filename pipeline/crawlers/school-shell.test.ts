import { expect, it } from 'vitest';
import type { GoverningBodyRow } from '../crawl/registry-schema.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { SCHOOL_ASSETS, schoolPageUrl, schoolAsset } from '../lib/fetch/school-page.ts';
import { harness, cacheRaw, fetchedOk } from './discover.fixtures.ts';
import { indexRow } from './page-index.ts';
import {
  approvedSchoolPage,
  storedSchoolShell,
  renderedSchoolPage,
  visibleSchoolPage,
} from './school-shell.ts';
import { textSha256 } from './text-store.ts';

const today = '2026-06-01',
  now = new Date(today);
const site = 'https://district.example.test/',
  url = site + 'page/board-members';
const asset = 'https://' + SCHOOL_ASSETS[0] + '/app.js';
const shell =
  '<script>window.clientWorkStateTemp = "Board President"</script><script src="' +
  asset +
  '"></script>';
const body: GoverningBodyRow = {
  site,
  unit_key: 'census:990002',
  office_type_ids: ['school-board'],
  name: 'Board of Education',
  platform: 'apptegy',
  pages: [{ role: 'members', url, page_kind: 'roster' }],
  found_via: 'nces',
  read_on: today,
  terms: { url: null, read_on: today, decision: 'no_terms_found' },
};
it('limits document and resource types to public board paths and the approved static bundles', () => {
  expect(schoolPageUrl(site + 'o/district/page/board-of-education')).toBe(true);
  for (const wrong of [
    'broken',
    url + '?',
    url + '#',
    url + '-archive',
    url + '/login',
    url + '-meetings',
    url + '?key=test',
    url.replace('https', 'http'),
    url.replace('district', 'admin'),
    url.replace('district', 'a@district'),
  ])
    expect(schoolPageUrl(wrong)).toBe(false);
  expect(schoolAsset(asset, 'script')).toBe(true);
  expect(schoolAsset(asset.replace('.js', '.css'), 'stylesheet')).toBe(true);
  for (const wrong of [
    asset + '?',
    asset + '?p',
    asset.replace('.net/', '.net.example.test/'),
    asset.replace('app.js', 'image.png'),
  ])
    expect(schoolAsset(wrong, 'script')).toBe(false);
  expect(schoolAsset(asset, 'fetch')).toBe(false);
});
it('requires the matching recent registered jurisdiction, terms and raw digest with no visible text', async () => {
  const { bucket } = harness({}, now);
  const sha = await cacheRaw(bucket, shell, 'html');
  const row = indexRow(
    fetchedOk(url, sha, 'html'),
    undefined,
    body.unit_key,
    false,
    'window_empty',
    textSha256(''),
    now,
  );
  expect(approvedSchoolPage(body, 'members', url, row, today)).toBe(true);
  for (const other of [
    { site: 'https://other.example.test/' },
    { pages: [] },
    { unit_key: 'census:990001' },
    { office_type_ids: ['city-council'] },
    { read_on: '2026-06-02' },
    { terms: { ...body.terms, read_on: '2026-04-01' } },
  ])
    expect(approvedSchoolPage({ ...body, ...other }, 'members', url, row, today)).toBe(false);
  for (const changed of [
    { reason: 'challenge' },
    { checked_at: null },
    { status: 403 },
    { text_sha256: textSha256('Board members') },
    { host: 'untrusted.example.test' },
  ])
    expect(approvedSchoolPage(body, 'members', url, { ...row, ...changed }, today)).toBe(false);
  expect(await storedSchoolShell(bucket, row)).toBe(true);
  for (const bad of [
    shell.replace(asset, site + 'fake.js'),
    shell + '<main>Board members</main>',
    shell.replace('window.clientWorkStateTemp', 'unknown'),
  ]) {
    const digest = await cacheRaw(bucket, bad, 'html');
    expect(await storedSchoolShell(bucket, { ...row, raw_sha256: digest })).toBe(false);
  }
  await bucket.putBytes(bucketKeys.rawCache(sha, 'html'), Buffer.from(shell + ' '), 'text/html');
  expect(await storedSchoolShell(bucket, row)).toBe(false);
});
it('rejects script-only text, invisible content, redirects, wrong hashes and ordinary HTTP', async () => {
  const { bucket } = harness({}, now);
  const dom = shell + '<main><h1>Board Members</h1><p>President</p></main>';
  expect(visibleSchoolPage(shell, 'Board President')).toBe(false);
  expect(visibleSchoolPage(dom, 'Board Members')).toBe(false);
  expect(visibleSchoolPage(dom, 'Board Members\nPresident')).toBe(true);
  const page = fetchedOk(url, await cacheRaw(bucket, dom, 'html'), 'html');
  if (page.result.kind !== 'ok') throw new Error('missing test page');
  const browser = { ...page, result: { ...page.result, via: 'browser' as const } };
  expect(renderedSchoolPage(url, browser, dom)).toBe(true);
  expect(renderedSchoolPage(url, browser, dom + ' ')).toBe(false);
  expect(renderedSchoolPage(url, page, dom)).toBe(false);
  expect(
    renderedSchoolPage(url, { ...browser, result: { ...browser.result, finalUrl: site } }, dom),
  ).toBe(false);
  expect(renderedSchoolPage(url, null, null)).toBe(false);
});
