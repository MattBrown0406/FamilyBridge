const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// @supabase/supabase-js does a dynamic import('@opentelemetry/api') for optional
// telemetry. Metro treats it as a hard dependency. Stub it out so the web build works.
const originalResolver = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  // Never bundle the checkout probe or its SDK in release, iOS or web.
  if (moduleName === '../../phone-test/Panel' &&
      (platform !== 'android' || context.dev !== true || process.env.EXPO_PUBLIC_FB_PHONE_TEST !== '1')) {
    return { type: 'empty' };
  }
  if (moduleName === '@opentelemetry/api') {
    return { type: 'empty' };
  }
  if (originalResolver) {
    return originalResolver(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
