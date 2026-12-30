import mongoose from "mongoose";
import connectDB from "../db-connect";
import Store from "../apis/store/models/store.model";
import { Product } from "../apis/products-and-variants/model/products-and-variants.model";
import Cart from "../apis/cart/models/cart.model";
import WishList from "../apis/wish-list/models/wish-list.model";
import Order from "../apis/order/models/order.model";
import Notification from "../apis/notifications/model/notification.model";

export interface PlanAuditEntry {
  name: string;
  stages: string[];
  hasCollscan: boolean;
  totalDocsExamined: number | null;
  totalKeysExamined: number | null;
  nReturned: number | null;
  executionTimeMillis: number | null;
}

export const collectPlanStages = (node: unknown, out = new Set<string>()): Set<string> => {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const item of node) collectPlanStages(item, out);
    return out;
  }
  const obj = node as Record<string, unknown>;
  if (typeof obj.stage === "string") {
    out.add(obj.stage);
  }
  for (const key of [
    "queryPlan",
    "winningPlan",
    "inputStage",
    "inputStages",
    "outerStage",
    "innerStage",
    "shards",
    "stages",
    "$cursor",
    "executionStages",
  ]) {
    if (key === "shards" && obj[key] && typeof obj[key] === "object" && !Array.isArray(obj[key])) {
      for (const shardVal of Object.values(obj[key] as Record<string, unknown>)) {
        collectPlanStages(shardVal, out);
      }
      continue;
    }
    if (key in obj) {
      collectPlanStages(obj[key], out);
    }
  }
  return out;
};

const summarizeExplain = (name: string, explain: any): PlanAuditEntry => {
  const execStats =
    explain?.executionStats ??
    explain?.stages?.[0]?.$cursor?.executionStats ??
    null;
  const planRoot =
    explain?.queryPlanner?.winningPlan ??
    execStats?.executionStages ??
    explain?.stages?.[0]?.$cursor?.queryPlanner?.winningPlan ??
    explain;

  const stages = Array.from(collectPlanStages(planRoot));
  return {
    name,
    stages,
    hasCollscan: stages.includes("COLLSCAN"),
    totalDocsExamined:
      typeof execStats?.totalDocsExamined === "number"
        ? execStats.totalDocsExamined
        : null,
    totalKeysExamined:
      typeof execStats?.totalKeysExamined === "number"
        ? execStats.totalKeysExamined
        : null,
    nReturned:
      typeof execStats?.nReturned === "number" ? execStats.nReturned : null,
    executionTimeMillis:
      typeof execStats?.executionTimeMillis === "number"
        ? execStats.executionTimeMillis
        : null,
  };
};

export async function runHotQueryPlanAudit(ids?: {
  storeId?: mongoose.Types.ObjectId;
  userId?: mongoose.Types.ObjectId;
  riderId?: mongoose.Types.ObjectId;
}): Promise<PlanAuditEntry[]> {
  const storeDoc: any = ids?.storeId
    ? { _id: ids.storeId }
    : await Store.findOne({ isActive: true, deletedAt: null } as any)
        .select("_id")
        .lean();
  const sampleStoreId =
    storeDoc?._id ?? new mongoose.Types.ObjectId("000000000000000000000001");
  const sampleUserId =
    ids?.userId ?? new mongoose.Types.ObjectId("000000000000000000000002");
  const sampleRiderId =
    ids?.riderId ?? new mongoose.Types.ObjectId("000000000000000000000003");

  const activeStoreIds = [sampleStoreId];

  const results: PlanAuditEntry[] = [];

  // 1. GET /products (newest feed)
  results.push(
    summarizeExplain(
      "GET /products (active newest)",
      await Product.find({
        isActive: true,
        storeId: { $in: activeStoreIds },
      } as any)
        .sort({ createdAt: -1, _id: -1 })
        .limit(24)
        .explain("executionStats"),
    ),
  );

  // 2. GET /store/:storeId/products
  results.push(
    summarizeExplain(
      "GET /store/:storeId/products",
      await Product.find({ storeId: sampleStoreId, isActive: true } as any)
        .sort({ createdAt: -1, _id: -1 })
        .limit(24)
        .explain("executionStats"),
    ),
  );

  // 3. GET /cart (uses buildOwnerQuery matching partial unique index)
  results.push(
    summarizeExplain(
      "GET /cart",
      await Cart.findOne({
        userId: { $eq: sampleUserId, $type: "objectId" },
      } as any).explain("executionStats"),
    ),
  );

  // 4. GET /delivery/orders (rider $or view)
  results.push(
    summarizeExplain(
      "GET /delivery/orders",
      await Order.find({
        orderStatus: { $in: ["ready_for_delivery", "out_for_delivery"] },
        $or: [
          { "delivery.riderId": sampleRiderId },
          { orderStatus: "ready_for_delivery", "delivery.status": "none" },
        ],
      } as any)
        .sort({ createdAt: -1, _id: -1 })
        .limit(20)
        .explain("executionStats"),
    ),
  );

  // 5. GET /store/:storeId/manage/dashboard (4 sub-queries)
  results.push(
    summarizeExplain(
      "dashboard: Product.countDocuments",
      await Product.find({ storeId: sampleStoreId, isActive: true } as any)
        .select("_id")
        .explain("executionStats"),
    ),
  );
  results.push(
    summarizeExplain(
      "dashboard: Cart items.storeId",
      await Cart.find({ "items.storeId": sampleStoreId } as any).explain(
        "executionStats",
      ),
    ),
  );
  results.push(
    summarizeExplain(
      "dashboard: WishList items.storeId",
      await WishList.find({ "items.storeId": sampleStoreId } as any).explain(
        "executionStats",
      ),
    ),
  );
  results.push(
    summarizeExplain(
      "dashboard: Order stores.storeId",
      await Order.find({
        "stores.storeId": sampleStoreId,
        orderStatus: { $ne: "cancelled" },
        "payment.status": { $nin: ["failed", "refunded"] },
        $nor: [{ "payment.method": "online", "payment.status": "pending" }],
      } as any).explain("executionStats"),
    ),
  );

  // 6. GET /notifications & GET /notifications/unread
  results.push(
    summarizeExplain(
      "GET /notifications",
      await Notification.find({ recipientId: sampleUserId } as any)
        .sort({ createdAt: -1, _id: -1 })
        .limit(20)
        .explain("executionStats"),
    ),
  );
  results.push(
    summarizeExplain(
      "GET /notifications/unread",
      await Notification.find({
        recipientId: sampleUserId,
        isRead: false,
      } as any)
        .sort({ createdAt: -1, _id: -1 })
        .limit(20)
        .explain("executionStats"),
    ),
  );

  return results;
}

if (require.main === module) {
  (async () => {
    await connectDB();
    const results = await runHotQueryPlanAudit();
    let collscans = 0;

    for (const r of results) {
      if (r.hasCollscan) collscans += 1;
      const status = r.hasCollscan ? "FAIL (COLLSCAN)" : "PASS";
      console.log(
        `[${status}] ${r.name} | stages=${r.stages.join("->")} | docsExamined=${r.totalDocsExamined} | keysExamined=${r.totalKeysExamined} | nReturned=${r.nReturned} | ${r.executionTimeMillis}ms`,
      );
    }

    await mongoose.disconnect();
    if (collscans > 0) {
      console.error(`Detected ${collscans} COLLSCAN(s) in hot queries.`);
      process.exit(1);
    }
    console.log("All hot queries verified with IXSCAN (zero COLLSCAN).");
  })().catch(async (err) => {
    console.error("Query plan audit failed:", err);
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    process.exit(1);
  });
}
