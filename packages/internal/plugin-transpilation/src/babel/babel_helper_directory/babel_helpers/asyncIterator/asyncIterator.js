/* @minVersion 7.15.9 */

export default function _asyncIterator(iterable) {
  var method,
    async,
    sync,
    retry = 2;

  if (typeof Symbol !== "undefined") {
    async = Symbol.asyncIterator;
    sync = Symbol.iterator;
  }

  while (retry--) {
    if (async && (method = iterable[async]) != null) {
      return method.call(iterable);
    }
    if (sync && (method = iterable[sync]) != null) {
      return new AsyncFromSyncIterator(method.call(iterable));
    }

    async = "@@asyncIterator";
    sync = "@@iterator";
  }

  throw new TypeError("Object is not async iterable");
}

// AsyncFromSyncIterator is actually a class that implements AsyncIterator interface

// Actual implementation of AsyncFromSyncIterator starts here
// class only exists in ES6, so we need to use the old school way
function AsyncFromSyncIterator(s) {
  AsyncFromSyncIterator = function (s) {
    this.s = s;
    this.n = s.next;
  };
  AsyncFromSyncIterator.prototype = {
    /* SyncIterator */ s: null,
    /* SyncIterator.[[Next]] */ n: null,
    next: function () {
      return AsyncFromSyncIteratorContinuation(
        this.n.apply(this.s, arguments),
        this.s,
      );
    },
    return: function (value) {
      var ret = this.s["return"];
      if (ret === undefined) {
        return Promise.resolve({
          value: value,
          done: true,
        });
      }
      return AsyncFromSyncIteratorContinuation(ret.apply(this.s, arguments));
    },
    throw: function () {
      var s = this.s;
      var thr = s["throw"];
      if (thr === undefined) {
        // The sync iterator has no "throw": close it, then reject with a
        // TypeError for the protocol violation. If "return" throws, reject
        // with that error instead.
        return new Promise(function (_, reject) {
          closeSyncIterator(s);
          reject(
            new TypeError("The iterator does not provide a 'throw' method"),
          );
        });
      }
      return AsyncFromSyncIteratorContinuation(thr.apply(s, arguments), s);
    },
  };

  // "s" is the sync iterator to close if the value rejects. It is omitted
  // for "return", since the iterator is already being closed.
  function AsyncFromSyncIteratorContinuation(r, s) {
    // This step is _before_ calling AsyncFromSyncIteratorContinuation in the spec.
    if (Object(r) !== r) {
      return Promise.reject(new TypeError(r + " is not an object."));
    }

    var done = r.done,
      value = r.value,
      p;
    try {
      p = Promise.resolve(value);
    } catch (e) {
      // If PromiseResolve throws, close the iterator synchronously.
      if (s && !done) {
        try {
          closeSyncIterator(s);
        } catch (_) {}
      }
      return Promise.reject(e);
    }
    return p.then(
      function (value) {
        return { value: value, done: done };
      },
      s && !done
        ? function (e) {
            // Close the sync iterator, ignoring any error from "return",
            // then reject with the original error.
            try {
              closeSyncIterator(s);
            } catch (_) {}
            throw e;
          }
        : undefined,
    );
  }

  // Callers that must keep their original error wrap this in a try/catch.
  function closeSyncIterator(s) {
    var ret = s["return"];
    if (ret != null) ret.call(s);
  }

  return new AsyncFromSyncIterator(s);
}
