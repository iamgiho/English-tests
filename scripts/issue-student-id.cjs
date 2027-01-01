const { randomBytes } = require("node:crypto");
const englishStudentCredentials = require("../english-student-id.js");

async function createAccount() {
  const projectUrl = "https://sfgwymxfejczxukemnya.supabase.co";
  const serviceRoleKey = process.env.ENGLISH_TESTS_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) throw new Error("Set ENGLISH_TESTS_SERVICE_ROLE_KEY before issuing IDs.");

  const admin = process.argv[2] === "--admin";
  const studentId = process.env.ENGLISH_STUDENT_ID || randomBytes(8).toString("hex");
  const credentials = admin ? {
    email: "admin@english-tests.invalid",
    password: process.env.ENGLISH_ADMIN_PASSWORD,
    app_metadata: { english_role: "admin" }
  } : await englishStudentCredentials(studentId);
  if (admin && !(credentials.password?.length >= 12)) {
    throw new Error("Set ENGLISH_ADMIN_PASSWORD to at least 12 characters.");
  }
  if (!credentials) throw new Error("Use 6–32 letters, digits, underscores or hyphens.");
  const response = await fetch(projectUrl + "/auth/v1/admin/users", {
    method: "POST",
    headers: {
      apikey: serviceRoleKey,
      Authorization: "Bearer " + serviceRoleKey,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      ...credentials,
      email_confirm: true
    })
  });
  if (!response.ok) throw new Error("Supabase rejected account creation (HTTP " + response.status + ").");

  console.log(admin ? "Admin account created." : studentId);
}

createAccount().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
