import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { storage } from '@/platform/storage';

import {
  forgetOwnList,
  isAnotherList,
  keepOwnListOf,
  noteOwnList,
  noteOwnStart,
} from './own-list-note';

const ANN = '01890000-0000-7000-8000-0000000077a1';
const BEN = '01890000-0000-7000-8000-0000000077a2';
const FIRST = { account: ANN, starts: 'the-first-list' };
const SECOND = { account: ANN, starts: 'the-second-list' };
const held = () => storage.get('privateChats.ownList');

beforeEach(forgetOwnList);
afterEach(() => {
  vi.restoreAllMocks();
});

describe('which list of devices this browser knew', () => {
  it('another list of the same person is told apart, and nothing is said where none was known', async () => {
    expect(await isAnotherList(FIRST)).toBe(false);
    await noteOwnList(FIRST);
    expect(await isAnotherList(FIRST)).toBe(false);
    expect(await isAnotherList(SECOND)).toBe(true);
    // Of anybody else this browser knows nothing.
    expect(await isAnotherList({ ...SECOND, account: BEN })).toBe(false);
    await noteOwnList(SECOND);
    expect(await isAnotherList(SECOND)).toBe(false);
    expect(await isAnotherList(FIRST)).toBe(true);
  });

  it('holds hashes alone, and nothing alike in two browsers', async () => {
    await noteOwnList(FIRST);
    const one = held();
    expect(JSON.stringify(one)).not.toContain(ANN);
    expect(JSON.stringify(one)).not.toContain(FIRST.starts);
    // In the same browser it stays the same.
    await noteOwnList(FIRST);
    expect(held()).toEqual(one);
    forgetOwnList();
    await noteOwnList(FIRST);
    expect(held()?.of).not.toBe(one?.of);
    expect(held()?.lists).not.toEqual(one?.lists);
  });

  it('a list begun here counts beside the one before, until it is known that it stands', async () => {
    await noteOwnList(FIRST);
    await noteOwnStart(SECOND);
    expect(await isAnotherList(FIRST)).toBe(false);
    expect(await isAnotherList(SECOND)).toBe(false);
    await noteOwnStart({ ...SECOND, starts: 'a-third-list' });
    expect(held()?.lists).toHaveLength(2);
    await noteOwnList(SECOND);
    expect(await isAnotherList(FIRST)).toBe(true);
  });

  it('goes as somebody else signs in, and stays for the same person', async () => {
    await noteOwnList(FIRST);
    await keepOwnListOf(ANN);
    expect(held()).not.toBeNull();
    await keepOwnListOf(BEN);
    expect(held()).toBeNull();
  });

  it('a tab whose session another tab has replaced writes nothing', async () => {
    await noteOwnList(FIRST);
    const before = held();
    vi.spyOn(storage, 'isSessionElsewhere').mockReturnValue(true);
    await noteOwnList({ account: BEN, starts: 'a-list' });
    await noteOwnStart({ account: BEN, starts: 'a-list' });
    expect(held()).toEqual(before);
  });
});
