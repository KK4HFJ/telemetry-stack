// Publish one MQTT message using the telemetry .env settings.
// Usage: TELEMETRY_ENV_FILE=... node scripts/mqtt-pub.mjs <topic> <payload>
import mqtt from "mqtt";
import { loadEnvFile } from "../dist/envfile.js";
loadEnvFile();
const [topic, payload] = process.argv.slice(2);
const c = await mqtt.connectAsync(process.env.MQTT_URL, { username: process.env.MQTT_USERNAME, password: process.env.MQTT_PASSWORD, reconnectPeriod: 0 });
await c.publishAsync(topic, payload);
await c.endAsync();
console.log(`published ${payload} to ${topic}`);
