"""Buddy notifications: several services at once, each with its own test button.

Settings live in DATA/settings.json (mode 600):
  {"channels": {"gotify": {"on": true, "url": "...", "token": "..."}, ...}, "events": {"finished": true, ...}}
Secrets (tokens, passwords, webhook URLs) are never sent back to the page; the page sees "set": true instead and
an empty field keeps the stored value.
"""
import json, logging, os
from pathlib import Path
import aiohttp
from aiohttp import web

log = logging.getLogger("buddy.notify")

# channel -> fields: (name, label, secret?)
CHANNELS = {
    "gotify":   {"label": "Gotify", "fields": [("url", "Server address, e.g. http://192.168.1.10:8080", False), ("token", "Application token", True)]},
    "ntfy":     {"label": "ntfy", "fields": [("url", "Server, e.g. https://ntfy.sh", False), ("topic", "Topic", False), ("token", "Access token (optional)", True)]},
    "pushover": {"label": "Pushover", "fields": [("user", "User key", True), ("token", "Application API token", True)]},
    "telegram": {"label": "Telegram", "fields": [("token", "Bot token", True), ("chat", "Chat ID", False)]},
    "discord":  {"label": "Discord", "fields": [("url", "Webhook URL", True)]},
    "homeassistant": {"label": "Home Assistant", "fields": [("url", "Address, e.g. http://192.168.1.20:8123", False), ("token", "Long-lived access token", True),
                                                             ("service", "Notify service, e.g. notify.mobile_app_iphone", False)]},
    "webhook":  {"label": "Webhook (JSON POST)", "fields": [("url", "URL", True)]},
}
EVENTS = {"finished": "A clean finished", "stuck": "A robot needs help", "water": "Dock: clean water tank empty",
          "schedule": "A programme was skipped or didn't finish", "offline": "Can't reach a robot for 10 minutes"}


class Notifier:
    def __init__(self, data: Path):
        self.file = data / "settings.json"
        self.d = json.loads(self.file.read_text()) if self.file.exists() else {}
        self.d.setdefault("channels", {}); self.d.setdefault("events", {k: True for k in EVENTS})

    def save(self):
        tmp = self.file.with_suffix(".tmp"); tmp.write_text(json.dumps(self.d)); os.chmod(tmp, 0o600); tmp.replace(self.file)

    def public(self):
        out = {}
        for ch, spec in CHANNELS.items():
            c = self.d["channels"].get(ch, {})
            out[ch] = {"on": bool(c.get("on")), **{f: ({"set": bool(c.get(f))} if secret else c.get(f, "")) for f, _, secret in spec["fields"]}}
        return {"channels": out, "events": self.d["events"],
                "spec": {ch: {"label": s["label"], "fields": [{"name": f, "label": l, "secret": sec} for f, l, sec in s["fields"]]} for ch, s in CHANNELS.items()},
                "event_labels": EVENTS}

    def update(self, body):
        for ch, vals in (body.get("channels") or {}).items():
            if ch not in CHANNELS: continue
            c = self.d["channels"].setdefault(ch, {})
            if "on" in vals: c["on"] = bool(vals["on"])
            for f, _, secret in CHANNELS[ch]["fields"]:
                if f in vals and isinstance(vals[f], str):
                    v = vals[f].strip()
                    if secret and not v: continue   # empty secret field = keep what's stored
                    c[f] = v
            if vals.get("clear"): self.d["channels"][ch] = {"on": False}
        for k, v in (body.get("events") or {}).items():
            if k in EVENTS: self.d["events"][k] = bool(v)
        self.save()

    async def _send_one(self, s, ch, c, title, msg, prio):
        t = aiohttp.ClientTimeout(total=12)
        if ch == "gotify":
            r = await s.post(c["url"].rstrip("/") + "/message", headers={"X-Gotify-Key": c["token"]}, json={"title": title, "message": msg, "priority": prio}, timeout=t)
        elif ch == "ntfy":
            h = {"Title": title.encode("utf-8").decode("latin-1", "ignore"), "Priority": "high" if prio >= 7 else "default", "Tags": "robot"}
            if c.get("token"): h["Authorization"] = "Bearer " + c["token"]
            r = await s.post(c["url"].rstrip("/") + "/" + c["topic"].strip("/"), data=msg.encode(), headers=h, timeout=t)
        elif ch == "pushover":
            r = await s.post("https://api.pushover.net/1/messages.json", data={"token": c["token"], "user": c["user"], "title": title, "message": msg, "priority": 1 if prio >= 8 else 0}, timeout=t)
        elif ch == "telegram":
            r = await s.post(f"https://api.telegram.org/bot{c['token']}/sendMessage", json={"chat_id": c["chat"], "text": f"{title}\n{msg}"}, timeout=t)
        elif ch == "discord":
            r = await s.post(c["url"], json={"content": f"**{title}**\n{msg}"}, timeout=t)
        elif ch == "homeassistant":
            svc = c["service"].strip()
            if svc.startswith("notify."): svc = svc[len("notify."):]
            r = await s.post(c["url"].rstrip("/") + f"/api/services/notify/{svc}", headers={"Authorization": "Bearer " + c["token"]}, json={"title": title, "message": msg}, timeout=t)
        elif ch == "webhook":
            r = await s.post(c["url"], json={"title": title, "message": msg, "priority": prio, "source": "buddy"}, timeout=t)
        else:
            raise ValueError("unknown service")
        if r.status >= 300:
            raise RuntimeError(f"{CHANNELS[ch]['label']} answered {r.status}: {(await r.text())[:160]}")

    def _ready(self, ch, c):
        return all(c.get(f) for f, label, _ in CHANNELS[ch]["fields"] if "optional" not in label)

    async def send(self, event, title, msg, prio=5):
        """Send to every switched-on service, if this kind of event is wanted. Never raises."""
        if event and not self.d["events"].get(event, True): return
        chans = [(ch, c) for ch, c in self.d["channels"].items() if ch in CHANNELS and c.get("on") and self._ready(ch, c)]
        if not chans: return
        async with aiohttp.ClientSession() as s:
            for ch, c in chans:
                try: await self._send_one(s, ch, c, title, msg, prio); log.info("sent %s via %s: %s", event, ch, title)
                except Exception as e: log.warning("couldn't send via %s: %s", ch, e)

    async def test(self, ch):
        c = self.d["channels"].get(ch, {})
        if ch not in CHANNELS: raise ValueError("unknown service")
        if not self._ready(ch, c): raise ValueError("Fill in the details and save first.")
        async with aiohttp.ClientSession() as s:
            await self._send_one(s, ch, c, "Buddy test", "Notifications from Buddy work.", 5)

    # ---------- http ----------
    async def h_get(self, req):
        return web.json_response(self.public())

    async def h_post(self, req):
        self.update(await req.json()); return web.json_response({"ok": True, **self.public()})

    async def h_test(self, req):
        try:
            await self.test((await req.json()).get("channel")); return web.json_response({"ok": True})
        except Exception as e:
            return web.json_response({"ok": False, "message": str(e)}, status=400)

    def routes(self, app):
        app.router.add_get("/api/settings/notify", self.h_get)
        app.router.add_post("/api/settings/notify", self.h_post)
        app.router.add_post("/api/settings/notify/test", self.h_test)
