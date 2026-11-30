/** SQLite stores naive UTC strings such as 2026-11-23 10:51:54. */
export function parseServerTime(value?: string | null): Date | null {
  if (!value) return null;
  const normalised = /[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : value.replace(' ', 'T') + 'Z';
  const date = new Date(normalised);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatClock(milliseconds: number): string {
  const total = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const seconds = total % 60;
  const ss = String(seconds).padStart(2, '0');
  return hours ? hours + ':' + String(minutes).padStart(2, '0') + ':' + ss : minutes + ':' + ss;
}

export function formatDuration(milliseconds: number): string {
  const minutes = Math.round(milliseconds / 60000);
  if (minutes < 1) return '不到 1 分钟';
  if (minutes < 60) return minutes + ' 分钟';
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours + ' 小时' + (rest ? ' ' + rest + ' 分' : '');
}

export function formatDay(value?: string | null): string {
  const date = parseServerTime(value);
  if (!date) return '';
  const now = new Date();
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((startOf(now) - startOf(date)) / 86400000);
  const time = date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  if (diff === 0) return '今天 ' + time;
  if (diff === 1) return '昨天 ' + time;
  if (diff < 7) return diff + ' 天前';
  if (date.getFullYear() === now.getFullYear()) return (date.getMonth() + 1) + '月' + date.getDate() + '日';
  return date.getFullYear() + '年' + (date.getMonth() + 1) + '月' + date.getDate() + '日';
}

export function dayBucket(value?: string | null): '今天' | '昨天' | '本周' | '更早' {
  const date = parseServerTime(value);
  if (!date) return '更早';
  const now = new Date();
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((startOf(now) - startOf(date)) / 86400000);
  if (diff <= 0) return '今天';
  if (diff === 1) return '昨天';
  if (diff < 7) return '本周';
  return '更早';
}
