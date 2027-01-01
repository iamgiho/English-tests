const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const nodes = new Map();

function getElementById(id) {
  if (!nodes.has(id)) {
    assert.ok(html.includes('id="' + id + '"'), 'Missing element ' + id);
    nodes.set(id, {
      value: '',
      classList: { add() {}, remove() {} },
      addEventListener(event, handler) { this[event] = handler; },
      set innerHTML(markup) {
        this.markup = markup;
        if (id.endsWith('Select')) this.value = /<option value="([^"]*)"/.exec(markup)?.[1] || '';
      },
      get innerHTML() { return this.markup; },
      querySelectorAll() {
        this.buttons = [...this.markup.matchAll(/data-passage-label="([^"]+)"( disabled)?/g)].map((match) => ({
          dataset: { passageLabel: match[1] },
          disabled: Boolean(match[2]),
          addEventListener(event, handler) { this[event] = handler; }
        }));
        return this.buttons;
      }
    });
  }
  return nodes.get(id);
}

const saved = new Map();
const context = vm.createContext({
  crypto: require('node:crypto').webcrypto,
  STORAGE: { passageResults: 'exam.passageResults' },
  readJson: (key, fallback) => saved.get(key) || fallback,
  writeJson: (key, value) => saved.set(key, value),
  document: { getElementById },
  shuffle: (items) => [...items].reverse(),
  escapeHtml: (value) => String(value),
  setMessage: (node, text) => { node.textContent = text; }
});
const source = html.slice(html.indexOf('    function createPassageQuiz('), html.indexOf('    async function loadKoreanOrderManifest'));
vm.runInContext(source, context);

async function run() {
  const english = context.createPassageQuiz('', '문장', (meta) => meta.chunks);
  const korean = context.createPassageQuiz('korean', '조각', (meta) => meta.chunks);
  const meta = { grade: '중3', textbook: '교과서', lesson: 1, lessonLabel: 'Lesson 1', partLabel: '파트 1' };
  assert.equal(getElementById('koreanLoadPassageBtn').disabled, true);
  english([{ ...meta, path: 'english.json', chunks: ['First', 'Second', 'Third'] }]);
  korean([{ ...meta, chunks: ['첫 조각', '두 번째 조각', '세 번째 조각'] }]);
  getElementById('passageNickname').value = '학생';
  getElementById('koreanPassageNickname').value = '학생';
  assert.equal(getElementById('koreanLoadPassageBtn').disabled, false);
  await getElementById('loadPassageBtn').click();
  await getElementById('koreanLoadPassageBtn').click();

  for (const [prefix, first] of [['', 'First'], ['korean', '첫 조각']]) {
    const element = (id) => getElementById(prefix ? prefix + id[0].toUpperCase() + id.slice(1) : id);
    const list = element('orderQuizList');
    assert.ok(list.innerHTML.includes('<span>' + first + '</span>'));
    assert.deepEqual(list.buttons.map((button) => button.dataset.passageLabel), ['A', 'B']);
    assert.equal(element('undoPassageBtn').disabled, true);
    const count = saved.get('exam.passageResults')?.length || 0;
    element('checkPassageBtn').click();
    assert.equal(saved.get('exam.passageResults')?.length || 0, count);
    list.buttons[0].click();
    element('undoPassageBtn').click();
    assert.equal(element('undoPassageBtn').disabled, true);
    list.buttons[0].click();
    list.buttons[1].click();
    element('checkPassageBtn').click();
    assert.match(element('passageAnswer').innerHTML, /B → A/);
    const attempt = saved.get('exam.passageResults')[0];
    assert.equal(attempt.mode, prefix ? '한글 순서' : '영어 순서');
    assert.equal(attempt.userAnswer, 'A → B');
    assert.equal(attempt.answer, 'B → A');
    assert.equal(attempt.correct, false);
    element('resetPassageOrderBtn').click();
    list.buttons[1].click();
    list.buttons[0].click();
    element('checkPassageBtn').click();
    assert.match(element('passageFeedback').textContent, /정답입니다/);
    assert.equal(saved.get('exam.passageResults').length, count + 1);
    element('reshufflePassageBtn').click();
    assert.equal(element('checkPassageBtn').disabled, true);
    list.buttons[1].click();
    list.buttons[0].click();
    element('checkPassageBtn').click();
    assert.equal(saved.get('exam.passageResults').length, count + 2);
    assert.equal(saved.get('exam.passageResults')[0].correct, true);
  }
  JSON.parse(fs.readFileSync(path.join(root, '영어 지문 DB', 'index.json'), 'utf8'));
  assert.ok(Array.isArray(JSON.parse(fs.readFileSync(path.join(root, 'korean-order.json'), 'utf8'))));
  for (const script of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) new vm.Script(script[1]);
  console.log('Passed English and Korean order quiz flow and syntax checks.');
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
