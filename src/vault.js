// This repository is public: the ready designs and the memory of the bot are kept sealed.
// Anyone can seal with the public key (data/library.pub); only the bot, which has the Telegram token, can open.
import crypto from "node:crypto";
import zlib from "node:zlib";

const sha = (...b) => { const h = crypto.createHash("sha256"); b.forEach((x) => h.update(x)); return h.digest(); };
const PRIV = Buffer.from("302e020100300506032b656e04220420", "hex"), PUB = Buffer.from("302a300506032b656e032100", "hex");
const pubKey = (raw) => crypto.createPublicKey({ key: Buffer.concat([PUB, raw]), format: "der", type: "spki" });
const rawPub = (key) => crypto.createPublicKey(key).export({ format: "der", type: "spki" }).subarray(-32);
const privKey = (token) => crypto.createPrivateKey({ key: Buffer.concat([PRIV, sha(`kimo-library:${token}`)]), format: "der", type: "pkcs8" });

export const publicKey = (token) => rawPub(privKey(token)).toString("base64");
export function seal(pub64, data) {
  const pub = Buffer.from(pub64, "base64"), one = crypto.generateKeyPairSync("x25519"), eph = rawPub(one.privateKey), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", sha(crypto.diffieHellman({ privateKey: one.privateKey, publicKey: pubKey(pub) }), eph, pub), iv);
  const body = Buffer.concat([c.update(zlib.gzipSync(JSON.stringify(data))), c.final()]);
  return Buffer.concat([eph, iv, c.getAuthTag(), body]);
}
export function open(token, buf) {
  const key = privKey(token), eph = buf.subarray(0, 32);
  const d = crypto.createDecipheriv("aes-256-gcm", sha(crypto.diffieHellman({ privateKey: key, publicKey: pubKey(eph) }), eph, rawPub(key)), buf.subarray(32, 44));
  d.setAuthTag(buf.subarray(44, 60));
  return JSON.parse(zlib.gunzipSync(Buffer.concat([d.update(buf.subarray(60)), d.final()])));
}
