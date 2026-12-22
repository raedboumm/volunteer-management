export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

export const PASSWORD_POLICY_HINT =
  'يجب أن تتكون كلمة المرور من 12 حرفاً على الأقل، وتحتوي على أحرف إنجليزية كبيرة وصغيرة وأرقام ورموز خاصة، وألا تطابق اسم المستخدم أو تبدأ/تنتهي بمسافة.';

export function validatePasswordPolicy(
  password: unknown,
  username?: string
): { valid: true } | { valid: false; error: string } {
  if (typeof password !== 'string' || password.length === 0) {
    return { valid: false, error: 'كلمة المرور مطلوبة.' };
  }
  if (password.trim() !== password) {
    return { valid: false, error: 'لا يمكن أن تبدأ كلمة المرور أو تنتهي بمسافة.' };
  }
  if (password.length < PASSWORD_MIN_LENGTH) {
    return {
      valid: false,
      error: `يجب أن تتكون كلمة المرور من ${PASSWORD_MIN_LENGTH} حرفاً على الأقل.`,
    };
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return {
      valid: false,
      error: `يجب ألا تتجاوز كلمة المرور ${PASSWORD_MAX_LENGTH} حرفاً.`,
    };
  }
  if (username && username.trim() && password.toLowerCase() === username.trim().toLowerCase()) {
    return {
      valid: false,
      error: 'لا يمكن أن تطابق كلمة المرور اسم المستخدم.',
    };
  }
  if (
    !/[A-Z]/.test(password) ||
    !/[a-z]/.test(password) ||
    !/[0-9]/.test(password) ||
    !/[^A-Za-z0-9\s]/.test(password)
  ) {
    return {
      valid: false,
      error:
        'يجب أن تحتوي كلمة المرور على حرف إنجليزي كبير وحرف صغير ورقم ورمز خاص على الأقل.',
    };
  }
  return { valid: true };
}

// `.env.example` ships CHANGE_ME_* placeholders; refuse to bootstrap with them.
const BOOTSTRAP_PLACEHOLDER_PATTERN = /change[_\-\s]?me/i;

export function validateBootstrapAdminEnv(
  rawUsername: unknown,
  rawPassword: unknown
): { valid: true; username: string; password: string } | { valid: false; error: string } {
  const username = typeof rawUsername === 'string' ? rawUsername.trim().toLowerCase() : '';
  const password = typeof rawPassword === 'string' ? rawPassword : '';

  if (!username || !password) {
    return {
      valid: false,
      error:
        'جدول المستخدمين فارغ ويجب تعيين متغيري البيئة BOOTSTRAP_ADMIN_USERNAME و BOOTSTRAP_ADMIN_PASSWORD لإنشاء حساب الأدمن الأول.',
    };
  }
  if (BOOTSTRAP_PLACEHOLDER_PATTERN.test(username) || BOOTSTRAP_PLACEHOLDER_PATTERN.test(password)) {
    return {
      valid: false,
      error:
        'قيمة BOOTSTRAP_ADMIN_USERNAME أو BOOTSTRAP_ADMIN_PASSWORD ما زالت قيمة المثال (CHANGE_ME). عيّن قيماً حقيقية في بيئة التشغيل قبل أول تشغيل.',
    };
  }
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
    return {
      valid: false,
      error:
        'قيمة BOOTSTRAP_ADMIN_USERNAME غير صالحة (يجب أن تتكون من 3 إلى 32 حرفاً إنجليزياً صغيراً أو أرقاماً أو نقطة أو شرطة).',
    };
  }
  const passwordCheck = validatePasswordPolicy(password, username);
  if (!passwordCheck.valid) {
    return {
      valid: false,
      error: `قيمة BOOTSTRAP_ADMIN_PASSWORD غير صالحة: ${passwordCheck.error}`,
    };
  }

  return { valid: true, username, password };
}
