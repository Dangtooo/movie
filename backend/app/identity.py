"""Conservative cross-catalog matching. IDs include TV season, not just series ID."""
import re
import unicodedata
from collections import defaultdict


def fold(value):
    text = unicodedata.normalize("NFKD", str(value or "").casefold().replace("đ", "d"))
    return " ".join(re.sub(r"[^\w]+", " ", "".join(c for c in text if not unicodedata.combining(c))).split())


def normalize_title(value):
    """Noise-free title; season remains a separate identity field, never guessed here."""
    text = str(value or "")
    text = re.sub(r"\([^)]*\)|\[[^]]*\]|\{[^}]*\}", " ", text)
    text = fold(text)
    text = re.sub(r"\b(?:vietsub|thuyet minh|long tieng|full hd|ultra hd|bluray|web dl|webrip|hd|fhd|uhd|sd|4k|8k|720p|1080p|2160p)\b", " ", text)
    text = re.sub(r"\b(?:phan|season|ss|mua)\s*\d+\b", " ", text)
    return " ".join(text.split())


def title_keys(movie):
    return list(dict.fromkeys(t for t in (normalize_title(x) for x in
        [movie.name, movie.origin_name, *movie.origin_name.split("/")]) if t))


def sequel(movie):
    # Do not silently merge movie chapters whose season is correctly NULL.
    if kind(movie) != "movie":
        return None
    match = re.search(r"\b(?:phan|part|chapter)\s*(\d+|[ivxlcdm]+)\b", fold(movie.name+" "+movie.origin_name))
    if not match:return 1
    if match[1].isdigit():return int(match[1])
    roman={"i":1,"v":5,"x":10,"l":50,"c":100,"d":500,"m":1000}
    values=[roman[c] for c in match[1]]
    return sum(-v if i+1<len(values) and v<values[i+1] else v for i,v in enumerate(values))


def normalized_identity(movie):
    return dict(kind=kind(movie), tmdb_type=kind(movie), tmdb_id=movie.tmdb_id,
        imdb_id=movie.imdb_id if re.fullmatch(r"tt\d+", movie.imdb_id) else "",
        season=season(movie), year=movie.year, norm_slug=fold(movie.slug),
        norm_title=normalize_title(movie.name), norm_origin_title=normalize_title(movie.origin_name),
        sequel=sequel(movie))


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
        for title in title_keys(movie):
            result.append(("title", title, movie.year, part))
    return result


def compatible(first, second):
    if kind(first) and kind(second) and kind(first) != kind(second):
        return False
    if first.tmdb_id and second.tmdb_id and first.tmdb_id != second.tmdb_id:
        return False
    if first.imdb_id and second.imdb_id and first.imdb_id != second.imdb_id:
        return False
    strong = bool(first.tmdb_id and first.tmdb_id == second.tmdb_id) or bool(
        first.imdb_id and first.imdb_id == second.imdb_id)
    if not strong and kind(first) == kind(second) == "movie" and sequel(first) != sequel(second):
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
                if compatible(candidate, movie):
                    return candidate
        return None
