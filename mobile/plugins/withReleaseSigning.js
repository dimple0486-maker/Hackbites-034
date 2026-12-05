/**
 * Release signing for local Android builds (APK and AAB), without putting any secret in the repository.
 *
 * Put these four lines in %USERPROFILE%\.gradle\gradle.properties (outside the project):
 *   NAVISYNC_UPLOAD_STORE_FILE=C:/keys/navisync-upload.jks
 *   NAVISYNC_UPLOAD_STORE_PASSWORD=...
 *   NAVISYNC_UPLOAD_KEY_ALIAS=navisync-upload
 *   NAVISYNC_UPLOAD_KEY_PASSWORD=...
 *
 * If they are missing, a release build stops with a clear message instead of quietly signing with the
 * public debug key (which Expo's template would otherwise do). Debug builds are unaffected.
 */
const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// navisync-release-signing';

const SIGNING = `
    ${MARKER}
    signingConfigs {
        release {
            if (project.hasProperty('NAVISYNC_UPLOAD_STORE_FILE')) {
                storeFile file(NAVISYNC_UPLOAD_STORE_FILE)
                storePassword NAVISYNC_UPLOAD_STORE_PASSWORD
                keyAlias NAVISYNC_UPLOAD_KEY_ALIAS
                keyPassword NAVISYNC_UPLOAD_KEY_PASSWORD
            }
        }
    }`;

const GUARD = `
${MARKER}-guard
gradle.taskGraph.whenReady { graph ->
    def releasing = graph.allTasks.any { it.name.toLowerCase().contains('release') && it.project == project }
    if (releasing && !project.hasProperty('NAVISYNC_UPLOAD_STORE_FILE')) {
        throw new GradleException("Release signing is not configured. Add NAVISYNC_UPLOAD_STORE_FILE, " +
            "NAVISYNC_UPLOAD_STORE_PASSWORD, NAVISYNC_UPLOAD_KEY_ALIAS and NAVISYNC_UPLOAD_KEY_PASSWORD to " +
            "~/.gradle/gradle.properties (see mobile/README.md). Refusing to sign a release with the debug key.")
    }
}
`;

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let src = cfg.modResults.contents;
    if (src.includes(MARKER)) return cfg;
    // Add the release signing config next to the template's debug one.
    src = src.replace(/(\n\s*signingConfigs\s*\{)/, `${SIGNING}\n    signingConfigs {`);
    // The release build type must use it (the template points it at the debug key).
    src = src.replace(
      /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/,
      '$1signingConfig signingConfigs.release',
    );
    cfg.modResults.contents = src + GUARD;
    return cfg;
  });
};
