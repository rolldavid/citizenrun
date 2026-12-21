// Reads the post of output.repost as seed account 03 until it is in the state EXPECT names:
// "reposted" (reposted, and the count one above the start) or "undone" (not reposted, and the
// count back at the start); fails when it never is. Keeps the count the page should show in
// output.repost.count. Nothing read is printed.
const scope = globalThis;
const origin = scope.API_ORIGIN === undefined ? 'http://localhost:8080' : scope.API_ORIGIN;
const CLIENT = 'ios/1.0.0';
const ADDRESS = '198.51.100.3';
const TRIES = 20;
const state = scope.output.repost;
const want = scope.EXPECT;
if (want !== 'reposted' && want !== 'undone') throw new Error('EXPECT is reposted or undone');
const auth = {
  'X-OS-Client': CLIENT,
  'x-real-ip': ADDRESS,
  Authorization: 'Bearer ' + state.token,
};
function holds(view) {
  return want === 'reposted'
    ? view.viewer.reposted === true && view.counts.reposts === state.before + 1
    : view.viewer.reposted === false && view.counts.reposts === state.before;
}
let found = null;
for (let attempt = 0; attempt < TRIES && found === null; attempt += 1) {
  const read = scope.http.get(origin + '/v1/posts/' + state.postId, { headers: auth });
  if (read.status === 200) {
    const view = scope.json(read.body);
    if (holds(view)) found = view;
  }
}
if (found === null) {
  throw new Error(
    want === 'reposted' ? 'The repost was not stored' : 'The repost was not taken back',
  );
}
state.count = String(found.counts.reposts);
