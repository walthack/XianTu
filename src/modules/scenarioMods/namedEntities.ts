/** Canonical non-content entities. Recognition may use aliases; persistent references use ids. */
import characters from './builtins/character-registry.json';
import index from '../../../mod-kit/entity-catalog/index.json';
import addresses from '../../../mod-kit/entity-ledger/overrides.json';
import locations from '../../../mod-kit/entity-catalog/locations.json';
import factions from '../../../mod-kit/entity-catalog/factions.json';
import enemies from '../../../mod-kit/entity-catalog/enemies.json';
import endings from '../../../mod-kit/entity-catalog/endings.json';
import identities from '../../../mod-kit/entity-catalog/identities.json';
// 按角色编号共享引用。显示走总表，历史逐字匹配走固定识别标签。
export const characterRefs = addresses.characterRefs;
export type NamedEntityKind='character'|'location'|'faction'|'enemy'|'ending'|'identity';
type Entry={id:string;aliases:string[];definition:Record<string,any>;stageVariants?:Record<string,Record<string,any>>};
const tables:Record<NamedEntityKind,Entry[]>={character:[...characters.characters.filter(c=>(c as {entityType?:string}).entityType!=='enemy_kind').map(c=>({id:c.id,aliases:[...new Set([...c.aliases,...((c as any).idAliases||[]),...(addresses.entities.find(e=>e.id===c.id)?.aliases||[]),...(index.entries.find(e=>e.kind==='character'&&e.id===c.id)?.aliases||[])])],definition:{id:c.id,name:c.canonicalName,recognitionLabels:(addresses.recognitionLabels as Record<string,Record<string,string>>)[c.id]}})),...index.entries.filter(e=>e.kind==='character'&&!characters.characters.some(c=>c.id===e.id)&&e.aliases.length).map(e=>({id:e.id,aliases:e.aliases,definition:{id:e.id,name:e.aliases[0]}}))],location:locations.entries as unknown as Entry[],faction:factions.entries as unknown as Entry[],enemy:enemies.entries as unknown as Entry[],ending:endings.entries as unknown as Entry[],identity:identities.entries as unknown as Entry[]};
const byId=Object.fromEntries(Object.entries(tables).map(([kind,entries])=>[kind,new Map(entries.map(e=>[e.id,e]))])) as Record<NamedEntityKind,Map<string,Entry>>;
const lookup=Object.fromEntries(Object.entries(tables).map(([kind,entries])=>{const m=new Map<string,Set<string>>();for(const e of entries)for(const label of [e.id,...e.aliases,String(e.definition.name),...Object.values(e.stageVariants||{}).map(v=>String(v.name))]){if(!m.has(label))m.set(label,new Set());m.get(label)!.add(e.id);}return [kind,m];})) as Record<NamedEntityKind,Map<string,Set<string>>>;
const aliasesCache=new Map<string,string[]>(),patternCache=new Map<string,string>();
export function canonicalEntityId(kind:NamedEntityKind,id:string):string {if(byId[kind].has(id))return id;const found=lookup[kind].get(id);return found?.size===1?[...found][0]:id;}
export function namedEntity(kind:NamedEntityKind,id:string,stageId?:string):Record<string,any>|undefined {const e=byId[kind].get(canonicalEntityId(kind,id));return e?structuredClone(stageId&&e.stageVariants?.[stageId]||e.definition):undefined;}
export function entityName(kind:NamedEntityKind,id:string,stageId?:string):string {const e=byId[kind].get(canonicalEntityId(kind,id));return String((stageId&&e?.stageVariants?.[stageId]?.name)||e?.definition.name||id);}
export function entityAliases(kind:NamedEntityKind,id:string):string[]{id=canonicalEntityId(kind,id);const key=kind+':'+id;if(!aliasesCache.has(key)){const e=byId[kind].get(id);aliasesCache.set(key,e?[...new Set([String(e.definition.name),...e.aliases,...Object.values(e.stageVariants||{}).map(v=>String(v.name))])].filter(s=>s&&!/^[a-z]+\./i.test(s)):[]);}return [...aliasesCache.get(key)!];}
export function resolveNamedEntityId(kind:NamedEntityKind,label:string):string|undefined {const found=lookup[kind].get(label);return found?.size===1?[...found][0]:undefined;}
export function entityNamePattern(kind:NamedEntityKind,id:string):string {const key=kind+':'+id;if(!patternCache.has(key))patternCache.set(key,entityAliases(kind,id).sort((a,b)=>b.length-a.length).map(s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|'));return patternCache.get(key)!;}
export function namedEntityEntries(kind:NamedEntityKind):Entry[]{return structuredClone(tables[kind]);}
export function isNamedEntityLabel(kind:NamedEntityKind,id:string,label:unknown):boolean {return typeof label==='string'&&(canonicalEntityId(kind,label)===canonicalEntityId(kind,id)||entityAliases(kind,id).includes(label));}
export function containsEntityLabel(value:unknown,kind:NamedEntityKind,id:string):boolean {const aliases=entityAliases(kind,id);return typeof value==='string'?aliases.some(label=>value.includes(label)):Array.isArray(value)?value.some(label=>isNamedEntityLabel(kind,id,label)):value instanceof Set?[...value].some(label=>isNamedEntityLabel(kind,id,label)):false;}

/** Author text resolves display labels from the same master as structural references. */
export function entityText(text:string):string{return text.replace(/\{\{entity:(character|location|faction|enemy|ending):([^}]+)\}\}/g,(_,kind:NamedEntityKind,id:string)=>entityName(kind,id));}

/** A stable label selector for evidence that must retain its authored short form. */
export function entityRecognitionLabel(kind:NamedEntityKind,id:string,labelId:string):string {const value=byId[kind].get(canonicalEntityId(kind,id))?.definition.recognitionLabels?.[labelId];if(typeof value!=='string')throw new Error(`Unknown recognition label: ${kind}/${id}/${labelId}`);return value;}

/** 内容包文案（包 rail）：entityText 之外再解析 {{entityLabel:<kind>:<id>:<labelId>}}（取 entityRecognitionLabel）。 */
export function entityTemplateText(text:string):string{return entityText(text).replace(/\{\{entityLabel:(character|location|faction|enemy|ending):([^}:]+):([^}:]+)\}\}/g,(_,kind:NamedEntityKind,id:string,labelId:string)=>entityRecognitionLabel(kind,id,labelId));}

