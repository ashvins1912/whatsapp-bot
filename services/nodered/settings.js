module.exports = {
  uiHost: '0.0.0.0',
  uiPort: Number(process.env.PORT || process.env.NODERED_PORT || 1880),

  // Headless relay mode: disable the flow editor UI and admin REST API completely.
  httpAdminRoot: false,
  disableEditor: true,

  // Keep HTTP webhook and health routes active at root.
  httpNodeRoot: '/',
  httpRequestTimeout: 30000,

  flowFile: 'flows.json',
  flowFilePretty: true,
  credentialSecret: false,

  diagnostics: {
    enabled: false,
    ui: false,
  },
  telemetry: {
    enabled: false,
  },
  externalModules: {
    autoInstall: false,
    palette: { allowInstall: false, allowUpload: false },
    modules: { allowInstall: false },
  },
  exportGlobalContextKeys: false,
  functionExternalModules: false,

  logging: {
    console: {
      level: process.env.NODERED_LOG_LEVEL || 'info',
      metrics: false,
      audit: false,
    },
  },
};
