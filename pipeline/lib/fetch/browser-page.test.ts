import { expect, it } from 'vitest';
import { postBackFields } from './browser.ts';

it('submits only the visible publisher form action and opaque WebForms controls to its origin', () => {
  const opts = {
    pageUrl: 'https://example.org/reports/list.aspx',
    state: 'ZZ',
    controlId: 'download',
    eventTarget: 'form$download',
    buttonText: 'Download report',
    relativeAction: 'File.aspx?report=public&type=excel',
    maxBytes: 100,
  };
  const html =
    '<form method="post" action="./list.aspx"><a id="download" href=\'javascript:WebForm_DoPostBackWithOptions(new WebForm_PostBackOptions("form$download", "", false, "", "File.aspx?report=public&amp;type=excel", false, true))\'>Download report</a><input type="hidden" name="__VIEWSTATE" value="opaque"><input name="other" value="ignored"></form>';
  const post = postBackFields(html, opts);
  expect(post?.url).toBe('https://example.org/reports/File.aspx?report=public&type=excel');
  expect(Object.fromEntries(new URLSearchParams(post?.body))).toEqual({
    __VIEWSTATE: 'opaque',
    __EVENTTARGET: 'form$download',
    __EVENTARGUMENT: '',
  });
  for (const bad of [
    html + html,
    html.replace('form$download', 'form$delete'),
    html.replace('public', 'other'),
    html.replace('File.aspx', 'https://other.example/'),
    html.replace('other', 'other" type="password'),
    html.replace('post', 'get'),
    html.replace('__VIEWSTATE', 'unknown'),
    html.replace('Download report', 'Different'),
    html.replace('true))', 'true));other()'),
  ])
    expect(postBackFields(bad, opts)).toBeNull();
  expect(
    postBackFields(html, { ...opts, relativeAction: 'https://elsewhere.example/' }),
  ).toBeNull();
});
