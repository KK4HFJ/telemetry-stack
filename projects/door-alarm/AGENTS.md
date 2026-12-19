# Door alarm: notes for AI agents (and curious humans)

This file tells an AI agent how to set up the parts of the door alarm that differ from one home to
the next. The user's own `brief.md`, `build-log.md` and write-up go in this folder as you build. `example/` holds
the records of the first build: read them to see what finished records look like, and don't edit them.

## Who you are working with

This project ships in a package for home users who are new to all of this. They want two things:
a door alarm that is simple to get running, and to learn the home-automation skills it is built
from (MQTT, Node-RED, n8n, push notifications, a phone panel). Work with them like this:

- **Don't assume they have a server or n8n.** Start from a Pi running the stack. Only if they want
  the alarm armed from their calendar, recommend n8n on that Pi (method A below) and set
  `CALENDAR=n8n` in `settings.env`.
- **Teach as you go.** Before each step, say in one or two sentences what it does and why it is
  needed: "n8n will check your calendar every 5 minutes and tell the alarm on/off over MQTT".
  Afterwards, show how they can see it working for themselves: the Node-RED tab, the n8n run list,
  the panel.
- **The user does their own sign-ins** (Google, ntfy on the phone, n8n). Tell them exactly what to
  click and why the permission is needed. Never type or move their passwords or tokens yourself.
- **Ask before big downloads**, and before changing anything outside the Pi.
- **Log every step** in `build-log.md`, so their "how this was built" write-up can teach it back.

## The "Away" calendar feature

The brief says: arm the alarm while the user's calendar has an event titled **Away**.

### The one rule: the alarm only listens to one topic

The alarm never talks to a calendar. The Node-RED function `nodered/schedule.js` listens to one MQTT
topic:

| Topic | Payload | Retained | Meaning |
|---|---|---|---|
| `<prefix>/<device>/schedule/away` (e.g. `sensors/door1/schedule/away`) | `on` or `off` | yes | An Away event is happening now, or not |

Anything that publishes `on`/`off` there works. The schedule arms ("by calendar-away") when it
turns `on`, and disarms ("by calendar-away-ended") when it turns `off`, unless it is night
(`NIGHT_FROM` to `NIGHT_TO` in `settings.env`), when it stays armed. Buttons on the panel or the phone win until the next change.

So setting up Away for a new user means picking **one** way to feed that topic. Don't change
`schedule.js`.

**Test any method** without a calendar, from a machine with the MQTT login:

```sh
mosquitto_pub -h <pi> -u <user> -P <pass> -t sensors/door1/schedule/away -m on    # should arm within a second
mosquitto_pub -h <pi> -u <user> -P <pass> -t sensors/door1/schedule/away -m off   # should disarm
```

Then do a real test: ask the user to add a short event titled "Away test" that starts now. Wait for
the next check (up to 5 minutes), and see that the alarm arms and their phone gets "Armed by
calendar-away".

### Which method to use

Don't assume the user has a server, or n8n. Ask, then choose:

| The user has... | Use |
|---|---|
| Nothing yet (most people) | **A. n8n on the Pi** (recommended; install it as part of the stack) |
| An n8n somewhere on the internet that already reads their calendar | **B. Hosted n8n answers the Pi** (what the first build used) |
| No wish to run n8n at all | **C. Google Calendar's private iCal address** |
| No Google Calendar, or doesn't want one involved | **D. An Away switch on the panel** |

### A. n8n on the Pi (recommended)

n8n runs on the Pi next to Node-RED, signs in to Google once, checks the calendar every 5 minutes,
and publishes straight to the topic.

1. **Install n8n:** `extras/n8n.sh install` (or `./install.sh --with-n8n`). It's a big download:
   ask first.
2. **Make a Google sign-in for n8n.** Google needs an OAuth client, which the user creates
   themselves in the Google Cloud console. Tell them each click:
   - Create a project, then enable the **Google Calendar API**.
   - Set up the OAuth consent screen (type External, the user as a test user).
   - Create an OAuth client ID of type **Web application**.
   - Add the redirect URL that n8n's Google Calendar credential form shows.

   Google only accepts `https://` addresses with a public domain, or `http://localhost`, and a Pi
   on a home network has neither. So the user opens n8n through an SSH tunnel:
   `extras/n8n.sh tunnel` prints the command. Then n8n's address in their browser is
   `http://localhost:5678`, and the redirect URL it shows matches. No setting needs changing.
3. **In n8n**, the user creates a **Google Calendar OAuth2** credential with that client ID and
   secret, and signs in. Ask for read-only calendar access if the form offers a scope choice. The
   user does this sign-in, never the agent.
4. **Create an MQTT credential** in n8n: host `mosquitto`, port `1883`, user `stack`. The user
   types the password themselves; `./manage.sh passwords` shows it as MQTT `stack`.
