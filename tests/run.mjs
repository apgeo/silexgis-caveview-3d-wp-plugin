#!/usr/bin/env node
// The checks that need no WordPress, in seconds: every PHP file parses on PHP 7.4 and 8.3, the
// trips proxy driven from its failing side, the JSON fault locator, the rule that keeps a
// configuration's addresses on the site (and the box's copy of it), what the enqueue hook prints
// inside script elements, the translations up to date, the journal stamp current, the rule a page
// asking for LochViewer is drawn with CaveView by, and the vendored LochViewer library byte for byte.
//
//   node tests/run.mjs
//
// PHP runs in Docker (php:7.4-cli and php:8.3-cli), so nothing but Node, Python 3 and Docker
// is needed on the machine. The WordPress check is separate: node tests/wp/check.mjs.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const plugin = join(root, 'plugin', 'silexgis-caveview-3d');
const python = process.platform === 'win32' ? 'python' : 'python3';
let failed = 0;

function run(name, command, args, input) {
  const r = spawnSync(command, args, { cwd: root, input, encoding: 'utf8', maxBuffer: 64 << 20 });
  const out = (r.stdout || '') + (r.stderr || '');
  const last = out.trim().split('\n').pop();
  const ok = r.status === 0;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}  — ${last}`);
  if (!ok) console.log(out.split('\n').filter((l) => /^FAIL|rror/.test(l)).slice(0, 20).join('\n'));
  return out;
}
const php = (image, ...args) => ['run', '--rm', '-v', `${root}:/w:ro`, image, 'php', ...args];

function phpFiles(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === 'vendor' ? [] : phpFiles(p);
    return n.endsWith('.php') ? [p] : [];
  });
}
const files = phpFiles(plugin).map((p) => '/w/' + p.slice(root.length + 1).split('\\').join('/'));

for (const image of ['php:7.4-cli', 'php:8.3-cli']) {
  run(`every plugin PHP file parses (${image})`, 'docker', ['run', '--rm', '-v', `${root}:/w:ro`, image, 'sh', '-c',
    files.map((f) => `php -l ${f} >/dev/null || exit 1`).join('; ') + `; echo ${files.length} files`]);
  run(`trips proxy (${image})`, 'docker', php(image, '/w/tests/trips-proxy.php'));
  run(`JSON fault locator (${image})`, 'docker', php(image, '/w/tests/json-fault.php'));
  run(`configuration addresses (${image})`, 'docker', php(image, '/w/tests/config-addresses.php'));
  run(`inline scripts (${image})`, 'docker', php(image, '/w/tests/inline-scripts.php'));
}
const verdicts = execFileSync('docker', php('php:7.4-cli', '/w/tests/config-addresses.php', '--json'), { encoding: 'utf8', maxBuffer: 64 << 20 });
run('the box\'s own address rule agrees with the save\'s', process.execPath, [join(root, 'tests', 'config-addresses-box.mjs')], verdicts);
run('translations up to date', python, [join(root, 'tools', 'build-translations.py'), '--check']);
run('journal stamp current', python, [join(root, 'tools', 'stamp-journal.py'), '--check']);
run('the viewer a page is drawn with', process.execPath, [join(root, 'tests', 'viewer-choice.mjs')]);

// The LochViewer library as its release lists it: every file of the checksums file there and
// unchanged, and nothing in the folder the list does not name.
{
  const main = readFileSync(join(plugin, 'silexgis-caveview-3d.php'), 'utf8');
  const release = /define\( 'SILEX_CE_LOCHVIEWER_BUILD', '([^']+)' \);/.exec(main)?.[1];
  const dir = join(plugin, 'vendor', 'dankez-caveview', release || '-');
  const walk = (d, at = '.') => readdirSync(d).flatMap((n) => statSync(join(d, n)).isDirectory() ? walk(join(d, n), `${at}/${n}`) : [`${at}/${n}`]);
  let verdict;
  try {
    const listed = readFileSync(`${dir}.SHA256SUMS`, 'utf8').trim().split('\n').map((l) => /^([0-9a-f]{64})\s+\*?(.+)$/.exec(l));
    const wrong = listed.filter((m) => !m || createHash('sha256').update(readFileSync(join(dir, m[2]))).digest('hex') !== m[1]);
    const extra = walk(dir).filter((f) => !listed.some((m) => m && m[2] === f));
    verdict = wrong.length || extra.length ? `FAIL ${wrong.length} changed, ${extra.length} not listed` : `${listed.length} files as released (${release})`;
  } catch (e) {
    verdict = 'FAIL ' + e.message;
  }
  const ok = !verdict.startsWith('FAIL');
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  the LochViewer library is the release's  — ${verdict}`);
}
for (const f of readdirSync(join(plugin, 'assets', 'js'))) {
  run(`${f} parses`, process.execPath, ['--check', join(plugin, 'assets', 'js', f)]);
}

console.log(failed ? `\n${failed} failed` : '\nall good');
process.exit(failed ? 1 : 0);
