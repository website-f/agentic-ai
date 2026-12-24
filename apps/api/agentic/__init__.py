"""Agentic-AI: self-hosted multi-agent platform (API + Temporal worker)."""

import os

# P217: ONNX Runtime (embeddings, the scan reader, telling speakers apart) reports its use to
# Microsoft unless this is set before it loads. Nothing about the office leaves the server.
os.environ.setdefault("ORT_DISABLE_TELEMETRY", "1")

__version__ = "0.1.0"
