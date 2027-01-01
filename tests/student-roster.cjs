// Node 24. Exercise the Edge Function against an in-memory Auth API.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { stripTypeScriptTypes } = require("node:module");
const credentials = require("../english-student-id.js");
const source = fs.readFileSync(require.resolve("../supabase/functions/english-students/index.ts"), "utf8");
const userId = crypto.randomUUID();
let handler, user;
vm.runInNewContext(stripTypeScriptTypes(source), {
  Deno: { env: { get: () => "mock" }, serve: fn => { handler = fn; } },
  crypto, TextEncoder, TextDecoder, Response, atob, btoa,
  async fetch(url, options) {
    if (url.endsWith("/user")) {
      return Response.json({ app_metadata: { english_role: options.headers.authorization.split(" ")[1] } });
    }
    if (url.includes("?per_page=")) return Response.json({ users: [user] });
    if (options.method === "POST") user = { id: userId, ...JSON.parse(options.body) };
    else {
      assert.ok(url.endsWith("/users/" + userId));
      if (options.method === "PUT") {
        const patch = JSON.parse(options.body);
        Object.assign(user, patch, { app_metadata: { ...user.app_metadata, ...patch.app_metadata } });
      }
    }
    return Response.json(user);
  }
});
const call = (body, role = "admin") => handler(new Request("https://example.invalid", {
  method: "POST", headers: { Authorization: "Bearer " + role }, body: JSON.stringify(body)
}));
async function listId() {
  const response = await call({ action: "list" });
  return (await response.json()).students[0].loginId;
}
(async () => {
  const change = { action: "reissue", userId, confirmRef: userId.slice(0, 8), id: "new-1234" };
  assert.equal((await call({ action: "list" }, "student")).status, 403);
  assert.equal((await call(change, "student")).status, 403);
  assert.equal((await call({ action: "create", name: "학생", id: "Test-123" })).status, 200);
  assert.equal(await listId(), "test-123");
  assert.ok(!JSON.stringify(user.app_metadata).includes("test-123"));
  const level = { action: "listening", userId, level: "Normal" };
  assert.equal(user.app_metadata.english_listening, "Basic");
  assert.equal((await call(level, "student")).status, 403);
  assert.equal((await call({ ...level, level: "invalid" })).status, 400);
  assert.equal((await call(level)).status, 200);
  assert.equal((await (await call({action:"list"})).json()).students[0].level, "Normal");
  assert.equal(await listId(), "test-123");
  delete user.app_metadata.roster_id_v1;
  assert.equal(await listId(), null);
  assert.equal((await call({ ...change, confirmRef: "wrong" })).status, 400);
  assert.equal((await call(change)).status, 200);
  assert.equal(await listId(), change.id);
  assert.equal(user.id, userId);
  assert.equal(user.app_metadata.english_listening, "Normal");
  assert.equal(user.app_metadata.student_name, "학생");
  const login = await credentials(change.id);
  assert.equal(user.email, login.email);
  assert.equal(user.password, login.password);
  user.app_metadata.english_role = "admin";
  assert.equal((await call(change)).status, 403);
  assert.equal((await call(level)).status, 403);
  console.log("PASS student listening levels, admin roster, encrypted ID, legacy reissue, login compatibility and access checks");
})();
