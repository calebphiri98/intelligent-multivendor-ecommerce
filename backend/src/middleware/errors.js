export function notFound(req, res) {
  res
    .status(404)
    .json({
      error: {
        code: "NOT_FOUND",
        message: "Route not found",
        requestId: req.id,
      },
    });
}

export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  const status =
    error.type === "entity.parse.failed"
      ? 400
      : error.type === "entity.too.large"
        ? 413
        : error.code === "ORIGIN_DENIED"
          ? 403
          : 500;
  const messages = {
    400: "Invalid JSON",
    413: "Request too large",
    403: "Origin not allowed",
    500: "Internal server error",
  };
  if (status === 500)
    console.error("Request failed", {
      requestId: req.id,
      code: error.code ?? "UNKNOWN",
    });
  res
    .status(status)
    .json({
      error: {
        code: `HTTP_${status}`,
        message: messages[status],
        requestId: req.id,
      },
    });
}
