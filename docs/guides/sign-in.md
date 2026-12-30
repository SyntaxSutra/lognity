# Accounts, and logging in with Google or GitHub

## Who can create an account

| Where | Without any setting |
|---|---|
| Your own computer, demo mode | Anybody who opens the page. They get a business of their own and see nothing of yours. |
| A server | Only people with an invitation from an admin |

| `LOGNITY_SIGNUP` | Who can create an account |
|---|---|
| `0` | Only people with an invitation |
| `verified` | Anybody with GitHub or Google, which have checked the email. **Best for an open server** |
| `1` | Anybody, also with a password. Lognity does not check that such an email is real |

Lognity refuses to start with an open sign-up **and** demo mode on a public address, because
everybody in demo mode can stop the engine. The first account always owns the server.

**On an open server, people whom nobody invited have limits**, so they cannot fill it up:

- 50 new accounts a day, all together. An invitation still works after that.
- Each gets one business, which may send 200 jobs a day. Your own businesses have no such limit.
- 200 changes an hour to the keys, webhooks, links and people of one business, test messages included,
  and 200 refund links a day.
- 240 changes a minute from one address.

**Set `LOGNITY_CONTACT` before you open a server**, to an address made for this. The privacy page
shows it to everybody. Without it, the page can only say to ask the person who invited you.

To give one business more, change `daily_jobs` in the table `businesses`. Setting
`LOGNITY_SIGNUP` back to `0` stops new accounts and keeps the ones that are there.

## A second step at login

Everybody can turn it on in *Settings, Account*. After the password, or after Google or GitHub,
Lognity then asks for a six-digit code from an app such as Google Authenticator.

- Turning it on shows eight recovery codes. Each works once, for a lost phone.
- Lost both? **A password link from an admin also turns the second step off.** For the owner,
  the `owner-link` command does the same. A link asked for by email does not.
- Ten wrong codes in 15 minutes stop all codes for that account until the 15 minutes are over.
- The app's key is derived from `LOGNITY_SECRET`. Change that and every app stops matching:
  use a recovery code, then turn it off and on again.

## Emails

Optional. With them, Lognity sends invitations, password links that people ask for on the login
page, and a note when a password changes or the second step is turned off. Take any mail service
that offers SMTP, and put this into `.env`:

```
SMTP_URL='smtps://name:password@smtp.example.com:465'
MAIL_FROM='Lognity <hello@example.com>'
```

Write special characters in the name or the password as in a web address: `@` is `%40`, `:` is
`%3A`, `/` is `%2F`. `smtp://` with port 587 works too, and must switch to TLS. Many clouds,
Azure too, block port 25. The most is 5 emails an hour to one person and 200 a day in all.

**Not tested:** a real mail service. The tests talk SMTP to a small stand-in.

## Google and GitHub

The buttons appear when an ID and a secret are set. You make them yourself, for free:

1. **Google**: [console.cloud.google.com/apis/credentials](https://console.cloud.google.com/apis/credentials),
   *Create credentials*, *OAuth client ID*, *Web application*. Redirect address:
   `http://localhost:8080/api/auth/with/google/callback`
2. **GitHub**: [github.com/settings/developers](https://github.com/settings/developers),
   *New OAuth App*. Callback address:
   `http://localhost:8080/api/auth/with/github/callback`

On a server, use `https://your-domain` instead of `http://localhost:8080`. It has to be the
same address as `PUBLIC_URL`.

Put them here and start Lognity again. Never put them into Git.

| Started with | File |
|---|---|
| `local/start.ps1` | `local/sign-in.env` (copy `sign-in.env.example`) |
| Docker | `.env` |

```
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=
```

## What protects this

- An account is found by the ID that Google or GitHub gives the person, **not by the email**.
  If the email has a password account already, you log in with the password first and connect
  the other one in *Settings*. Otherwise somebody could prepare an account with your email.
- Connecting asks for the password again.
- Each trip has a random `state`, tied to the browser by a cookie. It works once, for 10
  minutes. PKCE ties the code to it, and the secret never reaches the browser.
- New accounts need an email that the provider has confirmed.
- Lognity keeps no access token. It asks who you are once and forgets it.
- A password link from an admin also disconnects Google and GitHub, so an intruder is out.

**Not tested:** the real Google. Logging in with the real GitHub works on the live server, but nobody
has created an account with it there yet. The tests use a stand-in for both,
`tests/fake_sign_in.mjs`.
