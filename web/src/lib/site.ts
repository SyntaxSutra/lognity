// The public website alone, without a server behind it: `npm run build:site`.
export const SHOWCASE = import.meta.env.VITE_SHOWCASE === "1";
// Where the examples send their jobs. The website alone has no API to offer.
export const API_AT = SHOWCASE ? "http://localhost:8080" : window.location.origin;
