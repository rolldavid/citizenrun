// Seed account 03 signs in through the API and takes back any repost it made of seed account 02's
// newest post, so the flow starts with none; the post's id, the session and the repost count the
// flow starts from go to output.repost. The post is the seed fact postOfSeed02, or, while the job
// passes no such fact, the newest live post E-USR-02 lists. Nothing read is printed.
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
let postId = typeof scope.postOfSeed02 === 'string' ? scope.postOfSeed02 : '';
if (postId === '') {
  const listed = scope.http.get(origin + '/v1/users/seed_user_02/posts', { headers: auth });
  if (listed.status !== 200) throw new Error('Could not list the seeded posts');
  const newest = scope.json(listed.body).items.find((entry) => entry.status === 'live');
  if (!newest) throw new Error('Seed account 02 has no live post');
  postId = newest.id;
}
const undone = scope.http.delete(origin + '/v1/posts/' + postId + '/repost', { headers: auth });
if (undone.status !== 200) throw new Error('Could not take back an earlier repost');
const read = scope.http.get(origin + '/v1/posts/' + postId, { headers: auth });
if (read.status !== 200) throw new Error('Could not read the post');
scope.output.repost = { token, postId, before: scope.json(read.body).counts.reposts };
