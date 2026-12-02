import assert from 'node:assert/strict';
import test from 'node:test';

import { loadTs } from './loadTs.mjs';

test('R2-9 十二条叙事护栏同时进入非分步、逐轮分步与开局分步正文路由', async () => {
  const { R2_9_NARRATIVE_GUARD_RULES } = await loadTs('../src/utils/prompts/definitions/businessRules.ts');
  const { getSystemPrompts } = await loadTs('../src/services/prompts/defaultPrompts.ts');
  const prompts = getSystemPrompts();

  assert.ok(R2_9_NARRATIVE_GUARD_RULES.length > 500);
  assert.match(prompts.businessRules.content, /\[R2-9叙事护栏·硬约束\]/);
  assert.match(prompts.splitGenerationStep1.content, /\[R2-9叙事护栏·硬约束\]/);
  assert.match(prompts.splitInitStep1.content, /\[R2-9叙事护栏·硬约束\]/);
  assert.match(prompts.businessRules.content, /严禁在text、叙事正文、角色对白、心理或系统提示中复述/);
  assert.match(prompts.splitGenerationStep1.content, /正文只能呈现遵守规则后的故事内容/);

  const requiredRules = [
    '玩家代理权',
    '筹码接地',
    '前史与关系',
    '主角语域',
    '行动选项视角',
    'NPC语域与智谋',
    '力量金字塔',
    '正典生死权',
    '正典留白',
    '时限与回报',
    '原著知识与角色机密隔离',
    '世界留钩',
  ];
  for (const label of requiredRules) {
    assert.match(prompts.businessRules.content, new RegExp(label));
    assert.match(prompts.splitGenerationStep1.content, new RegExp(label));
    assert.match(prompts.splitInitStep1.content, new RegExp(label));
  }

  assert.match(prompts.businessRules.content, /角色档案中的真身、卧底、伪装、内部称号与秘密归属/);
  assert.match(prompts.splitGenerationStep1.content, /不等于场内NPC已经知情/);
  assert.match(prompts.businessRules.content, /已获知者延续知情,未在场\/未被告知者不得自动继承/);
  assert.match(prompts.splitGenerationStep1.content, /可基于亲眼所见的异常怀疑并盘问来历/);
  assert.match(prompts.businessRules.content, /玩家向外披露须由玩家明确授权并产生符合局势的风险或关系后果/);
});

test('行动选项规则锁定主角视角并承接世界留钩', async () => {
  const { ACTION_OPTIONS_RULES } = await loadTs('../src/utils/prompts/definitions/actionOptions.ts');

  assert.match(ACTION_OPTIONS_RULES, /只能是主角本人下一步可执行的动作/);
  assert.match(ACTION_OPTIONS_RULES, /不得出现主角姓名并把主角当第三人称对象/);
  assert.match(ACTION_OPTIONS_RULES, /至少一个选项必须明确承接该钩/);
});

// 用户 2026-12-02 21:19（晚报第 1 条）：正式路径的主提示词原先没有要求正文用第二人称，约四分之一的回合整段写成「程宗扬如何如何」。
test('正文人称：三条正文路由都要求旁白用「你」称主角，别人对白里叫名字不受限', async () => {
  const { getSystemPrompts } = await loadTs('../src/services/prompts/defaultPrompts.ts');
  const prompts = getSystemPrompts();
  for (const key of ['businessRules', 'splitGenerationStep1', 'splitInitStep1']) {
    const content = prompts[key].content;
    assert.match(content, /13\.正文人称:text正文的旁白一律以第二人称"你"称主角/, key);
    assert.match(content, /旁白里不得用主角姓名指代主角/, key);
    assert.match(content, /其他人物在对白里叫主角的名字或称呼不受此限/, key);
    assert.equal(content.split('13.正文人称').length - 1, 1, `${key} 只出现一次`);
  }
});
