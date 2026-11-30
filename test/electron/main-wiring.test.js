const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/**
 * 组合根的接线约束。
 *
 * `src/main.js` 是唯一没法用 Node 单测覆盖的文件：它一被 require 就要求 Electron。
 * 但里面有几条**顺序和成对关系**是硬约束，写错了只有真机跑起来才发现，
 * 而且往往只在某个平台上才发作。这里用文本断言把它们钉住。
 *
 * 这类断言不如行为测试可靠（改个写法就可能失效），所以只保留真正踩过的坑，
 * 不为"写法好看"加规则。
 */

const main = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'main.js'), 'utf8');

test('Dock、再次启动和壳层唤回共用同一入口，复用窗口控制器的桌面焦点处理', () => {
  assert.match(main, /app\.on\('activate', showAppWindow\)/);
  assert.match(main, /app\.on\('second-instance', showAppWindow\)/);
  assert.match(main, /showWindow: showAppWindow/);
  const wake = main.match(/function showAppWindow\(\)[\s\S]*?\n\}/)?.[0];
  assert.ok(wake);
  assert.match(wake, /isDestroyed\(\)/);
  assert.match(wake, /createAppWindow\(\)/);
  assert.match(wake, /\.load\(\)/);
  assert.match(wake, /windowController\.show\(\)/);
});

test('退出时三个控制器都被处置', () => {
  const willQuit = main.match(/app\.on\('will-quit',[\s\S]*?\n\}\);/);
  assert.ok(willQuit, '找不到 app.on(\'will-quit\') 处理器。');
  for (const dispose of ['ipcRegistration', 'shellController', 'windowController']) {
    assert.match(willQuit[0], new RegExp(`${dispose}\\?\\.dispose\\(\\)`), `退出时没有处置 ${dispose}`);
  }
});

test('零点轮转失败时仍广播快照以呈现 dirty 状态', () => {
  const check = main.match(/function checkCurrentDay\(\)[\s\S]*?\n\}/);
  assert.ok(check, '找不到当天校正处理器。');
  assert.match(check[0], /finally\s*\{[\s\S]*broadcastSnapshot\(\)/);
  assert.match(main, /createDayRolloverScheduler/);
  assert.match(main, /powerMonitor/);
});

test('壳层初始化发生在窗口创建之后', () => {
  // bindWindow 需要窗口已经存在；initialize 还会顺便在托盘创建失败时记警告。
  const initialize = main.indexOf('createAppWindow();');
  const shellBoot = main.indexOf('shellController.initialize()');
  assert.ok(initialize > 0 && shellBoot > 0);
  assert.ok(initialize < shellBoot, '窗口要在壳层初始化之前建好');
});

test('IPC 注册晚于状态准备与窗口创建', () => {
  // 早于窗口创建不会立刻出错，但早于引擎创建会让所有 handler 拿到 null。
  const engineCreation = main.indexOf('createDailyTodoEngine(');
  const ipcRegistration = main.indexOf('ipcRegistration = registerIpc(');
  assert.ok(engineCreation > 0 && ipcRegistration > 0);
  assert.ok(engineCreation < ipcRegistration, '引擎必须先于 IPC 注册');
});

test('托盘改设置之后会主动把快照推给界面', () => {
  // 托盘菜单不经过渲染进程。少了这次推送，用户在托盘里切了「置顶」，
  // 设置面板会一直显示旧值，直到别的原因触发一次重绘。
  const shellIntent = main.match(/async function handleShellIntent[\s\S]*?\n\}/);
  assert.ok(shellIntent, '找不到 handleShellIntent。');
  assert.match(shellIntent[0], /broadcastSnapshot\(\)/);
  assert.match(main, /window\.webContents\.send\(SNAPSHOT_CHANNEL/);
});

test('渲染进程会订阅主进程推来的快照', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'renderer', 'app.js'), 'utf8');
  assert.match(app, /window\.dotodo\.onSnapshot\(applySnapshot\)/);
});

test('冒烟模式会汇报壳层启动结果', () => {
  // tools/ui-check.js 靠这一行断言托盘在真实 Electron 里建起来了。
  assert.match(main, /DOTODO_SHELL_BOOT/);
});

test('窗口作为普通悬浮窗口启动即见，不挂桌面层', () => {
  // 1.0.1 实测：挂到 Windows 桌面层后，窗口贴在桌面被普通窗口遮挡（双击后
  // 「找不到」），而且输入法候选框错位到主屏左上角。改为普通悬浮窗口解决两者。
  assert.match(main, /const desktopLayer = null;/);
});

test('窗口控制器拿到桌面层，并且挂载结果会留下日志', () => {
  const createWindow = main.match(/function createAppWindow\(\)[\s\S]*?\n\}/);
  assert.ok(createWindow, '找不到 createAppWindow。');
  assert.match(createWindow[0], /^\s+desktopLayer,$/m, '窗口控制器需要拿到桌面层');
  // 挂不上是正常降级，但「为什么没贴上」必须能从日志回答，否则是彻底静默的。
  assert.match(createWindow[0], /onDesktopAttachment: \(outcome\) => \{/);
});

test('IPC 拿到桌面适配器，且它只做补焦点这一件事', () => {
  assert.match(main, /desktop: createDesktopAdapter\(\)/);
  assert.match(main, /focus: \(\) => windowController\.focusDesktop\(\)/);
});

test('渲染进程点窗口时会请求补焦点', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'renderer', 'app.js'), 'utf8');
  // 挂进桌面之后点它不会有键盘；这一下请求就是唯一的补救入口。
  assert.match(app, /document\.addEventListener\('mousedown',[\s\S]*?\}, true\);/);
  assert.match(app, /window\.dotodo\.requestDesktopFocus\(\)/);
});
