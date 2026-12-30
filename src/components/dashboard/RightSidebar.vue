
<template>
  <div class="right-sidebar">
    <div class="sidebar-header">
      <h3 class="sidebar-title">
        <User :size="18" class="title-icon" />
        <span>{{ t('角色状态') }}</span>
      </h3>
    </div>

    <div v-if="isDataLoaded && characterInfo" class="sidebar-content">
      <div v-if="epilogues.length" class="quest-section" role="status">
        <p v-for="text in epilogues" :key="text">{{ text }}</p>
      </div>
      <template v-for="card in worldEventCards" :key="card.id">
        <div v-if="card.view.warning || card.view.available || card.view.transition" class="quest-section">
          <p v-if="card.view.warning">{{ card.view.warning }}</p>
          <button v-if="card.view.available" class="quest-next-btn" :disabled="!!worldEventSaving[card.id] || uiStore.isAIProcessing || !!card.view.blocked" @click="beginWorldEvent(card)">{{ card.label }}</button>
          <p v-if="card.view.available && card.view.blocked">{{ card.view.blocked }}</p>
          <p v-if="card.view.transition">{{ card.view.transition }}</p>
          <p v-if="worldEventError[card.id]">{{ worldEventError[card.id] }}</p>
        </div>
      </template>
      <!-- 核心数值 -->
      <div class="vitals-section">
        <h3 class="section-title">
          <Heart :size="14" class="section-icon" />
          <span>{{ t('核心数值') }}</span>
        </h3>
        <div class="vitals-list">
          <div class="vital-item">
            <div class="vital-info">
              <span class="vital-name">
                <Droplet :size="12" class="vital-icon blood" />
                <span>{{ t('气血') }}</span>
              </span>
              <span class="vital-text">{{ playerStatus?.气血?.当前 }} / {{ playerStatus?.气血?.上限 }}</span>
            </div>
            <div class="progress-bar">
              <div class="progress-fill health" :style="{ width: getVitalPercent('气血') + '%' }"></div>
            </div>
          </div>

          <div class="vital-item">
            <div class="vital-info">
              <span class="vital-name">
                <Sparkles :size="12" class="vital-icon mana" />
                <span>{{ t('灵气') }}</span>
              </span>
              <span class="vital-text">{{ playerStatus?.灵气?.当前 }} / {{ playerStatus?.灵气?.上限 }}</span>
            </div>
            <div class="progress-bar">
              <div class="progress-fill mana" :style="{ width: getVitalPercent('灵气') + '%' }"></div>
            </div>
          </div>

          <div class="vital-item">
            <div class="vital-info">
              <span class="vital-name">
                <Brain :size="12" class="vital-icon spirit" />
                <span>{{ t('神识') }}</span>
              </span>
              <span class="vital-text">{{ playerStatus?.神识?.当前 }} / {{ playerStatus?.神识?.上限 }}</span>
            </div>
            <div class="progress-bar">
              <div class="progress-fill spirit" :style="{ width: getVitalPercent('神识') + '%' }"></div>
            </div>
          </div>

          <div class="vital-item">
            <div class="vital-info">
              <span class="vital-name">
                <Clock :size="12" class="vital-icon lifespan" />
                <span>{{ t('寿元') }}</span>
              </span>
              <span class="vital-text">{{ currentAge }} / {{ playerStatus?.寿命?.上限 }}</span>
            </div>
            <div class="progress-bar">
              <div class="progress-fill lifespan" :style="{ width: getLifespanPercent() + '%' }"></div>
            </div>
          </div>
        </div>
      </div>

      <!-- 境界状态 -->
      <div class="cultivation-section">
        <h3 class="section-title">
          <Star :size="14" class="section-icon" />
          <span>{{ t('境界状态') }}</span>
        </h3>
        <div class="realm-display">
          <div class="realm-info">
            <span class="realm-name">{{ formatRealmDisplay(playerStatus?.境界) }}</span>
            <span v-if="breakthroughText" class="realm-breakthrough">{{ breakthroughText }}</span>
          </div>
          <!-- 有进度数据：显示进度条（包含凡人 -> 引气入体） -->
          <div v-if="isRealmProgressAvailable" class="realm-progress">
            <div class="progress-bar">
              <div
                class="progress-fill cultivation"
                :class="getRealmProgressClass()"
                :style="{ width: realmProgressPercent + '%' }"
              ></div>
            </div>
            <span class="progress-text" :class="getRealmProgressClass()">
              {{ realmProgressPercent }}%
              <span v-if="breakthroughReady" class="breakthrough-hint">可突破!</span>
              <span v-else-if="sprintReady" class="sprint-hint">可冲刺</span>
            </span>
          </div>
          <!-- 无进度数据：显示等待提示 -->
          <div v-else class="realm-mortal">
            <span class="mortal-text">{{ realmWaitingText }}</span>
          </div>
        </div>

        <!-- 声望显示 -->
        <div class="reputation-display">
          <div class="reputation-item">
            <div class="reputation-info">
              <span class="reputation-label">
                <Star :size="12" class="vital-icon reputation" />
                <span>{{ t('声望') }}</span>
              </span>
              <span class="reputation-value" :class="getReputationClass()">
                {{ getReputationDisplay() }}
              </span>
            </div>
          </div>
        </div>
      </div>


      <!-- 天赋神通 -->
      <div class="collapsible-section talents-section">
        <div class="section-header" @click="talentsCollapsed = !talentsCollapsed">
          <h3 class="section-title">
            <Star :size="14" class="section-icon gold" />
            <span>{{ t('天赋神通') }}</span>
          </h3>
          <button class="collapse-toggle" :class="{ 'collapsed': talentsCollapsed }">
            <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
              <path d="M8 10l4-4H4l4 4z"/>
            </svg>
          </button>
        </div>
        <div v-show="!talentsCollapsed" class="talents-list">
          <div class="empty-text" style="margin-bottom:6px;">{{ t('影响演绎与情境判定，不直接改面板数值') }}</div>
          <div
            v-for="talent in characterInfo.天赋"
            :key="typeof talent === 'string' ? talent : talent.name"
            class="talent-card clickable"
            @click="showTalentDetail(typeof talent === 'string' ? talent : talent.name)"
          >
            <div class="talent-header">
              <span class="talent-name">{{ typeof talent === 'string' ? talent : talent.name }}</span>
            </div>
          </div>

          <!-- 空状态显示 -->
          <div v-if="!characterInfo.天赋 || characterInfo.天赋.length === 0" class="empty-talents">
            <div class="empty-text">{{ t('暂无天赋神通') }}</div>
          </div>
        </div>
      </div>

      <!-- 状态效果 -->
      <div class="collapsible-section status-section">
        <div class="section-header" @click="statusCollapsed = !statusCollapsed">
          <h3 class="section-title">
            <Zap :size="14" class="section-icon" />
            <span>{{ t('状态效果') }}</span>
          </h3>
          <button class="collapse-toggle" :class="{ 'collapsed': statusCollapsed }">
            <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
              <path d="M8 10l4-4H4l4 4z"/>
            </svg>
          </button>
        </div>
        <div v-show="!statusCollapsed" class="status-effects">
          <div v-if="statusEffects.length === 0" class="empty-status">
            <span class="empty-text">{{ t('清净无为') }}</span>
          </div>
          <div v-else class="status-tags-container">
            <div
              v-for="(effect, index) in statusEffects"
              :key="effect.状态名称 || `effect-${index}`"
              class="status-tag clickable"
              :class="[(String(effect.类型 || '').toLowerCase() === 'buff') ? 'buff' : 'debuff']"
              @click="showStatusDetail(effect)"
              :title="`${effect.状态名称 || '未知状态'}${effect.状态描述 ? `\n${effect.状态描述}` : ''}${effect.强度 ? `\n强度: ${effect.强度}` : ''}${formatTimeDisplay(effect.时间) ? `\n${formatTimeDisplay(effect.时间)}` : ''}`"
            >
              <span class="tag-icon">{{ String(effect.类型 || '').toLowerCase() === 'buff' ? t('增') : t('减') }}</span>
              <span class="tag-name">{{ effect.状态名称 || '未知状态' }}</span>
              <span v-if="effect.强度" class="tag-intensity">{{ effect.强度 }}</span>
              <span v-if="formatTimeDisplay(effect.时间)" class="tag-time">{{ formatTimeDisplay(effect.时间) }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- 任务目标（剧情主线 + 即兴目标；含逐拍/回轨/启程） -->
      <div v-if="(questMain || questGoals.length || lineCompass || questLog.current.length)" class="collapsible-section quest-section quest-goal-section">
        <div class="section-header" @click="questCollapsed = !questCollapsed">
          <h3 class="section-title">
            <Clock :size="14" class="section-icon" />
            <span>{{ t('任务目标') }}</span>
          </h3>
          <button class="collapse-toggle" :class="{ 'collapsed': questCollapsed }">
            <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
              <path d="M8 10l4-4H4l4 4z"/>
            </svg>
          </button>
        </div>
        <div v-show="!questCollapsed" class="quest-body">
          <!-- 任务日志（story.quest.enabled 开时取代主线按钮与「▶ 启程」；设计稿 2026-11-03）：当前／已完成按线分组，提示按卡住级别追加；「在地图上查看」只打开地图定位，不推进 -->
          <div v-if="questGuideOn && (questLog.current.length || questLog.done.length)" class="quest-log" data-testid="quest-log">
            <div v-for="group in questLogGroups" :key="group.line" class="quest-log-group">
              <div class="quest-chapter"><span class="quest-tag quest-tag-main" :style="{ borderColor: group.color, color: group.color }">{{ group.icon }} {{ group.label }}</span></div>
              <div v-for="entry in group.entries" :key="entry.key" class="quest-log-entry">
                <div class="quest-event"><span class="quest-mark-main" :style="{ color: group.color }">{{ group.icon }}</span>{{ entry.title }}：{{ entry.objective }}</div>
                <div v-if="entry.detail" class="quest-more quest-log-detail">{{ entry.detail }}</div>
                <div v-if="entry.place" class="quest-more">{{ t('地点') }}：{{ entry.place }}</div>
                <div v-for="(hint, i) in entry.hints" :key="i" class="quest-more quest-log-hint">· {{ hint }}</div>
                <div v-if="entry.warn" class="quest-stall-warn" style="color:#e6a23c;font-size:12px;">{{ entry.warn }}</div>
                <button v-if="questMarkerKeys.has(entry.key)" class="quest-log-map" @click="viewQuestOnMap(entry.key)">{{ t('在地图上查看') }}</button>
              </div>
            </div>
            <template v-if="questLog.done.length">
              <div class="quest-more quest-line-others" @click="questDoneOpen = !questDoneOpen">{{ questDoneOpen ? '▾' : '▸' }} {{ t('已完成') }}（{{ questLog.done.length }}）</div>
              <template v-if="questDoneOpen">
                <div v-for="entry in questLog.done" :key="entry.key" class="quest-event quest-locked">
                  <span class="quest-mark-side">✓</span>{{ entry.title }}：{{ entry.objective }}
                  <div v-if="entry.result" class="quest-more">{{ entry.result }}</div>
                </div>
              </template>
            </template>
          </div>
          <div v-if="questMain || lineCompass" class="quest-main">
            <div v-if="questMain?.chapter" class="quest-chapter"><span class="quest-tag quest-tag-main">主线</span>{{ questMain.chapter }}</div>
            <!-- 当前线卡：ui.rightSidebar.showLineCompass 开时放在原主线指南针那一行的位置、取代它（用户 2026-10-27 09:26 Q1；位置按用户 2026-10-27 定，不放在章节行上方）；
                 没有当前线时只退回原指南针的「去X · 见Y」，不带冒号后的固定目标 -->
            <div v-if="lineCompass" class="quest-line-card">
              <template v-if="lineCompass.current">
                <div class="quest-chapter"><span class="quest-tag quest-tag-main">{{ t('当前线') }}</span>{{ lineCompass.current.name }}</div>
                <div v-if="lineCompass.current.step" class="quest-event"><span class="quest-mark-main">◆</span>{{ lineCompass.current.step }}</div>
                <!-- 这道门认的钥匙（支线钥匙 PR-A）：有的打 ✓，没有的归「还差」、灰显（同锁定缺项句）；框架字读 texts -->
                <div v-if="lineCompass.current.keys?.length" class="quest-more quest-line-keys">
                  <template v-if="lineCompass.current.keys.some(k => k.held)">{{ lineKeysText('held') }}<span v-for="key in lineCompass.current.keys.filter(k => k.held)" :key="key.id">✓{{ key.label }} </span></template>
                  <span v-if="lineCompass.current.keys.some(k => !k.held)" class="quest-locked">{{ lineKeysText('missing') }}<span v-for="key in lineCompass.current.keys.filter(k => !k.held)" :key="key.id">{{ key.label }} </span></span>
                </div>
              </template>
              <div v-else-if="lineCompass.fallback" class="quest-event"><span class="quest-mark-main">◆</span>{{ lineCompass.fallback }}</div>
              <div v-for="hint in lineCompass.entryHints.filter(h => h.lineId !== lineCompass?.current?.lineId)" :key="hint.lineId" class="quest-event"><span class="quest-mark-side">◆</span>{{ hint.text }}</div>
              <template v-if="lineCompass.others.length">
                <div class="quest-more quest-line-others" @click="lineOthersOpen = !lineOthersOpen">{{ lineOthersOpen ? '▾' : '▸' }} {{ t('别处还有事') }}（{{ lineCompass.others.length }}）</div>
                <template v-if="lineOthersOpen">
                  <div v-for="line in lineCompass.others" :key="line.lineId" class="quest-event" :class="{ 'quest-locked': line.locked }">
                    <span class="quest-mark-side">·</span>{{ line.name }}
                    <div v-for="(hint, i) in line.hintLines" :key="i" class="quest-more">{{ hint }}</div>
                  </div>
                </template>
              </template>
            </div>
            <template v-if="questMain">
              <template v-if="!questGuideOn"><div v-for="ev in questMain.events" :key="ev" class="quest-event"><span class="quest-mark-main">◆</span>{{ ev }}</div></template>
              <div v-if="questMain.moreCount > 0" class="quest-more">{{ t('本关后续还有') }} {{ questMain.moreCount }} {{ t('个节点') }}</div>
              <div v-if="questMain.stallHint" class="quest-stall-hint" role="status" style="font-size:12px;margin-top:4px;line-height:1.4;opacity:0.85;">{{ questMain.stallHint }}</div>
              <div v-if="questMain.stallDebug" class="quest-stall-warn" style="color:#e6a23c;font-size:12px;margin-top:4px;line-height:1.4;">⚠️ 主线疑似脱节（已停滞 {{ questMain.stallCount }} 轮）——剧情可能已跑到主线前面，系统将自动尝试事件对账修复（可在 API 管理·事件对账 中关闭）</div>
              <div v-if="questMain.divergenceDebug" class="quest-stall-warn" style="color:#e6a23c;font-size:12px;margin-top:4px;line-height:1.4;">
                世界线偏离：{{ questMain.signal.level === 'high' ? '大偏' : '中偏' }}（{{ questMain.signal.score }}/100）。你可以继续眼下这条路，也可以主动回到最近的主线节点。
              </div>
              <button v-if="questMain.canReturn && !epistemicRuntime?.gameOver && !detectBranchDecision(sidebarStoryActions())" class="quest-next-btn" :disabled="returningToCanon" @click="cutBackToCanon">
                {{ returningToCanon ? t('回轨中…') : t('↩ 斩线回轨') }}
              </button>
              <div v-if="questMain.cleared" class="quest-cleared">✅ {{ t('本关剧情已完成') }}</div>
              <template v-if="questMain.next && !questGuideOn">
                <div class="quest-next">{{ t('此地诸事已暂告一段落。若已准备好，可顺势启程。') }}</div>
                <button class="quest-next-btn" :disabled="stageSwitching || uiStore.isAIProcessing" @click="goNextStage">
                  {{ stageSwitching ? t('启程中…') : t('▶ 启程') }}
                </button>
                <div v-if="stageSwitchError" class="quest-error">{{ stageSwitchError }}</div>
              </template>
            </template>
          </div>
          <div v-if="questGoals.length" class="quest-improv">
            <div class="quest-improv-label"><span class="quest-tag quest-tag-side">个人</span>{{ t('个人目标（可选）') }}</div>
            <div v-for="(g, i) in questGoals" :key="i" class="quest-goal"><span class="quest-mark-side">·</span>{{ g }}</div>
          </div>
        </div>
      </div>

      <!-- 同伴：解散、接回（新换人规则；总开关关闭时整块不渲染） -->
      <PartySwapPanel />

      <!-- 人物任务：这一拍因为谁而不一样；空则整块不渲染 -->
      <div v-if="characterBeats.length" class="collapsible-section quest-section">
        <div class="section-header" @click="beatsCollapsed = !beatsCollapsed">
          <h3 class="section-title">
            <Clock :size="14" class="section-icon" />
            <span>{{ t('这一拍谁有戏') }}</span>
          </h3>
          <button class="collapse-toggle" :class="{ 'collapsed': beatsCollapsed }">
            <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor"><path d="M8 10l4-4H4l4 4z"/></svg>
          </button>
        </div>
        <div v-show="!beatsCollapsed" class="quest-body">
          <div class="quest-main">
            <div v-for="(beat, i) in characterBeats" :key="`${beat.name}-${i}`" class="quest-event">
              <div :class="{ 'line-beat-toggle': beat.actions?.length }" @click="beat.actions?.length && toggleLineBeat(beat.beatId)">
                <span class="quest-mark-side">·</span>{{ beat.name }}——{{ beat.objective }}
                <span v-if="beat.actions?.length" class="line-beat-hint">{{ openLineBeat === beat.beatId ? '▾' : `▸ ${lineLogText('respond')}／${lineLogText('skip')}` }}</span>
              </div>
              <div v-if="beat.actions?.length && openLineBeat === beat.beatId" class="line-beat-actions">
                <button v-for="action in beat.actions" :key="action.actionId" type="button" class="line-beat-action" :class="{ 'line-beat-skip': action.skip }"
                  @click.stop="selectLineAction(beat.eventId, action.actionId)">
                  {{ action.skip ? `${lineLogText('skip')}：` : `${lineLogText('respond')}：` }}{{ action.label }}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 玩家认知与路径：只展示引擎已落账内容，不从叙事猜测事实 -->
      <EpistemicLedgerPanel
        :runtime="epistemicRuntime"
        :player-knowledge="epistemicRuntime?.playerKnowledge"
        :path-receipts="epistemicRuntime?.pathReceipts"
      />

      <!-- 二级线待办：走到地方／认识对的人就出现，不需要接受任务；整块受 ui.rightSidebar.showSecondaryLines 控制（默认隐藏） -->
      <div v-if="availableLines.length" class="collapsible-section quest-section">
        <div class="section-header" @click="linesCollapsed = !linesCollapsed">
          <h3 class="section-title">
            <Clock :size="14" class="section-icon" />
            <span>{{ t('可投的门路') }}</span>
          </h3>
          <button class="collapse-toggle" :class="{ 'collapsed': linesCollapsed }">
            <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor"><path d="M8 10l4-4H4l4 4z"/></svg>
          </button>
        </div>
        <div v-show="!linesCollapsed" class="quest-body">
          <div v-for="line in availableLines" :key="line.id" class="quest-main" :class="{ 'quest-locked': line.locked }">
            <div class="quest-chapter">
              <span class="quest-tag quest-tag-side">{{ line.kind }}</span>{{ line.name }}
            </div>
            <div v-for="(hint, i) in line.hintLines" :key="i" class="quest-event"><span class="quest-mark-side">·</span>{{ hint }}</div>
            <div v-if="line.objective" class="quest-event"><span class="quest-mark-main">◆</span>{{ t('当前目标') }}：{{ line.objective }}</div>
          </div>
          <div class="quest-more">{{ t('照着做就是加入，不做也不损失什么。') }}</div>
        </div>
      </div>

      <!-- 世界演员：角色先行动，玩家可选择是否介入 -->
      <div v-if="actorView" class="collapsible-section quest-section actor-section">
        <div class="section-header" @click="actorCollapsed = !actorCollapsed">
          <h3 class="section-title">
            <Sparkles :size="14" class="section-icon gold" />
            <span>{{ t('世界正在行动') }}</span>
          </h3>
          <button class="collapse-toggle" :class="{ 'collapsed': actorCollapsed }">
            <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
              <path d="M8 10l4-4H4l4 4z"/>
            </svg>
          </button>
        </div>
        <div v-show="!actorCollapsed" class="quest-body">
          <div v-if="actorView.pressure" class="actor-pressure">{{ actorView.pressure }}</div>
          <div v-for="decision in actorView.decisions" :key="decision.id" class="actor-signal">
            <span class="quest-mark-main">◆</span>
            <span><strong>{{ decision.actorName }}</strong>：{{ decision.signal }}</span>
          </div>
          <div v-for="card in actorView.opportunities" :key="card.id" class="actor-card">
            <div class="actor-card-title">{{ card.title }}</div>
            <div class="actor-card-line"><span>现在</span>{{ card.whyNow }}</div>
            <div class="actor-card-line"><span>下一步</span>{{ card.nextStep }}</div>
            <div v-if="card.progressTotal" class="actor-card-line">
              <span>进度</span>{{ card.progressCurrent }}/{{ card.progressTotal }}<template v-if="card.currentStep"> · {{ card.currentStep }}</template>
            </div>
            <div v-if="card.windowText" class="actor-card-line" :class="{ 'actor-window-tight': card.windowTight }">
              <span>时间</span>{{ card.windowText }}
            </div>
            <div class="actor-card-risk">风险：{{ card.stakes }}</div>
            <button
              class="quest-next-btn"
              :disabled="trackingOpportunity === card.id || actorView.trackedId === card.id"
              @click="trackOpportunity(card.id)"
            >
              {{ actorView.trackedId === card.id ? t('✓ 已追踪') : trackingOpportunity === card.id ? t('追踪中…') : t('追踪此机会') }}
            </button>
          </div>
          <div v-if="actorView.opportunities.length" class="actor-ignore">{{ t('也可暂不介入；世界会继续推进，不会伪记为你亲历。') }}</div>
          <div v-for="receipt in actorView.receipts" :key="receipt.id" class="actor-receipt">
            {{ receipt.outcome === 'participated' ? '✓' : receipt.outcome === 'partial' ? '◐' : '◇' }} {{ receipt.title }}：{{ receipt.detail }}
          </div>
          <div v-for="permission in actorView.entitlements" :key="permission.key" class="actor-permission">
            已解锁：{{ permission.label }}
          </div>
          <div v-if="stageSwitchError" class="quest-error">{{ stageSwitchError }}</div>
        </div>
      </div>

      <!-- 世界线记录：先由正文呈现后果，这里只留可回看的变化凭据 -->
      <div v-if="worldlineEntries.length" class="collapsible-section quest-section">
        <div class="section-header" @click="worldlineCollapsed = !worldlineCollapsed">
          <h3 class="section-title">
            <Clock :size="14" class="section-icon gold" />
            <span>{{ t('世界线记录') }}</span>
          </h3>
          <button class="collapse-toggle" :class="{ 'collapsed': worldlineCollapsed }">
            <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
              <path d="M8 10l4-4H4l4 4z"/>
            </svg>
          </button>
        </div>
        <div v-show="!worldlineCollapsed" class="quest-body">
          <div v-for="entry in worldlineEntries" :key="entry.id" class="quest-event">
            <span class="quest-mark-main">◇</span>
            <span>{{ entry.worldDelta }}<template v-if="entry.receipt">（{{ entry.receipt }}）</template></span>
          </div>
        </div>
      </div>

      <div v-if="chronicleEntries.length || recapEntries.length" class="collapsible-section quest-section">
        <div class="section-header" @click="chronicleCollapsed = !chronicleCollapsed">
          <h3 class="section-title">
            <Star :size="14" class="section-icon gold" />
            <span>{{ uiNewActive ? t('前情') : t('战役编年史') }}</span>
          </h3>
          <button class="collapse-toggle" :class="{ 'collapsed': chronicleCollapsed }">
            <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
              <path d="M8 10l4-4H4l4 4z"/>
            </svg>
          </button>
        </div>
        <div v-show="!chronicleCollapsed" class="quest-body">
          <p v-for="(line, i) in recapEntries" :key="'recap-' + i" class="quest-recap" data-testid="quest-recap">{{ line }}</p>
          <div v-for="entry in chronicleEntries" :key="entry.id" class="quest-event">
            <span class="quest-mark-main">{{ entry.mark }}</span>
            <span>{{ entry.title }}<template v-if="entry.detail">：{{ entry.detail }}</template></span>
          </div>
        </div>
      </div>
    </div>

    <!-- 无角色数据 -->
    <div v-else class="no-character">
      <div class="no-char-text">{{ t('请选择角色开启修仙之旅') }}</div>
    </div>

    <!-- 详情模态框 -->
    <DetailModal />
  </div>
</template>

<script setup lang="ts">
import {questLineView} from '@/modules/scenarioMods/questLineView';
import { CONTENT_PACKS } from '@/modules/contentPacks';
import { panelBus } from '@/utils/panelBus';
import { computed, ref } from 'vue';
import { logError } from '@/modules/diagnostics/log';
import { User, Sparkles, Heart, Droplet, Brain, Clock, Star, Zap } from 'lucide-vue-next';
import { LOCAL_TALENTS } from '@/data/creationData';
import DetailModal from '@/components/common/DetailModal.vue';
import StatusDetailCard from './components/StatusDetailCard.vue';
import EpistemicLedgerPanel from './components/EpistemicLedgerPanel.vue';
import PartySwapPanel from './components/PartySwapPanel.vue';
import { useGameStateStore } from '@/stores/gameStateStore';
import { useUIStore } from '@/stores/uiStore';
import type { StatusEffect } from '@/types/game.d.ts';
import { formatRealmWithStage } from '@/utils/realmUtils';
import { calculateAgeFromBirthdate } from '@/utils/lifespanCalculator';
import {
  advanceScenarioRuntime,
  getScenarioFocusEvent,
  getCurrentStoryEventActions,
  trackStoryOpportunity,
  TRACKED_OPPORTUNITY_MAX_TURNS,
} from '@/modules/scenarioMods/runtime';
import { getStageDepartureOffer } from '@/modules/scenarioMods/stageDeparture';
import { showSecondaryLines, sidebarAvailableLines } from '@/modules/scenarioMods/sidebarLineEntries';
import { lineOutcomeEpilogues } from '@/modules/scenarioMods/lineOutcomes';
import { worldEventViews, startWorldEvent } from '@/modules/scenarioMods/worldEvents';
import { BUILTIN_SCENARIO_MODS } from '@/modules/scenarioMods/builtins';
import { stageDepartureMapTarget } from '@/modules/scenarioMods/beatProgress';
import { getMapEntryReturnOffer } from '@/modules/scenarioMods/mapEntryReturn';
import { questGuideEnabled, questLogView, questMarkers, questConfig, type QuestEntry, type QuestLine } from '@/modules/scenarioMods/questLog';
import { crossCountryStoryTravelToast } from '@/modules/scenarioMods/travel/mapTravel';
import { useRouter } from 'vue-router';
import { eventNameIndex, playerFacingText } from '@/utils/narrativeMetaWords';
import { lineCompassView, showLineCompass } from '@/modules/scenarioMods/lineCompass';
import { atTrainingCap, breakthroughHint, canBreakthrough } from '@/modules/scenarioMods/levelProgression';
import { locationFromPosition } from '@/modules/scenarioMods/travel/travelLedger';
import { characterBeatsAt } from '@/modules/scenarioMods/characterQuests';
import { prefillChat } from '@/utils/chatBus';
import { uiNewActive } from '@/composables/uiNew';
import { formatQuestCompass, questCompassPhrases, questCompassPresentIds, questStallHint, resolveScenarioEventNarrative, storyChapterTitle } from '@/modules/scenarioMods/eventNarrativeView';
import { detectBranchDecision } from '@/modules/scenarioMods/branchDecision';
import { returnToCanonAnchor } from '@/modules/scenarioMods/divergenceControl';
import { useI18n } from '@/i18n';
import { debugLogger } from '@/utils/debug';

const { t } = useI18n();


const gameStateStore = useGameStateStore();
const uiStore = useUIStore();

// 数据加载状态
const isDataLoaded = computed(() => gameStateStore.isGameLoaded && !!gameStateStore.character);

// 直接使用中文字段访问数据
const characterInfo = computed(() => gameStateStore.character);
const playerStatus = computed(() => gameStateStore.attributes);
const statusEffects = computed(() => {
  const effects = gameStateStore.effects || [];
  // 🔥 过滤掉无效的状态效果（undefined、null或缺少状态名称）
  return effects.filter((effect): effect is StatusEffect =>
    effect != null && typeof effect === 'object' && '状态名称' in effect
  );
});

const questCollapsed = ref(false);
const linesCollapsed = ref(false);
// 当前线卡的「别处还有事」默认收起（用户 2026-10-27 09:26 Q2）
const lineOthersOpen = ref(false);
const beatsCollapsed = ref(false);
const worldlineCollapsed = ref(false);
const chronicleCollapsed = ref(true);
const actorCollapsed = ref(false);
const stageSwitching = ref(false);
const stageSwitchError = ref('');
const returningToCanon = ref(false);
const trackingOpportunity = ref('');
const epistemicRuntime = computed(() => (gameStateStore.worldState as any)?.剧本模组);
const currentQuestEvent = (rt: any): any => {
  return getScenarioFocusEvent(rt);
};
const playerLocationDescription = (): string => String(gameStateStore.location?.描述 || '');
const questAtLocationId = (rt: any): string | undefined => locationFromPosition(
  playerLocationDescription(),
  rt?.canon?.locations,
).locationId;
// 罗盘「见X」剔除已同行的人（已相识且同处／刚在正文出场），见 questCompassPresentIds。只取 store 的轻字段，不做整档快照。
const compassPresentIds = computed(() => {
  const history = gameStateStore.narrativeHistory || [];
  const recent = history.slice(-2).map((entry: any) => String(entry?.content || '')).join('\n');
  return questCompassPresentIds({
    角色: { 位置: gameStateStore.location },
    社交: { 关系: gameStateStore.relationships },
    世界: { 状态: gameStateStore.worldState },
  }, recent);
});
// save：调用方手上的存档快照，变体条件读 item.*.held / attr.* / favor.* 用（不另取，toSaveData 是深拷贝）。
const visibleQuestObjective = (rt: any, event: any, save?: unknown): string => {
  if (!event) return '';
  const view = resolveScenarioEventNarrative(event, rt.flags || {}, rt.divergences, rt, save);
  return formatQuestCompass(view, rt, questAtLocationId(rt), compassPresentIds.value) || String(view.objective || '').trim();
};
// 「可投的门路」：二级线入口＋支线，列表组装在 sidebarLineEntries.ts。
// 显示开关 ui.rightSidebar.showSecondaryLines（默认 false，用户 2026-10-27 08:53 定先隐藏不删）；关时先返回，不取存档快照。
const availableLines = computed(() => {
  if (!showSecondaryLines()) return [];
  const rt: any = epistemicRuntime.value;
  if (!rt || typeof rt !== 'object') return [];
  const event = currentQuestEvent(rt);
  const save = gameStateStore.toSaveData();
  return sidebarAvailableLines(rt, save, questAtLocationId(rt), event, () => visibleQuestObjective(rt, event, save));
});
// 当前线卡（lineCompass.ts）：显示开关 ui.rightSidebar.showLineCompass（默认 true，用户 2026-10-27 08:57 定改完后不再隐藏）；关时先返回，不取存档快照。
// fallback＝原主线指南针的「去X · 见Y」（questCompassPhrases），没有当前线时卡片显示它（总策划定，避免玩家什么提示都没有）；
// 不带冒号后的固定目标（用户 2026-10-27 定）。
// 显示层去掉【扩写】类占位标记（文字保留，配置原文不动），见 narrativeMetaWords.ts。
// 世界事件卡片（worldEvents.ts，阶段 2b；现在只有大祭）：每个包声明的世界事件一张，saving／error 按卡片 id 分开记。
const epilogues = computed(() => lineOutcomeEpilogues(epistemicRuntime.value));
const worldEventCards = computed(() => worldEventViews(gameStateStore.toSaveData()).map(card => {
  const view = card.view;
  return { ...card, view: { ...view, warning: playerFacingText(view.warning), blocked: playerFacingText(view.blocked), transition: playerFacingText(view.transition) } };
}));
const worldEventSaving = ref<Record<string, boolean>>({});
const worldEventError = ref<Record<string, string>>({});
const beginWorldEvent = async (card: { id: string; actionId: string }) => {
  if (worldEventSaving.value[card.id] || uiStore.isAIProcessing) return;
  worldEventSaving.value[card.id] = true;
  worldEventError.value[card.id] = '';
  try {
    const save = gameStateStore.toSaveData();
    if (!save) return;
    const result = startWorldEvent(save, card.id, { source: 'player', actionId: card.actionId });
    if (!result.ok) { worldEventError.value[card.id] = playerFacingText(result.note); return; }
    gameStateStore.loadFromSaveData(save);
    await gameStateStore.saveGame();
  } catch (error) { worldEventError.value[card.id] = String(error); logError('LCQ-UI-007', error); }
  finally { worldEventSaving.value[card.id] = false; }
};
// 线卡钥匙行的框架字（「可用：」「还差：」），文案在 texts。
const lineKeysText = (key: 'held' | 'missing') => CONTENT_PACKS.texts[`lineCompass.keys.${key}`] || '';
const lineCompass = computed(() => {
  if (!showLineCompass()) return null;
  const rt: any = epistemicRuntime.value;
  if (!rt || typeof rt !== 'object') return null;
  const event = currentQuestEvent(rt);
  const save = gameStateStore.toSaveData();
  const view = event ? resolveScenarioEventNarrative(event, rt.flags || {}, rt.divergences, rt, save) : null;
  const at = questAtLocationId(rt);
  const result = lineCompassView(save, {
    focusEventId: event?.id,
    atLocationId: at,
    compassPointer: () => questCompassPhrases(view, rt, at, compassPresentIds.value).join(' · '),
  });
  const fallback = questCompassPhrases(view, rt, at, compassPresentIds.value).join(' · ');
  if (!result.current && !fallback && !result.others.length) return null;
  return { ...result, fallback };
});
// 人物任务：只问当前这一拍因为谁而不一样。事件 id 走 getScenarioFocusEvent，
// 与主线 UI / 主叙事同一锚，避免从 activeEventIds 抽出资料事件。
const characterBeats = computed((): CharacterBeatRow[] => {
  // 当前拍以推进后的运行时为准（与主面板动作候选同一口径 advanceScenarioRuntime(live)）：靠时间推进的拍，存档里的运行时要到下一回合才推进，
  // 直接读它人物行会晚一手或不出（汉线定陶一关郭解／董卓，2026-11-12 支线长跑实测）。
  const live = gameStateStore.toSaveData();
  const rt: any = (live ? (advanceScenarioRuntime(live).saveData as any)?.世界?.状态?.剧本模组 : undefined) || epistemicRuntime.value;
  if (!rt || typeof rt !== 'object') return [];
  const event = currentQuestEvent(rt);
  const objective = visibleQuestObjective(rt, event, live);
  const view = questLineView(gameStateStore.toSaveData());
  // 角色归宿（人物线已收束）与正等回应的人物拍不依赖当前拍，始终可见（任务引导开关都一样）。
  const waiting = view.character.filter(beat => beat.actions.length);
  if (!objective) return [...waiting, ...view.closed, ...view.resolved];
  return [...characterBeatsAt(event?.id).map(beat => ({ name: beat.name, objective })), ...view.character, ...view.closed, ...view.resolved];
});
type CharacterBeatRow = { name: string; objective: string; beatId?: string; eventId?: string; actions?: Array<{ actionId: string; label: string; skip: boolean }> };
const openLineBeat = ref<string | undefined>();
const toggleLineBeat = (beatId?: string) => { openLineBeat.value = openLineBeat.value === beatId ? undefined : beatId; };
const lineLogText = (key: 'respond' | 'skip') => CONTENT_PACKS.texts[`text.line_log.${key}`] || key;
const selectLineAction = (eventId: string | undefined, actionId: string) => { void panelBus.emit('select-line-action', { eventId, actionId }); };
// 任务日志（story.quest.enabled；questLog.ts）：只读存档，开关关时为空。
const questGuideOn = computed(() => questGuideEnabled(gameStateStore.toSaveData()));
const questDoneOpen = ref(false);
const questLog = computed(() => {
  void (gameStateStore.worldState as any)?.剧本模组;
  void gameStateStore.systemExtensions;
  return questGuideOn.value ? questLogView(gameStateStore.toSaveData(), BUILTIN_SCENARIO_MODS) : { current: [], done: [] };
});
const questMarkerKeys = computed(() => new Set(questGuideOn.value ? questMarkers(gameStateStore.toSaveData(), BUILTIN_SCENARIO_MODS).map(marker => marker.key) : []));
const questLogGroups = computed(() => {
  const style = questConfig().markerStyle;
  return (['main', 'country', 'character'] as QuestLine[])
    .map(line => ({ line, ...style[line], entries: questLog.value.current.filter((entry: QuestEntry) => entry.line === line) }))
    .filter(group => group.entries.length);
});
const viewQuestOnMap = (key: string) => { router.push({ path: '/game/world-map', query: { quest: key } }); };
// 剧情主线：章节/活跃事件/清关状态/下一关（确定性，读 worldState.剧本模组）
const sidebarStoryActions = () => {
  const save = gameStateStore.toSaveData();
  return save ? getCurrentStoryEventActions(save) : [];
};
const questMain = computed(() => {
  const rt: any = (gameStateStore.worldState as any)?.剧本模组;
  if (!rt || typeof rt !== 'object') return null;
  const focusId = getScenarioFocusEvent(rt)?.id;
  const chapter = (rt.chapters || []).find((c: any) => focusId && c.eventIds?.includes(focusId))
    || (rt.chapters || []).find((c: any) => c.id === rt.currentChapterId);
  // 与主叙事/flag guard 共用同一个运行时锚点，避免 UI 单独从 activeEventIds 选出资料事件。
  const anchor = getScenarioFocusEvent(rt);
  const activeEvents = anchor ? [anchor] : [];
  const save = gameStateStore.toSaveData();
  const events = activeEvents.slice(0, 1).map((e: any) => {
    const view = resolveScenarioEventNarrative(e, rt.flags || {}, rt.divergences, rt, save);
    return formatQuestCompass(view, rt, questAtLocationId(rt), compassPresentIds.value) || view.objective || view.name;
  }).filter(Boolean);
  const moreCount = Math.max(0, activeEvents.length - 1);
  const ready = rt.nextStageReadyId && rt.nextStageReadyId === rt.nextStageId;
  const departure = ready && save ? getStageDepartureOffer(save) : null;
  if (departure?.label && !events.length) events.push(departure.label);
  const mapEntryReturn = save ? getMapEntryReturnOffer(save) : null;
  if (mapEntryReturn && !events.length) events.push(playerFacingText(mapEntryReturn.label));
  // 线卡是否取代这一行主线指南针，看线卡本身（用户 2026-10-27 09:26 Q1）。
  // showLineCompass 关时 lineCompass 已返回 null。不能看 events.length：锚点为空时启程句是上面才推进去的。
  const compassReplaced = Boolean(lineCompass.value);
  const cleared = ready && !chapter && !events.length;
  const next = Boolean(departure);
  // 脱节哨兵（零成本确定性）：停滞轮数超阈值 → UI 预警"主线疑似脱节"，只提示、不改任何数据。
  // 阈值 10 高于强引子(7)，避免正常卡关误报；治本对齐仍靠进度审计对账。
  const stallTurns = Number(rt.stallTurns) || 0;
  const stalled = stallTurns >= 10;
  if (!chapter && !events.length && !next && !stalled) return null;
  const signal = rt.divergenceSignal;
  const canReturn = signal?.level === 'medium' || signal?.level === 'high' || stalled;
  // 玩家可见的推进引导：停滞数轮且这一拍有可点的主线动作时出现（非调试信息）。
  const mainAction = anchor ? sidebarStoryActions().find((a: any) => a.eventId === anchor.id) : undefined;
  const anchorView = anchor ? resolveScenarioEventNarrative(anchor, rt.flags || {}, rt.divergences, rt, save) : null;
  // 任务模式（story.quest 开）：不出「主线 · 行动」按钮提示（玩家看任务日志、直接说做法；空转提示由 questLog 分级放出）。
  const stallHint = questGuideOn.value ? '' : questStallHint(stallTurns, mainAction?.label, anchorView?.objective);
  return {
    chapter: chapter ? `章节：${storyChapterTitle(rt.modId, anchor?.id, chapter.title || chapter.id)}` : '',
    events: compassReplaced ? [] : events,
    moreCount,
    cleared,
    next,
    nextStageId: next ? String(rt.nextStageReadyId) : '',
    stalled,
    // 停滞预警写的是事件对账与 API 管理里的开关，属内部诊断：只在设置里开了调试模式时显示（真机 da893388 #1）
    stallDebug: stalled && debugLogger.isDebugMode(),
    stallCount: stallTurns,
    stallHint,
    signal,
    // 偏离评分属内部诊断：与停滞预警一样只在调试模式显示（fix5939-4）
    divergenceDebug: (signal?.level === 'medium' || signal?.level === 'high') && debugLogger.isDebugMode(),
    canReturn,
  };
});
const actorView = computed(() => {
  const rt: any = (gameStateStore.worldState as any)?.剧本模组;
  if (!rt || typeof rt !== 'object') return null;
  const anchor: any = getScenarioFocusEvent(rt);
  const contract = anchor?.worldActor;
  const engine = rt.actorEngine || {};
  const receipts = Array.isArray(engine.receipts) ? engine.receipts.slice(-3).reverse() : [];
  const entitlements = Array.isArray(engine.entitlements) ? engine.entitlements.slice(-3).reverse() : [];
  if (!contract && !receipts.length && !entitlements.length) return null;
  const names = new Map((rt.canon?.characters || []).map((character: any) => [character.id, character.name]));
  const visibleIds = new Set(Array.isArray(engine.visibleDecisionIds) ? engine.visibleDecisionIds : []);
  const decisions = Array.isArray(engine.decisions)
    ? engine.decisions.filter((item: any) => visibleIds.has(item.id)).map((item: any) => ({
      id: String(item.id || ''),
      actorName: String(names.get(item.actorId) || item.actorId || ''),
      signal: String(item.visibleSignal || item.label || ''),
    }))
    : [];
  const agenda = contract?.agendas?.find((item: any) => item.id === engine.activeAgendaId) || contract?.agendas?.[0];
  if (!decisions.length && agenda) {
    decisions.push({
      id: String(agenda.id || ''),
      actorName: String(names.get(agenda.characterId) || ''),
      signal: String(agenda.visibleSignal || ''),
    });
  }
  return {
    pressure: String(contract?.pressure?.summary || ''),
    decisions,
    opportunities: Array.isArray(contract?.opportunities)
      ? contract.opportunities
        .filter((item: any) =>
          !engine.opportunityStates
          || ['available', 'tracked'].includes(String(engine.opportunityStates[item.id]?.status || '')))
        .map((item: any) => {
          const opportunityState = engine.opportunityStates?.[item.id] || {};
          const contractSteps = item.completionContract?.steps || [];
          const progressCurrent = Math.max(0, Number(opportunityState.completionStepIndex) || 0);
          const remainingSteps = Math.max(0, contractSteps.length - progressCurrent);
          const currentStep = contractSteps[progressCurrent]?.label || '';
          const turn = Math.max(0, Number(rt.worldTurn) || 0);
          const timelineState = rt.eventTimeline?.[anchor?.id];
          const deadlineTurns = Number(anchor?.timeline?.deadlineTurns);
          const deadlineRemaining = Number.isFinite(deadlineTurns) && timelineState
            ? Math.max(0, Number(timelineState.eligibleAtTurn) + deadlineTurns - turn)
            : undefined;
          const persistent = item.completionContract?.expiry === 'persistent';
          const trackedRemaining = !persistent && opportunityState.status === 'tracked'
            && opportunityState.trackedAtTurn !== undefined
            ? Math.max(0, TRACKED_OPPORTUNITY_MAX_TURNS - (turn - Number(opportunityState.trackedAtTurn)))
            : undefined;
          const availableRemaining = !persistent && opportunityState.status === 'available'
            && item.expiresAfterTurns !== undefined
            ? Math.max(0, Number(item.expiresAfterTurns) - (turn - Number(opportunityState.surfacedAtTurn || turn)))
            : undefined;
          const candidates = [deadlineRemaining, trackedRemaining, availableRemaining]
            .filter((value): value is number => value !== undefined);
          const remainingTurns = candidates.length ? Math.min(...candidates) : undefined;
          const windowText = remainingTurns === undefined
            ? (persistent ? '无硬截止，可自行安排' : '')
            : remainingTurns <= 0
              ? '窗口已到截止'
              : remainingTurns === 1
                ? '最后 1 次重要行动'
                : `预计还可进行 ${remainingTurns} 次重要行动${remainingTurns < remainingSteps ? '，已不足以完整兑现' : ''}`;
          return {
            ...item,
            progressCurrent,
            progressTotal: contractSteps.length,
            currentStep,
            windowText,
            windowTight: remainingTurns !== undefined && remainingTurns <= Math.max(1, remainingSteps),
          };
        })
        .slice(0, 2)
      : [],
    trackedId: engine.anchorEventId === anchor?.id ? String(engine.trackedOpportunityId || '') : '',
    receipts,
    entitlements,
  };
});
const trackOpportunity = async (opportunityId: string) => {
  if (trackingOpportunity.value) return;
  trackingOpportunity.value = opportunityId;
  stageSwitchError.value = '';
  try {
    const save = gameStateStore.toSaveData();
    if (!save) throw new Error('存档数据不完整');
    const result = trackStoryOpportunity(save, opportunityId);
    if (!result.ok) throw new Error(result.reason || '当前机会已失效');
    gameStateStore.loadFromSaveData(save);
    await gameStateStore.saveGame();
  } catch (error) {
    stageSwitchError.value = String((error as Error)?.message || error);
  } finally {
    trackingOpportunity.value = '';
  }
};
const router = useRouter();
const goNextStage = async () => {
  if (stageSwitching.value) return;
  stageSwitching.value = true;
  stageSwitchError.value = '';
  try {
    // 下一关在别国：启程改为打开地图点选（用户 2026-11-02 拍板④；与主面板启程按钮同一判定）。
    const departureSave = gameStateStore.toSaveData();
    const mapTarget = departureSave ? stageDepartureMapTarget(departureSave, BUILTIN_SCENARIO_MODS) : undefined;
    if (departureSave && mapTarget) {
      gameStateStore.systemExtensions = (departureSave as any).系统.扩展;
      await gameStateStore.saveGame();
      stageSwitchError.value = crossCountryStoryTravelToast(mapTarget);
      await router.push('/game/world-map');
      return;
    }
    const result = await gameStateStore.transitionToNextStage(questMain.value?.nextStageId || undefined);
    if (!result.ok) stageSwitchError.value = result.reason || '切换失败';
  } catch (error) {
    stageSwitchError.value = String((error as Error)?.message || error);
  } finally {
    stageSwitching.value = false;
  }
};
const cutBackToCanon = async () => {
  if (returningToCanon.value) return;
  returningToCanon.value = true;
  stageSwitchError.value = '';
  try {
    const save = gameStateStore.toSaveData();
    if (!save) throw new Error('存档数据不完整');
    const result = returnToCanonAnchor(save);
    if (!result.ok) throw new Error(result.reason || '当前无法回轨');
    gameStateStore.loadFromSaveData(save);
    await gameStateStore.saveGame();
  } catch (error) {
    stageSwitchError.value = String((error as Error)?.message || error);
  } finally {
    returningToCanon.value = false;
  }
};
// 即兴目标（LLM 维护的跨轮任务槽，上限 3）
const questGoals = computed(() => {
  const goals: any = (gameStateStore.systemExtensions as any)?.任务追踪?.即兴目标;
  if (!Array.isArray(goals)) return [] as string[];
  return goals.slice(0, 3).map((g: any) => typeof g === 'string' ? g : g?.标题 || '').filter(Boolean);
});
// 编年史里跨关继承的拍可能只记了事件 id（runtime 当前关查不到 name 时落 id）：显示时按 当前关事件→全部内置关/内容包关 查名，查不到给可读兜底。
let builtinEventNames: Map<string, string> | null = null;
const chronicleEventName = (rt: any, id: string): string | undefined => {
  const own = Array.isArray(rt?.events) ? rt.events.find((event: any) => event?.id === id)?.name : undefined;
  if (typeof own === 'string' && own.trim()) return own;
  builtinEventNames ||= eventNameIndex(BUILTIN_SCENARIO_MODS as any);
  return builtinEventNames.get(id);
};
const worldlineEntries = computed(() => {
  const rt: any = (gameStateStore.worldState as any)?.剧本模组;
  if (!Array.isArray(rt?.divergences)) return [] as Array<{ id: string; worldDelta: string; receipt: string }>;
  const names = new Map((rt?.canon?.characters || []).map((character: any) => [character.id, character.name]));
  const statusText: Record<string, string> = {
    alive: '生还', dead: '死亡', longrest: '长养', incapacitated: '失能', missing: '失踪',
  };
  return rt.divergences.slice(-5).reverse()
    .filter((item: any) => item && item.revealed !== false && typeof item.worldDelta === 'string')
    .map((item: any, index: number) => ({
      id: String(item.id || `divergence-${index}`),
      worldDelta: playerFacingText(item.worldDelta, id => chronicleEventName(rt, id)),
      receipt: Array.isArray(item.characterStates)
        ? item.characterStates.map((state: any) => {
          const name = names.get(state.characterId) || String(state.characterId || '').split('.').at(-1);
          return `${name}：${statusText[String(state.status || '').toLowerCase()] || state.status}`;
        }).filter(Boolean).join('、')
        : '',
    }));
});
const chronicleEntries = computed(() => {
  const rt: any = (gameStateStore.worldState as any)?.剧本模组;
  if (!Array.isArray(rt?.chronicle)) return [] as Array<{ id: string; mark: string; title: string; detail: string }>;
  // 旧试玩档可能已经把同一 worldDelta 同时记为“来报”与“世界自行推进”。
  // 展示层按正文去重，并优先保留符合玩家认知时点的事后消息条目。
  const deduped = new Map<string, any>();
  for (const item of rt.chronicle.slice(-16)) {
    if (!item || typeof item.title !== 'string') continue;
    const key = typeof item.detail === 'string' && item.detail.trim()
      ? item.detail.trim()
      : String(item.id || item.title);
    const previous = deduped.get(key);
    const isReport = item.id?.endsWith('.revealed') || item.title === '消息传来' || item.title === '来报' || /急报|密报|来报/.test(item.title);
    const previousIsReport = previous && (previous.id?.endsWith('.revealed') || previous.title === '消息传来' || previous.title === '来报' || /急报|密报|来报/.test(previous.title));
    if (!previous || (isReport && !previousIsReport)) deduped.set(key, item);
  }
  return [...deduped.values()]
    .sort((left: any, right: any) => Number(right.sequence || 0) - Number(left.sequence || 0))
    .slice(0, 8)
    .filter((item: any) => item && typeof item.title === 'string')
    .map((item: any, index: number) => ({
      id: String(item.id || `chronicle-${index}`),
      mark: item.type === 'stage' ? '◆' : item.type === 'world' ? '◇' : '·',
      title: playerFacingText(String(item.title), id => chronicleEventName(rt, id)),
      detail: typeof item.detail === 'string' ? playerFacingText(item.detail, id => chronicleEventName(rt, id)) : '',
    }));
});

// 新界面「前情」（用户 2026-11-24「按推荐」：前因和概要先试用存档里的记忆）：只放长期记忆（总结过的那一栏），只换掉内部用词，不改写。老界面不放。
// 中期记忆不放：拿真玩过的档看过，是一手一条的流水，一场架会连着占好几条，还夹着「尚未结算」这类话
const recapEntries = computed(() => {
  if (!uiNewActive.value) return [] as string[];
  const rt: any = (gameStateStore.worldState as any)?.剧本模组;
  const lines = (list: unknown) => (Array.isArray(list) ? list : [])
    .filter((item): item is string => typeof item === 'string' && !!item.trim())
    .map(item => playerFacingText(item.trim(), id => chronicleEventName(rt, id)));
  return lines(gameStateStore.memory?.长期记忆);
});

// 自动计算当前年龄（基于出生日期）
const currentAge = computed(() => {
  const birthdate = characterInfo.value?.出生日期;
  const gameTime = gameStateStore.gameTime;

  if (birthdate && gameTime) {
    return calculateAgeFromBirthdate(birthdate, gameTime);
  }

  // 兜底：返回寿命当前值
  return gameStateStore.attributes?.寿命?.当前 || 0;
});

// 收缩状态
const talentsCollapsed = ref(false);
const statusCollapsed = ref(false);

// 模态框状态（通过 uiStore 管理，不再需要本地状态）

// 时间显示格式化
const formatTimeDisplay = (time: string | undefined): string => {
  if (!time || time === '未指定') return '';
  if (time === '永久') return '永久';

  // 处理数字形式的时间（分钟）
  if (/^\d+$/.test(time)) {
    const minutes = parseInt(time);
    if (minutes >= 60) {
      const hours = Math.floor(minutes / 60);
      const mins = minutes % 60;
      return mins > 0 ? `${hours}时${mins}分` : `${hours}时`;
    }
    return `${minutes}分钟`;
  }

  return time;
};



// 计算百分比的工具方法
const realmProgressPercent = computed(() => {
  if (!gameStateStore.attributes?.境界) return 0;
  const progress = gameStateStore.attributes.境界.当前进度;
  const maxProgress = gameStateStore.attributes.境界.下一级所需;
  if (!maxProgress || maxProgress <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((progress / maxProgress) * 100)));
});

