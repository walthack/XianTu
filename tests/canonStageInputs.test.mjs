import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { books, canonStageInputs } from '../scripts/canon-stage-inputs.mjs';
import { axisInputs } from '../scripts/canon-axis-inputs.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'canon-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const gen = join(root, 'mod-kit/generated/deepseek-v4-flash');
  const dir = book => join(gen, book, 'stages');
  const base = join(root, 'src/modules/scenarioMods/builtins');
  const ids = JSON.parse(readFileSync('src/modules/scenarioMods/builtins/manifest.json')).ids;
  const write = (path, value) => writeFileSync(path, JSON.stringify(value));
  return { root, gen, dir, base, ids, write };
}

test('三书全缺时逐个核对 37 个成品，拒绝同数异名、重复、缺关和额外文件', t => {
  const { root, base, ids, write } = fixture(t);
  const file = id => join(base, 'data', id + '.json');
  mkdirSync(join(base, 'data'), { recursive: true });
  write(join(base, 'manifest.json'), { ids });
  for (const id of ids) write(file(id), { manifest: { id } });
  const result = canonStageInputs(root);
  assert.equal(result.fallback, true);
  assert.equal(new Set(result.stages.map(s => s.path)).size, 37);
  write(file('extra'), {});
  assert.throws(() => canonStageInputs(root), /37/);
  rmSync(file(ids[0]));
  assert.throws(() => canonStageInputs(root), /缺失/);
  rmSync(file('extra'));
  assert.throws(() => canonStageInputs(root), /37/);
  write(file(ids[0]), { manifest: { id: ids[1] } });
  assert.throws(() => canonStageInputs(root), /编号/);
  write(join(base, 'manifest.json'), { ids: ids.map(() => ids[0]) });
  assert.throws(() => canonStageInputs(root), /37/);
});

test('一书、两书、空目录和缺少冻结关卡均在写入前失败，完整三书仍走源文件', t => {
  const { root, gen, dir, write } = fixture(t);
  for (const book of books) {
    mkdirSync(dir(book), { recursive: true });
    assert.throws(() => canonStageInputs(root), /不完整|空关卡/);
  }
  const canon = join(gen, 'character-canon');
  mkdirSync(canon);
  const frozen = JSON.parse(readFileSync('mod-kit/generated/deepseek-v4-flash/character-canon/SAVE-CONTRACT.json'));
  write(join(canon, 'SAVE-CONTRACT.json'), frozen);
  for (const [id, { book }] of Object.entries(frozen.stages)) write(join(dir(book), id + '.json'), { manifest: { id } });
  write(join(dir(books[0]), 'notes.uncertainties.json'), {});
  const result = canonStageInputs(root);
  assert.equal(result.fallback, false);
  assert.equal(result.stages.length, 37);
  rmSync(result.stages[0].path);
  assert.throws(() => canonStageInputs(root), /缺失/);
});

test('主轴表全缺才用独立投影，局部存在不得拼接', t => {
  const { root, write } = fixture(t);
  const read = axisInputs(root, true);
  assert.equal(read('story-timeline').nodes.length, 1399);
  assert.equal(read('axis-binding').nodes.length, 1399);
  write(join(root, 'axis-binding.json'), {});
  assert.throws(() => axisInputs(root, true)('story-timeline'), /ENOENT/);
});
