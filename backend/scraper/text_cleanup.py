"""Normalize copied timetable text without filling in missing fields."""

import unicodedata

_INVISIBLE = str.maketrans("", "", "\u200b\u2060\ufeff\u00ad")


def clean_text(value: str) -> str:
    text = unicodedata.normalize("NFKC", value or "").translate(_INVISIBLE)
    return " ".join(text.split())
