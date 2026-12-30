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
  return {
    ...config,
    android: { ...config.android, ...(raw ? { versionCode: Number(raw) } : {}) },
    plugins: [...config.plugins, './plugins/withAndroidReleaseGuard'],
  };
};
