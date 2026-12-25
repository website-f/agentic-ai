"""P217: "done" needs an action behind it.

A model, a small one above all, can write "your leave has been recorded in Prima" without having
done anything. Live, 25 Dec 2026: no tool had run, the person was told it was done, and the
memory kept it as a fact. There is no model call here:

- the request is read for something to be DONE, not only told (asked);
- the answer is read for the words that it was done (claim), in English and Malay;
- the tools that really ran are looked at for one that can have done it (missing).

The first time the agent is sent back (nudge). If it says so again, a job about Prima fails and any
other answer starts with a plain warning (not_done), so nobody counts on what is not there.
"""

import re
from collections.abc import Iterable
from dataclasses import dataclass

# ---------------------------------------------------------------- the request

_DO = (
    r"record|submit|apply|file|lodge|log|key[\s-]?in|enter|register|book|schedule|approve|reject|"
    r"refuse|cancel|assign|update|change|correct|add|close|delete|remove|confirm|request|"
    r"rekod(?:kan)?|mohon(?:kan)?|daftar(?:kan)?|masukkan|isikan|tempah(?:kan)?|jadualkan|"
    r"lulus(?:kan)?|tolak|batal(?:kan)?|kemas\s?kini(?:kan)?|tukar(?:kan)?|ubah|betulkan|tetapkan|"
    r"tambah(?:kan)?|tutup|padam(?:kan)?|sahkan|catat(?:kan)?|raise|declare|reserve|adu(?:kan)?|"
    # "Report it for repair", not "report this month's sales"; "make a claim", not "make a list".
    r"report(?=\s+(?:it|this|that|them)\s*(?:[.,!?\n]|$|\b(?:in|into|to|through|for|please|now)\b)|"
    r"(?!\s+(?:on|how|(?:the\s+)?(?:number|total|count|status|attendance|list|figures|results?|"
    r"summary))\b)[^.!?\n]{0,80}?\b(?:(?:in|into|to|through)\s+(?:prima|the\s+system|hr|it|admin)|"
    r"for\s+(?:repair|maintenance))\b)|"
    r"lapor(?:kan)?(?=\s+(?:ini|perkara|kerosakan)\b|[^.!?\n]{0,80}?\b(?:dalam|di|ke|kepada|untuk)\s+"
    r"(?:prima|sistem|hr|it|admin|pembaikan|dibaiki)\b)|"
    r"(?:make|put\s+in)\s+(?:an?|my|the|this)\s+(?:[\w-]+\s+){0,2}(?:request|claim|booking|"
    r"application|reservation|complaint)|buat\s+(?:[\w-]+\s+)?(?:aduan|permohonan|tuntutan|tempahan)"
)
_SEND = (  # not "send me": the answer itself reaches the person
    r"(?:send|e-?mail|forward)(?!\s+(?:me|us)\b)|post|notify|inform|remind|"
    r"(?:hantar|e-?mel)(?:kan)?(?!\s+(?:(?:kepada|pada|ke)\s+)?saya\b)|maklum(?:kan)?|ingatkan"
)
# An order stands at the start of a line or sentence, or after "please", "and", "tolong"...
_LEAD = (
    r"(?:^|[.!?:;\n]\s*|\b(?:please|pls|plz|kindly|(?:can|could)\s+you|help(?:\s+me)?|"
    r"(?:want|need|like)(?:\s+you)?\s+to|and|then|tolong|sila|boleh|bantu|nak|mahu|perlu|dan|"
    r"lalu|kemudian)\s+)(?:(?:to|also|just|me|saya|minta|juga|terus)\s+){0,2}"
)
_ASK_DO = re.compile(rf"{_LEAD}(?:{_DO})\b", re.IGNORECASE)
_ASK_SEND = re.compile(rf"{_LEAD}(?:{_SEND})\b", re.IGNORECASE)
# "How many ...?", "Who approves ...?": a question, however many of these words it has.
_QUESTION = re.compile(
    r"^\W*(?:how|what|which|who|whom|whose|when|where|why|is|are|was|were|has|have|did|does|do|"
    r"berapa|apa|apakah|adakah|siapa|bila|bilakah|di\s?mana|mana|macam\s?mana|bagaimana|kenapa|"
    r"mengapa)\b",
    re.IGNORECASE,
)


def asked(text: str) -> str:
    """What the request wants done: "do" (put into a system), "send" (to someone), else ""."""
    text = text or ""
    if _QUESTION.search(text) and "\n" not in text.strip():
        return ""
    return "do" if _ASK_DO.search(text) else "send" if _ASK_SEND.search(text) else ""


# ---------------------------------------------------------------- the answer

