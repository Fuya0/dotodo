/*
 * 今日清单的交互：添加、勾选、编辑、键盘、删除撤销、排序。
 * 这些行为在验收清单里原本只能靠肉眼，这里让它们可以被自动重放。
 */

const input = q('#todoInput');
const form = q('#todoForm');
const startCount = rows().length;

check('演示数据已经渲染出来', startCount > 0, `实际 ${startCount} 行`);
check('标题栏没有出现提示条', q('#runtimeWarning').hidden);

/* ---------- 添加 ---------- */

input.value = '写周报';
form.requestSubmit();
await expect('添加后列表多一行', () => rows().length === startCount + 1);
check('新任务出现在列表底部', rowTexts().at(-1) === '写周报', rowTexts().at(-1));
check('添加后输入框被清空', input.value === '');

const addedRow = rows().at(-1);
const progressAfterAdd = text('#progressLabel');

/* ---------- 勾选 ---------- */

addedRow.querySelector('.check-button').click();
await expect('勾选后该行标记为完成', () => rows().at(-1).classList.contains('completed'));
check('勾选后进度标签变化', text('#progressLabel') !== progressAfterAdd,
  `添加后 ${progressAfterAdd}，勾选后 ${text('#progressLabel')}`);
check('完成项的勾选框带 aria-pressed', rows().at(-1).querySelector('.check-button').getAttribute('aria-pressed') === 'true');

/* ---------- 双击编辑：提交 ---------- */

rows()[0].querySelector('.todo-text').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
await expect('双击进入行内编辑', () => Boolean(rows()[0].querySelector('.edit-input')));

const editor = rows()[0].querySelector('.edit-input');
const originalText = editor.value;
editor.value = '改过的内容';
for (const key of ['Enter', 'Escape']) {
  const composingKey = new KeyboardEvent('keydown', { key, isComposing: true, bubbles: true, cancelable: true });
  editor.dispatchEvent(composingKey);
  check(`组词时 ${key} 由候选框处理，不结束行内编辑`,
    !composingKey.defaultPrevented && document.activeElement === editor && editor.isConnected);
}
press(editor, 'Enter');
await expect('Enter 提交编辑', () => rowTexts()[0] === '改过的内容', () => rowTexts()[0]);

/* ---------- 双击编辑：取消 ---------- */

rows()[0].querySelector('.todo-text').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
await expect('再次进入编辑', () => Boolean(rows()[0].querySelector('.edit-input')));
const cancelEditor = rows()[0].querySelector('.edit-input');
cancelEditor.value = '这段不该被保存';
press(cancelEditor, 'Escape');
await expect('Escape 放弃修改', () => !rows()[0].querySelector('.edit-input'));
check('取消后原文不变', rowTexts()[0] === '改过的内容', rowTexts()[0]);
check('原始内容确实被记住了', originalText.length > 0);

/* ---------- 键盘操作 ---------- */

const firstRow = rows()[0];
const wasCompleted = firstRow.classList.contains('completed');
press(firstRow, ' ');
await expect('Space 切换完成状态', () => rows()[0].classList.contains('completed') !== wasCompleted);
press(rows()[0], ' ');

press(rows()[0], 'F2');
await expect('F2 进入编辑', () => Boolean(rows()[0].querySelector('.edit-input')));
press(rows()[0].querySelector('.edit-input'), 'Escape');
await expect('Escape 退出编辑', () => !rows()[0].querySelector('.edit-input'));

/* ---------- 排序 ---------- */

const beforeReorder = rowTexts().slice(0, 3);
press(rows()[0], 'ArrowDown', { altKey: true });
await expect('Alt+↓ 把第一行下移一位',
  () => rowTexts()[0] === beforeReorder[1] && rowTexts()[1] === beforeReorder[0],
  () => rowTexts().slice(0, 3).join(' | '));

/* ---------- 拖拽手柄要够得着 ---------- */

// 这几条是一次真机验收换来的。手柄原来是 14px 宽（行宽的 4%）而且 opacity: 0，
// 只在你已经悬停到那一行时才淡入 —— 结果是用户找不到拖拽入口，会去抓行本身
// （行不能拖），反馈就是"拖不动、拖拽不灵敏"。
//
// 为什么原来的测试没抓到：下面的合成拖拽直接往手柄上 dispatch pointerdown，
// **绕过了命中测试**，所以它验的是"拖拽逻辑对不对"，而不是"人能不能抓到它"。
const dragProbe = rows()[0].querySelector('.drag-handle');
const dragProbeStyle = getComputedStyle(dragProbe);
const dragProbeRect = dragProbe.getBoundingClientRect();

