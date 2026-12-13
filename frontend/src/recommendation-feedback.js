const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const valid = (x) => typeof x === "string" && UUID.test(x);
export async function recordFeedback({
  user,
  runId,
  productId,
  event,
  authenticated,
  sent,
  makeId = () => crypto.randomUUID(),
}) {
  if (
    !user?.roles?.includes("buyer") ||
    !valid(user.id) ||
    !valid(runId) ||
    !valid(productId) ||
    !["recommendation_impression", "recommendation_click"].includes(event)
  )
    return false;
  const key = `${user.id}:${runId}:${productId}:${event}`;
  if (sent.has(key)) return false;
  sent.add(key);
  try {
    const scope = { expectedUserId: user.id };
    const privacy = await authenticated("/buyer/privacy", scope);
    if (privacy?.personalizationEnabled !== true) return false;
    const eventId = makeId();
    if (!valid(eventId)) return false;
    const response = await authenticated("/buyer/interactions", {
      ...scope,
      method: "POST",
      body: { event, eventId, productId, runId },
    });
    return response?.recorded === true;
  } catch {
    return false;
  }
}
