"""P156: reading an uploaded file's raw bytes within the person's upload limit
(documents/limits.py).

nginx streams these bodies straight through (proxy_request_buffering off, deploy/nginx/web.conf),
so the api sees the bytes as they arrive: a body announced larger than the limit is refused
before reading, and one that grows past it is refused at that moment, never read to the end.
"""

from fastapi import HTTPException, Request, status

from ..documents.limits import MB
from .deps import api_error

TOO_LARGE = "Files can be up to {mb} MB for you. Ask an owner or admin to raise your upload limit."


def too_large(limit: int) -> HTTPException:
    return api_error(
        status.HTTP_413_CONTENT_TOO_LARGE, "file_too_large", TOO_LARGE, mb=limit // MB
    )


def announced(request: Request) -> int | None:
    """The body's size as the browser announced it (Content-Length), if any."""
    try:
        n = int(request.headers.get("content-length") or "")
    except ValueError:
        return None
    return n if n >= 0 else None


async def read_capped(request: Request, limit: int) -> bytearray:
    """The whole body, refused (413) as soon as it is larger than `limit` bytes."""
    size = announced(request)
    if size is not None and size > limit:
        raise too_large(limit)
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > limit:
            raise too_large(limit)
    return data