/** 形如 liuchao.character.xxx 的引用 id（不是给玩家看的名字）。 */
export const isEntityIdLike=(value:unknown):boolean=>typeof value==='string'&&/^[a-z][a-z0-9_]*(?:\.[a-z0-9_-]+)+$/i.test(value.trim());
const looseIds=new Map<string,string|null>();
for(const [kind,map] of Object.entries(byId))for(const id of map.keys()){const key=kind+':'+id.replace(/_/g,'').toLowerCase();looseIds.set(key,looseIds.has(key)?null:id);}
/**
 * 界面显示用的名字：普通文字原样；引用 id 换成实体显示名（下划线写法不同也认，如 chengzongyang→cheng_zongyang）；换不出名字返回空串，调用方不显示（REPORT-8091-f9737e0d P2-3：任何 id 都不外露）。
 */
export function displayEntityLabel(value:unknown):string{
  const text=String(value??'').trim();
  if(!isEntityIdLike(text))return text;
  const kinds=Object.keys(byId) as NamedEntityKind[];
  for(const kind of kinds){const id=canonicalEntityId(kind,text);if(byId[kind].has(id))return String(byId[kind].get(id)!.definition.name||'');}
  for(const kind of kinds){const id=looseIds.get(kind+':'+text.replace(/_/g,'').toLowerCase());if(id)return String(byId[kind].get(id)!.definition.name||'');}
  return '';
}
/**
 * 关系表里记的是不是玩家本人（模型常给主角自造一条关系，如 liuchao.character.chengzongyang）：档里名字或键换出的显示名等于玩家名。
 * 地图人物标记跳过这条——玩家标记按 角色.位置 另画，关系条目里的位置是旧的（REPORT-8091-1892cfb6 P2：人在舞都、洛都还画着主角）。
 */
export function isPlayerRelationEntry(key:string,data:unknown,playerName:unknown):boolean{
  const name=String(playerName??'').trim();
  if(!name)return false;
  return [displayEntityLabel((data as {名字?:unknown}|null)?.名字),displayEntityLabel(key)].some(label=>label===name);
}
