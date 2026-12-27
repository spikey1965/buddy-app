"""Buddy schedules: the card's cleaning programmes, stored and run by the app instead of Home Assistant.

The card saves a programme as a Home Assistant automation whose description carries the programme itself after
"mmb-vac:" (name, time, days, steps). The app stores that automation body unchanged (so the card reads back exactly
what it wrote), shows it as an automation.* entity, and runs the programme from the tagged JSON with the same rules
as the card's automation:
  - only if the robot is on its dock (else: skipped + notification)
  - per step: mode, suction, mop water, mop route, then the room clean; wait up to 2 min for it to leave the dock, then
    up to 90 min for it to settle (V1: docked + charging/charging_complete/idle for 90 s; Q7: docked for 90 s)
  - Q7 has no repeat: "Twice" runs the step again; V1 sends repeat
  - after mop steps on V1 robots: start the mop dryer
  - one run per programme at a time; missed runs (app was down) are not caught up
Data: DATA/schedules.json  {id: {"robot": duid, "config": {...automation...}, "on": true, "last": iso|null}}
"""
import asyncio, json, logging, os, re
from datetime import datetime
from zoneinfo import ZoneInfo
from aiohttp import web

log = logging.getLogger("buddy.sched")
TAG = "mmb-vac:"
DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
TZ = ZoneInfo(os.environ.get("TZ") or "UTC")
SETTLE_S, LEAVE_TIMEOUT, SETTLE_TIMEOUT, STEP_GAP = 90, 120, 90 * 60, 30
POLL = 10


def slug(s):
    return re.sub(r"[^a-z0-9]+", "_", (s or "").lower()).strip("_")


def programme(cfg):
    try: return json.loads(str(cfg.get("description", "")).split(TAG, 1)[1])
    except Exception: return None


