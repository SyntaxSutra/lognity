# Accounts, and logging in with Google or GitHub

## Who can create an account

| Where | Without any setting |
|---|---|
| Your own computer, demo mode | Anybody who opens the page. They get a business of their own and see nothing of yours. |
| A server | Only people with an invitation from an admin |

`LOGNITY_SIGNUP=1` opens a server for everybody, `0` closes it. Lognity refuses to start with
an open sign-up **and** demo mode on a public address, because everybody in demo mode can stop
the engine. The first account always owns the server.

Lognity sends no emails, so it does not check that a password account's email is real.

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

**Not tested:** the real Google and GitHub. The tests use a stand-in for both,
`tools/fake_sign_in.mjs`.
