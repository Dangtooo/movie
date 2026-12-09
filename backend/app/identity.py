"""Conservative cross-catalog matching. IDs include TV season, not just series ID."""
import re
import unicodedata
from collections import defaultdict


def fold(value):
    text = unicodedata.normalize("NFKD", str(value or "").casefold().replace("đ", "d"))
    return " ".join(re.sub(r"[^\w]+", " ", "".join(c for c in text if not unicodedata.combining(c))).split())


def slugify(value):
    return fold(value).replace(" ", "-")


def kind(movie):
    if movie.tmdb_type in ("tv", "movie"):
        return movie.tmdb_type
    return {"series": "tv", "tvshows": "tv", "single": "movie"}.get(movie.type, "")


def season(movie):
    # Movie sequels have their own IDs; "Phần 2" is not a TV season for a movie.
    if kind(movie) == "movie":
        return None
    if movie.tmdb_season is not None:
        return movie.tmdb_season
    match = re.search(r"(?:phan|season|ss|mua)\s*(\d+)", fold(movie.name + " " + movie.origin_name))
    return int(match[1]) if match else 1 if kind(movie) == "tv" else None


def keys(movie):
    result = []
    part = season(movie)
    if movie.tmdb_id and kind(movie):
        result.append(("tmdb", kind(movie), movie.tmdb_id, part))
    if re.fullmatch(r"tt\d+", movie.imdb_id):
        result.append(("imdb", movie.imdb_id, part))
    if movie.year:
        result.append(("slug", fold(movie.slug), movie.year, part))
        for title in [movie.name, movie.origin_name, *movie.origin_name.split("/")]:
            if fold(title):
                result.append(("title", fold(title), movie.year, part))
    return result


def compatible(first, second):
    if kind(first) and kind(second) and kind(first) != kind(second):
        return False
    if first.tmdb_id and second.tmdb_id and first.tmdb_id != second.tmdb_id:
        return False
    if first.imdb_id and second.imdb_id and first.imdb_id != second.imdb_id:
        return False
    return season(first) == season(second)


class MovieMatcher:
    def __init__(self):
        self.index = defaultdict(list)

    def add(self, movie):
        for key in keys(movie):
            self.index[key].append(movie)

    def find(self, movie, ignore_slug=None):
        for key in keys(movie):
            for candidate in self.index.get(key, []):
                if ignore_slug and candidate.slug == ignore_slug:
                    continue
                if key[0] == "tmdb" or compatible(candidate, movie):
                    return candidate
        return None
