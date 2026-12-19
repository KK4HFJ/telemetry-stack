# How to ask an AI assistant to build a project

*A beginner's guide, with real examples from building this telemetry stack.*

You don't need to know how to program to get a working project out of an AI coding assistant such as
Claude Code. You do need to be good at one thing: **saying what you want, where it should run, and
what must not happen.** The assistant chooses the tools and writes the code; you stay in charge of the
decisions.

This guide shows how to do that well. Every example comes from the conversation that built the
package you're holding: a Raspberry Pi sensor stack, an ESP32 that pretends to be a sensor, and a
phone control panel.

---

## 1. The five things a good request says

A request that works first time usually answers five questions. They don't have to be long.

| | Question | Example from this project |
|---|---|---|
| **Goal** | What should exist when it's done? | "A package a person can download to their Pi that installs everything, soup to nuts." |
| **Place** | Where does it run, and on what? | "The Pi is my test server." "I plugged an ESP32 classic into the Pi." |
| **What you have** | What's already there that it should use? | "My stack: n8n, Node-RED, InfluxDB, Grafana." "The Wi-Fi details are in the secrets.h file in my projects folder." |
| **Limits** | What must not be touched, broken or spent? | "Don't touch the VPS, it runs my production." "We have a small amount of bandwidth for the whole base." |
| **Done** | How will you know it worked? | "It can pretend to be a sensor": data from the board shows up in the database and the dashboard. |

If you leave one out, the assistant has to guess or ask. Guesses are where projects go wrong.

### Before and after

> ❌ **Make me a sensor dashboard.**

The assistant doesn't know where it runs, what sensors you have, or what "dashboard" means to you. It
will either ask a lot of questions or build something generic.

> ✅ **I have a Raspberry Pi 4 on my home network with Docker installed. I want a dashboard in Grafana
> showing temperature and humidity from a couple of ESP32 sensors I'll add later; make a pretend
> sensor for now so I can see it working. Don't open anything to the internet. It's done when I can
> open the dashboard on my laptop and see a graph moving.**

Goal, place, what you have, limits, done: all there, in four sentences.

---

## 2. Start small, then grow it

Big projects go best as a series of small requests, each one tested before the next. This stack was
built in this order, one message at a time:

1. *"Of my tech stack: n8n, Node-RED, InfluxDB, Grafana: which have an MCP connector?"* (a question, no building)
2. *"Sketch out the telemetry pipeline MCP tools."* (a plan to look at before anything is built)
3. *"Scaffold the MVP."* (the smallest working version)
4. *"Build the test flow."* then *"Run failure test."* (prove it works, then prove it notices when things break)
5. *"Register it."* (start using it for real)
6. *"I plugged an ESP32 into the Pi, let's see if we can program it remotely."* (add hardware)
7. *"I want a package a person can download to their Pi... soup to nuts."* (make it shareable)
8. *"Add the ESP32 tooling and PanelWorks as an optional install step."* (extras)

Notice the words **sketch**, **scaffold**, **MVP** ("minimum viable product") and **test**. Asking for a
sketch first costs nothing and lets you change direction before any work is done.

> 💡 **Ask for a plan when you're unsure.** "Before you build anything, tell me how you'd do it and
> what it would touch" is one of the most useful sentences you can type.

---

## 3. Say what's off-limits, early

The assistant can run commands on your computer and, if you let it, on other machines. Tell it the
boundaries up front. In this project, three short messages shaped everything that followed:

> *"My rented web server (VPS) runs my production. The Pi is my test server (plus OctoPrint processes). Let's use
> the Pi as the testbed, and not touch the VPS."*

From then on every test ran on the Pi, and the 3D printer's port (used by OctoPrint) was never
touched, even when flashing the ESP32 on the same Pi.

> *"Credentials are not that important on the Pi as the only PCs on my LAN are the Pi and my laptop.
> It's a local lab only."*

This told the assistant how careful to be. It still never printed passwords in the chat, but it could
store test logins on the Pi without asking every time.

> *"We have a small amount of bandwidth compared to the number of users. 900/400 for the whole base."*

This one changed the plan mid-task: the assistant stopped a 1 GB download on the Pi and compiled the
ESP32 firmware on the laptop instead, where the tools were already installed. That's also why, in the
finished package, the ESP32 compiler is an optional extra.

**Good limits to mention:**

- machines or accounts it must not touch ("production", "my work laptop", "the printer")
- money, bandwidth or time ("free tools only", "keep downloads small", "under an hour")
- who will use it ("home users who don't know what Traefik is")
- what it may do without asking ("you can flash the ESP32", "you can restart Node-RED")

---

