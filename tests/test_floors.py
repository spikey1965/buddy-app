"""A robot with more than one floor: rooms, map, saved things and timed cleaning go with the floor it has loaded"""
import asyncio, os, sys, tempfile, types
os.environ["DATA"] = os.environ["DATA_DIR"] = tempfile.mkdtemp(); sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import server as S
NS = types.SimpleNamespace
async def nosleep(*a): pass
class Fake:   # the parts of python-roborock Buddy uses
    def __init__(self, names, now=0):
        me = self; self.names = names; self.now = now; self.sent = []; self.log = []; self.maps_ok = True; self.swap_during_map = None; self.stuck = False
        R = {0: {16: "Living room", 17: "Kitchen"}, 1: {16: "Bedroom", 21: "Bathroom"}, 2: {16: "Loft"}}
        class St:
            current_map = now; state_name = "charging"; in_cleaning = 0; fan_speed_mapping = {}; water_mode_mapping = {}; mop_route_mapping = {}; cleaning_mode_options = []; fan_speed_options = []; dock_type = None
            def __getattr__(s, k): return nosleep if k.startswith("set_") else None
            async def refresh(s): s.current_map = me.now
        class Rooms:
            async def refresh(s): s.r = R[me.now]
            def as_dict(s): return {"rooms": [{"segmentId": k, "rawName": v} for k, v in s.r.items()]}
        class Maps:
            map_info = None
            async def refresh(s):
                if not me.maps_ok: raise RuntimeError("unsupported")
                s.map_info = [NS(map_flag=f, name=n) for f, n in me.names.items()]
            async def set_current_map(s, f): me.log.append(f); me.now = me.now if me.stuck else f
        class Content:
            image_content = b""; map_data = None
            async def refresh(s):
                s.image_content = b"png%d" % me.now; s.map_data = NS(vacuum_position=NS(x=1, y=2), vacuum_room=16, rooms={k: NS(x0=0, y0=0, x1=9, y1=9, name=None) for k in R[me.now]}, no_go_areas=[], walls=[], no_mopping_areas=[], no_carpet_areas=[])
                if me.swap_during_map is not None: me.now, me.swap_during_map = me.swap_during_map, None
        class Cmd:
            async def send(s, c, p=None): me.sent.append((str(c), p)); return "ok"
        class Any:
            def __getattr__(s, k): return None
            async def refresh(s): pass
        self.status, self.rooms, self.maps, self.map_content, self.command, self.consumables, self.clean_summary = St(), Rooms(), Maps(), Content(), Cmd(), Any(), Any()
def robot(names, now=0, ud=None):
    r = S.Robot("t%d" % id(names)); r.kind = "v1"; r.p = Fake(names, now); r.ok = True; r.base = "dusty"; r.name = "Dusty"; r.dev = NS(name="Dusty"); r.ud = ud or {}; return r
def look(r):
    h = r.hass(); sel = next(v for k, v in h["states"].items() if k.endswith("_selected_map")); img = [k for k in h["states"] if k.startswith("image.")]
    return h["map"], h["floor_id"], sel["state"], sel["attributes"]["options"], img, r.rooms, r.map_png
async def fails(coro, word):
    try: await coro
    except ValueError as e: assert word in str(e), e; return
    raise AssertionError("should have refused: " + word)
