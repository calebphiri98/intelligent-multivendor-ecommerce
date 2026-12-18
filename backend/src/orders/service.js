import { AuthError, bad, only, textField } from "../auth/security.js";
import { id } from "../catalogue/service.js";
export function addressInput(body) {
  only(body, [
    "recipient",
    "phone",
    "district",
    "cityOrArea",
    "addressLine",
    "landmark",
  ]);
  return {
    recipient: textField(body.recipient, "recipient", 120),
    phone: textField(body.phone, "phone", 32),
    district: textField(body.district, "district", 100),
    city_or_area: textField(body.cityOrArea, "city or area", 120),
    address_line: textField(body.addressLine, "address", 250),
    landmark:
      body.landmark == null ? null : textField(body.landmark, "landmark", 250),
  };
}
export function checkoutInput(body) {
  only(body, ["requestKey", "addressId", "fulfillment", "lines"]);
  if (
    !["delivery", "collection"].includes(body.fulfillment) ||
    !Array.isArray(body.lines) ||
    body.lines.length < 1 ||
    body.lines.length > 100
  )
    throw bad("Invalid checkout");
  const lines = body.lines
    .map((x) => {
      only(x, ["skuId", "quantity", "unitPrice"]);
      if (
        !Number.isSafeInteger(x.quantity) ||
        x.quantity < 1 ||
        x.quantity > 10000 ||
        typeof x.unitPrice !== "string" ||
        !/^\d{1,16}\.\d{2}$/.test(x.unitPrice) ||
        !/[1-9]/.test(x.unitPrice) ||
        /^0\d/.test(x.unitPrice)
      )
        throw bad("Invalid quoted line");
      return {
        skuId: id(x.skuId).toLowerCase(),
        quantity: x.quantity,
        unitPrice: x.unitPrice,
      };
    })
    .sort((a, b) => (a.skuId < b.skuId ? -1 : a.skuId > b.skuId ? 1 : 0));
  if (new Set(lines.map((x) => x.skuId)).size !== lines.length)
    throw bad("Duplicate quoted SKU");
  return {
    requestKey: id(body.requestKey),
    addressId: id(body.addressId),
    fulfillment: body.fulfillment,
    lines,
  };
}
export function pageInput(query) {
  only(query, ["limit", "offset"]);
  const integer = (v, d, max, min) => {
    if (v === undefined) return d;
    if (
      typeof v !== "string" ||
      !/^\d+$/.test(v) ||
      Number(v) > max ||
      Number(v) < min
    )
      throw bad("Invalid pagination");
    return Number(v);
  };
  return [integer(query.limit, 20, 25, 1), integer(query.offset, 0, 10000, 0)];
}
export function orderError(e) {
  if (e instanceof AuthError) return e;
  if (e.code === "42501")
    return new AuthError(403, "FORBIDDEN", "Order access denied");
  if (e.code === "P0002")
    return new AuthError(404, "ORDER_NOT_FOUND", "Order not found");
  if (
    ["P0001", "23514", "23505", "23503", "40001", "40P01", "22003"].includes(
      e.code,
    )
  )
    return new AuthError(
      409,
      "ORDER_CONFLICT",
      "Order, address, price or stock changed; review before retrying",
    );
  if (["22023", "22P02", "23502"].includes(e.code))
    return bad("Invalid order input");
  return e;
}
export function createOrderService(pool) {
  async function run(sql, params) {
    try {
      const {
        rows: [r],
      } = await pool.query(sql, params);
      return r.result;
    } catch (e) {
      throw orderError(e);
    }
  }
  const actor = (a) => a.user.id;
  return {
    addresses: (a) =>
      run("SELECT marketplace.checkout_addresses($1,NULL) AS result", [
        actor(a),
      ]),
    addAddress: (a, b) =>
      run("SELECT marketplace.checkout_addresses($1,$2::jsonb) AS result", [
        actor(a),
        JSON.stringify(addressInput(b)),
      ]),
    checkout: (a, b) => {
      const x = checkoutInput(b);
      return run(
        "SELECT marketplace.place_checkout($1,$2,$3,$4,$5::jsonb) AS result",
        [
          actor(a),
          x.requestKey,
          x.addressId,
          x.fulfillment,
          JSON.stringify(x.lines),
        ],
      );
    },
    list: (a, role, q) =>
      run("SELECT marketplace.read_orders($1,$2,NULL,$3,$4) AS result", [
        actor(a),
        role,
        ...pageInput(q),
      ]),
    detail: (a, role, i) =>
      run("SELECT marketplace.read_orders($1,$2,$3,1,0) AS result", [
        actor(a),
        role,
        id(i),
      ]),
    manage: (a, i, action) => {
      if (!["edit", "cancel", "delete"].includes(action))
        throw bad("Invalid order operation");
      return run("SELECT marketplace.manage_buyer_order($1,$2,$3) AS result", [
        actor(a),
        id(i),
        action,
      ]);
    },
    cancel: (a, role, i, b) => {
      only(b, ["reason"]);
      return run(
        "SELECT marketplace.cancel_order_group($1,$2,$3,$4) AS result",
        [actor(a), role, id(i), textField(b.reason, "reason", 500)],
      );
    },
  };
}
