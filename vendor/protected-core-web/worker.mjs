// The worker that holds the core of one device. A page sends the name of a call and its input, and gets
// an answer or a code. Keys stay in here: the key of the records lies in the browser's database, wrapped
// by a key that the browser itself does not give out.
import { indexedDB, crypto, self, URL, TextEncoder } from './browser.mjs';
import init, { Device } from './protected_core_web.js';

const CODE = /^[a-z_]+$/;
const coded = (code) => new Error(code);
let device = null;
let account = '';

const done = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(coded('keys_unavailable'));
  });
const keys = async (mode, work) => {
  const opening = indexedDB.open('protected-core', 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore('keys');
  const database = await done(opening);
  try {
    // The answer to a request says nothing of the disk: a key counts as stored when its transaction is
    // complete, and as strictly as the records it is for.
    const transaction = database.transaction('keys', mode, { durability: 'strict' });
    const completed = new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve(undefined);
      transaction.onabort = () => reject(coded('keys_unavailable'));
    });
    const [answer] = await Promise.all([done(work(transaction.objectStore('keys'))), completed]);
    return answer;
  } finally {
    database.close();
  }
};

/** The key of the records. A new one only for a device that has no records yet. */
async function keyOf(open, keep, hasRecords) {
  const fresh = () => crypto.getRandomValues(new Uint8Array(32));
  if (keep === 'session') {
    if (hasRecords) throw coded('keys_unavailable');
    return fresh();
  }
  const additionalData = new TextEncoder().encode(open);
  const kept = await keys('readonly', (store) => store.get(open));
  if (kept !== undefined) {
    const { wrap, iv, wrapped } = kept;
    try {
      const plain = crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData }, wrap, wrapped);
      return new Uint8Array(await plain);
    } catch {
      throw coded('state_damaged');
    }
  }
  if (hasRecords) throw coded('state_damaged');
  const key = fresh();
  const wrap = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, wrap, key);
  await keys('readwrite', (store) => store.put({ wrap, iv, wrapped }, open));
  return key;
}

const close = () => {
  device?.free();
  device = null;
};

async function answer({ name, input, keep }) {
  if (name === 'open') {
    if (device !== null) throw coded('internal');
    await init({ module_or_path: new URL('./protected_core_web_bg.wasm', import.meta.url) });
    const open = JSON.parse(input);
    account = open.account;
    const key = await keyOf(account, keep, open.records.length > 0);
    try {
      device = new Device(input, key);
    } finally {
      key.fill(0);
    }
    return device.device();
  }
  if (name === 'close') return close();
  if (name === 'erase') {
    close();
    return account === '' ? undefined : keys('readwrite', (store) => store.delete(account));
  }
  if (device === null) throw coded('internal');
  return device.call(name, input);
}

// One after the other, in the order in which they came.
let last = Promise.resolve();
self.onmessage = ({ data }) => {
  last = last.then(async () => {
    try {
      self.postMessage({ id: data.id, answer: await answer(data) });
    } catch (error) {
      const isCode = CODE.test(error?.message);
      // After anything else the memory cannot be trusted: this core answers nothing more.
      if (!isCode) device = null;
      self.postMessage({ id: data.id, error: isCode ? error.message : 'internal' });
    }
  });
};
