"""P212c: a chat carries the tools this request needs, not all of them.

Fitri (22 Dec 2026): "fix the AI response, AI harness knowledge and skills ... able to utilize
the skills and use them well". On live every chat message carried about 75 tool descriptions
(56,000 characters, three quarters of the whole request) while people used about 20 of them:

- the good model on the group's own server needs about a second for each 1,200 tokens it reads
  first, so it never started within the 12 seconds a person is kept waiting, and Azure's
  tokens-a-minute limit was met: a small model answered nearly every chat;
- 75 choices make any model pick worse (who_handles was there and was not used).

So a chat starts with the everyday tools (CORE, always in the same order, so the server can
keep them read) and the groups this request, its skill or the conversation so far needs. The
others are one call away: `open_tools` names every group and opens one for the rest of the
message. Nothing is taken away: a tool that is not shown still runs when the agent calls it,
under the same policy as always (policy.evaluate).

A tool in neither list is always shown. An agent with few tools gets its whole list.

P217: a task's steps are the same (`for_task`). Every step of a task sent all of them, about
20,000-28,000 tokens each time (32 seconds a step on the group's own server, half of it only
reading the tools). The list for a step follows from the task itself: its request, the skill
that came with it, the tools it used and the groups it opened, in the order it did, so the list
only grows at its end and what the server has read stays read.
"""

import json
import re
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Any

from . import deliverable

OPEN = "open_tools"
FEW = 30  # an agent with no more tools than this is shown all of them

CORE = (
    "search_library",
    "find_relevant_files",
    "read_file",
    "list_files",
    "find_sop",
    "who_handles",
    "prima_guide",
    "use_skill",
    "prima_find",
    "prima_read",
    "prima_record",
    "web_search",
    "web_fetch",
    "recall",
    "remember",
    "calc",
    "time_now",
    "team_directory",
    "update_plan",
    "expand_result",
    "create_task",
    "delegate",  # only a manager has it, and handing out work is what a manager is there for
)


# Of no use in a chat: the person is right there, and there is no task to report on.
TASK_ONLY = frozenset({"ask_human", "report_progress"})


@dataclass(frozen=True)
class Group:
    about: str  # what it is for, as the agent reads it
    tools: tuple[str, ...]
    words: re.Pattern[str]


def _re(words: str) -> re.Pattern[str]:
    return re.compile(rf"\b(?:{words})\b", re.IGNORECASE)


