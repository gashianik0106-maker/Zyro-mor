"use strict";

// Stand-ins for the web stack inside the isolated protection worker.
//
// Every build runs in a short-lived child process. That child only compiles Lua:
// it never serves a request, opens a session or talks to PostgreSQL, yet loading
// express, express-session, axios and pg there costs roughly 30 MB of resident
// memory per build. On a 512 MB host that is memory the compiler cannot use, so
// the worker gets inert versions of those modules instead. The web server always
// loads the real ones (see the guard in server.js).

/** A callable object where every property is another inert callable. */
function inert() {
  const target = function () {};
  return new Proxy(target, {
    get(_target, prop) {
      // Never look like a thenable: an accidental `await` must resolve to this
      // object instead of hanging.
      if (prop === "then") return undefined;
      if (prop === "toString" || prop === "valueOf") return () => "";
      if (prop === Symbol.toPrimitive) return () => "";
      if (prop === Symbol.iterator) return undefined;
      return inert();
    },
    set() { return true; },
    apply() { return inert(); },
    construct() { return inert(); },
  });
}

/** Express middleware stand-in: pass through when a handler calls next(). */
function middleware() {
  return function (req, res, next) {
    if (typeof next === "function") next();
  };
}

function expressStub() {
  const app = inert();
  return app;
}
expressStub.json = middleware;
expressStub.urlencoded = middleware;
expressStub.raw = middleware;
expressStub.text = middleware;
expressStub.static = middleware;
expressStub.Router = () => inert();

function sessionStub() {
  return middleware();
}
// server.js subclasses session.Store for its PostgreSQL session table.
class SessionStoreStub {
  get(_sid, callback) { if (typeof callback === "function") callback(null, null); }
  set() {}
  destroy() {}
  touch() {}
  length(callback) { if (typeof callback === "function") callback(null, 0); }
  clear() {}
  all(callback) { if (typeof callback === "function") callback(null, []); }
}
sessionStub.Store = SessionStoreStub;

function poolStub() {
  const unavailable = () => Promise.reject(new Error("database is not available in the protection worker"));
  return {
    on() { return this; },
    once() { return this; },
    removeListener() { return this; },
    query: unavailable,
    connect: unavailable,
    end: () => Promise.resolve(),
    totalCount: 0,
    idleCount: 0,
    waitingCount: 0,
  };
}

function pgStub() {
  const Pool = function Pool() { return poolStub(); };
  const Client = function Client() { return poolStub(); };
  return { Pool, Client, types: { setTypeParser() {} } };
}

const STUBS = {
  express: expressStub,
  "express-session": sessionStub,
  axios: inert(),
  pg: pgStub(),
};

/** Return the worker stand-in for a module name, or throw for an unknown one. */
module.exports = function protectionStub(name) {
  if (!Object.prototype.hasOwnProperty.call(STUBS, name)) {
    throw new Error(`No protection-worker stand-in for ${name}`);
  }
  return STUBS[name];
};
