/* Lognity refund widget. Put this file on a page, then:
 *   <lognity-refund link="https://.../r/..."></lognity-refund>
 * or open it as a window: Lognity.open(link)
 * Listen for "lognity:status" to hear about progress. Your site must be in the
 * business's list of allowed sites. */
(() => {
  if (window.Lognity) return;
  const valid = (link) => {
    const url = new URL(link);
    if (!/^https?:$/.test(url.protocol) || !url.pathname.startsWith("/r/")) throw new Error("Lognity: not a refund link");
    return url;
  };
  // Shows the hosted page in `box` and passes its messages on to `target`.
  function mount(box, link, target) {
    const url = valid(link);
    url.searchParams.set("embed", "1");
    const frame = document.createElement("iframe");
    frame.src = url.href;
    frame.title = "Refund";
    frame.style.cssText = "display:block;width:100%;border:0;height:420px;color-scheme:light";
    const listen = (e) => {
      if (e.source !== frame.contentWindow || e.origin !== url.origin || e.data?.from !== "lognity") return;
      if (Number.isFinite(e.data.height)) frame.style.height = `${Math.min(2000, Math.max(0, e.data.height))}px`;
      if (typeof e.data.status === "string")
        target.dispatchEvent(new CustomEvent("lognity:status", { bubbles: true, composed: true, detail: { status: e.data.status } }));
    };
    window.addEventListener("message", listen);
    box.replaceChildren(frame);
    return () => {
      window.removeEventListener("message", listen);
      frame.remove();
    };
  }

  class RefundElement extends HTMLElement {
    static observedAttributes = ["link"];
    #stop = null;
    connectedCallback() {
      this.style.display = "block";
      this.#show();
    }
    disconnectedCallback() {
      this.#stop?.();
      this.#stop = null;
    }
    attributeChangedCallback() {
      if (this.isConnected) this.#show();
    }
    #show() {
      this.#stop?.();
      const link = this.getAttribute("link");
      this.#stop = link ? mount(this, link, this) : null;
    }
  }
  customElements.define("lognity-refund", RefundElement);

  window.Lognity = {
    open(link) {
      const dialog = document.createElement("dialog");
      dialog.style.cssText = "width:min(440px,calc(100vw - 24px));padding:0;border:0;border-radius:10px;overflow:hidden;background:#fff";
      const box = document.createElement("div");
      const close = document.createElement("button");
      close.type = "button";
      close.textContent = "Close";
      close.style.cssText = "display:block;margin:0 auto 14px;padding:8px 18px;border:0;background:none;font:500 14px system-ui;cursor:pointer;color:#414e46";
      close.onclick = () => dialog.close();
      dialog.append(box, close);
      document.body.append(dialog);
      const stop = mount(box, link, document);
      dialog.addEventListener("close", () => {
        stop();
        dialog.remove();
      });
      dialog.showModal();
      return dialog;
    },
  };
})();
