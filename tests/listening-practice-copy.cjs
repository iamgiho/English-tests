const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
assert.doesNotMatch(html, /listeningPractice2|ListeningPractice2|Listening Practice [23]/);
assert.ok(html.includes('data-tab="listeningPracticeTab">Listening Practice (hard)'));
assert.ok(html.includes('data-tab="listeningPractice3Tab">Listening Practice (normal)'));
const nodes = new Map();
const context = vm.createContext({
  $: id => {
    if (!nodes.has(id)) {
      const classes = new Set();
      nodes.set(id, { value: '', disabled: false, textContent: '', focus() {}, classList: { add: x => classes.add(x), remove: x => classes.delete(x), contains: x => classes.has(x) } });
    }
    return nodes.get(id);
  },
  normalizeWritingAnswer: value => value.toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim(),
  normalizeLooseListeningAnswer: value => value.toLowerCase().replace(/[^a-z0-9]/g, ''),
  setMessage: (node, value) => { node.textContent = value; }
});
const source = html.slice(html.indexOf('    function startListeningPracticeCopy'), html.indexOf('    async function startListeningPractice3'));
vm.runInContext(`var listeningPracticeSession, listeningPractice2Session; ${source}`, context);
for (const suffix of ['']) {
  const question = { questionNumber: 1, answer: 'The sky is blue.' };
  const session = { questions: [question, question], queue: [question, question], index: 0, wrongAnswers: [], cycleWrong: [], firstWrongNumbers: new Set(), firstWrongAnswers: [] };
  context[`listeningPractice${suffix}Session`] = session;
  const input = context.$(`#listeningPractice${suffix}Answer`);
  input.value = 'wrong answer';
  const submit = context[`submitListeningPractice${suffix}Answer`];
  const next = context[`nextListeningPractice${suffix}Question`];
  submit();
  assert.equal(session.copyingAnswer, true);
  assert.equal(input.value, '');
  assert.equal(input.disabled, false);
  assert.equal(context.$(`#nextListeningPractice${suffix}Btn`).disabled, true);
  next();
  assert.equal(session.index, 0, 'cannot skip copying');
  input.value = 'still wrong'; submit();
  assert.equal(session.awaitingNext, false);
  input.value = question.answer; submit();
  assert.equal(session.awaitingNext, true);
  assert.equal(input.disabled, true);
  assert.equal(context.$(`#nextListeningPractice${suffix}Btn`).disabled, false);
  assert.equal(context.$(`#listeningPractice${suffix}UserAnswer`).textContent, 'wrong answer');
  assert.equal(context.$(`#listeningPractice${suffix}Comparison`).classList.contains('hidden'), false);
  assert.equal((suffix ? session.firstWrongAnswers : session.wrongAnswers).length, 1, 'copy attempts do not add errors');
  if (suffix) assert.equal(session.cycleWrong.length, 1, 'copy does not remove retest');
  submit();
  assert.equal((suffix ? session.firstWrongAnswers : session.wrongAnswers).length, 1);
}
console.log('PASS: Listening Practice (hard) requires correct copying and preserve original answers and retries.');
