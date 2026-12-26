import { existsSync } from 'node:fs';

// E2E connects to the Neon dev branch
if (existsSync('.env')) process.loadEnvFile('.env');
// Never mail from tests: suites get the log mailer
delete process.env.RESEND_API_KEY;
// Suites expect no image URLs unless they set a base
delete process.env.ASSET_BASE_URL;
// Suites share one IP; the rate-limit suite opts in
process.env.RATE_LIMITS_ENABLED = 'false';
// As dev: the real split; tier suites override it
process.env.PRO_ENABLED = 'true';
