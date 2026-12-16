// Retrieve the fixture user's first post before testing the media gesture.
const scope = globalThis;
const origin = scope.API_ORIGIN === undefined ? 'http://localhost:8080' : scope.API_ORIGIN;
const headers = { 'Content-Type': 'application/json', 'X-OS-Client': 'ios/1.0.0' };
function post(path, data) {
  const response = scope.http.post(origin + path, { headers, body: JSON.stringify(data) });
  if (response.status !== 200) throw new Error('Fixture sign-in failed');
  return scope.json(response.body);
}
const { pendingToken } = post('/v1/auth/email/start', { email: scope.EMAIL });
const { code } = post('/v1/dev/mailbox', { to: scope.EMAIL });
const { token } = post('/v1/auth/email/verify', { pendingToken, code, intent: 'sign_in' });
const auth = { 'X-OS-Client': 'ios/1.0.0', Authorization: 'Bearer ' + token };
const first = scope.json(scope.http.get(origin + '/v1/feed', { headers: auth }).body);
const item = first.items.find((entry) => entry.type === 'post' || entry.type === 'repost');
if (!item) throw new Error('No seeded media item');
const target = item.type === 'post' ? item.post : item.original;
if (target.viewer.liked) {
  const response = scope.http.delete(origin + '/v1/posts/' + target.id + '/like', {
    headers: auth,
  });
  if (response.status < 200 || response.status >= 300)
    throw new Error('Could not prepare the seeded like');
}
scope.output.feed = { postId: target.id, token };
