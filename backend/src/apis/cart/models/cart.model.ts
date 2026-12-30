import mongoose, { ObjectId } from "mongoose";

interface ICartItem {
  productId: ObjectId;
  variantId: ObjectId;
  quantity: number;
  storeId: ObjectId;
}

export interface ICart {
  _id: string;
  userId?: ObjectId;
  sessionId?: ObjectId;
  items: ICartItem[];
  createdAt: Date;
  updatedAt: Date;
}

const CartItemSchema = new mongoose.Schema<ICartItem>({
  productId: {
    type: mongoose.Schema.Types.ObjectId,
    required: true,
    ref: "Product",
  },
  variantId: {
    type: mongoose.Schema.Types.ObjectId,
    required: true,
  },
  storeId: {
    type: mongoose.Schema.Types.ObjectId,
    required: true,
    ref: "Store",
  },
  quantity: {
    type: Number,
    min: 1,
    default: 1,
  },
});

export const CartSchema = new mongoose.Schema<ICart>(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    sessionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "LoginSession",
    },
    items: [CartItemSchema],
  },
  {
    timestamps: true,
  },
);

CartSchema.pre("validate", function () {
  const hasUser = Boolean(this.userId);
  const hasSession = Boolean(this.sessionId);
  if (hasUser === hasSession) {
    this.invalidate(
      "userId",
      "Cart must belong to either userId or sessionId (not both or neither)",
    );
  }
});

CartSchema.index(
  { userId: 1 },
  {
    unique: true,
    partialFilterExpression: { userId: { $type: "objectId" } },
  },
);
CartSchema.index(
  { sessionId: 1 },
  {
    unique: true,
    partialFilterExpression: { sessionId: { $type: "objectId" } },
  },
);
CartSchema.index({ "items.storeId": 1 });

const Cart = mongoose.model("Cart", CartSchema);

export default Cart;
