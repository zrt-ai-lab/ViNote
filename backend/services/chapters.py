"""Chapter outline for the overview page: the video's own structure, not a guess."""
from datetime import datetime, timezone

TARGET_WINDOWS = 6
MIN_WINDOW_MS = 120_000
MAX_CHAPTERS = 14
TITLE_CHARS = 16


def _clock(ms: int) -> str:
    seconds = int(ms) // 1000
    return f'{seconds // 60}:{seconds % 60:02d}'


def _title(text: str) -> str:
    """First clause of a sentence makes a usable chapter label."""
    clean = ' '.join(str(text or '').split())
    head = clean.split('，')[0].split(',')[0].split('。')[0].strip()
    if len(head) > TITLE_CHARS:
        head = head[:TITLE_CHARS] + '…'
    return head


def from_mindmap(document: dict | None) -> list[dict]:
    """The mind map already groups the video into sections with real timestamps."""
    if not isinstance(document, dict):
        return []
    root = document.get('root')
    branches = root.get('children') if isinstance(root, dict) else None
    if not isinstance(branches, list):
        return []
    chapters = []
    for branch in branches:
        if not isinstance(branch, dict):
            continue
        citations = [item for item in branch.get('citations') or [] if isinstance(item, dict)]
        if not citations:
            continue
        starts = [int(item.get('start_ms') or 0) for item in citations]
        chapters.append({
            'title': str(branch.get('title') or '')[:80],
            'summary': str(branch.get('summary') or '')[:200],
            'start_ms': min(starts), 'end_ms': max(int(item.get('end_ms') or 0) for item in citations),
            'kind': str(branch.get('type') or 'topic'),
        })
        if len(chapters) >= MAX_CHAPTERS:
            break
    chapters.sort(key=lambda item: item['start_ms'])
    return chapters


def from_segments(segments: list[dict]) -> list[dict]:
    """Fallback before a mind map exists: even time windows, labelled by their first sentence."""
    usable = [row for row in segments if str(row.get('edited_text') or row.get('text') or '').strip()]
    if not usable:
        return []
    span_start = int(usable[0]['start_ms'])
    span_end = int(usable[-1]['end_ms'])
    length = max(span_end - span_start, MIN_WINDOW_MS)
    count = max(2, min(MAX_CHAPTERS, TARGET_WINDOWS, int(length // MIN_WINDOW_MS) or 2))
    step = length / count
    chapters: list[dict] = []
    window = 0
    for row in usable:
        start = int(row['start_ms'])
        while start >= span_start + step * (window + 1) and window + 1 < count:
            window += 1
        text = str(row.get('edited_text') or row.get('text') or '')
        if chapters and int(chapters[-1]['window']) == window:
            continue
        chapters.append({'title': _title(text) or f'{_clock(start)} 起', 'summary': '',
                         'start_ms': start, 'end_ms': int(row['end_ms']), 'kind': 'section', 'window': window})
    for chapter in chapters:
        chapter.pop('window', None)
    return chapters[:MAX_CHAPTERS]


def build(segments: list[dict], mindmap: dict | None) -> list[dict]:
    return from_mindmap(mindmap) or from_segments(segments)


def now_stamp() -> str:
    return datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M:%S')
