// Walks the whole module graph, so it catches a component reaching into a layer through another module, which ESLint's per-file no-restricted-imports cannot.
const config = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment:
        'A cycle between modules makes both harder to reason about and to test in isolation.',
      from: {},
      to: { circular: true },
    },
    {
      name: 'no-orphans',
      severity: 'error',
      comment:
        'A module nothing imports and that imports nothing local is dead code -- ' +
        'CLAUDE.md rules that out explicitly. Test/spec files, workers (started by URL) and .d.ts files are ' +
        'expected to be "orphans" in graph terms (they are run, not imported).',
      from: {
        orphan: true,
        pathNot: [
          '\\.(test|spec)\\.(ts|tsx)$',
          '\\.worker\\.ts$',
          '\\.d\\.ts$',
        ],
      },
      to: {},
    },
    {
      name: 'not-to-unresolvable',
      severity: 'error',
      comment:
        'An import dependency-cruiser cannot resolve is usually a typo or a missing dependency.',
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: 'vision-is-pure',
      severity: 'error',
      comment:
        'src/app/vision/ is the image pipeline: pure TypeScript over typed arrays that runs in a worker, ' +
        'in Node under Vitest, and under Stryker. It never reaches React, Next, the UI or translations.',
      from: { path: '^src/app/vision/' },
      to: {
        path: [
          '^node_modules/(react|react-dom|next)/',
          '^src/app/components/',
          '^src/app/exposure/',
          '^src/app/i18n/',
        ],
      },
    },
    {
      name: 'workers-reach-only-vision',
      severity: 'error',
      comment:
        'A worker entry imports the vision layer plus the browser-bound glue it needs ' +
        '(decode, the worker scope, the request server, the ML runtime): no React, no UI, no coordinator.',
      from: { path: '\\.worker\\.ts$' },
      to: {
        path: '^src/app/',
        pathNot: [
          '^src/app/vision/',
          '^src/app/exposure/(decode|workerScope|workerServe)\\.ts$',
          '^src/app/exposure/ml/',
        ],
      },
    },
    {
      name: 'components-take-no-worker-kernels',
      severity: 'error',
      comment:
        'The bundler ships a module whole, and page.coverage cannot see the workers: a component that takes one value from a ' +
        'kernel module brings every worker-only function in it to the page. Components take values only from the vision/ ' +
        'modules that hold what the main thread runs and nothing else; a type import is erased and goes anywhere.',
      from: {
        path: '^src/app/components/',
        pathNot: '\\.test(-support)?\\.tsx?$',
      },
      to: {
        path: '^src/app/vision/',
        pathNot:
          '^src/app/vision/(types|indices|image/brush|stack/(compositeParams|ghostMask)|pipeline/(budget|outputSize)|effects/(detectionDetail|effectParams|peopleEdit|dilateMask))\\.ts$',
        dependencyTypesNot: ['type-only'],
      },
    },
    {
      name: 'ml-runtime-in-one-place',
      severity: 'error',
      comment:
        'ONNX Runtime Web is loaded by src/app/exposure/ml/onnxModel.ts alone, which only the single-photo and fill workers import: ' +
        'vision/ never reaches it, and the page and the burst workers never carry it.',
      from: { pathNot: '^src/app/exposure/ml/onnxModel\\.ts$' },
      to: { path: '^node_modules/onnxruntime-' },
    },
    {
      name: 'i18n-no-app-deps',
      severity: 'error',
      comment:
        'Translation lookup is a leaf: it must not depend on the pipeline or the UI.',
      from: { path: '^src/app/i18n/' },
      to: { path: '^src/app/(vision|components)/' },
    },
    {
      name: 'e2e-is-black-box',
      severity: 'error',
      comment:
        'e2e/ drives the app through a real browser and never imports app internals directly.',
      from: { path: '^e2e/' },
      to: { path: '^src/app/' },
    },
    {
      name: 'scripts-are-standalone',
      severity: 'error',
      comment:
        'web/scripts/** are Node tools that run outside the Next.js build and must not depend on browser-only app code.',
      from: { path: '^scripts/' },
      to: { path: '^src/app/' },
    },
    {
      name: 'app-bundle-no-node-tooling',
      severity: 'error',
      comment:
        'src/app/ is what ships in the static export, so it must never import from scripts/ or e2e/.',
      from: { path: '^src/app/' },
      to: { path: '^(scripts|e2e)/' },
    },
  ],
  options: {
    tsConfig: { fileName: 'tsconfig.json' },
    // Type-only imports are erased at runtime but are real coupling; without this most sibling `types.ts` files misreport as orphans.
    tsPreCompilationDeps: true,
    doNotFollow: { path: 'node_modules' },
    // Resolves subpath exports such as `onnxruntime-web/webgpu`, as TypeScript and Turbopack do.
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'types', 'default'],
    },
    progress: { type: 'none' },
  },
};

export default config;