_DONE = (
    r"recorded|submitted|filed|lodged|logged|registered|booked|scheduled|sent|e-?mailed|"
    r"forwarded|posted|notified|informed|reminded|approved|rejected|refused|cancell?ed|assigned|"
    r"reported"
)
# Said of a text or a list just as often: they count only next to "Prima" or "the system".
_DONE_THERE = (
    r"entered|keyed\s+in|updated|changed|corrected|added|closed|deleted|removed|confirmed|"
    r"requested|applied|saved|created|set(?:\s+up)?"
)
_SIAP = (
    r"rekod|hantar|mohon|pohon|daftar|tempah|nempah|jadual|maklum|lulus|tolak|nolak|batal|catat|"
    r"lapor"
)
_SIAP_THERE = (
    r"masuk|kemas\s?kini|emas\s?kini|tukar|nukar|ubah|tetap|netap|tambah|nambah|tutup|nutup|"
    r"padam|simpan|cipta|wujud|sah"
)
_NOW = r"(?:(?:now|also|just|already|since|successfully|officially|duly)\s+)*"


def _claims(en: str, ms: str) -> re.Pattern[str]:
    return re.compile(
        rf"\b(?:has|have|is|are|was|were)\s+{_NOW}(?:been\s+)?{_NOW}(?:{en})\b"
        rf"|\b(?:i|we)(?:\s+have|['\u2019]ve)?\s+{_NOW}(?:{en})\b"
        rf"|\bsuccessfully\s+(?:{en})\b"
        rf"|\b(?:telah|sudah|dah|kini|berjaya)\s+(?:(?:pun|berjaya|selamat|saya)\s+)*"
        rf"(?:di|me\w{{0,3}}?)(?:{ms})(?:kan|i)?\b"
        rf"|\b(?:saya\s+(?:telah|sudah|dah)|(?:telah|sudah|dah)\s+saya)\s+(?:{ms})(?:kan|i)?\b",
        re.IGNORECASE,
    )


_SAID = _claims(_DONE, _SIAP)
_SAID_THERE = _claims(rf"{_DONE}|{_DONE_THERE}", rf"{_SIAP}|{_SIAP_THERE}")
_PRIMA = re.compile(r"\bprima\b", re.IGNORECASE)
_THERE = re.compile(r"\b(?:prima|system|sistem)\b", re.IGNORECASE)
# Not a claim: "has not been", "once it has been", "if", "belum", "selepas", "akan"...
_NOT_SAID = re.compile(
    r"\b(?:no|none|nothing|not|never|cannot|can['\u2019]?t|could\s?n['\u2019]?t|unable|failed|"
    r"before|until|once|after|when|if|whether|unless|should|must|will|would|to\s+be|"
    r"tiada|tidak|tak|belum|bukan|gagal|sebelum|selepas|setelah|apabila|bila|jika|kalau|"
    r"sekiranya|sehingga|akan|perlu|mesti)\b|n['\u2019]t\b",
    re.IGNORECASE,
)
# "It was already approved by HR on 3 December": what somebody did before, looked up.
_BEFORE = re.compile(
    r"\b(?:already|earlier|previously|existing|sebelum\s+ini|sebelumnya|terdahulu|sedia\s+ada|"
    r"sudah\s+pun|telah\s+pun)\b",
    re.IGNORECASE,
)
# "I cannot do this in a chat", "it is not recorded yet", "belum direkodkan": it says so itself.
_ADMITS = re.compile(
    r"\bI(?:\s+am|['\u2019]m|\s+was)?\s+(?:cannot|can['\u2019]?t|(?:could|can|did|have)\s+not|"
    r"(?:could|did|have)n['\u2019]t|unable)\b"
    r"|\bnot\s+(?:yet\s+)?(?:been\s+)?(?:recorded|submitted|sent|done|booked|registered|filed|"
    r"entered|cancell?ed|made|created)\b"
    r"|\bneeds?\s+(?:your|a\s+person['\u2019]s)\s+(?:approval|yes|confirmation|ok)\b"
    r"|\b(?:tidak|tak)\s+(?:dapat|boleh|mampu|berjaya)\b|\bperlukan\s+(?:kelulusan|pengesahan)\s+anda\b"
    r"|\bbelum\s+(?:lagi\s+)?di(?:rekod|hantar|buat|daftar|masuk|mohon|pohon|batal|tempah)\w*",
    re.IGNORECASE,
)
_SENTENCE = re.compile(r"[^.!?\n]+(?:\.(?=\S)[^.!?\n]*)*")
_MALAY = re.compile(
    r"\b(?:telah|sudah|dah|berjaya|dalam|kepada|untuk|anda|dengan)\b", re.IGNORECASE
)


@dataclass(frozen=True)
class Claim:
    text: str  # the sentence that says it was done
    prima: bool  # it is about Prima


def claim(answer: str, *, before_too: bool = True) -> Claim | None:
    """The first sentence of `answer` saying that something was recorded, sent, booked...
    `before_too`: also when it says so of something done earlier."""
    first: Claim | None = None
    for m in _SENTENCE.finditer(answer or ""):
        s = m.group(0).strip(" \t*#>-|\u2022")
        said = (_SAID_THERE if _THERE.search(s) else _SAID).search(s)
        if said is None or _NOT_SAID.search(s[: said.start()]):
            continue
        if not before_too and _BEFORE.search(s):
            continue
        found = Claim(" ".join(s.split())[:200], bool(_PRIMA.search(s)))
        if found.prima:
            return found
        first = first or found
    return first


# ---------------------------------------------------------------- what really ran

