import type { NextFunction, Request, Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import type { UserDTO, UserRole } from 'shared';
import { env } from '../config/env.js';
import { UserModel, type UserDocument } from '../models/user.model.js';
import { AppError, forbiddenError, unauthorizedError } from './error-handler.js';

// Bearer-only JWT authentication (contracts/rest-api.md §1): the token is
// verified AND the account's isActive flag is re-checked against MongoDB on
// every request, so deactivation revokes access immediately.
export interface AuthenticatedRequest extends Request {
  user: UserDTO;
  // True only for sessions issued by POST /api/auth/demo-login. A demo
  // session never trips the forced password-change gate: the seeded demo
  // accounts keep mustChangePassword=true in the database (password login
  // behaviour is unchanged), but a passwordless showcase sign-in must land
  // directly inside the platform.
  demoSession?: boolean;
}

interface JwtPayload {
  sub: string;
  role: UserRole;
  demo?: boolean;
}

export type UserDTOSource = Pick<
  UserDocument,
  | '_id'
  | 'email'
  | 'username'
  | 'fullNameAr'
  | 'titleAr'
  | 'role'
  | 'phone'
  | 'isActive'
  | 'mustChangePassword'
  | 'createdAt'
  | 'updatedAt'
>;

export function toUserDTO(user: UserDTOSource): UserDTO {
  return {
    id: user._id.toString(),
    email: user.email,
    username: user.username,
    fullNameAr: user.fullNameAr,
    titleAr: user.titleAr,
    role: user.role,
    phone: user.phone,
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export function signAccessToken(
  user: UserDocument,
  options?: { demoSession?: boolean },
): string {
  const payload: JwtPayload = {
    sub: user._id.toString(),
    role: user.role,
    ...(options?.demoSession === true ? { demo: true } : {}),
  };
  return jwt.sign(payload, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn as jwt.SignOptions['expiresIn'],
  });
}

export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const authorization = req.header('authorization');
    if (authorization == null || !authorization.startsWith('Bearer ')) {
      throw unauthorizedError('يجب تسجيل الدخول أولاً');
    }
    const token = authorization.slice('Bearer '.length).trim();
    let payload: JwtPayload;
    try {
      payload = jwt.verify(token, env.jwtSecret) as JwtPayload;
    } catch {
      throw unauthorizedError('انتهت صلاحية جلسة الدخول، سجّل الدخول من جديد');
    }
    // Lean + no password hash: this lookup runs on EVERY authenticated
    // request, so it stays as cheap as possible.
    const user = await UserModel.findById(payload.sub).select('-passwordHash').lean();
    if (user == null || !user.isActive) {
      throw unauthorizedError('الحساب غير موجود أو تم إيقافه');
    }
    const authReq = req as AuthenticatedRequest;
    const dto = toUserDTO(user);
    if (payload.demo === true) {
      // Demo session: report the account as ready-to-use so neither the
      // client nor requirePasswordChanged sends the visitor to the forced
      // password-change flow. The stored flag itself is untouched.
      authReq.demoSession = true;
      dto.mustChangePassword = false;
    }
    authReq.user = dto;
    next();
  } catch (err) {
    next(err);
  }
}

/** Blocks data routes until a seeded/temporary password has been replaced. */
export function requirePasswordChanged(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const authReq = req as AuthenticatedRequest;
  if (authReq.demoSession === true) {
    next();
    return;
  }
  const { user } = authReq;
  if (user.mustChangePassword) {
    next(
      new AppError(
        403,
        'PASSWORD_CHANGE_REQUIRED',
        'يجب تغيير كلمة المرور المؤقتة قبل استخدام المنصة',
      ),
    );
    return;
  }
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const { user } = req as AuthenticatedRequest;
    if (!roles.includes(user.role)) {
      next(forbiddenError());
      return;
    }
    next();
  };
}

// Login throttling keyed by IP + normalized identifier (contract: 10 requests
// per 15 minutes). The factory exists so tests can mount a tighter limit
// without waiting out the production window.
export function createLoginRateLimiter(maxRequests = 10) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: maxRequests,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => {
      const identifier =
        typeof req.body?.identifier === 'string' ? req.body.identifier.trim().toLowerCase() : '';
      return `${ipKeyGenerator(req.ip ?? '')}:${identifier}`;
    },
    handler: (_req, res) => {
      res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          messageAr: 'محاولات دخول كثيرة جداً — انتظر قليلاً ثم حاول مرة أخرى',
          details: [],
        },
      });
    },
  });
}

export const loginRateLimiter = createLoginRateLimiter();
