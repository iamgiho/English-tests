// One notebook follows the active word tab. Only completed attempts affect it.
const WordReviewUI = (() => {
  let state = WordReview.history({ attempts: [] });
  let active = [], selected = [];
  let weekTimer;
  let finishedId;
  let visibleReviews = 12;
  let practice = false;
  const busy = () => practice ? wordPracticeSession && wordPracticeSession.stage !== "complete" : wordSession;
  const isAdmin = () => window.englishAccount?.isAdmin();

  function refresh() {
    state = WordReview.history(window.englishAccount?.wordHistory() || {
      attempts: [STORAGE.results, STORAGE.wordPracticeResults].flatMap(kind =>
        readJson(kind, []).map(r => ({ ...r, kind, attemptId: r.id }))).sort((a,b) => b.completedAt - a.completedAt)
    });
    if (isAdmin()) {
      showAdmin();
    } else {
      const notes = [...(state.students.values().next().value?.notes.values() || [])];
      active = notes.filter(note => note.streak < 2).map(note => note.item);
      $("#noteCount").textContent = `남은 오답 ${active.length}문항`;
      $("#noteSummary").textContent = notes.length
        ? `1회 정답 ${notes.filter(n => n.streak === 1).length}문항 · 학습 완료 ${notes.length - active.length}문항. 다른 회차에서 같은 유형을 두 번 연속 맞히면 완료됩니다. 연습 중 따라 쓰기와 반복 풀이는 제외합니다.`
        : "시험과 연습의 오답이 여기에 모입니다. 이후 두 회차 연속으로 맞히면 학습 완료됩니다.";
      $("#noteRows").innerHTML = noteTable(notes);
      $("#noteDetails").classList.toggle("hidden", !notes.length);
      showBook();
      if (finishedId) {
        const result = state.results.find(r => !WordReview.isPractice(r) && r.attemptId === finishedId);
        if (result) showFinish(result);
      }
      if (wordPracticeSession?.stage === "complete") {
        const result = state.results.find(r => WordReview.isPractice(r) && r.attemptId === wordPracticeSession.resultId);
        if (result) showPracticeFinish(result);
      }
    }
  }

  function noteTable(notes) {
    return table(["단어장", "유형", "문제", "최근 오답", "정답", "틀린 횟수", "상태", "최근 응시", "오답 출처"],
      [...notes].sort((a, b) => a.streak - b.streak).map(({ item, count, streak, last, source }) =>
        [item.book, item.type, item.question, item.userAnswer, item.answer, count,
          ["미해결", "1회 정답", "학습 완료"][streak], last, source]));
  }

  function mount(tabId) {
    practice = tabId === "wordPracticeTab";
    $("#" + tabId).append($("#wordNotebook"));
    showBook();
  }

  function showRecent(forPractice) {
    const prefix = forPractice ? "#wordPractice" : "#word";
    const book = wordBookManifest[Number($(prefix + "BookSelect").value)]?.title;
    const tests = state.results.filter(r => WordReview.isPractice(r) === forPractice &&
      !r.reviewOnly && r.mode !== "오답 재시험" && r.book && r.range);
    const last = tests.find(r => r.book === book);
    const latest = tests[0];
    const range = last
      ? `<strong>${escapeHtml(last.range)}번</strong><br><span>${escapeHtml(last.takenAt)} · ${escapeHtml(last.score)}점</span>`
      : "<span>이 단어장의 기록이 없습니다.</span>";
    const other = latest && latest.book !== book
      ? `<br><span>직전 ${forPractice ? "연습" : "시험"} · ${escapeHtml(latest.book)} ${escapeHtml(latest.range)}번</span>` : "";
    $(prefix + "Recent").innerHTML = (forPractice ? "최근 연습 범위 · " : "최근 응시 범위 · ") + range + other;
    return book;
  }

  function showBook() {
    const testInfo = showRecent(false);
    const practiceInfo = showRecent(true);
    const book = practice ? practiceInfo : testInfo;
    $("#wordNotebook").classList.toggle("hidden", Boolean(busy()));
    selected = active.filter(item => item.book === book);
    const weekly = WordReview.weeklyMisses(state.results, selected, practice);
    clearTimeout(weekTimer);
    weekTimer = setTimeout(showBook, weekly.nextMonday - Date.now() + 100);
    $("#weeklyRange").textContent = `이번 주 오답 · ${weekly.range} · 한국 시간 기준`;
    for (const [id, label, items] of [
      ["#retryWeekly", practice ? "선택 단어장 이번 주 연습" : "선택 단어장 이번 주 시험", weekly.items],
      ["#retryBook", "선택 단어장 누적", selected],
      ["#retryAll", "전체 누적", active]
    ]) {
      $(id).textContent = `${label} 오답 ${items.length}문항 ${practice ? "연습" : "재시험"}`;
      $(id).disabled = !items.length || Boolean(busy());
    }
    return weekly;
  }

  function practiceControls(running) {
    $("#practiceFinishActions").classList.add("hidden");
    for (const control of $$("#wordPracticeTab .grid > section:first-child input, #wordPracticeTab .grid > section:first-child select, #startWordPracticeBtn")) control.disabled = running;
    syncWordRangeControls("wordPractice");
    $("#noteDetails").open = false;
    showBook();
    if (running && window.matchMedia("(max-width: 920px)").matches) $("#wordPracticeQuestion").scrollIntoView({ block: "center" });
  }

  function showPracticeFinish(result) {
    const pending = new Set(active.map(WordReview.key));
    const missed = result.wrongAnswers.filter(item => pending.has(WordReview.key(item)));
    $("#wordPracticeQuestion").innerHTML = `<h3>${result.reviewOnly ? "오답 연습" : "Word Practice"} 완료</h3>
      <p class="question-main">첫 시도 ${result.score}점</p>
      <p class="question-sub">첫 정답 ${result.correct} / ${result.total}문항 · 최초 오답 ${result.wrongAnswers.length}문항</p>
      <p class="question-sub">최종 학습 완료율 100% · 누적 미해결 ${active.length}문항</p>`;
    $("#practiceFinishActions").classList.remove("hidden");
    $("#practiceMissedBtn").classList.toggle("hidden", !missed.length);
    $("#practiceNotesBtn").classList.toggle("hidden", $("#noteDetails").classList.contains("hidden"));
    $("#practiceMissedBtn").onclick = () => retry(missed, "이번 연습 오답");
    $("#practiceNotesBtn").onclick = () => {
      $("#noteDetails").open = true;
      $("#wordNotebook").scrollIntoView({ block: "start" });
    };
  }

  function begin() {
    finishedId = null;
    $("#finishReview").replaceChildren();
    $("#noteDetails").open = false;
    $("#wordNotebook").classList.add("hidden");
    for (const control of $$("#wordTab .grid > section:first-child input, #wordTab .grid > section:first-child select, #startWordBtn")) control.disabled = true;
    if (window.matchMedia("(max-width: 920px)").matches) $("#wordQuestion").scrollIntoView({ block: "center" });
  }

  function reset() {
    finishedId = null;
    $("#finishReview").replaceChildren();
    $("#wordNotebook").classList.remove("hidden");
    for (const control of $$("#wordTab .grid > section:first-child input, #wordTab .grid > section:first-child select, #startWordBtn")) control.disabled = false;
    syncWordRangeControls("word");
    showBook();
  }

  function finish(result) {
    reset();
    finishedId = result.id;
    refresh();
  }

  function showFinish(result) {
    $("#wordQuestion").innerHTML = `<h3>시험 완료</h3><p class="question-main">${result.score}점</p><p class="question-sub">${escapeHtml(result.name)} · ${result.correct} / ${result.total}</p>`;
    $("#finishReview").replaceChildren();
    const pending = new Set(active.map(WordReview.key));
    const missed = result.wrongAnswers.filter(item => pending.has(WordReview.key(item)));
    const summary = document.createElement("p");
    summary.className = "question-sub";
    summary.textContent = `이번 오답 ${result.wrongAnswers.length}문항 · 누적 미해결 ${active.length}문항`;
    $("#wordQuestion").append(summary);
    for (const [items, text] of [[missed, "이번 오답"], [active, "전체 누적 오답"]]) {
      if (!items.length || (items === active && missed.length === active.length)) continue;
      const button = document.createElement("button");
      button.textContent = `${text} ${items.length}문항 다시 풀기`;
      if (items === active) button.className = "secondary";
      button.onclick = () => retry(items, text);
      $("#finishReview").append(button);
    }
  }

  async function retry(items, label) {
    if (busy() || !items.length) return;
    const forPractice = practice;
    const nameField = $(practice ? "#wordPracticeName" : "#studentName");
    const notice = $(practice ? "#wordPracticeNotice" : "#wordNotice");
    const name = nameField.value.trim() || state.results[0]?.name;
    if (!name) {
      nameField.focus();
      return setMessage(notice, "이름을 먼저 입력하세요.", "bad");
    }
    try {
      // Legacy attempts did not store choices. Draw distractors from their original book.
      const books = new Map();
      const prepared = [];
      for (const item of shuffle(items)) {
        if (item.type === WordReview.choice && !item.choices?.length) {
          if (!books.has(item.book)) {
            const book = wordBookManifest.find(b => b.title === item.book);
            if (!book) throw new Error();
            books.set(item.book, await readWordSource(book.path, parseWordBook));
          }
          const words = books.get(item.book);
          if (words.length < 4) throw new Error();
          const { choices } = buildWordQuestion({ en: item.answer, ko: item.question }, "ko-to-en", words);
          prepared.push({ ...item, choices });
        } else prepared.push(item);
      }
      if (busy() || practice !== forPractice) return;
      const titles = new Set(items.map(i => i.book));
      const book = titles.size === 1 ? items[0].book : `단어장 ${titles.size}개`;
      if (practice) {
        const queues = WordReview.practiceQueues(prepared);
        return launchWordPractice(name, book, label, prepared, false, queues);
      }
      const questions = prepared.map(WordReview.asQuestion);
      wordSession = { name, mode: "오답 재시험", book,
        range: label, questions, answers: [], index: 0, correct: 0, answered: false };
      setMessage($("#wordNotice"), `${label} · ${questions.length}문항 재시험을 시작했습니다.`, "good");
      begin();
      renderWordQuestion();
    } catch {
      setMessage(notice, "오답 문항을 불러오지 못했습니다. 원래 단어장을 확인하세요.", "bad");
    }
  }

  function showAdmin() {
    const filter = $("#reviewStudent");
    const selectedId = filter.value;
    filter.innerHTML = '<option value="">전체 학생</option>';
    const list = $("#reviewStudents");
    list.replaceChildren();
    for (const [id, student] of state.students) {
      filter.add(new Option(student.name, id));
      const notes = [...student.notes.values()];
      const details = document.createElement("details");
      const summary = document.createElement("summary");
      const counts = [0, 0, 0];
      notes.forEach(n => counts[n.streak]++);
      summary.textContent = `${student.name} · 미해결 ${counts[0]} · 1회 정답 ${counts[1]} · 완료 ${counts[2]}`;
      details.append(summary);
      details.ontoggle = () => {
        if (!details.open || details.children.length > 1) return;
        const rows = document.createElement("div");
        rows.className = "review-scroll";
        rows.innerHTML = noteTable(notes);
        details.append(rows);
      };
      list.append(details);
    }
    if (state.students.has(selectedId)) filter.value = selectedId;
    renderCards();
    const aliases = window.englishAccount.wordHistory().aliases;
    $("#aliasList").innerHTML = aliases.map((row, index) =>
      `<div class="review-card">${escapeHtml(row.book)} · ${escapeHtml(row.question)} (${escapeHtml(row.answer)})
       <strong>${escapeHtml(row.alias)}</strong> <button class="secondary" data-remove="${index}">삭제</button></div>`
    ).join("") || '<p class="review-meta">등록한 유의어가 없습니다.</p>';
  }

  function renderCards() {
    const student = $("#reviewStudent").value;
    const reviewed = $("#reviewStatus").value === "reviewed";
    const matches = state.decisions.map((d, index) => ({ ...d, indexInList: index }))
      .filter(d => (!student || d.attempt.studentId === student) && (d.verdict !== undefined || d.alias) === reviewed);
    $("#reviewCount").textContent = `${reviewed ? "검토 완료" : "미검토"} ${matches.length}건`;
    $("#moreReviews").classList.toggle("hidden", visibleReviews >= matches.length);
    $("#reviewCards").innerHTML = matches.slice(0, visibleReviews).map(({ item, attempt, verdict, alias, indexInList }) => {
      const status = alias ? "유의어 인정" : verdict === true ? "정답 인정" : verdict === false ? "오답 유지" : "";
      const allowAlias = item.type === WordReview.meaning && /[가-힣]/.test(item.userAnswer) && item.userAnswer.length <= 100;
      return `<div class="review-card" data-index="${indexInList}">
        <div class="review-meta">${escapeHtml(attempt.name)} · ${WordReview.isPractice(attempt) ? "연습" : "시험"} · ${escapeHtml(attempt.takenAt)} · ${escapeHtml(item.book)} · ${escapeHtml(item.type)}</div>
        <strong>${escapeHtml(item.question)}</strong> · 제출한 답 <b>${escapeHtml(item.userAnswer)}</b> · 정답 ${escapeHtml(item.answer)}
        <div class="toolbar">
          ${status ? '<span class="pill">' + status + '</span>' : ""}
          ${!alias && verdict !== true ? '<button data-grade="accept">정답 인정</button>' : ""}
          ${!alias && verdict !== false ? '<button class="secondary" data-grade="deny">오답 유지</button>' : ""}
          ${!alias && allowAlias ? '<button class="secondary" data-grade="alias">유의어 등록</button>' : ""}
        </div></div>`;
    }).join("") || '<p class="review-meta">해당하는 답안이 없습니다.</p>';
  }

  async function decide(button) {
    const account = window.englishAccount;
    if (!account.isAdmin() || button.disabled) return;
    const db = account.client;
    const action = button.dataset.grade;
    let query;
    if (button.hasAttribute("data-remove")) {
      const row = account.wordHistory().aliases[Number(button.dataset.remove)];
      if (!confirm(`‘${row.alias}’ 유의어를 삭제하고 기존 답안을 다시 채점할까요?`)) return;
      query = db.from("english_word_aliases").delete().match(row);
    } else {
      const { item, attempt, index } = state.decisions[Number(button.closest("[data-index]").dataset.index)];
      if (action === "alias") {
        if (!confirm(`‘${item.question}’의 답 ‘${item.userAnswer}’을 이 단어장의 모든 학생에게 인정할까요?`)) return;
        query = db.from("english_word_aliases").insert({
          book: item.book, question: item.question, answer: item.answer, alias: item.userAnswer.trim()
        });
      } else {
        query = db.from("english_word_reviews").upsert({
          user_id: attempt.studentId, kind: attempt.kind, attempt_id: attempt.attemptId, wrong_index: index, accepted: action === "accept"
        });
      }
    }
    const controls = $$("#wordReviewPanel button, #wordReviewPanel select, #refreshAdminSheetBtn");
    controls.forEach(control => control.disabled = true);
    const notice = $("#reviewNotice");
    setMessage(notice, "판정을 저장하고 있습니다.");
    let saved = false;
    try {
      const { error } = await query;
      if (error) throw error;
      saved = true;
      await account.refreshWordRules();
      refresh();
      renderAdminData();
      setMessage(notice, "점수와 오답노트에 반영했습니다. 학생은 기록 새로고침 또는 재로그인 후 확인할 수 있습니다.", "good");
    } catch {
      setMessage(notice, saved ? "저장했지만 결과를 불러오지 못했습니다. 기록을 새로고침하세요." : "판정을 저장하지 못했습니다. 기록을 새로고침한 뒤 다시 시도하세요.", "bad");
    } finally {
      controls.forEach(control => control.disabled = false);
    }
  }

  function init() {
    $("#retryWeekly").onclick = () => {
      const weekly = showBook();
      retry(weekly.items, `${weekly.range} ${practice ? "연습" : "시험"} 오답`);
    };
    window.addEventListener("focus", () => { if (!isAdmin()) showBook(); });
    $("#retryBook").onclick = () => retry(selected, "선택 단어장 오답");
    $("#retryAll").onclick = () => retry(active, "전체 누적 오답");
    $("#reviewStudent").onchange = $("#reviewStatus").onchange = () => { visibleReviews = 12; renderCards(); };
    $("#moreReviews").onclick = () => { visibleReviews += 12; renderCards(); };
    $("#wordReviewPanel").addEventListener("click", event => {
      const button = event.target.closest("button[data-grade],button[data-remove]");
      if (button) decide(button);
    });
  }
  return { init, refresh, mount, showBook, begin, finish, reset, practiceControls, results: () => state.results, settings: () => state.settings };
})();
