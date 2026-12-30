// 在任何写操作之前选定整套输入。只有三个目录都不存在才允许沿用入库成品。
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const books = ['qingyu', 'yunlong', 'yange'];
const read = file => JSON.parse(readFileSync(file, 'utf8'));

export function canonStageInputs(root, { freeze = false } = {}) {
  const dirs = books.map(book => join(root, 'mod-kit/generated/deepseek-v4-flash', book, 'stages'));
  const present = dirs.filter(dir => lstatSync(dir, { throwIfNoEntry: false }));
  if (present.length && present.length !== books.length) throw new Error('三书源树不完整，拒绝混用源关卡和内置关卡');
  const fallback = !present.length;
  const stages = [];
  if (fallback) {
    const base = join(root, 'src/modules/scenarioMods/builtins');
    const { ids } = read(join(base, 'manifest.json'));
    const files = readdirSync(join(base, 'data')).filter(f => f.endsWith('.json'));
    if (!Array.isArray(ids) || ids.length !== 37 || new Set(ids).size !== 37 || files.length !== ids.length) {
      throw new Error('内置清单与数据目录必须各含 37 个不同关卡');
    }
    for (const id of ids) {
      const book = { lcq: 'qingyu', lyl: 'yunlong', lyg: 'yange' }[id.split('.')[0]];
      if (!books.includes(book) || !files.includes(id + '.json')) throw new Error('内置关卡缺失或书别未知：' + id);
      const path = join(base, 'data', id + '.json');
      if (read(path).manifest?.id !== id) throw new Error('内置关卡编号与文件名不符：' + path);
      stages.push({ book, path, id });
    }
  } else {
    const ids = new Set();
    for (const [i, dir] of dirs.entries()) {
      const files = readdirSync(dir).filter(f => f.endsWith('.json') && !f.endsWith('.uncertainties.json')).sort();
      if (!files.length) throw new Error('空关卡目录：' + dir);
      for (const file of files) {
        const path = join(dir, file);
        const id = read(path).manifest?.id;
        if (!id || ids.has(id)) throw new Error('源关卡编号缺失或重复：' + path);
        ids.add(id);
        stages.push({ book: books[i], path, id });
      }
    }
    // 允许源树追加新关，但不能在生成前丢失已有存档所需的关卡。
    if (freeze) return { fallback, stages };
    const frozen = read(join(root, 'mod-kit/generated/deepseek-v4-flash/character-canon/SAVE-CONTRACT.json'));
    const owners = new Map(stages.map(s => [s.id, s.book]));
    for (const [id, { book }] of Object.entries(frozen.stages)) {
      if (owners.get(id) !== book) throw new Error('源关卡缺失或移书：' + id);
    }
  }
  return { fallback, stages };
}
