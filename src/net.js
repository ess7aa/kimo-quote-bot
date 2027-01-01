// Short network hiccups must not stop the bot. Node gives each address only 250 ms to connect; that is too short.
import net from "node:net";
net.setDefaultAutoSelectFamilyAttemptTimeout(5000);

const CODES = ["ENETUNREACH", "EHOSTUNREACH", "ECONNREFUSED", "EAI_AGAIN", "ENOTFOUND", "UND_ERR_CONNECT_TIMEOUT"];
/** True only when no connection was ever made: nothing was sent, so trying again can never post twice. */
export function neverConnected(e) {
  const c = e?.cause ?? e, list = c?.errors?.length ? c.errors : [c];
  return list.every((x) => CODES.includes(x?.code) || (x?.code === "ETIMEDOUT" && x?.syscall === "connect"));
}
const plain = globalThis.fetch;
const WAITS = (process.env.BOT_WAITS || "2000,6000,15000").split(",").map(Number);
globalThis.fetch = async (...args) => {
  for (let i = 0; ; i++) {
    try { return await plain(...args); } catch (e) {
      if (i >= WAITS.length || !neverConnected(e)) throw e;
      console.log(`No connection, trying again (${i + 1})`);
      await new Promise((ok) => setTimeout(ok, WAITS[i]));
    }
  }
};
