// Adds what only the public website has: the film and its first picture.
import { cpSync } from "node:fs";
cpSync("showcase", "dist", { recursive: true });
