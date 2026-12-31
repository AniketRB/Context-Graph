module.exports = {
  appId: 'io.contextgraph.desktop',
  productName: 'ContextGraph',
  electronVersion: '45.8.3',
  directories: { output: '../../release' },
  files: ['main.cjs', 'package.json'],
  extraResources: [{ from: 'stage/runtime', to: 'runtime' }],
  asar: true,
  npmRebuild: false,
  win: { target: ['nsis', 'portable'], icon: 'assets/contextgraph.ico', signExecutable: false },
  nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, deleteAppDataOnUninstall: false, artifactName: 'ContextGraph-${version}-Setup-${arch}.${ext}' },
  portable: { artifactName: 'ContextGraph-${version}-Portable-${arch}.${ext}' },
  publish: null,
};
