export const MIN_PASSWORD_LENGTH = 6;
/** Mirrors the DB rule on profiles.display_name (trimmed, 1-60 chars). */
export const MAX_DISPLAY_NAME_LENGTH = 60;

export type SignUpFields = {
  displayName: string;
  email: string;
  password: string;
  confirmPassword: string;
};

/** A minimal shape check: one @, a dot in the domain, no spaces. The server decides the rest. */
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The first problem with an email field, or null when it is usable. */
export function validateEmail(email: string): string | null {
  const trimmed = email.trim();
  if (!trimmed) return 'Enter your email.';
  return EMAIL_PATTERN.test(trimmed) ? null : 'Enter a valid email address.';
}

/** The first problem with a new password and its confirmation (sign-up, password reset). */
export function validateNewPassword(fields: {
  password: string;
  confirmPassword: string;
}): string | null {
  if (fields.password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  if (fields.password !== fields.confirmPassword) return 'Passwords do not match.';
  return null;
}

/** The first problem with the sign-up form, or null when it can be submitted. */
export function validateSignUp(fields: SignUpFields): string | null {
  const name = fields.displayName.trim();
  if (!name) return 'Enter your name.';
  if (name.length > MAX_DISPLAY_NAME_LENGTH) {
    return `Name must be ${MAX_DISPLAY_NAME_LENGTH} characters or fewer.`;
  }
  const emailProblem = validateEmail(fields.email);
  if (emailProblem) return emailProblem;
  return validateNewPassword(fields);
}
