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
   Check `INTEL_GPU` too: see [Intel graphics](#intel-graphics). Frigate won't start if that path is wrong.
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

For the **RLC-410-5MP**, use the HTTP streams in the example config. If the camera has these settings, Frigate
recommends:

- **Frame rate mode:** "On, fluency first", which keeps the bitrate constant
- **Interframe space:** 1x

Create a regular (non-admin) camera user for Frigate, with a password of up to 31 **letters and numbers**.
`openssl rand -hex 12` makes one. On one RLC-410-5MP (firmware v3.0.0.2356), an admin login worked for normal
sign-in but failed in video addresses. A new user with this kind of password fixed it, and HTTP video worked
even though the camera reported RTMP as off. To check a camera, run this on the recorder. It only reads
settings, signs in once and doesn't print the password:

```sh
python3 scripts/reolink-check.py CAMERA_IP
```

Frigate needs `main` and `ext` to say OK.

Update the firmware only from Reolink's download page, and match the camera's exact hardware version. Some
older forum posts about this model describe video smearing or dropouts with certain firmware. If you see
that, check the firmware version, then try RTSP.

In the camera's network settings, turn on **HTTP** for models up to 5 MP, or **RTSP** for 6 MP and up. Some
newer 6 MP+ models also support HTTP: see
[Frigate's Reolink guide](https://docs.frigate.video/configuration/camera_specific/). Give Frigate its own
camera user, as described above.

Many high-resolution models record in H.265, which some browsers can't play. Live view then falls back to
still images. Recordings need a browser that supports H.265.

### ProbeHarbor

In ProbeHarbor, go to **Dashboard → Share → Links**, open **More share options (Pro)** and create a link:

- **Scope:** Live sensors
- **Expires:** Never (household). The default is 7 days, after which the readings stop. The **Create family
  link** button also makes a link that expires after 7 days.

Copy the link right away, because ProbeHarbor shows it in full only once. Put the link, or just its last part,
in `PROBEHARBOR_SHARE_TOKEN`. These won't work: a shortened link with `••••`, a chart link, or an API key
(starts with `gtm_`). Anyone with the link can see your readings, so keep it private. If it expires or is
revoked, the dashboard shows an error.

The dashboard updates readings every 5 minutes and marks any reading older than 45 minutes as out of date.
It's a display, not an alarm: keep using ProbeHarbor's own freeze and leak alerts.

### Intel graphics

The example config uses the Intel GPU to decode video and detect objects. On an 8th-gen Core i7
NUC with Iris Plus 655 graphics, OpenVINO loaded on the GPU and `vainfo` listed H.264 decoding. Before the first
start, check the GPU on the recorder:

```sh
lspci -nn | grep -Ei 'vga|display|3d'
ls -l /dev/dri/by-path/
```

Match the Intel GPU's address in the first list (often `00:02.0`) to its `renderD` device in the second. If
it isn't `renderD128`, set `INTEL_GPU` in `.env`. Check this on the NUC8i7HNK and NUC8i7HVK especially,
because they also have an AMD GPU. If there's no `/dev/dri`, check that the BIOS hasn't turned off Intel
graphics and that Linux has loaded the `i915` driver.

After the first start, test video decoding, then look for errors in the log:

```sh
docker compose exec frigate vainfo --display drm --device /dev/dri/renderD128
docker compose logs frigate | grep -iE 'openvino|vaapi|hwaccel|error'
```

`vainfo` should list H.264 profiles with `VAEntrypointVLD`. The log should say OpenVINO loaded the model on
device `GPU`. Frigate's **System metrics** page shows the detection speed. Frigate lists about 15 ms on Intel
HD 630 graphics for its MobileNetV2 model. Your speed may be different.

Frigate doesn't switch to the CPU if GPU decoding fails. To find the cause, change one thing at a time:

- **Decoding errors:** remove `hwaccel_args`.
- **Detection errors:** set `device: CPU`.
- **No Intel GPU:** do both, and remove `devices` from `docker-compose.yml`.

[Frigate's detector guide](https://docs.frigate.video/configuration/object_detectors/) covers Coral, Hailo
and better models.

### Storage

By default, all footage is kept for 1 day, motion for 7, detections for 14 and alerts for 30. These are limits,
not guarantees. When the drive is nearly full, Frigate deletes the oldest footage, even if it's within them.

Here's an estimate for two cameras at 6 Mbps. Check each camera's actual bitrate, because it changes these
numbers directly:

| What's saved | Space used |
|---|---|
| 24/7 footage | About 130 GB a day. A 500 GB drive holds about 3.5 days. |
| Default settings with motion 20% of the time | About 130 GB for the first day, plus about 155 GB for motion on days 2–7, plus older alerts and detections |

Trees, rain, shadows and traffic can cause much more motion. After a week, check the storage page in Frigate.
If the drive is nearly full, add motion masks first. Then lower the motion days or set `continuous` to 0. To
keep a clip, export it in Frigate and copy it to another machine. Exports stay on the drive until you delete
them.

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
