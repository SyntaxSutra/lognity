// Stands in for Google and GitHub in tests. It believes whatever it is told, so it only
// listens on this computer, and the API refuses to use it on a public site.
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

export function fakeSignIn() {
  const codes = new Map();
  const tokens = new Map();
  const fake = {
    clients: { google: "google-secret", github: "github-secret" },
    // What the "person" at the provider is. Tests change it. null: they press Cancel.
    person: { id: "1001", email: "someone@example.com", verified: true },
    server: createServer(async (req, res) => {
      const url = new URL(req.url, "http://x");
      const [, who, ...rest] = url.pathname.split("/");
      const path = rest.join("/");
      const send = (status, body) =>
        res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      if (req.method === "PUT" && who === "person") {
        let body = "";
        for await (const part of req) body += part;
        fake.person = JSON.parse(body);
        return send(200, {});
      }
      if (path === "authorize") {
        const q = Object.fromEntries(url.searchParams);
        const back = new URL(q.redirect_uri);
        if (!fake.person) back.searchParams.set("error", "access_denied");
        else {
          const code = randomBytes(8).toString("hex");
          codes.set(code, { ...q, who, person: fake.person });
          back.searchParams.set("code", code);
        }
        back.searchParams.set("state", q.state);
        return res.writeHead(302, { location: back.toString() }).end();
      }
      if (path === "token" && req.method === "POST") {
        let body = "";
        for await (const part of req) body += part;
        const q = Object.fromEntries(new URLSearchParams(body));
        const made = codes.get(q.code);
        codes.delete(q.code);
        const right =
          made &&
          made.who === who &&
          q.client_secret === fake.clients[who] &&
          q.redirect_uri === made.redirect_uri &&
          q.client_id === made.client_id &&
          createHash("sha256")
            .update(q.code_verifier ?? "")
            .digest("base64url") === made.code_challenge;
        if (!right)
          return who === "github"
            ? send(200, { error: "bad_verification_code" })
            : send(400, { error: "invalid_grant" });
        const access_token = randomBytes(8).toString("hex");
        tokens.set(access_token, made.person);
        return send(200, { access_token, token_type: "bearer" });
      }
      const me = tokens.get((req.headers.authorization ?? "").replace("Bearer ", ""));
      if (!me) return send(401, {});
      if (path === "userinfo") return send(200, { sub: me.id, email: me.email, email_verified: me.verified });
      if (path === "user") return send(200, { id: Number(me.id), login: "someone" });
      if (path === "user/emails")
        return send(200, [
          { email: "old@example.com", primary: false, verified: true },
          { email: me.email, primary: true, verified: me.verified },
        ]);
      send(404, {});
    }),
  };
  return fake;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.argv[2] ?? 7199);
  fakeSignIn().server.listen(port, "127.0.0.1", () =>
    console.log(`fake sign-in on http://127.0.0.1:${port}`),
  );
}
