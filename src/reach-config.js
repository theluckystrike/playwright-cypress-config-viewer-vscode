'use strict';
module.exports = {
  prefix: 'zovoE2eview',
  triesKey: 'zovoE2eview.proTrial',
  slot: '#protools',
  tools: [
    { id: 'auditE2eConfig', title: 'Audit Playwright & Cypress config', command: 'zovoE2eview.auditE2eConfig' },
    { id: 'diffConfigs', title: 'Compare two E2E configs', command: 'zovoE2eview.diffConfigs' },
    { id: 'exportTestMatrix', title: 'Export browser & capture matrix', command: 'zovoE2eview.exportTestMatrix' },
  ],
};
