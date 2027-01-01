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
  await page.waitForSelector('#wordPracticeTab.active');
  {
    const prefix = 'wordPractice';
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
    const button = '#startWordPracticeBtn';
    await page.fill('#wordPracticeName', '단어장 확인');
    await page.fill('#' + prefix + 'Start', '1');
    await page.fill('#' + prefix + 'End', '99999');
    await page.click(button);
    await page.waitForSelector('#' + prefix + 'Notice.bad');
    assert.match(await page.textContent('#' + prefix + 'Notice'), /1~\d+/);
    await page.fill('#' + prefix + 'End', '5');
    await page.click(button);
    assert.equal(await page.textContent('#' + prefix + 'Progress'), '1 / 5');
  }
  console.log('PASS direct file opening, Word Practice, ' + expected.length + ' books and range checks');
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
              if (body.action === 'listening') {
                const target = [...students.values()].find(s => s.userId === body.userId);
                if (!target) throw Error('unknown student');
                target.level = body.level;
                return { data: { level: body.level } };
              }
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
              if (body.action === 'reissue') {
                for (const [key, student] of students) {
                  if (student.userId === body.userId && student.ref === body.confirmRef) {
                    students.delete(key);
                    students.set(body.id, { ...student, loginId: body.id });
                    return { data: { reissued: true } };
                  }
                }
                throw Error('unknown student');
              }
              const userId = crypto.randomUUID();
              students.set(body.id, { name: body.name, loginId: body.id, level: body.level, userId, ref: userId.slice(0, 8), created: new Date().toISOString() });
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
    await page.goto('http://127.0.0.1:8877/');
    await page.waitForFunction(() => document.querySelector('.academy-seal img').naturalWidth > 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await page.click('#adminMode');
    await page.click('#passwordToggle');
    assert.equal(await page.getAttribute('#adminPassword', 'type'), 'text');
    await page.click('#passwordToggle');
    assert.equal(await page.getAttribute('#adminPassword', 'type'), 'password');
    for (const password of ['wrong','student']) {
      await page.fill('#adminPassword', password);
      await page.press('#adminPassword','Enter');
      await page.waitForSelector('#loginNotice.bad');
      assert.equal(await page.isVisible('main'), false);
    }
    await page.click('#studentMode');
    await page.fill('#studentAccessId','ABC_123');
    await page.click('#loginBtn');
    await page.waitForSelector('#wordPracticeTab.active');
    assert.equal(await page.locator('#wordTab, [data-tab="wordTab"]').count(), 0);
    assert.equal(await page.locator('[data-tab^="listening"]').count(), 1);
    await page.click('#subjectsToggle');
    assert.equal(await page.getAttribute('#subjectsToggle', 'aria-expanded'), 'true');
    await page.click('#subjectsToggle');
    assert.equal(await page.getAttribute('#subjectsToggle', 'aria-expanded'), 'false');
    await page.click('#subjectsToggle');
    await page.click('[data-tab="listeningTab"]');
    assert.equal(await page.getAttribute('#subjectsToggle', 'aria-expanded'), 'false');
    await page.waitForSelector('[data-listening-level="Basic"]:visible');
    await page.evaluate(async () => {
      await startListeningQuiz();
      await startListeningPractice();
      if (listeningSession || listeningPracticeSession) throw Error('Unassigned listening session started');
    });
    assert.equal(await page.locator('[data-listening-level]:visible').count(), 1);
    assert.equal(await page.locator('#listeningTab select[id*="Level"]').count(), 0);
    // Historical tests remain reviewable without a Word Test tab.
    await page.evaluate(() => localStorage.setItem('english_attempts', JSON.stringify([{
      id: 'old', user_id: 'student1', kind: 'exam.results',
      payload: { name: '학생 가', book: '0단계 단어', mode: 'Word Test', total: 2, correct: 0, takenAt: '2026-10-02',
        wrongAnswers: ['able','abroad'].map(question => ({question, type:'영어 → 한글', answer:'뜻', userAnswer:'검토할답안'})) }
    }])));
    await page.reload();
    await page.waitForSelector('#wordPracticeTab.active');
    assert.match(await page.textContent('#noteCount'), /2문항/);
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
    const target = page.locator('#studentRoster tbody tr').filter({ hasText: '테스트 학생' });
    assert.ok(await page.locator('#studentRoster').evaluate(node => node.scrollWidth <= node.clientWidth));
    assert.equal(await target.locator('td').nth(1).innerText(), 'test-123');
    const ref = await target.locator('td').nth(2).innerText();
    assert.equal(await target.locator('select').inputValue(), 'Basic');
    await target.locator('select').selectOption('Hard');
    await page.waitForSelector('#levelNotice.good');
    await page.click('#refreshAdminSheetBtn');
    await page.waitForFunction(() => document.querySelector('#studentRoster select')?.value === 'Hard');
    assert.equal(await page.locator('#studentRoster select').nth(1).inputValue(), 'Basic');
    page.once('dialog', d => {
      page.once('dialog', confirmation => confirmation.accept());
      return d.accept('new-1234');
    });
    await target.getByText('ID 재지정').click();
    await page.waitForSelector('#studentRoster td:text("new-1234")');
    assert.equal(await target.locator('td').nth(2).innerText(), ref);
    const remove = target.getByText('계정 삭제');
    page.once('dialog', d => d.dismiss());
    await remove.click();
    page.once('dialog', d => d.accept('wrong'));
    await remove.click();
    await page.waitForSelector('#deleteNotice.bad');
    assert.equal(await page.textContent('#studentCount'), '학생 2명');
    page.once('dialog', d => d.accept(ref));
    await remove.click();
    await page.waitForSelector('#deleteNotice.good');
    assert.equal(await page.textContent('#studentCount'), '학생 1명');
    assert.doesNotMatch(await page.textContent('#studentRoster'), /테스트 학생/);
    assert.match(await page.textContent('#studentRoster'), /학생 2/);
    await page.click('#refreshAdminSheetBtn');
    await page.click('#logoutBtn');
    await page.waitForSelector('#studentAccessId');
    await page.fill('#studentAccessId','ABC_123');
    await page.click('#loginBtn');
    await page.waitForSelector('#wordPracticeTab.active');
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
    await page.waitForSelector('#wordPracticeTab.active');
    assert.match(await page.textContent('#noteSummary'), /1회 정답 3문항/);
    await page.click('#retryAll');
    for (const answer of ['좋은', 'nice', 'nice']) {
      await practiceAnswer(answer);
      await nextPractice();
    }
    await page.reload();
    await page.waitForSelector('#wordPracticeTab.active');
    assert.match(await page.textContent('#noteCount'), /0문항/);
    assert.match(await page.textContent('#noteSummary'), /학습 완료 3문항/);
    await page.click('[data-tab="adminTab"]');
    assert.match(await page.textContent('#adminDrilldown'), /Word Practice.*첫 시도 0점/s);
    await page.evaluate(() => {
      const attempts = JSON.parse(localStorage.getItem('english_attempts'));
      attempts.unshift({user_id:'student1',id:'legacy-choice',kind:'exam.results',payload:{
        book:'0단계 단어',name:'학생 가',total:1,correct:0,takenAt:'2026-10-03',
        wrongAnswers:[{type:'한글 → 영어',question:'~할 수 있는',answer:'able',userAnswer:'add'}]
      }});
      localStorage.setItem('english_attempts',JSON.stringify(attempts));
    });
    await page.reload();
    await page.waitForSelector('#wordPracticeTab.active');
    await page.click('#retryBook');
    await page.waitForSelector('#wordPracticeChoices button');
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
    assert.match(await page.textContent('#adminDrilldown'), /영어 순서.*한글 순서.*Listening · Basic/s);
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
