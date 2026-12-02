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

To check a longer stretch, add the number of hours after `doorbell`, such as `doorbell 12`. That shows a summary
for each hour and lists only gaps of 30 seconds or more.

The doorbell must record nonstop during the test. Otherwise, quiet periods look like gaps. The script in step 7
sets this up. If you added the doorbell by hand, add this setting. After the test, set `days` to 0:

```yaml
cameras:
  doorbell:
    record:
      continuous:
        days: 1
```

## Fewer gaps (experimental)

On the doorbell we tested, Google dropped the RTSP connection after 10 minutes, even though its session had been
extended twice. `go2rtc/nest-rtsp.patch` changes go2rtc 1.9.14, the version in Frigate 0.18.3, to:

- **Switch sessions early.** After 6 minutes, it starts a new session while the old one keeps playing, then
  switches to it. If the new session fails, the old one keeps playing while it tries again. Timestamps and packet
  numbers stay continuous for Frigate.
- **Wait longer for an answer.** It gives Google's video server 15 seconds instead of 5.
- **Limit requests.** Google allows 100 an hour per doorbell. After two failed tries, it waits 20 seconds between
  tries, then up to 2.5 minutes if they keep failing. It starts at most 38 sessions an hour.
- **Keep extending each session.** The original extends it only once. The patch retries if a request fails and
  renews the Google login when needed. Based on [PR #2351](https://github.com/AlexxIT/go2rtc/pull/2351).
- **Stop the right session.** After a reconnect, the original can stop the new session instead of the old one.
- **Send `CSeq` first.** Google's RTSP server can
  [ignore other requests](https://github.com/AlexxIT/go2rtc/issues/2622).

With a real doorbell, this version switched sessions with pauses of 0.1 to 1.7 seconds, and started 14 sessions
in a busy hour. Over 13 hours, recordings were missing 7% of the time (3,391 seconds), compared with almost 10%
in one hour with the original. Hours ranged from 3 to 1,029 seconds missing. Most of the loss came from
connections that ended after 2 or 3 minutes and from stretches where recordings kept dropping even though the
connection stayed up. The patch doesn't fix either problem, and the cause is unknown. Use each doorbell in only
one go2rtc stream. go2rtc uses the MIT license.

1. Run `./go2rtc/build.sh`. It needs Docker and git, runs the tests and makes `go2rtc/go2rtc` for x86-64 Linux.
2. Copy that file to `frigate/config/go2rtc` on the recorder, and make sure it's executable. Frigate uses it
   instead of its own.
3. Run `docker compose restart frigate`. All cameras stop recording briefly.
4. Run `docker compose logs frigate | grep -F '[nest]'`. "Time to switch sessions" should appear about every 6 to 7 minutes,
   soon followed by "video switched".
   These `[nest]` lines don't include login details, but other log lines can.
5. Test for gaps again, as described above.

**To undo it**, delete `frigate/config/go2rtc` and restart Frigate. **Do this before you update Frigate.** Otherwise,
the new version will keep using this older go2rtc. Then check whether you still need the patch.

## If the gaps are still too long

If the gaps are too long, use the doorbell for live view and keep Nest's own recording. A local RTSP doorbell,
such as a wired Reolink, avoids Google's session limit.
