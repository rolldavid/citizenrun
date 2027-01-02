import type { RoomView } from '@citizenrun/shared';
import { beforeEach, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import { showToast } from '@/ui/components/toast';

import type { GroupPanel } from '../view-models/room.types';

import { GroupLayer } from './group-layer';

const code = vi.hoisted(() => ({
  parts: null as { GroupInfo: () => string } | null,
  failed: false,
  retry: vi.fn(),
  asked: vi.fn(),
}));
vi.mock('./group-code', () => ({
  useGroupSheet: (wanted: boolean) => {
    code.asked(wanted);
    return code;
  },
}));
vi.mock('@/ui/components/toast', () => ({ showToast: vi.fn() }));

const onClose = vi.fn();
const panel: GroupPanel = { seq: 1, open: true, entry: 'members', onClose, onLeave: vi.fn() };
const draw = (): string | null =>
  renderWithProviders(<GroupLayer room={{} as RoomView} panel={panel} />).container.textContent;

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(code, { parts: null, failed: false });
});

it('asks for the sheet of a group with the press, and draws it once it is there', () => {
  expect(draw()).toBe('');
  expect(code.asked).toHaveBeenLastCalledWith(true);
  expect(onClose).not.toHaveBeenCalled();
  code.parts = { GroupInfo: () => 'the sheet' };
  expect(draw()).toBe('the sheet');
});

it('closes and says so where the code did not come, so that the next press asks again', () => {
  code.failed = true;
  expect(draw()).toBe('');
  expect(vi.mocked(showToast).mock.calls[0]?.[0]).toMatchObject({ kind: 'error' });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(code.retry).toHaveBeenCalledTimes(1);
});
