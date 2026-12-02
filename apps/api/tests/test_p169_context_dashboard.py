"""P169 (Fitri, 2 Dec 2026: a chat hit the size limit; "enhance the reporting skills ... any kind
of report"):
- a tool call left without its result (a stopped run) is repaired before every model call, so the
  providers accept the conversation again;
- a provider's per-request size limit ("Limit 8000, Requested 21144") is remembered and bigger
  requests skip it;
- make_dashboard_report draws any figures in the ZON BATU PAHAT layout from a checked spec."""

import pytest

from agentic.agents import context
from agentic.agents.tools import TOOLS
from agentic.engine import gateway


def _call(cid: str, name: str = "read_file") -> dict:
    return {"id": cid, "type": "function", "function": {"name": name, "arguments": "{}"}}


def test_a_tool_call_without_its_result_is_repaired():
    msgs = [
        {"role": "system", "content": "s"},
        {"role": "user", "content": "report please"},
        {"role": "assistant", "content": None, "tool_calls": [_call("a"), _call("b", "calc")]},
        {"role": "tool", "tool_call_id": "a", "content": "file text"},
        # "b" never got its result; the person wrote again
        {"role": "user", "content": "hello?"},
        {"role": "tool", "tool_call_id": "zzz", "content": "a result with no call"},
        {"role": "assistant", "content": "Here it is."},
    ]
    out = context.repair_pairs(msgs)
    roles = [(m["role"], m.get("tool_call_id")) for m in out]
    assert roles == [
        ("system", None),
        ("user", None),
        ("assistant", None),
        ("tool", "a"),
        ("tool", "b"),
        ("user", None),
        ("assistant", None),
    ]
    assert out[4]["content"] == context.INTERRUPTED and out[4]["name"] == "calc"
    # A healthy conversation is left as it was.
    ok = msgs[:4] + [{"role": "tool", "tool_call_id": "b", "content": "2"}]
    assert context.repair_pairs(ok) == ok


async def test_a_providers_size_limit_is_remembered(monkeypatch):
    store: dict[str, str] = {}

    class V:
        async def get(self, k):
            return store.get(k)

        async def set(self, k, v, ex=None):
            store[k] = str(v)

    from agentic.core import valkey as vk

    monkeypatch.setattr(vk, "valkey", lambda: V())
    await gateway.remember_size_cap(
        "pv_groq", "gpt-oss-120b", "Request too large ... (TPM): Limit 8000, Requested 21144"
    )
    assert await gateway.size_cap("pv_groq", "gpt-oss-120b") == 7200
    big = [{"role": "user", "content": "x" * 40_000}]
    assert gateway.request_tokens(big, None) > 7200
    assert gateway.request_tokens([{"role": "user", "content": "hi"}], None) < 7200
    await gateway.remember_size_cap("pv_x", "m", "some other error")
    assert await gateway.size_cap("pv_x", "m") == 0


def test_a_dashboard_spec_is_checked_and_drawn():
    from agentic.agents import dashboard_report  # after the tool list, as in the app

    assert "make_dashboard_report" in TOOLS
    spec = dashboard_report.check(
        {
            "org": "MAJU TEST SDN BHD",
            "title": "LAPORAN JUALAN",
            "subtitle": "NOVEMBER 2026 | 3 CAWANGAN",
            "lang": "ms",
            "tiles": [
                {"value": "RM 120,000", "label": "Sasaran", "tone": "neutral"},
                {"value": "RM 98,500", "label": "Jualan", "tone": "bad"},
                {"value": "82%", "label": "Pencapaian", "tone": "loud"},
            ],
            "sections": [
                {
                    "title": "Mengikut cawangan",
                    "columns": ["Cawangan", "Sasaran", "Jualan", "Beza"],
                    "rows": [
                        ["Kedah", "40,000", "41,000", "+1,000"],
                        ["Johor", "80,000", "57,500"],
                    ],
                    "total": ["JUMLAH", "120,000", "98,500", "-21,500"],
                    "highlight": [[1, 2]],
                },
                {"title": "Punca", "bullets": ["**Johor**: 2 minggu tiada stok (GRN lewat)."]},
            ],
            "remarks": [{"title": "Tindakan", "body": "Stok Johor dipercepat."}],
            "checks": ["Jumlah invois Johor RM57,400, bukan RM57,500."],
        }
    )
    assert spec["tiles"][2]["tone"] == "neutral"  # an unknown tone is plain
    assert spec["sections"][0]["rows"][1] == ["Johor", "80,000", "57,500", ""]  # padded
    assert spec["sections"][0]["warn"] == {(1, 2)}
    pdf = dashboard_report.render(spec)
    assert pdf[:4] == b"%PDF" and len(pdf) > 5000
    with pytest.raises(dashboard_report.SpecError):
        dashboard_report.check({"title": ""})
    with pytest.raises(dashboard_report.SpecError):
        dashboard_report.check({"title": "x", "sections": [{"rows": [["a"]]}]})