// 「可突破!」与冲关闸门同一判据、同一份存档快照（canBreakthrough：后期、进度满、未到上限），不再只看百分比（真机 db4278a0247b）。
const breakthroughReady = computed(() => Boolean(gameStateStore.attributes?.境界) && canBreakthrough(gameStateStore.toSaveData()));
// 「可冲刺」：进度 90–99%，且未到练功上限（atTrainingCap，与 canBreakthrough 同源；默认即境界最高级）——最高境界已无关可冲，不再显示（真机 658435d5eb8b）。
const sprintReady = computed(() => realmProgressPercent.value >= 90 && realmProgressPercent.value < 100
  && Boolean(gameStateStore.attributes?.境界) && !atTrainingCap(gameStateStore.toSaveData()));

const isRealmProgressAvailable = computed(() => {
  const maxProgress = gameStateStore.attributes?.境界?.下一级所需;
  return typeof maxProgress === 'number' && maxProgress > 0;
});

// 突破说明与「可冲刺」「可突破!」同源：已到练功上限时不再显示「后期进度满后可冲关」（真机 da893388 复测①）。
const breakthroughText = computed(() => (gameStateStore.attributes?.境界 ? breakthroughHint(gameStateStore.toSaveData()) : ''));

const realmWaitingText = computed(() => {
  const desc = breakthroughText.value;
  if (desc) return `${t('等待仙缘')} · ${desc}`;
  return t('等待仙缘');
});

