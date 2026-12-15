const STORAGE_KEY = "zoom-breakout-automator:v1";

const REQUIRED_CAPABILITIES = [
  "config",
  "getSupportedJsApis",
  "getUserContext",
  "getBreakoutRoomList",
  "createBreakoutRooms",
  "configureBreakoutRooms",
  "openBreakoutRooms",
  "closeBreakoutRooms",
  "renameBreakoutRoom",
  "onMeetingConfigChanged"
];

const DEFAULT_STATE = {
  activePresetId: "seminar",
  presets: [
    {
      id: "seminar",
      name: "Seminar",
      rooms: ["Gruppe 1", "Gruppe 2", "Gruppe 3", "Gruppe 4"]
    }
  ],
  options: {
    allowParticipantsChooseRoom: true,
    automaticallyMoveParticipantsIntoRooms: true,
    countDown: 60
  }
};

const storage = (() => {
  let fallback = "";
  try {
    const testKey = `${STORAGE_KEY}:test`;
    window.localStorage.setItem(testKey, "1");
    window.localStorage.removeItem(testKey);
    return {
      persistent: true,
      get: () => window.localStorage.getItem(STORAGE_KEY),
      set: (value) => window.localStorage.setItem(STORAGE_KEY, value)
    };
  } catch {
    return {
      persistent: false,
      get: () => fallback,
      set: (value) => {
        fallback = value;
      }
    };
  }
})();

const els = {
  connectionBadge: document.querySelector("#connectionBadge"),
  activePresetLabel: document.querySelector("#activePresetLabel"),
  roomCountLabel: document.querySelector("#roomCountLabel"),
  zoomStateLabel: document.querySelector("#zoomStateLabel"),
  presetSelect: document.querySelector("#presetSelect"),
  newPresetBtn: document.querySelector("#newPresetBtn"),
  presetNameInput: document.querySelector("#presetNameInput"),
  addRoomBtn: document.querySelector("#addRoomBtn"),
  roomsList: document.querySelector("#roomsList"),
  syncBtn: document.querySelector("#syncBtn"),
  renameBtn: document.querySelector("#renameBtn"),
  openBtn: document.querySelector("#openBtn"),
  closeBtn: document.querySelector("#closeBtn"),
  chooseRoomToggle: document.querySelector("#chooseRoomToggle"),
  autoMoveToggle: document.querySelector("#autoMoveToggle"),
  countdownInput: document.querySelector("#countdownInput"),
  messageTitle: document.querySelector("#messageTitle"),
  messageText: document.querySelector("#messageText"),
  roomRowTemplate: document.querySelector("#roomRowTemplate")
};

let state = loadState();
let zoom = {
  sdk: window.zoomSdk || null,
  ready: false,
  supportedApis: [],
  rooms: [],
  roomState: "unknown",
  user: null
};

