const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const nodes = new Map();
const context = vm.createContext({
  $: (id) => {
    if (!nodes.has(id)) nodes.set(id, { classList: { add() {}, remove() {} } });
    return nodes.get(id);
  },
  $$: () => [],
  shuffle: (items) => [...items].reverse(),
  escapeHtml: (text) => text,
  setMessage: (node, text) => { node.textContent = text; }
});
const source = html.slice(html.indexOf('    function shufflePassageSentences()'), html.indexOf('    function normalizeWritingAnswer'));
vm.runInContext(`var originalSentences = [{text:'First',order:0},{text:'Second',order:1},{text:'Third',order:2}]; var shuffledSentences = []; var selectedPassageLabels = []; ${source}`, context);
context.shufflePassageSentences();
context.renderPassageQuiz();
assert.match(context.$('#orderQuizList').innerHTML, /<span>First<\/span>/);
assert.doesNotMatch(context.$('#orderQuizList').innerHTML, /첫 문장|고정|class="num">1/);
assert.match(context.$('#orderQuizList').innerHTML, /data-passage-label="A"/);
assert.equal(context.$('#undoPassageBtn').disabled, true);
context.undoPassageSelection();
assert.equal(vm.runInContext('selectedPassageLabels.join()', context), '');
context.selectPassageSentence('B');
context.selectPassageSentence('A');
assert.equal(context.$('#checkPassageBtn').disabled, false);
context.checkPassage();
assert.match(context.$('#passageFeedback').textContent, /정답입니다/);
context.resetPassageSelection();
assert.equal(vm.runInContext('selectedPassageLabels.join()', context), '');
context.shufflePassageSentences();
assert.equal(vm.runInContext('shuffledSentences.some(item => item.text === "First")', context), false);
JSON.parse(fs.readFileSync(path.join(__dirname, '..', '영어 지문 DB', 'index.json'), 'utf8'));
for (const script of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) new vm.Script(script[1]);
console.log('Passed fixed first sentence, selection, grading, reset, reshuffle, and syntax checks.');
