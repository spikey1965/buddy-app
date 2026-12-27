// Stand-in for Home Assistant: the card is unchanged; one card per robot, fed from the Buddy server.
// Stage 3: sign-in gate (app password + first-run setup code), Roborock connect, Settings sheet, schedules via the server, PWA.
(() => {   // own scope: the card file defines globals like esc()
const $ = id => document.getElementById(id);
const tabs = $("tabs"), cards = $("cards"), msg = $("msg"), gate = $("gate"), main = $("main");
const LABEL = { cleaning: "Cleaning", returning: "Going home", docked: "Docked", idle: "Idle", paused: "Paused", error: "Needs help", unavailable: "Offline" };
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = s => { const u = s.attributes.unit_of_measurement; const n = Number(s.state);
  return u ? (isNaN(n) ? s.state : (Math.round(n * 10) / 10)) + (u === "%" ? "%" : " " + u) : s.state; };
async function api(url, method = "GET", body) {
  const r = await fetch(url, { method, cache: "no-store", headers: body !== undefined ? { "Content-Type": "application/json" } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch (e) {}
  if (r.status === 401 && j.signin) { showSignIn(); throw Object.assign(new Error("Please sign in."), { status_code: 401 }); }
  if (!r.ok || j.ok === false) throw Object.assign(new Error(j.message || `Error ${r.status}`), { status_code: r.status, body: j });
  return j;
}
const post = (url, body) => api(url, "POST", body);

// ---------- gate screens ----------
function screen(html) { main.hidden = true; gate.hidden = false; gate.innerHTML = `<div class="box">${html}</div>`; stopTick(); }
function formErr(t) { const e = gate.querySelector(".err"); if (e) e.textContent = t; }
function busy(btn, on) { btn.disabled = on; btn.dataset.t ??= btn.textContent; btn.textContent = on ? "One moment…" : btn.dataset.t; }
function showSetup() {
  screen(`<h1>Welcome to Buddy</h1><p>Choose a password for this app. You'll also need the <b>setup code</b> from the app's log (it's printed when Buddy starts for the first time).</p>
    <form id="f"><label>Setup code<input id="code" inputmode="numeric" autocomplete="one-time-code" required></label>
    <label>New password<input id="pw" type="password" autocomplete="new-password" minlength="8" required></label>
    <label>Same password again<input id="pw2" type="password" autocomplete="new-password" minlength="8" required></label>
    <p class="err" role="alert"></p><button class="go">Set password</button></form>`);
  $("f").onsubmit = async e => { e.preventDefault(); const b = e.submitter || gate.querySelector("button");
    if ($("pw").value !== $("pw2").value) return formErr("The two passwords aren't the same.");
    busy(b, true); try { await post("api/auth/setup", { code: $("code").value, password: $("pw").value }); boot(); } catch (x) { formErr(x.message); busy(b, false); } };
}
function showSignIn() {
  screen(`<h1>Buddy</h1><form id="f"><label>Password<input id="pw" type="password" autocomplete="current-password" required autofocus></label>
    <label class="row"><input id="keep" type="checkbox" checked> Keep me signed in</label>
    <p class="err" role="alert"></p><button class="go">Sign in</button></form>`);
  $("f").onsubmit = async e => { e.preventDefault(); const b = gate.querySelector("button");
    busy(b, true); try { await post("api/auth/login", { password: $("pw").value, keep: $("keep").checked }); boot(); } catch (x) { formErr(x.message); busy(b, false); } };
}
function showRoborock(again) {
  screen(`<h1>${again ? "Sign in to Roborock again" : "Connect your Roborock account"}</h1>
    <p>Use the email address of your Roborock app account. Roborock emails you a code. Buddy keeps only the sign-in it gets back, never a password.</p>
    <form id="f1"><label>Roborock email<input id="em" type="email" autocomplete="email" required></label><p class="err" role="alert"></p><button class="go">Send me a code</button></form>
    <form id="f2" hidden><label>Code from the email<input id="cd" inputmode="numeric" autocomplete="one-time-code" required></label><p class="err" role="alert"></p><button class="go">Connect</button>
    <button type="button" class="link" id="back">Use a different email</button></form>
    ${again ? '<button type="button" class="link" id="cancel">Cancel</button>' : ""}`);
  const f1 = $("f1"), f2 = $("f2"), err = f => f.querySelector(".err");
  f1.onsubmit = async e => { e.preventDefault(); const b = f1.querySelector("button"); busy(b, true);
    try { await post("api/roborock/request", { email: $("em").value }); f1.hidden = true; f2.hidden = false; $("cd").focus(); } catch (x) { err(f1).textContent = x.message; } busy(b, false); };
  f2.onsubmit = async e => { e.preventDefault(); const b = f2.querySelector("button"); busy(b, true);
    try { await post("api/roborock/code", { code: $("cd").value }); screen("<h1>Connected</h1><p>Finding your robots…</p>"); setTimeout(boot, 4000); }
    catch (x) { err(f2).textContent = x.message; busy(b, false); } };
  $("back").onclick = () => { f2.hidden = true; f1.hidden = false; };
  if (again) $("cancel").onclick = () => boot();
}

// ---------- robots ----------
const robots = [];
let tickT = null;
function stopTick() { clearInterval(tickT); tickT = null; }
function select(id) {
  for (const r of robots) { const on = r.id === id; r.tab.setAttribute("aria-selected", on); r.tab.tabIndex = on ? 0 : -1; r.panel.hidden = !on; }
  try { localStorage.setItem("buddy-robot", id); } catch (e) {}
}
function makeRobot(info) {
  const base = "api/r/" + info.id + "/", r = { id: info.id, base, last: null, configured: false };
  r.tab = document.createElement("button"); r.tab.type = "button"; r.tab.setAttribute("role", "tab");
  r.tab.innerHTML = '<span class="dot"></span><span class="t"><b></b><small>Connecting…</small></span><span class="bat"></span>';
  r.tab.querySelector("b").textContent = info.name || "Robot";
  r.tab.onclick = () => select(r.id); tabs.append(r.tab);
  r.panel = document.createElement("section"); r.panel.className = "panel"; r.panel.setAttribute("role", "tabpanel");
  r.msg = document.createElement("p"); r.msg.className = "msg"; r.card = document.createElement("roborock-buddy-card");
  r.panel.append(r.msg, r.card); cards.append(r.panel);
  r.callService = async (domain, service, data, target) => { await post(base + "call", { domain, service, data, target, floor: r.last?.floor_id }); await refresh(r); };
  r.callWS = async m => (await post(base + "ws", m)).result;
  // the card's Schedule tab talks to Home Assistant's automation config API; here the app keeps the programmes
  r.callApi = async (method, path, body) => {
    const m = /^config\/automation\/config\/([a-z0-9_]+)$/.exec(path);
    if (!m) throw { status_code: 404, message: "not supported" };
    const res = await fetch(base + "automation/" + m[1] + (method === "POST" && r.last?.floor_id !== undefined ? "?floor=" + encodeURIComponent(r.last.floor_id) : ""), { method, cache: "no-store", headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    const j = await res.json().catch(() => ({}));
    if (res.status === 401) { showSignIn(); throw { status_code: 401, message: "Please sign in." }; }
    if (!res.ok) throw { status_code: res.status, message: j.message || `Error ${res.status}`, body: j };
    setTimeout(() => refresh(r), 300); return j;
  };
  robots.push(r); return r;
}
function push(r) { const L = r.last;
  r.card.hass = { states: { ...L.states }, entities: L.entities, devices: L.devices, locale: { language: "en" }, language: "en",
    formatEntityState: fmt, callService: r.callService, callWS: r.callWS, callApi: r.callApi }; }
function updateTab(r) { const L = r.last, v = L.states[L.vacuum] || {};
  const dev = Object.values(L.devices)[0] || {}, name = dev.name_by_user || dev.name || "Robot";
  const bat = Object.values(L.states).find(s => s.attributes.device_class === "battery");
  const st = L.error ? "unavailable" : v.state;
  r.tab.className = "s-" + st; r.tab.querySelector("b").textContent = name;
  r.tab.querySelector("small").textContent = L.error ? "Can't reach it" : (LABEL[st] || st || "");
  r.tab.querySelector(".bat").textContent = bat && !isNaN(Number(bat.state)) ? Math.round(bat.state) + "%" : "";
}
async function refresh(r) {
  try { const res = await fetch(r.base + "hass", { cache: "no-store" }); const j = await res.json().catch(() => ({}));
    if (res.status === 401) return showSignIn();
    if (!res.ok) { r.tab.querySelector("small").textContent = "Connecting…"; return; }
    r.last = j;
    if (!r.configured || r.floor !== j.map) { r.floor = j.map; r.card.setConfig({ name: Object.values(j.devices)[0]?.name_by_user || undefined, entity: j.vacuum, ...(j.map ? { map: j.map, floor_id: j.floor_id || "" } : {}), ...(j.dock ? { dock: j.dock } : {}) }); r.configured = true; }
    r.msg.textContent = j.error ? "Can't reach the robot right now (" + j.error + "). Showing the last known state." : "";
    updateTab(r); push(r); msg.textContent = ""; msg.className = "";
  } catch (e) { msg.textContent = "Can't reach Buddy. Are you on your home network?"; msg.className = "bad"; }
}

async function boot() {
  stopTick();
  let st; try { st = await api("api/auth/state"); } catch (e) { return location.replace("offline.html"); }
  if (st.setup) return showSetup();
  if (!st.authed) return showSignIn();
  let j; try { j = await api("api/robots"); } catch (e) { return; }
  if (!j.roborock) return showRoborock(false);
  if (!j.robots.length) {
    screen(`<h1>Finding your robots…</h1><p>${esc(j.error || "Talking to Roborock. This takes a few seconds.")}</p>`);
    return setTimeout(boot, 5000);
  }
  gate.hidden = true; main.hidden = false; $("ver").textContent = "Buddy " + j.version;
  j.robots.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  for (const info of j.robots) if (!robots.some(r => r.id === info.id)) makeRobot(info);
  if (robots.length > 1) cards.classList.add("many"); tabs.hidden = robots.length < 2;
  let saved = null; try { saved = localStorage.getItem("buddy-robot"); } catch (e) {}
  select(robots.some(r => r.id === saved) ? saved : robots[0].id);
  const tick = () => robots.forEach(refresh); tick(); tickT = setInterval(tick, 4000);
}

// ---------- settings sheet ----------
const sheet = $("sheet");
async function openSettings() {
  sheet.hidden = false; const body = $("sbody"); body.innerHTML = "<p>Loading…</p>";
  let n, rr; try { [n, rr] = await Promise.all([api("api/settings/notify"), api("api/roborock/state")]); } catch (e) { body.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  const ch = Object.entries(n.spec).map(([k, s]) => { const c = n.channels[k];
    return `<details class="chan" data-ch="${k}" ${c.on ? "open" : ""}><summary><span>${esc(s.label)}</span><span class="badge${c.on ? " on" : ""}">${c.on ? "On" : "Off"}</span></summary>
      <label class="row"><input type="checkbox" data-on ${c.on ? "checked" : ""}> Send notifications here</label>
      ${s.fields.map(f => `<label>${esc(f.label)}<input data-f="${f.name}" ${f.secret ? `type="password" autocomplete="off" placeholder="${c[f.name]?.set ? "Saved (leave empty to keep)" : ""}"` : `value="${esc(c[f.name])}"`}></label>`).join("")}
      <div class="btns"><button type="button" class="sec" data-test>Send test</button><span class="res" role="status"></span></div></details>`; }).join("");
  const ev = Object.entries(n.event_labels).map(([k, l]) => `<label class="row"><input type="checkbox" data-ev="${k}" ${n.events[k] ? "checked" : ""}> ${esc(l)}</label>`).join("");
  body.innerHTML = `<h3>Notifications</h3><p class="hint">Switch on one or more services. Each has a test button (save first).</p>${ch}
    <h4>Tell me when</h4>${ev}<div class="btns"><button type="button" class="go" id="nsave">Save notifications</button><span class="res" id="nres" role="status"></span></div>
    <h3>Roborock account</h3><p>${rr.connected ? `Connected${rr.email ? " as " + esc(rr.email) : ""}. ${rr.robots} robot${rr.robots === 1 ? "" : "s"}.` : "Not connected."}</p>
    <button type="button" class="sec" id="rragain">Sign in to Roborock again</button>
    <h3>Password</h3><form id="pwf"><label>Current password<input id="opw" type="password" autocomplete="current-password" required></label>
    <label>New password<input id="npw" type="password" autocomplete="new-password" minlength="8" required></label>
    <div class="btns"><button class="sec">Change password</button><span class="res" id="pres" role="status"></span></div></form>
    <h3>This device</h3><button type="button" class="sec" id="signout">Sign out</button>`;
  const gather = () => { const out = { channels: {}, events: {} };
    body.querySelectorAll(".chan").forEach(d => { const c = out.channels[d.dataset.ch] = { on: d.querySelector("[data-on]").checked };
      d.querySelectorAll("[data-f]").forEach(i => c[i.dataset.f] = i.value); });
    body.querySelectorAll("[data-ev]").forEach(i => out.events[i.dataset.ev] = i.checked); return out; };
  const badges = () => body.querySelectorAll(".chan").forEach(d => { const on = d.querySelector("[data-on]").checked, b = d.querySelector(".badge");
    b.textContent = on ? "On" : "Off"; b.classList.toggle("on", on); });
  body.querySelectorAll("[data-on]").forEach(i => i.addEventListener("change", badges));
  $("nsave").onclick = async () => { const r = $("nres"); r.textContent = "Saving…";
    try { const res = await post("api/settings/notify", gather()); r.textContent = "Saved.";
      body.querySelectorAll(".chan").forEach(d => { d.querySelector("[data-on]").checked = !!res.channels[d.dataset.ch]?.on; }); badges(); body.querySelectorAll("input[type=password][data-f]").forEach(i => { if (i.value) { i.value = ""; i.placeholder = "Saved (leave empty to keep)"; } }); }
    catch (x) { r.textContent = x.message; } };
  body.querySelectorAll("[data-test]").forEach(b => b.onclick = async () => { const d = b.closest(".chan"), r = d.querySelector(".res"); r.textContent = "Sending…";
    try { await post("api/settings/notify/test", { channel: d.dataset.ch }); r.textContent = "Sent. Did it arrive?"; } catch (x) { r.textContent = x.message; } });
  $("rragain").onclick = () => { sheet.hidden = true; showRoborock(true); };
  $("pwf").onsubmit = async e => { e.preventDefault(); const r = $("pres"); r.textContent = "Saving…";
    try { await post("api/auth/password", { old: $("opw").value, new: $("npw").value }); r.textContent = "Password changed. Other devices are signed out."; $("pwf").reset(); }
    catch (x) { r.textContent = x.message; } };
  $("signout").onclick = async () => { await post("api/auth/logout", {}).catch(() => {}); sheet.hidden = true; location.reload(); };
}
$("gear").onclick = openSettings;
$("sclose").onclick = () => { sheet.hidden = true; };
sheet.addEventListener("click", e => { if (e.target === sheet) sheet.hidden = true; });
document.addEventListener("keydown", e => { if (e.key === "Escape") sheet.hidden = true; });

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
boot();
})();
