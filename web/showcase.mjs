// Adds what only the public website has: the film, its first picture, and the picture for
// shared links.
import { cpSync, existsSync, readFileSync } from "node:fs";
cpSync("showcase", "dist", { recursive: true });

// Nobody notices a missing share picture until a link is out in the world.
const [, picture] =
  /property="og:image" content="https:\/\/[^/"]+\/([^"]+)"/.exec(readFileSync("dist/index.html", "utf8")) ??
  [];
if (!picture || !existsSync(`dist/${picture}`)) throw new Error("the picture for shared links is missing");
