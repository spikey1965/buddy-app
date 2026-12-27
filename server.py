"""Buddy: the Roborock Buddy Card as a standalone app (no Home Assistant).

Holds one python-roborock session for the account and presents each robot to the unchanged card in the same shape
Home Assistant's Roborock integration does (entity ids, translation_keys, state strings, options, units).
Stage 3: app password (buddy_auth), Roborock sign-in screen, schedules run by the app (buddy_sched),
notifications to Gotify/ntfy/Pushover/Telegram/Discord/Home Assistant/webhook (buddy_notify), PWA files in web/.

Env: DATA (default /data; also HOME, where python-roborock keeps .roborock), PORT (8797), BIND (127.0.0.1),
     DEVICES (optional comma-separated duids to show; default every robot on the account), TZ (schedules).
Blocked on purpose: send_command save_map (rewrites the robot's map).
"""
import asyncio, json, logging, os, re, time
from datetime import datetime, timezone
from pathlib import Path
from aiohttp import web
from roborock.cli import RoborockContext, ConnectionCache
from buddy_auth import Auth
from buddy_notify import Notifier
from buddy_sched import Scheduler
from roborock.roborock_typing import RoborockCommand as C

log = logging.getLogger("buddy")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
for n in ("roborock", "aiomqtt"):
    logging.getLogger(n).setLevel(logging.WARNING)

DEVICES = [d.strip() for d in os.environ.get("DEVICES", os.environ.get("DEVICE", "")).split(",") if d.strip()]
DATA = Path(os.environ.get("DATA", "/data")); DATA.mkdir(parents=True, exist_ok=True)
VERSION = "0.3.3"
SESSION_FILE = Path(os.environ.get("HOME", str(DATA))) / ".roborock"
WEB = Path(__file__).parent / "web"

CLEANING = {"cleaning", "spot_cleaning", "segment_cleaning", "zoned_cleaning", "going_to_target", "remote_control_active",
            "manual_mode", "mapping", "patrol", "robot_status_mopping", "clean_mop_cleaning", "clean_mop_mopping",
            "segment_mopping", "segment_clean_mop_cleaning", "segment_clean_mop_mopping", "zoned_mopping",
            "zoned_clean_mop_cleaning", "zoned_clean_mop_mopping", "starting"}
RETURNING = {"returning_home", "docking", "back_to_dock_washing_duster", "going_to_wash_the_mop"}
DOCKED = {"charging", "charging_complete", "emptying_the_bin", "washing_the_mop", "attaching_the_mop",
          "detaching_the_mop", "air_drying_stopping", "in_call", "updating"}


from roborock.data.v1.v1_code_mappings import RoborockStateCode, RoborockErrorCode, RoborockDockTypeCode as DT
from roborock.data.b01_q7.b01_q7_code_mappings import (WorkStatusMapping, SCWindMapping, WaterLevelMapping,
    CleanTypeMapping, CleanPathPreferenceMapping, CleanRepeatMapping)
from roborock.roborock_message import RoborockB01Props as QP
Q7_STATUS = [m.value for m in WorkStatusMapping if m.value != "unknown"]
Q7_CLEANING = {"sweep_moping", "sweep_moping_2", "moping", "working_sleep"}
Q7_DOCKED = {"charging", "mop_cleaning", "mop_airdrying", "updating"}
# consumables come back as minutes used; lifetimes (h) match what HA shows for the Q7
Q7_LIFE = {"main_brush": ("main_brush_time_left", 300), "side_brush": ("side_brush_time_left", 200),
           "hypa": ("filter_time_left", 150), "main_sensor": ("sensor_time_left", 30), "mop_life": ("mop_life_time_left", 180)}
Q7_PROPS = [QP.STATUS, QP.FAULT, QP.WIND, QP.WATER, QP.MODE, QP.QUANTITY, QP.CLEANING_TIME, QP.CLEANING_AREA, QP.WORK_MODE,
            QP.CHARGE_STATE, QP.MAIN_BRUSH, QP.SIDE_BRUSH, QP.MOP_LIFE, QP.MAIN_SENSOR, QP.HYPA, QP.REPEAT_STATE,
            QP.CLEAN_PATH_PREFERENCE, QP.CURRENT_MAP_ID]
STATE_OPTS = [c.name for c in RoborockStateCode]
ERROR_OPTS = [c.name for c in RoborockErrorCode]


def slug(s):
    return re.sub(r"[^a-z0-9]+", "_", s.lower()).strip("_")


def iso(ts):
    return datetime.fromtimestamp(ts, timezone.utc).isoformat() if ts else None


class Hub:
    """one python-roborock session (device manager) for every robot on the account"""
    def __init__(self):
        self.ctx = self.dm = None; self.lock = asyncio.Lock()

    async def manager(self):
        async with self.lock:
            if self.dm is None:
                self.ctx = RoborockContext(); self.dm = await self.ctx.get_device_manager()
            return self.dm

    async def reset(self):
        async with self.lock:
            dm, self.dm = self.dm, None
        if dm:
            try: await dm.close()
            except Exception: pass


