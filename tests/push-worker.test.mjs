import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const script = readFileSync(new URL("../public/push-worker.js", import.meta.url), "utf8");

function startWorker(windows = []) {
  const actions = [];
  const listeners = new Map();
  const scope = "https://freshsave.example/preview/";
  runInNewContext(script, {
    URL,
    self: {
      addEventListener: (name, listener) => listeners.set(name, listener),
      registration: {
        scope,
        showNotification: async (title, options) => actions.push([title, options]),
      },
      clients: {
        matchAll: async () => windows,
        openWindow: async (href) => actions.push(href),
      },
    },
  });
  return {
    actions,
    async dispatch(name, event) {
      let pending;
      listeners.get(name)({ ...event, waitUntil: (work) => { pending = work; } });
      assert.ok(pending);
      await pending;
    },
  };
}

test("push shows an alert even if its payload cannot be parsed", async () => {
  const worker = startWorker();
  await worker.dispatch("push", { data: { json: () => { throw new Error("invalid JSON"); } } });
  assert.equal(worker.actions[0][0], "FreshSave");
  assert.equal(worker.actions[0][1].icon, "https://freshsave.example/preview/favicon.png");
});

test("a pickup alert focuses an existing tab on the reservation route", async () => {
  const navigation = [];
  const worker = startWorker([{
    url: "https://freshsave.example/preview/#/inventory",
    navigate: async (href) => {
      navigation.push(href);
      return { focus: async () => navigation.push("focused") };
    },
  }]);
  await worker.dispatch("notificationclick", {
    notification: { data: { href: "/reservation/test-booking" }, close: () => navigation.push("closed") },
  });
  assert.deepEqual(navigation, ["closed", "https://freshsave.example/preview/#/reservation/test-booking", "focused"]);
});

test("an unrecognized alert URL opens the notifications page on the same origin", async () => {
  const worker = startWorker();
  await worker.dispatch("notificationclick", {
    notification: { data: { href: "https://example.com" }, close() {} },
  });
  assert.deepEqual(worker.actions, ["https://freshsave.example/preview/#/notifications"]);
});