5. **Import the workflow:** with `CALENDAR=n8n` in `settings.env`, `install.sh` writes `generated/away-from-calendar.json` with this
   device's topic filled in. In n8n: Workflows → Import from file. Then pick the two credentials on
   the Google Calendar and MQTT nodes. The workflow:
   - **Schedule Trigger**: every 5 minutes.
   - **Google Calendar → Event → Get Many**: primary calendar, events overlapping the next minute,
     search "Away", always output data (so "no events" still continues).
   - **Code**: `away` is `on` if any event title contains the word "away", else `off`.
   - **MQTT**: publishes it to `<prefix>/<device>/schedule/away`, retained.
6. Publish (activate) the workflow, then run the tests above.

### B. A hosted n8n answers the Pi (what the first build used)

The user's n8n on a server already reads their calendar, but it cannot reach MQTT on the home LAN.
So the Pi asks it instead:

- **n8n workflow** "Door alarm: Away from Google Calendar (asked by the Pi)":
  - Webhook (GET) whose path ends in a random key, Ignore Bots **off** (it rejects Node-RED's
    HTTP client).
  - The same Google Calendar and Code nodes as in A, using a **read-only** calendar credential.
  - Respond with the last node, which answers `{"away":"on"}` or `{"away":"off"}` and nothing else.
- **Node-RED** asks it every 5 minutes (function `nodered/away-check.js`) and publishes the answer
  to the topic.
  - The address comes from the tab's `AWAY_URL` setting. Node-RED stores it encrypted, and the
    install script reads it from `DOOR_AWAY_URL` in the stack's `.env`. The address is a secret, so
    the user adds that line to `.env` themselves (`nano .env`), then runs `install.sh` again.
  - If `AWAY_URL` is empty, the check switches itself off.
  - If the check fails for 30 minutes, the phone gets one "Calendar check failing" note.
- Only make changes on a production n8n with the user's explicit OK. Never copy credentials from
  one n8n to another: n8n's tools don't return secrets, and moving them is the user's job.

### C. Google Calendar's private iCal address (no n8n)

Google Calendar → Settings → the calendar → **Secret address in iCal format**. Anyone with that
address can read the calendar, so:

- The user pastes it themselves into a Node-RED setting stored encrypted, like `AWAY_URL`.
- Never put it in chat, logs or the write-up.

Node-RED fetches it every 5 minutes, works out whether an event titled Away covers "now", and
publishes `on`/`off` to the topic.
- Repeating events need a proper iCal parser: install a Node-RED iCal package (for example
  `node-red-contrib-ical-events`). Ask before installing it, because it is a download.
- A plain function only handles one-off events.

### D. An Away switch on the panel (no calendar)

Add a switch to `panel/DoorAlarm.json` that publishes `on`/`off` (retained) to the topic.

It's the simplest method, but the user has to remember to flip it.

## Other things an agent should know

- **Installing it:** copy `settings.env.example` to `settings.env`, fill it in from the interview
  (device name, delays, night hours, ntfy topic, panel yes/no), then run `./install.sh` in this
  folder. Run it again after any change; it replaces only its own Node-RED nodes.
  `./install.sh test` arms and disarms once; `./install.sh remove` takes it off again.
  - It needs ntfy (`extras/ntfy.sh install`). PanelWorks is installed on first use if the panel is on.
  - It writes `generated/how-it-was-installed.md`: a record of each step, the tool and why.
- **The device:** wire it from `hardware.md`, then from the stack folder:
  `ESP32_SKETCH=projects/door-alarm/firmware/door-node DEVICE_ID=door1 ./manage.sh esp32 secrets`,
  then `build` (or compile on the user's computer) and `flash`. Never pick a serial port that
  isn't an ESP32's USB chip; a 3D printer may be plugged in too.
- **The logic** is `nodered/alarm-logic.js`; the other functions are next to it, and
  `nodered/deploy.mjs` puts them all on Node-RED through its Admin API.
  - Settings reach the functions as the tab's environment variables (DEV, EXIT_S, ENTRY_S,
    NIGHT_FROM, NIGHT_TO, NTFY_TOPIC).
  - Secrets (ntfy password, button token, AWAY_URL) go into Node-RED's encrypted credentials.
    Check that `/flows` never shows them.
- **Commands** to the alarm go to `<prefix>/<device>/alarm/set`:
  - `arm[:who[:exit seconds]]`
  - `arm_now[:who]`
  - `disarm[:who]`
  - `silence[:who]`
- **Grafana:** `install.sh` writes `grafana/dashboards/door-alarm-<device>.json` from
  `grafana/door-alarm.json` (made by `scripts/make-door-dashboard.cjs` in the GitHub repository, not in the package). It has the
  alarm and door now, door openings in the time range, a timeline of both, and the last 20 events with
  who acted. All panels read `door_events` (fields `event`, `by`, `open`; tag `device`). `remove`
  deletes the file.
- **ntfy** limits how often each client may send. `extras/ntfy.sh` exempts the Pi, or the button
  check would use up the limit and alarm alerts would start failing (this happened once; see
  `example/build-log.md`).
- **Log every step** in the user's own `build-log.md` in this folder (`HH:MM  <stage>  <what>  (tool: ...; why: ...)`):
  their "how this was built" write-up is made from it. `example/` shows a finished pair of both.