class Robot:
    def __init__(self, duid):
        self.duid = duid; self.dir = DATA / duid; self.dir.mkdir(parents=True, exist_ok=True)
        self.userdata = self.dir / "user_data.json"
        self.dev = self.p = None; self.base = slug(duid)
        self._snap = None; self.fail_since = None; self.offline_sent = False; self.fails = 0
        self.name = "Robot"; self.model = ""; self.rooms = {}; self.map_png = b""; self.map_stamp = ""
        self.pos = None; self.room_now = None; self.bounds = {}; self.summary = None; self.last = None; self.cons = {}
        self.ud = json.loads(self.userdata.read_text()) if self.userdata.exists() else {}
        self.floor = None; self.floors = {}   # the map the robot has loaded (its number) and the names of all of them
        self.kind = None; self.q = None; self.map_id = None; self.updated = 0.0; self.lock = asyncio.Lock(); self.ok = False; self.err = ""

    # ---------- connection + refresh ----------
    async def connect(self):
        self.dev = await (await HUB.manager()).get_device(self.duid)
        if self.dev is None: raise RuntimeError("this robot isn't on the Roborock account any more")
        if self.dev.v1_properties is not None:
            self.kind = "v1"; self.p = self.dev.v1_properties; await self.p.start()
        elif getattr(self.dev, "b01_q7_properties", None) is not None:
            self.kind = "q7"; self.p = self.dev.b01_q7_properties
        else:
            raise RuntimeError(f"{self.dev.name}: this robot type isn't supported yet")
        self.name = self.ud.get("_name") or self.dev.name
        self.base = slug(self.dev.name)   # entity ids follow the robot's own name, so a rename in the app keeps programmes and settings
        self.model = getattr(getattr(self.dev, "product", None), "model", "") or ""
        await self.refresh_all()

    async def refresh_status(self):
        if self.kind == "q7":
            r = await self.p.query_values(Q7_PROPS)
            if r is None: raise RuntimeError("no answer from the robot")
            self.q = r
        else:
            await self.p.status.refresh()
        self.updated = time.time(); self.ok = True

    async def refresh_all(self):
        async with self.lock:
            await self.refresh_status()
            if self.kind == "q7":
                self.cons = {}
                for prop, (key, life) in Q7_LIFE.items():
                    used = getattr(self.q, {"main_brush": "main_brush", "side_brush": "side_brush", "hypa": "hypa", "main_sensor": "main_sensor", "mop_life": "mop_life"}[prop], None)
                    if used is not None: self.cons[key] = max(0.0, life - used / 60) * 3600
                try:
                    await asyncio.wait_for(self.p.clean_summary.refresh(), 40); self.summary = self.p.clean_summary
                except Exception as e: log.warning("q7 summary: %s", e)
                await self.refresh_map(); return
            c = self.p.consumables; await c.refresh()
            self.cons = {k: getattr(c, k) for k in ("main_brush_time_left", "side_brush_time_left", "filter_time_left", "sensor_time_left", "strainer_time_left")}
            if self.floor is None: self.rooms = await self.read_rooms()   # room names even when the first map answer is slow
            cs = self.p.clean_summary; await cs.refresh(); self.summary = cs
            self.last = getattr(cs, "last_clean_record", None)
            await self.refresh_map(rooms=True)

    # ---------- floors ----------
    def floor_now(self):
        """the number of the map the robot has loaded (None: it isn't saying)"""
        return getattr(getattr(self.p, "status", None), "current_map", None) if self.kind == "v1" else None

    def floor_changed(self):
        f = self.floor_now(); return f is not None and self.floor is not None and f != self.floor

    def floor_name(self, f=None):
        """what the card knows a floor by. The first floor this app ever saw stays "Map 0", so everything saved for it stays with it."""
        f = self.floor if f is None else f; base = self.ud.get("_floor_base")
        if f is None or base is None or f == base or len(self.floors) == 1: return "Map 0"   # one map: always the same place, also after a new map got another number
        n = self.floors.get(f) or f"Map {f}"; same = [x for x in self.floors if x != base and (self.floors[x] or f"Map {x}") == n]
        return f"{n} (map {f})" if n == "Map 0" or len(same) > 1 else n

    def floor_id(self): return "" if self.floor_name() == "Map 0" else f"floor_{self.floor}"

    def wrong_floor(self, base_now):
        """is the robot's loaded map another floor than this one? (a robot with one map only has one floor)"""
        f = self.floor_now(); want = self.ud.get("_floor_base") if base_now is None else base_now
        return len(self.floors) != 1 and None not in (f, want) and f != want

    def check_page(self, dom, data, page):
        """the page says which floor it's showing: its rooms, zones and walls only mean something on that one"""
        c = str((data or {}).get("command", ""))
        if page is not None and page != self.floor_id() and c in ("app_segment_clean", "app_zoned_clean", "app_goto_target", "save_map"):
            raise ValueError("The robot has changed floor. Wait for the new map, then pick again.")

    async def read_rooms(self):
        await self.p.rooms.refresh()
        return {r["segmentId"]: r.get("rawName") or f"Room {r['segmentId']}" for r in self.p.rooms.as_dict().get("rooms", [])}

    async def load_floor(self, f):
        """have the robot load another floor's map, then read that floor (call without the lock)"""
        if self.busy(): raise ValueError("The robot is busy. Try again when it's back on the dock.")
        async with self.lock:
            await self.p.maps.set_current_map(f); log.info("%s: loading %s", self.name, self.floors.get(f) or f"map {f}")
            for _ in range(5):
                await asyncio.sleep(3); await self.refresh_status()
                if self.floor_now() == f: break
            else: raise ValueError("The robot didn't load that floor's map.")
            await self.refresh_map()

    async def refresh_map(self, rooms=False):
        for _ in range(3):
            f = self.floor_now(); new = self.kind == "v1" and f is not None and f != self.floor; names = None
            if new or rooms and self.kind == "v1":
                names = await self.read_rooms()
                try:
                    await asyncio.wait_for(self.p.maps.refresh(), 20); self.floors = {m.map_flag: (m.name or "").strip() for m in self.p.maps.map_info or []}
                except Exception as e: log.info("%s: no list of floors: %s", self.name, str(e)[:120])
            if self.kind == "q7":
                await asyncio.wait_for(self.p.map.refresh(), 40)   # map_content needs the current map id from here
            m = self.p.map_content; await asyncio.wait_for(m.refresh(), 40)
            if len(self.floors) > 1:   # changed floor while this was read? then read it again
                await self.refresh_status()
                if self.floor_now() not in (None, f): continue
            break
        else: raise RuntimeError("the robot kept changing floor")
        if new:
            if self.ud.get("_floor_base") is None: self.ud["_floor_base"] = f; self.save()
            if self.floor is not None:
                log.info("%s changed floor: %s", self.name, self.floors.get(f) or f"map {f}")
                self.map_png = b""; self.pos = None; self.room_now = None; self.bounds = {}
            self.floor = f
        if names is not None: self.rooms = names
        if m.image_content:
            self.map_png = m.image_content; self.map_stamp = datetime.now(timezone.utc).isoformat()
        md = m.map_data
        if md is not None and getattr(md, "vacuum_position", None) is not None:
            self.pos = {"x": md.vacuum_position.x, "y": md.vacuum_position.y}
        # the room under the robot, read from the map's own room pixels (like HA). Over a doorway or wall pixel there is
        # none: keep the last room instead of guessing from room rectangles, which overlap and made the name flicker.
        vr = getattr(md, "vacuum_room", None) if md is not None else None
        if vr is not None:
            self.room_now = int(vr)
        if md is not None and getattr(md, "rooms", None):
            self.bounds = {int(k): (r.x0, r.y0, r.x1, r.y1) for k, r in md.rooms.items()}
            if self.kind == "q7":
                self.rooms = {int(k): (r.name or f"Room {k}") for k, r in md.rooms.items()}

    def busy(self):
        if self.kind == "q7":
            return (self.q.status_name if self.q else "") in Q7_CLEANING | {"docking", "paused"}
        n = self.p.status.state_name or ""
        return n in CLEANING or n in RETURNING or n in {"washing_the_mop", "emptying_the_bin"}

    def vstate(self):
        """(HA vacuum state, status name) right now"""
        if not self.ok or self.p is None: return "unavailable", None
        if self.kind == "q7":
            name = self.q.status_name if self.q else "unknown"
            return ("cleaning" if name in Q7_CLEANING else "returning" if name == "docking" else "paused" if name == "paused"
                    else "docked" if name in Q7_DOCKED else "idle"), name
        name = self.p.status.state_name or "unknown"
        return ("cleaning" if name in CLEANING else "returning" if name in RETURNING else "paused" if name == "paused"
                else "error" if name in {"error", "charging_problem"} else "docked" if name in DOCKED else "idle"), name

    def _area_time(self):
        if self.kind == "q7":
            q = self.q
            return (round((q.cleaning_area or 0) / 100, 1), q.cleaning_time or 0) if q else (0, 0)
        st = self.p.status
        return (st.square_meter_clean_area or 0, round((st.clean_time or 0) / 60))

    async def events(self):
        """notifications on changes only; the first look after start just sets the baseline"""
        v, st = self.vstate(); a, t = self._area_time()
        water = bool(self.kind == "v1" and self.p.status.water_shortage_status)
        room = self.rooms.get(self.room_now) if self.kind == "v1" else None
        # V1: the robot's own "job in progress" flag stays on through mid-clean trips to wash the mops, so "finished" waits for the whole job
        task = bool(self.p.status.in_cleaning) if self.kind == "v1" else v in ("cleaning", "returning", "paused")
        prev, self._snap = self._snap, {"v": v, "st": st, "water": water, "a": a, "t": t, "room": room, "task": task}
        if prev is None or (prev["v"], prev["st"], prev.get("room")) != (v, st, room):
            log.info("%s now %s / %s%s%s", self.name, v, st, f" in {room}" if room else "", " (job on)" if task else "")
        if prev is None: return
        # the job flag drops as soon as it heads home, so remember a job was running until the robot is actually back
        if task: self.job_on = True
        v1_done = self.kind == "v1" and getattr(self, "job_on", False) and not task and v in ("docked", "idle")
        if v1_done: self.job_on = False
        if v1_done or (self.kind != "v1" and prev["v"] in ("cleaning", "returning") and v in ("docked", "idle")):
            a2, t2 = max(a, prev["a"]), max(t, prev["t"])
            await NOTIFY.send("finished", f"{self.name} finished", f"Cleaned {a2:g} m² in {t2} min.", 4)
        if v == "error" and prev["v"] != "error":
            err = (self.p.status.error_code_name or "it's stuck").replace("_", " ")
            await NOTIFY.send("stuck", f"{self.name} needs help", f"{err[0].upper() + err[1:]}. Sort it out, then send it home or start it again.", 8)
        if water and not prev["water"]:
            await NOTIFY.send("water", f"{self.name}: clean water tank empty", "Fill the clean water tank on the dock.", 6)

    async def loop(self):
        n = 0
        while True:
            try:
                if not self.ok:
                    await self.connect()
                else:
                    async with self.lock:
                        await self.refresh_status()
                        if self.floor_changed() or self.busy() and n % 3 == 0:
                            await self.refresh_map()
                    if n % 60 == 0 and n:
                        await self.refresh_all()
                self.err = ""
                if self.fails >= 2:
                    log.info("%s reachable again after %d failed tries", self.name, self.fails)
                if self.offline_sent:
                    await NOTIFY.send("offline", f"{self.name} is back", "Buddy can reach it again.", 3)
                self.fail_since = None; self.offline_sent = False; self.fails = 0
                await self.events()
            except Exception as e:  # keep serving the last good state
                self.err = str(e)
                self.fail_since = self.fail_since or time.time(); self.fails += 1
                if self.fails == 1:
                    log.warning("%s refresh failed: %s", self.name, e)
                elif self.fails % 12 == 0:   # about once an hour once backed off, not every try
                    log.warning("%s still unreachable: %d tries since %s (last: %s)", self.name, self.fails,
                                time.strftime("%H:%M", time.localtime(self.fail_since)), str(e)[:120])
                if self.fails % 6 == 0:   # keeps failing: connect again from scratch (new session if every robot is failing)
                    if ROBOTS and all(r.fails >= 6 for r in ROBOTS.values()):
                        log.warning("every robot failing: new Roborock session"); await HUB.reset()
                        for r in ROBOTS.values(): r.ok = False
                    self.ok = False
                if not self.offline_sent and time.time() - self.fail_since > 600:
                    self.offline_sent = True
                    await NOTIFY.send("offline", f"Can't reach {self.name}", f"Buddy hasn't been able to reach it for 10 minutes ({e}).", 6)
            n += 1
            await asyncio.sleep(self.retry_delay())

    def retry_delay(self):
        """5 s while cleaning, 30 s normally; when the robot keeps failing, back off 60/120/240 s up to 5 min."""
        if self.fails >= 4:
            return min(300, 30 * 2 ** (self.fails - 3))
        return 5 if (self.ok and self.busy()) else 30

    # ---------- Home-Assistant-shaped view ----------
    def hass(self):
        if self.kind == "q7":
            return self.hass_q7()
        st = self.p.status; s = self.base; D = "buddy_" + slug(self.duid)
        V = f"vacuum.{s}"; S = {}; E = {}
        def put(eid, state, tk=None, **attrs):
            S[eid] = {"entity_id": eid, "state": "unknown" if state is None else state, "attributes": attrs,
                      "last_updated": iso(self.updated), "last_changed": iso(self.updated)}
            E[eid] = {"entity_id": eid, "device_id": D, "platform": "roborock", "translation_key": tk}
        name = st.state_name or "unknown"
        vstate = "cleaning" if name in CLEANING else "returning" if name in RETURNING else "paused" if name == "paused" \
            else "error" if name in {"error", "charging_problem"} else "docked" if name in DOCKED else "idle"
        if not self.ok:
            vstate = "unavailable"
        put(V, vstate, "roborock", friendly_name=self.name, fan_speed=st.fan_speed_name,
            fan_speed_list=[m.value for m in st.fan_speed_options], supported_features=30524)
        put(f"sensor.{s}_status", name, "status", device_class="enum", options=STATE_OPTS, friendly_name=f"{self.name} Status")
        put(f"sensor.{s}_battery", st.battery, None, unit_of_measurement="%", device_class="battery", friendly_name=f"{self.name} Battery")
        put(f"sensor.{s}_vacuum_error", st.error_code_name or "none", "vacuum_error", device_class="enum", options=ERROR_OPTS, friendly_name=f"{self.name} Vacuum error")
        put(f"sensor.{s}_cleaning_progress", st.clean_percent if st.clean_percent is not None else 0, "clean_percent", unit_of_measurement="%")
        put(f"sensor.{s}_cleaning_area", st.square_meter_clean_area, "cleaning_area", unit_of_measurement="m²")
        put(f"sensor.{s}_cleaning_time", round((st.clean_time or 0) / 60, 1), "cleaning_time", unit_of_measurement="min", device_class="duration")
        cur = self.rooms.get(self.room_now)
        if cur is None and self.pos:   # map without room pixels: fall back to room rectangles
            for rid, b in self.bounds.items():
                if b[0] <= self.pos["x"] <= b[2] and b[1] <= self.pos["y"] <= b[3]:
                    cur = self.rooms.get(rid); break
        put(f"sensor.{s}_current_room", cur or (list(self.rooms.values())[0] if self.rooms else None), "current_room",
            device_class="enum", options=list(self.rooms.values()))
        if self.last is not None:
            put(f"sensor.{s}_last_clean_begin", iso(self.last.begin), "last_clean_start", device_class="timestamp")
            put(f"sensor.{s}_last_clean_end", iso(self.last.end), "last_clean_end", device_class="timestamp")
        if self.summary is not None:
            put(f"sensor.{s}_total_cleaning_count", self.summary.clean_count, "total_cleaning_count")
            put(f"sensor.{s}_total_cleaning_area", self.summary.square_meter_clean_area, "total_cleaning_area", unit_of_measurement="m²")
            put(f"sensor.{s}_total_cleaning_time", (self.summary.clean_time or 0) / 3600, "total_cleaning_time", unit_of_measurement="h", device_class="duration")
        for k, v in self.cons.items():   # strainer left out: HA doesn't expose it for these robots (0.02 h would read as worn)
            if v is not None and k != "strainer_time_left":
                put(f"sensor.{s}_{k}", v / 3600, k, unit_of_measurement="h", device_class="duration")
        put(f"binary_sensor.{s}_charging", "on" if name == "charging" else "off", None, device_class="battery_charging")
        put(f"binary_sensor.{s}_cleaning", "on" if st.in_cleaning else "off", "in_cleaning", device_class="running")
        put(f"binary_sensor.{s}_water_shortage", "on" if st.water_shortage_status else "off", "water_shortage", device_class="problem")
        put(f"binary_sensor.{s}_water_box_attached", "on" if st.water_box_status else "off", "water_box_attached", device_class="connectivity")
        put(f"binary_sensor.{s}_mop_attached", "on" if st.water_box_carriage_status else "off", "mop_attached", device_class="connectivity")
        put(f"select.{s}_cleaning_mode", st.current_cleaning_mode_name, "cleaning_mode", options=[m.value for m in st.cleaning_mode_options])
        put(f"select.{s}_mop_intensity", st.water_mode_name, "mop_intensity", options=list(st.water_mode_mapping.values()))
        put(f"select.{s}_mop_mode", st.mop_route_name, "mop_mode", options=list(st.mop_route_mapping.values()))
        floor = self.floor_name(); other = floor != "Map 0"   # other: not the floor this app started with
        put(f"select.{s}_selected_map", floor, "selected_map", options=[self.floor_name(f) for f in self.floors] if len(self.floors) > 1 else [floor])
        if self.map_png:
            shown = (self.floors.get(self.floor) or f"Map {self.floor}") if len(self.floors) > 1 else "Map 0"
            put(f"image.{s}_floor_{self.floor}" if other else f"image.{s}_map_0", self.map_stamp, None, friendly_name=f"{self.name} {shown}", entity_picture=f"api/r/{self.duid}/map.png?m={self.floor if other else 0}")
        devices = {D: {"id": D, "name": self.dev.name if self.dev else self.name, "name_by_user": self.ud.get("_name"), "model": self.model, "manufacturer": "Roborock"}}
        # which dock picture the card draws: HA's entities can't tell, the robot's dock_type can (groups as in python-roborock device_features)
        dt = getattr(st, "dock_type", None)
        dock = "charger" if dt in (None, DT.unknown, DT.o0_dock) else "empty" if dt in (DT.o1_dock, DT.oc_dock) else "wash"
        S.update(SCHED.states_for(self.duid))
        return {"states": S, "entities": E, "devices": devices, "vacuum": V, "error": self.err, "rooms": self.rooms, "map": floor, "floor_id": self.floor_id(),
                "dock": dock, "dock_type": getattr(dt, "name", None)}

    def hass_q7(self):
        q = self.q; s = self.base; D = "buddy_" + slug(self.duid); V = f"vacuum.{s}"; S = {}; E = {}
        def put(eid, state, tk=None, **attrs):
            S[eid] = {"entity_id": eid, "state": "unknown" if state is None else state, "attributes": attrs,
                      "last_updated": iso(self.updated), "last_changed": iso(self.updated)}
            E[eid] = {"entity_id": eid, "device_id": D, "platform": "roborock", "translation_key": tk}
        name = q.status_name if q else "unknown"
        vstate = "cleaning" if name in Q7_CLEANING else "returning" if name == "docking" else "paused" if name == "paused" \
            else "docked" if name in Q7_DOCKED else "idle"
        if not self.ok: vstate = "unavailable"
        put(V, vstate, "roborock", friendly_name=self.name, fan_speed=q.wind_name if q else None,
            fan_speed_list=[m.value for m in SCWindMapping], supported_features=30524)
        put(f"sensor.{s}_status", name, "q7_status", device_class="enum", options=Q7_STATUS, friendly_name=f"{self.name} Status")
        put(f"sensor.{s}_battery", q.quantity if q else None, None, unit_of_measurement="%", device_class="battery")
        for key, v in self.cons.items():
            put(f"sensor.{s}_{key.replace('mop_life_time_left', 'mop_lifetime_left')}", v / 3600,
                "mop_life_time_left" if key == "mop_life_time_left" else key, unit_of_measurement="h", device_class="duration")
        def opt(x): return getattr(x, "value", x) if x is not None else None
        put(f"select.{s}_cleaning_mode", opt(q.mode) if q else None, "cleaning_mode", options=[m.value for m in CleanTypeMapping])
        put(f"select.{s}_cleaning_route", q.clean_path_preference_name if q else None, "cleaning_route", options=[m.value for m in CleanPathPreferenceMapping])
        put(f"select.{s}_water_flow", opt(q.water) if q else None, "water_flow", options=[m.value for m in WaterLevelMapping])
        put(f"select.{s}_cleaning_cycles", q.repeat_state_name if q else None, "cleaning_cycles", options=[m.value for m in CleanRepeatMapping])
        cur = None
        if self.pos:
            for rid, b in self.bounds.items():
                if b[0] <= self.pos["x"] <= b[2] and b[1] <= self.pos["y"] <= b[3]: cur = self.rooms.get(rid); break
        if self.rooms and vstate not in ("cleaning", "returning", "paused"):   # Q7 map isn't live during a clean
            put(f"sensor.{s}_current_room", cur or list(self.rooms.values())[0], "current_room", device_class="enum", options=list(self.rooms.values()))
        if q is not None:
            put(f"sensor.{s}_cleaning_area", round(q.cleaning_area / 100, 1) if q.cleaning_area is not None else None, "cleaning_area", unit_of_measurement="m²")
            put(f"sensor.{s}_cleaning_time", q.cleaning_time, "cleaning_time", unit_of_measurement="min", device_class="duration")
        if self.map_png:
            put(f"image.{s}_map", self.map_stamp, "map", friendly_name=f"{self.name} Map", entity_picture=f"api/r/{self.duid}/map.png?m=q7")
        devices = {D: {"id": D, "name": self.dev.name, "name_by_user": self.ud.get("_name"), "model": self.model, "manufacturer": "Roborock"}}
        S.update(SCHED.states_for(self.duid))
        return {"states": S, "entities": E, "devices": devices, "vacuum": V, "error": self.err, "rooms": self.rooms, "map": None,
                "dock": "empty",   # Q7 robots: auto-empty station picture (Q7 L5+); the Q7 reports no dock type
                "fault": q.fault_name if q else None}

    # ---------- actions ----------
    async def cmd(self, c, params=None):
        async with self.lock:
            r = await self.p.command.send(c, params)
        log.info("command %s %s -> %s", c, params, r)
        return r

    async def call(self, dom, svc, data, target):
        if dom == "automation":
            ids = (target or {}).get("entity_id") or []
            for eid in ([ids] if isinstance(ids, str) else ids): SCHED.service(self.duid, svc, eid)
            return "ok"
        if self.kind == "q7":
            return await self.call_q7(dom, svc, data or {}, target or {})
        st = self.p.status; data = data or {}
        if dom == "vacuum":
            if svc == "start": return await self.cmd(C.APP_START)
            if svc == "pause": return await self.cmd(C.APP_PAUSE)
            if svc == "stop": return await self.cmd(C.APP_STOP)
            if svc == "return_to_base":  # stage-1 lesson: app_charge alone is ignored while washing at the dock
                if (st.state_name or "") in CLEANING | {"paused", "washing_the_mop", "going_to_wash_the_mop"}:
                    await self.cmd(C.APP_STOP)
                return await self.cmd(C.APP_CHARGE)
            if svc == "locate": return await self.cmd(C.FIND_ME)
            if svc == "set_fan_speed":
                code = {v: k for k, v in st.fan_speed_mapping.items()}.get(data.get("fan_speed"))
                if code is None: raise ValueError(f"unknown fan speed {data.get('fan_speed')}")
                return await self.cmd(C.SET_CUSTOM_MODE, [code])
            if svc == "send_command":
                c = data.get("command")
                if c in ("app_segment_clean", "app_zoned_clean", "app_goto_target"):   # these mean another place on another floor
                    async with self.lock: await self.refresh_status()
                    if self.floor_changed(): raise ValueError("The robot has changed floor. Wait for the new map, then pick again.")
                if c in ("app_segment_clean", "app_zoned_clean", "app_goto_target", "app_start", "app_pause", "app_stop", "app_charge", "find_me"):
                    return await self.cmd(c, data.get("params"))
                if c == "save_map":
                    raise ValueError("Walls and no-go zones can't be saved from the app yet. Use the Roborock app for now.")
                raise ValueError(f"command {c} isn't allowed")
        if dom == "select":
            eid = (target or {}).get("entity_id", ""); opt = data.get("option")
            if eid.endswith("_cleaning_mode"):
                async with self.lock: await st.set_cleaning_mode(opt)
                return "ok"
            if eid.endswith("_mop_intensity"):
                code = {v: k for k, v in st.water_mode_mapping.items()}.get(opt)
                if code is None: raise ValueError(f"unknown water level {opt}")
                return await self.cmd(C.SET_WATER_BOX_CUSTOM_MODE, [code])
            if eid.endswith("_mop_mode"):
                code = {v: k for k, v in st.mop_route_mapping.items()}.get(opt)
                if code is None: raise ValueError(f"unknown mop mode {opt}")
                return await self.cmd(C.SET_MOP_MODE, [code])
            if eid.endswith("_selected_map"):
                f = next((x for x in self.floors if self.floor_name(x) == opt), None)
                if opt == self.floor_name(): return "ok"
                if f is None: raise ValueError(f"unknown floor {opt}")
                await self.load_floor(f); return "ok"
        if dom == "input_number":
            return "ok"
        raise ValueError(f"{dom}.{svc} isn't supported")

    async def q7do(self, label, coro):
        async with self.lock:
            r = await coro
        log.info("q7 %s -> %s", label, r); return "ok"

    async def call_q7(self, dom, svc, data, target):
        q = self.p
        if dom == "vacuum":
            if svc == "start": return await self.q7do("start", q.start_clean())
            if svc == "pause": return await self.q7do("pause", q.pause_clean())
            if svc == "stop": return await self.q7do("stop", q.stop_clean())
            if svc == "return_to_base": return await self.q7do("dock", q.return_to_dock())
            if svc == "locate": return await self.q7do("find", q.find_me())
            if svc == "set_fan_speed":
                m = next((x for x in SCWindMapping if x.value == data.get("fan_speed")), None)
                if not m: raise ValueError(f"unknown fan speed {data.get('fan_speed')}")
                return await self.q7do("fan " + m.value, q.set_fan_speed(m))
            if svc == "send_command":
                c, pr = data.get("command"), data.get("params") or {}
                if c == "service.set_room_clean" and isinstance(pr, dict) and pr.get("room_ids"):
                    return await self.q7do(f"rooms {pr['room_ids']}", q.clean_segments([int(x) for x in pr["room_ids"]]))
                if c in ("app_zoned_clean", "save_map", "app_segment_clean"):
                    raise ValueError("Zones, walls and no-go zones aren't supported on this robot in the app yet.")
                raise ValueError(f"command {c} isn't allowed")
        if dom == "select":
            eid = target.get("entity_id", ""); o = data.get("option")
            for suffix, enum, fn in (("_cleaning_mode", CleanTypeMapping, q.set_mode), ("_water_flow", WaterLevelMapping, q.set_water_level),
                                     ("_cleaning_route", CleanPathPreferenceMapping, q.set_clean_path_preference), ("_cleaning_cycles", CleanRepeatMapping, q.set_repeat_state)):
                if eid.endswith(suffix):
                    m = next((x for x in enum if x.value == o), None)
                    if not m: raise ValueError(f"unknown option {o}")
                    return await self.q7do(f"{suffix} {o}", fn(m))
        raise ValueError(f"{dom}.{svc} isn't supported on this robot")

    async def ws(self, m):
        t = m.get("type")
        if t == "frontend/get_user_data":
            return {"value": self.ud.get(m["key"], {})}
        if t == "frontend/set_user_data":
            self.ud[m["key"]] = m["value"]; self.save(); return {}
        if t == "config/device_registry/update":
            self.ud["_name"] = m.get("name_by_user") or None; self.name = self.ud["_name"] or self.dev.name; self.save(); return {}
        if t == "call_service" and m.get("service") == "get_vacuum_current_position":
            async with self.lock: await self.refresh_map()
            return {"response": {self.hass()["vacuum"]: self.pos or {}}}
        if t == "call_service" and m.get("service") == "get_maps":
            nm = f"Map {getattr(self.q, 'current_map_id', '')}" if self.kind == "q7" else self.floor_name()
            return {"response": {self.hass()["vacuum"]: {"maps": [{"flag": 0, "name": nm, "rooms": {str(k): v for k, v in self.rooms.items()}}]}}}
        raise ValueError(f"{t} {m.get('service', '')} isn't supported")

    def save(self):
        tmp = self.userdata.with_suffix(".tmp"); tmp.write_text(json.dumps(self.ud)); tmp.replace(self.userdata)


