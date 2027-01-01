const url = Deno.env.get("SUPABASE_URL")!;
const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
const reply = (body: object, status = 200) => Response.json(body, { headers, status });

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
    if (body.action === "list") {
      const students = [];
      for (let page = 1; ; page++) {
        const response = await fetch(endpoint + "?per_page=100&page=" + page, { headers: adminHeaders });
        if (!response.ok) return reply({}, 502);
        const { users } = await response.json();
        for (const user of users) {
          if (user.email?.endsWith("@students.english-tests.invalid") && user.app_metadata?.english_role !== "admin") {
            students.push({ name: user.app_metadata?.student_name || "이름 없음", ref: user.id.slice(0, 8), created: user.created_at });
          }
        }
        if (users.length < 100) break;
      }
      return reply({ students });
    }
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const id = typeof body.id === "string" ? body.id.trim().toLowerCase() : "";
    if (body.action !== "create" || !name || name.length > 40 || !/^[a-z0-9_-]{6,32}$/.test(id)) {
      return reply({ error: "invalid_input" }, 400);
    }
    const hex = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",
      new TextEncoder().encode("english-tests:student:" + id))), b => b.toString(16).padStart(2, "0")).join("");
    const legacy = /^[a-f0-9]{32}$/.test(id);
    const response = await fetch(endpoint, {
      method: "POST", headers: adminHeaders,
      body: JSON.stringify({
        email: (legacy ? id.slice(0, 8) : hex.slice(0, 32)) + "@students.english-tests.invalid",
        password: legacy ? id : hex.slice(32) + "Aa1!",
        email_confirm: true,
        app_metadata: { english_role: "student", student_name: name }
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
