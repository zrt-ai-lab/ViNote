import { ListTodo } from 'lucide-react';
import { toggleTray } from '../ui/events';
import { ProgressRing } from '../ui/Spinner';
import { useTrayState } from '../ui/trayState';

/** Header entry for background tasks on pages whose bottom-right corner holds a composer. */
export default function TrayButton() {
  const tray = useTrayState();
  return (
    <button type="button" data-tray-anchor onClick={toggleTray} className="btn btn-ghost btn-sm relative" aria-label="后台任务">
      {tray.active ? <ProgressRing value={tray.progress} size={18} stroke={2.5} /> : <ListTodo size={14} />}
      <span className="hidden sm:inline">{tray.active ? tray.active + ' 个任务进行中' : '后台任务'}</span>
      {tray.attention > 0 && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-danger ring-2 ring-paper" />}
    </button>
  );
}
