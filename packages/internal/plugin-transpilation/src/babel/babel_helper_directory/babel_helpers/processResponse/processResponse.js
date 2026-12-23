/* @minVersion 8.1.0 */

export default function _processResponse(responseP, method, map) {
  return responseP.then(function (response) {
    if (response.ok) {
      response = response[method]();
      return map ? response.then(map) : response;
    }
    throw TypeError(
      "Fetch failed: " + response.status + " " + response.statusText,
    );
  });
}
