# Home dashboard

Live cameras, recordings, the weather forecast and ProbeHarbor readings on one page.

- **Frigate 0.18.3** records video, detects motion and objects, and deletes old footage.
- **The dashboard** (Node 24, no npm packages) handles sign-in and shows everything. It can reach only
  a short list of Frigate URLs. Camera passwords and the ProbeHarbor token never reach the browser.

## Set up the recorder machine

You need an always-on x86-64 machine with Docker Compose 2.24.4 or newer and a drive for video.

1. Copy this folder to the machine. Mount the video drive, then create the video folder **on that drive**.
   Add the drive to `/etc/fstab` so it's mounted before Docker starts. Compose refuses to start if the
   folder is missing, but it can't tell an empty mount point from a mounted drive. Pointing `MEDIA_PATH`
   at a folder inside the drive, not the mount point itself, gives you that protection.
2. `cp .env.example .env && chmod 600 .env`, then fill it in. Leave the Nest values empty for now.
3. `cp frigate/config.example.yml frigate/config/config.yml`, then enter your Reolink cameras' names and
   addresses. Give each camera a fixed IP address (a static DHCP lease).
4. `docker compose up -d --build`
5. Run `docker compose logs frigate`. On its first start, Frigate creates an admin login and prints its
   password there. Use it to sign in to Frigate at `https://MACHINE:8971`. Your browser will warn about
   Frigate's self-signed certificate.
6. Open the dashboard at `http://MACHINE:8080`.
7. Add the doorbell: [docs/nest.md](docs/nest.md). For cameras on another network, see
   [docs/network-mikrotik.md](docs/network-mikrotik.md).

After changing `.env`, run `docker compose up -d`. After changing Frigate's config, run
`docker compose restart frigate`.

### Reolink

In the camera's network settings, turn on **HTTP** for models up to 5 MP, or **RTSP** for 6 MP and up. Some
newer 6 MP+ models also support HTTP: see
[Frigate's Reolink guide](https://docs.frigate.video/configuration/camera_specific/). It's safer to give
Frigate its own camera user instead of the admin account.

Many high-resolution models record in H.265, which some browsers can't play. Live view then falls back to
still images. Recordings need a browser that supports H.265.

### ProbeHarbor

In ProbeHarbor, go to **Dashboard → Share** and create a link with the **readings** scope. Put the last part
of its address in `PROBEHARBOR_SHARE_TOKEN`. Anyone with the token can see those readings, so keep it
private. If the link expires or is revoked, the dashboard shows an error.

The dashboard updates readings every 5 minutes and marks any reading older than 45 minutes as out of date.
It's a display, not an alarm: keep using ProbeHarbor's own freeze and leak alerts.

### Detection

By default, detection runs on the CPU. For an Intel GPU, uncomment `devices` in `docker-compose.yml` and set
`device: GPU` under `detectors` in Frigate's config.
[Frigate's detector guide](https://docs.frigate.video/configuration/object_detectors/) covers Coral, Hailo
and better models.

### Storage

By default, motion is kept for 7 days, detections for 14 and alerts for 30. 24/7 recording is off; set
`record.continuous.days` to turn it on. One 6 Mbps camera recording 24/7 uses about 65 GB a day. When the
drive is nearly full, Frigate deletes the oldest footage, even if it's within those limits. To keep a clip,
export it in Frigate and copy it to another machine.

## Security

- Don't forward any of these ports from the internet. Use a VPN such as WireGuard for remote access.
- Never publish Frigate's ports 5000, 1984 or 8554. They give access to the cameras without a login.
- The dashboard uses plain HTTP, so use it only on a network you trust. To use HTTPS, put it behind a reverse
  proxy and set `COOKIE_SECURE=true`. All visitors will then share one sign-in limit, because the dashboard
  sees only the proxy's address.
- Docker's published ports can bypass firewalls such as ufw. Use the router to limit who can reach them.
- `.env` contains passwords and tokens. Don't share it or commit it to git.

## Test it

Unit and server tests (Node 24): `cd dashboard && npm test`

### Try it without cameras

This runs the real Frigate with generated video, reachable only from this computer:

```sh
mkdir -p dev/storage
cp dev/frigate/config.example.yml dev/frigate/config.yml
MEDIA_PATH="$PWD/dev/storage" DASHBOARD_PASSWORD=local-test-password SESSION_SECRET="$(openssl rand -hex 32)" \
  docker compose -p home-dashboard-dev -f docker-compose.yml -f dev/docker-compose.yml up -d --build
```

Open <http://127.0.0.1:18080>. To stop it, run the same command with `down` in place of `up -d --build`.

## Not included yet

- Doorbell-press alerts, which need Google Pub/Sub
- Two-way audio
- Live video in Safari, which shows about one still image per second instead. Recordings haven't been
  tested in Safari.
