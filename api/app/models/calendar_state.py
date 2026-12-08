from datetime import datetime, timezone
from sqlalchemy import Column, String, Text, DateTime
from app.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class CalendarCache(Base):
    __tablename__ = "calendar_cache"

    cache_key = Column(String(120), primary_key=True, index=True)
    payload_json = Column(Text, nullable=False)
    fetched_at = Column(DateTime(timezone=True), nullable=False, default=_utcnow)
    expires_at = Column(DateTime(timezone=True), nullable=False)