HUB = Hub()
ROBOTS = {}
NOTIFY = Notifier(DATA)
SCHED = Scheduler(DATA, ROBOTS, NOTIFY)
AUTH = Auth(DATA)
LOGIN = {}          # the Roborock sign-in in progress: {"client": RoborockApiClient, "email": ...}
STATUS = {"starting": False, "error": ""}


async def start_robots(app):
    """find the robots on the Roborock account and start one loop each (no restart needed after signing in)"""
    if STATUS["starting"] or not SESSION_FILE.exists(): return
    STATUS["starting"] = True; STATUS["error"] = ""
    try:
        for attempt in range(1, 6):
            try:
                devs = await (await (await HUB.manager()).ensure_device_manager()).get_devices(); break
            except Exception as e:
                STATUS["error"] = f"Couldn't reach Roborock: {e}"; log.warning("listing robots (try %d): %s", attempt, e)
                await HUB.reset(); await asyncio.sleep(10 * attempt)
        else:
            return
        STATUS["error"] = ""
        for d in devs:
            if DEVICES and d.duid not in DEVICES: continue
            if d.duid in ROBOTS: continue
            R = ROBOTS[d.duid] = Robot(d.duid); R.name = R.ud.get("_name") or d.name; R.base = slug(d.name)
            app["loops"].append(asyncio.create_task(R.loop()))
            log.info("robot %s (%s)", d.name, d.duid)
    finally:
        STATUS["starting"] = False


