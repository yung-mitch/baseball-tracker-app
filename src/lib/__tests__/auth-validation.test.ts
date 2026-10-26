import {
  MIN_PASSWORD_LENGTH,
  validateEmail,
  validateNewPassword,
  validateSignUp,
} from '@/lib/auth-validation';

const valid = {
  displayName: 'Pat Coach',
  email: 'pat@example.test',
  password: 'secret1',
  confirmPassword: 'secret1',
};

describe('validateSignUp', () => {
  it('accepts a complete, matching form', () => {
    expect(validateSignUp(valid)).toBeNull();
  });

  it('requires a display name once trimmed', () => {
    expect(validateSignUp({ ...valid, displayName: '   ' })).toBe('Enter your name.');
    expect(validateSignUp({ ...valid, displayName: '' })).toBe('Enter your name.');
  });

  it('rejects a display name over 60 characters but accepts exactly 60', () => {
    expect(validateSignUp({ ...valid, displayName: 'a'.repeat(61) })).toBe(
      'Name must be 60 characters or fewer.'
    );
    expect(validateSignUp({ ...valid, displayName: ` ${'a'.repeat(60)} ` })).toBeNull();
  });

  it('requires an email', () => {
    expect(validateSignUp({ ...valid, email: '  ' })).toBe('Enter your email.');
  });

  it('requires a password of at least the minimum length', () => {
    expect(MIN_PASSWORD_LENGTH).toBe(6);
    expect(validateSignUp({ ...valid, password: '12345', confirmPassword: '12345' })).toBe(
      'Password must be at least 6 characters.'
    );
    expect(validateSignUp({ ...valid, password: '123456', confirmPassword: '123456' })).toBeNull();
  });

  it('requires the confirmation to match', () => {
    expect(validateSignUp({ ...valid, confirmPassword: 'secret2' })).toBe('Passwords do not match.');
  });
});

describe('validateEmail', () => {
  it('requires a non-blank email', () => {
    expect(validateEmail('')).toBe('Enter your email.');
    expect(validateEmail('   ')).toBe('Enter your email.');
    expect(validateEmail('pat@example.test')).toBeNull();
    expect(validateEmail('  pat@example.test  ')).toBeNull();
  });

  it('checks the shape: one @, a dot in the domain, no spaces', () => {
    const problem = 'Enter a valid email address.';
    expect(validateEmail('pat')).toBe(problem);
    expect(validateEmail('pat@example')).toBe(problem);
    expect(validateEmail('pat@@example.test')).toBe(problem);
    expect(validateEmail('@example.test')).toBe(problem);
    expect(validateEmail('pa t@example.test')).toBe(problem);
    expect(validateEmail('pat@exa mple.test')).toBe(problem);
  });
});

describe('validateNewPassword', () => {
  it('needs at least the minimum length', () => {
    expect(
      validateNewPassword({ password: 'a'.repeat(MIN_PASSWORD_LENGTH - 1), confirmPassword: 'x' })
    ).toBe(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  });

  it('needs a matching confirmation', () => {
    expect(validateNewPassword({ password: 'secret1', confirmPassword: 'secret2' })).toBe(
      'Passwords do not match.'
    );
  });

  it('accepts a long enough, confirmed password', () => {
    expect(validateNewPassword({ password: 'secret1', confirmPassword: 'secret1' })).toBeNull();
  });
});
