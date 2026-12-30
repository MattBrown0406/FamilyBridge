const { withAppBuildGradle } = require('expo/config-plugins');

// Local Gradle builds can bypass EAS profile checks. Check the generated value again
// before a release build, including after a previous debug prebuild.
module.exports = (config) => withAppBuildGradle(config, (mod) => {
  if (mod.modResults.language !== 'groovy') throw new Error('Unsupported Android build script');
  const marker = '// FamilyBridge Android release guard';
  if (!mod.modResults.contents.includes(marker)) {
    mod.modResults.contents += `
${marker}
def familyBridgeVersion = providers.environmentVariable("ANDROID_VERSION_CODE")
def familyBridgeGeneratedCode = android.defaultConfig.versionCode
tasks.matching { it.name == "preReleaseBuild" }.configureEach {
    doFirst {
        def supplied = familyBridgeVersion.orNull
        if (!supplied || !(supplied ==~ /[1-9][0-9]{0,9}/) ||
            supplied.toLong() > 2100000000L || supplied != familyBridgeGeneratedCode.toString()) {
            throw new GradleException("Set ANDROID_VERSION_CODE to a verified Play code and regenerate Android.")
        }
    }
}
`;
  }
  return mod;
});