def robot(req):
    r = ROBOTS.get(req.match_info["rid"])
    if r is None: raise web.HTTPNotFound()
    return r


async def j_robots(req):
    return web.json_response({"robots": [{"id": d, "name": r.name, "kind": r.kind} for d, r in ROBOTS.items()],
                              "roborock": SESSION_FILE.exists(), "starting": STATUS["starting"], "error": STATUS["error"], "version": VERSION})


async def j_hass(req):
    R = robot(req)
    if not R.p: return web.json_response({"states": {}, "entities": {}, "devices": {}, "error": R.err or "connecting"}, status=503)
    return web.json_response(R.hass())


async def j_call(req):
    R = robot(req); b = await req.json()
    try:
        R.check_page(b.get("domain"), b.get("data"), b.get("floor"))
        await R.call(b.get("domain"), b.get("service"), b.get("data"), b.get("target"))
        if b.get("domain") != "automation":
            await asyncio.sleep(1.5)
            async with R.lock: await R.refresh_status()
        return web.json_response({"ok": True})
    except Exception as e:
        return web.json_response({"ok": False, "message": str(e)}, status=400)


async def j_ws(req):
    R = robot(req)
    try:
        return web.json_response({"ok": True, "result": await R.ws(await req.json())})
    except Exception as e:
        return web.json_response({"ok": False, "message": str(e)}, status=400)


