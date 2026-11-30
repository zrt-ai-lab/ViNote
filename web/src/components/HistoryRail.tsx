import clsx from 'clsx';
import { Check, ListChecks, MessageSquarePlus, Trash2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { spring } from '../ui/motion';
import { dayBucket, formatDay } from '../ui/time';

export interface HistoryItem { id: string; title: string; updated_at?: string; meta?: string }

interface Props {
  items: HistoryItem[];
  current: string | null;
  label: string;
  newLabel: string;
  emptyText: string;
  footer: ReactNode;
  pillId: string;
  width?: string;
  extra?: ReactNode;
  onNew: () => void;
  onOpen: (id: string) => void;
  /** Delete the given ids, or every record when ids is null. Resolve once the server confirmed it. */
  onDelete: (ids: string[] | null) => Promise<void>;
}

const ORDER = ['今天', '昨天', '本周', '更早'] as const;

/** Conversation history column with hover delete, multi-select and clear-all. */
export default function HistoryRail({ items, current, label, newLabel, emptyText, footer, pillId, width = 'w-[264px]', extra, onNew, onOpen, onDelete }: Props) {
  const [managing, setManaging] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<'selected' | 'all' | null>(null);
  const [busy, setBusy] = useState(false);

  const groups = useMemo(() => {
    const map = new Map<string, HistoryItem[]>();
    items.forEach((item) => { const key = dayBucket(item.updated_at); map.set(key, [...(map.get(key) ?? []), item]); });
    return ORDER.filter((key) => map.has(key)).map((key) => ({ key, items: map.get(key) ?? [] }));
  }, [items]);

  // Drop selections that disappeared after a refresh.
  useEffect(() => {
    setSelected((prev) => {
      const alive = new Set(items.map((item) => item.id));
      const next = new Set([...prev].filter((id) => alive.has(id)));
      return next.size === prev.size ? prev : next;
    });
    if (items.length === 0) { setManaging(false); setConfirm(null); }
  }, [items]);

  useEffect(() => {
    if (!confirm) return;
    const timer = window.setTimeout(() => setConfirm(null), 5000);
    return () => window.clearTimeout(timer);
  }, [confirm]);

  const allSelected = items.length > 0 && selected.size === items.length;
  const toggle = (id: string) => setSelected((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const exit = () => { setManaging(false); setSelected(new Set()); setConfirm(null); };

  const run = async (ids: string[] | null) => {
    if (busy) return;
    setBusy(true);
    try {
      await onDelete(ids);
      setSelected(new Set()); setConfirm(null);
      if (ids === null) setManaging(false);
    } finally { setBusy(false); }
  };

  const removeSelected = () => {
    if (selected.size === 0) return;
    if (confirm !== 'selected') { setConfirm('selected'); return; }
    void run([...selected]);
  };
  const clearAll = () => {
    if (confirm !== 'all') { setConfirm('all'); return; }
    void run(null);
  };

  return (
    <aside className={clsx('hidden shrink-0 flex-col border-r border-line/70 bg-card/45 backdrop-blur-xl xl:flex', width)} aria-label={label}>
      <div className="flex items-center gap-2 p-4">
        <button type="button" onClick={onNew} disabled={managing} className="btn btn-secondary btn-md min-w-0 flex-1 disabled:opacity-50"><MessageSquarePlus size={15} />{newLabel}</button>
        {items.length > 0 && (
          <button
            type="button" onClick={() => (managing ? exit() : setManaging(true))} aria-pressed={managing}
            title={managing ? '完成' : '批量管理'} aria-label={managing ? '完成管理' : '批量管理'}
            className={clsx('flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] ring-1 transition', managing ? 'bg-ink text-paper ring-ink' : 'bg-card text-ink-3 ring-line hover:text-ink')}
          >
            {managing ? <Check size={15} /> : <ListChecks size={15} />}
          </button>
        )}
      </div>
      <AnimatePresence initial={false}>
        {managing && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={spring.snappy} className="overflow-hidden px-4">
            <div className="mb-2 flex items-center justify-between rounded-[11px] bg-ink/[0.035] px-3 py-2 text-[12px]">
              <button type="button" onClick={() => setSelected(allSelected ? new Set() : new Set(items.map((item) => item.id)))} className="flex items-center gap-2 font-medium text-ink-2 hover:text-ink">
                <Box on={allSelected} partial={!allSelected && selected.size > 0} />{allSelected ? '取消全选' : '全选'}
              </button>
              <span className="tabular-nums text-ink-4">已选 {selected.size} / {items.length}</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        {extra}
        {groups.length === 0 && <p className="px-2 py-6 text-center text-[12px] text-ink-4">{emptyText}</p>}
        {groups.map((group) => (
          <section key={group.key} className="mb-3">
            <p className="eyebrow px-2 pb-1.5">{group.key}</p>
            <AnimatePresence initial={false}>
              {group.items.map((item) => {
                const active = item.id === current;
                const checked = selected.has(item.id);
                return (
                  <motion.div key={item.id} layout exit={{ opacity: 0, height: 0, x: -16 }} transition={spring.snappy} className="group/row relative">
                    <button
                      type="button" onClick={() => (managing ? toggle(item.id) : onOpen(item.id))}
                      aria-current={!managing && active ? 'page' : undefined} aria-pressed={managing ? checked : undefined}
                      className={clsx('relative flex w-full items-center gap-2.5 rounded-[12px] px-3 py-2 text-left', !managing && 'pr-8')}
                    >
                      {!managing && active
                        ? <motion.span layoutId={pillId} transition={spring.snappy} className="absolute inset-0 rounded-[12px] bg-card shadow-card ring-1 ring-line" />
                        : <span className={clsx('absolute inset-0 rounded-[12px] transition-colors', managing && checked ? 'bg-[color-mix(in_oklab,var(--color-brand)_8%,transparent)]' : 'hover:bg-ink/[0.04]')} />}
                      {managing && <span className="relative"><Box on={checked} /></span>}
                      <span className="relative min-w-0 flex-1">
                        <span className={clsx('block truncate text-[12.5px]', !managing && active ? 'font-semibold text-ink' : 'text-ink-2')}>{item.title || '新对话'}</span>
                        <span className="mt-0.5 block text-[10.5px] text-ink-4">{formatDay(item.updated_at) || '刚刚'}{item.meta ? ' · ' + item.meta : ''}</span>
                      </span>
                    </button>
                    {!managing && (
                      <button
                        type="button" onClick={() => void run([item.id])} disabled={busy} aria-label={'删除 ' + (item.title || '会话')} title="删除"
                        className="absolute right-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-[7px] text-ink-4 opacity-0 transition hover:bg-[color-mix(in_oklab,var(--color-danger)_12%,transparent)] hover:text-danger focus:opacity-100 group-hover/row:opacity-100"
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </section>
        ))}
      </div>
      {managing ? (
        <div className="space-y-2 border-t border-line/70 p-3">
          <button
            type="button" onClick={removeSelected} disabled={busy || selected.size === 0}
            className={clsx('flex h-9 w-full items-center justify-center gap-1.5 rounded-[11px] text-[12.5px] font-semibold transition disabled:opacity-45', confirm === 'selected' ? 'bg-danger text-white' : 'bg-[color-mix(in_oklab,var(--color-danger)_10%,transparent)] text-danger hover:bg-[color-mix(in_oklab,var(--color-danger)_16%,transparent)]')}
          >
            <Trash2 size={13} />{confirm === 'selected' ? '再点一次，删除 ' + selected.size + ' 条' : '删除所选' + (selected.size ? '（' + selected.size + '）' : '')}
          </button>
          <div className="flex gap-2">
            <button
              type="button" onClick={clearAll} disabled={busy}
              className={clsx('flex h-8 flex-1 items-center justify-center rounded-[10px] text-[12px] font-medium ring-1 transition disabled:opacity-45', confirm === 'all' ? 'bg-danger text-white ring-danger' : 'text-ink-3 ring-line hover:text-danger')}
            >
              {confirm === 'all' ? '确认清空全部 ' + items.length + ' 条' : '清空全部'}
            </button>
            <button type="button" onClick={exit} className="flex h-8 items-center justify-center gap-1 rounded-[10px] px-3 text-[12px] text-ink-3 ring-1 ring-line hover:text-ink"><X size={12} />取消</button>
          </div>
        </div>
      ) : (
        <div className="border-t border-line/70 px-4 py-3 text-[11px] leading-5 text-ink-4">{footer}</div>
      )}
    </aside>
  );
}

function Box({ on, partial = false }: { on: boolean; partial?: boolean }) {
  return (
    <span className={clsx('flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] ring-1 transition', on || partial ? 'bg-brand text-white ring-brand' : 'bg-card ring-ink-4/70')}>
      {on && <Check size={11} strokeWidth={3} />}
      {!on && partial && <span className="h-[2px] w-2 rounded bg-white" />}
    </span>
  );
}

