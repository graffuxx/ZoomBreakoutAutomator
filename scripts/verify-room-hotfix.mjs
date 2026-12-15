import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const room = { breakoutRoomId: "existing", name: "Existing room" };
const existing = { rooms: [room], state: "closed" };
const empty = { rooms: [], state: "closed" };
const sdkError = new Error("Temporary Zoom error");

function fixture(replies, capabilities = ["getBreakoutRoomList", "createBreakoutRooms",
  "configureBreakoutRooms", "openBreakoutRooms", "renameBreakoutRoom", "closeBreakoutRooms"]) {
  const calls = [];
  const zoom = {
    rooms: [room],
    ready: true,
    supportedApis: capabilities,
    sdk: {
      async getBreakoutRoomList() {
        calls.push("read");
        assert.ok(replies.length, "Unexpected read");
        const reply = await replies.shift();
        if (reply instanceof Error) throw reply;
        return reply;
      },
      async createBreakoutRooms() { calls.push("create"); },
      async configureBreakoutRooms() { calls.push("configure"); },
      async openBreakoutRooms() { calls.push("open"); },
      async renameBreakoutRoom() { calls.push("rename"); },
      async closeBreakoutRooms() { calls.push("close"); }
    }
  };
  const messages = [];
  const els = {
    messageTitle: {},
    messageText: { set textContent(value) { messages.push(value); } }
  };
  const context = vm.createContext({
    els, zoom, render() {}, activePreset: () => ({ rooms: ["Test room"] }),
    state: { options: {} }
  });
  vm.runInContext(
    source.slice(source.indexOf("function sanitizeRooms"), source.indexOf("function render()"))
    + source.slice(source.indexOf("async function refreshZoomRooms"), source.indexOf("els.presetSelect.addEventListener")),
    context
  );
  return { calls, messages, zoom, run: (code) => vm.runInContext(code, context) };
}

for (const response of [sdkError, null, {}, { rooms: [] }, { rooms: [], state: "open" }]) {
  for (const action of ["openRooms", "createRoomsInZoom", "renameRoomsInZoom"]) {
    const test = fixture([response]);
    await test.run(`${action}()`);
    assert.deepEqual(test.calls, ["read"]);
    assert.deepEqual(test.zoom.rooms, [room]);
    assert.equal(test.zoom.roomState, "Raumliste nicht lesbar");
  }
}

const missingApi = fixture([], ["createBreakoutRooms", "configureBreakoutRooms"]);
assert.equal(await missingApi.run("createRoomsInZoom()"), false);
assert.deepEqual(missingApi.calls, []);

const manualWithRooms = fixture([existing]);
assert.equal(await manualWithRooms.run("createRoomsInZoom()"), false);
assert.deepEqual(manualWithRooms.calls, ["read"]);

const openExisting = fixture([existing, { ...existing, state: "open" }]);
await openExisting.run("openRooms()");
assert.deepEqual(openExisting.calls, ["read", "open", "read"]);

const openEmpty = fixture([empty, empty, existing, { ...existing, state: "open" }]);
await openEmpty.run("openRooms()");
assert.deepEqual(openEmpty.calls, ["read", "read", "create", "configure", "read", "open", "read"]);

const roomsAppear = fixture([empty, existing]);
await roomsAppear.run("openRooms()");
assert.deepEqual(roomsAppear.calls, ["read", "read"]);

const createThenUnknown = fixture([empty, empty, sdkError]);
await createThenUnknown.run("openRooms()");
assert.deepEqual(createThenUnknown.calls, ["read", "read", "create", "configure", "read"]);

const close = fixture([existing]);
await close.run("closeRooms()");
assert.deepEqual(close.calls, ["close", "read"]);

let finishRead;
const pendingRead = new Promise((resolve) => { finishRead = resolve; });
const doubleClick = fixture([pendingRead, existing, { ...existing, state: "open" }]);
const pending = doubleClick.run('runAction({ dataset: {} }, "Open", openRooms)');
await doubleClick.run('runAction({ dataset: {} }, "Create", createRoomsInZoom)');
finishRead(existing);
await pending;
assert.deepEqual(doubleClick.calls, ["read", "open", "read"]);

console.log("Passed: unreadable and ambiguous lists, existing and empty rooms, double click, and closing.");
