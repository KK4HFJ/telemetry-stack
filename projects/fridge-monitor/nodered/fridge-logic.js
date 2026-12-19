// Fridge monitor logic: a Node-RED function node (tab "fridge monitor").
// In:  <dev>/env      {"temp_c": 4.3, ...}            every minute, from the ESP32
//      <dev>/status   online | offline | probe-error  (offline is the device's last will)
//      a tick every 30 s (msg.topic "tick")
// Out: 1 phone  -> ntfy (JSON publish)
//      2 log    -> InfluxDB fridge_events (event, temp_c; tag device)
// Settings are the tab's environment variables, from settings.env: LIMIT_C, LIMIT_MIN, QUIET_MIN.
const DEV = env.get("DEV") || "sensors/fridge1";
const NAME = DEV.split("/").pop();
const LIMIT_C = Number(env.get("LIMIT_C") ?? 7);
const LIMIT_MS = Number(env.get("LIMIT_MIN") ?? 15) * 60000;
const QUIET_MS = Number(env.get("QUIET_MIN") ?? 10) * 60000;
const TOPIC = env.get("NTFY_TOPIC") || "fridge";
const now = Date.now();
// st: last reading, when it went over the limit, and which alerts are out (so each is sent once)
let st = context.get("st") || { temp: null, seen: now, over: null, warm: false, quiet: false, probe: false };

const phone = (title, message, priority, tags) => ({ payload: { topic: TOPIC, title, message, priority, tags } });
// every event carries a temperature: its own reading, or the last one known (for no_readings, probe_error)
const log = (event, extra) => ({ payload: [Object.assign({ event }, st.temp === null ? {} : { temp_c: st.temp }, extra || {}), { device: NAME }] });
const fmt = (c) => (c === null ? "?" : c.toFixed(1)) + " °C";
const mins = (ms) => Math.round(ms / 60000);
const out = [];

if (msg.topic === `${DEV}/env`) {
  const c = Number(msg.payload && msg.payload.temp_c);
  if (Number.isFinite(c)) {
    st.temp = c; st.seen = now;
    if (st.quiet) { st.quiet = false; out.push([phone(`${NAME}: readings are back`, `It's ${fmt(c)}.`, 3, ["white_check_mark"]), log("readings_back", { temp_c: c })]); }
    if (c > LIMIT_C) {
      if (!st.over) st.over = now;
    } else {
      if (st.warm) {
        out.push([phone(`${NAME}: back to normal`, `${fmt(c)} after ${mins(now - st.over)} min above ${LIMIT_C} °C.`, 3, ["white_check_mark"]), log("back_to_normal", { temp_c: c })]);
        st.warm = false;
      }
      st.over = null;
    }
  }
} else if (msg.topic === `${DEV}/status`) {
  const s = String(msg.payload);
  if (s === "probe-error" && !st.probe) {
    st.probe = true;
    out.push([phone(`${NAME}: probe not reading`, "The ESP32 is on, but the temperature probe isn't answering. Check its wires and the resistor.", 4, ["warning"]), log("probe_error")]);
  } else if (s === "online" && st.probe) {
    st.probe = false;
    out.push([phone(`${NAME}: probe reading again`, "The temperature probe is answering again.", 3, ["white_check_mark"]), log("probe_ok")]);
  }
}
// time-based checks, on every message (a reading or the tick)
{
  if (st.over && !st.warm && now - st.over >= LIMIT_MS) {
    st.warm = true;
    out.push([phone(`${NAME} is too warm: ${fmt(st.temp)}`, `Above ${LIMIT_C} °C for ${mins(now - st.over)} min. Is the door shut? Is it on?`, 5, ["rotating_light", "thermometer"]), log("too_warm", { temp_c: st.temp })]);
  }
  // not while the probe is faulty: the board is fine and has said so, it just has no reading to send
  if (msg.topic === "tick" && !st.quiet && !st.probe && now - st.seen >= QUIET_MS) {
    st.quiet = true;
    out.push([phone(`${NAME}: no readings`, `Nothing for ${mins(now - st.seen)} min (last ${fmt(st.temp)}). Power cut, Wi-Fi, or the board?`, 4, ["warning"]), log("no_readings")]);
  }
}
context.set("st", st);
node.status({ fill: st.warm ? "red" : st.quiet || st.probe ? "yellow" : st.over ? "yellow" : "green", shape: "dot",
  text: `${fmt(st.temp)}${st.over ? `, over ${LIMIT_C} °C for ${mins(now - st.over)} min` : ""}${st.quiet ? ", no readings" : ""}` });
for (const o of out) node.send(o);
return null;
