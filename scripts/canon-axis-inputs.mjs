// 只投影存档校验需要的字段。两套节点独立取值，拍正文仅保留摘要，避免复制剧情。
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { books } from './canon-stage-inputs.mjs';

const refs = books.flatMap(book => [book + '.story-spines', book + '.if-branches']);
const sources = ['story-timeline', 'axis-binding', ...refs];
const read = path => JSON.parse(readFileSync(path, 'utf8'));

function project(dir) {
  const load = name => read(join(dir, name + '.json'));
  const timeline = load('story-timeline');
  const binding = load('axis-binding');
  function node({ seq, book, idx, anchor, beat }) {
    return { seq, book, idx, anchor, beat: createHash('sha256').update(beat).digest('hex') };
  }
  function references(value, path, out) {
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (['axisId', 'forkAxisId', 'sourceAxisId'].includes(key) && typeof child === 'string' && child) {
        out.push({ path, [key]: child });
      }
      references(child, path + '.' + key, out);
    }
  }
  const data = {
    totalNodes: timeline.totalNodes, axisVersion: binding.axisVersion,
    timeline: timeline.nodes.map(node),
    binding: binding.nodes.map(n => ({ ...node(n), axisId: n.axisId })),
    references: {},
  };
  for (const name of refs) {
    data.references[name] = [];
    references(load(name), name, data.references[name]);
  }
  return data;
}

export function axisInputs(dir, fallback) {
  if (!fallback || sources.some(name => existsSync(join(dir, name + '.json')))) {
    return name => read(join(dir, name + '.json'));
  }
  const data = read(new URL('../mod-kit/axis-save-inputs.json', import.meta.url));
  if (!data.timeline.length || !data.axisVersion || refs.some(name => !Array.isArray(data.references[name]))) {
    throw new Error('主轴校验投影不完整');
  }
  console.log('无主轴源表，使用入库的时间线、绑定表及六份引用投影（逐拍摘要比对）');
  return name => {
    if (name === 'story-timeline') return { totalNodes: data.totalNodes, nodes: data.timeline };
    if (name === 'axis-binding') return { axisVersion: data.axisVersion, nodes: data.binding };
    return data.references[name];
  };
}

// 有源机器复核：node scripts/canon-axis-inputs.mjs <character-canon目录> > 临时文件，比较入库投影。
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const data = project(process.argv[2]);
  const rows = nodes => nodes.map(n => JSON.stringify(n)).join(',\n');
  const { timeline, binding, references, ...meta } = data;
  console.log(`${JSON.stringify(meta).slice(0, -1)},\n"timeline":[\n${rows(timeline)}],\n"binding":[\n${rows(binding)}],\n"references":${JSON.stringify(references, null, 2)}}`);
}
