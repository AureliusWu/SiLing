import {cp, mkdir, rm} from "node:fs/promises";
const target = "services/voice/src/siling_voice/web";
await rm(target, {recursive:true, force:true});
await mkdir(target, {recursive:true});
await cp("apps/desktop/dist", target, {recursive:true});
console.log("Copied frontend into voice package");
