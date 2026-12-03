"""Scheduler tests with a pretend robot and a fake clock: no real robot, no real waiting.
Run: docker run --rm -v <buddy-app>:/src -w /src -e PYTHONPATH=/src buddy-app:0.3.0 python tests/test_sched.py"""
import asyncio, json, tempfile, sys
from datetime import datetime
from pathlib import Path
sys.path.insert(0, __import__("os").path.dirname(__import__("os").path.dirname(__import__("os").path.abspath(__file__))))
import buddy_sched as BS
from buddy_sched import Scheduler, TZ, TAG

FAILS = []
def ok(c, m): print(("PASS " if c else "FAIL ") + m); c or FAILS.append(m)


class Clock:
    def __init__(self, dt): self.t = dt.timestamp()
    def now(self): return datetime.fromtimestamp(self.t, TZ)
    async def sleep(self, s): self.t += s; await asyncio.sleep(0)


class FakeNotify:
    def __init__(self): self.sent = []
    async def send(self, ev, title, msg, prio=5): self.sent.append((ev, title))


class FakeRobot:
    """docked until a room command; then cleans for `clean_polls` status checks, returns, docks and charges"""
    def __init__(self, kind, clean_polls=6, leaves=True, start="docked"):
        self.kind = kind; self.name = "Testbot"; self.lock = asyncio.Lock(); self.calls = []
        self.v, self.st = start, ("charging" if start == "docked" else "segment_cleaning")
        self.clean_polls = clean_polls; self.leaves = leaves; self.left = 0
    async def refresh_status(self):
        if self.left > 0:
            self.left -= 1
            self.v, self.st = ("cleaning", "segment_cleaning") if self.left > 1 else ("returning", "returning_home") if self.left == 1 else ("docked", "charging")
    def vstate(self): return self.v, self.st
    def hass(self):
        S = {"vacuum.testbot": {}, "select.testbot_mop_intensity": {"attributes": {"options": ["low", "medium", "high"]}}}
        if self.kind == "v1": S.update({"select.testbot_cleaning_mode": {}, "select.testbot_mop_mode": {}})
        return {"states": S, "vacuum": "vacuum.testbot"}
    async def call(self, dom, svc, data, target):
        self.calls.append((dom, svc, json.dumps(data, sort_keys=True), (target or {}).get("entity_id")))
        if svc == "send_command" and self.leaves: self.left = self.clean_polls
    async def cmd(self, c, params=None): self.calls.append(("cmd", c, json.dumps(params), None))


def auto(p):
    return {"alias": "Robot: " + p["name"], "description": "Made by the card. " + TAG + json.dumps(p), "mode": "single", "triggers": [], "actions": []}


