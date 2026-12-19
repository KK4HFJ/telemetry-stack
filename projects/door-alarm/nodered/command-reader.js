// Command reader: ntfy answers a poll of door-alarm-cmd with one JSON object per line.
// Each message is "<command>:<who>@<unix time the button was made>". Fresh, known commands go
// to <prefix>/<device>/alarm/set (output 1); buttons from alerts older than 30 min are ignored and the
// phone is told so (output 2), so an old alert can't disarm the house days later.
const MAX_AGE_S = 30 * 60;
const now = Math.floor(Date.now() / 1000);
const cmds = [], notes = [];
for (const line of String(msg.payload || "").split("\n")) {
  let m; try { m = JSON.parse(line); } catch (e) { continue; }
  if (m.event !== "message") continue;
  flow.set("cmdSince", m.id);                       // next poll starts after this message
  const [cmd, at] = String(m.message).trim().toLowerCase().split("@");
  if (!/^(arm|arm_now|disarm|silence)(:[a-z0-9_-]+)?$/.test(cmd)) { node.warn(`ignored: ${m.message}`); continue; }
  const age = now - Number(at || 0);
  if (!(age >= -60 && age <= MAX_AGE_S)) {
    node.warn(`expired button (${age} s old): ${cmd}`);
    notes.push({ payload: { topic: "door-alarm", title: "Button ignored", priority: 2, tags: ["hourglass"],
      message: "That button was on an alert more than 30 minutes old, so it was ignored." } });
    continue;
  }
  cmds.push({ topic: `${env.get("DEV")}/alarm/set`, payload: cmd });
}
node.status({ fill: "green", shape: "dot", text: `last poll ${new Date().toLocaleTimeString("en-GB")}` });
return [cmds, notes];