# English and Malay, with the usual spellings. Better one group too many than one too few.
GROUPS: dict[str, Group] = {
    "documents": Group(
        "write a letter, memo, checklist, minutes, form or other document as Word or PDF",
        (
            "make_document",
            "document_kinds",
            "draft_document",
            "revise_document",
            "export_document",
            "check_document",
            "list_templates",
            "company_kit",
            "pack_status",
            "pack_attach",
            "meeting_minutes",
        ),
        _re(
            r"letters?|memos?|documents?|docx?|word|pdf|check\s*lists?|templates?|minutes|"
            r"proposals?|quotations?|notices?|circulars?|certificates?|agreements?|contracts?|"
            r"polic(?:y|ies)|sops?|procedures?|manuals?|guides?|drafts?|draft(?:ed|ing)|"
            r"write(?:\s+up)?|prepare|letterhead|warning|offer|tenders?|"
            r"surat|dokumen|draf|senarai\s+semak|templat|minit|cadangan|sebut\s*harga|notis|"
            r"pekeliling|sijil|perjanjian|kontrak|polisi|prosedur|panduan|tulis(?:kan)?|"
            r"karang(?:kan)?|sediakan|buat(?:kan)?|tawaran|amaran"
        ),
    ),
    "files": Group(
        "edit, convert, merge, split, shrink or make Word, Excel, PDF and PowerPoint files; "
        "look at a picture",
        (
            "make_spreadsheet",
            "convert_file",
            "docx_edit",
            "xlsx_edit",
            "pdf_edit",
            "pptx_edit",
            "compress_file",
            "compile_documents",
            "rename_file",
            "view_image",
            "run_python",
        ),
        _re(
            r"excel|xlsx?|csv|spread\s*sheets?|work\s*books?|sheets?|columns?|rows?|docx|pptx?|"
            r"power\s*point|slides?|pdfs?|convert(?:ed|ing)?|merge|split|combine|compress|"
            r"shrink|rotate|extract|edit|update|change|replace|fill\s+in|scan(?:ned)?|"
            r"photos?|pictures?|images?|screenshots?|attached|attachments?|uploaded|this\s+file|"
            r"signatures?|signed|stamp(?:ed|s)?|hand\s*writ(?:ten|ing)|tandatangan|"
            r"ditandatangani|cop\s+(?:rasmi|syarikat|jabatan)|tulisan\s+tangan|"
            r"hamparan|lajur|baris|slaid|tukar(?:kan)?|ubah(?:kan)?|gabung(?:kan)?|"
            r"cantum(?:kan)?|pisah(?:kan)?|asingkan|mampat(?:kan)?|kecilkan|kemas\s*kini|"
            r"betulkan|gambar|imej|lampiran|dilampirkan|fail\s+ini|namakan\s+semula"
        ),
    ),
    "reports": Group(
        "make a report or a dashboard as a designed PDF, Word or Excel file",
        ("make_report", "make_dashboard_report", "publish_report", "make_spreadsheet"),
        _re(
            r"reports?|reporting|dashboards?|summar(?:y|ies)|summari[sz]e|analy[sz]e|analysis|"
            r"statistics?|kpis?|trends?|figures|charts?|graphs?|breakdown|at\s+a\s+glance|"
            r"laporan|papan\s+pemuka|ringkasan|ringkaskan|rumusan|analisis|analisa|statistik|"
            r"carta|graf|prestasi"
        ),
    ),
    "attendance": Group(
        "attendance summaries and reports for a site, zone or period",
        ("prima_attendance_summary", "guard_attendance_report"),
        _re(
            r"attendances?|absen(?:t|ce|ces|tees?)|late(?:ness)?|clock(?:ed|ing)?|punch(?:es)?|"
            r"guards?|rosters?|shifts?|kehadiran|tidak\s+hadir|lewat|lambat|pengawal|syif|"
            r"jadual\s+tugas|masuk\s+kerja"
        ),
    ),
    "money": Group(
        "money maths and forecasts: loans, interest, tax, margins, cash flow",
        ("finance_calc", "forecast"),
        _re(
            r"loans?|interest|instal?ments?|depreciation|margins?|mark\s*ups?|cash\s*flows?|"
            r"profits?|loss(?:es)?|break\s*even|npv|irr|roi|tax(?:es)?|sst|epf|socso|pcb|"
            r"budgets?|forecasts?|projections?|payroll|overtime|discounts?|"
            r"pinjaman|faedah|ansuran|susut\s*nilai|untung|rugi|aliran\s+tunai|cukai|kwsp|"
            r"perkeso|bajet|ramalan|unjuran|gaji|diskaun|ot"
        ),
    ),
    "folders": Group(
        "the Library's folders: list, create, move, tag, rename and tidy files; the company's "
        "own documents",
        (
            "list_folders",
            "list_folder_tree",
            "create_folder",
            "move_files",
            "tag_files",
            "rename_file",
            "file_document",
            "suggest_organization",
            "apply_organization",
            "search_documents",
            "company_documents",
        ),
        _re(
            r"folders?|organi[sz]e|tidy|sort\s+(?:my|the|these|out)|move|tag|rename|file\s+(?:it|"
            r"this|them|these)|library|registration|licen[cs]es?|ssm|certificates?|"
            r"susun(?:kan)?|pindah(?:kan)?|kemas(?:kan)?|namakan|perpustakaan|"
            r"lesen|sijil|pendaftaran"
        ),
    ),
    "forms": Group(
        "read a form's fields and fill it in",
        ("describe_form", "fill_form"),
        _re(r"forms?|fill|borang|isi(?:kan)?"),
    ),
    "design": Group(
        "posters, flyers, banners, cards and pictures",
        ("design_poster", "design_templates", "design_revise", "generate_image"),
        _re(
            r"posters?|flyers?|brochures?|banners?|leaflets?|infographics?|logos?|designs?|"
            r"graphics?|illustrations?|(?:greeting|business|name|invitation)\s+cards?|"
            r"pictures?|images?|artwork|draw|"
            r"risalah|sepanduk|infografik|reka(?:\s*bentuk)?|rekaan|kad|lukis(?:kan)?|"
            r"gambar|imej"
        ),
    ),
    "mail": Group(
        "the person's email: read, search and draft replies (they send it themselves)",
        (
            "outlook_inbox",
            "outlook_search",
            "outlook_read",
            "outlook_draft_reply",
            "outlook_draft",
            "outlook_draft_forward",
            "outlook_save_attachment",
            "email_search",
            "email_read",
            "email_draft",
            "email_draft_reply",
        ),
        _re(
            r"e-?mails?|mails?|mail\s*box|inbox|outlook|reply|replies|forward|unread|"
            r"[\w.+-]+@[\w-]+\.[\w.-]+|send\s+(?:it|this|that|them)\s+to|"
            r"e-?mel|peti\s+masuk|balas(?:kan)?|jawab\s+emel"
        ),
    ),
    "calendar": Group(
        "the person's calendar: agenda, free times, propose a meeting",
        (
            "outlook_calendar_agenda",
            "outlook_free_slots",
            "outlook_propose_event",
            "outlook_propose_update",
            "outlook_propose_cancel",
            "calendar_agenda",
            "calendar_free_slots",
            "calendar_create_event",
            "calendar_update_event",
            "calendar_cancel_event",
            "meeting_minutes",
        ),
        _re(
            r"calendars?|meetings?|appointments?|agenda|free\s+(?:slots?|times?)|invites?|"
            r"re-?schedule|book|tomorrow|this\s+week|next\s+week|"
            r"kalendar|mesyuarat|temu\s*janji|esok|minggu\s+(?:ini|depan)|jemputan"
        ),
    ),
    "teams": Group(
        "the person's Microsoft Teams chats and channels",
        (
            "teams_chats",
            "teams_read_chat",
            "teams_send",
            "teams_channels",
            "teams_read_channel",
        ),
        _re(
            r"(?:ms|microsoft|on|in|via|through|dalam|di)\s+teams|teams\s+(?:chat|message|"
            r"channel|group)s?|channels?|chats?"
        ),
    ),
    "microsoft": Group(
        "search Microsoft 365 (SharePoint, OneDrive) and the person's approvals there",
        ("m365_search", "m365_approvals", "m365_approval", "m365_approval_answer"),
        _re(
            r"m365|microsoft\s*365|share\s*point|one\s*drive|approvals?|approve|copilot|"
            r"kelulusan|luluskan"
        ),
    ),
    "schedule": Group(
        "repeat work on a schedule, remind, and notify a person",
        ("schedule_task", "list_my_schedules", "cancel_schedule", "notify_person"),
        _re(
            r"schedules?|remind(?:ers?)?|(?:every|each)\s+(?:day|week|month|morning|evening|"
            r"hour|\w+day)|daily|weekly|monthly|automatically|notify|inform|alert|"
            r"tell\s+(?!me\b|us\b)\w+|let\s+(?!me\b|us\b)\w+\s+know|"
            r"jadual(?:kan)?|ingatkan|peringatan|harian|mingguan|bulanan|maklumkan|"
            r"setiap\s+(?:hari|minggu|bulan|pagi|petang|malam|isnin|selasa|rabu|khamis|jumaat|"
            r"sabtu|ahad)|"
            r"beritahu|automatik"
        ),
    ),
    "research": Group(
        "deep research from many sources, with a published write-up",
        ("research_gather", "publish_research"),
        _re(
            r"research|study|compare|comparison|competitors?|market|benchmark|in\s+depth|"
            r"kajian|kaji|selidik|banding(?:kan)?|perbandingan|pesaing|pasaran"
        ),
    ),
    "website": Group(
        "work a website like a person: open pages, sign in, fill and submit web forms",
        (
            "browser_open",
            "browser_snapshot",
            "browser_find",
            "browser_wait",
            "browser_click",
            "browser_type",
            "browser_fill",
            "browser_steps",
            "browser_select",
            "browser_check",
            "browser_scroll",
            "browser_back",
            "browser_read",
            "browser_login",
            "browser_submit",
            "browser_upload",
            "browser_save_page",
            "browser_close",
        ),
        _re(
            r"browsers?|web\s*sites?|web\s*pages?|portals?|log\s*in(?:to)?|sign\s*in|on\s*line|"
            r"e-?perolehan|https?://\S+|www\.\S+|"
            r"(?<![@\w.-])[\w-]+(?:\.[\w-]+)*\.(?:gov\.my|com\.my|com|my|org)|"
            r"laman\s+web|log\s+masuk|dalam\s+talian|submit|hantar\s+borang"
        ),
    ),
    "computer": Group(
        "files on the person's own computer",
        (
            "pc_find_files",
            "pc_list_folder",
            "pc_read_file",
            "pc_save_to_workspace",
            "pc_save_to_pc",
        ),
        _re(
            r"my\s+(?:computer|pc|laptop|desktop|downloads?|drive)|on\s+(?:my|the)\s+desktop|"
            r"downloads\s+folder|[a-z]:\\\S*|komputer\s+saya|laptop\s+saya|pc\s+saya"
        ),
    ),
    "notes": Group(
        "the office's shared pages, and what this AI keeps about its work and skills",
        ("read_page", "write_page", "memory", "propose_skill"),
        _re(
            r"wiki|pages?|notes?|knowledge|remember|forget|memory|lessons?|skills?|"
            r"nota|ingat|lupa(?:kan)?|pengetahuan|kemahiran"
        ),
    ),
    "team": Group(
        "how the team is doing, and work for other AI staff",
        (
            "team_performance",
            "company_pulse",
            "slacking_report",
            "message_agent",
            "who_should_do",
            "draft_blueprint",
            "notify_person",
        ),
        _re(
            r"team|performance|performing|slack(?:ing|ers?)?|pulse|productiv\w+|work\s*load|"
            r"staff|employees?|people|colleagues?|agents?|delegate|assign|hire|"
            r"pasukan|prestasi|pekerja|kakitangan|staf|malas|produktif|beban\s+kerja|tugaskan"
        ),
    ),
}

