/**
 * Declares the Android foreground service that keeps NAVI-SYNC's safety checks running during a shift
 * (react-native-background-actions provides the service; this adds what Android 14+ requires).
 *
 * Type "specialUse", not "dataSync": Android 15 stops dataSync services after 6 hours a day, shorter than
 * many shifts. specialUse has no such limit but must state its purpose (below) and, if the app is ever
 * published on Google Play, be justified in the Play Console declaration.
 */
const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins');

const SERVICE = 'com.asterinet.react.bgactions.RNBackgroundActionsTask';
const PURPOSE =
  'Worker safety during a shift: sends a check-in to the site safety server every 5 minutes, uploads SOS ' +
  'messages saved while out of signal, and warns the worker when the phone has lost contact.';
const PERMISSIONS = [
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_SPECIAL_USE',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.VIBRATE',
  'android.permission.WAKE_LOCK',
];

module.exports = function withShiftSafetyService(config) {
  config = AndroidConfig.Permissions.withPermissions(config, PERMISSIONS);
  return withAndroidManifest(config, (cfg) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(cfg.modResults);
    app.service = (app.service ?? []).filter((s) => s.$['android:name'] !== SERVICE);
    app.service.push({
      $: {
        'android:name': SERVICE,
        'android:exported': 'false',
        'android:foregroundServiceType': 'specialUse',
      },
      property: [{ $: { 'android:name': 'android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE', 'android:value': PURPOSE } }],
    });
    return cfg;
  });
};
