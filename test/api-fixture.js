import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { createService } from "../server/service.js";
import { createApp } from "../server/http.js";

export async function setup(t, extra = {}, options) {
  const env = {
    DATA_DIR: mkdtempSync(tmpdir() + "/noggin"),
    ADMIN_TELEGRAM_IDS: "1,2",
    ...extra,
  };
  const service = createService(env, options);
  const app = createApp(service, env);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
    service.close();
    rmSync(env.DATA_DIR, { recursive: true });
  });
  const tokens = { 1: service.issue(1), 2: service.issue(2) };
  const base = "http://127.0.0.1:" + server.address().port;
  async function api(
    user,
    path,
    method = "GET",
    body,
    status = 200,
    headers = {},
  ) {
    const form = body instanceof FormData;
    const response = await fetch(base + "/api/v1" + path, {
      method,
      headers: {
        Authorization: "Bearer " + tokens[user],
        ...headers,
        ...(!form && { "Content-Type": "application/json" }),
      },
      body: form ? body : JSON.stringify(body),
    });
    assert.equal(response.status, status, method + " " + path);
    return response.headers.get("content-type")?.includes("json")
      ? response.json()
      : Buffer.from(await response.arrayBuffer());
  }
  return { api, service, base, env, app };
}
