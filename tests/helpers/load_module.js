'use strict';
const path = require('node:path');

require('../../scripts/constants.js');

function loadModule(relPath, deps = {}) {
  let exported = null;
  globalThis.E621X = {
    define(name, depNames, factory) {
      const resolved = depNames.map((dep) => {
        if (!(dep in deps)) {
          throw new Error(`Missing mock dependency "${dep}" for module "${name}"`);
        }
        return deps[dep];
      });
      exported = factory(...resolved);
    }
  };

  const fullPath = path.resolve(__dirname, '../..', relPath);
  delete require.cache[fullPath];
  require(fullPath);
  return exported;
}

module.exports = { loadModule };