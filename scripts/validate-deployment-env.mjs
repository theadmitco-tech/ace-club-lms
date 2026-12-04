const requiredVariables = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'NEXT_PUBLIC_SITE_URL',
];

const deploymentEnvironment = process.env.VERCEL_ENV;

if (deploymentEnvironment && !['preview', 'production', 'development'].includes(deploymentEnvironment)) {
  console.error('Unknown Vercel environment; deployment refused.');
  process.exit(1);
}

if (!deploymentEnvironment) {
  console.log('Deployment environment validation skipped outside Vercel.');
  process.exit(0);
}

const missingVariables = requiredVariables.filter(
  (name) => !process.env[name]?.trim(),
);

if (missingVariables.length > 0) {
  console.error(
    `Missing required ${deploymentEnvironment} environment variables: ${missingVariables.join(', ')}`,
  );
  process.exit(1);
}

const expectedProjects = {
  preview: {
    supabaseHost: 'eyphkkginlgoaxflauog.supabase.co',
  },
  development: {
    supabaseHost: 'eyphkkginlgoaxflauog.supabase.co',
  },
  production: {
    supabaseHost: 'owmlxsnzogfapotmjrqk.supabase.co',
    siteOrigin: 'https://aceclub.theadmitco.com',
  },
};

const expected = expectedProjects[deploymentEnvironment];

if (expected) {
  let supabaseUrl;
  let siteUrl;

  try {
    supabaseUrl = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);
    siteUrl = new URL(process.env.NEXT_PUBLIC_SITE_URL);
  } catch {
    console.error(
      `Invalid URL in the ${deploymentEnvironment} deployment environment.`,
    );
    process.exit(1);
  }

  const hasOriginOnly = (url) => !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash;
  const localSite = deploymentEnvironment === 'development' && ['localhost', '127.0.0.1', '[::1]'].includes(siteUrl.hostname);
  if (supabaseUrl.protocol !== 'https:' || supabaseUrl.port || !hasOriginOnly(supabaseUrl)
    || !hasOriginOnly(siteUrl) || (siteUrl.protocol !== 'https:' && !(localSite && siteUrl.protocol === 'http:'))) {
    console.error('Deployment URLs must be valid environment origins without credentials, paths, queries or fragments.');
    process.exit(1);
  }

  if (supabaseUrl.hostname !== expected.supabaseHost) {
    console.error(
      `Refusing ${deploymentEnvironment} build: NEXT_PUBLIC_SUPABASE_URL targets the wrong Supabase project.`,
    );
    process.exit(1);
  }

  if (expected.siteOrigin && siteUrl.origin !== expected.siteOrigin) {
    console.error(
      `Refusing Production build: NEXT_PUBLIC_SITE_URL must be ${expected.siteOrigin}.`,
    );
    process.exit(1);
  }
}

// Supabase keys must not provably belong to another project or slot. A secret key in the
// public slot would ship to every browser. Formats that carry no project cannot be checked
// here; Supabase still rejects them against another project.
const keyProject = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split('.')[0];
const keyClaims = (key) => {
  const parts = key.trim().split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(base64 + '='.repeat((4 - base64.length % 4) % 4)));
  } catch { return null; }
};
const keyMismatch = (key, role) => {
  const value = key.trim();
  if (value.startsWith('sb_secret_')) return role !== 'service_role';
  if (value.startsWith('sb_publishable_')) return role !== 'anon';
  const claims = keyClaims(value);
  return !!claims && (claims.ref !== keyProject || claims.role !== role);
};
if (keyMismatch(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, 'anon')
  || keyMismatch(process.env.SUPABASE_SERVICE_ROLE_KEY, 'service_role')
  || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY.trim() === process.env.SUPABASE_SERVICE_ROLE_KEY.trim()) {
  console.error('Supabase keys do not match NEXT_PUBLIC_SUPABASE_URL or are in the wrong slot; a server key must never be public.');
  process.exit(1);
}

