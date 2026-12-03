"""Buddy app sign-in: one password for the app, sessions in a cookie, lock-out after repeated wrong passwords.

- First run: no password yet. Setting one needs the one-time setup code printed in the log (so nobody else on the network
  can claim the app first). The code is also in DATA/setup-code.txt (mode 600) until a password is set.
- Passwords: stdlib scrypt. Sessions: random tokens, only their sha256 is stored (DATA/auth.json, mode 600).
- Every /api/* route needs a session except /api/auth/*. /healthz is open for the container healthcheck.
- POST/DELETE must be JSON (with SameSite=Strict cookies this blocks cross-site form posts).
"""
import hashlib, hmac, json, logging, os, secrets, time
from pathlib import Path
from aiohttp import web

log = logging.getLogger("buddy.auth")
COOKIE = "buddy_session"
KEEP_DAYS = 30
SHORT_HOURS = 12
MAX_FAILS, FAIL_WINDOW = 5, 15 * 60


class Auth:
    def __init__(self, data: Path):
        self.file = data / "auth.json"; self.codefile = data / "setup-code.txt"
        self.d = json.loads(self.file.read_text()) if self.file.exists() else {}
        self.d.setdefault("sessions", {})
        self.fails = {}   # ip -> [timestamps]
        self.setup_code = None
        if not self.d.get("pw"):
            self.setup_code = f"{secrets.randbelow(10**6):06d}"
            self.codefile.write_text(self.setup_code + "\n"); os.chmod(self.codefile, 0o600)
            log.warning("FIRST RUN: no password yet. Setup code: %s", self.setup_code)

    # ---------- storage ----------
    def save(self):
        tmp = self.file.with_suffix(".tmp"); tmp.write_text(json.dumps(self.d)); os.chmod(tmp, 0o600); tmp.replace(self.file)

    @staticmethod
    def _hash(pw, salt):
        return hashlib.scrypt(pw.encode(), salt=bytes.fromhex(salt), n=2 ** 15, r=8, p=1, maxmem=64 * 1024 * 1024).hex()

    def set_password(self, pw):
        salt = secrets.token_hex(16)
        self.d["pw"] = {"salt": salt, "hash": self._hash(pw, salt)}
        self.d["sessions"] = {}   # a new password signs everyone out
        self.save()
        self.setup_code = None
        try: self.codefile.unlink()
        except FileNotFoundError: pass

    def check_password(self, pw):
        p = self.d.get("pw")
        return bool(p) and hmac.compare_digest(self._hash(pw, p["salt"]), p["hash"])

    def new_session(self, keep):
        tok = secrets.token_urlsafe(32); now = time.time()
        exp = now + (KEEP_DAYS * 86400 if keep else SHORT_HOURS * 3600)
        self.d["sessions"] = {k: v for k, v in self.d["sessions"].items() if v["exp"] > now}
        self.d["sessions"][hashlib.sha256(tok.encode()).hexdigest()] = {"exp": exp, "keep": bool(keep)}
        self.save(); return tok, (KEEP_DAYS * 86400 if keep else None)

    def valid(self, tok):
        if not tok: return False
        s = self.d["sessions"].get(hashlib.sha256(tok.encode()).hexdigest())
        return bool(s) and s["exp"] > time.time()

    def drop(self, tok):
        if tok and self.d["sessions"].pop(hashlib.sha256(tok.encode()).hexdigest(), None): self.save()

    # ---------- lock-out ----------
    @staticmethod
    def client_ip(req):
        peer = req.remote or ""
        if peer in ("127.0.0.1", "::1"):   # behind Traefik on the same host: trust its forwarded address
            fwd = req.headers.get("X-Forwarded-For", "").split(",")[0].strip() or req.headers.get("X-Real-Ip", "").strip()
            if fwd: return fwd
        return peer

    def locked(self, ip):
        now = time.time(); f = [t for t in self.fails.get(ip, []) if now - t < FAIL_WINDOW]; self.fails[ip] = f
        return int(FAIL_WINDOW - (now - f[0])) if len(f) >= MAX_FAILS else 0

    def failed(self, ip):
        self.fails.setdefault(ip, []).append(time.time())

    # ---------- http ----------
    def authed(self, req):
        return self.valid(req.cookies.get(COOKIE))

    def _login_response(self, req, keep, body):
        tok, age = self.new_session(keep)
        r = web.json_response(body)
        secure = req.headers.get("X-Forwarded-Proto", req.scheme) == "https"
        r.set_cookie(COOKIE, tok, max_age=age, httponly=True, samesite="Strict", secure=secure, path="/")
        return r

    async def h_state(self, req):
        return web.json_response({"setup": not self.d.get("pw"), "authed": self.authed(req)})

    async def h_setup(self, req):
        if self.d.get("pw"): return web.json_response({"ok": False, "message": "A password is already set."}, status=409)
        ip = self.client_ip(req); wait = self.locked(ip)
        if wait: return web.json_response({"ok": False, "message": f"Too many tries. Wait {wait // 60 + 1} min."}, status=429)
        b = await req.json(); pw = b.get("password") or ""
        if not hmac.compare_digest(str(b.get("code", "")).strip(), self.setup_code or "x"):
            self.failed(ip); return web.json_response({"ok": False, "message": "That setup code isn't right."}, status=403)
        if len(pw) < 8: return web.json_response({"ok": False, "message": "Use at least 8 characters."}, status=400)
        self.set_password(pw); log.info("password set (first run) from %s", ip)
        return self._login_response(req, True, {"ok": True})

    async def h_login(self, req):
        ip = self.client_ip(req); wait = self.locked(ip)
        if wait: return web.json_response({"ok": False, "message": f"Too many wrong passwords. Wait {wait // 60 + 1} min."}, status=429)
        b = await req.json()
        if not self.check_password(b.get("password") or ""):
            self.failed(ip); log.warning("wrong password from %s", ip)
            return web.json_response({"ok": False, "message": "Wrong password."}, status=403)
        self.fails.pop(ip, None)
        return self._login_response(req, bool(b.get("keep", True)), {"ok": True})

    async def h_logout(self, req):
        self.drop(req.cookies.get(COOKIE)); r = web.json_response({"ok": True}); r.del_cookie(COOKIE, path="/"); return r

    async def h_password(self, req):
        if not self.authed(req): raise web.HTTPUnauthorized()
        ip = self.client_ip(req); wait = self.locked(ip)
        if wait: return web.json_response({"ok": False, "message": f"Too many tries. Wait {wait // 60 + 1} min."}, status=429)
        b = await req.json()
        if not self.check_password(b.get("old") or ""):
            self.failed(ip); return web.json_response({"ok": False, "message": "Your current password isn't right."}, status=403)
        if len(b.get("new") or "") < 8: return web.json_response({"ok": False, "message": "Use at least 8 characters."}, status=400)
        self.set_password(b["new"]); log.info("password changed from %s", ip)
        return self._login_response(req, True, {"ok": True})

    def routes(self, app):
        app.router.add_get("/api/auth/state", self.h_state)
        app.router.add_post("/api/auth/setup", self.h_setup)
        app.router.add_post("/api/auth/login", self.h_login)
        app.router.add_post("/api/auth/logout", self.h_logout)
        app.router.add_post("/api/auth/password", self.h_password)

    def middleware(self):
        @web.middleware
        async def mw(req, handler):
            p = req.path
            if req.method in ("POST", "PUT") and p.startswith("/api/") and not req.content_type.startswith("application/json"):
                return web.json_response({"ok": False, "message": "JSON only"}, status=415)
            if p.startswith("/api/") and not p.startswith("/api/auth/") and not self.authed(req):
                return web.json_response({"ok": False, "message": "Please sign in.", "signin": True}, status=401)
            return await handler(req)
        return mw
