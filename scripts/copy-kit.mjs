// The dashboard uses the kit's CSS and fonts. Wrangler runs this before `dev` and `deploy`.
import { cp, rm } from "node:fs/promises";

const from = new URL("../node_modules/@toyonix/web-kit/dist/css/", import.meta.url);
const to = new URL("../public/kit/", import.meta.url);
await rm(to, { recursive: true, force: true });
await cp(from, to, { recursive: true });