async def j_auto(req):
    """the card's callApi("GET"|"POST"|"DELETE", "config/automation/config/<id>")"""
    R = robot(req); sid = req.match_info["sid"]
    try:
        if req.method == "GET": return web.json_response(SCHED.get(R.duid, sid))
        if req.method == "POST": SCHED.put(R.duid, sid, await req.json(), page=req.query.get("floor")); return web.json_response({"result": "ok"})
        if req.method == "DELETE": SCHED.delete(R.duid, sid); return web.json_response({"result": "ok"})
    except web.HTTPNotFound:
        return web.json_response({"message": "not found"}, status=404)
    except Exception as e:
        return web.json_response({"message": str(e)}, status=400)


async def map_png(req):
    return web.Response(body=robot(req).map_png, content_type="image/png", headers={"Cache-Control": "no-store"})


# ---------- Roborock sign-in (email + code) ----------
def _session_email():
    try: return json.loads(SESSION_FILE.read_text()).get("email")
    except Exception: return None


async def j_rr_state(req):
    return web.json_response({"connected": SESSION_FILE.exists(), "email": _session_email(), "waiting_code": bool(LOGIN), "robots": len(ROBOTS)})


async def j_rr_request(req):
    from roborock.web_api import RoborockApiClient
    email = ((await req.json()).get("email") or "").strip()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email): return web.json_response({"ok": False, "message": "That doesn't look like an email address."}, status=400)
    try:
        c = RoborockApiClient(email); await c.request_code()
        LOGIN.clear(); LOGIN.update(client=c, email=email)
        return web.json_response({"ok": True})
    except Exception as e:
        return web.json_response({"ok": False, "message": f"Roborock didn't send a code: {e}"}, status=400)


