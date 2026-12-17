export function sandboxCategory(category) {
  const suffix = /^paychangu-test-([a-f0-9]{8})$/.exec(category?.slug)?.[1];
  return Boolean(
    suffix &&
    category.active === true &&
    category.parent_id === null &&
    category.product_count === 1 &&
    category.name === "PayChangu test " + suffix,
  );
}

export function progressRows(data) {
  if (!data?.minimums) return [];
  return [
    ["Eligible buyers", "eligibleBuyers", "buyers"],
    ["Shared products", "sharedProducts", "sharedProducts"],
    ["Buyer–product pairs", "distinctPairs", "distinctPairs"],
  ].map(([name, field, minimum]) => {
    const value = data[field],
      target = data.minimums[minimum];
    if (
      !Number.isSafeInteger(value) ||
      value < 0 ||
      !Number.isSafeInteger(target) ||
      target < 1
    )
      throw new Error("Invalid progress counts");
    return { name, value, target, remaining: Math.max(0, target - value) };
  });
}

export function publicDuringRestore(pathname) {
  return (
    pathname === "/" ||
    pathname === "/shop" ||
    /^\/product\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(pathname)
  );
}