// 根据进度百分比返回CSS类名
const getRealmProgressClass = (): string => {
  if (breakthroughReady.value) return 'realm-breakthrough';  // 红色 - 可突破（同冲关闸门判据）
  if (sprintReady.value) return 'realm-sprint';  // 黄色 - 可冲刺（同上，最高境界不显示）
  return '';                                         // 紫色 - 默认
};

// 计算生命体征百分比
const getVitalPercent = (type: '气血' | '灵气' | '神识') => {
  if (!gameStateStore.attributes) return 0;
  const vital = (gameStateStore.attributes as any)[type];
  if (!vital?.当前 || !vital?.上限) return 0;
  return Math.round((vital.当前 / vital.上限) * 100);
};

// 计算寿命百分比（使用计算后的年龄）
const getLifespanPercent = () => {
  const maxLifespan = gameStateStore.attributes?.寿命?.上限;
  if (!maxLifespan) return 0;
  return Math.round((currentAge.value / maxLifespan) * 100);
};

// 获取天赋数据
const getTalentData = (talent: string): any => {
  // 从角色身份信息（V3：gameStateStore.character）的天赋列表中查找
  const baseInfoValue = gameStateStore.character;
  if (baseInfoValue?.天赋 && Array.isArray(baseInfoValue.天赋)) {
    const talentDetail = baseInfoValue.天赋.find((t: any) => t.名称 === talent);
    if (talentDetail) {
      return talentDetail;
    }
  }

  // 向后兼容：从三千大道系统中查找
  const daoDataValue = gameStateStore.thousandDao;
  const daoProgress = daoDataValue?.大道列表?.[talent];
  return daoProgress;
};

