const ROOT = "/api/v1";
export class ApiError extends Error {
  constructor(message, status = 0, code = "NETWORK_ERROR") {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export async function request(
  path,
  {
    method = "GET",
    body,
    rawImage,
    responseType,
    token,
    signal,
    fetcher = fetch,
    browserSession = false,
  } = {},
) {
  if (
    typeof path !== "string" ||
    !path.startsWith("/") ||
    path.startsWith("//") ||
    path.includes("\\") ||
    path
      .split("?")[0]
      .split("/")
      .some((x) => x === ".." || x === ".")
  )
    throw new TypeError("Invalid API path");
  if (
    browserSession &&
    (method !== "POST" ||
      !/^\/auth\/browser\/(login|register\/(buyer|seller)|refresh|logout)$/.test(
        path,
      ))
  )
    throw new TypeError("Invalid browser session path");
  const headers = { Accept: "application/json" };
  if (browserSession) headers["X-Marketplace-Session"] = "1";
  if (rawImage !== undefined) {
    if (
      body !== undefined ||
      method !== "POST" ||
      !/^\/seller\/products\/[0-9a-f-]{36}\/images$/i.test(path) ||
      !["image/jpeg", "image/png", "image/webp"].includes(rawImage.type) ||
      !rawImage.size ||
      rawImage.size > 5 * 1024 * 1024
    )
      throw new TypeError("Invalid image upload");
    headers["Content-Type"] = rawImage.type;
  } else if (body !== undefined) headers["Content-Type"] = "application/json";
  if (responseType === "image") {
    if (
      method !== "GET" ||
      !/^\/(seller|admin)\/products\/[0-9a-f-]{36}\/images\/[0-9a-f-]{36}$/i.test(
        path,
      )
    )
      throw new TypeError("Invalid image path");
    headers.Accept = "image/webp";
  }
  if (token) headers.Authorization = `Bearer ${token}`;
  let response;
  try {
    response = await fetcher(ROOT + path, {
      method,
      headers,
      body: rawImage ?? (body === undefined ? undefined : JSON.stringify(body)),
      signal,
      credentials: browserSession ? "same-origin" : "omit",
      cache: "no-store",
      redirect: "error",
    });
  } catch (e) {
    if (e.name === "AbortError") throw e;
    throw new ApiError(
      "Could not reach the marketplace. Check your connection and try again.",
    );
  }
  if (response.status === 204) return null;
  if (response.ok && responseType === "image") {
    if (
      !/^image\/webp(?:;|$)/i.test(response.headers.get("content-type") || "")
    )
      throw new ApiError("Unexpected image response.", response.status);
    return response.blob();
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new ApiError("Unexpected server response.", response.status);
  }
  if (!response.ok)
    throw new ApiError(
      data?.error?.message || "Request could not be completed.",
      response.status,
      data?.error?.code || "REQUEST_FAILED",
    );
  return data;
}
export const roleHome = (roles) =>
  roles?.includes("admin")
    ? "/admin"
    : roles?.includes("seller")
      ? "/seller"
      : "/account";
export const productPath = (id) => `/products/${encodeURIComponent(id)}`;
export const imagePath = (id, image) =>
  `${ROOT}${productPath(id)}/images/${encodeURIComponent(image)}`;
export function catalogueQuery({
  q = "",
  categoryId = "",
  sort = "newest",
  offset = 0,
  available = false,
} = {}) {
  const p = new URLSearchParams({ sort, limit: "20", offset: String(offset) });
  if (q.trim()) p.set("q", q.trim());
  if (categoryId) p.set("categoryId", categoryId);
  if (available) p.set("available", "true");
  return "/products?" + p.toString();
}
export function money(value) {
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    !Number.isFinite(Number(value))
  )
    return "Price unavailable";
  return (
    "MK " +
    new Intl.NumberFormat("en-MW", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Number(value))
  );
}