## 4. Give permission for the risky parts, by name

Some steps can't be undone easily: flashing a chip, deleting data, sending messages, changing a
server. A good assistant stops and asks before these. Make the answer easy by naming the thing:

> ✅ *"I confirm you can play on the ESP32."*
> ✅ *"Go ahead and flash it when ready."*

A vague "do whatever you need" is weaker than it sounds: the assistant may still check with you,
because it can't tell which risky steps you had in mind.

---

## 5. Point to secrets instead of pasting them

Never paste a password into the chat if you can avoid it. Say where it lives instead:

> *"They should already be in the secrets.h file in my projects folder."*

The assistant read the Wi-Fi details from that file and copied them to the ESP32's settings without
ever showing them. When it needed to check that it had the right network, you only had to confirm the
name: *"SSID is HomeLab for verification."*

For logins on websites, sign in yourself in the browser and say "signed in, go ahead".

---

## 6. Correct course in plain words, any time

You can send a message while the assistant is working. Short corrections are normal and useful:

> *"It's behind Traefik, I think."* (a fact it didn't know; Node-RED was reachable only by host name)
> *"You can ask Claude Code, it has SSH to that box."* (a better route to the Pi)
> *"Most home users may not be concerned about Traefik, or even know what it is."* (a design change:
> the package now uses plain ports)

You don't need to know the fix. Describing what's wrong, or who it's for, is enough.

---

## 7. Ask it to show its working

You'll learn far more from your own projects than from any course. Ask:

- *"What did you just do, and why?"*
- *"Which tool did each step?"*
- *"What would break if I changed X?"*
- *"Write up how this was built so I can learn from it."*

This package goes one step further: when you run `./install.sh`, it writes
**`docs/how-this-was-built.md`** for *your* install. It lists every step it took on your Pi, the tool
it used (Docker, the InfluxDB command line, Node-RED's Admin API, Grafana's API...), the actual command,
and why that step is needed, using your ports and names. Passwords are left out. Read it once; it's the
fastest way to understand what's running on your Pi.

---

## 8. Templates you can copy

**A new project**

```text
I want to build: <what it does, in one sentence>.
It runs on: <computer / Pi / server, and its OS>.
I already have: <hardware, accounts, software, files it should use>.
Don't: <things to leave alone, limits on money/bandwidth/time>.
It's done when: <what you'll see or be able to do>.
Start with a short plan before building anything.
```

**Adding hardware**

```text
I plugged <board, e.g. an ESP32 classic> into <computer> by USB.
I want it to <job, e.g. send a temperature reading every 15 s to my MQTT broker>.
The Wi-Fi details are in <file>. You can flash it.
Don't touch <other devices on that computer, e.g. the 3D printer on ttyACM0>.
```

**Something is broken**

```text
<What you expected> but <what happened instead>.
It started after <change, if you know>.
Here's what I see: <error message, screenshot, or "the graph stopped at 3 pm">.
Find the cause first and tell me before changing anything.
```

**Make it shareable**

```text
Turn this into something other people can install on <their Pi / their PC>.
They are <who: beginners, home users, my club>. Keep it <limits: small download, no command line, ...>.
Test it on <a test machine> without touching what I already have running there.
```

---

## 9. Common mistakes

| Mistake | What happens | Instead |
|---|---|---|
| Asking for everything at once | A big, untested result that's hard to fix | Build in steps, test each one (section 2) |
| No "done" | It stops too early, or keeps adding things | Say what you'll see when it works |
| Not mentioning production | Tests run where they shouldn't | Name the test machine and what's off-limits |
| Pasting passwords | They end up in logs and history | Point to the file, or sign in yourself |
| Accepting "done" without checking | Surprises later | Ask "how did you test it?" and look yourself |
| Treating it as a black box | You can't fix or change it later | Ask why; read `how-this-was-built.md` |

---

## 10. A few words you'll hear

| Word | Meaning |
|---|---|
| **MQTT** | A simple way for devices to send small messages to a "broker" (here, Mosquitto). |
| **Broker** | The post office for MQTT messages. |
| **Topic** | The address on an MQTT message, like `sensors/garage/env`. |
| **Node-RED** | A visual tool where you wire boxes together to move and change data. |
| **InfluxDB** | A database for readings over time. |
| **Grafana** | Draws graphs and dashboards from the database. |
| **Docker / container** | A way to run each program in its own box, so they don't interfere. |
| **MCP** | A standard way for an AI assistant to use a tool, such as telemetry-mcp. |
| **Flash** | Write a program onto a chip like an ESP32. |
| **MVP** | The smallest version that does the job; build it first. |
| **Testbed** | A machine where breaking things is OK. |
