module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/server'], // Spécifie le dossier racine pour les tests du serveur
  testMatch: [
    '**/__tests__/**/*.test.ts',
    '**/?(*.)+(spec|test).ts'
  ],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json', 'node'],
  extensionsToTreatAsEsm: ['.ts', '.tsx'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', {
      tsconfig: {
        // Hérite de server/tsconfig.json tout en activant isolatedModules pour éviter la surcharge mémoire/CPU
        // des workers ts-jest (la vérification complète des types reste exécutée par `npm run build:server`).
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        target: 'ES2022',
        esModuleInterop: true,
        skipLibCheck: true,
        isolatedModules: true,
      },
      useESM: true, // Support ESM pour NodeNext
    }]
  },
  // Évite la saturation CPU/RAM multi-workers (timeout 500ms de fermeture gracieuse jest-worker sous ts-jest)
  maxWorkers: 2,
  moduleNameMapper: {
    // Évite la collision entre l'ancien fichier sans extension `server/config` et `server/config.ts`
    '^(\\.{1,2}/config)\\.js$': '$1.ts',
    // Mapper pour retirer les suffixes .js injectés par TypeScript NodeNext lors des imports relatifs
    '^(\\.{1,2}/.*)\\.js$': '$1'
  },
  // moduleNameMapper: { // Peut être nécessaire si vous avez des alias de chemin dans tsconfig
  //   '^@/(.*)$': '<rootDir>/src/$1',
  // },
  // collectCoverage: true, // Décommentez pour activer la couverture de code
  // coverageDirectory: "coverage",
  // coverageReporters: ["json", "lcov", "text", "clover"]
};
