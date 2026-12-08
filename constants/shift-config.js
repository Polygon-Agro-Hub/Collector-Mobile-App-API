// Backend constants for End Shift Request feature

// Contact numbers to receive SMS when a Collection Centre requests to end shift
const END_SHIFT_REQ_SMS_CONTACTS_BY_ENV = {
  development: [
    "+94713747929", // QA Hashini - Polygon
    "+94779994374", // Dev Avishka
  ],
  uat: [
    "+94713747929", // QA Hashini - Polygon
    "+94779994374", // Dev Avishka
  ],
  production: [
    "+94779994374", // Dev Avishka
    "+94773243039", // Dimuthi - Polygon
  ],
};

const normalizeEnvName = (value) => {
  const normalized = String(value || "").trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === "prod" || normalized === "production") return "production";
  if (normalized === "uat" || normalized === "staging") return "uat";
  if (normalized === "dev" || normalized === "development" || normalized === "local") {
    return "development";
  }
  return null;
};

/**
 * Resolve runtime environment ("development" | "uat" | "production").
 * Note: Vercel dev/UAT/prod pipelines all run `vercel --prod` (so NODE_ENV is "production" in all 3),
 * so we check explicit env vars, host/Vercel URLs, git branch, and configured service URLs first.
 */
const resolveShiftEnvironment = (requestHost = "") => {
  const explicitEnv = normalizeEnvName(
    process.env.APP_ENV || process.env.ENVIRONMENT
  );
  if (explicitEnv) return explicitEnv;

  const hostCandidates = [
    requestHost,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
    process.env.VERCEL_URL,
  ]
    .filter(Boolean)
    .map((v) => String(v).toLowerCase());

  for (const host of hostCandidates) {
    if (host.includes("-prod.") || host.includes("collector-api-prod")) {
      return "production";
    }
    if (host.includes("-uat.") || host.includes("uat.")) {
      return "uat";
    }
    if (
      host.includes("localhost") ||
      host.includes("127.0.0.1") ||
      host.includes("collector-api.polygonagro.com")
    ) {
      return "development";
    }
  }

  const gitBranch = String(process.env.VERCEL_GIT_COMMIT_REF || "").toLowerCase();
  if (gitBranch === "main" || gitBranch === "master") return "production";
  if (gitBranch === "uat") return "uat";
  if (gitBranch.startsWith("dev")) return "development";

  const transporterUrl = String(process.env.TRANSPORTER_API_URL || "").toLowerCase();
  const polygonUrl = String(process.env.POLYGON_API_URL || "").toLowerCase();
  const salesdashUrl = String(process.env.SALESDASH_API_URL || "").toLowerCase();

  if (
    transporterUrl.includes("-uat") ||
    polygonUrl.includes("uat-") ||
    salesdashUrl.includes("-uat")
  ) {
    return "uat";
  }

  if (
    transporterUrl.includes("-prod") ||
    /^https?:\/\/mob-api\.polygon\.lk(\/|$)/.test(polygonUrl) ||
    /^https?:\/\/polygonagro\.com(\/|$)/.test(salesdashUrl)
  ) {
    return "production";
  }

  if (
    polygonUrl.includes("dev-") ||
    salesdashUrl.includes("://dev.")
  ) {
    return "development";
  }

  return "development";
};

const getEndShiftSmsContacts = (requestHost = "") => {
  const env = resolveShiftEnvironment(requestHost);
  return END_SHIFT_REQ_SMS_CONTACTS_BY_ENV[env] || END_SHIFT_REQ_SMS_CONTACTS_BY_ENV.development;
};

const END_SHIFT_REQ_SMS_CONTACTS = getEndShiftSmsContacts();
const END_SHIFT_REQ_SMS_CONTACT = END_SHIFT_REQ_SMS_CONTACTS[0];

// Allowed time window in Asia/Colombo (UTC+05:30): 12:01 PM to 12:00 AM (23:59)
const SHIFT_WINDOW_START_HOUR = 12;
const SHIFT_WINDOW_START_MINUTE = 1;

module.exports = {
  END_SHIFT_REQ_SMS_CONTACT,
  END_SHIFT_REQ_SMS_CONTACTS,
  END_SHIFT_REQ_SMS_CONTACTS_BY_ENV,
  resolveShiftEnvironment,
  getEndShiftSmsContacts,
  SHIFT_WINDOW_START_HOUR,
  SHIFT_WINDOW_START_MINUTE,
};
