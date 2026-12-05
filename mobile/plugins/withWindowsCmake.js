/**
 * Windows builds: use a CMake whose ninja can handle paths longer than 260 characters.
 *
 * Native code from node_modules (e.g. react-native-gesture-handler's codegen) is compiled into object files
 * named after the full source path. On Windows these pass 260 characters, and the ninja 1.10 bundled with the
 * Android Gradle plugin's default CMake (3.22.1) fails with "Filename longer than 260 characters".
 * CMake 3.31.6 from the Android SDK ships ninja 1.12, which handles long paths when Windows long paths are
 * enabled (HKLM\SYSTEM\CurrentControlSet\Control\FileSystem\LongPathsEnabled = 1).
 *
 * Applied only when prebuild runs on Windows. The Android Gradle plugin installs this CMake from the SDK if
 * it is missing. No effect on the app itself.
 */
const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// navisync-windows-cmake';
const CMAKE_VERSION = '3.31.6';

module.exports = function withShortNativeObjectPaths(config) {
  if (process.platform !== 'win32') return config;
  return withAppBuildGradle(config, (cfg) => {
    let src = cfg.modResults.contents;
    if (src.includes(MARKER)) return cfg;
    src = src.replace(
      /(\nandroid\s*\{)/,
      `$1
    ${MARKER}
    externalNativeBuild {
        cmake {
            version "${CMAKE_VERSION}"
        }
    }`,
    );
    cfg.modResults.contents = src;
    return cfg;
  });
};
