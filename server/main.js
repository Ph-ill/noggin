import { createService } from "./service.js";
import { createApp } from "./http.js";
import { poll } from "./bot.js";
const env = process.env,
  service = createService(env);
createApp(service, env).listen(Number(env.PORT || 8080), "0.0.0.0", () =>
  console.info("Noggin is ready."),
);
// Attach Telegram listeners before the startup sweep so live cards refresh too.
poll(service, env);
service.maintain();
setInterval(() => service.maintain(), 10 * 60 * 1000).unref();
