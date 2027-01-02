import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as OnPhone from './on-phone';

const build = vi.hoisted(() => ({
  extra: {},
  module: null as object | null,
  asked: [] as string[],
  listed: [] as string[],
}));
vi.mock('expo-constants', () => ({
  default: {
    get expoConfig() {
      return { extra: build.extra };
    },
  },
}));
vi.mock('expo', () => ({
  requireOptionalNativeModule: (name: string) => {
    build.asked.push(name);
    return build.module;
  },
}));
vi.mock('expo-file-system', () => {
  class File {
    readonly name: string;
    constructor(name: string) {
      this.name = name;
    }
  }
  class Directory {
    readonly uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    list(): (File | Directory)[] {
      build.listed.push(this.uri);
      return [new File('ada.db'), new File('ada.db-wal'), new Directory('file:///other.db')];
    }
  }
  return { File, Directory };
});
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));

const load = (): Promise<typeof OnPhone> => {
  vi.resetModules();
  return import('./on-phone');
};

beforeEach(() => {
  build.extra = { phoneChats: true };
  build.module = {
    storeDirectory: () => Promise.resolve({ answer: '/data/Application Support/protected' }),
  };
  build.asked = [];
  build.listed = [];
});

describe('the module of the encryption', () => {
  it.each([undefined, false, 'true', 1])(
    'is not asked for in a build that says %o of it',
    async (said) => {
      build.extra = { phoneChats: said };
      expect(await load()).toMatchObject({ onPhone: null, phoneModule: null });
      expect(build.asked).toEqual([]);
    },
  );

  it('may be missing in an app that was built without it', async () => {
    build.module = null;
    expect(await load()).toMatchObject({ onPhone: null, phoneModule: null });
  });

  it('says whose chats this phone has, by the files alone', async () => {
    const { onPhone } = await load();
    expect(build.asked).toEqual(['ProtectedCore']);
    expect(await onPhone?.accounts()).toEqual(['ada']);
    expect(build.listed).toEqual(['file:///data/Application%20Support/protected']);
    expect(onPhone?.parts('ada').deviceClass).toBe('android');
  });
});