// 显示天赋详情
const showTalentDetail = (talent: string) => {
  // 首先尝试从角色的天赋列表中查找(AI生成的自定义天赋)
  const baseInfoValue = characterInfo.value;
  const customTalent = baseInfoValue?.天赋?.find((t: any) => t.name === talent);

  // 然后从LOCAL_TALENTS中查找天赋信息(前端内嵌天赋)
  const localTalent = LOCAL_TALENTS.find(t => t.name === talent);

  // 优先使用自定义天赋数据,其次使用内嵌天赋数据
  const talentInfo = customTalent ? {
    description: customTalent.description || '自定义天赋'
  } : localTalent ? {
    description: localTalent.description || ''
  } : {
    description: `天赋《${talent}》的详细描述暂未开放，请期待后续更新。`
  };

  // 构建详情内容文本（只显示描述）
  const contentText = talentInfo.description;

  uiStore.showDetailModal({
    title: talent,
    content: contentText
  });
};

// 显示状态效果详情
const showStatusDetail = (effect: StatusEffect) => {
  if (!effect || !effect.状态名称) {
    console.warn('[RightSidebar] 状态效果数据异常，无法显示详情', effect);
    return;
  }
  uiStore.showDetailModal({
    title: effect.状态名称,
    component: StatusDetailCard,
    props: { effect }
  });
};

