import clsx from 'clsx';
import { Monitor, Moon, Plus, Search, Sun } from 'lucide-react';
import { motion, MotionConfig } from 'motion/react';
import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { getHealth, type Health } from '../api/v2';
import { btn } from '../ui/btn';
import { openPalette } from '../ui/events';
import { easeOutExpo, spring } from '../ui/motion';
import { NAV_ITEMS, type HueClass } from '../ui/spectrum';
import { useSpotlightTracker } from '../ui/useSpotlight';
import { Logo } from '../ui/Logo';
import { useTheme, type ThemeChoice } from '../ui/theme';
import CommandPalette from './CommandPalette';
import LabCard from './LabCard';
import TaskTray from './TaskTray';
import Toast from './Toast';

function useHealth() {
  const [health, setHealth] = useState<Health | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    const load = () => {
      getHealth().then((next) => { if (live) { setHealth(next); setFailed(false); } }).catch(() => { if (live) setFailed(true); });
    };
    load();
    window.addEventListener('focus', load);
    window.addEventListener('vinote:settings-changed', load);
    return () => { live = false; window.removeEventListener('focus', load); window.removeEventListener('vinote:settings-changed', load); };
  }, []);
  return { health, failed };
}

function ModelStatus() {
  const { health, failed } = useHealth();
  const ok = Boolean(health?.openai_configured);
  const hue: HueClass = failed ? 'hue-danger' : !health ? 'hue-ink' : ok ? 'hue-success' : 'hue-warning';
  const title = failed ? '本地服务未连接' : !health ? '正在检查…' : ok ? (health.openai_model || '模型已配置') : '还没有配置模型';
  const detail = failed ? '请确认后端已启动' : ok ? 'AI 能力在线' : '去设置里接入模型';
  return (
    <Link to="/settings" className={clsx('group flex items-center gap-3 rounded-[14px] px-3 py-2.5 transition-colors hover:bg-ink/[0.04]', hue)}>
      <span className="relative flex h-2.5 w-2.5 shrink-0">
        {ok && <span className="absolute inset-0 rounded-full hue-bg" style={{ animation: 'ping-soft 2.2s ease-out infinite' }} />}
        <span className="relative h-2.5 w-2.5 rounded-full hue-bg" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-mono text-[12px] font-semibold text-ink">{title}</span>
        <span className="block text-[11px] text-ink-3">{detail}</span>
      </span>
    </Link>
  );
}

const THEME_OPTIONS: { key: ThemeChoice; label: string; icon: typeof Sun }[] = [
  { key: 'light', label: '浅色', icon: Sun },
  { key: 'dark', label: '深色', icon: Moon },
  { key: 'system', label: '跟随系统', icon: Monitor },
];

function ThemeSwitch({ compact = false }: { compact?: boolean }) {
  const { choice, choose } = useTheme();
  if (compact) {
    const order: ThemeChoice[] = ['light', 'dark', 'system'];
    const current = THEME_OPTIONS.find((item) => item.key === choice) ?? THEME_OPTIONS[2];
    const Icon = current.icon;
    return (
      <button type="button" aria-label={'外观：' + current.label + '，点击切换'} title={'外观：' + current.label}
        onClick={() => choose(order[(order.indexOf(choice) + 1) % order.length])} className={btn('secondary', 'sm', 'btn-icon')}>
        <Icon size={15} />
      </button>
    );
  }
  return (
    <div role="radiogroup" aria-label="外观" className="flex items-center gap-0.5 rounded-[12px] bg-ink/[0.04] p-0.5">
      {THEME_OPTIONS.map(({ key, label, icon: Icon }) => (
        <button key={key} type="button" role="radio" aria-checked={choice === key} title={label} onClick={() => choose(key)}
          className={clsx('relative flex h-7 flex-1 items-center justify-center gap-1 rounded-[10px] text-[11px] font-semibold transition-colors', choice === key ? 'text-ink' : 'text-ink-3 hover:text-ink')}>
          {choice === key && <motion.span layoutId="theme-pill" transition={spring.snappy} className="absolute inset-0 rounded-[10px] bg-card shadow-[0_1px_2px_rgb(18_23_38/0.12)] ring-1 ring-line-2" />}
          <Icon size={12} className="relative" /><span className="relative">{label}</span>
        </button>
      ))}
    </div>
  );
}

