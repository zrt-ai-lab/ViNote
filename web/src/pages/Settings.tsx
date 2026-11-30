import clsx from 'clsx';
import { Logo } from '../ui/Logo';
import {
  BrainCircuit, CheckCircle2, CircleAlert, Cookie, Cpu, Database, ExternalLink, Eye, EyeOff, Github, KeyRound, Link2, RefreshCw, Save, Search, ShieldCheck, Sparkles, TestTube2, Trash2, Waves,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { clearCookieSettings, getAISettings, getCookieSettings, getHealth, listAIModels, saveCookieSettings, saveAISettings, testAISettings, type AISettings, type CookiePlatform, type CookieStatus, type Health } from '../api/v2';
import { toast } from '../components/toastStore';
import { Button } from '../ui/Button';
import { pop, rise, spring } from '../ui/motion';
import { SegmentedTabs } from '../ui/SegmentedTabs';

interface Preset { key: string; label: string; hint: string; base_url: string; model: string; mark: string; tint: string }

const PRESETS: Preset[] = [
  { key: 'openai', label: 'OpenAI', hint: '官方或兼容网关', base_url: 'https://api.openai.com/v1', model: 'gpt-4o', mark: 'AI', tint: '#171a21' },
  { key: 'deepseek', label: 'DeepSeek', hint: 'deepseek-chat / reasoner', base_url: 'https://api.deepseek.com/v1', model: 'deepseek-chat', mark: 'DS', tint: '#4f6bed' },
  { key: 'custom', label: '自定义网关', hint: '任何 OpenAI 兼容接口', base_url: '', model: '', mark: '⌘', tint: '#7467e6' },
];

type Effort = '' | 'low' | 'medium' | 'high';
type TestState = { ok: boolean; message: string } | null;

function hostOf(value: string): string {
  try { return new URL(value).host; } catch { return value || '未配置'; }
}

function presetFor(baseUrl: string): string {
  return PRESETS.find((preset) => preset.base_url && preset.base_url === baseUrl)?.key ?? 'custom';
}

function Card({ children, className, delay = 0 }: { children: React.ReactNode; className?: string; delay?: number }) {
  return <motion.section {...rise(delay)} className={clsx('rounded-[22px] bg-card p-5 shadow-card ring-1 ring-line sm:p-6', className)}>{children}</motion.section>;
}

function Field({ label, hint, children, icon: Icon }: { label: string; hint?: React.ReactNode; children: React.ReactNode; icon: typeof Link2 }) {
  return (
    <label className="block">
      <span className="mb-2 flex items-center gap-1.5 text-[12.5px] font-semibold text-ink-2"><Icon size={13} className="text-ink-3" />{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-[11.5px] leading-5 text-ink-3">{hint}</span>}
    </label>
  );
}

const COOKIE_META: Record<CookiePlatform, { label: string; hint: string; placeholder: string }> = {
  bilibili: { label: 'B 站', hint: '部分视频需要登录才能导入，搜索也更稳定', placeholder: '粘贴 cookies.txt 导出内容，或 bilibili.com 请求头里的 Cookie 值（以 SESSDATA 开头的那一串）' },
  douyin: { label: '抖音', hint: '抖音必须有浏览器 Cookie 才能读取视频（不需要登录）', placeholder: '粘贴 cookies.txt 导出内容，或 douyin.com 请求头里的整串 Cookie 值' },
};

function CookieCard() {
  const [status, setStatus] = useState<CookieStatus | null>(null);
  const [open, setOpen] = useState<CookiePlatform | null>(null);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState<CookiePlatform | null>(null);
  useEffect(() => { getCookieSettings().then(setStatus).catch(() => setStatus({ bilibili: false, douyin: false })); }, []);
  const save = async (platform: CookiePlatform) => {
    if (!value.trim() || busy) return;
    setBusy(platform);
    try {
      setStatus(await saveCookieSettings(platform, value)); setValue(''); setOpen(null);
      toast(COOKIE_META[platform].label + ' Cookie 已保存，导入立即生效', 'success');
    } catch (err) { toast(err instanceof Error ? err.message : '保存失败', 'error'); } finally { setBusy(null); }
  };
  const clear = async (platform: CookiePlatform) => {
    setBusy(platform);
    try { setStatus(await clearCookieSettings(platform)); toast('已清除' + COOKIE_META[platform].label + ' Cookie', 'success'); }
    catch (err) { toast(err instanceof Error ? err.message : '清除失败', 'error'); } finally { setBusy(null); }
  };
  return (
    <Card delay={0.1}>
      <h3 className="flex items-center gap-2 text-[14px] font-semibold text-ink"><Cookie size={15} className="text-bili" />平台 Cookie<span className="text-[11px] font-normal text-ink-4">可选</span></h3>
      <p className="mt-2 text-[12.5px] leading-6 text-ink-3">只保存在本机 temp 目录，只发给对应平台，页面上不会显示内容。</p>
      <div className="mt-3 space-y-2">
        {(Object.keys(COOKIE_META) as CookiePlatform[]).map((platform) => {
          const saved = status?.[platform];
          const meta = COOKIE_META[platform];
          return (
            <div key={platform} className="rounded-[14px] bg-paper/60 p-3 ring-1 ring-line-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-ink">{meta.label}</span>
                <span className={clsx('rounded-full px-2 py-0.5 text-[11px] font-semibold', saved ? 'bg-[color-mix(in_oklab,var(--color-success)_12%,transparent)] text-success' : 'bg-paper-2 text-ink-3')}>{status === null ? '…' : saved ? '已保存' : '未配置'}</span>
              </div>
              <p className="mt-1 text-[11.5px] leading-5 text-ink-3">{meta.hint}</p>
              {open === platform ? (
                <div className="mt-2 space-y-2">
                  <textarea
                    value={value} onChange={(event) => setValue(event.target.value)} rows={4} spellCheck={false} autoComplete="off"
                    placeholder={meta.placeholder} aria-label={meta.label + ' Cookie'}
                    className="field hue-brand w-full resize-none py-2 font-mono text-[11.5px] leading-5"
                  />
                  <div className="flex gap-2">
                    <Button variant="primary" size="sm" icon={Save} loading={busy === platform} disabled={!value.trim()} onClick={() => void save(platform)}>保存</Button>
                    <Button variant="ghost" size="sm" onClick={() => { setOpen(null); setValue(''); }}>取消</Button>
                  </div>
                </div>
              ) : (
                <div className="mt-2 flex gap-2">
                  <Button variant="secondary" size="sm" icon={KeyRound} onClick={() => { setOpen(platform); setValue(''); }}>{saved ? '更新' : '填写'}</Button>
                  {saved && <Button variant="ghost" size="sm" icon={Trash2} loading={busy === platform} onClick={() => void clear(platform)}>清除</Button>}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

export default function Settings() {
  const [health, setHealth] = useState<Health | null>(null);
  const [settings, setSettings] = useState<AISettings | null>(null);
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [modelsState, setModelsState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [modelQuery, setModelQuery] = useState('');
  const [effort, setEffort] = useState<Effort>('');
  const [apiKey, setApiKey] = useState('');
  const [embedding, setEmbedding] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [clearKey, setClearKey] = useState(false);
  const [busy, setBusy] = useState<'save' | 'test' | null>(null);
  const [testResult, setTestResult] = useState<TestState>(null);
  const [error, setError] = useState('');
  const [chosenPreset, setChosenPreset] = useState<string | null>(null);

  const discover = useCallback(async (url: string, key?: string) => {
    if (!url) return;
    setModelsState('loading');
    try {
      const result = await listAIModels({ base_url: url, api_key: key || undefined });
      setModels(result.models);
      setModelsState('idle');
    } catch {
      setModels([]);
      setModelsState('error');
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const [next, nextHealth] = await Promise.all([getAISettings(), getHealth()]);
      setSettings(next); setHealth(nextHealth); setError('');
      setBaseUrl(next.base_url); setModel(next.model); setEffort((next.reasoning_effort || '') as Effort); setEmbedding(next.embedding_model || '');
      setApiKey(''); setClearKey(false);
      if (next.api_key_saved && next.base_url) await discover(next.base_url);
    } catch (err) {
      setError(err instanceof Error ? err.message : '配置读取失败');
    }
  }, [discover]);

  useEffect(() => { void load(); }, [load]);

  const presetKey = chosenPreset ?? presetFor(baseUrl);
  const choosePreset = (preset: Preset) => {
    setChosenPreset(preset.key);
    setTestResult(null);
    if (preset.base_url) { setBaseUrl(preset.base_url); setModel(preset.model); setModels([]); setModelsState('idle'); }
    else window.requestAnimationFrame(() => document.getElementById('settings-base-url')?.focus());
  };

  const modelChoices = useMemo(() => {
    const list = model && !models.includes(model) ? [model, ...models] : models;
    const needle = modelQuery.trim().toLowerCase();
    return needle ? list.filter((item) => item.toLowerCase().includes(needle)) : list;
  }, [model, models, modelQuery]);

  const test = async () => {
    setBusy('test'); setError(''); setTestResult(null);
    try {
      const result = await testAISettings({ base_url: baseUrl, model, api_key: apiKey || undefined });
      setTestResult({ ok: result.ok, message: result.message });
    } catch (err) {
      setTestResult({ ok: false, message: err instanceof Error ? err.message : '连接测试失败' });
    } finally { setBusy(null); }
  };

  const save = async () => {
    setBusy('save'); setError('');
    try {
      const next = await saveAISettings({ base_url: baseUrl, model, reasoning_effort: effort || null, embedding_model: embedding.trim(), api_key: apiKey || undefined, clear_api_key: clearKey });
      setSettings(next); setApiKey(''); setClearKey(false); setChosenPreset(null);
      toast('模型配置已保存，之后的 AI 请求会使用新配置', 'success');
      setHealth(await getHealth());
      window.dispatchEvent(new Event('vinote:settings-changed'));
    } catch (err) {
      setError(err instanceof Error ? err.message : '配置保存失败');
    } finally { setBusy(null); }
  };

  const dirty = Boolean(settings) && (baseUrl !== settings?.base_url || model !== settings?.model || (effort || null) !== (settings?.reasoning_effort || null) || embedding.trim() !== (settings?.embedding_model || '') || Boolean(apiKey) || clearKey);
  const online = Boolean(health?.openai_configured);

  return (
    <div className="mx-auto w-full max-w-[1560px] px-5 pb-28 pt-8 sm:px-8 lg:px-12 lg:pt-10 xl:px-14">
      <motion.header {...rise(0)}>
        <p className="flex items-center gap-2 text-[12px] font-semibold text-ink-3"><span className="hue-dot hue-ink" />SETTINGS</p>
        <h1 className="title-font mt-2.5 text-[30px] font-semibold leading-tight text-ink sm:text-[36px]">设置</h1>
        <p className="mt-2 max-w-2xl text-[13.5px] leading-6 text-ink-2">接入任何 OpenAI 兼容的大模型服务。发现视频、知识问答、视频对话、知识卡片与思维导图都会使用这里的配置；网关提供 embedding 模型时，知识问答会自动升级为混合检索。</p>
      </motion.header>

      <div className="mt-8 grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-5">
          <Card delay={0.04}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="title-font flex items-center gap-2 text-[18px] font-semibold text-ink"><BrainCircuit size={18} className="text-brand" />模型服务</h2>
                <p className="mt-1 text-[12.5px] text-ink-3">配置保存在本机服务端，API Key 不会回显到页面。</p>
              </div>
              {settings && <span className={clsx('hue-chip', settings.source === 'page' ? 'hue-brand' : 'hue-ink')}>{settings.source === 'page' ? '页面配置生效' : '环境变量生效'}</span>}
            </div>

            <p className="eyebrow mt-6">服务商</p>
            <div className="mt-2.5 grid gap-2.5 sm:grid-cols-3">
              {PRESETS.map((preset, index) => {
                const active = presetKey === preset.key;
                return (
                  <motion.button key={preset.key} type="button" {...pop(0.05 * index)} onClick={() => choosePreset(preset)} aria-pressed={active} className="relative flex items-center gap-3 rounded-[16px] p-3 text-left">
                    {active
                      ? <motion.span layoutId="preset-pill" transition={spring.snappy} className="absolute inset-0 rounded-[16px] bg-card shadow-card ring-2 ring-brand/70" />
                      : <span className="absolute inset-0 rounded-[16px] bg-paper/70 ring-1 ring-line-2 transition hover:bg-paper-2" />}
                    <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] font-mono text-[13px] font-bold text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.25)]" style={{ background: preset.tint }}>{preset.mark}</span>
                    <span className="relative min-w-0">
                      <span className="block text-[13.5px] font-semibold text-ink">{preset.label}</span>
                      <span className="block truncate text-[11.5px] text-ink-3">{preset.hint}</span>
                    </span>
                  </motion.button>
                );
              })}
            </div>

            <div className="mt-6 grid gap-5 lg:grid-cols-2">
              <Field label="API Base URL" icon={Link2} hint="兼容 OpenAI Chat Completions 的根地址，例如 https://api.deepseek.com/v1">
                <input id="settings-base-url" value={baseUrl} onChange={(event) => { setBaseUrl(event.target.value); setChosenPreset(null); }} placeholder="https://api.example.com/v1" className="field hue-brand font-mono text-[13px]" />
              </Field>
              <Field label="API Key" icon={KeyRound} hint={settings?.api_key_saved ? <span className="text-success">已保存一个 Key，留空则保持不变</span> : '只保存在本机服务端'}>
                <div className="relative">
                  <input type={showKey ? 'text' : 'password'} value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder={settings?.api_key_saved ? '••••••••  已保存' : '输入 API Key'} autoComplete="off" className="field hue-brand pr-11 font-mono text-[13px]" />
                  <button type="button" aria-label={showKey ? '隐藏 API Key' : '显示 API Key'} onClick={() => setShowKey((value) => !value)} className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-[9px] text-ink-3 transition hover:bg-paper-2 hover:text-ink">{showKey ? <EyeOff size={15} /> : <Eye size={15} />}</button>
                </div>
              </Field>
            </div>

            <div className="mt-6">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink-2"><Cpu size={13} className="text-ink-3" />模型</span>
                <div className="flex items-center gap-2">
                  {models.length > 8 && (
                    <label className="relative">
                      <Search size={12} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-4" />
                      <input value={modelQuery} onChange={(event) => setModelQuery(event.target.value)} placeholder="筛选模型" aria-label="筛选模型" className="field hue-brand h-8 w-40 rounded-[10px] pl-7 text-[12px]" />
                    </label>
                  )}
                  <Button size="sm" variant="ghost" icon={RefreshCw} loading={modelsState === 'loading'} disabled={!baseUrl} onClick={() => void discover(baseUrl, apiKey)}>{models.length ? '刷新列表' : '读取模型列表'}</Button>
                </div>
              </div>
              <div className="mt-2.5 flex max-h-[220px] flex-wrap gap-2 overflow-y-auto rounded-[16px] bg-paper/60 p-2.5 ring-1 ring-line-2 no-scrollbar">
                {modelChoices.length === 0 && (
                  <span className="px-1 py-1.5 text-[12px] text-ink-3">{modelsState === 'loading' ? '正在读取网关上的模型…' : modelsState === 'error' ? '没读到模型列表，可以直接在下方手动填写模型名。' : '还没有模型列表，填写地址和 Key 后点「读取模型列表」。'}</span>
                )}
                {modelChoices.map((item) => {
                  const active = item === model;
                  const listed = models.includes(item);
                  return (
                    <button key={item} type="button" onClick={() => setModel(item)} aria-pressed={active} className={clsx('relative inline-flex h-8 items-center gap-1.5 rounded-[10px] px-3 font-mono text-[12px] transition-colors', active ? 'text-paper' : 'bg-card text-ink-2 ring-1 ring-line hover:text-ink hover:ring-ink-4')}>
                      {active && <motion.span layoutId="model-pill" transition={spring.snappy} className="absolute inset-0 rounded-[10px] bg-ink shadow-brand" />}
                      <span className="relative">{item}</span>
                      {active && !listed && models.length > 0 && <span className="relative rounded-[5px] bg-paper/20 px-1 text-[10px]">不在列表</span>}
                    </button>
                  );
                })}
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <input value={model} onChange={(event) => setModel(event.target.value)} placeholder="或手动输入模型名，例如 deepseek-chat" aria-label="模型名称" className="field hue-brand font-mono text-[13px]" />
                <SegmentedTabs<Effort>
                  layoutId="effort-pill" value={effort} onChange={setEffort} ariaLabel="推理等级"
                  items={[{ key: '', label: '默认推理' }, { key: 'low', label: 'low' }, { key: 'medium', label: 'medium' }, { key: 'high', label: 'high' }]}
                />
              </div>
              {model && models.length > 0 && !models.includes(model) && (
                <p className="mt-2 text-[11.5px] leading-5 text-ink-3">当前模型不在网关返回的列表里。部分网关会接受别名或隐藏模型，点「测试连接」就能确认是否可用。</p>
              )}
            </div>

            <div className="mt-6">
              <Field label="知识问答向量模型" icon={Database} hint="留空自动从网关里挑一个 embedding 模型；填 off 只用 BM25 关键词检索。修改后到「知识问答」点刷新重建索引。">
                <div className="flex flex-wrap gap-2">
                  <input value={embedding} onChange={(event) => setEmbedding(event.target.value)} placeholder="自动选择" aria-label="向量模型" list="embedding-models" className="field hue-brand min-w-[220px] flex-1 font-mono text-[13px]" />
                  <datalist id="embedding-models">{models.filter((item) => /embed/i.test(item)).map((item) => <option key={item} value={item} />)}</datalist>
                  {['', 'off'].map((value) => (
                    <button key={value || 'auto'} type="button" onClick={() => setEmbedding(value)} aria-pressed={embedding === value} className={clsx('h-10 rounded-[12px] px-3 text-[12.5px] font-semibold ring-1 transition', embedding === value ? 'bg-ink text-paper ring-ink' : 'bg-card text-ink-2 ring-line hover:text-ink')}>{value ? '只用 BM25' : '自动'}</button>
                  ))}
                </div>
              </Field>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-line-2 pt-5">
              <Button variant="primary" icon={Save} loading={busy === 'save'} disabled={busy !== null || !baseUrl || !model} onClick={() => void save()}>保存配置</Button>
              <Button variant="secondary" icon={TestTube2} loading={busy === 'test'} disabled={busy !== null || !baseUrl || !model} onClick={() => void test()}>测试连接</Button>
              {settings?.api_key_saved && (
                <label className={clsx('ml-1 inline-flex cursor-pointer items-center gap-2 rounded-[10px] px-2.5 py-2 text-[12.5px] transition', clearKey ? 'bg-[color-mix(in_oklab,var(--color-danger)_10%,var(--color-card))] text-danger' : 'text-ink-3 hover:text-ink')}>
                  <input type="checkbox" checked={clearKey} onChange={(event) => setClearKey(event.target.checked)} className="sr-only" />
                  <Trash2 size={13} />{clearKey ? '保存时会清除已存的 Key' : '清除已保存的 Key'}
                </label>
              )}
              {dirty && <span className="ml-auto text-[11.5px] text-warning">有未保存的修改</span>}
            </div>
            {testResult && (
              <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} transition={spring.soft} role="status" className={clsx('mt-3 flex items-start gap-2 rounded-[12px] px-3 py-2 text-[12.5px]', testResult.ok ? 'bg-[color-mix(in_oklab,var(--color-success)_10%,var(--color-card))] text-success' : 'bg-[color-mix(in_oklab,var(--color-danger)_9%,var(--color-card))] text-danger')}>
                {testResult.ok ? <CheckCircle2 size={15} className="mt-0.5 shrink-0" /> : <CircleAlert size={15} className="mt-0.5 shrink-0" />}{testResult.message}
              </motion.p>
            )}
            {error && <p role="alert" className="mt-3 flex items-center gap-2 text-[12.5px] text-danger"><CircleAlert size={15} />{error}</p>}
          </Card>
        </div>

        <aside className="space-y-5">
          <Card delay={0.08} className="relative overflow-hidden">
            <div className={clsx('pointer-events-none absolute -right-10 -top-12 h-40 w-40 rounded-full', online ? 'bg-[radial-gradient(circle,rgb(31_154_87/0.16),transparent_65%)]' : 'bg-[radial-gradient(circle,rgb(204_138_18/0.16),transparent_65%)]')} />
            <p className="eyebrow">运行状态</p>
            <div className="mt-3 flex items-center gap-3">
              <span className="relative flex h-3 w-3">
                {online && <span className="absolute inset-0 rounded-full bg-success" style={{ animation: 'ping-soft 2.2s ease-out infinite' }} />}
                <span className={clsx('relative h-3 w-3 rounded-full', health ? (online ? 'bg-success' : 'bg-warning') : 'bg-ink-4')} />
              </span>
              <span className="title-font text-[17px] font-semibold text-ink">{health ? (online ? 'AI 能力在线' : '还没有配置模型') : '正在检查…'}</span>
            </div>
            <dl className="mt-4 space-y-2.5 text-[12.5px]">
              <div className="flex items-center justify-between gap-3"><dt className="text-ink-3">当前模型</dt><dd className="truncate font-mono text-ink">{health?.openai_model || settings?.model || '未配置'}</dd></div>
              <div className="flex items-center justify-between gap-3"><dt className="text-ink-3">服务地址</dt><dd className="truncate font-mono text-ink-2">{hostOf(health?.openai_base_url || settings?.base_url || '')}</dd></div>
              <div className="flex items-center justify-between gap-3"><dt className="text-ink-3">配置来源</dt><dd className="text-ink-2">{health?.openai_source === 'page' ? '页面配置' : '环境变量'}</dd></div>
              <div className="flex items-center justify-between gap-3"><dt className="text-ink-3">后端服务</dt><dd className={health?.status === 'ok' ? 'text-success' : 'text-ink-2'}>{health?.status === 'ok' ? '运行中' : health?.status || '检查中'}</dd></div>
            </dl>
          </Card>
          <CookieCard />
          <Card delay={0.12}>
            <h3 className="flex items-center gap-2 text-[14px] font-semibold text-ink"><Waves size={15} className="text-transcript" />转录</h3>
            <p className="mt-2 text-[12.5px] leading-6 text-ink-3">默认使用本机 Faster-Whisper 转录；模型大小和运行设备可在 .env 里调整（可选）。B 站、YouTube 会优先读取平台字幕，没有字幕时再下载音频转录。</p>
          </Card>
          <Card delay={0.16}>
            <h3 className="flex items-center gap-2 text-[14px] font-semibold text-ink"><Database size={15} className="text-map" />数据与隐私</h3>
            <ul className="mt-2 space-y-1.5 text-[12.5px] leading-6 text-ink-3">
              <li className="flex gap-2"><ShieldCheck size={13} className="mt-1 shrink-0 text-success" />资产、任务、知识产物和检索索引保存在你自己的数据库（默认本机 SQLite，可切换 PostgreSQL），上传文件放在受控的 temp 目录。</li>
              <li className="flex gap-2"><ShieldCheck size={13} className="mt-1 shrink-0 text-success" />删除的视频先进入回收站（视频知识库右上角），保留 30 天，可随时恢复或彻底删除。</li>
              <li className="flex gap-2"><ShieldCheck size={13} className="mt-1 shrink-0 text-success" />只有对话、卡片和导图生成时，才会把相关原文片段发给你配置的模型。</li>
            </ul>
          </Card>
          <Card delay={0.2} className="relative overflow-hidden">
            <div className="spectrum-bar absolute inset-x-0 top-0" />
            <Logo size={26} />
            <p className="title-font mt-3 text-[15px] font-semibold text-ink">Video to <span className="text-spectrum">Everything</span></p>
            <p className="mt-1 text-[12px] leading-6 text-ink-3">ViNote 2.0 · 开源的本地视频知识工作台。</p>
            <a href="https://github.com/zrt-ai-lab/ViNote" target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm mt-4"><Github size={14} />GitHub<ExternalLink size={12} /></a>
            <p className="mt-3 flex items-center gap-1.5 text-[11px] text-ink-4"><Sparkles size={11} />按 <span className="kbd">⌘K</span> 随时搜索资产或跳转页面</p>
          </Card>
        </aside>
      </div>
    </div>
  );
}
