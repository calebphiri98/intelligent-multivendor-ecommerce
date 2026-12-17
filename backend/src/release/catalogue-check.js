// Verify all pages without placing any orders or changing catalogue state.
export async function checkCatalogue(categories, first, getPage, check) {
  const ids = new Set(),
    categoryIds = new Set(categories.map((c) => c.id));
  const hasTestCategory = categories.some((c) =>
    /^paychangu-test-[a-f0-9]{8}$/.test(c.slug),
  );
  let page = first,
    pages = 0,
    testProducts = 0,
    withoutPhotos = 0;
  for (;;) {
    check(
      Array.isArray(page?.items) &&
        page.items.length <= 20 &&
        page.offset === pages * 20 &&
        page.limit === 20 &&
        typeof page.hasMore === "boolean" &&
        (!page.hasMore || page.items.length === 20),
      "Unexpected page metadata",
    );
    pages++;
    for (const product of page.items) {
      check(
        /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(product?.id) &&
          !ids.has(product.id),
        "Missing or repeated product",
      );
      check(
        categoryIds.has(product.category_id),
        "Product without a public category",
      );
      ids.add(product.id);
      if (!product.image_id) withoutPhotos++;
      const match = /^Sandbox item ([a-f0-9]{8})$/.exec(product.name);
      if (match && product.business_name === "PayChangu Test " + match[1])
        testProducts++;
    }
    if (!page.hasMore) break;
    check(pages < 100, "Catalogue verification limit reached");
    page = await getPage(pages * 20);
  }
  return {
    products: ids.size,
    pages,
    withoutPhotos,
    hasTestCategory,
    testProducts,
  };
}
