import mongoose, { ObjectId } from "mongoose";

interface IWishListItem {
  _id: string;
  productId: ObjectId;
  variantId?: ObjectId;
  storeId: ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const wishListItemSchema = new mongoose.Schema<IWishListItem>(
  {
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    variantId: {
      type: mongoose.Schema.Types.ObjectId,
    },
    storeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Store",
    },
  },
  { timestamps: true },
);

export interface IWishList {
  _id: string;
  userId?: ObjectId;
  sessionId?: ObjectId;
  items: IWishListItem[];
  createdAt: Date;
  updatedAt: Date;
}

const WishListSchema = new mongoose.Schema<IWishList>(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    sessionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "LoginSession",
    },
    items: [wishListItemSchema],
  },
  {
    timestamps: true,
  },
);

WishListSchema.pre("validate", function () {
  const hasUser = Boolean(this.userId);
  const hasSession = Boolean(this.sessionId);
  if (hasUser === hasSession) {
    this.invalidate(
      "userId",
      "WishList must belong to either userId or sessionId (not both or neither)",
    );
  }
});

WishListSchema.index(
  { userId: 1 },
  {
    unique: true,
    partialFilterExpression: { userId: { $type: "objectId" } },
  },
);
WishListSchema.index(
  { sessionId: 1 },
  {
    unique: true,
    partialFilterExpression: { sessionId: { $type: "objectId" } },
  },
);
WishListSchema.index({ "items.storeId": 1 });

const WishList = mongoose.model("WishList", WishListSchema);

export default WishList;
