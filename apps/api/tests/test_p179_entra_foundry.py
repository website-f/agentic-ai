"""P179: an Azure provider with the key "managed-identity" signs in with the server's Entra token
(Azure turned key sign-in off on the Prima staging resource), never with an api-key header."""

from agentic.engine import client


def _no_token():
    raise AssertionError("no token wanted here")


def test_managed_identity_key_sends_the_entra_token(monkeypatch):
    monkeypatch.setattr(client, "entra_token", lambda: "tok-123")
    h = client._headers("managed-identity", "aoai-prima-staging-sea-f4377.openai.azure.com")
    assert h["Authorization"] == "Bearer tok-123"
    assert "api-key" not in h


def test_a_real_azure_key_still_goes_in_the_api_key_header(monkeypatch):
    monkeypatch.setattr(client, "entra_token", _no_token)
    h = client._headers("abcdef1234567890", "x.services.ai.azure.com")
    assert h["api-key"] == "abcdef1234567890"


def test_the_word_is_only_special_for_azure_hosts(monkeypatch):
    monkeypatch.setattr(client, "entra_token", _no_token)
    h = client._headers("managed-identity", "api.openai.com")
    assert h["Authorization"] == "Bearer managed-identity"
    assert not client.uses_entra("managed-identity", "api.openai.com")


def test_the_token_is_cached_until_shortly_before_it_expires(monkeypatch):
    calls = []

    class Resp:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            calls.append(1)
            return b'{"access_token": "t1", "expires_in": "86400"}'

    class Opener:
        def open(self, req, timeout=0):
            assert req.get_header("Metadata") == "true"
            return Resp()

    import urllib.request

    monkeypatch.setattr(urllib.request, "build_opener", lambda *a: Opener())
    monkeypatch.setattr(client, "_entra_token", ("", 0.0))
    assert client.entra_token() == "t1"
    assert client.entra_token() == "t1"
    assert len(calls) == 1
