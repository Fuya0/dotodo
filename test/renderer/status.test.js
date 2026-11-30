const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('an older status response cannot overwrite the latest runtime warning', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../../src/renderer/app.js'), 'utf8');
  const refresh = source.match(/async function refreshStatus\(\) \{[\s\S]*?\n\}/)[0];
  const pending = [];
  const warning = { hidden: true, textContent: '' };
  const context = vm.createContext({
    dom: { warning },
    window: { dotodo: { getStatus: () => new Promise(resolve => pending.push(resolve)) } }
  });
  vm.runInContext(`let statusRequestRevision = 0; ${refresh}`, context);
  const older = vm.runInContext('refreshStatus()', context);
  const newer = vm.runInContext('refreshStatus()', context);
  pending[1]({ warnings: ['最新保存失败'] });
  await newer;
  pending[0]({ warnings: [] });
  await older;
  assert.equal(warning.textContent, '最新保存失败');
  assert.equal(warning.hidden, false);
});

// Load the browser entry with a small DOM boundary; use its real tab and input listeners.
function loadRenderer(overrides = {}) {
  const node = () => Object.assign(new EventTarget(), {
    dataset: {}, classList: { toggle() {} }, setAttribute() {}, removeAttribute() {}
  });
  const tabs = ['today', 'history'].map(page => Object.assign(node(), { dataset: { page } }));
  const document = Object.assign(node(), {
    querySelector: node, querySelectorAll: () => tabs, createElement: node
  });
  const context = vm.createContext({
    ...require('../../src/renderer/view-model'), document,
    window: { dotodo: { getSnapshot: () => new Promise(() => {}), ...overrides } }
  });
  const run = source => vm.runInContext(source, context);
  run(fs.readFileSync(path.join(__dirname, '../../src/renderer/app.js'), 'utf8'));
  return { context, run, tabs };
}

for (const key of ['Enter', 'Escape']) {
  test(`行内编辑将输入法的 ${key} 留给候选框，普通按键仍提交或取消`, () => {
    const edits = [];
    const { context, run } = loadRenderer({ editTask: (...args) => { edits.push(args); } });
    const editor = Object.assign(context.document.createElement('input'), { focus() {}, select() {} });
    context.document.createElement = () => editor;
    context.findRow = () => ({ querySelector: () => ({ textContent: '原文', replaceWith() {} }) });
    run("beginEdit('id')");
    editor.value = '中文草稿';
    const press = (isComposing, keyCode = 0) => editor.dispatchEvent(Object.assign(
      new Event('keydown', { cancelable: true }), { key, isComposing, keyCode }));
    assert.equal(press(true), true, '不阻止输入法默认行为');
    assert.equal(press(false, 229), true, 'IME 结束边界同样留给输入法');
    assert.equal(run('state.editingId'), 'id');
    assert.deepEqual(edits, []);
    assert.equal(press(false), false);
    assert.equal(run('state.editingId'), null);
    assert.deepEqual(edits, key === 'Enter' ? [['id', '中文草稿']] : []);
  });
}

test('365 天 × 10 条历史：隐藏时不投影、不渲染，访问时使用最新快照', () => {
  const { context, run, tabs } = loadRenderer();
  let projections = 0;
  const derive = context.deriveHistoryView;
  context.deriveHistoryView = snapshot => { projections++; return derive(snapshot); };
  const painted = [];
  context.renderHistory = view => painted.push(view.days.flatMap(day => day.tasks));
  context.renderToday = context.renderSettings = () => {};
  const history = Array.from({ length: 365 }, (_, i) => ({
    date: new Date(Date.UTC(2025, 0, i + 1)).toISOString().slice(0, 10),
    tasks: Array.from({ length: 10 }, (_, j) => ({ id: `${i}-${j}`, text: '历史' }))
  }));
  context.snapshot = { activeDay: { date: '2026-01-01', tasks: [] }, history };
  const update = () => run('state.snapshot = snapshot; render()');
  update();
  update();
  assert.equal(projections, 0);
  assert.equal(painted.length, 0);
  tabs[1].dispatchEvent(new Event('click'));
  assert.equal(painted.at(-1).length, 3650);
  tabs[0].dispatchEvent(new Event('click'));
  history[0].tasks.pop();
  update();
  assert.equal(projections, 1);
  assert.equal(painted.length, 1);
  tabs[1].dispatchEvent(new Event('click'));
  assert.equal(painted.at(-1).length, 3649);
  history[0].tasks.pop();
  update();
  assert.equal(painted.at(-1).length, 3648, '历史页打开时快照仍即时更新');
});
