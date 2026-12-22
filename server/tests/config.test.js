import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const config = fileURLToPath(new URL('../config/env.js', import.meta.url));
function validate(id, secret, refresh = 'b'.repeat(48)) {
  return spawnSync(process.execPath, [config], { encoding: 'utf8', env: {
    ...process.env, NODE_ENV: 'production', JWT_ACCESS_SECRET: 'a'.repeat(48), JWT_REFRESH_SECRET: refresh,
    RAZORPAY_KEY_ID: id, RAZORPAY_KEY_SECRET: secret,
  } });
}

test.each([['rzp_live_invalid', 'fixture-secret'], ['rzp_test_fixture', ''], ['', 'fixture-secret']])(
  'rejects incompatible payment settings for %s', (id, secret) => {
    const result = validate(id, secret);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('RAZORPAY_KEY_ID');
    expect(result.stderr).not.toContain('fixture-secret');
  },
);

test('production supports simulation and test pairs with separate signing secrets', () => {
  expect(validate('', '').status).toBe(0);
  expect(validate('rzp_test_fixture', 'fixture-secret').status).toBe(0);
  expect(validate('', '', 'a'.repeat(48)).status).toBe(1);
});