const formatRealmDisplay = (realm?: unknown): string => {
  return formatRealmWithStage(realm);
};

// 获取声望显示文本
const getReputationDisplay = (): string => {
  const reputation = playerStatus.value?.声望;
  if (reputation === undefined || reputation === null) {
    return '籍籍无名';
  }

  const repValue = Number(reputation);

  // 负数声望（恶名）
  if (repValue < 0) {
    if (repValue <= -5000) return `恶名昭彰 (${repValue})`;
    if (repValue <= -1000) return `臭名远扬 (${repValue})`;
    if (repValue <= -500) return `声名狼藉 (${repValue})`;
    if (repValue <= -100) return `恶名在外 (${repValue})`;
    return `小有恶名 (${repValue})`;
  }

  // 正数声望
  if (repValue >= 10000) return `传说人物 (${repValue})`;
  if (repValue >= 5000) return `名满天下 (${repValue})`;
  if (repValue >= 3000) return `威震四方 (${repValue})`;
  if (repValue >= 1000) return `名动一方 (${repValue})`;
  if (repValue >= 500) return `声名远播 (${repValue})`;
  if (repValue >= 100) return `小有名气 (${repValue})`;

  return '籍籍无名';
};

// 获取声望CSS类名
const getReputationClass = (): string => {
  const reputation = playerStatus.value?.声望;
  if (reputation === undefined || reputation === null) {
    return 'reputation-neutral';
  }

  const repValue = Number(reputation);

  if (repValue < 0) {
    if (repValue <= -5000) return 'reputation-evil-legendary';
    if (repValue <= -1000) return 'reputation-evil-high';
    if (repValue <= -500) return 'reputation-evil-medium';
    if (repValue <= -100) return 'reputation-evil-low';
    return 'reputation-evil-minor';
  }

  if (repValue >= 10000) return 'reputation-legendary';
  if (repValue >= 5000) return 'reputation-famous';
  if (repValue >= 3000) return 'reputation-renowned';
  if (repValue >= 1000) return 'reputation-notable';
  if (repValue >= 500) return 'reputation-known';
  if (repValue >= 100) return 'reputation-minor';

  return 'reputation-neutral';
};
</script>

