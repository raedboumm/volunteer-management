import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PASSWORD_MIN_LENGTH,
  validateBootstrapAdminEnv,
  validatePasswordPolicy,
} from './password.ts';

test('validatePasswordPolicy enforces length, character classes, and whitespace boundaries', () => {
  assert.equal(validatePasswordPolicy('').valid, false);
  assert.equal(validatePasswordPolicy('Short1!').valid, false);
  assert.equal(validatePasswordPolicy('alllowercase123!').valid, false);
  assert.equal(validatePasswordPolicy('ALLUPPERCASE123!').valid, false);
  assert.equal(validatePasswordPolicy('NoDigitsPassword!').valid, false);
  assert.equal(validatePasswordPolicy('NoSpecialChar123').valid, false);
  assert.equal(validatePasswordPolicy(' LeadingSpace12!').valid, false);
  assert.equal(validatePasswordPolicy('TrailingSpace12! ').valid, false);
  assert.equal(validatePasswordPolicy('StaffUser#2026', 'staffuser#2026').valid, false);
  assert.equal(validatePasswordPolicy('StaffUser#2026', 'STAFFUSER#2026').valid, false);

  const valid = validatePasswordPolicy('ValidPass#2026', 'other.user');
  assert.equal(valid.valid, true);
  assert.equal(PASSWORD_MIN_LENGTH, 12);
});

test('validateBootstrapAdminEnv requires valid username and initial password without leaking password', () => {
  const missing = validateBootstrapAdminEnv('', '');
  assert.equal(missing.valid, false);

  const badUser = validateBootstrapAdminEnv('ab', 'InitialTemp99!');
  assert.equal(badUser.valid, false);

  const shortPass = validateBootstrapAdminEnv('firstadmin', '1234567');
  assert.equal(shortPass.valid, false);
  if (!shortPass.valid) {
    assert.equal(shortPass.error.includes('1234567'), false);
  }

  const ok = validateBootstrapAdminEnv('First.Admin', 'InitialTemp99!');
  assert.equal(ok.valid, true);
  if (ok.valid) {
    assert.equal(ok.username, 'first.admin');
    assert.equal(ok.password, 'InitialTemp99!');
  }
});

test('validateBootstrapAdminEnv applies the full password policy, not just a minimum length', () => {
  // 8+ characters but weak: previously accepted, must now be rejected
  for (const weak of ['alllowercase123', 'ALLUPPERCASE123!', 'NoDigitsPassword!', 'Short1!a', 'password']) {
    const result = validateBootstrapAdminEnv('firstadmin', weak);
    assert.equal(result.valid, false, `expected "${weak}" to be rejected`);
    if (!result.valid) {
      assert.equal(result.error.includes(weak), false);
    }
  }

  // Password equal to the username is rejected
  assert.equal(validateBootstrapAdminEnv('Admin#Pass2026', 'Admin#Pass2026').valid, false);

  // Leading/trailing whitespace is rejected
  assert.equal(validateBootstrapAdminEnv('firstadmin', ' InitialTemp99!').valid, false);
});

test('validateBootstrapAdminEnv rejects the unedited .env.example placeholders', () => {
  const placeholderBoth = validateBootstrapAdminEnv(
    'CHANGE_ME_ADMIN_USERNAME',
    'CHANGE_ME_INITIAL_PASSWORD'
  );
  assert.equal(placeholderBoth.valid, false);

  // A real username with a placeholder password, and the reverse
  assert.equal(validateBootstrapAdminEnv('firstadmin', 'Change_Me#Initial99').valid, false);
  assert.equal(validateBootstrapAdminEnv('change_me_admin', 'InitialTemp99!').valid, false);

  // Passwords that merely contain similar words are still fine
  assert.equal(validateBootstrapAdminEnv('firstadmin', 'ChangedMind#2026x').valid, true);
});
