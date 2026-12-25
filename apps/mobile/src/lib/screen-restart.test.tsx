import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { linksFake } from '@/test/platform/links';

import { useScreenRestart } from './screen-restart';

let stub: ApiStub;

beforeEach(() => {
  linksFake.reset();
  stub = installApiStub([{ method: 'POST', path: '/v1/client-errors', reply: json(202, {}) }]);
  configureTestApiClient();
});

afterEach(() => {
  linksFake.reset();
});

it('keeps each page as it opens, and reports nothing on a plain start', () => {
  const hook = renderHook(
    (at: { path: string; route: string | null }) => {
      useScreenRestart(at.path, at.route, true);
    },
    { initialProps: { path: '/home', route: '/home' } },
  );
  hook.rerender({ path: '/office/x', route: '/office/[slug]' });
  expect(linksFake.calls.filter((call) => call.op === 'keepPlace')).toEqual([
    { op: 'keepPlace', path: '/home', route: '/home' },
    { op: 'keepPlace', path: '/office/x', route: '/office/[slug]' },
  ]);
  expect(stub.requests).toEqual([]);
});

it('reports a restart once, by its class, its code and its route pattern', async () => {
  linksFake.scriptRestart({ name: 'IllegalStateException', route: '/c/[slug]' });
  const { rerender } = renderHook(
    ({ started }: { started: boolean }) => {
      useScreenRestart('/c/x', '/c/[slug]', started);
    },
    { initialProps: { started: false } },
  );
  await Promise.resolve();
  expect(stub.requests).toEqual([]);

  rerender({ started: true });
  rerender({ started: false });
  rerender({ started: true });
  await Promise.resolve();
  expect(stub.requests).toHaveLength(1);
  expect(stub.requests[0]?.body).toMatchObject({
    name: 'IllegalStateException',
    code: 'app.screen_restarted',
    route: '/c/[slug]',
    component: null,
    frames: [],
  });
  expect(JSON.stringify(stub.requests[0]?.body)).not.toContain('/c/x');
});
