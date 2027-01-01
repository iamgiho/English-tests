(() => {
  const config = window.ENGLISH_SUPABASE_CONFIG;
  const client = config && window.supabase?.createClient(config.url, config.publishableKey, {
    auth: { storageKey: "english-tests.auth" }
  });
  const records = new Map();
  const pending = new Map();
  // Preserve the server's ordering across Word Test and Word Practice, even when
  // formatted Korean timestamps are identical or the browser clock is different.
  const order = new WeakMap();
  let nextOrder = 0;
  let wordRules = { reviews: [], aliases: [] };
  let user;
  let syncing;

  function showStatus(message) {
    document.getElementById("accountSyncStatus").textContent = message;
  }

  function isAdmin(account = user) {
    return account?.app_metadata?.english_role === "admin";
  }

  async function readAll(table, columns, order) {
    const rows = [];
    for (;;) {
      const query = client.from(table).select(columns);
      for (const field of order) query.order(field);
      const { data, error } = await query.range(rows.length, rows.length + 499);
      if (error) throw error;
      rows.push(...data);
      if (data.length < 500) return rows;
    }
  }

  async function refreshWordRules() {
    const [reviews, aliases] = await Promise.all([
      readAll("english_word_reviews", "user_id,kind,attempt_id,wrong_index,accepted", ["user_id", "kind", "attempt_id", "wrong_index"]),
      readAll("english_word_aliases", "book,question,answer,alias", ["book", "question", "answer", "alias"])
    ]);
    wordRules = { reviews, aliases };
  }

  async function restore(account) {
    if (!client) throw new Error("Supabase 연결을 불러오지 못했습니다.");
    if (!account) {
      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      if (!data.session) return null;
      const verified = await client.auth.getUser();
      if (verified.error) throw verified.error;
      account = verified.data.user;
    }
    if (!account) return null;

    const loaded = new Map();
    for (let start = 0; ; start += 500) {
      const query = client.from("english_attempts").select("id, user_id, kind, payload");
      if (!isAdmin(account)) query.eq("user_id", account.id);
      const { data, error } = await query
        .order("created_at", { ascending: false }).order("id").order("kind").order("user_id").range(start, start + 499);
      if (error) throw error;
      for (const [offset, row] of data.entries()) {
        if (!loaded.has(row.kind)) loaded.set(row.kind, new Map());
        const key = isAdmin(account) ? row.user_id + ":" + row.id : row.id;
        if (isAdmin(account)) {
          const name = (row.payload.name || row.payload.nickname || "이름 없음") + " · " + row.user_id.slice(0, 8);
          loaded.get(row.kind).set(key, {
            ...row.payload, name, nickname: name, studentId: row.user_id, attemptId: row.id
          });
        } else {
          loaded.get(row.kind).set(row.id, row.payload);
        }
        order.set(loaded.get(row.kind).get(key), -start - offset);
      }
      if (data.length < 500) break;
    }
    await refreshWordRules();
    user = account;
    records.clear();
    for (const [kind, rows] of loaded) records.set(kind, rows);
    return account;
  }

  function flush() {
    if (syncing) return syncing;
    if (!pending.size) return Promise.resolve(true);
    syncing = (async () => {
      showStatus("학습 기록 저장 중");
      while (pending.size) {
        const [key, row] = pending.entries().next().value;
        const { error } = await client.from("english_attempts").upsert(row);
        if (error) throw error;
        if (pending.get(key) === row) pending.delete(key);
      }
      showStatus("학습 기록 저장 완료");
      return true;
    })().catch(() => {
      showStatus("학습 기록 저장 실패 · 내 학습 기록에서 다시 시도하세요.");
      return false;
    }).finally(() => { syncing = null; });
    return syncing;
  }

  function write(kind, value) {
    if (!user) throw new Error("로그인이 필요합니다.");
    if (isAdmin()) throw new Error("학습 기록은 학생 계정으로만 저장할 수 있습니다.");
    if (!records.has(kind)) records.set(kind, new Map());
    const rows = records.get(kind);
    const previous = new Set([...rows.values()].map((item) => JSON.stringify(item)));
    for (const payload of value) {
      if (previous.has(JSON.stringify(payload))) continue;
      const id = payload.id ? String(payload.id) : crypto.randomUUID();
      order.set(payload, ++nextOrder);
      rows.delete(id);
      records.set(kind, new Map([[id, payload], ...records.get(kind)]));
      pending.set(JSON.stringify([kind, id]), { id, user_id: user.id, kind, payload });
    }
    void flush();
  }

  window.englishAccount = {
    client, restore, write, flush, isAdmin, refreshWordRules,
    wordHistory() {
      const attempts = ["exam.results", "exam.wordPracticeResults"].flatMap(kind =>
        Array.from(records.get(kind) || [], ([id, item]) => ({
          ...item, kind, order: order.get(item),
          studentId: isAdmin() ? item.studentId : user?.id,
          attemptId: isAdmin() ? item.attemptId : id
        }))).sort((a, b) => b.order - a.order);
      return { attempts, ...wordRules };
    },
    async signInAdmin(password) {
      if (!client) throw new Error("계정 연결을 불러오지 못했습니다.");
      const { data, error } = await client.auth.signInWithPassword({ email: config.adminEmail, password });
      if (error) throw new Error(error.code === "invalid_credentials"
        ? "관리자 비밀번호를 확인하세요." : "관리자 로그인에 실패했습니다. 잠시 후 다시 시도하세요.");
      if (!isAdmin(data.user)) {
        await client.auth.signOut({ scope: "local" });
        throw new Error("관리자 권한이 없습니다.");
      }
      return restore(data.user);
    },
    async signIn(accessId) {
      if (!client) throw new Error("계정 연결을 불러오지 못했습니다.");
      const credentials = await window.englishStudentCredentials(accessId);
      if (!credentials) throw new Error("배정받은 학생 ID를 확인하세요.");
      const { data, error } = await client.auth.signInWithPassword(credentials);
      if (error) throw new Error(error.code === "invalid_credentials"
        ? "학생 ID가 올바르지 않습니다."
        : "로그인하지 못했습니다. 잠시 후 다시 시도하세요.");
      if (isAdmin(data.user)) {
        await client.auth.signOut({ scope: "local" });
        throw new Error("관리자 로그인을 이용하세요.");
      }
      return restore(data.user);
    },
    read(kind, fallback) {
      return records.has(kind) ? [...records.get(kind).values()] : fallback;
    }
  };

  client?.auth.onAuthStateChange((event, session) => {
    if (user && (event === "SIGNED_OUT" || session?.user.id !== user.id)) {
      document.getElementById("lockScreen").classList.remove("hidden");
      user = null;
      records.clear();
      wordRules = { reviews: [], aliases: [] };
      pending.clear();
      window.setTimeout(() => location.reload(), 0);
    }
  });
})();
