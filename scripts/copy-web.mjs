import {cp, rm} from "node:fs/promises";

const source = new URL("../apps/desktop/dist", import.meta.url);
const target = new URL("../services/voice/src/siling_voice/web", import.meta.url);
await rm(target, {recursive: true, force: true});
await cp(source, target, {recursive: true});
console.log("Copied frontend into voice package");