# Tools that only look, count or plan: they record and send nothing.
_LOOKS = re.compile(
    r"(?:list|find|search|read|view|describe|who|recall|calc|time|forecast|web|use|update_plan|"
    r"report_progress|ask_human|expand|team|company|suggest|check|research|consult|open_tools)"
    r"(?:_\w+)?|tool_(?:search|describe)|finance_calc|document_kinds|design_templates|"
    r"slacking_report|guard_attendance_report|m365_(?:search|approvals?)|pack_status|"
    r"prima_(?:find|read|guide|attendance_summary)|browser_(?!submit|upload)\w+|"
    r"\w+_(?:read|search|inbox|agenda|free_slots|channels|chats|read_channel|read_chat|"
    r"find_files|list_folder|read_file)",
)
# What can have put something into Prima: its own action, or somebody asked to do it.
_IN_PRIMA = frozenset(
    {"prima_record", "browser_submit", "delegate", "ask_colleague", "create_task", "tool_call"}
)
_FAILED = re.compile(
    r"^(?:Error|Not asked|Not done|Blocked|This needs approval|No one answered|Paused)"
    r"|^[^\n]{0,120} denied this request\."
)


def ran(results: Iterable[tuple[str | None, str | None]]) -> set[str]:
    """The tools that did something, from (tool, what it answered) of a job or a chat."""
    return {
        n for n, said in results if n and not _LOOKS.fullmatch(n) and not _FAILED.match(said or "")
    }


def only_read(tool: str | None) -> bool:
    """What this tool answers is kept where it was read (a page, a file, a mailbox, Prima, the
    web) and is found there again. Not what a person answered."""
    return bool(tool) and tool != "ask_human" and bool(_LOOKS.fullmatch(str(tool)))


def missing(request: str, answer: str, did: set[str], *, again: bool = False) -> Claim | None:
    """What `answer` says was done with no action behind it, or None. `again`: the agent was
    asked once already: it may have found that somebody did it earlier, or say what is not done
    ("I cannot approve this here; the claim was submitted on 3 December")."""
    want = asked(request)
    if not want or (again and _ADMITS.search(answer or "")):
        return None
    said = claim(answer, before_too=not again)
    if said is None:
        return None
    in_prima = want == "do" and (said.prima or bool(_PRIMA.search(request)))
    if did & _IN_PRIMA or (did and not in_prima):
        return None
    return Claim(said.text, in_prima)


# ---------------------------------------------------------------- what is said about it


def nudge(said: Claim) -> str:
    """The note that sends the agent back once (never shown to the person)."""
    how = "prima_find, then prima_record" if said.prima else "the tool that does it (open_tools)"
    return (
        f'(System note, not from the person: your answer says "{said.text}". No tool that does '
        "this has run, so nothing was recorded or sent and the person would count on something "
        f"that is not there. Do it now: {how}. If you cannot, say plainly that it is not done and "
        "why. If somebody else had already done it, say who and when, as you read it with a tool.)"
    )


_NOT_DONE = {
    "en": "This was not done. The AI wrote that it was, but it carried out no action: nothing was "
    "recorded or sent.",
    "ms": "Ini belum dibuat. AI menulis bahawa ia sudah siap, tetapi tiada tindakan dijalankan: "
    "tiada apa-apa yang direkodkan atau dihantar.",
}
_NEXT = {
    "en": " Start it again, or do it yourself in Prima.",
    "ms": " Mulakan semula, atau buat sendiri dalam Prima.",
}


def not_done(said: Claim) -> str:
    """What the person is told instead, in the language of the answer."""
    lang = "ms" if len(_MALAY.findall(said.text)) >= 2 else "en"
    return _NOT_DONE[lang] + (_NEXT[lang] if said.prima else "")


def is_not_done(text: str | None) -> bool:
    return bool(text) and str(text).startswith(tuple(_NOT_DONE.values()))


# A memory is for what stays true. Where one record stands is asked of the system it is in.
_STANDS = re.compile(
    r"\b(?:has|have|was|were)\s+(?:not\s+)?(?:yet\s+)?(?:been\s+)?(?:\w+ly\s+)*"
    r"(?:recorded|submitted|sent|e-?mailed|filed|lodged)\b"
    r"|\bis\s+(?:(?:not|now|still|currently|yet|already)\s+)*(?:recorded|submitted|pending|awaiting|waiting)\b"
    r"|\bcould\s*(?:not|n['\u2019]t)\s+be\s+(?:recorded|submitted|sent|e-?mailed|filed|lodged)\b"
    r"|\b(?:telah|sudah|belum|tidak\s+dapat)\s+(?:berjaya\s+)?(?:direkod\w*|dihantar)\b"
    r"|\bmenunggu\s+kelulusan\b",
    re.IGNORECASE,
)
_RECORD = re.compile(
    r"\b(?:prima|leave|cuti|claims?|tuntutan|requests?|permohonan|e-?mails?|e-?mel)\b",
    re.IGNORECASE,
)


def status_only(fact: str) -> bool:
    """A "fact" that only says where one record stands ("the leave is recorded in Prima")."""
    return bool(_STANDS.search(fact or "") and _RECORD.search(fact or ""))
