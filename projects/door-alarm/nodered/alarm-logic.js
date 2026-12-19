// Door alarm logic: a Node-RED function node (tab "door alarm").
// One place holds the whole state machine, so it can be read top to bottom.
//
// Commands: arm[:who[:exit seconds]] | arm_now[:who] | disarm[:who] | silence[:who]
// In:  <dev>/door            open | closed             (from the ESP32)
//      <dev>/status          online | offline          (ESP32 heartbeat / MQTT last will)
//      <dev>/alarm/set       arm | arm_now | disarm | silence, optionally ":who" (e.g. "arm:panel")
//      <dev>/alarm/state     retained copy of our own state, used once after a restart
// Out: 1 state   -> <dev>/alarm/state (retained), and <dev>/alarm/ends (retained): unix time the
//                  running delay ends, or 0; the panel counts down from it
//      2 buzzer  -> <dev>/buzzer/set
//      3 phone   -> ntfy (JSON body for the http request node)
//      4 log     -> InfluxDB door_events
const DEV = env.get("DEV") || "lab/door1";        // <prefix>/<device>, set on the tab by deploy.mjs
const EXIT_S = Number(env.get("EXIT_S") || 60), ENTRY_S = Number(env.get("ENTRY_S") || 30);   // seconds; tab settings, from the brief
const NTFY_TOPIC = env.get("NTFY_TOPIC") || "door-alarm";
// Buttons on an alert make the phone POST a command to the ntfy topic door-alarm-cmd; the
// "command reader" nodes fetch it and pass it to <dev>/alarm/set. The token (tab env, stored
// encrypted) can only write to door-alarm-cmd. "@<time>" lets old buttons be ignored.
const BTN_URL = env.get("NTFY_CMD_URL"), BTN_TOKEN = env.get("NTFY_BUTTON_TOKEN");
const button = (label, cmd) => ({ action: "http", label, url: BTN_URL, method: "POST", clear: true,
  headers: { Authorization: `Bearer ${BTN_TOKEN}` }, body: `${cmd}:phone@${Math.floor(Date.now() / 1000)}` });

let st = context.get("st") || { state: null, door: null, online: null };
const send = (o) => node.send([o.state || null, o.buzz || null, o.phone || null, o.log || null]);
const stateMsg = (s) => ({ topic: `${DEV}/alarm/state`, payload: s, retain: true });
const buzz = (cmd) => ({ topic: `${DEV}/buzzer/set`, payload: cmd });
const phone = (title, message, priority, tags, actions) =>
  ({ payload: Object.assign({ topic: NTFY_TOPIC, title, message, priority, tags }, actions ? { actions } : {}) });
const log = (event, by) => ({ payload: [{ event, by: by || "system" }, { device: DEV.split("/").pop() }] });

function clearTimer() { const t = context.get("timer"); if (t) clearTimeout(t); context.set("timer", null); }
function later(sec, fn) { clearTimer(); context.set("timer", setTimeout(() => { context.set("timer", null); fn(); }, sec * 1000)); }
function setState(s, by, extra, delayS) {
  st.state = s; context.set("st", st);
  const ends = delayS ? Math.round(Date.now() / 1000) + delayS : 0;
  node.status({ fill: { disarmed: "grey", exit_delay: "yellow", armed: "green", entry_delay: "yellow", alarm: "red" }[s], shape: "dot", text: `${s} (${by || "system"})` });
  send(Object.assign({ state: [stateMsg(s), { topic: `${DEV}/alarm/ends`, payload: String(ends), retain: true }], log: log(s, by) }, extra || {}));
}

function startEntryDelay(by) {
  setState("entry_delay", by, { phone: phone("Door opened while armed",
    `Disarm within ${ENTRY_S} s or the buzzer sounds.`, 5, ["warning", "door"], [button("Disarm", "disarm")]) }, ENTRY_S);
  later(ENTRY_S, () => setState("alarm", "entry delay ran out", {
    buzz: buzz("pulse"),
    phone: phone("ALARM: door alarm sounding", "The door was opened and nobody disarmed. Buzzer is on.", 5, ["rotating_light"],
      [button("Disarm", "disarm"), button("Silence buzzer", "silence")]),
  }));
}

const part = msg.topic.slice(DEV.length + 1);
const val = String(msg.payload).trim().toLowerCase();

if (part === "alarm/state") {
  // Our own retained state comes back after a restart; use it once to carry on where we left off.
  if (st.state === null) {
    let s = val;
    if (s === "exit_delay") s = "armed";                // the exit delay had surely ended
    st.state = s; context.set("st", st);
    node.status({ fill: "blue", shape: "ring", text: `restored: ${s}` });
    if (s === "entry_delay") startEntryDelay("restart");
  }
  return null;
}
if (st.state === null) { st.state = "disarmed"; context.set("st", st); }

if (part === "door") {
  const was = st.door; st.door = val; context.set("st", st);
  if (was === "closed" && val === "open" && st.state === "armed") startEntryDelay("door");
  return null;
}

if (part === "status") {
  const was = st.online; st.online = val; context.set("st", st);
  if (was && was !== val && st.state !== "disarmed") {
    send(val === "offline"
      ? { phone: phone("Door sensor offline", "The alarm can't see the door until it comes back.", 4, ["warning"]), log: log("sensor_offline") }
      : { phone: phone("Door sensor back online", `Door is ${st.door || "not reported yet"}.`, 2, ["white_check_mark"]), log: log("sensor_online") });
  }
  return null;
}

if (part === "alarm/set") {
  const [cmd, who, secs] = val.split(":");     // e.g. "arm:panel" or "arm:claude:30"
  const by = who || "unknown";
  switch (cmd) {
    case "arm":                                           // by hand: give time to leave
      if (st.state !== "disarmed") return null;
      const exitS = Math.min(Math.max(Number(secs) || EXIT_S, 5), 300);
      setState("exit_delay", by, { buzz: buzz("chirp") }, exitS);
      later(exitS, () => setState("armed", by, { buzz: buzz("chirp"),
        phone: phone("Armed", `Armed by ${by}. Door is ${st.door || "not reported yet"}.`, 2, ["lock"]) }));
      return null;
    case "arm_now":                                       // schedule: no delay, no beep at night
      if (st.state !== "disarmed" && st.state !== "exit_delay") return null;
      clearTimer();
      setState("armed", by, { phone: phone("Armed", `Armed by ${by}. Door is ${st.door || "not reported yet"}.`, 2, ["lock"]) });
      return null;
    case "disarm":
      if (st.state === "disarmed") return null;
      clearTimer();
      setState("disarmed", by, { buzz: buzz(st.state === "alarm" ? "off" : "chirp"),
        phone: phone("Disarmed", `Disarmed by ${by}.`, 2, ["unlock"]) });
      return null;
    case "silence":                                       // buzzer off, stay armed
      if (st.state !== "alarm") return null;
      setState("armed", by, { buzz: buzz("off"),
        phone: phone("Buzzer silenced", `Silenced by ${by}. Still armed.`, 3, ["mute"]) });
      return null;
  }
  node.warn(`unknown command: ${val}`);
}
return null;
