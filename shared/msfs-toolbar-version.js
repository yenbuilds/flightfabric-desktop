// Shared by the package builder, Electron installer and the ES2017 MSFS page.
// Raise the minimum only when an older loader can no longer serve the panel.
(function (root) {
  'use strict';
  var packageVersion = '0.14.0';
  var minimumVersion = '0.11.0';

  function isValidPackageVersion(value) {
    return typeof value === 'string' && /^\d{1,7}\.\d{1,7}\.\d{1,7}$/.test(value);
  }

  function needsUpdate(installed) {
    if (!isValidPackageVersion(installed)) return false;
    var current = installed.split('.');
    var required = minimumVersion.split('.');
    for (var i = 0; i < 3; i += 1) {
      var difference = Number(current[i]) - Number(required[i]);
      if (difference) return difference < 0;
    }
    return false;
  }

  var api = Object.freeze({ packageVersion, minimumVersion, isValidPackageVersion, needsUpdate });
  if (typeof module === 'object' && module.exports) module.exports = api;
  else Object.assign(root, { FlightFabricToolbarVersion: api });
})(this);