async def j_rr_code(req):
    code = ((await req.json()).get("code") or "").strip()
    if not LOGIN: return web.json_response({"ok": False, "message": "Ask for a code first."}, status=400)
    try:
        user_data = await LOGIN["client"].code_login(code)
    except Exception as e:
        return web.json_response({"ok": False, "message": f"That code didn't work: {e}"}, status=400)
    RoborockContext().update(ConnectionCache(user_data=user_data, email=LOGIN["email"]))
    os.chmod(SESSION_FILE, 0o600); LOGIN.clear(); log.info("signed in to Roborock")
    await HUB.reset()
    for r in ROBOTS.values(): r.ok = False   # their old connection belonged to the closed session: reconnect through the new one
    asyncio.create_task(start_robots(req.app))
    return web.json_response({"ok": True})


async def index(req):
    return web.FileResponse(WEB / "index.html", headers={"Cache-Control": "no-store"})


async def sw(req):
    return web.FileResponse(WEB / "sw.js", headers={"Cache-Control": "no-store", "Content-Type": "text/javascript", "Service-Worker-Allowed": "/"})


async def manifest(req):
    return web.FileResponse(WEB / "manifest.webmanifest", headers={"Content-Type": "application/manifest+json", "Cache-Control": "no-cache"})


async def offline(req):
    return web.FileResponse(WEB / "offline.html", headers={"Cache-Control": "no-cache"})


