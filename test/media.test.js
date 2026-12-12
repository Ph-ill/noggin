import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createService } from "../server/service.js";

const photo = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
const tenMinutes = 600_000;

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "noggin-media-"));
  const env = { DATA_DIR: dir, ADMIN_TELEGRAM_IDS: "1,2" };
  let service = createService(env);
  t.after(() => {
    service.close();
    rmSync(dir, { recursive: true });
  });
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const log = t.mock.method(console, "info", () => {});
  return {
    dir,
    upload: (name) => join(dir, "uploads", name),
    service,
    log,
    restart() {
      service.close();
      service = createService(env);
      service.cleanup();
      return service;
    },
  };
}

test("a live delete undo protects the photo and restores a readable attachment", async (t) => {
  const { service, upload, log } = setup(t);
  const owner = service.scoped(1);
  const { item } = await owner.capture({}, photo);
  const { undo } = owner.remove(item.id);
  assert.throws(() => owner.attachment(item.id), { status: 404 });
  assert.throws(() => service.scoped(2).undo(undo), { status: 404 });
  t.mock.timers.tick(tenMinutes - 1);
  service.cleanup();
  assert.deepEqual(readFileSync(upload(item.file.id)), photo);
  owner.undo(undo);
  t.mock.timers.tick(tenMinutes);
  service.cleanup();
  assert.deepEqual(owner.attachment(item.id).buffer, photo);
  assert.equal(log.mock.callCount(), 0);
});

test("deleted audio is removed at undo expiry without waiting for a sweep", async (t) => {
  const { service, upload } = setup(t);
  const owner = service.scoped(1);
  const wav = Buffer.alloc(400);
  wav.write("RIFF");
  wav.write("WAVEfmt ", 8);
  const { item } = await owner.capture({}, wav);
  const { undo } = owner.remove(item.id);
  t.mock.timers.tick(tenMinutes - 1);
  assert.ok(existsSync(upload(item.file.id)));
  t.mock.timers.tick(1);
  assert.equal(existsSync(upload(item.file.id)), false);
  assert.throws(() => owner.undo(undo), { status: 404 });
});

test("undoing a capture immediately removes its unreferenced file", async (t) => {
  const { service, upload } = setup(t);
  const owner = service.scoped(1);
  const { item, undo } = await owner.capture({}, photo);
  owner.undo(undo);
  assert.equal(existsSync(upload(item.file.id)), false);
});

test("an incomplete reference scan defers deletion without breaking Undo", async (t) => {
  const { service, dir, upload } = setup(t);
  const owner = service.scoped(1);
  const { item, undo } = await owner.capture({}, photo);
  const db = new DatabaseSync(join(dir, "noggin.sqlite"));
  try {
    db.exec("INSERT INTO items VALUES('broken','2','{')");
    owner.undo(undo);
    assert.throws(() => owner.get(item.id), { status: 404 });
    assert.ok(existsSync(upload(item.file.id)));
    db.exec("DELETE FROM items WHERE id='broken'");
  } finally {
    db.close();
  }
  service.cleanup();
  assert.equal(existsSync(upload(item.file.id)), false);
});

test("startup drops undos that expired while offline before checking references", async (t) => {
  const { service, upload, restart } = setup(t);
  const owner = service.scoped(1);
  const { item } = await owner.capture({}, photo);
  const { undo } = owner.remove(item.id);
  // Advance wall time without firing the running process's timer.
  t.mock.timers.setTime(Date.now() + tenMinutes);
  const restarted = restart();
  assert.equal(existsSync(upload(item.file.id)), false);
  assert.throws(() => restarted.scoped(1).undo(undo), { status: 404 });
});

test("another owner's item and then their live undo keep shared media across restart", async (t) => {
  const { service, dir, upload, restart } = setup(t);
  const first = service.scoped(1);
  const second = service.scoped(2);
  const { item } = await first.capture({}, photo);
  const other = await second.capture({ body: "Second copy" });
  // Captures normally get distinct ids. Simulate two documents sharing a file.
  const db = new DatabaseSync(join(dir, "noggin.sqlite"));
  db.prepare(
    "UPDATE items SET doc=json_set(doc,'$.file',json(?)) WHERE id=?",
  ).run(JSON.stringify(item.file), other.item.id);
  db.close();

  first.remove(item.id);
  service.cleanup();
  assert.deepEqual(second.attachment(other.item.id).buffer, photo);
  t.mock.timers.tick(1000);
  second.remove(other.item.id);
  restart();
  t.mock.timers.tick(tenMinutes - 1000);
  assert.ok(existsSync(upload(item.file.id)));
  t.mock.timers.tick(1000);
  assert.equal(existsSync(upload(item.file.id)), false);
});

test("sweep only removes regular media files and logs only the count", async (t) => {
  const { service, dir, upload, log } = setup(t);
  const orphan = "abcDE_123-45";
  await service.scoped(1).capture({ body: "A mention of " + orphan });
  writeFileSync(upload(orphan), photo);
  writeFileSync(upload("other-file12"), photo);
  const outside = join(dir, "outside-file");
  writeFileSync(outside, photo);
  symlinkSync(outside, upload("symlink-name"));
  mkdirSync(upload("subdirectory"));
  const nested = join(upload("subdirectory"), orphan);
  writeFileSync(nested, photo);
  const odd = ["short", "too-long-name", "odd.name-123", "noggin.sqlite"];
  for (const name of odd) writeFileSync(upload(name), photo);
  const database = ["", "-shm", "-wal"].map((ext) =>
    join(dir, "noggin.sqlite" + ext),
  );
  linkSync(database[0], upload("linked-db-01"));
  const inodes = database.map((path) => lstatSync(path).ino);

  service.cleanup();
  service.cleanup();
  assert.equal(existsSync(upload(orphan)), false);
  assert.equal(existsSync(upload("other-file12")), false);
  assert.ok(lstatSync(upload("symlink-name")).isSymbolicLink());
  assert.equal(lstatSync(upload("linked-db-01")).ino, inodes[0]);
  for (const path of [outside, nested, ...odd.map(upload)])
    assert.deepEqual(readFileSync(path), photo);
  assert.deepEqual(
    database.map((path) => lstatSync(path).ino),
    inodes,
  );
  assert.deepEqual(
    log.mock.calls.map((call) => call.arguments),
    [["Media cleanup: removed 2 orphan file(s)"]],
  );
});

test("sweep refuses a symlink in place of the uploads directory", (t) => {
  const { service, dir } = setup(t);
  const uploads = join(dir, "uploads");
  const outside = join(dir, "outside-file");
  writeFileSync(outside, photo);
  renameSync(uploads, join(dir, "original"));
  symlinkSync(dir, uploads, "dir");
  service.cleanup();
  assert.deepEqual(readFileSync(outside), photo);
  assert.ok(lstatSync(uploads).isSymbolicLink());
});
