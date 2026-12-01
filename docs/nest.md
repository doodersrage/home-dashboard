# Connect the Nest doorbell

The video comes through Google's Device Access API, so it needs internet access, Google's service and a
one-time US$5 fee.

## Before you pay

- **Use the personal Google Account that owns the doorbell.** Device Access doesn't accept Workspace accounts,
  and you can't change the account later. If you still sign in to the Nest app with a separate Nest account,
  you'll probably need to move it to a Google Account first. Check what that changes before you do it.
- **Don't move the doorbell to the Google Home app yet.** For some older Nest cameras, Google supports RTSP
  only while they're in the Nest app. The doorbell may work the same way.
- **Check which model you have.** Google's device list calls the original Nest Hello "Nest Doorbell (legacy)",
  but the Nest app may show it as "Nest Doorbell (wired)". Google's page for the legacy model says RTSP in one
  place and WebRTC in another. The setup script shows what Google reports for your doorbell.
- **Expect gaps in recordings.** Google's video sessions last 5 minutes. go2rtc 1.9.14, which comes with
  Frigate 0.18.3, extends each session only once, so expect it to reconnect about every 10 minutes.
  In a one-hour RTSP test with one doorbell, about 10% of the video was missing. Five full reconnects each took
  36 to 157 seconds to settle. Recording nonstop used only about 1.5 GB a day, so check that the picture is clear
  enough. Google's Sandbox limit is 100 commands an hour per doorbell. Command use wasn't measured, and repeated
  reconnect attempts could add to it. Keep Nest's own recording on.

## Steps

1. In [Google Cloud](https://console.cloud.google.com/), create a project and enable the **Smart Device
   Management API**.
2. Set up the OAuth consent screen as **External**, then set its publishing status to **In production**. In
   **Testing**, Google expires the sign-in after 7 days and the doorbell stops working. You may see an
   "unverified app" warning when you sign in. Make sure it names the project you just created.
3. Create an OAuth client of type **Web application**. Add `https://www.google.com` as an authorized redirect
   URI, with no slash at the end.
4. In the [Device Access Console](https://console.nest.google.com/device-access), pay the fee and create a
   project with that OAuth client ID. Leave events off. Copy the **project ID**, which is different from the
   Google Cloud project ID.
5. Run `node scripts/nest-setup.ts` on any computer with Node 24. Don't share the google.com address you
   paste into it, because it contains a one-time sign-in code.
6. Replace the empty `FRIGATE_NEST_` lines in `.env` with the lines from `nest-credentials.env`, then delete
   that file.
7. Add the doorbell to `frigate/config/config.yml`:
   - **If the script reported `RTSP`:** with Frigate running, use
     `docker compose exec -T frigate python3 - < scripts/add-nest-doorbell.py`. It saves a backup, keeps your other
     settings, leaves sound out of recordings and turns on nonstop recording for the test below.
   - **If it reported only `WEB_RTC`:** copy both `doorbell` sections from `frigate/config.example.yml`, uncomment
     them and remove `&protocols=RTSP`.
8. Run `docker compose up -d --force-recreate frigate`, then check `docker compose logs frigate`.
   These logs can include credentials, so remove them before sharing.

## Test before you rely on it

Let it record for at least 65 minutes, then list the gaps:

```sh
docker compose exec -T frigate python3 - doorbell < scripts/recording-gaps.py
```

The doorbell must record nonstop during the test. Otherwise, quiet periods look like gaps. The script in step 7
sets this up. If you added the doorbell by hand, add this setting. After the test, set `days` to 0:

```yaml
cameras:
  doorbell:
    record:
      continuous:
        days: 1
```

If the gaps are too long, use the doorbell for live view and keep Nest's own recording. A local RTSP doorbell,
such as a wired Reolink, avoids Google's session limit.
