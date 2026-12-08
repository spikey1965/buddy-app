# Buddy

[![Build image](https://github.com/spikey1965/buddy-app/actions/workflows/docker.yml/badge.svg?branch=main)](https://github.com/spikey1965/buddy-app/actions/workflows/docker.yml) [![Release](https://img.shields.io/github/v/release/spikey1965/buddy-app?include_prereleases)](https://github.com/spikey1965/buddy-app/releases) [![Docker image](https://img.shields.io/badge/ghcr.io-buddy--app-2496ED?logo=docker&logoColor=white)](https://github.com/spikey1965/buddy-app/pkgs/container/buddy-app) [![Licence: MIT](https://img.shields.io/github/license/spikey1965/buddy-app)](https://github.com/spikey1965/buddy-app/blob/main/LICENSE) [![Stars](https://img.shields.io/github/stars/spikey1965/buddy-app?style=flat)](https://github.com/spikey1965/buddy-app/stargazers) [![Setup guide](https://img.shields.io/badge/guide-mymediabuild.uk-2bc6b4)](https://mymediabuild.uk/roborock-app-docker/) [![Buy me a coffee](https://img.shields.io/badge/Buy%20me%20a%20coffee-support-FFDD00?logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/bobgreggr)

A robot vacuum app for Roborock that works without Home Assistant. It's in beta.

Buddy runs in Docker on your own server and gives you the [Roborock Buddy Card](https://github.com/spikey1965/ha-roborock-buddy-card) as a web app for your phone, tablet or computer: start a clean, pick rooms on the map, set suction and mop, see the dock, and run cleaning programmes on a timetable, with notifications.

> Unofficial. Buddy is not made by, approved by or connected with Roborock. It uses the open-source [python-roborock](https://github.com/Python-roborock/python-roborock) library.

## What it does

- One app for every robot on your Roborock account: tabs on a phone, side by side on a wide screen.
- **Control:** clean everything, clean rooms from the map, send it home or find it, and set suction, mop water and cleaning pattern.
- **Dock:** clean water, dirty water, mop washing and drying, bin emptying, with the right picture for your dock.
- **Programmes:** for example "weekdays 10:00, hoover the kitchen, then mop it". Buddy only starts if the robot is on its dock, does the steps in order, and waits for each one to finish.
- **Notifications:** Gotify, ntfy, Pushover, Telegram, Discord, Home Assistant or a webhook. Choose what you hear about: a clean finished, the robot needs help, the dock's water tank is empty, a programme was skipped or didn't finish, or a robot has been unreachable for 10 minutes.
- **Phone app:** add it to your home screen for a full-screen app.
- **Private:** one password for the app, and nothing is sent anywhere except to Roborock (to talk to your robots) and to the notification services you switch on.

## Install (Docker Compose)

1. Make a folder and save [`compose.yaml`](compose.yaml) in it. Change `TZ` to your time zone.
2. Create the data folder and give it to the app's user (568 by default):
   ```
   mkdir data && sudo chown 568:568 data
   ```
3. Start it:
   ```
   docker compose up -d
   ```
4. Get your one-time setup code:
   ```
   docker compose logs buddy | grep "Setup code"
   ```
5. Open `http://<your-server>:8797`, enter the code and choose a password.
6. **Connect your Roborock account:** enter the email address of your Roborock app account. Roborock emails you a code; type it in. Buddy keeps only the sign-in it gets back, never a password. Your robots appear by themselves.
7. **Notifications (optional):** press the gear button, switch on a service, fill it in, save and press **Send test**.

**Update:** `docker compose pull && docker compose up -d`. Everything is kept in `./data`.

## Keep it on your home network

Buddy controls devices in your home. Use it on your own network, or from outside through a VPN (WireGuard, Tailscale). If you put it behind a reverse proxy, use HTTPS; Buddy then marks its sign-in cookie as secure. Don't open port 8797 on your router.

Five wrong passwords lock that address out for 15 minutes. Behind a reverse proxy on the same machine, Buddy uses the forwarded address.

## Good to know

- **Programmes run on Buddy's clock**, so set `TZ`. If Buddy is stopped at programme time, that run is skipped, not caught up later.
- **Don't run the same programme from two places.** If Home Assistant or the Roborock app already cleans at that time, the robot gets two starts.
- Tested on a Roborock Qrevo S (wash dock) and a Q7 L5+ (auto-empty dock). Other Roborock models that work with python-roborock should work; please open an issue if yours doesn't.
- **Settings and data:** `data/auth.json` (password hash and sessions), `data/settings.json` (notification settings), `data/schedules.json` (programmes) and the Roborock sign-in. All are readable only by the app's user.

## Tests

```
docker run --rm -v "$PWD":/src -w /src ghcr.io/spikey1965/buddy-app:latest python tests/test_sched.py
```

The tests use a pretend robot and clock; no robot moves.

## Licence

AGPL-3.0-or-later, see [LICENSE](LICENSE). Up to and including v0.3.2 it was released under the MIT licence. Made by [My Media Build](https://mymediabuild.uk).
