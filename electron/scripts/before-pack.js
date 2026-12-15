'use strict';

const { provisionRuntime } = require('./provision-vc-runtime');
const { KOKORO_MODEL } = require('../voice/voice-model-manifest');
const { verifyKokoroModel } = require('../voice/voice-model-integrity');
const path = require('node:path');

module.exports = async context => {
  // electron-builder removes the build section from the packaged package.json.
  const { appInfo, config } = context.packager;
  config.extraMetadata = {
    ...config.extraMetadata,
    desktopIdentity: { productName: appInfo.productName, appId: appInfo.id },
  };
  if (context.electronPlatformName === 'win32') await provisionRuntime();
  await verifyKokoroModel(path.join(__dirname, '..', 'resources/models', KOKORO_MODEL.id));
  const resource = context.packager.config.extraResources.find(entry => entry.to === `models/${KOKORO_MODEL.id}`);
  if (!resource) throw new Error('Kokoro voice pack is missing from packaging configuration');
  resource.filter = KOKORO_MODEL.files.map(entry => entry.name);
};
