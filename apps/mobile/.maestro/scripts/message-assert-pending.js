// The requester of output.req still sees its declined request as waiting (E-MSG-03): a decline
// tells the sender nothing. Nothing read is printed.
const scope = globalThis;
const origin = scope.API_ORIGIN === undefined ? 'http://localhost:8080' : scope.API_ORIGIN;
const CLIENT = 'ios/1.0.0';
const state = scope.output.req;
const read = scope.http.get(origin + '/v1/conversations/' + state.conversationId, {
  headers: {
    'X-OS-Client': CLIENT,
    'x-real-ip': '198.51.100.' + String(Number(state.handle.slice(-2))),
    Authorization: 'Bearer ' + state.token,
  },
});
if (read.status !== 200) throw new Error('The requester could not read its conversation');
if (scope.json(read.body).state !== 'request_outgoing') {
  throw new Error('The declined request is no longer waiting for its sender');
}