check('拖拽手柄默认就看得见（淡显），不必先把鼠标移上去找它',
  Number(dragProbeStyle.opacity) > 0,
  `opacity=${dragProbeStyle.opacity}`);
check('拖拽手柄的命中区够宽（至少 18px）',
  dragProbeRect.width >= 18,
  `宽=${Math.round(dragProbeRect.width)}px，行宽=${Math.round(rows()[0].getBoundingClientRect().width)}px`);
// 前两条实测能抓住旧状态（内联强制成 opacity:0 / 宽 14px 之后立刻变红）。
// 第三条抓不到那两条的情况 —— opacity 不影响命中测试 —— 它防的是另一种坏法：
// 手柄被别的元素盖住、或者尺寸塌成 0。三者的分工写在这里，免得以后有人
// 以为"命中了就说明看得见"。
check('拖拽手柄的中心点真的能命中它自己（没有被别的元素盖住）',
  (() => {
    const hit = document.elementFromPoint(
      dragProbeRect.left + dragProbeRect.width / 2,
      dragProbeRect.top + dragProbeRect.height / 2
    );
    return hit !== null && (hit === dragProbe || dragProbe.contains(hit));
  })(),
  '手柄中心点上命中的是别的元素');

/* ---------- 指针拖拽 ---------- */
// 拖拽是本项目里状态最多的一段（pointerdown → move → up，外加 cancel/leave 分支），
// 按 Alt+↓ 走的是另一条代码路径，不能代替它。

const beforeDrag = rowTexts().slice(0, 3);
const countBeforeDrag = rows().length;
const dragHandle = rows()[0].querySelector('.drag-handle');
const thirdRow = rows()[2];
const handleRect = dragHandle.getBoundingClientRect();
const thirdRect = thirdRow.getBoundingClientRect();

dragHandle.dispatchEvent(new PointerEvent('pointerdown', {
  bubbles: true, cancelable: true, button: 0, pointerId: 7,
  clientY: handleRect.top + handleRect.height / 2
}));
check('拖拽开始后该行带 dragging 类', rows()[0].classList.contains('dragging'));

window.dispatchEvent(new PointerEvent('pointermove', {
  bubbles: true, pointerId: 7, clientY: thirdRect.bottom - 2
}));
check('拖过目标行时出现落点提示', qa('.todo-row.drag-over').length === 1,
  `实际 ${qa('.todo-row.drag-over').length}`);

window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7 }));
await expect('拖拽松手后顺序真的变了', () => rowTexts()[0] !== beforeDrag[0],
  () => rowTexts().slice(0, 3).join(' | '));
check('拖拽结束后没有残留的拖拽状态', qa('.todo-row.dragging').length === 0);
check('拖拽结束后没有残留的落点提示', qa('.todo-row.drag-over').length === 0);
check('拖拽没有丢掉任何任务', rows().length === countBeforeDrag, `${rows().length} vs ${countBeforeDrag}`);

/* ---------- 拖到「第几行」就落到第几位 ---------- */
// 真机验收报过：「我 1 和 3 换位，结果是 1 和 2 换位」。
// 旧规则要求指针越过目标行的**中线**才算插到它后面，所以瞄准第 3 行的上半部分
// 会变成"插到第 3 行之前"。现在改成：指针落在哪一行，就插到那一行的后面或前面
// （按拖动方向），于是"拖到第 3 行"就是"落到第 3 位"。

const textsBefore = rowTexts();
const fromText = textsBefore[0];
const targetText = textsBefore[2];
const ontoHandle = rows()[0].querySelector('.drag-handle');
const ontoHandleRect = ontoHandle.getBoundingClientRect();
// 刻意瞄准第 3 行的**上半部分**：旧规则在这里就会错位。
const targetRect = rows()[2].getBoundingClientRect();

ontoHandle.dispatchEvent(new PointerEvent('pointerdown', {
  bubbles: true, cancelable: true, button: 0, pointerId: 9,
  clientY: ontoHandleRect.top + ontoHandleRect.height / 2
}));
window.dispatchEvent(new PointerEvent('pointermove', {
  bubbles: true, pointerId: 9, clientY: targetRect.top + 6
}));

check('瞄准第 3 行上半部分时，落点线画在第 3 行的下边',
  q('.todo-row.drag-over-after') !== null &&
  q('.todo-row.drag-over-after').querySelector('.todo-text').textContent === targetText,
  `drag-over-after 在「${q('.todo-row.drag-over-after')?.querySelector('.todo-text')?.textContent}」上`);

