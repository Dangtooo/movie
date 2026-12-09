from pydantic import BaseModel, Field, ConfigDict


class Tag(BaseModel):
    name: str
    slug: str


class MovieCard(BaseModel):
    source_id: str | None = None
    slug: str
    name: str
    origin_name: str = ""
    poster_url: str = ""
    thumb_url: str = ""
    year: int | None = None
    quality: str = ""
    episode_current: str = ""
    lang: str = ""
    type: str = ""
    category: list[Tag] = []
    country: list[Tag] = []
    time: str = ""
    trailer_url: str = ""
    rating: float | None = None
    rating_source: str = ""
    age_rating: str = ""
    tmdb_id: str = ""
    tmdb_type: str = ""
    tmdb_season: int | None = None
    imdb_id: str = ""
    modified_at: str = ""
    rank: int | None = None


class Backdrop(BaseModel):
    url: str
    srcset: str
    width: int
    height: int


class MovieArtwork(BaseModel):
    backdrops: list[Backdrop] = []


class Pagination(BaseModel):
    currentPage: int = 1
    totalPages: int | None = None
    totalItems: int | None = None
    totalItemsPerPage: int | None = None


class MovieList(BaseModel):
    items: list[MovieCard]
    pagination: Pagination


class Episode(BaseModel):
    slug: str
    name: str
    link_m3u8: str = ""
    link_embed: str = ""


class Server(BaseModel):
    id: str
    server_name: str
    server_data: list[Episode]


class MovieDetail(MovieCard):
    status: str = ""
    content: str = ""
    actor: list[str] = []
    director: list[str] = []
    episode_total: str = ""
    episodes: list[Server] = []


class ProgressInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    server: str = Field(min_length=1, max_length=300)
    episode_slug: str = Field(min_length=1, max_length=300)
    event_version: int | None = Field(default=None, ge=0, le=9007199254740991)
    # null means iframe opened: do not invent/overwrite measured playback time.
    position: float | None = Field(default=None, ge=0, le=604800, allow_inf_nan=False)
    duration: float | None = Field(default=None, ge=0, le=604800, allow_inf_nan=False)
