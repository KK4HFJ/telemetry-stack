// Writes the door alarm Grafana dashboard template: node scripts/make-door-dashboard.cjs projects/door-alarm/grafana/door-alarm.json
// Placeholders filled by projects/door-alarm/install.sh: __DS_UID__ (InfluxDB data source), __BUCKET__, __DEVICE__.
const fs = require("fs");
const out = process.argv[2];
const ds = { type: "influxdb", uid: "__DS_UID__" };
const base = `from(bucket: "__BUCKET__")\n  |> range(start: v.timeRangeStart, stop: v.timeRangeStop)\n  |> filter(fn: (r) => r._measurement == "door_events" and r.device == "__DEVICE__")`;
const last = `from(bucket: "__BUCKET__")\n  |> range(start: -30d)\n  |> filter(fn: (r) => r._measurement == "door_events" and r.device == "__DEVICE__")`;
const STATES = `["disarmed", "exit_delay", "armed", "entry_delay", "alarm"]`;
const stateMap = [{
  type: "value", options: {
    disarmed: { text: "Disarmed", color: "#8e8e8e", index: 0 },
    exit_delay: { text: "Leaving (exit delay)", color: "#f2cc0c", index: 1 },
    armed: { text: "Armed", color: "#56a64b", index: 2 },
    entry_delay: { text: "Door opened (entry delay)", color: "#ff9830", index: 3 },
    alarm: { text: "ALARM", color: "#e02f44", index: 4 },
  },
}];
const doorMap = [{ type: "value", options: {
  "0": { text: "Closed", color: "#56a64b", index: 0 }, "1": { text: "Open", color: "#ff9830", index: 1 },
  closed: { text: "Closed", color: "#56a64b", index: 2 }, open: { text: "Open", color: "#ff9830", index: 3 } } }];
const eventMap = [{ type: "value", options: {
  door_open: { text: "Door opened", color: "#ff9830", index: 0 },
  door_closed: { text: "Door closed", color: "#56a64b", index: 1 },
  disarmed: { text: "Disarmed", color: "#8e8e8e", index: 2 },
  exit_delay: { text: "Arming: leave now", color: "#f2cc0c", index: 3 },
  armed: { text: "Armed", color: "#56a64b", index: 4 },
  entry_delay: { text: "Door opened while armed", color: "#ff9830", index: 5 },
  alarm: { text: "ALARM", color: "#e02f44", index: 6 },
  alert_failed: { text: "Phone alert not delivered", color: "#e02f44", index: 7 },
  sensor_offline: { text: "Door sensor offline", color: "#e02f44", index: 8 },
  sensor_online: { text: "Door sensor back online", color: "#56a64b", index: 9 } } }];
const target = (query, refId = "A") => ({ refId, datasource: ds, query });
let id = 0;
const panel = (o) => ({ id: ++id, datasource: ds, ...o });

