# Door alarm panel. The lamp, state, door and the buttons' commands are wired in DoorAlarm.json
# ("subscribe" and "publish"); this code adds two things:
#   - the countdown: while the alarm is arming or the door has just opened, the Arm or Disarm
#     button counts down the seconds left (Node-RED publishes when the delay ends, on .../alarm/ends)
#   - the "Recent events" list
# The buttons send arm / disarm / silence to @DEV@/alarm/set; the Node-RED "alarm logic"
# decides what happens, the same as for the phone-alert buttons and the schedule.
import time

NAMES = {"disarmed": "Disarmed", "exit_delay": "Arming (exit delay)", "armed": "Armed",
         "entry_delay": "Door opened while armed", "alarm": "ALARM"}
ARM, DISARM = "Arm (@EXIT_S@ s to leave)", "Disarm"
now = {"state": None, "ends": 0}


def mqttMon_MessageArrived(f, topic, payload, retained):
    what = topic.rsplit("/", 1)[-1]
    if what == "ends":
        now["ends"] = float(payload or 0)
        return
    if what == "state":
        now["state"] = payload
        f.cmdArm.Enabled = payload == "disarmed"          # Arm only makes sense when disarmed
    if retained:                                          # saved values on connect: no log line
        return
    text = NAMES.get(payload, payload) if what == "state" else \
        f"Door {payload}" if what == "door" else f"Sensor {payload}"
    f.lstLog.AddItem(time.strftime("%H:%M:%S  ") + text, 0)
    if f.lstLog.ListCount > 20:
        f.lstLog.RemoveItem(20)


def tmrCount_Timer(f):
    left = max(0, int(now["ends"] - time.time() + 0.99)) if now["ends"] else 0
    arm = f"Leave now: armed in {left} s" if now["state"] == "exit_delay" and left else ARM
    dis = f"Disarm ({left} s before the buzzer)" if now["state"] == "entry_delay" and left else DISARM
    if f.cmdArm.Caption != arm:
        f.cmdArm.Caption = arm
    if f.cmdDisarm.Caption != dis:
        f.cmdDisarm.Caption = dis
