// Node-RED settings for the telemetry stack. Passwords come from the environment
// (set by install.sh), so nothing secret lives in this file.
const crypto = require("crypto");

const same = (a, b) => {
  const x = Buffer.from(String(a ?? "")), y = Buffer.from(String(b ?? ""));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

const users = {
  [process.env.NODERED_ADMIN_USER || "admin"]: { password: process.env.NODERED_ADMIN_PASSWORD, permissions: "*" },
  // Read-only login used by telemetry-mcp: it can look at flows but never change them.
  [process.env.NODERED_READER_USER || "telemetry-mcp"]: { password: process.env.NODERED_READER_PASSWORD, permissions: "read" },
};

module.exports = {
  uiPort: 1880,
  flowFile: "flows.json",
  credentialSecret: process.env.NODE_RED_CREDENTIAL_SECRET,
  adminAuth: {
    type: "credentials",
    users: async (username) => (users[username] ? { username, permissions: users[username].permissions } : null),
    authenticate: async (username, password) => {
      const u = users[username];
      return u && u.password && same(password, u.password) ? { username, permissions: u.permissions } : null;
    },
  },
  editorTheme: { projects: { enabled: false } },
  diagnostics: { enabled: false },
  telemetry: { enabled: false },
  logging: { console: { level: "info", metrics: false, audit: false } },
};
