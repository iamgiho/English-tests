const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const load = file => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
const html = load("index.html");
const context = vm.createContext({ shuffle: a => [...a].reverse() });
const review = vm.runInContext(
  html.slice(html.indexOf("    function normalizeAnswer(value)"), html.indexOf("    function wordPracticeCopyAnswer(")) +
  load("word-review.js") + "\nWordReview", context);
const base = { book: "교재1", type: review.meaning, question: "purchase", answer: "구매", userAnswer: "틀림" };
const grade = (word, answer, userAnswer, type = review.meaning) =>
  review.grade({ ...base, type, question: word, answer, userAnswer }, review.rules({}));
assert.equal(grade("purchase", "구매", "구입"), "correct");
assert.equal(grade("purchase", "구매하다", "구입"), "wrong");
assert.equal(grade("inform", "알리다", "알려 주다"), "correct");
assert.equal(grade("deliberately", "고의로, 의도적으로", "일부러"), "correct");
assert.equal(grade("continue", "계속하다", "계속하디"), "retry");
assert.equal(grade("increase", "증가하다", "감소하다"), "wrong");
assert.equal(grade("구매", "purchase", "purchsae", review.spelling), "retry");
assert.equal(grade("구매", "purchase", "purchsae", review.choice), "wrong");
assert.equal(grade("practice", "관행", "연습"), "wrong");
assert.equal(grade("amount", "총액, 총계가 ~이 되다", "총계가 이 되다!"), "correct");
assert.equal(grade("prone", "~하는 경향이 있는", "하는 경향이 있는."), "correct");
assert.equal(grade("prone", "~하는 경향이 있는", "～?!"), "wrong");

const reverse = { ...base, type: review.choice, question: "구매", answer: "purchase",
  userAnswer: "plant", choices: ["plant", "purchase", "building", "call"] };
assert.equal(review.asQuestion(reverse).choices.length, 4);
assert.equal(review.asQuestion(reverse).mode, "choice");
const other = { ...base, book: "교재2" };
{
  const missed = question => ({ ...base, question });
  const rows = [
    { takenAt: "2026. 12. 27. 오후 11:59:59", wrongAnswers: [missed("previous")] },
    { completedAt: Date.parse("2026-12-27T15:00:00Z"), wrongAnswers: [base, other] },
    { takenAt: "2026. 12. 30. 오전 9:00:00", wrongAnswers: [base, missed("midweek")] },
    { takenAt: "2027-01-01T14:59:59Z", wrongAnswers: [missed("friday")] },
    { takenAt: "2027-01-01T15:00:00Z", wrongAnswers: [missed("weekend")] },
    { takenAt: "2027-01-01", mode: "Word Practice", wrongAnswers: [missed("practice")] },
    { takenAt: "2027-01-01", mode: "오답 재시험", wrongAnswers: [missed("retry")] }
  ];
  const pending = rows.flatMap(row => row.wrongAnswers).filter(item => item.book === base.book);
  const week = (time, practice = false) => review.weeklyMisses(rows, pending, practice, Date.parse(time));
  for (const now of ["2027-01-02T12:00:00+09:00", "2027-01-03T23:59:59+09:00"]) {
    assert.equal(week(now).nextMonday, Date.parse("2027-01-04T00:00:00+09:00"));
    assert.deepEqual(Array.from(week(now).items, item => item.question), ["purchase", "midweek", "friday"]);
    assert.deepEqual(Array.from(week(now, true).items, item => item.question), ["practice"]);
  }
  assert.equal(week("2027-01-04T00:00:00+09:00").items.length, 0);
  assert.equal(week("2026-12-28T00:00:00+09:00").items.length, 1);
}
const attempts = [];
function record(wrongAnswers, passed = [], studentId = "A") {
  const attemptId = String(attempts.length);
  attempts.unshift({ studentId, attemptId, book: "교재1", correct: passed.length, total: wrongAnswers.length + passed.length,
    passedKeys: passed.map(review.key), wrongAnswers, takenAt: attemptId });
}
const notes = () => review.history({ attempts }).students.get("A").notes;
const note = (item = base) => notes().get(review.key(item));
record([base, reverse, other]);
record([], [base]);
assert.equal(note().streak, 1);
assert.equal(note(reverse).streak, 0);
assert.equal(note(other).streak, 0);
record([base]);
assert.equal(note().streak, 0);
assert.equal(notes().size, 3);
record([], [base]);
record([], [base]);
assert.equal(note().streak, 2);
record([base]);
assert.equal(note().streak, 0);
assert.equal(note().count, 3);
record([base], [], "B");
const individual = review.history({ attempts, reviews: [{ user_id: "A", attempt_id: "5", wrong_index: 0, accepted: true }] });
assert.equal(individual.students.get("A").notes.get(review.key(base)).streak, 2);
assert.equal(individual.results[1].score, 100);
assert.equal(individual.results[0].score, 0);
assert.equal(attempts[1].correct, 0);
const alias = { book: base.book, question: base.question, answer: base.answer, alias: base.userAnswer };
const shared = review.history({ attempts, aliases: [alias] });
assert.equal(shared.results[0].score, 100);
assert.equal(shared.students.get("A").notes.size, 2);
assert.equal(shared.students.get("B").notes.size, 0);
assert.equal(review.grade(other, shared.settings), "wrong");
assert.equal(review.grade(base, shared.settings), "correct");
assert.equal(note().streak, 0);
console.log("PASS Word Test synonyms, typos, direction, book, streaks, re-entry, isolation and adjusted scores.");
