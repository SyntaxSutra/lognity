# Put Lognity on a server

Only want the website online, with the guide and the film? See [the website on Vercel](#the-website-on-vercel).

You need a server with Ubuntu or Debian, [Docker](https://docs.docker.com/engine/install/)
with Compose 2.24 or newer, and a domain name. About half an hour. It stays test mode: no real
money moves.

> Since 25 December 2026 it runs like this on a small server at Azure (Ubuntu 24.04, 2 slow
> processors, 1 GB of memory) with a real certificate, a restart, a restore and nightly backups.

**1. Point the name to the server.** Add a DNS record of type A, such as
`lognity.example.com`, with the server's address. Open the ports 80 and 443 in its firewall.
Nothing else has to be open, except the port you log in with.

**2. Get the code and make the secrets.**

```bash
git clone <your repository> lognity && cd lognity
tools/setup.sh lognity.example.com
```

It writes `.env` with random secrets and shows a link. **Keep a copy of `.env`** in a password
manager. Without it a backup is not complete.

**3. Start.** The first time takes a few minutes. Caddy gets the certificate by itself.

```bash
docker compose up -d --build
docker compose ps
```

A small server with 1 GB of memory needs 4 GB of swap, and builds one file at a time:
`docker compose build --build-arg JOBS=1 engine && docker compose build api`, then the same `up`.

**4. Make your account** with the link from step 2. The first account owns the server, and
nobody can make it without that link. Everybody after you needs an invitation.

**5. Check it.**

- `https://lognity.example.com/api/health` says `"ok":true`.
- `http://` goes to `https://` by itself.
- On *Connect*, make a key and run the example from another computer.
- From another computer, `curl http://<server address>:8080` gets no answer.

## The public demo

On the front page anybody can kill a server, without an account. That is **not** the engine with
your jobs. It is a second, empty one (`try-engine` and `try-provider`) in a network of its own:
it cannot reach the database, and a visitor can only start one fixed test with play money. One
runs at a time, 12 per visitor in ten minutes and 3,000 a day. `LOGNITY_DEMO` stays 0.

To switch it off, add these two lines to `.env` and run `docker compose up -d`. The front page
then shows a drawing instead, and says so.

    TRY_ENGINE_URL=
    TRY_PROVIDER_URL=

## Backups

```bash
tools/backup.sh save                  # while it runs, into the folder backups
tools/backup.sh restore backups/2026-12-25T07-45-43Z
```

Every night at 3:15, and keep 14. Add this line with `crontab -e`:

    15 3 * * * cd /home/you/lognity && KEEP=14 tools/backup.sh save >> backups.log 2>&1

A backup on the same disk does not survive the disk. Copy the folder to another computer,
encrypted, for example with `restic` or `age`: it holds orders, emails and password hashes.

On Windows, `local\copy-backups.ps1 -From <your SSH name>` copies the new ones and checks them.

**Try a restore before you need one.** Do it on another machine with the same `.env`: repeat
step 3, copy a backup there, and restore it.

What a restore does:

- It checks the backup first. If the backup is damaged, nothing changes.
- It deletes nothing. The old data is moved aside, and the last lines say where.
- It forgets what came after the backup. **Tell the connected apps to send their jobs since
  then again, with the same keys.** What was already paid is not paid again, because the
  payment service knows the keys.
- Jobs that are sent again can get other numbers. Apps should go by their own order number or
  key. Webhook messages get new IDs and higher `sequence` numbers, so apps accept them.

`node tests/restore_check.mjs` does all this by itself on a test copy.

## Update

```bash
tools/backup.sh save && git pull
docker compose build --pull && docker compose pull --ignore-buildable && docker compose up -d
```

Do it every month, even without a new version of Lognity. It also brings the newest PostgreSQL,
Caddy and system packages, and new holes are found in them all the time.

The database changes itself at the start. To go back, check out the old version, start it, and
restore the backup from before the update.

## When something is wrong

| You see | Do this |
|---|---|
| The browser warns about the certificate | `docker compose logs caddy`. Usually the DNS record is wrong or port 80 is closed. |
| *run tools/setup.sh first* | There is no `.env` in this folder |
| The api container restarts again and again | `docker compose logs api`. It names the setting that is not safe. |
| A red dot in the dashboard | Click it. It names the part that is not running. |
| The owner forgot the password | On the server: `docker compose exec api node dist/server.js owner-link`. It shows a link for a new one, which works once and for one hour. Everybody else asks an admin. |
| Somebody wants their account deleted, or does harm | `docker compose exec api node dist/server.js delete-account someone@example.com` shows what would happen. With `--yes` at the end it does it. Make a backup first. |
| *password authentication failed* | `.env` is not the one that the database was made with. Put the old one back. |

Watch from outside: let an uptime service ask for `/api/health` every minute. Until you have one,
`.github/workflows/uptime.yml` asks every two hours, and GitHub emails you when it fails. Change
the addresses in it to yours.

## What this setup does not do

One server and one disk: if it is down, new jobs wait until it is back. Emails
are sent only if you [set them up](sign-in.md#emails), and nobody outside has checked the security. Real money needs an
adapter for your payment company, and such a check first.

## The website on Vercel

Vercel runs pages and short functions. The engine is one program that never stops and keeps its
log on a disk, so **the dashboard cannot run on Vercel**. What can: the front page, the
developer guide, and a page with a 90-second film where the dashboard would open.

1. On Vercel, *Add New*, *Project*, and choose this repository.
2. Set **Root Directory** to `web`. [web/vercel.json](../../web/vercel.json) holds everything else.
3. *Deploy*. Every push to `main` then updates the site.

**Log in** on that site opens the dashboard named by `VITE_DASHBOARD` in `web/.env.showcase`. Without that line there is no such link.

The same build on your computer: `npm run build:site` in `web`, result in `web/dist`.
