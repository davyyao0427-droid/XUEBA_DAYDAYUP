import { spawnSync } from 'node:child_process';
import { closeSync, copyFileSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const mode = process.argv[2];
if (mode !== 'mock' && mode !== 'server') throw Error('用法：node tools/codex/build-web.mjs mock|server');
const inputs = JSON.parse(readFileSync(path.join(root, 'tools/codex/inputs.json'), 'utf8'));
const creator = path.resolve(root, process.env.COCOS_CREATOR || inputs.cocosCreator.path);
const name = 'explore-' + mode;
const options = mode === 'server'
  ? 'configPath=' + path.join(root, 'tools/codex/build-server.json') + ';platform=web-desktop'
  : 'platform=web-desktop;debug=true;name=' + name + ';outputName=' + name;
const command = [creator, '--project', root, '--build', options];
if (process.platform === 'darwin') {
  // Electron child sandboxes cannot nest inside the macOS offline profile.
  command.splice(1, 0, '--no-sandbox');
  command.unshift('/usr/bin/sandbox-exec', '-p',
    '(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote unix-socket) (remote ip "localhost:*"))');
}
const build = path.join(root, 'build');
mkdirSync(build, { recursive: true });
const log = path.join(build, name + '.log');
console.log('构建 ' + name + '，日志 ' + log);
const fd = openSync(log, 'w');
let result;
try { result = spawnSync(command[0], command.slice(1), { cwd: root, stdio: ['ignore', fd, fd] }); }
finally { closeSync(fd); }
if (result.error) throw result.error;
if (![0, 36].includes(result.status) || !readFileSync(log, 'utf8').includes('build Task (' + name + ') Finished'))
  throw Error('Creator 构建失败，退出码 ' + result.status + '，详见 ' + log);
const entry = path.join(root, 'build', name, 'index.html');
if (!readFileSync(entry, 'utf8').includes('data-explore-mode="' + mode + '"'))
  throw Error('构建入口缺少预期的模式标记：' + entry);
if (mode === 'server')
  copyFileSync(path.join(root, 'tools/app/save-forest-selection.mjs'), path.join(path.dirname(entry), 'save-forest-selection.mjs'));
console.log('已生成 build/' + name + ' (' + mode + ')');
