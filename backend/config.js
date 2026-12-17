
require('dotenv').config();

const { z } = require('zod');

const configSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3001),

  FRONTEND_ORIGIN: z.string().url().refine((value) => {
    try {
      const parsed = new URL(value);
      return parsed.origin === value;
    } catch {
      return false;
    }
  }, 'FRONTEND_ORIGIN must be an origin only, without a path.'),

  MAX_SESSIONS: z.coerce.number().int().min(1).max(2).default(2),

  MAX_TABS_PER_SESSION: z.coerce.number().int().min(1).max(10).default(8),

  SESSION_TTL_MS: z.coerce.number().int().min(60000).max(86400000).default(3600000),

  // Inactivity cleanup is separate from the absolute session lifetime.
  IDLE_TIMEOUT_MS: z.coerce.number().int().min(300000).max(43200000).default(1800000),
});

const result = configSchema.safeParse(process.env);

if (!result.success) {
  console.error('Invalid environment configuration:');
  console.error(result.error.issues);
  process.exit(1);
}

module.exports = result.data;