const dash = {
  uid: "door-alarm-__DEVICE__",
  title: "Door alarm (__DEVICE__)",
  description: "Made by projects/door-alarm/install.sh. Every panel reads the door_events measurement that the Node-RED 'door alarm' tab writes. Open a panel and choose Edit to see its Flux query.",
  tags: ["door-alarm", "telemetry"],
  timezone: "browser",
  refresh: "30s",
  schemaVersion: 39,
  time: { from: "now-24h", to: "now" },
  panels: [
    panel({ title: "Alarm now", type: "stat", gridPos: { h: 5, w: 8, x: 0, y: 0 },
      description: "The last alarm state Node-RED logged (up to 30 days back).",
      fieldConfig: { defaults: { mappings: stateMap, color: { mode: "thresholds" }, thresholds: { mode: "absolute", steps: [{ color: "#8e8e8e", value: null }] } }, overrides: [] },
      options: { reduceOptions: { calcs: ["lastNotNull"], fields: "/^(Value|_value)$/", values: false }, colorMode: "background", graphMode: "none", textMode: "value", justifyMode: "center" },
      targets: [target(`${last}\n  |> filter(fn: (r) => r._field == "event" and contains(value: r._value, set: ${STATES}))\n  |> group()\n  |> last()\n  |> keep(columns: ["_time", "_value"])`)] }),
    panel({ title: "Door now", type: "stat", gridPos: { h: 5, w: 8, x: 8, y: 0 },
      description: "The last time the door switch reported (up to 30 days back).",
      fieldConfig: { defaults: { mappings: doorMap, color: { mode: "thresholds" }, thresholds: { mode: "absolute", steps: [{ color: "#8e8e8e", value: null }] } }, overrides: [] },
      options: { reduceOptions: { calcs: ["lastNotNull"], fields: "/^(Value|_value)$/", values: false }, colorMode: "background", graphMode: "none", textMode: "value", justifyMode: "center" },
      targets: [target(`${last}\n  |> filter(fn: (r) => r._field == "open")\n  |> group()\n  |> last()\n  |> keep(columns: ["_time", "_value"])`)] }),
    panel({ title: "Door openings in this time range", type: "stat", gridPos: { h: 5, w: 8, x: 16, y: 0 },
      description: "How many times the door opened, armed or not. Change the time range at the top right.",
      fieldConfig: { defaults: { unit: "none", color: { mode: "fixed", fixedColor: "#5794f2" } }, overrides: [] },
      options: { reduceOptions: { calcs: ["sum"], fields: "", values: false }, colorMode: "value", graphMode: "none", textMode: "value", justifyMode: "center" },
      targets: [target(`${base}\n  |> filter(fn: (r) => r._field == "event" and r._value == "door_open")\n  |> group()\n  |> count()\n  |> map(fn: (r) => ({ _value: r._value, _time: now() }))`)] }),
    panel({ title: "Door and alarm over time", type: "state-timeline", gridPos: { h: 8, w: 24, x: 0, y: 5 },
      description: "Each bar shows what the door and the alarm were doing, and for how long. Hover over a bar to see when it started.",
      fieldConfig: { defaults: { mappings: [...stateMap, ...doorMap], color: { mode: "thresholds" }, thresholds: { mode: "absolute", steps: [{ color: "#8e8e8e", value: null }] }, custom: { fillOpacity: 80, lineWidth: 0 } }, overrides: [] },
      options: { showValue: "auto", mergeValues: true, rowHeight: 0.8, alignValue: "left", legend: { showLegend: false }, tooltip: { mode: "single" } },
      targets: [
        target(`${base}\n  |> filter(fn: (r) => r._field == "event" and contains(value: r._value, set: ${STATES}))\n  |> group()\n  |> keep(columns: ["_time", "_value"])\n  |> rename(columns: {_value: "Alarm"})`, "A"),
        target(`${base}\n  |> filter(fn: (r) => r._field == "event" and (r._value == "door_open" or r._value == "door_closed"))\n  |> group()\n  |> map(fn: (r) => ({ _time: r._time, Door: if r._value == "door_open" then "open" else "closed" }))`, "B"),
      ] }),
    panel({ title: "Last 20 events", type: "table", gridPos: { h: 12, w: 24, x: 0, y: 13 },
      description: "The newest 20 entries in the door log, whatever the time range: door moves, arming and disarming (and who did it: panel, phone, schedule, calendar), alarms and undelivered phone alerts.",
      fieldConfig: { defaults: { custom: { align: "left", cellOptions: { type: "auto" } } }, overrides: [
        { matcher: { id: "byName", options: "What happened" }, properties: [{ id: "mappings", value: eventMap }, { id: "custom.cellOptions", value: { type: "color-text" } }] },
        { matcher: { id: "byName", options: "When" }, properties: [{ id: "custom.width", value: 210 }, { id: "unit", value: "dateTimeAsLocal" }] },
      ] },
      options: { showHeader: true, cellHeight: "sm", footer: { show: false } },
      targets: [target(`${last}\n  |> filter(fn: (r) => r._field == "event" or r._field == "by")\n  |> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value")\n  |> group()\n  |> sort(columns: ["_time"], desc: true)\n  |> limit(n: 20)\n  |> map(fn: (r) => ({ When: r._time, "What happened": r.event, "By": if exists r.by then r.by else "-" }))`)] }),
  ],
};
fs.writeFileSync(out, JSON.stringify(dash, null, 2) + "\n");
console.log("wrote " + out);