function fallbackUuid() {
  return `preset-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function makeUuid() {
  return window.crypto?.randomUUID ? window.crypto.randomUUID() : fallbackUuid();
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function loadState() {
  try {
    const raw = storage.get();
    if (!raw) return clone(DEFAULT_STATE);
    return normalizeState(JSON.parse(raw));
  } catch {
    return clone(DEFAULT_STATE);
  }
}

function normalizeState(nextState) {
  const normalized = {
    ...clone(DEFAULT_STATE),
    ...nextState
  };

  if (!Array.isArray(normalized.presets) || normalized.presets.length === 0) {
    normalized.presets = clone(DEFAULT_STATE.presets);
  }

  normalized.presets = normalized.presets.map((preset, index) => ({
    id: preset.id || makeUuid(),
    name: String(preset.name || `Preset ${index + 1}`),
    rooms: sanitizeRooms(preset.rooms)
  }));

  if (!normalized.presets.some((preset) => preset.id === normalized.activePresetId)) {
    normalized.activePresetId = normalized.presets[0].id;
  }

  normalized.options = {
    ...clone(DEFAULT_STATE.options),
    ...(normalized.options || {})
  };

  return normalized;
}

function saveState() {
  try {
    storage.set(JSON.stringify(state));
  } catch {
    setMessage("Nicht gespeichert", "Der Browser blockiert lokale Speicherung. Die App funktioniert, aber Presets bleiben nur fuer diese Sitzung.");
  }
}

function activePreset() {
  return state.presets.find((preset) => preset.id === state.activePresetId) || state.presets[0];
}

function sanitizeRooms(rooms) {
  return (Array.isArray(rooms) ? rooms : [])
    .map((room) => String(room).trim())
    .filter(Boolean);
}

function setMessage(title, text) {
  els.messageTitle.textContent = title;
  els.messageText.textContent = text;
}

function setBusy(button, isBusy, label) {
  button.disabled = isBusy;
  if (isBusy) {
    button.dataset.originalLabel = button.textContent;
    button.textContent = label || "Laeuft...";
  } else if (button.dataset.originalLabel) {
    button.textContent = button.dataset.originalLabel;
    delete button.dataset.originalLabel;
  }
}

function hasApi(apiName) {
  return zoom.supportedApis.includes(apiName);
}

function assertZoomApi(apiName) {
  if (!zoom.ready) {
    throw new Error("Die App laeuft gerade im Demo-Modus. In Zoom als Zoom App oeffnen, dann funktioniert diese Aktion.");
  }
  if (!hasApi(apiName)) {
    throw new Error(`Zoom erlaubt '${apiName}' fuer diesen Nutzer oder dieses Meeting gerade nicht.`);
  }
}

function render() {
  const preset = activePreset();

  els.activePresetLabel.textContent = preset.name;
  els.roomCountLabel.textContent = String(sanitizeRooms(preset.rooms).length);
  els.zoomStateLabel.textContent = zoom.ready ? zoom.roomState : "Demo";

  els.connectionBadge.textContent = zoom.ready ? "Zoom verbunden" : "Demo";
  els.connectionBadge.className = zoom.ready ? "badge badge-ok" : "badge badge-warn";

  els.presetSelect.innerHTML = "";
  state.presets.forEach((item) => {
    const option = document.createElement("option");
    option.value = item.id;
    option.textContent = item.name;
    option.selected = item.id === state.activePresetId;
    els.presetSelect.append(option);
  });

  els.presetNameInput.value = preset.name;
  els.chooseRoomToggle.checked = state.options.allowParticipantsChooseRoom;
  els.autoMoveToggle.checked = state.options.automaticallyMoveParticipantsIntoRooms;
  els.countdownInput.value = state.options.countDown;

  renderRooms(preset);
}

function renderRooms(preset) {
  els.roomsList.innerHTML = "";
  preset.rooms.forEach((roomName, index) => {
    const row = els.roomRowTemplate.content.firstElementChild.cloneNode(true);
    const input = row.querySelector(".room-input");
    const removeBtn = row.querySelector(".remove-room");

    input.value = roomName;
    input.placeholder = `Raum ${index + 1}`;
    input.addEventListener("input", () => {
      preset.rooms[index] = input.value;
      saveState();
      updateCountsOnly();
    });

    removeBtn.addEventListener("click", () => {
      preset.rooms.splice(index, 1);
      if (preset.rooms.length === 0) preset.rooms.push("Neuer Raum");
      saveState();
      render();
    });

    els.roomsList.append(row);
  });
}

function updateCountsOnly() {
  const preset = activePreset();
  els.roomCountLabel.textContent = String(sanitizeRooms(preset.rooms).length);
  els.activePresetLabel.textContent = preset.name;
}

function createPreset() {
  const id = makeUuid();
  state.presets.push({
    id,
    name: "Neues Preset",
    rooms: ["Raum 1", "Raum 2", "Raum 3"]
  });
  state.activePresetId = id;
  saveState();
  render();
  els.presetNameInput.focus();
  els.presetNameInput.select();
}

async function initZoom() {
  if (!zoom.sdk) {
    const storageText = storage.persistent ? "Presets werden lokal gespeichert." : "Speicherung ist in diesem Browser nur fuer diese Sitzung aktiv.";
    setMessage("Demo-Modus", `Die Oberflaeche funktioniert lokal. ${storageText}`);
    render();
    return;
  }

  try {
    await zoom.sdk.config({
      version: "0.16",
      popoutSize: { width: 420, height: 720 },
      capabilities: REQUIRED_CAPABILITIES
    });

    zoom.ready = true;
    const supported = await zoom.sdk.getSupportedJsApis();
    zoom.supportedApis = Array.isArray(supported?.supportedApis) ? supported.supportedApis : [];

    try {
      zoom.user = await zoom.sdk.getUserContext();
    } catch {
      zoom.user = null;
    }

    if (typeof zoom.sdk.onMeetingConfigChanged === "function") {
      zoom.sdk.onMeetingConfigChanged(() => refreshZoomRooms());
    }

    if (await refreshZoomRooms()) {
      setMessage("Zoom verbunden", "Raeume koennen jetzt direkt ueber Zoom verwaltet werden.");
    }
  } catch (error) {
    zoom.ready = false;
    setMessage("Demo-Modus", cleanError(error));
  }

  render();
}

async function refreshZoomRooms() {
  try {
    assertZoomApi("getBreakoutRoomList");
    const response = await zoom.sdk.getBreakoutRoomList();
    if (!Array.isArray(response?.rooms) || (response.rooms.length === 0 && response.state !== "closed")) {
      throw new Error("Zoom hat keine eindeutige Raumliste geliefert.");
    }
    zoom.rooms = response.rooms;
    zoom.roomState = response.state || "bereit";
  } catch (error) {
    zoom.roomState = "Raumliste nicht lesbar";
    setMessage("Zoom-Raeume nicht lesbar", cleanError(error));
    render();
    return null;
  }

  render();
  return zoom.rooms;
}

async function createRoomsInZoom() {
  const preset = activePreset();
  const names = sanitizeRooms(preset.rooms);
  if (names.length === 0) {
    setMessage("Keine Raeume", "Lege mindestens einen Raumnamen an.");
    return false;
  }

  assertZoomApi("createBreakoutRooms");
  assertZoomApi("configureBreakoutRooms");

  const rooms = await refreshZoomRooms();
  if (!rooms) return false;
  if (rooms.length > 0) {
    setMessage("Zoom-Raeume vorhanden", "Die vorhandenen Raeume wurden beibehalten. Du kannst sie oeffnen oder umbenennen.");
    return false;
  }

  await zoom.sdk.createBreakoutRooms({
    numberOfRooms: names.length,
    assign: state.options.allowParticipantsChooseRoom ? "participantsChoose" : "manually",
    names
  });

  await zoom.sdk.configureBreakoutRooms({
    allowParticipantsChooseRoom: state.options.allowParticipantsChooseRoom,
    allowParticipantsReturnToMainSession: true,
    automaticallyMoveParticipantsIntoRooms: state.options.automaticallyMoveParticipantsIntoRooms,
    automaticallyMoveParticipantsIntoMainRoom: true,
    countDown: Number(state.options.countDown) || 0
  });

  const createdRooms = await refreshZoomRooms();
  if (!createdRooms) return false;
  if (createdRooms.length === 0) {
    setMessage("Raeume noch nicht sichtbar", "Pruefe die Raumliste in Zoom.");
    return false;
  }
  setMessage("Raeume angelegt", `${names.length} Raeume wurden an Zoom gesendet.`);
  return true;
}

async function renameRoomsInZoom() {
  const preset = activePreset();
  const names = sanitizeRooms(preset.rooms);
  assertZoomApi("getBreakoutRoomList");
  assertZoomApi("renameBreakoutRoom");

  const rooms = await refreshZoomRooms();
  if (!rooms) return;
  const pairs = rooms.slice(0, names.length).map((room, index) => ({
    uuid: room.breakoutRoomId,
    name: names[index]
  }));

  if (pairs.length === 0) {
    setMessage("Keine Zoom-Raeume", "Lege die Raeume zuerst in Zoom an.");
    return;
  }

  await Promise.all(pairs.map((room) => zoom.sdk.renameBreakoutRoom(room)));
  if (!(await refreshZoomRooms())) return;
  setMessage("Namen aktualisiert", `${pairs.length} Zoom-Raeume wurden umbenannt.`);
}

async function openRooms() {
  assertZoomApi("getBreakoutRoomList");
  assertZoomApi("openBreakoutRooms");

  const rooms = await refreshZoomRooms();
  if (!rooms) return;
  if (rooms.length === 0 && !(await createRoomsInZoom())) return;

  await zoom.sdk.openBreakoutRooms();
  if (!(await refreshZoomRooms())) return;
  setMessage("Raeume geoeffnet", "Zoom hat die Breakout Rooms geoeffnet.");
}

async function closeRooms() {
  assertZoomApi("closeBreakoutRooms");
  await zoom.sdk.closeBreakoutRooms();
  if (!(await refreshZoomRooms())) return;
  setMessage("Raeume geschlossen", "Zoom hat die Breakout Rooms geschlossen.");
}

function cleanError(error) {
  if (!error) return "Unbekannter Fehler.";
  if (typeof error === "string") return error;
  return error.message || error.reason || JSON.stringify(error);
}

let zoomActionRunning = false;

async function runAction(button, busyLabel, action) {
  if (zoomActionRunning) return;
  zoomActionRunning = true;
  setBusy(button, true, busyLabel);
  try {
    await action();
  } catch (error) {
    setMessage("Aktion nicht moeglich", cleanError(error));
  } finally {
    zoomActionRunning = false;
    setBusy(button, false);
    render();
  }
}

els.presetSelect.addEventListener("change", () => {
  state.activePresetId = els.presetSelect.value;
  saveState();
  render();
});

els.newPresetBtn.addEventListener("click", createPreset);

els.presetNameInput.addEventListener("input", () => {
  const preset = activePreset();
  preset.name = els.presetNameInput.value.trim() || "Ohne Namen";
  saveState();
  render();
});

els.addRoomBtn.addEventListener("click", () => {
  const preset = activePreset();
  preset.rooms.push(`Raum ${preset.rooms.length + 1}`);
  saveState();
  render();
});

els.chooseRoomToggle.addEventListener("change", () => {
  state.options.allowParticipantsChooseRoom = els.chooseRoomToggle.checked;
  saveState();
});

els.autoMoveToggle.addEventListener("change", () => {
  state.options.automaticallyMoveParticipantsIntoRooms = els.autoMoveToggle.checked;
  saveState();
});

els.countdownInput.addEventListener("input", () => {
  state.options.countDown = Number(els.countdownInput.value) || 0;
  saveState();
});

els.syncBtn.addEventListener("click", () => runAction(els.syncBtn, "Sende...", createRoomsInZoom));
els.renameBtn.addEventListener("click", () => runAction(els.renameBtn, "Aktualisiere...", renameRoomsInZoom));
els.openBtn.addEventListener("click", () => runAction(els.openBtn, "Oeffne...", openRooms));
els.closeBtn.addEventListener("click", () => runAction(els.closeBtn, "Schliesse...", closeRooms));

render();
initZoom();
