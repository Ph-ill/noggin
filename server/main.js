import { createService } from "./service.js";
import { createApp } from "./http.js";
import { poll } from "./bot.js";
const env = process.env,
  service = createService(env);
service.cleanup();
setInterval(() => service.cleanup(), 10 * 60 * 1000).unref();
createApp(service, env).listen(Number(env.PORT || 8080), "0.0.0.0", () =>
  console.info("Noggin is ready."),
);
poll(service, env);
