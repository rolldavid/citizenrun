import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';

import { FIXTURE_USER_ID } from '@/lib/view-models/__fixtures__/common';
import { storageFake } from '@/test/platform/storage';

import type { ReminderKind } from './reminder-rhythm';
import { useReminder } from './use-reminder';

const BOTH: readonly ReminderKind[] = ['chats', 'email'];
const OTHER_ID = '01890000-0000-7000-8000-0000000064a2';

beforeEach(() => {
  storageFake.reset();
});

function shown(person: string | null, due: readonly ReminderKind[]) {
  return renderHook(({ needs }) => useReminder(person, needs), { initialProps: { needs: due } });
}

it('stands until it is closed, and is not there again on the same day', () => {
  const first = shown(FIXTURE_USER_ID, BOTH);
  expect(first.result.current?.kind).toBe('chats');
  // Looked at and not closed, it is there again on the next page.
  first.unmount();
  const { result, unmount } = shown(FIXTURE_USER_ID, BOTH);
  expect(result.current?.kind).toBe('chats');
  act(() => {
    result.current?.onDone();
  });
  expect(result.current).toBeNull();
  unmount();
  expect(shown(FIXTURE_USER_ID, BOTH).result.current).toBeNull();
  expect(shown(OTHER_ID, ['email']).result.current?.kind).toBe('email');
});

it('leaves once it is not needed any more, and nothing takes its place on that day', () => {
  const { result, rerender } = shown(FIXTURE_USER_ID, BOTH);
  expect(result.current?.kind).toBe('chats');
  rerender({ needs: ['email'] });
  expect(result.current).toBeNull();
  rerender({ needs: [] });
  expect(result.current).toBeNull();
});

it('is nothing before it is known who is here', () => {
  expect(shown(null, BOTH).result.current).toBeNull();
});