window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 9 }));

await expect('拖到第 3 行就真的落到第 3 位',
  () => rowTexts()[2] === fromText && rowTexts()[0] === textsBefore[1] && rowTexts()[1] === targetText,
  () => `现在是「${rowTexts().slice(0, 4).join("、")}」，期望「${textsBefore[1]}、${targetText}、${fromText}」`);

/* ---------- 拖到列表最底部 ---------- */
// 一次真机验收报的是"位置和实际替换的内容不一致、很不灵敏"。
// 原因是越过最后一个中点时返回了下标 length - 1：差一格，而且那个下标上还有行，
// 落点提示被画到"倒数第二行之前"，拖到底部等于没有任何反馈。
// 这里把整条路径走一遍：拖到最底 → 有末尾提示 → 松手后真的排到最后。

const textAtBottom = rowTexts()[rows().length - 1];
const textBeingMoved = rowTexts()[0];
const bottomHandle = rows()[0].querySelector('.drag-handle');
const bottomHandleRect = bottomHandle.getBoundingClientRect();
const listRect = q('#todoList').getBoundingClientRect();

bottomHandle.dispatchEvent(new PointerEvent('pointerdown', {
  bubbles: true, cancelable: true, button: 0, pointerId: 8,
  clientY: bottomHandleRect.top + bottomHandleRect.height / 2
}));
window.dispatchEvent(new PointerEvent('pointermove', {
  bubbles: true, pointerId: 8, clientY: listRect.bottom + 50
}));

check('拖到列表下方时出现「落到末尾」的提示',
  qa('.todo-row.drag-over-after').length === 1,
  `实际 ${qa('.todo-row.drag-over-after').length} 个`);

window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 8 }));

await expect('被拖的那一行真的排到了最后',
  () => rowTexts()[rows().length - 1] === textBeingMoved,
  () => `末行是「${rowTexts()[rows().length - 1]}」，期望「${textBeingMoved}」`);
check('原来的末行被顶到了倒数第二',
  rowTexts()[rows().length - 2] === textAtBottom,
  `倒数第二行是「${rowTexts()[rows().length - 2]}」，期望「${textAtBottom}」`);
check('落到末尾之后没有残留的落点提示',
  qa('.todo-row.drag-over, .todo-row.drag-over-end').length === 0);

/* ---------- 拖拽取消 ---------- */
// pointerleave 是「用户把行拖出列表」的取消路径，必须不改变顺序。

const beforeCancel = rowTexts();
const cancelHandle = rows()[0].querySelector('.drag-handle');
const cancelRect = cancelHandle.getBoundingClientRect();
cancelHandle.dispatchEvent(new PointerEvent('pointerdown', {
  bubbles: true, cancelable: true, button: 0, pointerId: 8,
  clientY: cancelRect.top + cancelRect.height / 2
}));
window.dispatchEvent(new PointerEvent('pointermove', {
  bubbles: true, pointerId: 8, clientY: rows()[2].getBoundingClientRect().bottom - 2
}));
q('#todoList').dispatchEvent(new PointerEvent('pointerleave', { bubbles: false, pointerId: 8 }));
check('拖出列表后立刻清掉落点提示', qa('.todo-row.drag-over').length === 0);
window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 8 }));
check('取消拖拽后顺序不变', rowTexts().join('|') === beforeCancel.join('|'));

/* ---------- 拖拽中窗口失焦（验收清单 2.19） ---------- */

// 拖着行的时候按 Alt+Tab 切走，窗口会收到 blur。这时必须取消拖拽，
// 否则回来之后会留下一个永远不消失的高亮残影。
const blurHandle = rows()[0].querySelector('.drag-handle');
const blurRect = blurHandle.getBoundingClientRect();
blurHandle.dispatchEvent(new PointerEvent('pointerdown', {
  bubbles: true, cancelable: true, button: 0, pointerId: 31,
  clientY: blurRect.top + blurRect.height / 2
}));
check('拖拽已经开始', rows()[0].classList.contains('dragging'));

window.dispatchEvent(new Event('blur'));
check('窗口失焦会取消拖拽', qa('.todo-row.dragging').length === 0);
check('失焦取消之后没有留下落点提示', qa('.todo-row.drag-over').length === 0);

const blurOrder = rowTexts();
window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 31 }));
await sleep(200);
check('失焦取消之后松手不会重排', rowTexts().join('|') === blurOrder.join('|'));