async def main():
    S.asyncio.sleep, real = nosleep, asyncio.sleep
    # one floor, whatever its number or name: exactly as before
    for n, f in (({0: ""}, 0), ({0: "Home"}, 0), ({3: "Flat"}, 0)):
        r = robot(n); r.p.now = f; await r.refresh_all(); assert look(r)[:5] == ("Map 0", "", "Map 0", ["Map 0"], ["image.dusty_map_0"]), look(r)
        assert next(v for k, v in r.hass()["states"].items() if k.startswith("image."))["attributes"]["friendly_name"] == "Dusty Map 0"
    r = robot({0: "x"}); r.p.maps_ok = False; await r.refresh_all(); assert look(r)[0] == "Map 0" and r.rooms[16] == "Living room"      # an older robot with no list of floors
    # two floors
    r = robot({0: "Ground floor", 1: "First floor"}); await r.refresh_all(); a = look(r); assert a[:3] == ("Map 0", "", "Map 0") and a[5][17] == "Kitchen" and a[6] == b"png0", a
    r.p.now = 1; await r.refresh_status(); assert r.floor_changed() and look(r)[5] == a[5]                                             # noticed; still one whole floor until the new one is read
    await fails(r.call("vacuum", "send_command", {"command": "app_segment_clean", "params": [{"segments": [17]}]}, {}), "changed floor"); assert not r.p.sent
    await r.refresh_map(); b = look(r); assert b == ("First floor", "floor_1", "First floor", ["Map 0", "First floor"], ["image.dusty_floor_1"], {16: "Bedroom", 21: "Bathroom"}, b"png1"), b
    await r.call("vacuum", "send_command", {"command": "app_segment_clean", "params": [{"segments": [21]}]}, {}); assert len(r.p.sent) == 1
    m = await r.ws({"type": "call_service", "service": "get_maps"}); assert list(m["response"].values())[0]["maps"][0]["name"] == "First floor"
    if hasattr(r, "save_rules"):
        r.p.now = 0; n = len(r.p.sent); await fails(r.save_rules([[1, 1, 1, 5, 5]]), "changed floor"); assert len(r.p.sent) == n and r.floor == 0
    # changed while the map was being read: never a mix
    r.p.now = 0; await r.refresh_status(); await r.refresh_map(); r.p.swap_during_map = 1; await r.refresh_map(); assert look(r)[0] == "First floor" and r.map_png == b"png1" and 21 in r.rooms, look(r)
    # used on the other floor first: that one keeps everything saved so far, and it's remembered after a restart
    r = robot({0: "", 1: ""}, 1); await r.refresh_all(); assert look(r)[:2] == ("Map 0", ""); r.p.now = 0; await r.refresh_status(); await r.refresh_map(); assert look(r)[:2] == ("Map 0 (map 0)", "floor_0"), look(r)
    r2 = robot({0: "", 1: ""}, 0, r.ud); await r2.refresh_all(); assert look(r2)[1] == "floor_0"
    r = robot({0: "A", 1: "Same", 2: "Same"}); await r.refresh_all(); assert [r.floor_name(f) for f in (0, 1, 2)] == ["Map 0", "Same (map 1)", "Same (map 2)"]
    # changing floor from the app
    r = robot({0: "Ground floor", 1: "First floor"}); await r.refresh_all(); sel = {"entity_id": "select.dusty_selected_map"}
    await r.call("select", "select_option", {"option": "Map 0"}, sel); assert not r.p.log
    await r.call("select", "select_option", {"option": "First floor"}, sel); assert r.p.log == [1] and look(r)[0] == "First floor"
    await fails(r.call("select", "select_option", {"option": "Cellar"}, sel), "unknown floor"); r.p.stuck = True; await fails(r.call("select", "select_option", {"option": "Map 0"}, sel), "didn't load")
    r.p.stuck = False; r.p.status.state_name = "segment_cleaning"; await fails(r.call("select", "select_option", {"option": "Map 0"}, sel), "busy")
    # timed cleaning on the floor it was made for
    import json, pathlib, buddy_sched as B
    notes = []
    class N:
        async def send(s, *a): notes.append(a)
    async def go(made, now, stuck=False, old=False):
        r = robot({0: "Ground floor", 1: "First floor"}, 0); await r.refresh_all(); r.p.now = made; await r.refresh_status(); await r.refresh_map(); robots = {"t": r}
        s = B.Scheduler(pathlib.Path(tempfile.mkdtemp()), robots, N(), sleep=nosleep); cfg = {"alias": "Evening", "description": B.TAG + json.dumps({"name": "Evening", "steps": [{"mode": "vacuum", "rooms": [16]}]})}
        s.put("t", "evening", cfg); assert s.d["evening"]["floor"] == made
        if old: del s.d["evening"]["floor"]
        r.p.now = now; await r.refresh_status(); await r.refresh_map(); r.p.log.clear(); r.p.stuck = stuck
        async def yes(*a): return True
        s._wait = s._settled = yes; await s.run("evening"); return r.p.log, [c for c, p in r.p.sent if "segment" in c.lower()], r.p.now
    CL = ["app_segment_clean"]
    assert await go(0, 0) == ([], CL, 0); assert await go(1, 1) == ([], CL, 1); assert await go(0, 0, old=True) == ([], CL, 0) and not notes
    for a in ((1, 0, False), (0, 1, False), (0, 1, True)):      # another floor is loaded: nothing at all is sent, and the map isn't changed
        notes.clear(); assert await go(a[0], a[1], old=a[2]) == ([], [], a[1]), a; assert "skipped" in notes[-1][1]
    # editing: a new time keeps its floor, new rooms take the floor that's loaded, a page showing the wrong floor is refused
    r = robot({0: "Ground floor", 1: "First floor"}); await r.refresh_all(); s = B.Scheduler(pathlib.Path(tempfile.mkdtemp()), {"t": r}, N(), sleep=nosleep)
    cfg = lambda time, rooms: {"alias": "Evening", "description": B.TAG + json.dumps({"name": "Evening", "time": time, "steps": [{"mode": "vacuum", "rooms": rooms}]})}
    s.put("t", "e", cfg("20:00", [16]), page=""); assert s.d["e"]["floor"] == 0
    r.p.now = 1; await r.refresh_status(); await r.refresh_map(); s.put("t", "e", cfg("21:00", [16]), page="floor_1"); assert s.d["e"]["floor"] == 0 and "21:00" in str(s.d["e"])
    try: s.put("t", "e", cfg("21:00", [17]), page=""); raise SystemExit("should have refused")
    except ValueError as e: assert "changed floor" in str(e)
    s.put("t", "e", cfg("21:00", [21]), page="floor_1"); assert s.d["e"]["floor"] == 1
    # a page still showing the ground floor, through the real web address
    class Req:
        def __init__(s, b): s.b = b; s.match_info = {"rid": "t"}; s.query = {}
        async def json(s): return s.b
    S.ROBOTS["t"] = r; n = len(r.p.sent); send = lambda c, page: S.j_call(Req({"domain": "vacuum", "service": "send_command", "data": {"command": c, "params": [{"segments": [21]}]}, "target": {}, **({} if page is None else {"floor": page})}))
    for c in ("app_segment_clean", "app_zoned_clean", "app_goto_target", "save_map"):
        x = await send(c, ""); assert x.status == 400 and "changed floor" in x.text, (c, x.text)
    assert len(r.p.sent) == n; assert (await send("app_segment_clean", "floor_1")).status == 200; assert (await send("app_segment_clean", None)).status == 200; assert len(r.p.sent) == n + 2
    # one floor whose map got a new number (mapped again): still the same place, and its timers still run
    r = robot({0: "Home"}); await r.refresh_all(); r.p.names = {1: "Home"}; r.p.now = 1; await r.refresh_status(); await r.refresh_map(); assert look(r)[:5] == ("Map 0", "", "Map 0", ["Map 0"], ["image.dusty_map_0"]), look(r)
    assert not r.wrong_floor(0) and not r.wrong_floor(None)
    # the app notices by itself, with the robot carried upstairs while it sits idle
    r = robot({0: "Ground floor", 1: "First floor"}); await r.refresh_all(); S.asyncio.sleep = lambda *_: real(0)
    async def quiet(*a, **k): pass
    r.events = quiet; r.p.now = 1; t = asyncio.create_task(r.loop())
    for _ in range(400):
        await real(0)
        if r.floor == 1: break
    t.cancel(); assert look(r)[0] == "First floor" and r.rooms[16] == "Bedroom" and r.ok and not r.p.sent, look(r)
    S.asyncio.sleep = real; print("test_floors: all OK")
if __name__ == "__main__": asyncio.run(main())
