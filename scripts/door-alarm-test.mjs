// Walks the door alarm through arm -> door opens -> entry delay -> alarm -> silence -> disarm,
// and prints everything seen on lab/door1/# with timestamps. Door moves are simulated
// (non-retained messages), commands are tagged ":test".
import mqtt from "mqtt";
import { loadEnvFile } from "../dist/envfile.js";
loadEnvFile();
const D = "lab/door1";
const t0 = Date.now(); const ts = () => ((Date.now() - t0) / 1000).toFixed(1).padStart(5) + "s";
const c = await mqtt.connectAsync(process.env.MQTT_URL, { username: process.env.MQTT_USERNAME, password: process.env.MQTT_PASSWORD, reconnectPeriod: 0 });
const seen = [];
c.on("message", (topic, buf, p) => { if (p.retain || topic.endsWith("/diag")) return;
  const line = `${ts()}  ${topic.slice(D.length + 1).padEnd(12)} ${buf}`; seen.push(line); console.log(line); });
await c.subscribeAsync(`${D}/#`);
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const say = (s) => console.log(`${ts()}  >> ${s}`);
const pub = (sub, v) => c.publishAsync(`${D}/${sub}`, v);
await sleep(1);
say("arm_now (as the schedule would)"); await pub("alarm/set", "arm_now:test"); await sleep(2);
say("simulate door: closed, then open"); await pub("door", "closed"); await sleep(1); await pub("door", "open");
say("waiting out the 30 s entry delay"); await sleep(32);
say("let the buzzer pulse 2 s, then silence"); await sleep(2); await pub("alarm/set", "silence:test"); await sleep(2);
say("disarm"); await pub("alarm/set", "disarm:test"); await sleep(2);
await c.endAsync();
