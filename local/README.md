# Run Lognity on this computer without Docker

Right-click `start.ps1` and choose *Run with PowerShell*, or:

    powershell -ExecutionPolicy Bypass -File start.ps1

Then open <http://localhost:8080>. Close the window, or press Ctrl+C, to stop.
Only this computer can reach it.

To use your Razorpay test account instead of the simulator:

    powershell -ExecutionPolicy Bypass -File start.ps1 -Razorpay

The [adapter's README](../adapters/razorpay/README.md) has the steps. Run one of the two at
a time. Each has its own accounts and refunds.

This folder is made for one computer: the engine and PostgreSQL are in Ubuntu (WSL) under
`~/lognity-build` and `~/onceonly-build/pg`. `api/` and `web/` are built copies. On any
other computer, use `docker compose up` in the folder above.

To log in with Google or GitHub, copy `sign-in.env.example` to `sign-in.env` and fill it in:
[how](../docs/guides/sign-in.md).

Forgot your password? While Lognity runs, this shows a link for a new one:

    powershell -ExecutionPolicy Bypass -File owner-link.ps1

To save your data into the folder `backups`, while Lognity runs:

    powershell -ExecutionPolicy Bypass -File backup.ps1

To put a backup back, close the Lognity window and add `-Restore ..\backups\<name>`. Nothing is
deleted: the old data is moved aside.

## Put the dashboard online from this computer, for free

`online.ps1` runs a second Lognity beside this one, made for visitors from the internet. It has
its own accounts, jobs, passwords and database, and no crash buttons. New people need an
invitation. It is online only while this computer is on and awake.

1. Install [Tailscale](https://tailscale.com/download) and log in. The free plan is enough. Your
   address is in its admin page, such as `my-laptop.something.ts.net`.
2. Start it: `powershell -ExecutionPolicy Bypass -File online.ps1 -Address my-laptop.something.ts.net`
3. Open it to the internet: `tailscale funnel --bg 8081`. To close it again: `tailscale funnel reset`
4. Make the first account with the link in `online-first-account.txt`, then delete that file.

`online.env` holds the secrets. Keep a copy in a password manager. `online.ps1 -Backup` saves the
data into `backups/online`, and `online.ps1 -OwnerLink` helps when you forgot the password. The data
is in `~/lognity-online` in Ubuntu. Delete `~/lognity-online/bin` to take over a newly built engine.

## Where things are

Your data: the database `lognity_live`, and `~/lognity-build/live-data` (the log). Razorpay mode uses `lognity_razorpay` and `~/lognity-build/razorpay-data`,
and `secret.txt` here, from which the webhook secrets are made.

If every page says that parts do not answer although this window is open, Windows has lost its
connection to Ubuntu. That can happen when Docker Desktop restarts. Close this window and start
Lognity again. If it still does not start, close Docker Desktop, run `wsl --shutdown` (it stops
everything that runs in WSL) and try once more. Your data stays.
