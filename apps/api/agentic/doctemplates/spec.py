"""What a template is: its kind id, group, theme, the fields the model gives (with which
are required) and the builder that turns them into a Doc."""

from collections.abc import Callable
from dataclasses import dataclass, field

from . import model as M
from .common import Ctx

# Field types the catalogue shows the model (short, so the catalogue stays cheap):
#   text, date (YYYY-MM-DD), list (strings), party ({name,title,org,address,attention} or
#   text lines), items ([{description,qty,unit,unit_price}]), rows (objects, see hint),
#   sections ([{heading, body}] body in markdown), number, bool, object
TYPES = ("text", "date", "list", "party", "items", "rows", "sections", "number", "bool", "object")


@dataclass(frozen=True)
class F:
    key: str
    type: str = "text"
    required: bool = False
    hint: str = ""


@dataclass(frozen=True)
class Kind:
    id: str
    group: str  # letters | hr | commerce | office | tender
    title_en: str
    title_ms: str
    use: str  # when to use it (one line)
    theme: str  # corporate | classic | formal
    folder: str  # provenance.KIND_FOLDERS key
    prefix: str  # document number prefix ("" = no running number)
    fields: tuple[F, ...]
    build: Callable[[Ctx], M.Doc]
    locked: bool = False  # tender submissions: always formal, whatever the model asks
    sections: str = ""  # the layout, in a few words (the catalogue shows it)
    example: dict = field(default_factory=dict)

    def title(self, lang: str) -> str:
        return self.title_ms if lang == "ms" else self.title_en

    def required(self) -> list[str]:
        return [f.key for f in self.fields if f.required]
