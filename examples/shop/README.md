# Example shop

A small web shop that sends its refunds through Lognity. One file, no dependencies.

1. In the Lognity dashboard, open **Connect** and make a key.
2. On the same page, add the address `http://localhost:4000/lognity`. Lognity accepts local
   addresses only when it runs with `LOGNITY_LOCAL_WEBHOOKS=1`. If Lognity runs in
   Docker, write `http://host.docker.internal:4000/lognity`: inside a container, `localhost`
   is the container itself. Copy the signing secret.
3. Under **Name, limits and more**, *Sites that may show the widget*, enter `http://localhost:4000` and save.
4. Start the shop:

```bash
LOGNITY_KEY=lgn_... LOGNITY_WEBHOOK_SECRET=whsec_... node server.mjs
```

Open <http://localhost:4000>. *Refund now* is the shop's own call. *Customer asks for it*
opens the widget. Try both on one order: only one refund is paid, because the shop says
what the order cost.
