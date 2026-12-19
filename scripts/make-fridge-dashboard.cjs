// Writes the fridge monitor Grafana dashboard template: node scripts/make-fridge-dashboard.cjs projects/fridge-monitor/grafana/fridge.json
// Placeholders filled by projects/fridge-monitor/install.sh: __DS_UID__, __BUCKET__, __DEVICE__, __LIMIT__ (°C),
// __TZ__ (the Pi's time zone, so "today" starts at local midnight: InfluxDB itself runs in UTC).
const fs = require("fs");
const ds = { type: "influxdb", uid: "__DS_UID__" };
const tz = `import "timezone"\noption location = timezone.location(name: "__TZ__")\n`;
const temps = (start) => `${start === "today()" ? tz : ""}from(bucket: "__BUCKET__")\n  |> range(start: ${start})\n  |> filter(fn: (r) => r._measurement == "env" and r.device == "__DEVICE__" and r._field == "temp_c")`;
const limitSteps = { mode: "absolute", steps: [{ color: "#56a64b", value: null }, { color: "#e02f44", value: "__LIMIT__" }] };
const stat = (id, title, x, query, calc, description) => ({
  id, title, type: "stat", datasource: ds, gridPos: { h: 5, w: 8, x, y: 0 }, description,
  fieldConfig: { defaults: { unit: "celsius", decimals: 1, color: { mode: "thresholds" }, thresholds: limitSteps }, overrides: [] },
  options: { reduceOptions: { calcs: [calc], fields: "", values: false }, colorMode: "background", graphMode: "none", textMode: "value", justifyMode: "center" },
  targets: [{ refId: "A", datasource: ds, query }],
});
const eventMap = [{ type: "value", options: {
  too_warm: { text: "Too warm: alert sent", color: "#e02f44", index: 0 },
  back_to_normal: { text: "Back to normal", color: "#56a64b", index: 1 },
  no_readings: { text: "No readings: alert sent", color: "#ff9830", index: 2 },
  readings_back: { text: "Readings back", color: "#56a64b", index: 3 },
  probe_error: { text: "Probe not reading", color: "#ff9830", index: 4 },
  probe_ok: { text: "Probe reading again", color: "#56a64b", index: 5 } } }];
// (each event carries a temperature: its own reading, or the last one known)
const dash = {
  uid: "fridge-__DEVICE__", title: "Fridge (__DEVICE__)", tags: ["fridge-monitor", "telemetry"], timezone: "browser", refresh: "1m", schemaVersion: 39,
  description: "Made by projects/fridge-monitor/install.sh. Readings: measurement env (written by the stack's starter flow). Alerts: measurement fridge_events (the 'fridge monitor' tab). Limit: __LIMIT__ °C.",
  time: { from: "now-24h", to: "now" },
  panels: [
    stat(1, "Now", 0, `${temps("-1h")}\n  |> last()\n  |> keep(columns: ["_time", "_value"])`, "lastNotNull", "The latest reading (up to an hour old). Red above the limit."),
    stat(2, "Lowest today", 8, `${temps("today()")}\n  |> min()\n  |> keep(columns: ["_time", "_value"])`, "lastNotNull", "Since midnight, in the Pi's time zone."),
    stat(3, "Highest today", 16, `${temps("today()")}\n  |> max()\n  |> keep(columns: ["_time", "_value"])`, "lastNotNull", "Since midnight. A short peak is a door opening; a long one is trouble."),
    { id: 4, title: "Temperature (red line: alert limit)", type: "timeseries", datasource: ds, gridPos: { h: 10, w: 24, x: 0, y: 5 },
      description: "Every reading. The alert goes out only when it stays above the red line for the set number of minutes.",
      fieldConfig: { defaults: { unit: "celsius", decimals: 1, color: { mode: "fixed", fixedColor: "#5794f2" }, thresholds: limitSteps,
        custom: { lineWidth: 2, spanNulls: 300000, thresholdsStyle: { mode: "line+area" }, fillOpacity: 0 } }, overrides: [] },
      options: { legend: { showLegend: false }, tooltip: { mode: "single" } },
      targets: [{ refId: "A", datasource: ds, query: `from(bucket: "__BUCKET__")\n  |> range(start: v.timeRangeStart, stop: v.timeRangeStop)\n  |> filter(fn: (r) => r._measurement == "env" and r.device == "__DEVICE__" and r._field == "temp_c")\n  |> aggregateWindow(every: v.windowPeriod, fn: mean, createEmpty: false)\n  |> keep(columns: ["_time", "_value"])\n  |> rename(columns: {_value: "temperature"})` }] },
    { id: 5, title: "Alerts sent", type: "table", datasource: ds, gridPos: { h: 9, w: 24, x: 0, y: 15 },
      description: "The newest 20 alerts and all-clears, whatever the time range.",
      fieldConfig: { defaults: { custom: { align: "left", cellOptions: { type: "auto" } } }, overrides: [
        { matcher: { id: "byName", options: "What happened" }, properties: [{ id: "mappings", value: eventMap }, { id: "custom.cellOptions", value: { type: "color-text" } }] },
        { matcher: { id: "byName", options: "When" }, properties: [{ id: "custom.width", value: 210 }, { id: "unit", value: "dateTimeAsLocal" }] },
        { matcher: { id: "byName", options: "Temperature" }, properties: [{ id: "unit", value: "celsius" }, { id: "decimals", value: 1 }] }] },
      options: { showHeader: true, cellHeight: "sm", footer: { show: false } },
      transformations: [{ id: "organize", options: { indexByName: { When: 0, "What happened": 1, Temperature: 2 } } }],
      targets: [{ refId: "A", datasource: ds, query: `from(bucket: "__BUCKET__")\n  |> range(start: -30d)\n  |> filter(fn: (r) => r._measurement == "fridge_events" and r.device == "__DEVICE__")\n  |> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value")\n  |> group()\n  |> sort(columns: ["_time"], desc: true)\n  |> limit(n: 20)\n  |> map(fn: (r) => ({ When: r._time, "What happened": r.event, Temperature: if exists r.temp_c then r.temp_c else 0.0 }))` }] },
  ],
};
// the limit is a number in Grafana's JSON: write it unquoted so sed can put e.g. 7 or -12 there
fs.writeFileSync(process.argv[2], JSON.stringify(dash, null, 2).replace(/"value": "__LIMIT__"/g, '"value": __LIMIT__') + "\n");
console.log("wrote " + process.argv[2]);