/* ---------- 删除与撤销 ---------- */

const beforeDelete = rowTexts();
const countBeforeDelete = rows().length;
press(rows()[0], 'Delete');
await expect('Delete 删除当前行', () => rows().length === countBeforeDelete - 1);
check('删掉的是当前第一行', rowTexts()[0] === beforeDelete[1], rowTexts()[0]);

await expect('撤销条出现', () => !q('#undoBar').hidden);
check('撤销条自带倒计时动画',
  getComputedStyle(q('#undoProgress')).animationName === 'undo-countdown',
  getComputedStyle(q('#undoProgress')).animationName);

q('#undoButton').click();
await expect('撤销后任务恢复', () => rows().length === countBeforeDelete);
check('撤销后回到原来的位置', rowTexts()[0] === beforeDelete[0], rowTexts()[0]);
await expect('撤销条消失', () => q('#undoBar').hidden);

/* ---------- 界面上不该出现的东西 ---------- */

check('任务行上没有「延续」角标', qa('.continue-badge').length === 0);
check('底部没有快捷键提示', q('.tab-hint') === null);
check('输入框的 maxlength 是 240', input.getAttribute('maxlength') === '240');

/* ---------- 边界输入（验收清单 2.2 / 2.3） ---------- */

const countBeforeBlank = rows().length;
input.value = '   ';
form.requestSubmit();
await sleep(200);
check('只输入空白不会添加任务', rows().length === countBeforeBlank, `${rows().length} 行`);
// 应用有意**不**清空：没有东西可加，把用户刚敲的空格抹掉反而意外。
check('空白提交后输入框保持原样', input.value === '   ', JSON.stringify(input.value));
input.value = '';

// maxlength 是浏览器在**用户编辑**时生效的，直接用 `.value =` 赋值绕不过去，
// 所以走真实的编辑管线（execCommand），否则这条断言是假的。
input.focus();
input.value = '';
document.execCommand('insertText', false, '字'.repeat(300));
check('输入 300 个字符只会留下 240 个', input.value.length === 240, String(input.value.length));
input.value = '';
input.blur();

/* ---------- 失焦提交（验收清单 2.7） ---------- */

rows()[0].querySelector('.todo-text').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
await expect('进入编辑等待失焦', () => Boolean(rows()[0].querySelector('.edit-input')));
const blurEditor = rows()[0].querySelector('.edit-input');
blurEditor.value = '失焦时提交的内容';
blurEditor.dispatchEvent(new FocusEvent('blur'));
await expect('失去焦点视为提交', () => rowTexts()[0] === '失焦时提交的内容', () => rowTexts()[0]);

/* ---------- 方向键移动焦点与游标式 tabindex（验收清单 2.11） ---------- */

rows()[0].focus();
press(rows()[0], 'ArrowDown');
check('↓ 把焦点移到下一行', document.activeElement === rows()[1],
  document.activeElement?.className ?? 'null');
press(rows()[1], 'ArrowUp');
check('↑ 把焦点移回上一行', document.activeElement === rows()[0],
  document.activeElement?.className ?? 'null');

const tabbable = rows().filter((row) => row.tabIndex === 0);
check('同一时刻只有一行能被 Tab 命中', tabbable.length === 1, `${tabbable.length} 行`);
check('能被 Tab 命中的就是当前焦点所在行', tabbable[0] === document.activeElement);

/* ---------- 连续删除只保留最近一次撤销（验收清单 2.15） ---------- */

const beforeTwoDeletes = rowTexts();
press(rows()[0], 'Delete');
await expect('第一次删除生效', () => rows().length === beforeTwoDeletes.length - 1);
press(rows()[0], 'Delete');
await expect('第二次删除生效', () => rows().length === beforeTwoDeletes.length - 2);

q('#undoButton').click();
await expect('撤销只恢复最近一次删除', () => rows().length === beforeTwoDeletes.length - 1,
  () => `${rows().length} 行`);
check('恢复的是第二次删掉的那条', rowTexts().includes(beforeTwoDeletes[1]), rowTexts()[0]);
check('第一次删掉的那条没有被恢复', !rowTexts().includes(beforeTwoDeletes[0]));

// 恢复的位置是「删除它时它所在的位置」，不是它最初的位置：
// 第一次删除让第二条前移到了 index 0，所以第二次删除记录的下标就是 0。
check('恢复到删除时所在的位置（此时是第一位）', rowTexts()[0] === beforeTwoDeletes[1], rowTexts()[0]);

return results;
