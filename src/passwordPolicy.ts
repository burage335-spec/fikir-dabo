export interface PasswordPolicyStatus {
  valid: boolean;
  minLength: boolean;
  hasUppercase: boolean;
  hasLowercase: boolean;
  hasNumeric: boolean;
  hasSpecial: boolean;
  noWhitespace: boolean;
  error?: string;
}

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_SPECIAL_CHAR_REGEX = /[^A-Za-z0-9\s]/;

export function evaluatePasswordPolicy(password: string): PasswordPolicyStatus {
  const pw = typeof password === 'string' ? password : '';
  const minLength = pw.length >= PASSWORD_MIN_LENGTH;
  const hasUppercase = /[A-Z]/.test(pw);
  const hasLowercase = /[a-z]/.test(pw);
  const hasNumeric = /[0-9]/.test(pw);
  const hasSpecial = PASSWORD_SPECIAL_CHAR_REGEX.test(pw);
  const noWhitespace = !/\s/.test(pw);

  const missing: string[] = [];
  if (!minLength) missing.push(`at least ${PASSWORD_MIN_LENGTH} characters`);
  if (!hasUppercase) missing.push('an uppercase letter (A-Z)');
  if (!hasLowercase) missing.push('a lowercase letter (a-z)');
  if (!hasNumeric) missing.push('a numeric digit (0-9)');
  if (!hasSpecial) missing.push('a special character (!@#$%&*-_?)');
  if (!noWhitespace) missing.push('no spaces');

  const valid = missing.length === 0;
  return {
    valid,
    minLength,
    hasUppercase,
    hasLowercase,
    hasNumeric,
    hasSpecial,
    noWhitespace,
    ...(valid ? {} : { error: `Password must contain ${missing.join(', ')}.` }),
  };
}