class Scheduler:
    def __init__(self, data, robots, notifier, now=None, sleep=None):
        self.file = data / "schedules.json"; self.robots = robots; self.notify = notifier
        self.d = json.loads(self.file.read_text()) if self.file.exists() else {}
        self.running = {}   # id -> task
        self.fired = {}     # id -> "YYYY-MM-DD HH:MM" last fired (no double fire in the same minute)
        self.now = now or (lambda: datetime.now(TZ)); self.sleep = sleep or asyncio.sleep

    def save(self):
        tmp = self.file.with_suffix(".tmp"); tmp.write_text(json.dumps(self.d, indent=1)); tmp.replace(self.file)

    # ---------- what the card sees ----------
    def entity_of(self, sid):
        return "automation." + slug(self.d[sid]["config"].get("alias") or sid)

    def states_for(self, duid):
        out = {}
        for sid, s in self.d.items():
            if s["robot"] != duid: continue
            eid = self.entity_of(sid)
            out[eid] = {"entity_id": eid, "state": "on" if s.get("on", True) else "off",
                        "attributes": {"id": sid, "friendly_name": s["config"].get("alias", sid), "last_triggered": s.get("last"),
                                       "current": 1 if sid in self.running else 0},
                        "last_updated": s.get("last"), "last_changed": s.get("last")}
        return out

    def by_entity(self, eid):
        return next((sid for sid in self.d if self.entity_of(sid) == eid), None)

    # ---------- config API (the card's callApi config/automation/config/<id>) ----------
    def get(self, duid, sid):
        s = self.d.get(sid)
        if not s or s["robot"] != duid: raise web.HTTPNotFound()
        return s["config"]

    def put(self, duid, sid, cfg, page=None):
        if not re.fullmatch(r"[a-z0-9_]{1,120}", sid): raise ValueError("bad id")
        if not programme(cfg): raise ValueError("This doesn't look like a Buddy programme.")
        old = self.d.get(sid)
        if old and old["robot"] != duid: raise ValueError("That programme belongs to another robot.")
        rooms = lambda c: [st.get("rooms") for st in (programme(c) or {}).get("steps") or []]
        R = self.robots.get(duid); floor = getattr(R, "floor", None)
        if old and rooms(old["config"]) == rooms(cfg): floor = old.get("floor")   # same rooms (a new time, say): still the floor it was made on
        elif page is not None and hasattr(R, "floor_id") and page != R.floor_id(): raise ValueError("The robot has changed floor. Wait for the new map, then pick the rooms again.")
        self.d[sid] = {"robot": duid, "floor": floor, "config": cfg, "on": old.get("on", True) if old else True, "last": old.get("last") if old else None}
        self.save(); log.info("saved programme %s (%s)", sid, cfg.get("alias"))

    def delete(self, duid, sid):
        s = self.d.get(sid)
        if not s or s["robot"] != duid: raise web.HTTPNotFound()
        t = self.running.pop(sid, None)
        if t: t.cancel()
        del self.d[sid]; self.save(); log.info("deleted programme %s", sid)

    def service(self, duid, svc, eid):
        sid = self.by_entity(eid)
        if not sid or self.d[sid]["robot"] != duid: raise ValueError("No such programme.")
        if svc == "turn_on": self.d[sid]["on"] = True; self.save()
        elif svc == "turn_off": self.d[sid]["on"] = False; self.save()
        elif svc == "toggle": self.d[sid]["on"] = not self.d[sid].get("on", True); self.save()
        elif svc == "trigger": self.start(sid, why="run now")
        else: raise ValueError(f"automation.{svc} isn't supported")

    # ---------- running ----------
    def start(self, sid, why):
        if sid in self.running and not self.running[sid].done():
            log.info("programme %s already running, %s ignored", sid, why); return False
        self.d[sid]["last"] = self.now().isoformat(); self.save()
        self.running[sid] = asyncio.create_task(self.run(sid))
        return True

    async def loop(self):
        while True:
            try:
                now = self.now(); key = now.strftime("%Y-%m-%d %H:%M"); hm = now.strftime("%H:%M"); day = DAYS[now.weekday()]
                for sid, s in list(self.d.items()):
                    p = programme(s["config"])
                    if not p or not s.get("on", True) or p.get("time") != hm: continue
                    if p.get("days") and day not in p["days"]: continue
                    if self.fired.get(sid) == key: continue
                    self.fired[sid] = key; log.info("time for %s (%s)", sid, p.get("name")); self.start(sid, why="schedule")
            except Exception as e:
                log.warning("scheduler: %s", e)
            await self.sleep(15)

    async def _state(self, R):
        async with R.lock:
            try: await R.refresh_status()
            except Exception as e: log.warning("%s status: %s", R.name, e)
        return R.vstate()

    async def _wait(self, R, cond, timeout):
        waited = 0
        while waited <= timeout:
            if cond(*(await self._state(R))): return True
            await self.sleep(POLL); waited += POLL
        return False

    async def _settled(self, R, timeout):
        """docked and quiet for SETTLE_S in a row (V1: status charging/charging_complete/idle)"""
        quiet = 0; waited = 0
        while waited <= timeout:
            v, st = await self._state(R)
            ok = v == "docked" and (R.kind == "q7" or st in ("charging", "charging_complete", "idle"))
            quiet = quiet + POLL if ok else 0
            if quiet >= SETTLE_S: return True
            await self.sleep(POLL); waited += POLL
        return False

    async def run(self, sid):
        s = self.d.get(sid); p = programme(s["config"]) if s else None
        R = self.robots.get(s["robot"]) if s else None
        if not p or not R: return
        name = p.get("name") or "Programme"
        try:
            v, _ = await self._state(R)
            if v != "docked":
                log.info("%s skipped: robot is %s", name, v)
                await self.notify.send("schedule", f"{name} skipped", f"{R.name} wasn't on its dock ({v}), so \"{name}\" didn't run.", 6); return
            # its rooms belong to one floor, and only you know which floor the robot is standing on: never change the map by itself
            if getattr(R, "wrong_floor", None) and R.wrong_floor(s.get("floor")):
                log.info("%s skipped: another floor's map is loaded", name)
                await self.notify.send("schedule", f"{name} skipped", f"{R.name} has another floor's map loaded, so \"{name}\" didn't run.", 6); return
            ents = R.hass()["states"]; V = R.hass()["vacuum"]
            def find(suffix): return next((e for e in ents if e.startswith("select.") and e.endswith(suffix)), None)
            cm, mi, mm = find("_cleaning_mode"), find("_mop_intensity"), find("_mop_mode")
            for i, st in enumerate(p.get("steps") or []):
                if i: await self.sleep(STEP_GAP)
                mode = st.get("mode", "vacuum")
                if cm: await R.call("select", "select_option", {"option": mode}, {"entity_id": cm})
                elif mi and mode == "vacuum" and "off" in (ents[mi]["attributes"].get("options") or []):
                    await R.call("select", "select_option", {"option": "off"}, {"entity_id": mi})
                if mode != "mop" and st.get("fan"): await R.call("vacuum", "set_fan_speed", {"fan_speed": st["fan"]}, {"entity_id": V})
                if mode != "vacuum" and mi and st.get("water"): await R.call("select", "select_option", {"option": st["water"]}, {"entity_id": mi})
                if mode != "vacuum" and mm and st.get("route"): await R.call("select", "select_option", {"option": st["route"]}, {"entity_id": mm})
                rooms = [int(x) for x in st.get("rooms") or []]; passes = max(1, int(st.get("passes") or 1))
                for n in range(passes if R.kind == "q7" else 1):
                    if n: await self.sleep(STEP_GAP)
                    await self.sleep(STEP_GAP)
                    if R.kind == "q7":
                        await R.call("vacuum", "send_command", {"command": "service.set_room_clean", "params": {"room_ids": rooms}}, {"entity_id": V})
                    else:
                        await R.call("vacuum", "send_command", {"command": "app_segment_clean", "params": [{"segments": rooms, "repeat": passes}]}, {"entity_id": V})
                    log.info("%s step %d%s started: rooms %s", name, i + 1, f" pass {n + 1}" if n else "", rooms)
                    if not await self._wait(R, lambda v, st: v != "docked", LEAVE_TIMEOUT):
                        raise RuntimeError(f"step {i + 1}: the robot didn't leave its dock")
                    if not await self._settled(R, SETTLE_TIMEOUT):
                        raise RuntimeError(f"step {i + 1}: the robot didn't finish within 90 minutes")
            if R.kind != "q7" and any(st.get("mode") != "vacuum" for st in p.get("steps") or []):
                try: await R.cmd("app_set_dryer_status", {"status": 1})
                except Exception as e: log.info("dryer: %s", e)
            log.info("%s finished", name)
        except asyncio.CancelledError:
            raise
        except Exception as e:
            log.warning("%s stopped: %s", name, e)
            await self.notify.send("schedule", f"{name} didn't finish", f"{R.name}: {e}.", 7)
        finally:
            self.running.pop(sid, None)
