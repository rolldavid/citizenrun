// The first account of a fixed pool that has never written to the phone's account, and may only
// ask (E-MSG-13: no conversation, a request to start one), sends it one request through the API
// (E-MSG-02). output.req keeps its session, the conversation and its handle. Fails when the pool is
// used up: a freshly seeded stack has every account again. Nothing read is printed.
const scope = globalThis;
const origin = scope.API_ORIGIN === undefined ? 'http://localhost:8080' : scope.API_ORIGIN;
const CLIENT = 'ios/1.0.0';
const MAILBOX_TRIES = 20;
const POOL = [
  'seed_user_33',
  'seed_user_34',
  'seed_user_36',
  'seed_user_37',
  'seed_user_38',
  'seed_user_39',
  'seed_user_31',
  'seed_user_32',
];
const BODY = 'A request to decline.';
const target = scope.output.msg.phoneUserId;
// The client address of a seed account, from its number, so per-address limits count each as one.
function addressOf(handle) {
  return '198.51.100.' + String(Number(handle.slice(-2)));
}
function signIn(handle) {
  const email = handle + '@example.test';
  const headers = {
    'Content-Type': 'application/json',
    'X-OS-Client': CLIENT,
    'x-real-ip': addressOf(handle),
  };
  const post = (path, data) =>
    scope.http.post(origin + path, { headers, body: JSON.stringify(data) });
  const started = post('/v1/auth/email/start', { email });
  if (started.status !== 200) throw new Error('Fixture sign-in failed');
  const { pendingToken } = scope.json(started.body);
  let code = null;
  for (let attempt = 0; attempt < MAILBOX_TRIES && code === null; attempt += 1) {
    const mail = post('/v1/dev/mailbox', { to: email });
    if (mail.status === 200) code = scope.json(mail.body).code;
  }
  if (code === null) throw new Error('No sign-in code reached the dev mailbox');
  const verified = post('/v1/auth/email/verify', { pendingToken, code, intent: 'sign_in' });
  if (verified.status !== 200) throw new Error('Fixture sign-in failed');
  return scope.json(verified.body).token;
}
function hexDigits(count) {
  let digits = '';
  for (let index = 0; index < count; index += 1) {
    digits += Math.floor(Math.random() * 16).toString(16);
  }
  return digits;
}
// A version 7 uuid: the time in milliseconds in its first twelve hex digits, the version 7, the
// variant bits 10, and the rest random.
function newId() {
  const time = Date.now().toString(16).padStart(12, '0');
  const variant = (8 + Math.floor(Math.random() * 4)).toString(16);
  return (
    time.slice(0, 8) +
    '-' +
    time.slice(8, 12) +
    '-7' +
    hexDigits(3) +
    '-' +
    variant +
    hexDigits(3) +
    '-' +
    hexDigits(12)
  );
}
let request = null;
for (let index = 0; index < POOL.length && request === null; index += 1) {
  const handle = POOL[index];
  const token = signIn(handle);
  const auth = {
    'Content-Type': 'application/json',
    'X-OS-Client': CLIENT,
    'x-real-ip': addressOf(handle),
    Authorization: 'Bearer ' + token,
  };
  const found = scope.http.get(origin + '/v1/conversations/with/' + target, { headers: auth });
  if (found.status !== 200) throw new Error('Could not look the conversation up');
  const lookup = scope.json(found.body);
  if (lookup.conversation === null && lookup.startMode === 'request') {
    const started = scope.http.post(origin + '/v1/conversations', {
      headers: auth,
      body: JSON.stringify({ userId: target, message: { id: newId(), body: BODY } }),
    });
    if (started.status !== 201) throw new Error('The request was not sent');
    request = { token, conversationId: scope.json(started.body).conversation.id, handle };
  }
}
if (request === null) {
  throw new Error('No account of the pool can still send a first request; reseed the stack');
}
scope.output.req = request;
