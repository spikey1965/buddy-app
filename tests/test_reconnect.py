"""Robots that keep failing reconnect (and every robot failing -> new Roborock session). Fake robots, no network."""
import asyncio, os, sys, tempfile
os.environ["DATA"] = tempfile.mkdtemp(); os.environ["HOME"] = os.environ["DATA"]; sys.path.insert(0, __import__("os").path.dirname(__import__("os").path.dirname(__import__("os").path.abspath(__file__))))
import server as S
FAILS = []
def ok(c, m): print(("PASS " if c else "FAIL ") + m); c or FAILS.append(m)

async def main():
    resets = []; connects = []
    async def fake_reset(): resets.append(1)
    S.HUB.reset = fake_reset
    real_sleep = asyncio.sleep
    async def fast_sleep(s): await real_sleep(0)
    S.asyncio.sleep = fast_sleep
    async def no_send(*a, **k): pass
    S.NOTIFY.send = no_send
    bots = []
    for duid in ("aa", "bb"):
        R = S.Robot(duid); R.ok = True; R.p = object(); R.kind = "v1"; R.name = duid
        async def bad_status(R=R): raise RuntimeError("connection lost")
        async def fake_connect(R=R): connects.append(R.duid); raise RuntimeError("still down")
        R.refresh_status = bad_status; R.connect = fake_connect; R.busy = lambda: False
        S.ROBOTS[duid] = R; bots.append(R)
    tasks = [asyncio.create_task(R.loop()) for R in bots]
    for _ in range(200): await real_sleep(0)
    for t in tasks: t.cancel()
    ok(all(not R.ok for R in bots), "after repeated failures each robot drops its connection")
    ok(set(connects) == {"aa", "bb"}, "and tries to connect again")
    ok(len(resets) >= 1, "every robot failing -> a new Roborock session")
    # one robot fine, one failing: no session reset
    resets.clear(); connects.clear(); S.ROBOTS.clear()
    good = S.Robot("cc"); good.ok = True; good.p = object(); good.kind = "v1"; good.name = "cc"; good.busy = lambda: False
    async def fine(): pass
    async def ev(): pass
    good.refresh_status = fine; good.events = ev; good.refresh_all = fine
    bad = S.Robot("dd"); bad.ok = True; bad.p = object(); bad.kind = "v1"; bad.name = "dd"; bad.busy = lambda: False
    async def bad_status(): raise RuntimeError("lost")
    async def bad_connect(): connects.append("dd"); raise RuntimeError("down")
    bad.refresh_status = bad_status; bad.connect = bad_connect
    S.ROBOTS.update(cc=good, dd=bad)
    tasks = [asyncio.create_task(R.loop()) for R in (good, bad)]
    for _ in range(200): await real_sleep(0)
    for t in tasks: t.cancel()
    ok(good.ok and not bad.ok and "dd" in connects, "only the failing robot reconnects")
    ok(not resets, "no session reset while another robot works")
    print("failures:", len(FAILS))
asyncio.run(main())