function SideNav() {
  const { pathname } = useLocation();
  return (
    <nav aria-label="主导航" className="space-y-1">
      {NAV_ITEMS.map((item) => {
        const active = item.match(pathname);
        const Icon = item.icon;
        return (
          <Link key={item.to} to={item.to} aria-current={active ? 'page' : undefined} className={clsx('group relative flex h-11 items-center gap-3 rounded-[14px] px-2 text-[13.5px] font-semibold transition-colors', item.hue, active ? 'text-ink' : 'text-ink-2 hover:text-ink')}>
            {active
              ? <motion.span layoutId="nav-pill" transition={spring.snappy} className="absolute inset-0 rounded-[14px] bg-card shadow-[0_1px_2px_rgb(18_23_38/0.06),0_12px_26px_-16px_rgb(18_23_38/0.45)] ring-1 ring-line-2" />
              : <span className="absolute inset-0 rounded-[14px] bg-ink/[0.035] opacity-0 transition-opacity duration-200 group-hover:opacity-100" />}
            <span className={clsx('relative flex h-8 w-8 items-center justify-center rounded-[10px] transition-transform duration-500 [transition-timing-function:var(--ease-bounce)] group-hover:-rotate-6 group-hover:scale-110', active ? 'hue-tile' : 'text-ink-3')}>
              <Icon size={17} strokeWidth={2.1} aria-hidden="true" />
            </span>
            <span className="relative">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

function Sidebar() {
  return (
    <aside className="no-scrollbar sticky top-0 z-30 hidden h-dvh flex-col overflow-y-auto border-r border-line/70 bg-card/55 backdrop-blur-2xl lg:flex">
      <div className="spectrum-bar absolute inset-x-0 top-0" />
      <div className="px-6 pb-6 pt-8">
        <Link to="/" aria-label="ViNote 工作台" className="inline-block">
          <Logo size={34} tagline />
        </Link>
      </div>
      <div className="space-y-2 px-4">
        <Link to="/#import" className={btn('primary', 'md', 'w-full')}><Plus size={16} strokeWidth={2.4} />导入视频</Link>
        <button type="button" onClick={() => openPalette()} className="flex h-10 w-full items-center gap-2.5 rounded-[12px] bg-card/80 px-3 text-[13px] text-ink-3 shadow-[inset_0_0_0_1px_var(--color-line)] transition hover:text-ink-2 hover:shadow-[inset_0_0_0_1px_var(--color-ink-4)]">
          <Search size={15} aria-hidden="true" /><span className="flex-1 text-left">搜索或跳转…</span><span className="kbd">⌘K</span>
        </button>
      </div>
      <div className="mt-6 px-3"><SideNav /></div>
      <div className="mt-auto px-3 pb-5 pt-8">
        <div className="divider mb-3" />
        <ModelStatus />
        <div className="mt-1"><LabCard /></div>
        <div className="mt-2 px-1"><ThemeSwitch /></div>
      </div>
    </aside>
  );
}

function MobileTopBar() {
  return (
    <header className="sticky top-0 z-30 flex h-[60px] items-center justify-between border-b border-line/60 bg-paper/80 px-4 backdrop-blur-xl lg:hidden">
      <Link to="/" aria-label="ViNote 工作台"><Logo size={26} /></Link>
      <div className="flex items-center gap-2">
        <ThemeSwitch compact />
        <button type="button" aria-label="搜索或跳转" onClick={() => openPalette()} className={btn('secondary', 'sm', 'btn-icon')}><Search size={15} /></button>
        <Link to="/#import" className={btn('primary', 'sm')}><Plus size={14} strokeWidth={2.4} />导入</Link>
      </div>
    </header>
  );
}

function MobileNav() {
  const { pathname } = useLocation();
  return (
    <nav aria-label="主导航（移动端）" className="glass-strong fixed inset-x-3 bottom-3 z-30 flex h-[60px] items-center justify-around rounded-[22px] px-2 lg:hidden">
      {NAV_ITEMS.map((item) => {
        const active = item.match(pathname);
        const Icon = item.icon;
        return (
          <Link key={item.to} to={item.to} aria-current={active ? 'page' : undefined} className={clsx('relative flex h-12 flex-1 flex-col items-center justify-center gap-0.5 rounded-[16px] text-[10.5px] font-semibold', item.hue, active ? 'text-ink' : 'text-ink-3')}>
            {active && <motion.span layoutId="mobile-nav-pill" transition={spring.snappy} className="absolute inset-x-1 inset-y-0.5 rounded-[16px] hue-soft" />}
            <Icon size={18} strokeWidth={2.1} className={clsx('relative', active && 'hue-text')} aria-hidden="true" />
            <span className="relative">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

export default function Layout() {
  const location = useLocation();
  useSpotlightTracker();
  useEffect(() => {
    if (!location.hash) window.scrollTo({ top: 0 });
  }, [location.pathname, location.hash]);

  return (
    <MotionConfig reducedMotion="user">
      <div className="ambient" aria-hidden="true">
        <div className="ambient-blob ambient-a" />
        <div className="ambient-blob ambient-b" />
        <div className="ambient-blob ambient-c" />
        <div className="grain" />
      </div>
      <div className="relative min-h-dvh lg:grid lg:grid-cols-[272px_minmax(0,1fr)]">
        <Sidebar />
        <MobileTopBar />
        <main className="relative min-w-0">
          <motion.div key={location.pathname} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.65, ease: easeOutExpo }}>
            <Outlet />
          </motion.div>
        </main>
      </div>
      <MobileNav />
      <TaskTray />
      <CommandPalette />
      <Toast />
    </MotionConfig>
  );
}