_HOME: dict[str, tuple[str, ...]] = {}
for _k, _g in GROUPS.items():
    for _t in _g.tools:
        _HOME[_t] = (*_HOME.get(_t, ()), _k)
_CORE = frozenset(CORE)
_NAME = re.compile(r"\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b")
# The form a result is asked in (deliverable.wanted) -> the groups that make it.
FORMS = {
    "xlsx": ("files",),
    "csv": ("files",),
    "docx": ("documents",),
    "pdf": ("documents",),
    "pptx": ("files", "reports"),
    "image": ("design",),
}


def name_of(schema: dict[str, Any]) -> str:
    return str((schema.get("function") or {}).get("name") or "")


# P217: "who do they report to", "mereka report kepada siapa": about people, not about a report
# (it brought the monthly management report's steps, the report tools and the finance tools).
_LINE = re.compile(
    r"\b(?:who|siapa|they|he|she|i|we|mereka|dia|dorang|saya|kami)\s+(?:\w+\s+){0,1}?"
    r"reports?\s+(?:directly\s+|terus\s+)?(?:to|kepada)\b"
    r"|\breports?\s+(?:directly\s+|terus\s+)?(?:to|kepada)(?=\s+(?:who|whom|siapa)\b|\s*(?:[?.,]|$))"
    r"|\breporting\s+lines?\b",
    re.IGNORECASE,
)


