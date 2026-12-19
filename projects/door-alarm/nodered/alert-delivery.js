// Alert delivery check: runs on ntfy's reply to every alert.
// A failed alert is retried after 5, 15 and 45 s. If all retries fail it is logged as
// "alert_failed" in the door log, and when ntfy works again the phone is told how many were lost.
// The buzzer never depends on this. Out 1: retry or notice -> ntfy; out 2: log.
const RETRY_S = [5, 15, 45];
const ok = typeof msg.statusCode === "number" && msg.statusCode < 300;
const body = msg.ntfyBody;
let lost = flow.get("ntfyLost") || 0;
if (ok) {
  node.status({ fill: "green", shape: "dot", text: `delivered ${new Date().toLocaleTimeString("en-GB")}` });
  if (lost > 0) {
    flow.set("ntfyLost", 0);
    return [{ payload: { topic: "door-alarm", title: "Some alerts were not delivered", priority: 4, tags: ["warning"],
      message: `${lost} alert(s) could not reach your phone earlier. Check the door log for what happened.` } }, null];
  }
  return null;
}
const tries = (msg.tries || 0) + 1;
node.warn(`ntfy failed (${msg.statusCode}) for "${body && body.title}", attempt ${tries}`);
if (body && tries <= RETRY_S.length) {
  node.status({ fill: "yellow", shape: "ring", text: `retry ${tries} in ${RETRY_S[tries - 1]} s` });
  setTimeout(() => node.send([{ payload: body, tries }, null]), RETRY_S[tries - 1] * 1000);
  return null;
}
flow.set("ntfyLost", lost + 1);
node.status({ fill: "red", shape: "dot", text: `${lost + 1} alert(s) lost` });
return [null, { payload: [{ event: "alert_failed", by: String(body && body.title) }, { device: String(env.get("DEV") || "door1").split("/").pop() }] }];
