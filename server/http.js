import express from "express";
import multer from "multer";
import { ZodError } from "zod";
import { ensure } from "./service.js";
export function createApp(service, env) {
  const app = express();
  const base = new URL(
    env.PUBLIC_BASE_URL || "http://localhost:" + (env.PORT || 8080),
  );
  const upload = multer({
    limits: {
      files: 1,
      fileSize: 20 * 1024 * 1024,
      fieldSize: 100000,
      fields: 10,
    },
  }).single("file");
  const cookie = {
    sameSite: "lax",
    httpOnly: true,
    secure: base.protocol === "https:",
    path: "/",
  };
  const session = (res, id) =>
    res.cookie("noggin", service.issue(id), { ...cookie, maxAge: 2592000000 });
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
      "Content-Security-Policy":
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    });
    next();
  });
  app.get("/healthz", (_, res) => res.json({ ok: true }));
  app.get("/auth/magic", (req, res) => {
    try {
      const u = service.authenticate(req.query.token, true);
      session(res, u.id);
      res.redirect("/?welcome=1");
    } catch {
      res.redirect("/?expired=1");
    }
  });
  app.use(express.json({ limit: "128kb" }));
  app.use("/api/v1", (req, res, next) => {
    if (req.method !== "GET" && req.headers.origin)
      ensure(
        req.headers.origin === base.origin ||
          (!cookie.secure &&
            req.headers.origin === "http://" + req.headers.host),
        "Please use the app address.",
        403,
      );
    next();
  });
  if (env.DEV_LOGIN === "1")
    app.post("/api/v1/dev/login", (req, res) => {
      const name = String(req.body?.name || "Demo");
      ensure(/^[\w -]{1,40}$/.test(name));
      service.check(name);
      const u = service.register("dev-" + name, name, true);
      session(res, u.id);
      res.json(u);
    });
  const api = express.Router();
  app.use("/api/v1", api);
  api.post("/session", (req, res) => {
    const u = service.authenticate(req.body?.token, true);
    res.json({ token: service.issue(u.id), user: u });
  });
  api.use((req, res, next) => {
    const token =
      req.get("authorization")?.replace(/^Bearer /, "") ||
      req.headers.cookie?.match(/(?:^|;\s*)noggin=([^;]+)/)?.[1];
    const user = service.authenticate(token);
    req.scope = service.scoped(user.id);
    req.token = token;
    next();
  });
  api.get("/me", (req, res) => res.json(req.scope.me()));
  api.patch("/me", (req, res) => res.json(req.scope.settings(req.body)));
  api.delete("/session", (req, res) => {
    service.logout(req.token);
    res.clearCookie("noggin", cookie).json({ ok: true });
  });
  api.get("/events", (req, res) => {
    const id = req.scope.me().id;
    res.set({
      "Content-Type": "text/event-stream",
      "X-Accel-Buffering": "no",
      Connection: "keep-alive",
    });
    res.write(": ready\n\n");
    function emit(who) {
      if (id !== who) return;
      try {
        service.authenticate(req.token);
        res.write("data: changed\n\n");
      } catch {
        res.end();
      }
    }
    const timer = setInterval(() => res.write(": ping\n\n"), 20000);
    service.events.on("change", emit);
    res.on("close", () => {
      clearInterval(timer);
      service.events.off("change", emit);
    });
  });
  api.get("/items", async (req, res) => {
    const { q = "", kind } = req.query;
    ensure(typeof q === "string");
    res.json(await req.scope.items(q, kind));
  });
  api.post("/items", upload, async (req, res) =>
    res
      .status(201)
      .json(await req.scope.capture(req.body || {}, req.file?.buffer)),
  );
  api.get("/items/:id", (req, res) => res.json(req.scope.get(req.params.id)));
  api.patch("/items/:id", async (req, res) =>
    res.json(await req.scope.patch(req.params.id, req.body)),
  );
  api.delete("/items/:id", (req, res) =>
    res.json(req.scope.remove(req.params.id)),
  );
  api.get("/items/:id/attachment", (req, res) => {
    const { buffer, mime } = req.scope.attachment(req.params.id);
    res.type(mime);
    res.set("Accept-Ranges", "bytes");
    if (req.headers.range) {
      const ranges = req.range(buffer.length);
      if (!Array.isArray(ranges) || ranges.type !== "bytes")
        return res
          .status(416)
          .set("Content-Range", "bytes */" + buffer.length)
          .end();
      const [{ start, end }] = ranges;
      return res
        .status(206)
        .set("Content-Range", `bytes ${start}-${end}/${buffer.length}`)
        .send(buffer.subarray(start, end + 1));
    }
    res.send(buffer);
  });
  api.get("/lists/:kind", (req, res) =>
    res.json(req.scope.list(req.params.kind)),
  );
  api.post("/lists/:kind/clear", (req, res) =>
    res.json(req.scope.clear(req.params.kind)),
  );
  api.post("/choose", async (req, res) => res.json(await req.scope.choose()));
  api.post("/undo/:id", (req, res) => res.json(req.scope.undo(req.params.id)));
  api.use((req, res) => res.status(404).json({ error: "Unknown endpoint." }));
  app.use(express.static("web-static"));
  app.use((err, req, res, next) => {
    if (res.headersSent) return res.end();
    const invalid =
      err instanceof ZodError ||
      err instanceof multer.MulterError ||
      err.status === 400;
    res
      .status(err.public ? err.status : invalid ? 400 : 500)
      .json({
        error: err.public
          ? err.message
          : invalid
            ? "Please check the text or file and try again."
            : "Something went wrong. Try again in a moment.",
      });
  });
  return app;
}
