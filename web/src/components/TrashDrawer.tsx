import clsx from 'clsx';
import { ArchiveRestore, RotateCcw, Trash2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useState } from 'react';
import { listTrash, purgeTrash, restoreAsset, type Asset } from '../api/v2';
import { AssetCover } from '../ui/Cover';
import { notifyAssetsChanged } from '../ui/events';
import { spring } from '../ui/motion';
import { formatDay } from '../ui/time';
import { toast } from './toastStore';

function daysLeft(deletedAt: string | null, retention: number) {
  if (!deletedAt) return retention;
  const stamp = Date.parse(deletedAt.replace(' ', 'T') + (deletedAt.endsWith('Z') ? '' : 'Z'));
  if (Number.isNaN(stamp)) return retention;
  return Math.max(0, Math.ceil(retention - (Date.now() - stamp) / 86400000));
}

/** Recycle bin drawer: restore, purge one, or empty the bin. */
export default function TrashDrawer({ open, onClose, onChange }: { open: boolean; onClose: () => void; onChange: (count: number) => void }) {
  const [items, setItems] = useState<Asset[]>([]);
  const [retention, setRetention] = useState(30);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await listTrash();
      setItems(result.items); setRetention(result.retention_days); onChange(result.items.length);
    } catch (err) {
      toast(err instanceof Error ? err.message : '读取回收站失败', 'error');
    } finally { setLoading(false); }
  }, [onChange]);

  useEffect(() => { if (open) void load(); }, [open, load]);
  useEffect(() => {
    if (!confirm) return;
    const timer = window.setTimeout(() => setConfirm(null), 5000);
    return () => window.clearTimeout(timer);
  }, [confirm]);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const drop = (ids: string[] | null) => {
    const next = ids === null ? [] : items.filter((item) => !ids.includes(item.id));
    setItems(next); onChange(next.length);
  };

  const restore = async (asset: Asset) => {
    setBusy(asset.id);
    try {
      await restoreAsset(asset.id);
      drop([asset.id]); notifyAssetsChanged();
      toast('已恢复「' + asset.title.slice(0, 24) + '」', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '恢复失败', 'error');
    } finally { setBusy(null); }
  };

  const purge = async (ids: string[] | null) => {
    const key = ids === null ? 'all' : ids[0];
    if (confirm !== key) { setConfirm(key); return; }
    setConfirm(null); setBusy(key);
    try {
      const { deleted } = await purgeTrash(ids);
      drop(ids);
      toast(ids === null ? '回收站已清空（' + deleted + ' 项）' : '已彻底删除', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除失败', 'error');
      void load();
    } finally { setBusy(null); }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[80]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0 bg-[#111318]/35 backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />
          <motion.aside
            role="dialog" aria-modal="true" aria-labelledby="trash-heading"
            initial={{ x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 40, opacity: 0 }} transition={spring.snappy}
            className="absolute inset-y-3 right-3 flex w-[min(440px,calc(100vw-24px))] flex-col overflow-hidden rounded-[24px] bg-card shadow-float ring-1 ring-line"
          >
            <header className="flex items-start justify-between gap-3 border-b border-line/70 px-5 py-4">
              <div>
                <h2 id="trash-heading" className="title-font flex items-center gap-2 text-[17px] font-semibold text-ink"><Trash2 size={16} className="text-ink-3" />回收站</h2>
                <p className="mt-1 text-[12px] text-ink-3">删除的视频保留 {retention} 天，到期自动清除。恢复后转录、卡片和导图都还在。</p>
              </div>
              <button type="button" onClick={onClose} aria-label="关闭回收站" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-3 transition hover:bg-paper-2 hover:text-ink"><X size={16} /></button>
            </header>
            <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto p-3">
              {loading && items.length === 0 && [0, 1, 2].map((index) => <div key={index} className="skeleton mb-2 h-[68px] rounded-[14px]" />)}
              {!loading && items.length === 0 && (
                <div className="flex h-full flex-col items-center justify-center px-6 py-16 text-center">
                  <span className="flex h-12 w-12 items-center justify-center rounded-[16px] bg-paper-2 text-ink-4"><ArchiveRestore size={20} /></span>
                  <p className="mt-3 text-[13.5px] font-semibold text-ink">回收站是空的</p>
                  <p className="mt-1 text-[12px] text-ink-3">在视频知识库里删除的视频会先放到这里。</p>
                </div>
              )}
              <AnimatePresence initial={false}>
                {items.map((asset) => {
                  const left = daysLeft(asset.deleted_at, retention);
                  const confirming = confirm === asset.id;
                  return (
                    <motion.div
                      key={asset.id} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 30, height: 0, marginBottom: 0 }} transition={spring.snappy}
                      className="mb-2 flex items-center gap-3 rounded-[14px] bg-paper/60 p-2.5 ring-1 ring-line-2"
                    >
                      <AssetCover asset={asset} compact className="h-11 w-[72px] shrink-0 rounded-[9px] opacity-80 grayscale-[35%] ring-1 ring-black/5" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12.5px] font-semibold text-ink" title={asset.title}>{asset.title}</p>
                        <p className="mt-0.5 text-[11px] text-ink-4">删除于 {formatDay(asset.deleted_at ?? undefined) || '刚刚'} · <span className={clsx(left <= 3 && 'text-danger')}>{left} 天后清除</span></p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button type="button" disabled={busy !== null} onClick={() => void restore(asset)} className="flex h-8 items-center gap-1 rounded-[9px] bg-card px-2.5 text-[12px] font-semibold text-ink-2 ring-1 ring-line transition hover:text-brand disabled:opacity-50">
                          <RotateCcw size={12} />恢复
                        </button>
                        <button
                          type="button" disabled={busy !== null} onClick={() => void purge([asset.id])} title="彻底删除" aria-label={'彻底删除 ' + asset.title}
                          className={clsx('flex h-8 items-center justify-center rounded-[9px] text-[12px] font-semibold transition disabled:opacity-50', confirming ? 'bg-danger px-2.5 text-white' : 'w-8 text-ink-4 hover:bg-[color-mix(in_oklab,var(--color-danger)_12%,transparent)] hover:text-danger')}
                        >
                          {confirming ? '确认删除' : <Trash2 size={13} />}
                        </button>
                      </div>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
            {items.length > 0 && (
              <footer className="flex items-center justify-between gap-3 border-t border-line/70 px-5 py-3">
                <span className="text-[11.5px] text-ink-3">共 {items.length} 项</span>
                <button
                  type="button" disabled={busy !== null} onClick={() => void purge(null)}
                  className={clsx('h-8 rounded-[10px] px-3 text-[12px] font-semibold ring-1 transition disabled:opacity-50', confirm === 'all' ? 'bg-danger text-white ring-danger' : 'text-ink-3 ring-line hover:text-danger')}
                >
                  {confirm === 'all' ? '确认清空 ' + items.length + ' 项（不可恢复）' : '清空回收站'}
                </button>
              </footer>
            )}
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

