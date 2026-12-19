// Schedule: decides when the alarm should be armed by itself, and sends the alarm logic a
// command only when that changes, so a panel or phone button wins until the next change.
//   armed nightly from NIGHT_FROM to NIGHT_TO (settings.env, the Pi's local time; the same hour twice = never), and
//   armed while something (n8n and Google Calendar, an iCal check, a switch) reports "Away" (<prefix>/<device>/schedule/away = on/off)
// In: a tick every minute, and the away flag. Out: "arm_now:<why>" or "disarm:<why>".
const num = (k, d) => { const v = env.get(k); return v === undefined || v === "" ? d : Number(v); };
const NIGHT_FROM = num("NIGHT_FROM", 23), NIGHT_TO = num("NIGHT_TO", 6);   // hours; the same number twice = no night arming
let s = context.get("s") || { away: false, want: null, why: null };
if (msg.topic === `${env.get("DEV")}/schedule/away`) s.away = String(msg.payload).trim().toLowerCase() === "on";
const h = (msg.testHour !== undefined) ? msg.testHour : new Date().getHours();
const night = NIGHT_FROM === NIGHT_TO ? false : NIGHT_FROM > NIGHT_TO ? (h >= NIGHT_FROM || h < NIGHT_TO) : (h >= NIGHT_FROM && h < NIGHT_TO);
const want = night || s.away;
const why = s.away ? "calendar-away" : "schedule-night";
let cmd = null;
if (s.want === null) {
  if (want) cmd = `arm_now:${why}`;                     // just (re)started: arm if due, never disarm
} else if (want !== s.want) {
  cmd = want ? `arm_now:${why}` : `disarm:${s.why === "calendar-away" ? "calendar-away-ended" : "schedule-morning"}`;
}
if (want) s.why = why;                                 // remember why, for the disarm message
s.want = want; context.set("s", s);
node.status({ fill: want ? "green" : "grey", shape: "dot",
  text: `${want ? "should be armed" : "off"} (night ${night ? "yes" : "no"}, away ${s.away ? "yes" : "no"})` });
return cmd ? { topic: `${env.get("DEV")}/alarm/set`, payload: cmd } : null;