const productionSite = expectedProjects.production.siteOrigin;
if (deploymentEnvironment !== 'production') {
  if (new URL(process.env.NEXT_PUBLIC_SITE_URL).origin === productionSite
    || process.env.V2_CHECKOUT_LIVE_ENABLED === 'true' || process.env.V2_PRODUCTION_RELEASE_ENABLED === 'true'
    || Object.entries(process.env).some(([key, value]) => key.startsWith('V2_RAZORPAY_LIVE_') && value?.trim())) {
    console.error('Production origins, release flags and V2 Live Mode credentials are excluded from Preview and development.');
    process.exit(1);
  }
  if (process.env.V2_RAZORPAY_TEST_KEY_ID?.trim() && !/^rzp_test_[A-Za-z0-9]+$/.test(process.env.V2_RAZORPAY_TEST_KEY_ID)) {
    console.error('The V2 Test Mode key identifier is invalid.');
    process.exit(1);
  }
  if (process.env.V2_CHECKOUT_TEST_ENABLED === 'true'
    && (!/^rzp_test_[A-Za-z0-9]+$/.test(process.env.V2_RAZORPAY_TEST_KEY_ID ?? '')
      || (process.env.V2_RAZORPAY_TEST_KEY_SECRET?.trim().length ?? 0) < 16
      || (process.env.V2_RAZORPAY_TEST_WEBHOOK_SECRET?.trim().length ?? 0) < 32)) {
    console.error('Enabled V2 Test Mode checkout requires its dedicated API and webhook configuration.');
    process.exit(1);
  }
} else {
  const releaseFlag = process.env.V2_PRODUCTION_RELEASE_ENABLED;
  const featureFlags = ['V2_TEMPLATE_AUTHORING_ENABLED', 'V2_BATCH_AUTHORING_ENABLED', 'V2_STUDENT_SCHEDULE_ENABLED',
    'V2_LEARNING_DELIVERY_ENABLED', 'V2_CONTENT_PUBLISHING_ENABLED'];
  if (releaseFlag !== undefined && releaseFlag !== '' && releaseFlag !== 'true' && releaseFlag !== 'false') {
    console.error('V2_PRODUCTION_RELEASE_ENABLED must be exactly true or false.');
    process.exit(1);
  }
  // Test Mode checkout and its credentials never run in Production.
  if (process.env.V2_CHECKOUT_TEST_ENABLED === 'true'
    || Object.entries(process.env).some(([key, value]) => key.startsWith('V2_RAZORPAY_TEST_') && value?.trim())) {
    console.error('V2 Test Mode checkout and its credentials are excluded from Production.');
    process.exit(1);
  }
  // Live checkout needs the master release flag and its complete dedicated Live Mode configuration.
  if (process.env.V2_CHECKOUT_LIVE_ENABLED === 'true' && (releaseFlag !== 'true'
    || !/^rzp_live_[A-Za-z0-9]+$/.test(process.env.V2_RAZORPAY_LIVE_KEY_ID ?? '')
    || (process.env.V2_RAZORPAY_LIVE_KEY_SECRET?.trim().length ?? 0) < 16
    || (process.env.V2_RAZORPAY_LIVE_WEBHOOK_SECRET?.trim().length ?? 0) < 32)) {
    console.error('V2 Live Mode checkout requires V2_PRODUCTION_RELEASE_ENABLED=true and its dedicated Live API and webhook configuration.');
    process.exit(1);
  }
  for (const key of ['V2_CHECKOUT_LIVE_ENABLED', 'V2_CHECKOUT_NEW_ORDERS_PAUSED']) {
    const value = process.env[key];
    if (value !== undefined && value !== '' && value !== 'true' && value !== 'false') {
      console.error(`${key} must be exactly true or false.`);
      process.exit(1);
    }
  }
  // Students need a way to reach the programme team; the Help page has no fallback contact.
  if (releaseFlag === 'true' && !process.env.V2_SUPPORT_EMAIL?.trim() && !process.env.V2_SUPPORT_PHONE?.trim()) {
    console.error('Releasing V2 in Production requires V2_SUPPORT_EMAIL or V2_SUPPORT_PHONE for the student Help page.');
    process.exit(1);
  }
  // Feature flags alone cannot authorize a release; they take effect only with the master release flag.
  if (releaseFlag !== 'true' && featureFlags.some(key => process.env[key] === 'true')) {
    console.error('V2 feature flags require V2_PRODUCTION_RELEASE_ENABLED=true in Production; Preview flags cannot authorize a release.');
    process.exit(1);
  }
}

console.log(
  `Required ${deploymentEnvironment} environment variables are present and environment URLs are correctly separated.`,
);
