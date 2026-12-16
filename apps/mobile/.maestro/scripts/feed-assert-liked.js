const scope = globalThis;
const origin = scope.API_ORIGIN === undefined ? 'http://localhost:8080' : scope.API_ORIGIN;
const target = scope.output.feed;
const response = scope.http.get(origin + '/v1/posts/' + target.postId, {
  headers: { 'X-OS-Client': 'ios/1.0.0', Authorization: 'Bearer ' + target.token },
});
if (response.status !== 200 || !scope.json(response.body).viewer.liked)
  throw new Error('The media gesture did not like the post');
