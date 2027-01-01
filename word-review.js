// Keep original test and practice attempts immutable so a review can be reversed.
const WordReview = (() => {
  const meaning = "영어 → 한글";
  const choice = "한글 → 영어";
  const spelling = "한글 → 영어 (주관식)";
  const sound = "듣기 → 영어";
  const testKind = "exam.results", practiceKind = "exam.wordPracticeResults";
  const legacyTypes = new Map([
    ["Word Practice · 2단계 영어→한국어", meaning],
    ["Word Practice · 3단계 한국어→영어", spelling],
    ["Word Practice · 4단계 Listening", sound]
  ]);
  const isPractice = attempt => attempt.kind === practiceKind || attempt.mode === "Word Practice";

  // KST calendar days, independent of the browser's time zone.
  const dayMs = 86400000;
  const koreaDay = ms => Math.floor((ms + 9 * 3600000) / dayMs);
  function attemptDay(attempt) {
    if (Number.isFinite(attempt.completedAt)) return koreaDay(attempt.completedAt);
    const text = String(attempt.takenAt || "").trim();
    if (/T.*(?:Z|[+-]\d\d:\d\d)$/i.test(text)) return koreaDay(Date.parse(text));
    const match = text.match(/^(\d{4})[./-]\s*(\d{1,2})[./-]\s*(\d{1,2})\b/);
    if (!match) return NaN;
    const [, year, month, day] = match.map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.getTime() / dayMs : NaN;
  }

  function weeklyMisses(results, selected, practice, now = Date.now()) {
    const today = koreaDay(now);
    const monday = today - (new Date(today * dayMs).getUTCDay() + 6) % 7;
    const friday = monday + 4;
    const dateLabel = day => new Date(day * dayMs).toISOString().slice(0, 10).replaceAll("-", ".");
    const pending = new Set(selected.map(key));
    const items = [];
    for (const result of results) {
      if (isPractice(result) !== practice || result.reviewOnly || result.mode === "오답 재시험") continue;
      const day = attemptDay(result);
      if (!(day >= monday && day <= Math.min(today, friday))) continue;
      for (const item of result.wrongAnswers) {
        if (pending.delete(key(item))) items.push(item);
      }
    }
    return { items, range: `${dateLabel(monday)}(월) ~ ${dateLabel(friday)}(금)`,
      nextMonday: (monday + 7) * dayMs - 9 * 3600000 };
  }

  function practiceItem(word, stage, book) {
    const type = word.type || (stage.startsWith("meaning") ? meaning : stage === "sound" ? sound : spelling);
    return { book: word.book || book, type, question: type === meaning ? word.en : word.ko,
      answer: type === meaning ? word.ko : word.en, choices: word.choices };
  }

  function practiceQueues(items) {
    const groups = { meaning: [], spell: [], sound: [] };
    items.forEach((item, index) => {
      const forward = item.type === meaning;
      const stage = forward ? "meaning" : item.type === sound ? "sound" : "spell";
      groups[stage].push({ number: index + 1, type: item.type, book: item.book, choices: item.choices,
        en: forward ? item.question : item.answer, ko: forward ? item.answer : item.question });
    });
    return Object.entries(groups).filter(([, words]) => words.length);
  }
  const compact = value => normalizeAnswerForComparison(value).replace(/\s/g, "");
  // The first Korean expression anchors each group to the meaning in this book.
  const synonyms = {
    purchase: ["구매", "구입"], inform: ["알리다", "알려 주다", "통지하다"],
    deliberately: ["고의로", "일부러", "의도적으로"], require: ["필요로 하다", "필요하다", "요구하다"],
    avoid: ["피하다", "회피하다"], complicated: ["복잡한", "복잡하다"],
    continue: ["계속하다", "지속하다", "이어 가다"], delivery: ["배달", "배송"],
    shipping: ["배송", "배달"], boring: ["지루한", "지루하다", "따분한"],
    entertain: ["즐겁게 하다", "즐겁게 해 주다"], join: ["가입하다", "가입을 하다"],
    intend: ["의도하다", "작정하다"], trick: ["속이다", "기만하다"],
    unintended: ["의도하지 않은", "의도치 않은"], financial: ["재정적인", "재정의", "금전의"],
    common: ["흔한", "흔하다", "일반적인"], suddenly: ["갑자기", "느닷없이", "돌연"],
    "as a result": ["결과적으로", "그 결과"], hidden: ["숨겨진", "감춰진"],
    add: ["추가하다", "덧붙이다"], discover: ["발견하다", "찾아내다"],
    seller: ["판매자", "판매인"], increase: ["증가시키다", "늘리다"],
    cost: ["비용", "경비"], "be aware of": ["인식하다", "알고 있다"],
    ashamed: ["부끄러운", "부끄러워하는", "부끄럽다"], option: ["선택", "선택지", "선택 사항"],
    "give up": ["포기하다", "그만두다"], appealing: ["매력적인", "매력 있는", "매력적이다"],
    deception: ["속임수", "기만"], critic: ["비평가", "평론가"],
    conflicting: ["상반된", "상충하는"], payment: ["지불", "지급"],
    complex: ["복잡한", "복잡하다"], prevalent: ["널리 퍼진", "만연한", "널리 퍼져 있는"],
    steadily: ["꾸준히", "지속적으로"], "light up": ["밝히다", "불을 밝히다"],
    abroad: ["외국에", "해외에", "해외로", "외국으로"], buy: ["사다", "구입하다", "구매하다"],
    able: ["할 수 있는", "할 수 있다"], advantage: ["장점", "이점", "유리한 점"],
    careful: ["주의 깊은", "조심스러운", "신중한"], afraid: ["두려워하는", "무서워하는", "두려운"],
    again: ["다시", "또", "다시 한번"], child: ["어린이", "아이"],
    aid: ["돕다", "도와주다"], choose: ["선택하다", "고르다"],
    appreciate: ["감사하다", "고마워하다"], regarding: ["에 관하여", "에 대해", "에 대하여", "관련하여"],
    originally: ["원래", "본래", "처음에"], extremely: ["매우", "아주", "대단히"],
    "participate in": ["참여하다", "참가하다"], grip: ["꽉 잡다", "움켜잡다"],
    important: ["중요한", "중요하다"], difficult: ["어려운", "어렵다", "힘든"],
    different: ["다른", "다르다"], necessary: ["필요한", "필요하다"],
    protect: ["보호하다", "지키다"], explain: ["설명하다", "풀이하다"],
    begin: ["시작하다", "시작되다"], finish: ["끝내다", "마치다"],
    reduce: ["줄이다", "감소시키다"], improve: ["개선하다", "향상시키다"],
    provide: ["제공하다", "공급하다"], allow: ["허락하다", "허용하다"],
    help: ["돕다", "도와주다"], obtain: ["얻다", "획득하다"], develop: ["발전하다", "발달하다"]
  };

  function key(item) {
    return JSON.stringify([item.book, item.type, item.question, item.answer]);
  }

  function rules({ aliases = [], reviews = [] }) {
    const byQuestion = new Map();
    for (const row of aliases) {
      const id = key({ ...row, type: meaning });
      if (!byQuestion.has(id)) byQuestion.set(id, []);
      byQuestion.get(id).push(row.alias);
    }
    const verdicts = new Map(reviews.map(r => [JSON.stringify([r.user_id, r.kind || testKind, r.attempt_id, r.wrong_index]), r.accepted]));
    return { byQuestion, verdicts };
  }

  function alternatives(item, settings) {
    if (item.type !== meaning) return [];
    const group = synonyms[normalizeAnswer(item.question)];
    const extra = settings.byQuestion.get(key(item)) || [];
    if (!Array.isArray(group)) return extra;
    const meanings = [...acceptedAnswerVariants(item.answer)].map(compact);
    return meanings.includes(compact(group[0])) ? group.slice(1).concat(extra) : extra;
  }

  // A single insertion, deletion, substitution or transposition earns a retry, never a pass.
  function near(a, b) {
    if (a === b || Math.abs(a.length - b.length) > 1) return false;
    if (a.length > b.length) return near(b, a);
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    if (a.length !== b.length) return a.slice(i) === b.slice(i + 1);
    return a.slice(i + 1) === b.slice(i + 1) ||
      (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  }

  function grade(item, settings) {
    const { userAnswer: value, answer, type } = item;
    if (type === choice) return value === answer ? "correct" : "wrong";
    const extra = alternatives(item, settings);
    if (answersMatch(value, answer) || extra.some(v => compact(v) && compact(v) === compact(value))) return "correct";
    const korean = type === meaning;
    const clean = v => korean ? compact(v).normalize("NFD") : normalizeAnswerForComparison(v);
    const input = clean(value);
    const targets = korean ? [...acceptedAnswerVariants(answer), ...extra] : [answer];
    return targets.some(v => {
      if (korean ? !/[가-힣]/.test(v) || compact(v).length < 2 : clean(v).length < 3) return false;
      return near(input, clean(v));
    }) ? "retry" : "wrong";
  }

  // Replay oldest first. Correct answers need only a key. Wrong answers keep the prompt
  // and choices so even a single missed multiple-choice item can be tested again.
  function history({ attempts, aliases, reviews }) {
    const settings = rules({ aliases, reviews });
    const students = new Map(), decisions = [], results = [];
    for (const attempt of [...attempts].reverse()) {
      const { studentId, attemptId } = attempt;
      if (!students.has(studentId)) students.set(studentId, { notes: new Map() });
      const student = students.get(studentId);
      student.name = attempt.name;
      const creditedInSession = new Set();
      const pass = id => {
        if (creditedInSession.has(id)) return;
        creditedInSession.add(id);
        const entry = student.notes.get(id);
        if (entry && entry.streak < 2) {
          entry.streak++;
          entry.last = attempt.takenAt;
        }
      };
      for (const id of attempt.passedKeys || []) pass(id);
      const wrongAnswers = [];
      let credited = 0;
      (attempt.wrongAnswers || []).forEach((raw, index) => {
        const item = { ...raw, book: raw.book || attempt.book, type: legacyTypes.get(raw.type) || raw.type };
        if (raw.type === "Word Practice · 4단계 Listening") item.question = raw.question.replace(/^음성 · /, "");
        const id = key(item);
        const verdict = settings.verdicts.get(JSON.stringify([studentId, attempt.kind || testKind, attemptId, index]));
        const alias = item.type === meaning && (settings.byQuestion.get(id) || [])
          .some(v => compact(v) === compact(item.userAnswer));
        decisions.push({ attempt, item, index, verdict, alias });
        if (alias || verdict === true) {
          credited++;
          pass(id);
          return;
        }
        wrongAnswers.push(item);
        const previous = student.notes.get(id);
        student.notes.set(id, {
          item, streak: 0, count: (previous?.count || 0) + 1, last: attempt.takenAt,
          source: isPractice(attempt) ? "연습" : "시험"
        });
      });
      const correct = attempt.correct + credited;
      results.push({ ...attempt, wrongAnswers, credited, correct,
        score: attempt.total ? Math.round(100 * correct / attempt.total) : attempt.score });
    }
    return { results: results.reverse(), decisions: decisions.reverse(), students, settings };
  }

  function asQuestion(item) {
    const forward = item.type === meaning;
    return {
      book: item.book, typeLabel: item.type, main: item.question, answer: item.answer,
      prompt: item.type === sound ? "소리를 듣고 영어 철자를 입력하세요." : forward ? "뜻을 한글로 입력하세요." : item.type === choice ? "뜻에 맞는 영어 단어를 고르세요." : "뜻에 맞는 영어 단어를 입력하세요.",
      sub: item.book, mode: item.type === choice ? "choice" : "short",
      choices: item.type === choice ? shuffle(item.choices) : undefined
    };
  }
  return { meaning, choice, spelling, sound, isPractice, practiceItem, practiceQueues, key, grade, history, rules, asQuestion, weeklyMisses };
})();