def about(text: str) -> str:
    """A request's words without the ones that would be taken for something else."""
    return _LINE.sub("supervisor", text or "")


def groups_for(text: str) -> list[str]:
    """The groups a request's own words ask for."""
    text = about((text or "")[:4000])
    return [k for k, g in GROUPS.items() if g.words.search(text)]


@dataclass
class Kit:
    """One chat message's tools: what is shown now, and what can still be opened."""

    all: list[dict[str, Any]]
    opened: list[str] = field(default_factory=list)
    narrow: bool = True
    task: bool = False  # P217: a task may ask its person and report on the way

    def __post_init__(self) -> None:
        self._by = {name_of(t): t for t in self.all}
        self.narrow = self.narrow and len(self.all) > FEW
        self._have = {
            k: [t for t in g.tools if t in self._by and t not in _CORE] for k, g in GROUPS.items()
        }

    def shown(self) -> list[dict[str, Any]]:
        """The list to send: the everyday tools, open_tools, then the groups as they opened."""
        if not self.narrow:
            return list(self.all)
        names = [n for n in CORE if n in self._by]
        out_of_place = _CORE if self.task else _CORE | TASK_ONLY
        names += [n for n in self._by if n not in out_of_place and n not in _HOME]
        out = [self._by[n] for n in names]
        if any(self._have.values()):
            out.append(self._opener())
        seen = set(names)
        for k in self.opened:
            for n in self._have[k]:
                if n not in seen:
                    seen.add(n)
                    out.append(self._by[n])
        return out

    def _opener(self) -> dict[str, Any]:
        # The same words whatever is open: a changed description would be read again.
        lines = [f"- {k}: {GROUPS[k].about}" for k, have in self._have.items() if have]
        return {
            "type": "function",
            "function": {
                "name": OPEN,
                "description": (
                    "Your other tools, in groups. The ones this request seems to need are already "
                    "in your list; open another group here before saying you cannot do something. "
                    "Its tools are then in your list.\n" + "\n".join(lines)
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "groups": {
                            "type": "array",
                            "items": {
                                "type": "string",
                                "enum": [k for k, have in self._have.items() if have],
                            },
                        }
                    },
                    "required": ["groups"],
                },
            },
        }

    def add(self, *groups: str) -> list[str]:
        """Open these groups; the ones that were not open yet."""
        new = [
            k
            for k in dict.fromkeys(groups)
            if self.narrow and self._have.get(k) and k not in self.opened
        ]
        self.opened += new
        return new

    def add_for(self, names: Iterable[str]) -> list[str]:
        """Open the groups of these tools (a tool in two groups: only when neither is open)."""
        new: list[str] = []
        for n in names:
            homes = _HOME.get(n, ())
            if homes and n in self._by and not set(homes) & set(self.opened):
                new += self.add(homes[0])
        return new

    def named_in(self, text: str) -> list[str]:
        """Open the groups of the tools a skill, a procedure or a note names."""
        return self.add_for(dict.fromkeys(_NAME.findall(text or "")))

    def open(self, args: dict[str, Any]) -> str:
        """The answer to an open_tools call."""
        raw = args.get("groups") or args.get("group") or []
        asked = [str(x).strip().lower() for x in ([raw] if isinstance(raw, str) else raw)]
        self.add(*asked)
        # A tool's own name, or a group it does not have.
        self.add_for(asked)
        lines = []
        for k in asked:
            have = self._have.get(k)
            if have:
                lines.append(f"{k}: {', '.join(have)}")
            elif k in self._by:
                lines.append(f"{k}: ready")
            else:
                lines.append(f"{k}: you have no such tools here")
        if not lines:
            return "Error: say which groups, e.g. ['documents']. You have: " + ", ".join(
                k for k, have in self._have.items() if have
            )
        return "In your list now. " + "; ".join(lines)


