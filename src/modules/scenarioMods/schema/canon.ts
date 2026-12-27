export interface ScenarioModFaction {
  id: string;
  name: string;
  description?: string;
  type?: string;
  headquartersLocationId?: string;
  level?: string;
  territory?: ScenarioModCanonMapPoint[];
  features?: string[];
}

export interface ScenarioModLocation {
  country?: string;
  id: string;
  name: string;
  description?: string;
  type?: string;
  /** 六朝国别/文化地域，如唐国、宋国、南荒、昭南、太泉。 */
  region?: string;
  continentId?: string;
  factionId?: string;
  coordinates?: ScenarioModCanonMapPoint;
  features?: string[];
  safety?: string;
  status?: string;
}

export type ScenarioModAffiliationCategory = 'sect' | 'military' | 'state' | 'clan' | 'organization';

export interface ScenarioModCharacterAffiliation {
  factionId: string;
  category: ScenarioModAffiliationCategory;
  role?: string;
  exclusive?: boolean;
}

export interface ScenarioModCanonMapPoint {
  x: number;
  y: number;
}

export interface ScenarioModCharacterAttributes {
  rootBone?: number;
  spirituality?: number;
  comprehension?: number;
  fortune?: number;
  charm?: number;
  temperament?: number;
}

export interface ScenarioModCharacterProfile {
  birthYear?: number;
  storyAge?: { value?: number | string; basis?: string };
  speechStyle?: string;
  appearance?: string;
  personality?: string[];
  currentAppearance?: string;
  currentThought?: string;
  memories?: string[];
  race?: string;
  origin?: string;
  spiritRoot?: {
    name: string;
    tier?: string;
    description?: string;
  };
  talents?: {
    name: string;
    description?: string;
  }[];
  attributes?: ScenarioModCharacterAttributes;
  notes?: string[];
  /** 头像图：URL 或 IndexedDB 图片键(img:<key>)。空则 UI 回退到名字首字。 */
  avatar?: string;
  /** 立绘(全身像)图：URL 或 IndexedDB 图片键(img:<key>)。 */
  portrait?: string;
}

export interface ScenarioModCharacter {
  presenceWindow?: {firstChapter:number;lastPresentChapter:number;source:string};
  id: string;
  name: string;
  description?: string;
  role?: string;
  gender?: string;
  entityType?: 'character' | 'creature';
  realm?: string;
  level?: number | null;
  levelSource?: string;
  /** 本阶段与总表基础属性不同的覆盖项（等级、战斗强度、属性）；缺省项沿用总表。规则见 characterStatsMerge.ts。 */
  stats?: { level?: number | null; levelSource?: string; combatStrength?: number | null; attributes?: Record<string, number | null> };
  factionId?: string;
  affiliations?: ScenarioModCharacterAffiliation[];
  locationId?: string;
  skillIds?: string[];
  techniqueIds?: string[];
  itemIds?: string[];
  profile?: ScenarioModCharacterProfile;
}

export interface ScenarioModPlayerRelationship {
  characterId: string;
  relation: string;
  favorability: number;
  memories?: string[];
  /**
   * 规则库 R-087 唯一例外：这条关系在游戏开局前就已成立、不依赖玩家选择。标了它，预填的关系名才算确认过的名分
   * （建档时留初始回执，见 strictInitializer.noteEstablishedRelations）；没标的预填关系名只是原文，不授予名分。
   * 哪些关系算开局前既定是剧情内容，要用户定；内置关目前一条没标。
   */
  establishedBeforeStart?: boolean;
}

export interface ScenarioModCharacterRelationship {
  fromCharacterId: string;
  toCharacterId: string;
  relation: string;
  score: number;
  direction?: 'directed' | 'bidirectional';
  tags?: string[];
  events?: string[];
}

export interface ScenarioModFactionRelationship {
  fromFactionId: string;
  toFactionId: string;
  relation: string;
  score: number;
  direction?: 'directed' | 'bidirectional';
  tags?: string[];
}

export interface ScenarioModCanon {
  factions?: ScenarioModFaction[];
  locations?: ScenarioModLocation[];
  characters?: ScenarioModCharacter[];
  playerRelationships?: ScenarioModPlayerRelationship[];
  relationships?: ScenarioModCharacterRelationship[];
  factionRelationships?: ScenarioModFactionRelationship[];
}
