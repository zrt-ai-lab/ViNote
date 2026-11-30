import clsx from 'clsx';
import { ArrowUpRight, ChevronsDownUp, ChevronsUpDown, Maximize2, Minus, Play, Plus, X } from 'lucide-react';
import { AnimatePresence, motion, useSpring, useTransform } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MindmapCitation, MindmapDocument, MindmapNode } from '../api/v2';
import { formatClock } from '../ui/time';

interface Props { document: MindmapDocument; onCitation?: (citation: MindmapCitation) => void; originalAt?: (ms: number) => string | null }

interface Placed {
  node: MindmapNode;
  parentId: string | null;
  depth: number;
  side: 1 | -1;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  order: number | null;
}

const PALETTE = ['#3c8dd8', '#7467e6', '#d8932a', '#1f9e8a', '#d4608c', '#4a6cf0'];
const WIDTH = [272, 236, 232, 224];
const HEIGHT = [72, 64, 60, 56];
const GAP_X = 56;
const GAP_Y = [0, 18, 10, 8];
const MIN_SCALE = 0.3;
const MAX_SCALE = 2.2;
const NODE_SPRING = { type: 'spring', stiffness: 320, damping: 30, mass: 0.85 } as const;
const TYPE_LABEL: Record<string, string> = { concept: '概念', feature: '能力', mode: '模式', configuration: '配置', config: '配置', example: '例子', step: '步骤', tip: '技巧', warning: '易错', data: '数据', conclusion: '结论', topic: '板块', root: '主题' };
/** Types worth flagging on the node itself; plain concepts and topics stay quiet. */
const TYPE_TAG: Record<string, { label: string; tone: string }> = {
  config: { label: '配置', tone: 'tone hue-transcript' },
  configuration: { label: '配置', tone: 'tone hue-transcript' },
  warning: { label: '易错', tone: 'tone hue-danger' },
  tip: { label: '技巧', tone: 'tone hue-cards' },
  example: { label: '例子', tone: 'tone hue-chat' },
  data: { label: '数据', tone: 'tone hue-map' },
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const dims = (depth: number) => ({ w: WIDTH[Math.min(depth, 3)], h: HEIGHT[Math.min(depth, 3)] });

function leafCount(node: MindmapNode): number {
  return node.children.length ? node.children.reduce((sum, child) => sum + leafCount(child), 0) : 1;
}

function subtreeHeight(node: MindmapNode, depth: number, open: Set<string>): number {
  const own = dims(depth).h;
  if (!open.has(node.id) || !node.children.length) return own;
  const gap = GAP_Y[Math.min(depth + 1, 3)];
  const total = node.children.reduce((sum, child) => sum + subtreeHeight(child, depth + 1, open), 0) + gap * (node.children.length - 1);
  return Math.max(own, total);
}

function placeChildren(parent: Placed, open: Set<string>, out: Placed[]) {
  if (!open.has(parent.node.id) || !parent.node.children.length) return;
  const depth = parent.depth + 1;
  const gap = GAP_Y[Math.min(depth, 3)];
  const { w, h } = dims(depth);
  const heights = parent.node.children.map((child) => subtreeHeight(child, depth, open));
  const total = heights.reduce((sum, value) => sum + value, 0) + gap * (heights.length - 1);
  const x = parent.x + parent.side * (parent.w / 2 + GAP_X + w / 2);
  let cursor = parent.y - total / 2;
  parent.node.children.forEach((child, index) => {
    const placed: Placed = { node: child, parentId: parent.node.id, depth, side: parent.side, x, y: cursor + heights[index] / 2, w, h, color: parent.color, order: parent.node.ordered ? index + 1 : null };
    out.push(placed);
    placeChildren(placed, open, out);
    cursor += heights[index] + gap;
  });
}

/** XMind-like balanced tree: first half of the branches to the right, the rest clockwise on the left. */
function layoutTree(root: MindmapNode, open: Set<string>): Placed[] {
  const rootDims = dims(0);
  const rootPlaced: Placed = { node: root, parentId: null, depth: 0, side: 1, x: 0, y: 0, w: rootDims.w, h: rootDims.h, color: '#2f5fe3', order: null };
  const out: Placed[] = [rootPlaced];
  if (!open.has(root.id)) return out;
  const branches = root.children.map((child, index) => ({ child, index, leaves: leafCount(child) }));
  let split = branches.length;
  if (branches.length >= 2) {
    const total = branches.reduce((sum, item) => sum + item.leaves, 0);
    let acc = 0;
    for (let index = 0; index < branches.length; index += 1) {
      acc += branches[index].leaves;
      if (acc >= total / 2) { split = index + 1; break; }
    }
    split = clamp(split, 1, branches.length - 1);
  }
  const sides: [1 | -1, typeof branches][] = [[1, branches.slice(0, split)], [-1, branches.slice(split).reverse()]];
  for (const [side, list] of sides) {
    if (!list.length) continue;
    const { w, h } = dims(1);
    const gap = GAP_Y[1];
    const heights = list.map((item) => subtreeHeight(item.child, 1, open));
    const total = heights.reduce((sum, value) => sum + value, 0) + gap * (heights.length - 1);
    let cursor = -total / 2;
    list.forEach((item, position) => {
      const placed: Placed = {
        node: item.child, parentId: root.id, depth: 1, side,
        x: side * (rootDims.w / 2 + GAP_X + w / 2), y: cursor + heights[position] / 2, w, h,
        color: PALETTE[item.index % PALETTE.length], order: root.ordered ? item.index + 1 : null,
      };
      out.push(placed);
      placeChildren(placed, open, out);
      cursor += heights[position] + gap;
    });
  }
  return out;
}

function edgePoint(item: Placed, outward: boolean) {
  const direction = outward ? item.side : -item.side;
  return { x: item.x + direction * (item.w / 2), y: item.y };
}

function linkPath(parent: Placed, child: Placed): string {
  const start = parent.depth === 0 ? { x: parent.x + child.side * (parent.w / 2), y: parent.y } : edgePoint(parent, true);
  const end = edgePoint(child, false);
  const middle = (start.x + end.x) / 2;
  return 'M ' + start.x + ' ' + start.y + ' C ' + middle + ' ' + start.y + ', ' + middle + ' ' + end.y + ', ' + end.x + ' ' + end.y;
}

function pointPath(x: number, y: number): string {
  return 'M ' + x + ' ' + y + ' C ' + x + ' ' + y + ', ' + x + ' ' + y + ', ' + x + ' ' + y;
}

function initialOpen(root: MindmapNode): Set<string> {
  if (countNodes(root) <= 64) return new Set([root.id, ...allIds(root)]);
  const open = new Set<string>([root.id]);
  root.children.forEach((child) => { open.add(child.id); child.children.forEach((item) => open.add(item.id)); });
  return open;
}

function allIds(root: MindmapNode): Set<string> {
  const ids = new Set<string>();
  const walk = (node: MindmapNode) => { if (node.children.length) ids.add(node.id); node.children.forEach(walk); };
  walk(root);
  return ids;
}

function parentIndex(root: MindmapNode): Map<string, string> {
  const map = new Map<string, string>();
  const walk = (node: MindmapNode) => node.children.forEach((child) => { map.set(child.id, node.id); walk(child); });
  walk(root);
  return map;
}


function anchorIn(map: Map<string, Placed>, parents: Map<string, string>, id: string, rootId: string): Placed | undefined {
  let current = parents.get(id);
  while (current && !map.has(current)) current = parents.get(current);
  return map.get(current ?? rootId);
}

function countNodes(node: MindmapNode): number {
  return 1 + node.children.reduce((sum, child) => sum + countNodes(child), 0);
}

export default function MindmapCanvas({ document, onCitation, originalAt }: Props) {
  const root = document.root;
  const [open, setOpen] = useState<Set<string>>(() => initialOpen(root));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [grabbing, setGrabbing] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const target = useRef({ x: 0, y: 0, s: 1 });
  const drag = useRef<{ x: number; y: number; ox: number; oy: number; moved: boolean } | null>(null);
  const pendingFit = useRef<'jump' | 'spring' | null>('jump');
  const tx = useSpring(0, { stiffness: 210, damping: 30, mass: 0.9 });
  const ty = useSpring(0, { stiffness: 210, damping: 30, mass: 0.9 });
  const ts = useSpring(1, { stiffness: 210, damping: 30, mass: 0.9 });
  const zoomLabel = useTransform(ts, (value) => Math.round(value * 100) + '%');

  const items = useMemo(() => layoutTree(root, open), [root, open]);
  const byId = useMemo(() => new Map(items.map((item) => [item.node.id, item])), [items]);
  const parents = useMemo(() => parentIndex(root), [root]);
  const nodeCount = useMemo(() => countNodes(root), [root]);
  const focusId = hoverId ?? selectedId;
  const chain = useMemo(() => {
    if (!focusId) return null;
    const set = new Set<string>();
    let current: string | undefined = focusId;
    while (current) { set.add(current); current = parents.get(current); }
    return set;
  }, [focusId, parents]);
  const selected = selectedId ? byId.get(selectedId) ?? null : null;

  const apply = useCallback((next: { x: number; y: number; s: number }, immediate: boolean) => {
    target.current = next;
    if (immediate) { tx.jump(next.x); ty.jump(next.y); ts.jump(next.s); }
    else { tx.set(next.x); ty.set(next.y); ts.set(next.s); }
  }, [tx, ty, ts]);

  const fit = useCallback((immediate: boolean, readable = false) => {
    const element = container.current;
    if (!element || !items.length) return;
    let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
    for (const item of items) {
      minX = Math.min(minX, item.x - item.w / 2); maxX = Math.max(maxX, item.x + item.w / 2);
      minY = Math.min(minY, item.y - item.h / 2); maxY = Math.max(maxY, item.y + item.h / 2);
    }
    const pad = 56;
    const width = element.clientWidth;
    const height = element.clientHeight;
    const whole = Math.min((width - pad * 2) / Math.max(1, maxX - minX), (height - pad * 2) / Math.max(1, maxY - minY));
    // On first paint keep text legible: fit the width, and let tall maps be panned instead of shrunk to dust.
    const s = readable ? clamp(Math.max(whole, Math.min(0.62, (width - pad * 2) / Math.max(1, maxX - minX))), MIN_SCALE, 1.1) : clamp(whole, MIN_SCALE, 1.1);
    apply({ s, x: width / 2 - ((minX + maxX) / 2) * s, y: height / 2 - ((minY + maxY) / 2) * s }, immediate);
  }, [apply, items]);

  useEffect(() => {
    const mode = pendingFit.current;
    if (!mode) return;
    pendingFit.current = null;
    fit(mode === 'jump', mode === 'jump');
  }, [fit]);

  const zoomAt = useCallback((px: number, py: number, factor: number, immediate: boolean) => {
    const current = target.current;
    const s = clamp(current.s * factor, MIN_SCALE, MAX_SCALE);
    const wx = (px - current.x) / current.s;
    const wy = (py - current.y) / current.s;
    apply({ s, x: px - wx * s, y: py - wy * s }, immediate);
  }, [apply]);

  const zoomCenter = useCallback((factor: number) => {
    const element = container.current;
    if (element) zoomAt(element.clientWidth / 2, element.clientHeight / 2, factor, false);
  }, [zoomAt]);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      if (event.ctrlKey || event.metaKey) {
        zoomAt(event.clientX - rect.left, event.clientY - rect.top, Math.exp(-event.deltaY * 0.01), true);
      } else {
        const current = target.current;
        apply({ ...current, x: current.x - event.deltaX, y: current.y - event.deltaY }, true);
      }
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [apply, zoomAt]);

  const toggle = (id: string) => setOpen((previous) => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const expandAll = () => { pendingFit.current = 'spring'; setOpen(new Set([root.id, ...allIds(root)])); };
  const collapseAll = () => { pendingFit.current = 'spring'; setOpen(new Set([root.id])); setSelectedId(null); };

  const isUi = (element: EventTarget | null) => Boolean((element as HTMLElement | null)?.closest?.('[data-node],[data-ui]'));

  return (
    <div
      ref={container} tabIndex={0} aria-label="思维导图画布"
      className={clsx('dot-grid relative h-[min(76vh,860px)] min-h-[560px] w-full touch-none select-none overflow-hidden rounded-[22px] border border-line bg-paper outline-none', grabbing ? 'cursor-grabbing' : 'cursor-grab')}
      onPointerDown={(event) => {
        if (event.button !== 0 || isUi(event.target)) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, y: event.clientY, ox: target.current.x, oy: target.current.y, moved: false };
        setGrabbing(true);
      }}
      onPointerMove={(event) => {
        const state = drag.current;
        if (!state) return;
        const dx = event.clientX - state.x;
        const dy = event.clientY - state.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) state.moved = true;
        apply({ ...target.current, x: state.ox + dx, y: state.oy + dy }, true);
      }}
      onPointerUp={() => {
        if (drag.current && !drag.current.moved) setSelectedId(null);
        drag.current = null;
        setGrabbing(false);
      }}
      onPointerCancel={() => { drag.current = null; setGrabbing(false); }}
      onDoubleClick={(event) => { if (!isUi(event.target)) fit(false); }}
      onKeyDown={(event) => {
        if (event.key === '+' || event.key === '=') { event.preventDefault(); zoomCenter(1.2); }
        else if (event.key === '-') { event.preventDefault(); zoomCenter(1 / 1.2); }
        else if (event.key === '0') { event.preventDefault(); fit(false); }
        else if (event.key === 'Escape') setSelectedId(null);
      }}
    >
      <motion.div className="absolute left-0 top-0" style={{ x: tx, y: ty, scale: ts, transformOrigin: '0 0' }}>
        <div className="pointer-events-none absolute -left-[360px] -top-[360px] h-[720px] w-[720px] rounded-full bg-[radial-gradient(circle,rgb(74_108_240/0.1),rgb(116_103_230/0.04)_45%,transparent_68%)]" />
        <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width="1" height="1" aria-hidden="true">
          <AnimatePresence custom={byId}>
            {items.map((item) => {
              if (!item.parentId) return null;
              const parent = byId.get(item.parentId);
              if (!parent) return null;
              const start = parent.depth === 0 ? { x: parent.x + item.side * (parent.w / 2), y: parent.y } : edgePoint(parent, true);
              const dim = chain ? !chain.has(item.node.id) : false;
              return (
                <motion.path
                  key={item.node.id} custom={byId}
                  variants={{ exit: (map: Map<string, Placed>) => { const anchor = anchorIn(map, parents, item.node.id, root.id); return { d: pointPath(anchor?.x ?? start.x, anchor?.y ?? start.y), opacity: 0, transition: { duration: 0.25 } }; } }}
                  initial={{ d: pointPath(start.x, start.y), opacity: 0 }}
                  animate={{ d: linkPath(parent, item), opacity: dim ? 0.2 : 0.85 }}
                  exit="exit" transition={NODE_SPRING}
                  fill="none" stroke={item.color} strokeLinecap="round"
                  strokeWidth={item.depth === 1 ? 3.2 : item.depth === 2 ? 2 : 1.4}
                />
              );
            })}
          </AnimatePresence>
        </svg>
        <AnimatePresence custom={byId}>
          {items.map((item) => {
            const parent = item.parentId ? byId.get(item.parentId) : undefined;
            const left = item.x - item.w / 2;
            const top = item.y - item.h / 2;
            const isOpen = open.has(item.node.id);
            const hasChildren = item.node.children.length > 0;
            const active = selectedId === item.node.id;
            const dim = chain ? !chain.has(item.node.id) : false;
            return (
              <motion.div
                key={item.node.id} data-node custom={byId}
                className="absolute left-0 top-0" style={{ width: item.w, height: item.h, zIndex: active ? 3 : item.depth === 0 ? 2 : 1 }}
                initial={{ x: parent ? parent.x - item.w / 2 : left, y: parent ? parent.y - item.h / 2 : top, opacity: 0, scale: 0.55 }}
                animate={{ x: left, y: top, opacity: dim ? 0.55 : 1, scale: 1 }}
                variants={{ exit: (map: Map<string, Placed>) => { const anchor = anchorIn(map, parents, item.node.id, root.id); return { x: (anchor?.x ?? item.x) - item.w / 2, y: (anchor?.y ?? item.y) - item.h / 2, opacity: 0, scale: 0.5, transition: { duration: 0.26 } }; } }}
                exit="exit" transition={NODE_SPRING}
              >
                <motion.button
                  type="button" title={item.node.title} aria-pressed={active}
                  onClick={() => setSelectedId(active ? null : item.node.id)}
                  onMouseEnter={() => setHoverId(item.node.id)} onMouseLeave={() => setHoverId((value) => (value === item.node.id ? null : value))}
                  whileHover={{ y: -2, scale: 1.02 }} whileTap={{ scale: 0.97 }} transition={{ type: 'spring', stiffness: 500, damping: 26 }}
                  style={{ boxShadow: active ? '0 0 0 2px ' + item.color + ', 0 16px 34px -14px ' + item.color + 'aa' : undefined }}
                  className={clsx(
                    'relative flex h-full w-full items-center gap-2 overflow-hidden text-left outline-none',
                    item.depth === 0 && 'rounded-[20px] bg-[linear-gradient(135deg,#2c313d,#111318)] px-4 text-white shadow-float',
                    item.depth === 1 && 'rounded-[15px] bg-card px-3.5 shadow-card ring-1 ring-line',
                    item.depth >= 2 && 'rounded-[12px] bg-card/95 px-3 shadow-[0_1px_2px_rgb(18_23_38/0.05)] ring-1 ring-line-2',
                  )}
                >
                  {item.depth === 0 && <span className="absolute inset-x-4 bottom-0 h-[3px] rounded-full" style={{ background: 'var(--spectrum)' }} />}
                  {item.depth === 1 && <span className={clsx('absolute inset-y-2.5 w-[4px] rounded-full', item.side === 1 ? 'left-1.5' : 'right-1.5')} style={{ background: item.color }} />}
                  {item.depth >= 2 && (item.order
                    ? <span className="num flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white" style={{ background: item.color }}>{item.order}</span>
                    : <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: item.color }} />)}
                  <span className={clsx('min-w-0 flex-1', item.depth === 1 && (item.side === 1 ? 'pl-2' : 'pr-2'))}>
                    {item.depth === 0 && <span className="block text-[10px] font-semibold tracking-[0.14em] text-white/55">MIND MAP · {root.children.length} 个板块</span>}
                    <span className="flex items-center gap-1.5">
                      {item.depth === 1 && item.order && <span className="num shrink-0 text-[11px] font-bold" style={{ color: item.color }}>{String(item.order).padStart(2, '0')}</span>}
                      <span className={clsx('min-w-0 truncate', item.depth === 0 ? 'mt-0.5 line-clamp-2 whitespace-normal text-[13.5px] font-semibold leading-[1.35]' : item.depth === 1 ? 'text-[13.5px] font-semibold leading-[1.35] text-ink' : 'text-[12.5px] font-semibold leading-[1.35] text-ink')}>{item.node.title}</span>
                      {item.depth >= 1 && TYPE_TAG[item.node.type] && <span className={clsx('shrink-0 rounded-[5px] px-1 py-px text-[9.5px] font-semibold', TYPE_TAG[item.node.type].tone)}>{TYPE_TAG[item.node.type].label}</span>}
                    </span>
                    {item.depth >= 1 && item.node.summary && <span className="mt-0.5 line-clamp-2 block text-[11px] leading-[1.4] text-ink-3">{item.node.summary}</span>}
                  </span>
                  {item.depth >= 1 && item.node.citations.length > 0 && (
                    <span
                      role="button" tabIndex={0} aria-label={'小窗播放 ' + formatClock(item.node.citations[0].start_ms)} title={'小窗播放 ' + formatClock(item.node.citations[0].start_ms)}
                      onClick={(event) => { event.stopPropagation(); onCitation?.(item.node.citations[0]); }}
                      onKeyDown={(event) => { if (event.key === 'Enter') { event.stopPropagation(); onCitation?.(item.node.citations[0]); } }}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition hover:scale-110"
                      style={{ background: item.color + '16' }}
                    >
                      <Play size={9} fill={item.color} color={item.color} aria-hidden="true" />
                    </span>
                  )}
                </motion.button>
                {hasChildren && item.depth > 0 && (
                  <button
                    type="button" onClick={() => toggle(item.node.id)} aria-expanded={isOpen} aria-label={(isOpen ? '收起' : '展开') + '「' + item.node.title + '」的子节点'}
                    className="absolute top-1/2 z-10 flex h-[19px] min-w-[19px] -translate-y-1/2 items-center justify-center rounded-full bg-card px-1 text-[10px] font-bold shadow-card ring-1 ring-line transition-transform duration-300 [transition-timing-function:var(--ease-bounce)] hover:scale-125"
                    style={{ color: item.color, [item.side === 1 ? 'right' : 'left']: -10 }}
                  >
                    {isOpen ? <Minus size={10} strokeWidth={3} /> : item.node.children.length}
                  </button>
                )}
              </motion.div>
            );
          })}
        </AnimatePresence>
      </motion.div>

      <div data-ui className="glass absolute left-3 top-3 z-10 flex cursor-auto items-center gap-0.5 rounded-[14px] p-1">
        <button type="button" onClick={expandAll} className="btn btn-ghost btn-sm"><ChevronsUpDown size={14} />展开全部</button>
        <button type="button" onClick={collapseAll} className="btn btn-ghost btn-sm"><ChevronsDownUp size={14} />收起到主干</button>
        <span className="hidden px-2 text-[11px] text-ink-3 sm:inline">{nodeCount} 个节点</span>
      </div>

      <div data-ui className="glass absolute bottom-3 right-3 z-10 flex cursor-auto items-center gap-0.5 rounded-[14px] p-1">
        <button type="button" aria-label="缩小" onClick={() => zoomCenter(1 / 1.25)} className="btn btn-ghost btn-sm btn-icon"><Minus size={14} /></button>
        <motion.span className="num w-12 text-center text-[11.5px] font-semibold text-ink-2">{zoomLabel}</motion.span>
        <button type="button" aria-label="放大" onClick={() => zoomCenter(1.25)} className="btn btn-ghost btn-sm btn-icon"><Plus size={14} /></button>
        <span className="mx-0.5 h-4 w-px bg-line" />
        <button type="button" aria-label="适应屏幕" onClick={() => fit(false)} className="btn btn-ghost btn-sm btn-icon"><Maximize2 size={14} /></button>
      </div>

      <p className="pointer-events-none absolute bottom-4 left-4 hidden text-[11px] text-ink-4 md:block">拖拽平移 · ⌘ / Ctrl + 滚轮缩放 · 双击空白复位</p>

      <AnimatePresence>
        {selected && (
          <motion.aside
            data-ui key={selected.node.id}
            initial={{ opacity: 0, x: 26, scale: 0.97 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={{ opacity: 0, x: 18, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 420, damping: 30 }}
            className="glass-strong absolute right-3 top-3 z-20 max-h-[calc(100%-80px)] w-[min(320px,calc(100%-24px))] cursor-auto overflow-y-auto rounded-[18px] p-4"
          >
            <div className="flex items-start justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold" style={{ color: selected.color, background: selected.color + '18' }}>
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: selected.color }} />
                {TYPE_LABEL[selected.node.type] ?? '知识点'}
              </span>
              <button type="button" onClick={() => setSelectedId(null)} aria-label="关闭节点详情" className="flex h-7 w-7 items-center justify-center rounded-full text-ink-3 transition hover:bg-paper-2 hover:text-ink"><X size={14} /></button>
            </div>
            <h3 className="title-font mt-2.5 text-[16px] font-semibold leading-6 text-ink">{selected.node.title}</h3>
            {selected.node.summary && <p className="mt-2 text-[12.5px] leading-6 text-ink-2">{selected.node.summary}</p>}
            {selected.node.children.length > 0 && (
              <button type="button" onClick={() => toggle(selected.node.id)} className="mt-3 text-[11.5px] font-semibold" style={{ color: selected.color }}>
                {open.has(selected.node.id) ? '收起' : '展开'} {selected.node.children.length} 个子节点
              </button>
            )}
            {selected.node.children.length > 0 && (
              <ol className="mt-3 space-y-1.5">
                {selected.node.children.map((child, index) => (
                  <li key={child.id} className="flex gap-2 text-[12px] leading-5 text-ink-2">
                    <span className="num mt-px flex h-[18px] min-w-[18px] items-center justify-center rounded-full text-[10px] font-bold" style={{ color: selected.color, background: selected.color + '18' }}>{selected.node.ordered ? index + 1 : '·'}</span>
                    <span><span className="font-semibold text-ink">{child.title}</span>{child.summary ? '：' + child.summary : ''}</span>
                  </li>
                ))}
              </ol>
            )}
            {selected.node.citations.length > 0 && (
              <div className="mt-4">
                <p className="eyebrow">原文出处</p>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {selected.node.citations.map((citation, index) => (
                    <button
                      key={citation.segment_id + index} type="button" onClick={() => onCitation?.(citation)}
                      className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-semibold text-white transition hover:brightness-110"
                      style={{ background: selected.color }}
                    >
                      <Play size={9} fill="currentColor" />小窗播放 <span className="timecode">{formatClock(citation.start_ms)}</span>
                    </button>
                  ))}
                  {originalAt?.(selected.node.citations[0].start_ms) && (
                    <a href={originalAt(selected.node.citations[0].start_ms) ?? undefined} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-full bg-paper-2 px-2.5 py-1 text-[11.5px] font-semibold text-ink-2 transition hover:text-ink">
                      原视频<ArrowUpRight size={11} />
                    </a>
                  )}
                </div>
              </div>
            )}
          </motion.aside>
        )}
      </AnimatePresence>
    </div>
  );
}

