// EAS uses local versioning. Supply a verified, unused Google Play code at build time.
// Reading config for iOS, web and local Android debug must not allocate a Play version.
module.exports = ({ config }) => {
  const raw = process.env.EAS_BUILD_PLATFORM === 'ios' ? undefined : process.env.ANDROID_VERSION_CODE;
  const storeBuild = process.env.EAS_BUILD_PLATFORM === 'android' &&
    process.env.EAS_BUILD_PROFILE === 'production';
  if (storeBuild || raw !== undefined) {
    if (!raw || !/^[1-9][0-9]*$/.test(raw) || Number(raw) > 2100000000) {
      throw new Error('Set ANDROID_VERSION_CODE to a verified, unused Google Play version code.');
    }
  }
  // EAS file variable, never an inline Firebase object or a service-account key.
  const file = process.env.EAS_BUILD_PLATFORM === 'ios' ? undefined : process.env.GOOGLE_SERVICES_JSON?.trim();
  if (file && ((!file.startsWith('/') && !/\.json$/i.test(file)) || /[{}\r\n]/.test(file))) {
    throw new Error('GOOGLE_SERVICES_JSON must be a path to the Firebase Android client JSON file.');
  }
  return {
    ...config,
    extra: { ...config.extra, androidPushConfigured: !!file },
    android: {
      ...config.android,
      ...(raw ? { versionCode: Number(raw) } : {}),
      ...(file ? { googleServicesFile: file } : {}),
    },
    plugins: [...config.plugins, './plugins/withAndroidReleaseGuard'],
  };
};
