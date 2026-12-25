// A tiny shop that uses Lognity in all three ways: a call from its server, the
// widget on its page, and signed webhooks. No dependencies. See README.md.
import { createServer } from "node:http";
import { Lognity, readWebhook } from "../../web/public/sdk/lognity.mjs";

const { LOGNITY_KEY, LOGNITY_WEBHOOK_SECRET, LOGNITY_URL = "http://localhost:8080", PORT = "4000" } = process.env;
if (!LOGNITY_KEY || !LOGNITY_WEBHOOK_SECRET) {
  console.error("Set LOGNITY_KEY and LOGNITY_WEBHOOK_SECRET. README.md says where to find them.");
  process.exit(1);
}
const lognity = new Lognity({ apiKey: LOGNITY_KEY, baseUrl: LOGNITY_URL });

// A real shop keeps these in its database.
const orders = new Map(
  [["1042", "Stovetop kettle", 129900], ["1043", "Two enamel mugs", 64000], ["1044", "Tea towel", 34900]].map(([id, item, cents]) => [
    id, { id, item, cents, refund: "none", sequence: 0, link: null },
  ]),
);
const seen = new Set(); // webhook messages that were handled already

const readBody = async (req) => {
  const parts = [];
  for await (const p of req) parts.push(p);
  return Buffer.concat(parts);
};
const json = (res, status, body) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
const money = (order) => ({ order_id: `SHOP-${order.id}`, amount_cents: order.cents, currency: "INR", order_total_cents: order.cents });

createServer(async (req, res) => {
  try {
    const [, area, id, action] = new URL(req.url, "http://shop").pathname.split("/");
    if (req.method === "GET" && !area) return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page);
    if (req.method === "GET" && area === "orders") return json(res, 200, [...orders.values()]);

    if (req.method === "POST" && area === "orders") {
      const order = orders.get(id);
      if (!order) return json(res, 404, { error: "no such order" });
      if (action === "refund") {
        // The key comes from the order, so pressing twice or restarting the
        // shop can never make a second refund.
        const refund = await lognity.refund({ key: `shop-order-${order.id}`, note: "Refunded by the shop", ...money(order) });
        if (order.refund === "none") order.refund = refund.status;
        return json(res, 200, order);
      }
      if (action === "link") {
        order.link ??= (await lognity.createLink(money(order))).url;
        return json(res, 200, order);
      }
    }

    if (req.method === "POST" && area === "lognity") {
      let event;
      try {
        event = readWebhook(await readBody(req), req.headers["lognity-signature"], LOGNITY_WEBHOOK_SECRET);
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
      console.log("webhook", event.type, event.data.job?.order_id ?? "");
      const order = orders.get(event.data.job?.order_id.replace("SHOP-", ""));
      if (order && !seen.has(event.id) && event.sequence > order.sequence) {
        order.refund = event.data.job.status;
        order.sequence = event.sequence; // an older message that comes late must not win
      }
      seen.add(event.id);
      return json(res, 200, {});
    }
    json(res, 404, { error: "not found" });
  } catch (err) {
    json(res, err.status || 502, { error: err.message });
  }
}).listen(Number(PORT), "127.0.0.1", () => console.log(`The shop is open on http://localhost:${PORT}`));

const page = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Kettle &amp; Co</title><script src="${new URL("/embed.js", LOGNITY_URL)}" defer></script>
<style>
body{font:16px/1.5 Georgia,serif;margin:0;color:#2b1d18;background:#fbf7f2}main{max-width:680px;margin:0 auto;padding:48px 20px}
h1{font-size:40px;margin:0;color:#b4432f}li{display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:18px 0;border-top:1px solid #e4d8cc}
ul{list-style:none;padding:0;margin:32px 0}li div{flex:1 1 220px}small{color:#6f5a50}button{font:inherit;font-size:14px;padding:8px 14px;border:1px solid #b4432f;background:none;color:#b4432f;border-radius:4px;cursor:pointer}
button:disabled{opacity:.4;cursor:default}b.s{font-size:14px}
</style><main><h1>Kettle &amp; Co</h1><p>Orders. This page belongs to the shop; Lognity only does the refunds.</p><ul id="list"></ul><p id="error" role="alert"></p></main>
<script>
const names={none:"",waiting:"Refund on its way",processing:"Refund on its way",done:"Refunded",needs_attention:"We are looking into it",cancelled:"Refund cancelled"};
const act=async(id,what)=>{const r=await fetch("/orders/"+id+"/"+what,{method:"POST"});const o=await r.json();document.getElementById("error").textContent=r.ok?"":o.error;if(what==="link"&&r.ok)Lognity.open(o.link);draw()};
let last="";
async function draw(){const text=await(await fetch("/orders")).text();if(text===last)return;last=text;const list=document.getElementById("list");list.replaceChildren(...JSON.parse(text).map(o=>{const li=document.createElement("li");const d=document.createElement("div");d.append(o.item,document.createElement("br"));const s=document.createElement("small");s.textContent="Order "+o.id+", \\u20b9"+(o.cents/100).toFixed(2);d.append(s);const st=document.createElement("b");st.className="s";st.textContent=names[o.refund];const a=document.createElement("button");a.textContent="Refund now";a.onclick=()=>act(o.id,"refund");const c=document.createElement("button");c.textContent="Customer asks for it";c.onclick=()=>act(o.id,"link");a.disabled=c.disabled=o.refund!=="none";li.append(d,st,a,c);return li}))}
draw();setInterval(draw,1000);
</script></html>`;
