import { createHmac } from "node:crypto";

// Intentionally out of order, with optional fields and reserved characters.
export function signedLaunch(token, id, date = Math.floor(Date.now() / 1000)) {
  const user = JSON.stringify({ id, first_name: "A + B & C=🌱" });
  const check = [
    "auth_date=" + date,
    "query_id=demo+/=",
    "signature=example",
    "user=" + user,
  ].join("\n");
  const key = createHmac("sha256", "WebAppData").update(token).digest();
  const hash = createHmac("sha256", key).update(check).digest("hex");
  return new URLSearchParams({
    user,
    hash,
    query_id: "demo+/=",
    auth_date: date,
    signature: "example",
  }).toString();
}
