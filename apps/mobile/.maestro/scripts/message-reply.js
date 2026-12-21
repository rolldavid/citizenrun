// Seed account 03 answers in the conversation of output.msg through the API (E-MSG-05), with a
// version 7 id made here: the scripts cannot import a module. Nothing read is printed.
const scope = globalThis;
const origin = scope.API_ORIGIN === undefined ? 'http://localhost:8080' : scope.API_ORIGIN;
const CLIENT = 'ios/1.0.0';
const ADDRESS = '198.51.100.3';
const state = scope.output.msg;
// A version 7 uuid: the time in milliseconds in its first twelve hex digits, the version 7, the
// variant bits 10, and the rest random.
function hexDigits(count) {
  let digits = '';
  for (let index = 0; index < count; index += 1) {
    digits += Math.floor(Math.random() * 16).toString(16);
  }
  return digits;
}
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
const sent = scope.http.post(origin + '/v1/conversations/' + state.conversationId + '/messages', {
  headers: {
    'Content-Type': 'application/json',
    'X-OS-Client': CLIENT,
    'x-real-ip': ADDRESS,
    Authorization: 'Bearer ' + state.token,
  },
  body: JSON.stringify({ id: newId(), body: state.reply }),
});
if (sent.status !== 201 && sent.status !== 200) throw new Error('The reply was not sent');
