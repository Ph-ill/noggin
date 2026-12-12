import { createHmac, timingSafeEqual } from "node:crypto";
import { ensure } from "./service.js";

// Telegram signs the decoded values, including any optional signature field.
// Keep user JSON byte-for-byte intact until the MAC has been verified.
export function telegramUserId(initData, token) {
  ensure(token?.trim(), "Telegram sign-in is unavailable right now.", 503);
  const valid = (ok) =>
    ensure(ok, "Please close Noggin and open it again from the bot.", 401);
  valid(typeof initData === "string");
  const fields = new URLSearchParams(initData);
  const hash = fields.get("hash");
  valid(/^[a-f0-9]{64}$/.test(hash));
  const seen = new Set();
  for (const [key, value] of fields) {
    valid(!seen.has(key) && !/[=\r\n]/.test(key) && !/[\r\n]/.test(value));
    seen.add(key);
  }
  fields.delete("hash");
  fields.sort();
  const check = Array.from(fields, ([k, v]) => k + "=" + v).join("\n");
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  const expected = createHmac("sha256", secret).update(check).digest();
  valid(timingSafeEqual(expected, Buffer.from(hash, "hex")));

  const timestamp = fields.get("auth_date");
  const age = Math.floor(Date.now() / 1000) - Number(timestamp);
  valid(/^\d+$/.test(timestamp) && age >= -30 && age <= 3600);
  let user;
  try {
    user = JSON.parse(fields.get("user"));
  } catch {
    valid(false);
  }
  valid(Number.isSafeInteger(user?.id) && user.id > 0);
  return String(user.id);
}
