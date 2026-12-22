// Seed account 03 signs in through the API and finds its seed conversation with seed account 02,
// the phone's account; output.msg keeps the session, the conversation, the phone account's id and
// the two sentences of this run, which carry the time so a rerun on the same stack cannot pass on
// an older message. Nothing read is printed.
const scope = globalThis;
const origin = scope.API_ORIGIN === undefined ? 'http://localhost:8080' : scope.API_ORIGIN;
const CLIENT = 'ios/1.0.0';
const HANDLE = 'seed_user_03';
const EMAIL = HANDLE + '@example.test';
// The client address of this seed account, so per-address limits count it as one person.
const ADDRESS = '198.51.100.3';
const MAILBOX_TRIES = 20;
const json = { 'Content-Type': 'application/json', 'X-OS-Client': CLIENT, 'x-real-ip': ADDRESS };
function post(path, data) {
  return scope.http.post(origin + path, { headers: json, body: JSON.stringify(data) });
}
const started = post('/v1/auth/email/start', { email: EMAIL });
if (started.status !== 200) throw new Error('Fixture sign-in failed');
const { pendingToken } = scope.json(started.body);
let code = null;
for (let attempt = 0; attempt < MAILBOX_TRIES && code === null; attempt += 1) {
  const mail = post('/v1/dev/mailbox', { to: EMAIL });
  if (mail.status === 200) code = scope.json(mail.body).code;
}
if (code === null) throw new Error('No sign-in code reached the dev mailbox');
const verified = post('/v1/auth/email/verify', { pendingToken, code, intent: 'sign_in' });
if (verified.status !== 200) throw new Error('Fixture sign-in failed');
const { token } = scope.json(verified.body);
const auth = { 'X-OS-Client': CLIENT, 'x-real-ip': ADDRESS, Authorization: 'Bearer ' + token };
const profile = scope.http.get(origin + '/v1/users/seed_user_02', { headers: auth });
if (profile.status !== 200) throw new Error('Could not read the phone account');
const phoneUserId = scope.json(profile.body).id;
const found = scope.http.get(origin + '/v1/conversations/with/' + phoneUserId, { headers: auth });
if (found.status !== 200) throw new Error('Could not look the conversation up');
const { conversation } = scope.json(found.body);
if (!conversation || conversation.state !== 'active') {
  throw new Error('The seed conversation of accounts 03 and 02 is missing');
}
const now = Date.now();
scope.output.msg = {
  token,
  conversationId: conversation.id,
  phoneUserId,
  hello: 'Hello from the phone ' + now + '.',
  reply: 'Reply from the API ' + now + '.',
};
