import { resolveVariantPrice } from "../../products-and-variants/services/resolve-variant-price.util";
import { loadActiveVariantPricingMap } from "../../../utils/find-active-variant.util";

export const attachCartPricing = async (cart: any, at: Date = new Date()) => {
  if (!cart || typeof cart !== "object") return cart;

  const items: any[] = Array.isArray(cart.items) ? cart.items : [];
  if (items.length === 0) {
    cart.totalPrice = 0;
    return cart;
  }

  const pricingByVariantId = await loadActiveVariantPricingMap(
    items.map((item) => item?.variantId),
  );

  let cartTotalPrice = 0;
  for (const item of items) {
    const row = pricingByVariantId.get(String(item?.variantId));
    const itemProductId = item?.productId?._id ?? item?.productId;
    const itemStoreId = item?.storeId?._id ?? item?.storeId;
    if (
      !row ||
      !itemProductId ||
      !itemStoreId ||
      String(row.productId) !== String(itemProductId) ||
      String(row.storeId) !== String(itemStoreId)
    ) {
      item.unitPrice = null;
      item.totalPrice = 0;
      item.isPriceAvailable = false;
      item.stock = null;
      item.trackInventory = null;
      item.inStock = false;
      continue;
    }

    const resolvedUnitPrice = resolveVariantPrice(row, at);
    const unitPrice = Number.isFinite(resolvedUnitPrice)
      ? resolvedUnitPrice
      : 0;

    const quantityRaw = Number(item?.quantity ?? 0);
    const quantity = Number.isFinite(quantityRaw) ? quantityRaw : 0;

    const totalPrice = Math.max(0, quantity) * unitPrice;
    const trackInventory = row.trackInventory !== false;
    const availableStock = Number(row.stock ?? 0);

    item.unitPrice = unitPrice;
    item.totalPrice = totalPrice;
    item.isPriceAvailable = true;
    item.trackInventory = trackInventory;
    item.stock = trackInventory ? availableStock : null;
    item.inStock =
      !trackInventory || (availableStock > 0 && availableStock >= quantity);
    cartTotalPrice += totalPrice;
  }

  cart.totalPrice = cartTotalPrice;
  return cart;
};
