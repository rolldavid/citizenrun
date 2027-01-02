import { phoneCore } from '@citizenrun/messaging/protected/core';
import type { NativeCore } from '@citizenrun/messaging/protected/core';
import type { PhoneCore } from '@citizenrun/messaging/protected';
import { requireOptionalNativeModule } from 'expo';
import Constants from 'expo-constants';
import { Directory, File } from 'expo-file-system';
import { Platform } from 'react-native';

import { phoneChats } from './phone';
import type { PhoneChats } from './phone';

// The phones' files alone import this. The module is in an app that was built with it (pnpm phone:core),
// and even then it is used only where the build says so, until it has been tried on real phones.

function isWanted(): boolean {
  const extra: unknown = Constants.expoConfig?.extra;
  return typeof extra === 'object' && extra !== null && Reflect.get(extra, 'phoneChats') === true;
}

function find(): PhoneCore | null {
  if (!isWanted()) return null;
  const module = requireOptionalNativeModule<NativeCore>('ProtectedCore');
  return module === null ? null : phoneCore(module);
}

/** The module of the encryption; null where this app has none, or does not use it yet. */
export const phoneModule: PhoneCore | null = find();

/** The private chats of this phone; null as above. */
export const onPhone: PhoneChats | null =
  phoneModule === null
    ? null
    : phoneChats({
        deviceClass: Platform.OS === 'android' ? 'android' : 'ios',
        core: phoneModule,
        namesIn: (folder) =>
          // The path of one of the systems has a space in it.
          new Directory(`file://${encodeURI(folder)}`)
            .list()
            .flatMap((entry) => (entry instanceof File ? [entry.name] : [])),
        openDatabase: async (name, folder) =>
          (await import('expo-sqlite')).openDatabaseAsync(name, { useNewConnection: true }, folder),
        deleteDatabase: async (name, folder) =>
          (await import('expo-sqlite')).deleteDatabaseAsync(name, folder),
      });
