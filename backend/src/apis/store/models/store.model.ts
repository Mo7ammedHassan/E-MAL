import mongoose, { ObjectId, Query } from "mongoose";

interface IStore {
  _id: ObjectId;
  name: string;
  logo: string;
  ownerId: ObjectId;
  categoryId: ObjectId;
  authorizedBrand: string;
  isActive: boolean;
  floor?: string;
  commissionRate?: number;
  averageRating: number;
  ratingsCount: number;
  openingTime: string;
  closingTime: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date;
}

const StoreSchema = new mongoose.Schema<IStore>(
  {
    name: {
      type: String,
      required: true,
    },
    logo: {
      type: String,
      //   required: true,
    },
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    authorizedBrand: {
      type: String,
    },
    floor: {
      type: String,
      trim: true,
      maxlength: 30,
    },
    commissionRate: {
      type: Number,
      min: 0,
      max: 1,
    },
    averageRating: {
      type: Number,
      default: 0,
      min: 0,
      max: 5,
    },
    ratingsCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    isActive: {
      type: Boolean,
      default: false,
    },
    categoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Category",
      required: true,
    },
    openingTime: {
      type: String,
      //   required: true,
    },
    closingTime: {
      type: String,
      //   required: true,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

StoreSchema.index({ ownerId: 1, deletedAt: 1 });
StoreSchema.index({ categoryId: 1, isActive: 1, deletedAt: 1 });
StoreSchema.index({ isActive: 1, deletedAt: 1, name: 1 });
StoreSchema.index({ isActive: 1, deletedAt: 1, floor: 1, name: 1 });
StoreSchema.index({ deletedAt: 1, name: 1 });
StoreSchema.index(
  { name: 1 },
  {
    unique: true,
    partialFilterExpression: { deletedAt: { $type: "null" } },
    collation: { locale: "en", strength: 2 },
  },
);

StoreSchema.pre(/^find/, async function (this: Query<IStore, IStore[]>) {
  this.where({ deletedAt: null });
});

const Store = mongoose.model("Store", StoreSchema);

export default Store;
