import { Play } from 'lucide-react';
import { useMemo } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { seekTo } from './AssetPlayer.model';

interface Props {
  content: string;
  className?: string;
  /** Citation label (such as "S7") to start time in milliseconds; markers like [S7] become seek chips. */
  citations?: Record<string, number>;
  /** Handle a citation chip yourself (cross-video answers open another asset). */
  onCite?: (label: string) => void;
  /** Chip text for a label; defaults to the start time. */
  citeText?: (label: string) => string;
}

function clock(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const rest = String(seconds % 60).padStart(2, '0');
  return hours ? hours + ':' + String(minutes).padStart(2, '0') + ':' + rest : minutes + ':' + rest;
}

const table: Components['table'] = ({ children }) => <div className="no-scrollbar my-3 overflow-x-auto"><table>{children}</table></div>;

export default function MarkdownRenderer({ content, className = '', citations, onCite, citeText }: Props) {
  const source = useMemo(() => {
    if (!citations || !Object.keys(citations).length) return content;
    return content.replace(/\[(S\d+)\]/g, (match, label: string) => (label in citations ? '[' + label + '](#cite-' + label + ')' : match));
  }, [content, citations]);

  const components = useMemo<Components>(() => ({
    table,
    a: ({ href, children }) => {
      const label = href?.startsWith('#cite-') ? href.slice(6) : null;
      if (label && citations && label in citations) {
        const start = citations[label];
        return (
          <button type="button" onClick={() => (onCite ? onCite(label) : seekTo(start))} title={onCite ? '打开来源 ' + label : '跳到原文 ' + clock(start)} className="mx-0.5 inline-flex translate-y-[-1px] items-center gap-0.5 rounded-full bg-[color-mix(in_oklab,var(--color-chat)_10%,var(--color-card))] px-1.5 py-px align-middle font-mono text-[10.5px] font-semibold text-chat ring-1 ring-[color-mix(in_oklab,var(--color-chat)_18%,transparent)] transition hover:ring-[color-mix(in_oklab,var(--color-chat)_45%,transparent)]">
            <Play size={8} fill="currentColor" />{citeText ? citeText(label) : clock(start)}
          </button>
        );
      }
      return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
    },
  }), [citations, onCite, citeText]);

  return (
    <div className={'markdown-body ' + className}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{source}</ReactMarkdown>
    </div>
  );
}
