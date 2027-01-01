const url = Deno.env.get("SUPABASE_URL")!;
const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
const reply = (body: object, status = 200) => Response.json(body, { headers, status });
const encoder = new TextEncoder();
const listeningLevels = ["Basic", "Normal", "Hard"];
// Auth puts app_metadata in student tokens. Only store authenticated ciphertext there.
async function rosterKey() {
  const material = await crypto.subtle.importKey("raw", encoder.encode(key), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({
    name: "HKDF", hash: "SHA-256", salt: encoder.encode(url), info: encoder.encode("english-students/roster/v1")
  }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

async function sealId(id: string, email: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(email) },
    await rosterKey(), encoder.encode(id));
  return btoa(String.fromCharCode(...iv, ...new Uint8Array(encrypted)));
}

async function readId(value: unknown, email: string) {
  if (typeof value !== "string") return null;
  try {
    const bytes = Uint8Array.from(atob(value), c => c.charCodeAt(0));
    const plain = await crypto.subtle.decrypt({
      name: "AES-GCM", iv: bytes.slice(0, 12), additionalData: encoder.encode(email)
    }, await rosterKey(), bytes.slice(12));
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

async function credentials(id: string) {
  const hex = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",
    encoder.encode("english-tests:student:" + id))), b => b.toString(16).padStart(2, "0")).join("");
  const legacy = /^[a-f0-9]{32}$/.test(id);
  const email = (legacy ? id.slice(0, 8) : hex.slice(0, 32)) + "@students.english-tests.invalid";
  return { email, password: legacy ? id : hex.slice(32) + "Aa1!", email_confirm: true };
}

Deno.serve(async request => {
  if (request.method === "OPTIONS") return new Response(null, { headers });
  if (request.method !== "POST") return reply({}, 405);
  try {
    // Validate the caller with Auth before using service privileges.
    const authorization = request.headers.get("Authorization") || "";
    if (!authorization.startsWith("Bearer ")) return reply({}, 401);
    const auth = await fetch(url + "/auth/v1/user", { headers: { apikey: key, authorization } });
    if (!auth.ok) return reply({}, 401);
    if ((await auth.json()).app_metadata?.english_role !== "admin") return reply({}, 403);
    const body = await request.json();
    const endpoint = url + "/auth/v1/admin/users";
    const adminHeaders = { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" };
    const id = typeof body.id === "string" ? body.id.trim().toLowerCase() : "";
    if (["delete", "reissue", "listening"].includes(body.action)) {
      const uid = body.userId;
      if (typeof uid !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(uid)
          || (body.action !== "listening" && body.confirmRef !== uid.slice(0, 8))) return reply({}, 400);
      const target = endpoint + "/" + uid;
      const lookup = await fetch(target, { headers: adminHeaders });
      if (!lookup.ok) return reply({}, lookup.status === 404 ? 404 : 502);
      const student = await lookup.json();
      if (student.id !== uid || !student.email?.endsWith("@students.english-tests.invalid")
          || student.app_metadata?.english_role !== "student") return reply({}, 403);
      if (body.action === "listening") {
        if (!listeningLevels.includes(body.level)) return reply({}, 400);
        const updated = await fetch(target, {
          method: "PUT", headers: adminHeaders,
          body: JSON.stringify({ app_metadata: { english_listening: body.level } })
        });
        if (!updated.ok || (await updated.json()).app_metadata?.english_listening !== body.level) {
          return reply({}, 502);
        }
        return reply({ level: body.level });
      }
      if (body.action === "reissue") {
        if (!/^[a-z0-9_-]{6,32}$/.test(id)) return reply({}, 400);
        const login = await credentials(id);
        const result = await fetch(target, {
          method: "PUT", headers: adminHeaders,
          body: JSON.stringify({ ...login, app_metadata: {
            roster_id_v1: await sealId(id, login.email)
          } })
        });
        if (!result.ok) {
          const error = await result.json();
          return reply({}, ["email_exists", "user_already_exists"].includes(error.error_code) ? 409 : 502);
        }
        return reply({ reissued: true });
      }
      // Foreign keys cascade from Auth users to attempts and then word reviews.
      const result = await fetch(target, {
        method: "DELETE", headers: adminHeaders, body: JSON.stringify({ should_soft_delete: false })
      });
      return result.ok ? reply({ deleted: true }) : reply({}, 502);
    }
    if (body.action === "list") {
      const students = [];
      for (let page = 1; ; page++) {
        const response = await fetch(endpoint + "?per_page=100&page=" + page, { headers: adminHeaders });
        if (!response.ok) return reply({}, 502);
        const { users } = await response.json();
        for (const user of users) {
          if (user.email?.endsWith("@students.english-tests.invalid") && user.app_metadata?.english_role !== "admin") {
            students.push({ name: user.app_metadata?.student_name || "이름 없음", ref: user.id.slice(0, 8),
              loginId: await readId(user.app_metadata?.roster_id_v1, user.email),
              level: listeningLevels.includes(user.app_metadata?.english_listening) ? user.app_metadata.english_listening : "Basic",
              userId: user.app_metadata?.english_role === "student" ? user.id : null, created: user.created_at });
          }
        }
        if (users.length < 100) break;
      }
      return reply({ students });
    }
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const level = body.level ?? "Basic";
    if (body.action !== "create" || !listeningLevels.includes(level) || !name || name.length > 40 || !/^[a-z0-9_-]{6,32}$/.test(id)) {
      return reply({ error: "invalid_input" }, 400);
    }
    const login = await credentials(id);
    const response = await fetch(endpoint, {
      method: "POST", headers: adminHeaders,
      body: JSON.stringify({
        ...login,
        app_metadata: { english_role: "student", student_name: name, english_listening: level, roster_id_v1: await sealId(id, login.email) }
      })
    });
    if (!response.ok) {
      const error = await response.json();
      if (["email_exists", "user_already_exists"].includes(error.error_code)) return reply({ error: "duplicate" }, 409);
      return reply({ error: "creation_failed" }, 502);
    }
    return reply({ created: true });
  } catch {
    return reply({ error: "request_failed" }, 500);
  }
});
