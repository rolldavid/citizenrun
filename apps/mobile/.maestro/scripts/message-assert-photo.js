// Reads the newest message of the conversation of output.msg as seed account 03 until it is the
// phone account's photo, delivered; fails when it never is. Nothing read is printed.
const scope = globalThis;
const origin = scope.API_ORIGIN === undefined ? 'http://localhost:8080' : scope.API_ORIGIN;
const CLIENT = 'ios/1.0.0';
const ADDRESS = '198.51.100.3';
const TRIES = 20;
const state = scope.output.msg;
const auth = {
  'X-OS-Client': CLIENT,
  'x-real-ip': ADDRESS,
  Authorization: 'Bearer ' + state.token,
};
const path = '/v1/conversations/' + state.conversationId + '/messages?limit=1';
let delivered = false;
for (let attempt = 0; attempt < TRIES && !delivered; attempt += 1) {
  const read = scope.http.get(origin + path, { headers: auth });
  if (read.status === 200) {
    const newest = scope.json(read.body).items[0];
    delivered =
      newest !== undefined &&
      newest.senderId === state.phoneUserId &&
      newest.photo !== null &&
      newest.status === 'sent';
  }
}
if (!delivered) throw new Error('The photo message was not delivered');
