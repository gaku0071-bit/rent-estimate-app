import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const python = path.join(root, 'runtime/python/python.exe');
const extracted = spawnSync(python, ['-c', `
import ast, json
from pathlib import Path
tree = ast.parse(Path('automation/capture_chrome_mac.py').read_text(encoding='utf-8-sig'))
conditions = {'stations': ['南北線:麻生'], 'submitSearch': True}
fn = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'apply_realpro_conditions')
script = next(n for n in ast.walk(fn) if isinstance(n, ast.JoinedStr) and any(isinstance(v, ast.Constant) and 'const conditions =' in str(v.value) for v in n.values))
print(json.dumps(eval(compile(ast.Expression(script), '<script>', 'eval')), ensure_ascii=True))
`], { cwd: root, encoding: 'utf8' });
assert.equal(extracted.status, 0, extracted.stderr);
const script = JSON.parse(extracted.stdout);
assert.ok(!script.includes('XMLHttpRequest'), 'No blocking network request');

async function run(mode) {
  const saved = [], submitted = [], requests = [];
  const form = { appendChild: input => saved.push(input), submit: () => submitted.push(true) };
  const document = {
    title: 'fixture', forms: [form], body: { innerText: '', ...form },
    documentElement: { dataset: {} },
    getElementById: () => form,
    createElement: () => ({}), querySelectorAll: () => [],
    querySelector: selector => selector === '.go_search_submit' ? { click: () => submitted.push(true) } : null,
  };
  let pendingTimer;
  const context = {
    document, location: { href: 'https://www.realnetpro.com/main.php' },
    CSS: { escape: value => value }, Event: class {}, AbortController,
    setTimeout: (fn, ms) => {
      if (ms === 8000) { pendingTimer = setTimeout(fn, 20); return pendingTimer; }
      return setTimeout(fn, ms);
    }, clearTimeout,
    fetch: async (url, options) => {
      requests.push({ url, options });
      if (mode === 'timeout') return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
      return { ok: mode !== 'http-error', text: async () => mode === 'invalid' ? '<html>login</html>' : JSON.stringify({ route: { station: [{ StationName: '麻生', StationCode7: '1234567' }] } }) };
    },
  };
  let error, result;
  try { result = JSON.parse(await vm.runInNewContext(script, context)); } catch (e) { error = e; }
  await new Promise(resolve => setTimeout(resolve, 130));
  return { error, result, saved, submitted, requests };
}
const ok = await run('ok');
assert.equal(ok.error, undefined);
assert.equal(ok.result.submitted, true);
assert.equal(ok.submitted.length, 1);
assert.ok(ok.saved.some(input => input.name === 'station_id[]' && input.value === '1234567'));
assert.equal(ok.requests[0].options.credentials, 'same-origin');
for (const mode of ['timeout', 'http-error', 'invalid']) {
  const failure = await run(mode);
  assert.match(failure.error?.message || '', /検索は実行していません/);
  assert.equal(failure.submitted.length, 0);
}
console.log('PASS: station success, bounded timeout, HTTP error, invalid payload; failures never submit search.');
