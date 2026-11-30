"""Spaced repetition for knowledge cards: when a card comes back depends on how it went."""
from datetime import datetime, timedelta, timezone

# Days until the next look, by how the card went. Remembered cards stretch out.
FIRST_REMEMBERED_DAYS = 7
MAX_INTERVAL_DAYS = 60


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _stamp(moment: datetime) -> str:
    """Same text format the database writes with datetime('now')."""
    return moment.strftime('%Y-%m-%d %H:%M:%S')


def schedule(state: str, streak: int = 0, *, now: datetime | None = None) -> tuple[str, int]:
    """Return (next_review_at, new_streak) for a review outcome."""
    moment = now or _now()
    if state == 'forgotten':
        return _stamp(moment + timedelta(days=1)), 0
    if state == 'unsure':
        return _stamp(moment + timedelta(days=3)), 0
    days = min(MAX_INTERVAL_DAYS, FIRST_REMEMBERED_DAYS * (2 ** min(max(streak, 0), 4)))
    return _stamp(moment + timedelta(days=days)), max(streak, 0) + 1


def describe(next_review_at: str | None, state: str = 'new') -> str:
    """Short human wording for a card's schedule."""
    if not next_review_at:
        return '还没复习过' if state == 'new' else '待复习'
    try:
        stamp = datetime.strptime(next_review_at[:19], '%Y-%m-%d %H:%M:%S').replace(tzinfo=timezone.utc)
    except ValueError:
        return '待复习'
    days = (stamp - _now()).total_seconds() / 86400
    if days <= 0:
        return '今天该复习'
    if days < 1:
        return '明天再看'
    return f'{round(days)} 天后再看'
