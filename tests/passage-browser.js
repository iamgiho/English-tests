const assert = require('node:assert/strict');
const manifest = require('../영어 지문 DB/index.json');

// Run in the signed-in, mocked browser provided by login-browser.cjs.
module.exports = async function verifyPassages(page) {
  const bilingual = manifest.filter(item => !item.orderingOnly).length;
  for (const korean of [false, true]) {
    const field = id => korean ? 'korean' + id[0].toUpperCase() + id.slice(1) : id;
    await page.click(korean ? '[data-tab="koreanOrderTab"]' : '[data-tab="passageTab"]');
    await page.fill('#' + field('passageNickname'), '순서 확인');
    await page.waitForSelector('#' + field('loadPassageBtn') + ':enabled');
    const count = await page.evaluate(korean => {
      const el = id => document.getElementById(korean ? 'korean' + id[0].toUpperCase() + id.slice(1) : id);
      function each(id, fn) {
        const select = el(id);
        for (const option of Array.from(select.options)) {
          select.value = option.value;
          select.dispatchEvent(new Event('change'));
          fn();
        }
      }
      let count = 0;
      each('gradeSelect', () => each('textbookSelect', () => each('lessonSelect', () => {
        count += el('partSelect').options.length;
      })));
      return count;
    }, korean);
    assert.equal(count, korean ? bilingual : manifest.length);
    for (const grade of ['고1', '중1']) {
      await page.selectOption('#' + field('gradeSelect'), grade);
      await page.click('#' + field('loadPassageBtn'));
      const choices = page.locator('#' + field('orderQuizList') + ' button:not(:disabled)');
      await choices.first().waitFor();
      while (await choices.count()) await choices.first().click();
      await page.click('#' + field('checkPassageBtn'));
      await page.click('#' + field('checkPassageBtn'));
    }
  }

  for (const mode of ['writing', 'writingPractice', 'listening', 'listeningPractice', 'listeningPractice3']) {
    const suffix = mode[0].toUpperCase() + mode.slice(1);
    if (mode.startsWith('listening')) {
      const level = { listening: 'Hard', listeningPractice: 'Normal', listeningPractice3: 'Basic' }[mode];
      await page.evaluate(level => {
        const session = JSON.parse(sessionStorage.getItem('session'));
        session.user.app_metadata.english_listening = level;
        sessionStorage.setItem('session', JSON.stringify(session));
      }, level);
      await page.click('[data-tab="listeningTab"]');
      await page.waitForSelector('[data-listening-level="' + level + '"]:visible');
      assert.equal(await page.locator('[data-listening-level]:visible').count(), 1);
    } else await page.click('[data-tab="' + mode + 'Tab"]');
    await page.fill('#' + mode + 'Nickname', '지문 확인');
    await page.click('#start' + suffix + 'Btn');
    await page.waitForFunction(mode => /1 \/ [1-9]/.test(document.getElementById(mode + 'Progress').textContent), mode);
    if (mode.startsWith('listening')) await page.click('#play' + suffix + 'Btn');
    // Use the original sentence/word order to verify a perfect attempt is visible too.
    await page.evaluate(({ mode, suffix }) => {
      const sessions = {
        writing: () => writingSession, writingPractice: () => writingPracticeSession,
        listening: () => listeningSession, listeningPractice: () => listeningPracticeSession,
        listeningPractice3: () => listeningPractice3Session
      };
      let remaining = 100;
      while (sessions[mode]()) {
        if (!remaining--) throw Error('Could not finish ' + mode);
        const session = sessions[mode]();
        const answer = document.getElementById(mode + 'Answer');
        if (session.bank) {
          const ids = session.bank.map(token => token.id).sort((a, b) => +a.split('-')[1] - +b.split('-')[1]);
          for (const id of ids) document.querySelector('#' + mode + 'Bank [data-token-id="' + id + '"]').click();
        } else {
          answer.value = session.sentences?.[session.index] || session.questions[session.index].answer;
        }
        document.getElementById('submit' + suffix + 'Btn').click();
        const next = document.getElementById('next' + suffix + 'Btn');
        if (next.disabled) throw Error(mode + ': ' + document.getElementById(mode + 'Feedback').textContent);
        next.click();
      }
    }, { mode, suffix });
  }
  assert.ok(await page.evaluate(() => window.englishAccount.flush()));
  await page.reload();
  await page.click('[data-tab="adminTab"]');
  const history = await page.textContent('#adminDrilldown');
  for (const title of ['영어 순서', '한글 순서', 'Writing', 'Writing Practice', 'Listening · Hard',
    'Listening · Normal', 'Listening · Basic']) assert.ok(history.includes(title), title);
  assert.equal(await page.evaluate(() => window.englishAccount.read('exam.passageResults', []).length), 4);
  console.log('PASS both passage selectors, all seven modes, duplicate checks and restored records');
};