async def healthz(req):
    return web.json_response({"ok": True, "version": VERSION, "robots": len(ROBOTS)})


async def start_bg(app):
    app["loops"] = [asyncio.create_task(SCHED.loop())]
    asyncio.create_task(start_robots(app))


app = web.Application(middlewares=[AUTH.middleware()])
AUTH.routes(app); NOTIFY.routes(app)
app.router.add_get("/", index)
app.router.add_get("/healthz", healthz)
app.router.add_get("/sw.js", sw)
app.router.add_get("/manifest.webmanifest", manifest)
app.router.add_get("/offline.html", offline)
app.router.add_get("/api/robots", j_robots)
app.router.add_get("/api/roborock/state", j_rr_state)
app.router.add_post("/api/roborock/request", j_rr_request)
app.router.add_post("/api/roborock/code", j_rr_code)
app.router.add_get("/api/r/{rid}/hass", j_hass)
app.router.add_post("/api/r/{rid}/call", j_call)
app.router.add_post("/api/r/{rid}/ws", j_ws)
app.router.add_route("*", "/api/r/{rid}/automation/{sid}", j_auto)
app.router.add_get("/api/r/{rid}/map.png", map_png)
app.router.add_static("/static/", WEB)
app.on_startup.append(start_bg)

if __name__ == "__main__":
    web.run_app(app, host=os.environ.get("BIND", "127.0.0.1"), port=int(os.environ.get("PORT", "8797")), access_log=None)
