async function englishStudentCredentials(accessId) {
  const id = accessId.trim().toLowerCase();
  const code = id.replaceAll("-", "");
  if (!/^[a-f0-9]{32}$/.test(code)) {
    if (!/^[a-z0-9_-]{6,32}$/.test(id)) return null;
    const bytes = new TextEncoder().encode("english-tests:student:" + id);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const hex = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
    return {
      email: hex.slice(0, 32) + "@students.english-tests.invalid",
      password: hex.slice(32) + "Aa1!"
    };
  }
  return {
    email: code.slice(0, 8) + "@students.english-tests.invalid",
    password: code
  };
}

if (typeof module !== "undefined") module.exports = englishStudentCredentials;
