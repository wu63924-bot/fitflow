import { useState } from 'react';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { saveExercise } from '../repositories/exerciseRepository';
import { useToast } from './UI';
import type { Exercise, ExerciseCategory } from '../types';

const categories: ExerciseCategory[] = ['胸', '背', '肩', '腿', '二头', '三头', '腹部', '有氧', '其他'];
const GROUP_PREVIEW = 6;

// 核心动作并入腹部，避免同一肌群拆成两个分类。
function groupOf(category: ExerciseCategory): ExerciseCategory {
  return category === '核心' ? '腹部' : category;
}

export function ExercisePicker({ exercises, onAdd }: { exercises: Exercise[]; onAdd: (exercise: Exercise) => void }) {
  const toast = useToast();
  const [category, setCategory] = useState<ExerciseCategory | '全部'>('全部');
  const [search, setSearch] = useState('');
  const [openGroup, setOpenGroup] = useState<ExerciseCategory>('胸');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [extraExercises, setExtraExercises] = useState<Exercise[]>([]);
  const [showCustom, setShowCustom] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customCategory, setCustomCategory] = useState<ExerciseCategory>('胸');
  const [busy, setBusy] = useState(false);
  const options = [...exercises, ...extraExercises.filter(item => !exercises.some(existing => existing.id === item.id))];
  const keyword = search.trim();
  const groups = categories
    .map(key => ({ key, items: options.filter(item => groupOf(item.category) === key && item.name.includes(keyword)) }))
    .filter(group => group.items.length > 0);
  const filterCategories = categories.filter(key => options.some(item => groupOf(item.category) === key));
  const visibleGroups = groups.filter(group => category === '全部' || group.key === groupOf(category));
  const activeGroup = visibleGroups.find(group => group.key === openGroup)?.key ?? visibleGroups[0]?.key;
  const visibleCount = visibleGroups.reduce((total, group) => total + group.items.length, 0);

  async function createCustom() {
    const name = customName.trim();
    if (!name) { toast('请输入动作名称'); return; }
    setBusy(true);
    try {
      const exercise: Exercise = {
        id: `custom-${Date.now()}-${Math.floor(Math.random() * 10000)}`, name,
        muscle: ['三头', '二头', '腹部'].includes(customCategory) ? customCategory : `${customCategory}部`,
        category: customCategory, sets: 3, repRange: '10', restSeconds: 90, isCustom: true
      };
      await saveExercise(exercise);
      setExtraExercises(current => [...current, exercise]);
      onAdd(exercise);
      setCustomName('');
      setShowCustom(false);
      setCategory(groupOf(customCategory));
      setOpenGroup(groupOf(customCategory));
      setSearch('');
      toast('自定义动作已创建并添加');
    } catch (error) { toast(error instanceof Error ? error.message : '自定义动作保存失败'); }
    finally { setBusy(false); }
  }

  return <div>
    <div className="exercise-category-filter" aria-label="动作肌群分类">
      {(['全部', ...filterCategories] as const).map(value => <button type="button" key={value} aria-pressed={category === value} className={category === value ? 'active' : ''} onClick={() => { setCategory(value); if (value !== '全部') setOpenGroup(groupOf(value)); }}>{value}</button>)}
    </div>
    <input className="text-input" aria-label="搜索动作" placeholder="搜索动作名称" value={search} onChange={event => setSearch(event.target.value)} />
    <p className="muted small" aria-live="polite">{category === '全部' ? '全部动作' : category} · {visibleCount} 个动作</p>
    {visibleGroups.map(group => <section className="exercise-group" key={group.key}>
      <button type="button" className="exercise-group-head" aria-expanded={activeGroup === group.key} onClick={() => setOpenGroup(group.key)}>
        <strong>{group.key}</strong><span className="muted small">{group.items.length} 个</span><span className="exercise-group-caret" aria-hidden="true">{activeGroup === group.key ? '⌃' : '⌄'}</span>
      </button>
      {activeGroup === group.key && <div className="exercise-group-list">
        {(expandedGroups[group.key] ? group.items : group.items.slice(0, GROUP_PREVIEW)).map(item => <div className="exercise-group-row" key={item.id}>
          <span className="exercise-group-name">{item.name}{item.isCustom && <em className="muted"> · 自定义</em>}</span>
          <button type="button" className="exercise-add" aria-label={`添加 ${item.name}`} onClick={() => onAdd(item)}>＋ 添加</button>
        </div>)}
        {group.items.length > GROUP_PREVIEW && !expandedGroups[group.key] && <button type="button" className="text-button exercise-group-more" onClick={() => setExpandedGroups(current => ({ ...current, [group.key]: true }))}>{`展开全部 ${group.items.length} 个`}<span aria-hidden="true">⌄</span></button>}
      </div>}
    </section>)}
    {!visibleGroups.length && <p className="muted small">没有匹配的动作，换个名称或肌群试试。</p>}
    <button className="text-button custom-exercise-toggle" type="button" onClick={() => { setShowCustom(value => !value); if (category !== '全部') setCustomCategory(groupOf(category)); }}>{showCustom ? '收起自定义动作' : '＋ 新建自定义动作'}</button>
    {showCustom && <div className="custom-exercise-form">
      <input className="text-input" aria-label="自定义动作名称" placeholder="动作名称" maxLength={60} value={customName} onChange={event => setCustomName(event.target.value)} />
      <select className="text-input" aria-label="自定义动作模块" value={customCategory} onChange={event => setCustomCategory(event.target.value as ExerciseCategory)}>{categories.map(value => <option key={value}>{value}</option>)}</select>
      <GlassButton material="tinted" size="md" className="secondary-button bg-[#e8f3ed] text-[#0f5a3d]" disabled={busy} onClick={() => void createCustom()}>{busy ? '保存中…' : '创建并添加'}</GlassButton>
    </div>}
  </div>;
}
