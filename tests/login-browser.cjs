// Requires Playwright and Chrome. Serve local files directly without a network.
const path = require('node:path');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

async function verifyDirectWordBooks(page) {
  const root = path.resolve(__dirname, '..');
  const expected = require('../words.json').map(book => ({
    title: book.title,
    count: fs.readFileSync(path.join(root, book.path), 'utf8').split(/\r?\n/).filter(line => line.trim()).length / 3
  }));
  await page.goto(pathToFileURL(path.join(root, 'index.html')).href);
  await page.fill('#studentAccessId', 'ABC_123');
  await page.click('#loginBtn');
  await page.waitForSelector('#wordTab.active');
  for (const prefix of ['word', 'wordPractice']) {
    await page.click('[data-tab="' + prefix + 'Tab"]');
    await page.waitForSelector('#' + prefix + 'Notice.good');
    const found = await page.evaluate(async prefix => {
      const field = name => document.getElementById(prefix + name);
      const options = name => Array.from(field(name).options, option => option.value);
      const change = (name, value) => {
        field(name).value = value;
        field(name).dispatchEvent(new Event('change'));
      };
      const books = {};
      for (const grade of options('GradeSelect')) {
        change('GradeSelect', grade);
        for (const textbook of options('TextbookSelect')) {
          change('TextbookSelect', textbook);
          for (const lesson of options('LessonSelect')) {
            change('LessonSelect', lesson);
            // Let the shared file bundle resolve and the selected book finish loading.
            await new Promise(resolve => setTimeout(resolve, 0));
            const start = field('Start'), end = field('End');
            if (start.disabled || end.disabled || start.value !== '1' || end.value !== end.max) {
              throw Error(field('Notice').textContent);
            }
            books[lesson] = { title: field('BookSelect').selectedOptions[0].textContent, count: Number(end.value) };
          }
        }
      }
      return Object.values(books);
    }, prefix);
    assert.deepEqual(found, expected);
    const practice = prefix === 'wordPractice';
    const button = practice ? '#startWordPracticeBtn' : '#startWordBtn';
    await page.fill(practice ? '#wordPracticeName' : '#studentName', '단어장 확인');
    await page.fill('#' + prefix + 'Start', '1');
    await page.fill('#' + prefix + 'End', '99999');
    await page.click(button);
    await page.waitForSelector('#' + prefix + 'Notice.bad');
    assert.match(await page.textContent('#' + prefix + 'Notice'), /1~\d+/);
    await page.fill('#' + prefix + 'End', '5');
    await page.click(button);
    assert.equal(await page.textContent('#' + prefix + 'Progress'), practice ? '1 / 5' : '1 / 10');
  }
  console.log('PASS direct file opening, both tabs, ' + expected.length + ' books and range checks');
}
(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 720 } });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('http://127.0.0.1:8877/**', route => {
      const file = decodeURIComponent(new URL(route.request().url()).pathname.slice(1)) || 'index.html';
      if (file === 'google-config.js') return route.fulfill({ body: 'window.GOOGLE_INTEGRATION = {};' });
      return route.fulfill({ path: path.resolve(__dirname, '..', file) }).catch(() => route.abort());
    });
    await page.route('https://cdn.jsdelivr.net/**', route => route.fulfill({
      contentType: 'application/javascript',
      body: 'window.supabase = { createClient: ' + function () {
        const session = () => JSON.parse(sessionStorage.getItem('session'));
        const students = new Map();
        return {
          functions: {
            invoke(endpoint, { body }) {
              if (endpoint !== 'english-students') throw Error('unexpected endpoint');
              if (body.action === 'list') return { data: { students: [...students.values()] } };
              if (body.action === 'delete') {
                for (const [key, student] of students) {
                  if (student.userId === body.userId && student.ref === body.confirmRef) {
                    students.delete(key);
                    return { data: { deleted: true } };
                  }
                }
                return { error: { context: { status: 403 } } };
              }
              if (students.has(body.id)) return { error: { context: { status: 409 } } };
              const userId = crypto.randomUUID();
              students.set(body.id, { name: body.name, userId, ref: userId.slice(0, 8), created: new Date().toISOString() });
              return { data: { created: true } };
            }
          },
          auth: {
            onAuthStateChange() {},
            getSession: () => ({ data: { session: session() } }),
            getUser: () => ({ data: session() }),
            signOut() { sessionStorage.clear(); return {}; },
            signInWithPassword({ email, password }) {
              const admin = email === 'admin@english-tests.invalid';
              if (admin && password === 'wrong') return { error: { code: 'invalid_credentials' } };
              const user = { id: 'student1', app_metadata: { english_role: admin && password === 'valid' ? 'admin' : 'student' } };
              sessionStorage.setItem('session', JSON.stringify({ user }));
              return { data: { user } };
            }
          },
          from(table) {
            let owner;
            const rows = JSON.parse(localStorage.getItem(table) || '[]');
            const save = data => { localStorage.setItem(table, JSON.stringify(data)); return { error: null }; };
            return {
              select() { return this; }, order() { return this; },
              eq(key, id) { owner = id; return this; },
              insert(row) { return save([row, ...rows]); },
              upsert(row) { return save([row, ...rows.filter(r => r.kind !== row.kind || r.id !== row.id || r.attempt_id !== row.attempt_id || r.wrong_index !== row.wrong_index)]); },
              delete() { return this; },
              match(row) { return save(rows.filter(r => JSON.stringify(r) !== JSON.stringify(row))); },
              range() {
                if (table !== 'english_attempts') return { data: rows };
                return { data: rows.concat(['student1','student2'].map(id =>
                  ({ user_id: id, kind: 'exam.results', id: '1', payload: { name: id, takenAt: '2026-10-01', correct: 1, total: 1 } })))
                  .filter(r => !owner || owner === r.user_id) };
              }
            };
          }
        };
      }.toString() + ' }'
    }));
    await page.clock.setFixedTime(new Date('2027-01-01T12:00:00+09:00'));
    await page.goto('http://127.0.0.1:8877/');
    await page.click('#adminMode');
    for (const password of ['wrong','student']) {
      await page.fill('#adminPassword', password);
      await page.press('#adminPassword','Enter');
      await page.waitForSelector('#loginNotice.bad');
      assert.equal(await page.isVisible('main'), false);
    }
    await page.click('#studentMode');
    await page.fill('#studentAccessId','ABC_123');
    await page.click('#loginBtn');
    await page.waitForSelector('#wordTab.active');
    await page.waitForSelector('#wordNotice.good');
    await page.fill('#studentName', '학생 가');
    await page.fill('#wordStart', '1');
    await page.fill('#wordEnd', '1');
    await page.click('#startWordBtn');
    const question = await page.textContent('#wordQuestion .question-main');
    const submit = async answer => {
      await page.fill('#shortAnswer', answer);
      await page.press('#shortAnswer', 'Enter');
    };
    await submit('검토할답안');
    await page.click('#nextWordBtn');
    await page.getByRole('button', { name: question, exact: true }).click();
    await page.click('#nextWordBtn');
    await page.waitForSelector('#wordFeedback.good');
    assert.match(await page.textContent('#wordRecent'), /1~1번.*50점/);
    assert.match(await page.textContent('#noteCount'), /1문항/);
    const correct = await page.locator('#noteRows td').nth(4).textContent();
    await page.reload();
    await page.waitForSelector('#wordTab.active');
    await page.waitForSelector('#retryWeekly:enabled');
    assert.match(await page.textContent('#weeklyRange'), /2026\.12\.28\(월\) ~ 2027\.01\.01\(금\)/);
    await page.click('#retryWeekly');
    assert.equal(await page.textContent('#wordProgress'), '1 / 1');
    await submit(correct);
    await page.click('#nextWordBtn');
    assert.match(await page.textContent('#noteSummary'), /1회 정답 1문항/);
    await page.click('#retryAll');
    await submit(correct);
    await page.click('#nextWordBtn');
    assert.match(await page.textContent('#noteSummary'), /학습 완료 1문항/);
    assert.match(await page.textContent('#wordRecent'), /1~1번.*50점/);
    assert.equal(await page.isDisabled('#retryAll'), true);
    await page.selectOption('#wordGradeSelect','고1');
    await page.selectOption('#wordTextbookSelect','미래엔(김) / 공통영어2');
    await page.selectOption('#wordLessonSelect',{ label: '2과' });
    await page.waitForFunction(() => document.querySelector('#wordNotice').textContent.includes('2과:'));
    await page.fill('#studentName', '학생 가');
    await page.fill('#wordStart', '20');
    await page.fill('#wordEnd', '20');
    await page.click('#startWordBtn');
    await submit('구입');
    await page.waitForSelector('#wordFeedback.good');
    await page.click('#nextWordBtn');
    await submit('purchsae');
    await page.waitForSelector('#wordFeedback.retry');
    assert.doesNotMatch(await page.textContent('#wordFeedback'), /purchase/);
    await submit('purchsae');
    await page.waitForSelector('#wordFeedback.bad');
    await page.click('#nextWordBtn');
    await page.waitForSelector('#wordFeedback.good');
    assert.match(await page.textContent('#wordRecent'), /20~20번.*50점/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await page.click('[data-tab="adminTab"]');
    assert.equal(await page.isVisible('#studentManager'), false);
    assert.match(await page.textContent('#adminDrilldown'), /student1/);
    assert.doesNotMatch(await page.textContent('#adminDrilldown'), /student2/);
    await page.click('#logoutBtn');
    await page.click('#adminMode');
    await page.fill('#adminPassword','valid');
    await page.click('#adminLoginBtn');
    await page.waitForSelector('#adminDataPanel');
    await page.reload();
    await page.waitForSelector('#adminDataPanel');
    assert.equal(await page.isVisible('nav.tabs'), false);
    assert.match(await page.textContent('#adminDrilldown'), /student2/);
    assert.match(await page.textContent('#reviewCount'), /미검토 2건/);
    await page.locator('[data-grade="accept"]').first().click();
    await page.waitForSelector('#reviewNotice.good');
    assert.match(await page.textContent('#reviewCount'), /미검토 1건/);
    page.once('dialog', d => d.accept());
    await page.click('[data-grade="alias"]');
    await page.waitForSelector('#reviewNotice.good');
    assert.match(await page.textContent('#reviewCount'), /미검토 0건/);
    assert.match(await page.textContent('#aliasList'), /검토할답안/);
    assert.doesNotMatch(await page.textContent('#adminDrilldown'), /50점/);
    await page.fill('#newStudentName', '테스트 학생');
    await page.fill('#newStudentId', 'Test-123');
    await page.click('#issueStudentBtn');
    await page.waitForSelector('#issuedStudentId');
    assert.equal(await page.inputValue('#issuedStudentId'), 'test-123');
    assert.match(await page.textContent('#studentRoster'), /테스트 학생/);
    await page.click('#closeStudentId');
    await page.fill('#newStudentName', '학생 2');
    await page.fill('#newStudentId', 'Test-123');
    await page.click('#issueStudentBtn');
    await page.waitForSelector('#issueNotice.bad');
    await page.click('#generateStudentId');
    assert.match(await page.inputValue('#newStudentId'), /^[a-f0-9]{12}$/);
    await page.click('#issueStudentBtn');
    await page.waitForSelector('#issueNotice.good');
    assert.equal(await page.textContent('#studentCount'), '학생 2명');
    await page.click('#studentManager summary');
    const target = page.locator('#studentRoster tbody tr').first();
    const ref = await target.locator('td').nth(1).innerText();
    page.once('dialog', d => d.dismiss());
    await target.locator('button').click();
    page.once('dialog', d => d.accept('wrong'));
    await target.locator('button').click();
    await page.waitForSelector('#deleteNotice.bad');
    assert.equal(await page.textContent('#studentCount'), '학생 2명');
    page.once('dialog', d => d.accept(ref));
    await target.locator('button').click();
    await page.waitForSelector('#deleteNotice.good');
    assert.equal(await page.textContent('#studentCount'), '학생 1명');
    assert.doesNotMatch(await page.textContent('#studentRoster'), /테스트 학생/);
    assert.match(await page.textContent('#studentRoster'), /학생 2/);
    await page.click('#refreshAdminSheetBtn');
    await page.click('#logoutBtn');
    await page.waitForSelector('#studentAccessId');
    await page.fill('#studentAccessId','ABC_123');
    await page.click('#loginBtn');
    await page.waitForSelector('#wordTab.active');
    assert.match(await page.textContent('#wordRecent'), /1~1번.*100점/);
    assert.match(await page.textContent('#noteCount'), /0문항/);
    await page.click('[data-tab="wordPracticeTab"]');
    await page.selectOption('#wordPracticeGradeSelect', '중1');
    await page.selectOption('#wordPracticeTextbookSelect', '미래엔(문) / 영어1');
    await page.waitForFunction(() => document.querySelector('#wordPracticeNotice').textContent.includes('중1 미래엔(문) 1과:'));
    await page.fill('#wordPracticeName', '학생 가');
    await page.fill('#wordPracticeStart', '1');
    await page.fill('#wordPracticeEnd', '1');
    await page.click('#startWordPracticeBtn');
    const nextPractice = () => page.click('#nextWordPracticeBtn');
    const practiceAnswer = async value => {
      await page.fill('#wordPracticeAnswer', value);
      await page.press('#wordPracticeAnswer','Enter');
    };
    for (let round = 0; round < 3; round++) await nextPractice();
    for (const answer of ['좋은', 'nice', 'nice']) {
      await practiceAnswer(answer === '좋은' ? '틀린뜻' : 'niec');
      await page.waitForSelector('#wordPracticeFeedback.bad');
      await practiceAnswer(answer); // copying
      await nextPractice();
      await practiceAnswer(answer); // required retry in this session
      await nextPractice();
    }
    assert.match(await page.textContent('#wordPracticeQuestion'), /첫 시도 0점.*최초 오답 3문항.*완료율 100%/s);
    assert.match(await page.textContent('#noteSummary'), /1회 정답 0문항/);
    assert.match(await page.textContent('#noteCount'), /3문항/);
    await page.click('#practiceMissedBtn');
    await practiceAnswer('좋운');
    await page.waitForSelector('#wordPracticeFeedback.retry');
    assert.doesNotMatch(await page.textContent('#wordPracticeFeedback'), /좋은/);
    for (const answer of ['좋은', 'nice', 'nice']) {
      await practiceAnswer(answer);
      await nextPractice();
    }
    assert.match(await page.textContent('#wordPracticeQuestion'), /첫 시도 100점/);
    assert.match(await page.textContent('#wordPracticeRecent'), /1~1번.*0점/);
    assert.match(await page.textContent('#noteSummary'), /1회 정답 3문항/);
    await page.reload();
    await page.waitForSelector('#wordTab.active');
    assert.match(await page.textContent('#wordRecent'), /1~1번.*100점/);
    assert.match(await page.textContent('#noteSummary'), /1회 정답 3문항/);
    await page.click('#retryAll');
    let heard = false;
    for (let i = 0; i < 3; i++) {
      const type = await page.textContent('#wordType');
      if (type.includes('듣기')) {
        heard = true;
        await page.click('#playWordTestBtn');
      }
      await submit(type === '영어 → 한글' ? '좋은' : 'nice');
      await page.click('#nextWordBtn');
    }
    assert.equal(heard, true);
    await page.reload();
    await page.waitForSelector('#wordTab.active');
    assert.match(await page.textContent('#noteCount'), /0문항/);
    assert.match(await page.textContent('#noteSummary'), /학습 완료 3문항/);
    await page.click('[data-tab="adminTab"]');
    assert.match(await page.textContent('#adminDrilldown'), /Word Practice.*첫 시도 0점/s);
    assert.match(await page.textContent('#adminDrilldown'), /Word 재시험/);
    // An error in the test's multiple-choice direction keeps its choices in practice.
    await page.click('[data-tab="wordTab"]');
    await page.waitForSelector('#wordNotice.good');
    await page.fill('#studentName', '학생 가');
    await page.fill('#wordStart', '1');
    await page.fill('#wordEnd', '1');
    await page.click('#startWordBtn');
    await submit(correct);
    await page.click('#nextWordBtn');
    await page.locator('#choiceList button').filter({ hasNotText: /^able$/ }).first().click();
    await page.click('#nextWordBtn');
    await page.click('[data-tab="wordPracticeTab"]');
    await page.click('#retryAll');
    const choices = page.locator('#wordPracticeChoices button');
    assert.equal(await choices.count(), 4);
    await choices.filter({ hasNotText: /^able$/ }).first().click();
    await practiceAnswer('able');
    await nextPractice();
    await choices.filter({ hasText: /^able$/ }).click();
    await nextPractice();
    assert.match(await page.textContent('#wordPracticeQuestion'), /첫 시도 0점/);
    assert.match(await page.textContent('#noteCount'), /1문항/);
    assert.match(await page.textContent('#noteSummary'), /1회 정답 0문항/);
    await page.click('#practiceNotesBtn');
    assert.equal(await page.isVisible('#noteRows'), true);
    await require('./passage-browser.js')(page);
    assert.equal(await page.evaluate(() => !!window.ENGLISH_PASSAGE_BUNDLE), false);
    await page.click('#logoutBtn');
    await page.click('#adminMode');
    await page.fill('#adminPassword','valid');
    await page.click('#adminLoginBtn');
    await page.waitForSelector('#wordReviewPanel');
    assert.match(await page.textContent('#adminDrilldown'), /영어 순서.*한글 순서.*Listening Practice \(normal\)/s);
    assert.match(await page.locator('.review-card').first().textContent(), /학생 가.*연습/s);
    await page.locator('[data-grade="accept"]').first().click();
    await page.waitForSelector('#reviewNotice.good');
    assert.match(await page.textContent('#reviewStudents'), /1회 정답 1/);
    await verifyDirectWordBooks(page);
    await require('./passage-browser.js')(page);
    assert.deepEqual(errors, []);
    console.log('PASS login, first answers, mixed review, audio, choices, restore and admin decisions');
  } finally { await browser.close(); }
})();
