export const Logo = ({ light = false }: { light?: boolean }) => (
  <span
    className={`display flex items-center gap-2.5 text-[1.35rem] font-semibold tracking-[-0.01em] ${light ? "text-birch" : "text-ink"}`}
  >
    <img src="/favicon.svg" alt="" className={`size-8 rounded-full ${light ? "ring-1 ring-birch/40" : ""}`} />{" "}
    <span className="name">Lognity</span>
  </span>
);
