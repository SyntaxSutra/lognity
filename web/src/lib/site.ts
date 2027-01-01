// The public website alone, without a server behind it: `npm run build:site`.
export const SHOWCASE = import.meta.env.VITE_SHOWCASE === "1";
// The dashboard that the website's "Log in" opens: another address, because it needs a server. Without one there is no link.
export const DASHBOARD = SHOWCASE ? (import.meta.env.VITE_DASHBOARD as string | undefined) : undefined;
// Where a visitor may kill a real server without an account. "" is this address itself.
export const TRY_AT = SHOWCASE ? DASHBOARD : "";
// Where the examples send their jobs: the server on which the reader gets a key.
export const API_AT = SHOWCASE ? (DASHBOARD ?? "http://localhost:8080") : window.location.origin;
export const CODE_AT = "https://github.com/SyntaxSutra/lognity";
