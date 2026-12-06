import { Schema, model, type Types } from 'mongoose';
import { USER_ROLES, type UserRole } from 'shared';

// data-model.md §2.1 — internal staff accounts only. Contractors/vendors are
// directory records (Vendor), never users.
export interface UserDocument {
  _id: Types.ObjectId;
  email: string;
  username: string;
  passwordHash: string;
  fullNameAr: string;
  titleAr: string;
  role: UserRole;
  phone?: string;
  isActive: boolean;
  mustChangePassword: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<UserDocument>(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    username: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    fullNameAr: { type: String, required: true },
    titleAr: { type: String, required: true, default: '' },
    role: { type: String, enum: USER_ROLES, required: true },
    phone: { type: String },
    isActive: { type: Boolean, default: true },
    mustChangePassword: { type: Boolean, default: false },
  },
  { timestamps: true },
);

userSchema.index({ role: 1, isActive: 1 });

export const UserModel = model<UserDocument>('User', userSchema);
