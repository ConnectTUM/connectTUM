"""Set the no-store response policy for the versioned HTTP API."""

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send


def is_versioned_api_path(path: str) -> bool:
    """Match /api/v1 and its descendants at a path segment boundary.

    The outer fallback error handler also uses this predicate to apply the
    policy to its own responses.
    """
    return path == "/api/v1" or path.startswith("/api/v1/")


class APINoStoreMiddleware:
    """Wrap response sends for versioned HTTP requests.

    The application adds this layer last, so it wraps CORS and covers both
    accepted and rejected preflights. Responses from inner exception handlers
    also pass through this layer. The outer server error handler can emit
    a fallback after an exception escapes and adds no-store itself.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(
        self,
        scope: Scope,
        receive: Receive,
        send: Send,
    ) -> None:
        """Forward requests and enforce no-store on matching response starts.

        For versioned HTTP paths, wrap only send. Request messages and
        response body chunks pass through directly, including streaming
        responses. Other paths and non-HTTP scopes use the original send.

        Args:
            scope: ASGI scope providing the protocol type and HTTP path.
            receive: Downstream request message callback.
            send: Upstream response message callback.
        """
        if scope["type"] != "http" or not is_versioned_api_path(scope["path"]):
            await self.app(scope, receive, send)
            return

        async def send_with_no_store(message: Message) -> None:
            if message["type"] == "http.response.start":
                # Replace every Cache-Control value and preserve other headers,
                # including repeated Set-Cookie fields.
                headers = MutableHeaders(scope=message)
                headers["Cache-Control"] = "no-store"

            await send(message)

        await self.app(scope, receive, send_with_no_store)
