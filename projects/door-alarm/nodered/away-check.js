// Away check (one way to feed the schedule): every 5 minutes ask a URL that answers
// {"away":"on"|"off"}, and pass the answer on to <prefix>/<device>/schedule/away (retained), the one
// topic the schedule listens to. Here the URL is an n8n webhook that reads Google Calendar;
// it lives in the tab's AWAY_URL setting (stored encrypted). No AWAY_URL = this part is off.
// Other ways to feed the same topic are in projects/door-alarm/AGENTS.md.
// Out 1: away on/off -> MQTT. Out 2: one phone note if the check has failed for 30 minutes.
if (msg.stage !== "answer") {
  const url = env.get("AWAY_URL");
  if (!url) { node.status({ fill: "grey", shape: "ring", text: "off: no AWAY_URL" }); return null; }
  return [{ stage: "answer", url, method: "GET" }, null];   // to the http request node, back here after
}
let fails = context.get("fails") || 0;
const away = msg.statusCode === 200 && msg.payload && msg.payload.away;
if (away === "on" || away === "off") {
  context.set("fails", 0);
  node.status({ fill: away === "on" ? "green" : "grey", shape: "dot", text: `away ${away} (${new Date().toLocaleTimeString("en-GB")})` });
  return [{ topic: `${env.get("DEV")}/schedule/away`, payload: away, retain: true }, null];
}
fails += 1; context.set("fails", fails);
node.status({ fill: "red", shape: "ring", text: `check failed x${fails} (${msg.statusCode})` });
if (fails === 6) return [null, { payload: { topic: "door-alarm", title: "Calendar check failing", priority: 3, tags: ["calendar"],
  message: "The alarm hasn't been able to read your calendar for 30 minutes, so Away events won't arm it. The nightly schedule still works." } }];
return null;