<style scoped>
.right-sidebar {
  width: 100%;
  height: 100%;
  padding: 10px 6px;
  box-sizing: border-box;
  font-family: var(--font-family-sans-serif);
  display: flex;
  flex-direction: column;
  background: var(--color-surface);
  border-radius: 0;
  position: relative;
  isolation: isolate;
  overflow: hidden;
}

.right-sidebar::before {
  content: '';
  position: absolute;
  inset: 0;
  background:
    radial-gradient(ellipse 80% 50% at 90% 0%, rgba(var(--color-primary-rgb), 0.08), transparent),
    radial-gradient(ellipse 60% 40% at 5% 5%, rgba(var(--color-accent-rgb), 0.06), transparent);
  pointer-events: none;
  z-index: 0;
}

.sidebar-header,
.sidebar-content,
.no-character {
  position: relative;
  z-index: 1;
}

.sidebar-header {
  margin: 0 0 10px 0;
  padding: 10px 8px;
  border-bottom: 1px solid rgba(var(--color-border-rgb), 0.3);
  background: transparent;
}

.sidebar-title {
  margin: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: 1rem;
  font-weight: 600;
  color: var(--color-text);
  text-align: center;
}

.title-icon {
  color: var(--color-primary);
  flex-shrink: 0;
}
.title-badge {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 9999px;
  background: var(--color-primary);
  color: #fff;
  font-weight: 600;
  font-size: 12px;
  letter-spacing: 0.2px;
}

/* 移除深色主题硬编码，使用CSS变量自动适配 */

.sidebar-content {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
  padding-right: 2px;
  min-width: 0;
}

.sidebar-content::-webkit-scrollbar {
  width: 4px;
}

.sidebar-content::-webkit-scrollbar-track {
  background: transparent;
}

.sidebar-content::-webkit-scrollbar-thumb {
  background: transparent;
  border-radius: 2px;
}

[data-theme="dark"] .sidebar-content::-webkit-scrollbar-thumb {
  background: transparent;
}

/* 角色基本信息样式 */
.character-info-section {
  margin-bottom: 16px;
  padding: 12px;
  background: linear-gradient(160deg, rgba(var(--color-surface-rgb), 0.86), rgba(var(--color-surface-rgb), 0.72));
  border: 1px solid rgba(var(--color-border-rgb), 0.6);
  border-radius: 4px;
  box-shadow: 0 12px 24px rgba(0, 0, 0, 0.08);
}

.character-basic {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.character-basic .detail-item {
  background: var(--color-surface-hover);
  border-radius: 6px;
  padding: 8px;
  font-size: 0.75rem;
}

.character-basic .detail-label {
  color: var(--color-text-secondary);
  font-weight: 500;
}

.character-basic .detail-value {
  color: var(--color-text);
  font-weight: 600;
}

/* 角色状态区域样式 */
.character-state-section {
  margin-bottom: 16px;
  padding: 12px;
  background: linear-gradient(160deg, rgba(var(--color-surface-rgb), 0.86), rgba(var(--color-surface-rgb), 0.72));
  border: 1px solid rgba(var(--color-border-rgb), 0.6);
  border-radius: 4px;
  box-shadow: 0 12px 24px rgba(0, 0, 0, 0.08);
}

.character-states {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.state-item {
  background: var(--color-surface-hover);
  border-radius: 6px;
  padding: 8px;
}

.state-label {
  font-size: 0.75rem;
  color: var(--color-text-secondary);
  font-weight: 500;
  margin-bottom: 4px;
  display: block;
}

.state-content {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.state-text {
  font-size: 0.7rem;
  color: var(--color-text-muted);
  text-align: center;
}

.progress-fill.cultivation {
  background: linear-gradient(90deg, #8a6fa8, #a189bd);
}

/* 境界进度条 - 冲刺状态（90-99%）黄色 */
.progress-fill.cultivation.realm-sprint {
  background: linear-gradient(90deg, #c69431, #d5aa4a);
  box-shadow: 0 0 8px rgba(198, 148, 49, 0.4);
}

/* 境界进度条 - 突破状态（100%）红色 */
.progress-fill.cultivation.realm-breakthrough {
  background: linear-gradient(90deg, #c34b3c, #cd6f5f);
  box-shadow: 0 0 12px rgba(195, 75, 60, 0.5);
  animation: breakthrough-pulse 1.5s ease-in-out infinite;
}

@keyframes breakthrough-pulse {
  0%, 100% {
    box-shadow: 0 0 8px rgba(195, 75, 60, 0.4);
  }
  50% {
    box-shadow: 0 0 16px rgba(195, 75, 60, 0.7);
  }
}

/* 进度文本颜色变化 */
.progress-text.realm-sprint {
  color: #c69431;
  font-weight: 600;
}

.progress-text.realm-breakthrough {
  color: #c34b3c;
  font-weight: 700;
}

/* 突破和冲刺提示 */
.breakthrough-hint {
  font-size: 0.6rem;
  color: #c34b3c;
  font-weight: 700;
  margin-left: 4px;
  animation: hint-blink 1s ease-in-out infinite;
}

.sprint-hint {
  font-size: 0.6rem;
  color: #c69431;
  font-weight: 600;
  margin-left: 4px;
}

@keyframes hint-blink {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.5; }
}

/* 收缩区域通用样式 */
.collapsible-section {
  margin-bottom: 10px;
  padding: 0;
  background: rgba(var(--color-surface-rgb), 0.5);
  border: 1px solid rgba(var(--color-border-rgb), 0.4);
  border-radius: 10px;
  backdrop-filter: blur(4px);
}

.section-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 12px;
  cursor: pointer;
  transition: background 0.2s ease;
  border-radius: 10px 10px 0 0;
}

.section-header:hover {
  background: rgba(var(--color-surface-rgb), 0.4);
}

.collapse-toggle {
  background: none;
  border: none;
  color: var(--color-text-secondary);
  cursor: pointer;
  padding: 4px;
  border-radius: 4px;
  transition: all 0.2s ease;
  display: flex;
  align-items: center;
  justify-content: center;
}

.collapse-toggle:hover {
  color: var(--color-text);
  background: var(--color-surface-hover);
}

.collapse-toggle svg {
  transform: rotate(0deg);
  transition: transform 0.2s ease;
}

.collapse-toggle.collapsed svg {
  transform: rotate(-90deg);
}

.status-details {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-top: 8px;
}

.current-status {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--color-border);
}

.current-status .status-details {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 0;
}

.detail-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 8px;
  background: var(--color-surface-hover);
  border-radius: 4px;
  font-size: 0.75rem;
}

.detail-label {
  color: var(--color-text-secondary);
  font-weight: 500;
}

.detail-value {
  color: var(--color-text);
  font-weight: 600;
}

/* 六维灵根区域样式 */
.attributes-section {
  margin-bottom: 16px;
  padding: 12px;
  background: linear-gradient(160deg, rgba(var(--color-surface-rgb), 0.86), rgba(var(--color-surface-rgb), 0.72));
  border: 1px solid rgba(var(--color-border-rgb), 0.6);
  border-radius: 4px;
  box-shadow: 0 12px 24px rgba(0, 0, 0, 0.08);
}

.attributes-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 8px;
  margin-bottom: 12px;
}

.attribute-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: 6px;
  transition: all 0.2s ease;
}