# P218: asked for no file: without these the text is written in the answer. Changing or
# converting a file somebody gave stays.
MAKERS = frozenset(
    "make_document draft_document export_document make_report make_dashboard_report "
    "make_spreadsheet".split()
)


def _for(offered: list[dict[str, Any]], text: str) -> list[dict[str, Any]]:
    if not deliverable.no_file(text):
        return offered
    return [t for t in offered if name_of(t) not in MAKERS]


def kit(
    offered: list[dict[str, Any]],
    text: str,
    *,
    attached: bool = False,
    forms: Iterable[str] = (),
    used: Iterable[str] = (),
    notes: str = "",
) -> Kit:
    """The tools for one chat message. `text`: the request (with the message before it when it
    is a short follow-up); `forms`: deliverable.wanted; `used`: the tools this conversation used
    lately; `notes`: the skill and the hints that come with the request."""
    k = Kit(_for(offered, text))
    k.add(*groups_for(text))
    if attached:
        k.add("files")
    for f in forms:
        k.add(*FORMS.get(f, ()))
    k.add_for(used)
    k.named_in(notes)
    return k


FILES_NOTE = "Files attached to this task"  # runtime._attached_files_note


def for_task(
    offered: list[dict[str, Any]],
    text: str,
    history: Iterable[Any] = (),
    forms: Iterable[str] = (),
    trade: Iterable[str] = (),
) -> Kit:
    """P217: the tools for the next step of a task. `text`: its title and brief; `history`: its
    messages so far (the first one carries the skill, the lessons and the files that came with
    it); `trade`: the tools this agent was made for (a web operator's browser). Worked out again
    at each step from what is stored, so a step that starts on another worker has the same
    list."""
    k = Kit(_for(offered, text), task=True)
    if not k.narrow:
        return k
    k.add_for(trade)
    k.add(*groups_for(text))
    for f in forms:
        k.add(*FORMS.get(f, ()))
    first = True
    for m in history:
        if m.role == "user" and first:
            first = False
            if FILES_NOTE in (m.content or ""):
                k.add("files")
            k.named_in(m.content or "")
        elif m.role == "tool" and m.name in ("use_skill", "find_sop"):
            k.named_in(m.content or "")  # the tools its steps name
        for call in m.tool_calls or [] if m.role == "assistant" else []:
            fn = call.get("function") or {}
            name = str(fn.get("name") or "")
            if name == OPEN:
                k.open(_args(fn.get("arguments")))
            else:
                k.add_for([name])
    return k


def _args(raw: Any) -> dict[str, Any]:
    if isinstance(raw, dict):
        return raw
    try:
        got = json.loads(raw or "{}")
    except (TypeError, ValueError):
        return {}
    return got if isinstance(got, dict) else {}
