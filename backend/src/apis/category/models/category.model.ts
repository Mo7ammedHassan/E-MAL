
import mongoose, { ObjectId } from "mongoose";

export interface ICategory {
    _id: ObjectId;
    name: string;
    slug: string;
    parentId: ObjectId;
    commissionRate?: number;
    createdAt: Date;
    updatedAt: Date;
}

export const CategorySchema = new mongoose.Schema<ICategory>(
  {
    name: {
      type: String,
      required: true,
    },
    slug: {
      type: String,
      required: true,
    },
    parentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Category",
    },
    commissionRate: {
      type: Number,
      min: 0,
      max: 1,
    },
  },
  {
    timestamps: true,
  },
);

CategorySchema.index({ slug: 1 }, { unique: true });
CategorySchema.index(
  { name: 1 },
  { unique: true, collation: { locale: "en", strength: 2 } },
);
CategorySchema.index({ parentId: 1 });

const Category = mongoose.model("Category", CategorySchema);

export default Category;