async def main():
    BS.POLL = 10
    d = Path(tempfile.mkdtemp())
    # Wednesday 3 Dec 2026, 09:59:50 local time
    clk = Clock(datetime(2026, 12, 2, 9, 59, 50, tzinfo=TZ))
    v1 = FakeRobot("v1"); q7 = FakeRobot("q7"); N = FakeNotify()
    S = Scheduler(d, {"r2": v1, "q7": q7}, N, now=clk.now, sleep=clk.sleep)

    # --- store, entity, verbatim read-back
    p1 = {"name": "Morning", "time": "10:00", "days": ["mon", "wed"], "steps": [
        {"rooms": [17, 18], "mode": "vacuum", "fan": "turbo", "water": "medium", "passes": 1},
        {"rooms": [18], "mode": "mop", "fan": "balanced", "water": "high", "route": "deep", "passes": 2}]}
    cfg = auto(p1); S.put("r2", "mmb_vac_testbot_1", cfg)
    ok(S.get("r2", "mmb_vac_testbot_1") == cfg, "config read back verbatim")
    st = S.states_for("r2"); ok(list(st) == ["automation.robot_morning"] and st["automation.robot_morning"]["attributes"]["id"] == "mmb_vac_testbot_1"
                                and st["automation.robot_morning"]["state"] == "on", "shows as automation.robot_morning, on, with its id")
    ok(S.states_for("q7") == {}, "not shown on the other robot")
    try: S.put("r2", "mmb_vac_bad", {"description": "no tag"}); ok(False, "untagged config refused")
    except ValueError: ok(True, "untagged config refused")
    ok(json.loads((d / "schedules.json").read_text())["mmb_vac_testbot_1"]["robot"] == "r2", "saved to schedules.json")

    # --- fires at 10:00 on Wednesday, once
    loop = asyncio.create_task(S.loop())
    for _ in range(30): await clk.sleep(1)   # to 10:00:20
    ok("mmb_vac_testbot_1" in S.running or v1.calls, "fired at 10:00 on a listed day")
    while S.running: await clk.sleep(5)
    seq = [(c[0], c[1], c[2]) for c in v1.calls]
    exp = [("select", "select_option", '{"option": "vacuum"}'), ("vacuum", "set_fan_speed", '{"fan_speed": "turbo"}'),
           ("vacuum", "send_command", '{"command": "app_segment_clean", "params": [{"repeat": 1, "segments": [17, 18]}]}'),
           ("select", "select_option", '{"option": "mop"}'), ("select", "select_option", '{"option": "high"}'), ("select", "select_option", '{"option": "deep"}'),
           ("vacuum", "send_command", '{"command": "app_segment_clean", "params": [{"repeat": 2, "segments": [18]}]}'),
           ("cmd", "app_set_dryer_status", '{"status": 1}')]
    ok(seq == exp, "V1 commands in order: mode, suction, rooms (repeat), mop mode/water/route, rooms (repeat 2), dryer" + ("" if seq == exp else f"\n   got {seq}"))
    ok(N.sent == [], "no notification for a normal run")
    n_calls = len(v1.calls)
    for _ in range(12): await clk.sleep(5)    # rest of the minute and beyond: no second run
    ok(len(v1.calls) == n_calls, "doesn't fire twice in the same minute")

    # --- Thursday: not a listed day
    clk.t = datetime(2026, 12, 3, 9, 59, 50, tzinfo=TZ).timestamp()
    for _ in range(40): await clk.sleep(1)
    ok(len(v1.calls) == n_calls, "doesn't fire on an unlisted day (Thursday)")

    # --- turned off: doesn't fire
    S.service("r2", "turn_off", "automation.robot_morning")
    ok(S.states_for("r2")["automation.robot_morning"]["state"] == "off", "turn_off -> off")
    clk.t = datetime(2026, 12, 7, 9, 59, 50, tzinfo=TZ).timestamp()   # Monday
    for _ in range(40): await clk.sleep(1)
    ok(len(v1.calls) == n_calls, "switched-off programme doesn't fire")
    S.service("r2", "turn_on", "automation.robot_morning")

    # --- Q7: no repeat, so "twice" runs the step twice; no dryer
    p2 = {"name": "Upstairs", "time": "11:00", "days": ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], "steps": [
        {"rooms": [11], "mode": "vacuum", "fan": "max", "water": "low", "passes": 2}]}
    S.put("q7", "mmb_vac_testbot2_1", auto(p2))
    S.service("q7", "trigger", "automation.robot_upstairs")   # Run now
    while S.running: await clk.sleep(5)
    rc = [c for c in q7.calls if c[1] == "send_command"]
    ok(len(rc) == 2 and all('"room_ids": [11]' in c[2] for c in rc), "Q7 'twice' = two room cleans")
    ok(not any(c[0] == "cmd" for c in q7.calls), "no dryer command for the Q7")
    ok(not any("cleaning_mode" in str(c[3]) for c in q7.calls), "Q7 without a cleaning_mode select: none sent")

    # --- not on the dock: skipped + notification
    away = FakeRobot("v1", start="cleaning"); S.robots["away"] = away
    S.put("away", "mmb_vac_away_1", auto({**p1, "name": "Away test"}))
    S.service("away", "trigger", "automation.robot_away_test")
    while S.running: await clk.sleep(5)
    ok(away.calls == [] and N.sent[-1] == ("schedule", "Away test skipped"), "not docked -> skipped, notified")

    # --- robot never leaves the dock: stops after 2 min, notifies
    stuck = FakeRobot("v1", leaves=False); S.robots["stuck"] = stuck
    S.put("stuck", "mmb_vac_stuck_1", auto({**p1, "name": "Stuck test"}))
    t0 = clk.t; S.service("stuck", "trigger", "automation.robot_stuck_test")
    while S.running: await clk.sleep(5)
    ok(N.sent[-1] == ("schedule", "Stuck test didn't finish") and sum(1 for c in stuck.calls if c[1] == "send_command") == 1,
       "didn't leave the dock -> stops after step 1, notified")

    # --- run now twice: second ignored while running
    S.service("r2", "trigger", "automation.robot_morning"); first = S.running.get("mmb_vac_testbot_1")
    S.service("r2", "trigger", "automation.robot_morning")
    ok(S.running.get("mmb_vac_testbot_1") is first, "second Run now while running is ignored")
    while S.running: await clk.sleep(5)

    # --- delete
    S.delete("r2", "mmb_vac_testbot_1"); ok("automation.robot_morning" not in S.states_for("r2"), "delete removes it")
    loop.cancel()
    print("failures:", len(FAILS))

asyncio.run(main())
