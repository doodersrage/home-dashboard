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
  Frigate 0.18.3, extends each session only once, so expect it to reconnect about every 9 to 10 minutes.
  The gaps haven't been measured, and Google's usage limits for continuous use haven't been checked. Keep Nest's own
  recording on until a long test goes well.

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
7. In `frigate/config/config.yml`, uncomment both `doorbell` sections. If the script reported only
   `WEB_RTC`, remove `&protocols=RTSP`.
8. Run `docker compose up -d && docker compose restart frigate`, then check `docker compose logs frigate`.
   These logs can include credentials, so remove them before sharing.

## Test before you rely on it

Let it record for at least an hour, then look for gaps at the reconnects. Frigate saves motion by default, so
set `continuous: days: 1` for the doorbell during the test. Otherwise, quiet periods look like gaps:

```yaml
cameras:
  doorbell:
    record:
      continuous:
        days: 1
```

If the gaps are too long, use the doorbell for live view and keep Nest's own recording. A local RTSP doorbell,
such as a wired Reolink, avoids Google's session limit.