.attribute-item:hover {
  background: var(--color-surface-hover);
  border-color: var(--color-border-hover);
}

.attr-info {
  flex: 1;
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.attr-name {
  font-size: 0.75rem;
  color: var(--color-text-secondary);
  font-weight: 500;
}

.attr-value {
  font-size: 0.85rem;
  color: var(--color-text);
  font-weight: 700;
}

.attr-quality {
  font-size: 0.65rem;
  padding: 2px 6px;
  border-radius: 4px;
  font-weight: 600;
  border: 1px solid;
}

/* 属性品质颜色 */
.quality-purple .attr-quality {
  background: #8a6fa8;
  color: white;
  border-color: #8a6fa8;
}

.quality-orange .attr-quality {
  background: #c69431;
  color: white;
  border-color: #c69431;
}

.quality-blue .attr-quality {
  background: #4c87ad;
  color: white;
  border-color: #4c87ad;
}

.quality-green .attr-quality {
  background: #4f9b7e;
  color: white;
  border-color: #4f9b7e;
}

.quality-gray .attr-quality {
  background: #78736a;
  color: white;
  border-color: #78736a;
}

/* 灵根和声望信息 */
.spiritual-info {
  border-top: 1px solid var(--color-border);
  padding-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.info-row {
  display: flex;
}

.info-item {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 8px;
  background: var(--color-surface);
  border-radius: 4px;
  font-size: 0.75rem;
}

.info-label {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--color-text-secondary);
  font-weight: 500;
}

.info-icon {
  flex-shrink: 0;
}

.info-icon.spiritual {
  color: var(--color-accent);
}

.info-icon.reputation {
  color: var(--color-warning);
}

.info-value {
  color: var(--color-text);
  font-weight: 600;
}

/* 图标颜色 */
.section-icon.attributes {
  color: var(--color-accent);
}

/* 通用区块样式 */
.ai-chat-section,
.info-section,
.cultivation-section,
.vitals-section,
.attributes-section,
.location-section,
.wealth-section {
  margin-bottom: 10px;
  padding: 10px;
  background: rgba(var(--color-surface-rgb), 0.5);
  border: 1px solid rgba(var(--color-border-rgb), 0.4);
  border-radius: 10px;
  backdrop-filter: blur(4px);
}

/* 天赋神通特定样式 */
.talents-list {
  padding: 0 12px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* 空状态样式 */
.empty-talents,
.empty-status {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 16px;
  text-align: center;
  gap: 0.5rem;
}

.empty-text {
  color: var(--color-text-secondary);
  font-size: 0.95rem;
  font-weight: 500;
  margin-bottom: 0.25rem;
}


/* 新的标签式状态效果样式 */
.status-tags-container {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 12px;
}

.status-tag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 8px;
  border-radius: 16px;
  font-size: 0.75rem;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s ease;
  border: 1px solid;
  white-space: nowrap;
  max-width: 100%;
  overflow: hidden;
}

.status-tag.buff {
  background: linear-gradient(135deg, rgba(var(--color-success-rgb), 0.2), rgba(var(--color-success-rgb), 0.1));
  border-color: rgba(var(--color-success-rgb), 0.4);
  color: var(--color-success);
}

.status-tag.debuff {
  background: linear-gradient(135deg, rgba(var(--color-error-rgb), 0.2), rgba(var(--color-error-rgb), 0.1));
  border-color: rgba(var(--color-error-rgb), 0.4);
  color: var(--color-danger);
}

.status-tag:hover {
  transform: translateY(-1px);
}

.status-tag.buff:hover {
  background: linear-gradient(135deg, rgba(var(--color-success-rgb), 0.25), rgba(var(--color-success-rgb), 0.15));
  border-color: rgba(var(--color-success-rgb), 0.5);
}

.status-tag.debuff:hover {
  background: linear-gradient(135deg, rgba(var(--color-error-rgb), 0.25), rgba(var(--color-error-rgb), 0.15));
  border-color: rgba(var(--color-error-rgb), 0.5);
}

.tag-icon {
  font-size: 0.8rem;
  flex-shrink: 0;
}

.tag-name {
  font-weight: 600;
  flex-shrink: 0;
  min-width: 0;
  max-width: 12rem;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tag-intensity {
  font-size: 0.65rem;
  background: rgba(var(--color-warning-rgb), 0.8);
  /* 藤黄底上用墨字：原来跟正文同色只有 1.8:1 */
  color: #1a1d21;
  padding: 1px 4px;
  border-radius: 8px;
  font-weight: 600;
  flex-shrink: 0;
}

.tag-time {
  font-size: 0.65rem;
  opacity: 0.8;
  font-weight: 400;
  flex-shrink: 0;
}
/* 标题样式 - 图标和文字在一行 */
.section-title {
  margin: 0;
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--color-text);
  padding-bottom: 6px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.section-title span {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.section-icon {
  color: var(--color-primary);
  opacity: 0.8;
  flex-shrink: 0;
}

.section-icon.gold {
  color: var(--color-warning);
}

.vital-icon {
  flex-shrink: 0;
}

.vital-icon.blood { color: var(--vital-health); }
.vital-icon.mana { color: var(--vital-lingqi); }
.vital-icon.spirit { color: var(--vital-spirit); }
.vital-icon.lifespan { color: var(--vital-lifespan); }
.vital-icon.reputation { color: var(--color-warning); }

/* 声望显示样式 */
.reputation-display {
  margin-top: 8px;
  border-top: 1px solid rgba(var(--color-border-rgb), 0.3);
  padding-top: 8px;
}

.reputation-item {
  background: rgba(var(--color-surface-rgb), 0.6);
  border-radius: 8px;
  padding: 8px;
  border: 1px solid rgba(var(--color-border-rgb), 0.3);
  transition: all 0.2s ease;
}

.reputation-item:hover {
  background: rgba(var(--color-surface-rgb), 0.8);
}

.reputation-info {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.reputation-label {
  font-size: 0.75rem;
  color: var(--color-text-secondary);
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 4px;
}

.reputation-value {
  font-size: 0.8rem;
  font-weight: 600;
  padding: 2px 6px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  gap: 4px;
  transition: all 0.3s ease;
}

/* 声望等级配色 */
.reputation-neutral {
  color: var(--color-text-secondary);
  background: rgba(128, 128, 128, 0.1);
  border: 1px solid rgba(128, 128, 128, 0.3);
}

/* 正面声望 */
.reputation-minor {
  color: #4f9b7e;
  background: rgba(79, 155, 126, 0.1);
  border: 1px solid rgba(79, 155, 126, 0.3);
}

.reputation-known {
  color: #4c87ad;
  background: rgba(76, 135, 173, 0.1);
  border: 1px solid rgba(76, 135, 173, 0.3);
}

.reputation-notable {
  color: #8a6fa8;
  background: rgba(138, 111, 168, 0.1);
  border: 1px solid rgba(138, 111, 168, 0.3);
}

.reputation-renowned {
  color: #c69431;
  background: rgba(198, 148, 49, 0.1);
  border: 1px solid rgba(198, 148, 49, 0.3);
}

.reputation-famous {
  color: #f97316;
  background: rgba(249, 115, 22, 0.1);
  border: 1px solid rgba(249, 115, 22, 0.3);
}

.reputation-legendary {
  color: #a83a2c;
  background: linear-gradient(135deg, rgba(168, 58, 44, 0.2), rgba(195, 75, 60, 0.1));
  border: 1px solid rgba(168, 58, 44, 0.4);
  box-shadow: 0 0 8px rgba(168, 58, 44, 0.3);
}

/* 负面声望（恶名） */
.reputation-evil-minor {
  color: #78736a;
  background: rgba(107, 114, 128, 0.1);
  border: 1px solid rgba(107, 114, 128, 0.3);
}

.reputation-evil-low {
  color: #c34b3c;
  background: rgba(195, 75, 60, 0.1);
  border: 1px solid rgba(195, 75, 60, 0.3);
}

.reputation-evil-medium {
  color: #a83a2c;
  background: rgba(168, 58, 44, 0.1);
  border: 1px solid rgba(168, 58, 44, 0.3);
}

.reputation-evil-high {
  color: #7a2b22;
  background: rgba(153, 27, 27, 0.1);
  border: 1px solid rgba(153, 27, 27, 0.3);
}

.reputation-evil-legendary {
  color: #6b2a22;
  background: linear-gradient(135deg, rgba(127, 29, 29, 0.2), rgba(153, 27, 27, 0.1));
  border: 1px solid rgba(127, 29, 29, 0.4);
  box-shadow: 0 0 8px rgba(127, 29, 29, 0.4);
}

.reputation-number {
  font-size: 0.7rem;
  color: var(--color-text-secondary);
  opacity: 0.8;
}

/* 点击提示样式 */
.clickable {
  cursor: pointer;
  transition: all 0.2s ease;
}
.clickable:hover {
  transform: translateY(-1px);
}

/* 天赋卡片样式 */
.talent-card {
  background: rgba(var(--color-accent-rgb), 0.08);
  border: 1px solid rgba(var(--color-accent-rgb), 0.2);
  border-left: 3px solid var(--color-accent);
  border-radius: 8px;
  padding: 12px;
  transition: all 0.2s ease;
  position: relative;
}

.talent-card:hover {
  background: rgba(var(--color-accent-rgb), 0.12);
  border-color: rgba(var(--color-accent-rgb), 0.3);
  transform: translateX(3px);
}

.talent-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  position: relative;
  z-index: 1;
}

.talent-name {
  font-size: 0.9rem;
  font-weight: 700;
  color: var(--color-accent);
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
}

.talent-level {
  font-size: 0.75rem;
  color: var(--color-warning);
  font-weight: 600;
  background: linear-gradient(135deg, rgba(var(--color-warning-rgb), 0.2), rgba(var(--color-warning-rgb), 0.1));
  padding: 4px 10px;
  border-radius: 12px;
  border: 1px solid rgba(var(--color-warning-rgb), 0.3);
  backdrop-filter: blur(4px);
}

.talent-progress {
  margin-top: 10px;
  position: relative;
  z-index: 1;
}

.progress-fill.talent {
  background: linear-gradient(90deg, var(--color-accent), var(--color-accent-hover), rgba(var(--color-accent-rgb), 0.9));
  box-shadow: 0 2px 8px rgba(var(--color-accent-rgb), 0.3);
}

/* 生命体征样式 */
.vitals-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.vital-item {
  background: rgba(var(--color-surface-rgb), 0.6);
  border-radius: 8px;
  padding: 10px;
  border: 1px solid rgba(var(--color-border-rgb), 0.3);
  transition: all 0.2s ease;
}

.vital-item:hover {
  background: rgba(var(--color-surface-rgb), 0.8);
}

.vital-info {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}

.vital-name {
  font-size: 0.8rem;
  color: var(--color-text-secondary);
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 6px;
}

.vital-text {
  font-size: 0.75rem;
  color: var(--color-text);
  font-weight: 600;
}

.progress-bar {
  height: 6px;
  background: var(--color-surface-light);
  border-radius: 3px;
  overflow: hidden;
  position: relative;
}

.progress-fill {
  height: 100%;
  border-radius: 3px;
  transition: width 0.5s cubic-bezier(0.4, 0, 0.2, 1);
}


.progress-fill.health { background: var(--vital-health); }
.progress-fill.mana { background: var(--vital-lingqi); }
.progress-fill.spirit { background: var(--vital-spirit); }
/* 寿元进度条统一紫色 */
.progress-fill.lifespan { background: var(--vital-lifespan); }

/* 修为状态样式 */
.realm-display {
  background: rgba(var(--color-surface-rgb), 0.6);
  border: 1px solid rgba(var(--color-border-rgb), 0.3);
  border-radius: 8px;
  padding: 10px;
  margin-bottom: 8px;
}

.realm-info {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 8px;
  flex-direction: column;
  gap: 4px;
}

.realm-name {
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--color-accent);
}

.realm-breakthrough {
  font-size: 0.7rem;
  color: var(--color-text-secondary);
  line-height: 1.4;
  opacity: 0.8;
}

.realm-level {
  font-size: 0.75rem;
  color: var(--color-text-secondary);
}

/* 凡人境界特殊样式 */
.realm-mortal {
  padding: 8px;
  background: rgba(var(--color-primary-rgb), 0.05);
  border-radius: 4px;
  text-align: center;
  border: 1px dashed rgba(var(--color-primary-rgb), 0.3);
}

.mortal-text {
  font-size: 0.8rem;
  color: var(--color-text-secondary);
  font-style: italic;
  opacity: 0.8;
}

.realm-progress {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.progress-text {
  font-size: 0.65rem;
  color: var(--color-text-muted);
  text-align: center;
}

/* 状态效果样式 */
.status-effects {
  padding: 0 12px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.status-effect {
  padding: 4px 8px;
  border-radius: 12px;
  font-size: 0.7rem;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s ease;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}

.status-effect.buff {
  background: linear-gradient(135deg, #4f9b7e, #3f8268);
  color: white;
  box-shadow: 0 2px 4px rgba(79, 155, 126, 0.2);
}

.status-effect.debuff {
  background: linear-gradient(135deg, #c34b3c, #a83a2c);
  color: white;
  box-shadow: 0 2px 4px rgba(195, 75, 60, 0.2);
}

.status-effect:hover {
  transform: translateY(-1px);
  box-shadow: 0 4px 8px rgba(0, 0, 0, 0.3);
}

.effect-name {
  font-size: 0.65rem;
}

.effect-time {
  font-size: 0.6rem;
  opacity: 0.8;
}

/* 无角色数据样式 */
.no-character {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  gap: 10px;
}

.no-char-text {
  font-size: 0.9rem;
  color: var(--color-text-muted);
  font-style: italic;
}

/* 响应式设计 */
@media (max-width: 640px) {
  .right-sidebar {
    padding: 12px;
  }

  .sidebar-title {
    font-size: 0.9rem;
  }

  .section-title {
    font-size: 0.8rem;
  }

  .vitals-list {
    gap: 8px;
  }

  .vital-item {
    padding: 6px;
  }

  .vital-name {
    font-size: 0.7rem;
  }

  .vital-text {
    font-size: 0.65rem;
  }

  .talent-card {
    padding: 10px;
  }

  .talent-name {
    font-size: 0.8rem;
  }

  .status-effect-card {
    padding: 8px 10px;
  }

  .effect-name {
    font-size: 0.75rem;
  }

  .status-tags-container {
    gap: 6px;
    padding: 8px;
  }

  .status-tag {
    font-size: 0.7rem;
    padding: 4px 8px;
    gap: 4px;
  }

  .tag-intensity {
    font-size: 0.6rem;
    padding: 1px 3px;
  }

  .tag-time {
    font-size: 0.6rem;
  }

  .detail-item {
    padding: 5px 6px;
    font-size: 0.7rem;
  }

  .attributes-grid {
    gap: 6px;
  }

  .attribute-item {
    padding: 6px;
  }

  .attr-name {
    font-size: 0.7rem;
  }

  .attr-value {
    font-size: 0.8rem;
  }

  .attr-quality {
    font-size: 0.6rem;
    padding: 1px 4px;
  }

  .info-item {
    padding: 5px 6px;
    font-size: 0.7rem;
  }

  .realm-name {
    font-size: 0.8rem;
  }

  .progress-bar {
    height: 5px;
  }
}

@media (max-width: 480px) {
  .right-sidebar {
    padding: 8px;
  }

  .sidebar-header {
    margin-bottom: 12px;
    padding-bottom: 8px;
  }

  .vitals-section,
  .cultivation-section,
  .collapsible-section {
    margin-bottom: 12px;
    padding: 10px;
  }

  .attributes-section {
    margin-bottom: 12px;
    padding: 10px;
  }

  .attributes-grid {
    gap: 4px;
  }

  .attribute-item {
    padding: 5px;
  }

  .attr-name {
    font-size: 0.65rem;
  }

  .attr-value {
    font-size: 0.75rem;
  }

  .attr-quality {
    font-size: 0.55rem;
    padding: 1px 3px;
  }

  .status-details {
    grid-template-columns: 1fr;
  }

  .talents-list {
    padding: 0 12px 12px;
  }

  .status-effects {
    padding: 0 12px 12px;
  }

  .status-tags-container {
    gap: 4px;
    padding: 6px;
  }

  .status-tag {
    font-size: 0.65rem;
    padding: 3px 6px;
    gap: 3px;
  }

  .tag-intensity {
    font-size: 0.55rem;
    padding: 1px 2px;
  }

  .tag-time {
    font-size: 0.55rem;
  }
}

/* 平板设备优化 */
@media (min-width: 769px) and (max-width: 1024px) {
  .right-sidebar {
    padding: 14px;
  }

  .vital-item {
    padding: 7px;
  }

  .talent-card {
    padding: 11px;
  }
}

/* 大屏幕优化 */
@media (min-width: 1440px) {
  .right-sidebar {
    padding: 20px;
  }

  .sidebar-title {
    font-size: 1.1rem;
  }

  .section-title {
    font-size: 0.9rem;
  }

  .vital-name {
    font-size: 0.8rem;
  }

  .talent-name {
    font-size: 0.9rem;
  }

  .effect-name {
    font-size: 0.85rem;
  }

  .status-tags-container {
    gap: 10px;
    padding: 16px;
  }

  .status-tag {
    font-size: 0.8rem;
    padding: 8px 12px;
  }
}

/* 深色主题：使用CSS变量自动适配，无需额外覆盖 */

.quest-section .quest-body { padding: 6px 10px 10px; display: flex; flex-direction: column; gap: 6px; }
.quest-chapter { font-size: 12px; font-weight: 600; opacity: 0.9; display: flex; align-items: center; }
.quest-event { font-size: 12px; line-height: 1.6; opacity: 0.95; font-weight: 500; padding-left: 2px; }
.line-beat-toggle { cursor: pointer; }
.line-beat-hint { margin-left: 6px; font-size: 11px; opacity: 0.7; }
.line-beat-actions { display: flex; flex-direction: column; gap: 4px; margin: 4px 0 6px 12px; }
.line-beat-action { text-align: left; font-size: 12px; padding: 3px 8px; border-radius: 4px; border: 1px solid var(--color-border, rgba(127,127,127,0.35)); background: transparent; color: inherit; cursor: pointer; }
.line-beat-action:hover { background: rgba(127,127,127,0.12); }
.line-beat-skip { opacity: 0.8; }
.quest-locked { opacity: 0.6; }
.quest-line-others { cursor: pointer; padding-left: 2px; opacity: 0.55; }
.quest-mark-main { color: var(--color-accent, #d4af37); font-weight: 700; margin-right: 6px; }
.quest-more { font-size: 11px; opacity: 0.4; padding-left: 18px; margin-top: 1px; }
.quest-tag { font-size: 10px; line-height: 1; padding: 2px 5px; border-radius: 3px; margin-right: 6px; letter-spacing: 1px; font-weight: 600; }
.quest-tag-main { color: #1a1a1a; background: var(--color-accent, #d4af37); }
.quest-tag-side { color: rgba(255,255,255,0.6); background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.12); }
.quest-improv-label { font-size: 11px; opacity: 0.55; display: flex; align-items: center; margin-bottom: 2px; }
.quest-mark-side { color: rgba(255,255,255,0.35); margin-right: 6px; }
.quest-next { font-size: 12px; color: var(--color-accent, #d4af37); }
.quest-improv { border-top: 1px dashed rgba(255,255,255,0.12); padding-top: 6px; }
.quest-goal { font-size: 12px; line-height: 1.5; opacity: 0.65; }
.quest-cleared { font-size: 12px; color: #7dc87d; }
.quest-log { margin-bottom: 6px; }
.quest-log-entry { margin-bottom: 4px; }
.quest-log-hint { opacity: 0.85; }
/* 作者写的任务概要：只在新界面的「任务」页显示（ui-new.css 里放出来），老右栏和任务追踪小块不显示 */
.quest-log-detail { display: none; }
.quest-recap { margin: 0 0 6px; line-height: 1.6; }
.quest-log-map { margin-top: 2px; padding: 2px 6px; font-size: 11px; border: 1px solid var(--color-border, #555); background: transparent; color: inherit; border-radius: 4px; cursor: pointer; }
.quest-next-btn { margin-top: 4px; width: 100%; padding: 5px 8px; font-size: 12px; border: 1px solid var(--color-accent, #d4af37); background: transparent; color: var(--color-accent, #d4af37); border-radius: 4px; cursor: pointer; }
.quest-next-btn:hover:not(:disabled) { background: rgba(212,175,55,0.15); }
.quest-next-btn:disabled { opacity: 0.5; cursor: default; }
.quest-error { font-size: 11px; color: #e07a7a; }
.actor-pressure { font-size: 12px; line-height: 1.55; padding: 7px 8px; border-left: 2px solid var(--color-accent, #d4af37); background: rgba(212,175,55,0.07); }
.actor-signal { display: flex; font-size: 12px; line-height: 1.55; }
.actor-card { padding: 8px; border: 1px solid rgba(212,175,55,0.25); border-radius: 6px; background: rgba(255,255,255,0.025); }
.actor-card-title { color: var(--color-accent, #d4af37); font-size: 12px; font-weight: 700; margin-bottom: 5px; }
.actor-card-line { font-size: 11px; line-height: 1.5; opacity: 0.9; margin-top: 3px; }
.actor-card-line > span { display: inline-block; min-width: 48px; opacity: 0.55; }
.actor-card-risk { margin-top: 4px; font-size: 11px; line-height: 1.45; color: #d99a70; }
.actor-window-tight { color: #e07a7a; font-weight: 700; opacity: 1; }
.actor-ignore { font-size: 10px; line-height: 1.45; opacity: 0.5; text-align: center; }
.actor-receipt { font-size: 11px; line-height: 1.5; color: #8fc98f; }
.actor-permission { font-size: 11px; line-height: 1.5; padding: 5px 7px; border-radius: 4px; color: #e3c970; background: rgba(212,175,55,0.09); }

</style>
