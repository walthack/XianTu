import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { compileContentPacks } from '../scripts/content-packs.mjs';
const root = resolve(import.meta.dirname, '..');
const packs = join(root, 'src/modules/contentPacks/packs');
async function fixture(fn) {
 const dir = await mkdtemp(join(root, '_newbot_tmp/n5-entry-contract-'));
 try {
  await cp(packs, dir, { recursive: true });
  const path = join(dir, 'song/map-entries.json');
  const original = JSON.parse(await readFile(path, 'utf8'))[0];
  await fn(async patch => {
   await writeFile(path, JSON.stringify([{ ...original, ...patch }]));
   return compileContentPacks({ packsDir: dir, validateContracts: false });
  });
 } finally { await rm(dir, { recursive: true, force: true }); }
}

test('map-entry 编译：内置关/章拍起点、线卡 active 与 unlock 条件可复用', async () => {
 await fixture(async compile => {
  const catalog = await compile({});
  assert.equal(catalog.mapEntries.find(e => e.id === 'song_skip_jin').start.eventId, 'lcq.event.s09_07_feiniao_infiltration');
  assert.equal(catalog.mapEntries.find(e => e.id === 'taiquan_skip_song').readyPath, 'unlock.taiquan');
 });
});

test('map-entry 编译拒绝错误起点、非 rail 拍、未知条件/历史和未知字段', async () => {
 await fixture(async compile => {
  const start = { chapterId: 'lcq.chapter.stage_09_trade_and_escape_guangyang', eventId: 'lcq.event.s09_07_feiniao_infiltration' };
  for (const patch of [
   { stageId: 'missing' }, { start: { ...start, chapterId: 'missing' } },
   { start: { ...start, eventId: 'lcq.event.s09_05_drain_escape' } },
   { start: { ...start, typo: true } }, { eventId: start.eventId },
   { readyPath: 'knows.player.secret' }, { readyPath: 'done.other.line' },
   { readyPath: 'step.song.missing.active' }, { readyPath: 'unlock.missing' },
   { notAfterEventIds: ['missing'] }, { typo: true },
  ]) await assert.rejects(() => compile(patch), /invalid map entry|unknown field/, JSON.stringify(patch));
  // 本章的支线拍存在，但不在 rail 上，不能作为生产入口首拍。
  await assert.rejects(() => compile({ start: { chapterId: 'lcq.chapter.stage_09_trade_and_escape_aftermath', eventId: 'lcq.event.quanyuji_soul_pill' } }), /start event is not on target canon rail/);
 });
});
