import environment from "../../../config/environment";
import AppError from "../../../utils/app-error";
import {
  multiplyCurrency,
  roundCurrency,
  sumCurrency,
} from "../../../utils/money.util";

export type DeliveryZone =
  | "greater_cairo"
  | "delta_alex"
  | "other_governorates";

export interface DeliveryFeeInput {
  city: string;
  storeCount: number;
  itemsTotal: number;
}

export interface DeliveryFeeBreakdown {
  city: string;
  zone: DeliveryZone;
  baseFee: number;
  storeCount: number;
  extraStoreCount: number;
  extraStoreFee: number;
  multiStoreSurcharge: number;
  freeShippingThreshold: number;
  isFreeDelivery: boolean;
  deliveryFee: number;
}

const ZONE_SURCHARGES: Record<DeliveryZone, number> = {
  greater_cairo: 0,
  delta_alex: 15,
  other_governorates: 30,
};

const normalizeCity = (city: string): string =>
  String(city || "")
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ");

const GREATER_CAIRO_CITIES = new Set(
  [
    "cairo",
    "القاهرة",
    "giza",
    "الجيزة",
    "new cairo",
    "القاهرة الجديدة",
    "6th of october",
    "6 october",
    "6 أكتوبر",
    "أكتوبر",
    "الشيخ زايد",
    "sheikh zayed",
    "maadi",
    "المعادي",
    "nasr city",
    "مدينة نصر",
    "heliopolis",
    "مصر الجديدة",
  ].map(normalizeCity),
);

const DELTA_ALEX_CITIES = new Set(
  [
    "alexandria",
    "الإسكندرية",
    "qalyubia",
    "القليوبية",
    "sharqia",
    "الشرقية",
    "dakahlia",
    "الدقهلية",
    "gharbia",
    "الغربية",
    "monufia",
    "المنوفية",
    "beheira",
    "البحيرة",
    "tanta",
    "طنطا",
    "mansoura",
    "المنصورة",
  ].map(normalizeCity),
);

export const resolveDeliveryZone = (city: string): DeliveryZone => {
  const normalized = normalizeCity(city);
  if (GREATER_CAIRO_CITIES.has(normalized)) return "greater_cairo";
  if (DELTA_ALEX_CITIES.has(normalized)) return "delta_alex";
  return "other_governorates";
};

export const calculateDeliveryFee = (
  input: DeliveryFeeInput,
): DeliveryFeeBreakdown => {
  const city = String(input.city || "").trim();
  if (!Number.isInteger(input.storeCount) || input.storeCount < 1) {
    throw new AppError("storeCount must be a positive integer", 400);
  }
  if (!Number.isFinite(input.itemsTotal) || input.itemsTotal < 0) {
    throw new AppError("itemsTotal must be a non-negative finite number", 400);
  }

  const itemsTotal = roundCurrency(input.itemsTotal);
  const zone = resolveDeliveryZone(city);
  const zoneSurcharge = ZONE_SURCHARGES[zone];

  const zoneBaseFee = sumCurrency([environment.DELIVERY_BASE_FEE, zoneSurcharge]);
  const extraStoreCount = Math.max(0, input.storeCount - 1);
  const extraStoreFee = roundCurrency(environment.DELIVERY_EXTRA_STORE_FEE);
  const multiStoreSurcharge = multiplyCurrency(extraStoreFee, extraStoreCount);
  const rawFee = sumCurrency([zoneBaseFee, multiStoreSurcharge]);

  const freeShippingThreshold = roundCurrency(
    environment.DELIVERY_FREE_SHIPPING_THRESHOLD,
  );
  const isFreeDelivery =
    freeShippingThreshold > 0 && itemsTotal >= freeShippingThreshold;
  const deliveryFee = isFreeDelivery ? 0 : rawFee;

  return {
    city,
    zone,
    baseFee: zoneBaseFee,
    storeCount: input.storeCount,
    extraStoreCount,
    extraStoreFee,
    multiStoreSurcharge,
    freeShippingThreshold,
    isFreeDelivery,
    deliveryFee,
  };
};
