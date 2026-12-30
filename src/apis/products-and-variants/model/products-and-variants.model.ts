import { Schema, model, Document, ObjectId } from "mongoose";

/* ---------------- ATTRIBUTES ---------------- */

interface IAttribute {
  name: string
  value: string
}

const attributeSchema = new Schema<IAttribute>({
  name: { type: String, required: true },// size
  value: { type: String, required: true }// xl
},{ _id:false })


/* ---------------- VARIANT ---------------- */

interface IVariant {
  _id?: ObjectId
  sku: string
  price: number
  salePrice?: number
  saleStartAt?: Date
  saleEndAt?: Date
  stock: number
  trackInventory: boolean
  imageUrl?: string
  images?: string[]
  isDefault: boolean
  attributes: IAttribute[]
}

const variantSchema = new Schema<IVariant>({
  sku: { type: String, required: true, trim: true, uppercase: true },

  price: { type: Number, required: true, min: 0 },

  salePrice: { type: Number, min: 0 },

  saleStartAt: Date,

  saleEndAt: Date,

  stock: {
    type: Number,
    required: true,
    default: 0,
    min: 0,
    validate: {
      validator: Number.isInteger,
      message: "Stock must be a non-negative integer",
    },
  },

  trackInventory: { type: Boolean, default: true },

  imageUrl: String,

  images: [String],

  isDefault: { type: Boolean, default: false },

  attributes: [attributeSchema]

},{ _id:true })


/* ---------------- PRODUCT ---------------- */

interface IProduct extends Document {
  name: string
  slug: string
  description?: string
  brand?: string
  categoryId: ObjectId
  categoryIds: ObjectId[]
  basePrice?: number
  variants: IVariant[]
  defaultVariantId?: ObjectId
  tags?: string[]
  images?: string[]
  storeId: ObjectId
  isActive: boolean
  salesCount: number
  averageRating: number
  ratingsCount: number
  createdAt: Date
  updatedAt: Date
}

const productSchema = new Schema<IProduct>({

  name: { type: String, required: true, trim: true },

  slug: { type: String, required: true, lowercase: true },

  description: String,

  brand: String,

  categoryId: {
    type: Schema.Types.ObjectId,
    ref: "Category",
    required: true
  },

  categoryIds: {
    type: [{ type: Schema.Types.ObjectId, ref: "Category" }],
    default: [],
  },

  basePrice: Number,

  variants: [variantSchema],

  defaultVariantId: Schema.Types.ObjectId,

  tags: [String],

  images: { type: [String], default: [] },

  isActive: { type: Boolean, default: true },

  storeId: {
    type: Schema.Types.ObjectId,
    ref: "Store",
    required: true
  },

  salesCount: { type: Number, default: 0 },

  averageRating: { type: Number, default: 0, min: 0, max: 5 },

  ratingsCount: { type: Number, default: 0, min: 0 }

},{
  timestamps:true,
  optimisticConcurrency: true
})

productSchema.pre("validate", function () {
  if (!this.categoryId) return;
  const seen = new Set<string>();
  const normalized: any[] = [];
  const pushUnique = (id: any) => {
    if (!id) return;
    const key = String(id);
    if (seen.has(key)) return;
    seen.add(key);
    normalized.push(id);
  };
  pushUnique(this.categoryId);
  if (Array.isArray(this.categoryIds)) {
    for (const cid of this.categoryIds) {
      pushUnique(cid);
    }
  }
  this.categoryIds = normalized.slice(0, 5);
});


/* ---------------- INDEXES ---------------- */

productSchema.index({ slug: 1, storeId: 1 }, { unique: true })

productSchema.index({ "variants.sku": 1 , storeId: 1 }, { unique: true })

productSchema.index({ categoryId: 1, isActive: 1 })

productSchema.index({ categoryIds: 1, isActive: 1 })

productSchema.index({
  "variants.attributes.name":1,
  "variants.attributes.value":1
})

productSchema.index({ storeId: 1, isActive: 1, createdAt: -1, _id: -1 })

productSchema.index({ isActive: 1, createdAt: -1, _id: -1 })

productSchema.index({ isActive: 1, salesCount: -1, createdAt: -1 })

productSchema.index(
  { "variants._id": 1 },
  { unique: true, partialFilterExpression: { "variants._id": { $type: "objectId" } } },
)

productSchema.index({ "variants._id": 1, isActive: 1 })

productSchema.index(
  { name: "text", description: "text" },
  { default_language: "none", weights: { name: 5, description: 1 } }
)


/* ---------------- MODEL ---------------- */

const Product = model<IProduct>("Product", productSchema)


export { Product }
