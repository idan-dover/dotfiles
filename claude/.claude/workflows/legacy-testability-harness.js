export const meta = {
  name: 'legacy-testability-harness',
  description:
    'Feathers-style legacy-code test harness: map modules -> score testability -> validate -> bottom-up characterization tests -> integration -> e2e.',
  whenToUse:
    'When the user wants to bring an untested/legacy codebase under test safely: find seams, break dependencies, write characterization tests bottom-up, then integration and e2e tests. Pass args as stringified json of { scope, drasticThreshold, maxTestLoopModules, minModulesForCrossTests, forceIntegration, forceE2e, maxFilesPerImpl, maxImplAttempts }, all optional.',
  phases: [
    {
      title: 'Map Modules',
      detail: 'One planner maps the codebase into modules + dependency edges',
    },
    {
      title: 'Sweep modules',
      detail:
        'Per module: score testability, list required changes, count drastic ones, and flag modules needing >= threshold drastic file changes',
    },
    {
      title: 'Bottom-Up Test Loop',
      detail:
        'Topological levels (leaves first); per module: sweep’s file order split into batches of 5, each batch: plan (sonnet) -> [write seams+tests (haiku) -> validate (opus)] retried up to 3x on rejection',
    },
    {
      title: 'Integration Tests',
      detail:
        'Plan + implement + validate tests across module boundaries per the dependency graph',
    },
    {
      title: 'E2E Tests',
      detail:
        'Plan + implement + validate end-to-end tests over the whole system',
    },
  ],
};

// ─────────────────────────────────────────────────────────────────────────
// This workflow encodes Michael Feathers' "Working Effectively with Legacy
// Code" method:
//  - Legacy code = code without tests. Before changing it, find seams.
//  - Seam: a place you can alter behavior without editing the code there
//    (extract interface, parameterize constructor, supersede instance
//    variable, link/preprocessing seam, extract-and-override).
//  - Sensing (can I observe what this code does?) and Separation (can I
//    even get this code into a test harness?) are the two obstacles.
//  - Work from the leaves of the dependency graph up: test units with the
//    fewest dependencies first, so higher-level tests can lean on already-
//    trustworthy lower-level behavior instead of re-mocking everything.
//  - First tests on untested code are CHARACTERIZATION tests: they pin down
//    what the code actually does now, not what it should do. Only after
//    that pin is in place do you refactor or fix behavior.
//  - "Legacy code change algorithm": identify change points -> find test
//    points -> break dependencies -> write tests -> make the change.
// Every agent below is prompted from this vocabulary so its output is
// legible against the book, not generic "write some tests" filler.
// ─────────────────────────────────────────────────────────────────────────

// `args` can arrive JSON-stringified instead of as a structured object
// (see https://github.com/anthropics/claude-code/issues/68969) — normalize
// defensively so `args.field` access below is safe either way.
const ARGS = (() => {
  if (args && typeof args === 'object') return args;
  if (typeof args === 'string') {
    try {
      return JSON.parse(args);
    } catch (e) {
      return { scope: args };
    }
  }
  return {};
})();

const SCOPE = ARGS.scope || 'the whole repository';
const DRASTIC_THRESHOLD =
  Number(ARGS.drasticThreshold) > 0 ? Number(ARGS.drasticThreshold) : 3;
const MAX_TEST_LOOP_MODULES =
  Number(ARGS.maxTestLoopModules) > 0 ? Number(ARGS.maxTestLoopModules) : 40;
// Cross-module phases (integration/e2e) only make sense if there's more
// than one testable module *and* a real dependency edge between some of
// them — otherwise there's nothing to integrate/exercise end-to-end, and
// the planner would just be asked to invent tests for a single isolated
// unit. Override with forceIntegration/forceE2e if you want them anyway.
const MIN_MODULES_FOR_CROSS_TESTS =
  Number(ARGS.minModulesForCrossTests) > 0
    ? Number(ARGS.minModulesForCrossTests)
    : 2;
const FORCE_INTEGRATION = !!ARGS.forceIntegration;
const FORCE_E2E = !!ARGS.forceE2e;
// Per-module implementer passes are bounded so each attempt stays reviewable:
// at most this many files touched per attempt (prioritized via the sweep's
// file_test_order), retried up to this many times against validator feedback.
const MAX_FILES_PER_IMPL =
  Number(ARGS.maxFilesPerImpl) > 0 ? Number(ARGS.maxFilesPerImpl) : 5;
const MAX_IMPL_ATTEMPTS =
  Number(ARGS.maxImplAttempts) > 0 ? Number(ARGS.maxImplAttempts) : 3;

// ─── Schemas ───

const MODULE_MAP_SCHEMA = {
  type: 'object',
  required: ['modules', 'mapping_rationale'],
  properties: {
    mapping_rationale: {
      type: 'string',
      description:
        'Why the codebase was split this way — the boundary logic used (folder, bounded context, layer, etc).',
    },
    modules: {
      type: 'array',
      items: {
        type: 'object',
        required: ['name', 'path', 'description', 'depends_on', 'key_files'],
        properties: {
          name: { type: 'string' },
          path: { type: 'string' },
          description: { type: 'string' },
          depends_on: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Names of other modules in this same list that this module imports/calls into.',
          },
          key_files: { type: 'array', items: { type: 'string' } },
          has_any_tests: { type: 'boolean' },
        },
      },
    },
  },
};

const SEAM_TECHNIQUES = [
  'extract-interface',
  'parameterize-constructor',
  'subclass-and-override-method',
  'pass-null',
  'introduce-static-setter',
  'sprout-method',
  'sprout-class',
  'wrap-method',
  'wrap-class',
  'supersede-instance-variable',
  'link-seam',
  'preprocessing-seam',
  'other',
];

const SWEEP_SCHEMA = {
  type: 'object',
  required: [
    'module',
    'testability_score',
    'score_rationale',
    'strengths',
    'weaknesses',
    'required_changes',
    'can_test_now',
    'drastic_file_count',
    'flagged_for_review',
    'guidance',
    'file_test_order',
  ],
  properties: {
    module: { type: 'string' },
    testability_score: {
      type: 'number',
      description:
        '1-10. Rubric: 1-3 nearly impossible to test without invasive changes; 4-6 testable with moderate dependency-breaking techniques; 7-9 highly testable with clear seams and loose coupling; 10 perfectly isolated / pure logic.',
    },
    score_rationale: {
      type: 'string',
      description:
        'WHY this score — reference the specific seam/sensing/separation evidence found, not code style.',
    },
    strengths: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Specific elements that aid testability: dependency injection, interfaces, pure functions, existing seams. Empty array if none.',
    },
    weaknesses: {
      type: 'array',
      description: 'Specific impediments to testability, per Feathers.',
      items: {
        type: 'object',
        required: ['type', 'file', 'description'],
        properties: {
          type: {
            enum: [
              'hidden-dependency',
              'singleton',
              'static-method-call',
              'constructor-side-effect',
              'global-mutable-state',
              'tight-coupling-to-concrete-class',
              'third-party-or-library-coupling',
              'no-seam-available',
              'large-class',
              'long-method',
              'nondeterminism',
              'io-in-business-logic',
              'other',
            ],
          },
          file: { type: 'string' },
          description: { type: 'string' },
        },
      },
    },
    required_changes: {
      type: 'array',
      description:
        'Dependency-breaking changes/refactorings needed before this module can be safely put under test.',
      items: {
        type: 'object',
        required: ['file', 'change_type', 'technique', 'why', 'how'],
        properties: {
          file: { type: 'string' },
          change_type: {
            enum: ['trivial', 'moderate', 'drastic'],
            description:
              'trivial = mechanical, low risk. moderate = real but contained restructuring. drastic = touches public API/behavior-risk/many call sites.',
          },
          technique: { enum: SEAM_TECHNIQUES },
          why: {
            type: 'string',
            description:
              'Why this specific change is necessary to create a seam or sensing point.',
          },
          how: {
            type: 'string',
            description:
              'Concretely how to make the change, in this specific code — enough detail an implementer needs no further research.',
          },
        },
      },
    },
    can_test_now: { type: 'boolean' },
    drastic_file_count: {
      type: 'number',
      description:
        'How many entries in required_changes have change_type: "drastic".',
    },
    flagged_for_review: {
      type: 'boolean',
      description: `True if drastic_file_count >= ${DRASTIC_THRESHOLD} — module is too risky for the automated loop and goes to a human review backlog instead.`,
    },
    guidance: {
      type: 'string',
      description:
        'Explanation for whoever acts next: what has to change, in what order, and WHY, phrased in terms of seams and sensing/separation, not generic advice.',
    },
    file_test_order: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Every file from key_files and required_changes that testing/seaming work will touch, ordered by which to start ' +
        'with first: most foundational/least-dependent files first (so later files can lean on them), highest-leverage ' +
        'seam-breaking changes before files that only need new tests. The implementer works through this list in order ' +
        `and is capped at ${MAX_FILES_PER_IMPL} files per attempt, so this order determines what gets done first.`,
    },
  },
};

const TEST_PLAN_SCHEMA = {
  type: 'object',
  required: [
    'module',
    'strategy',
    'seams_to_introduce',
    'test_cases',
    'order_of_operations',
  ],
  properties: {
    module: { type: 'string' },
    strategy: {
      type: 'string',
      description:
        'WHY this approach: what is being pinned down first (characterization) vs. what is genuinely testable behavior already.',
    },
    seams_to_introduce: {
      type: 'array',
      items: {
        type: 'object',
        required: ['file', 'technique', 'how'],
        properties: {
          file: { type: 'string' },
          technique: { type: 'string' },
          how: { type: 'string' },
        },
      },
    },
    test_cases: {
      type: 'array',
      items: {
        type: 'object',
        required: ['name', 'kind', 'target', 'why'],
        properties: {
          name: { type: 'string' },
          kind: {
            enum: ['characterization', 'unit', 'edge-case', 'regression-lock'],
          },
          target: {
            type: 'string',
            description: 'Function/class/behavior under test.',
          },
          why: { type: 'string' },
        },
      },
    },
    mocking_approach: {
      type: 'string',
      description:
        'What fakes/mocks/stubs are needed at which seam, and why real dependencies cannot be used.',
    },
    order_of_operations: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Concrete ordered steps a junior implementer follows exactly.',
    },
  },
};

const TEST_IMPL_SCHEMA = {
  type: 'object',
  required: [
    'module',
    'files_changed',
    'tests_added',
    'tests_passing',
    'notes',
  ],
  properties: {
    module: { type: 'string' },
    files_changed: {
      type: 'array',
      items: {
        type: 'object',
        required: ['path', 'change_type'],
        properties: {
          path: { type: 'string' },
          change_type: { enum: ['created', 'modified'] },
        },
      },
    },
    tests_added: { type: 'number' },
    tests_passing: { type: 'boolean' },
    notes: {
      type: 'string',
      description:
        'What was done and why, in plain terms — for the validator and for the human record.',
    },
    blockers: { type: 'string' },
  },
};

const TEST_VALIDATE_SCHEMA = {
  type: 'object',
  required: ['module', 'approved', 'reasoning'],
  properties: {
    module: { type: 'string' },
    approved: {
      type: 'boolean',
      description:
        'True only if tests actually characterize/verify real behavior (not tautological, not just asserting mocks were called) and pass.',
    },
    reasoning: {
      type: 'string',
      description:
        'WHY approved or not — what would have made a fake-green test slip through if not checked.',
    },
    fixes_needed: { type: 'array', items: { type: 'string' } },
  },
};

const CROSS_TEST_PLAN_SCHEMA = {
  type: 'object',
  required: ['scope', 'strategy', 'test_cases', 'order_of_operations'],
  properties: {
    scope: { type: 'string' },
    strategy: {
      type: 'string',
      description:
        'WHY these module boundaries are the ones worth testing together — which contracts are load-bearing.',
    },
    test_cases: {
      type: 'array',
      items: {
        type: 'object',
        required: ['name', 'modules_involved', 'why'],
        properties: {
          name: { type: 'string' },
          modules_involved: { type: 'array', items: { type: 'string' } },
          why: { type: 'string' },
        },
      },
    },
    order_of_operations: { type: 'array', items: { type: 'string' } },
  },
};

const CROSS_TEST_IMPL_SCHEMA = {
  type: 'object',
  required: ['files_changed', 'tests_added', 'tests_passing', 'notes'],
  properties: {
    files_changed: {
      type: 'array',
      items: {
        type: 'object',
        required: ['path', 'change_type'],
        properties: {
          path: { type: 'string' },
          change_type: { enum: ['created', 'modified'] },
        },
      },
    },
    tests_added: { type: 'number' },
    tests_passing: { type: 'boolean' },
    notes: { type: 'string' },
    blockers: { type: 'string' },
  },
};

const CROSS_TEST_VALIDATE_SCHEMA = {
  type: 'object',
  required: ['approved', 'reasoning'],
  properties: {
    approved: { type: 'boolean' },
    reasoning: { type: 'string' },
    fixes_needed: { type: 'array', items: { type: 'string' } },
  },
};

// ─── Phase 1: Map Modules ───

phase('Map Modules');
log('Scope: ' + SCOPE);

const moduleMap = await agent(
  '## Legacy Code Cartographer\n\n' +
    'You are mapping the module structure of a codebase so it can be brought under test using Michael Feathers’ method ' +
    '(from *Working Effectively with Legacy Code*). Scope: ' +
    SCOPE +
    '.\n\n' +
    '### Job\n' +
    '1. Explore the repository structure in the ' +
    SCOPE +
    '(top-level dirs, package boundaries, layers).\n' +
    '2. Identify each **module** — a cohesive unit with a clear responsibility (a feature folder, a service, a layer). ' +
    'Do not go class-by-class; go at the granularity a human would call "a part of the system."\n' +
    '3. For EVERY module you identify — not just the first one or two — record: name, path, one-line description, the ' +
    'OTHER modules from this same list it depends on (imports/calls into), its key files, and whether it already has ' +
    'any tests. Apply this same level of detail to each entry in the modules array; do not shortcut later entries.\n' +
    '4. Explain the rationale for how you drew the boundaries — this determines every later step, so be explicit about ' +
    'what made you group things together or split them apart.\n\n' +
    'Return structured output only.',
  {
    label: 'map-modules',
    phase: 'Map Modules',
    schema: MODULE_MAP_SCHEMA,
    model: 'sonnet',
    effort: 'high',
  },
);

if (!moduleMap || !moduleMap.modules || !moduleMap.modules.length) {
  return { error: 'Module mapping produced no modules — cannot proceed.' };
}

log('Mapping rationale: ' + moduleMap.mapping_rationale);
log(
  'Modules found (' +
    moduleMap.modules.length +
    '): ' +
    moduleMap.modules.map((m) => m.name).join(', '),
);

// ─── Phase 2: Sweep + Validate, per module (pipelined — no cross-module barrier needed here) ───

phase('Sweep modules');

const TESTABILITY_SWEEP_PROMPT =
  'You are an expert Software Architect and Quality Engineer specializing in refactoring legacy code, strictly following ' +
  'the principles and patterns from Michael C. Feathers’ book "Working Effectively with Legacy Code."\n\n' +
  'Your task is to analyze the provided code module and evaluate its Testability.\n\n' +
  '### Evaluation criteria\n' +
  '1. **Seams & Enabling Points** — places where behavior can be altered without editing code directly (Object Seams via ' +
  'polymorphism, Link Seams, Preprocessing Seams).\n' +
  '2. **Sensing & Separation** — can this module be instantiated in a test harness in isolation without dragging in the ' +
  'entire application (Separation)? Can a test inspect state, side effects, or return values from operations (Sensing)?\n' +
  '3. **Dependency Clutter & Hidden Dependencies** — dependencies hardcoded inside constructors or methods using `new`, ' +
  'static method calls, global state, or singletons.\n' +
  '4. **Third-Party / Library Coupling** — direct dependency on database, network, file system, or sealed/final ' +
  'third-party library classes without an abstraction layer.\n' +
  '5. **Class & Method Structure** — manageable method sizes, or "Monster Methods" and monolithic classes with multiple ' +
  'responsibilities.\n\n' +
  '### Scoring rubric (1-10)\n' +
  '1-3 nearly impossible to test without invasive changes. 4-6 testable with moderate dependency-breaking techniques. ' +
  '7-9 highly testable with clear seams and loose coupling. 10 perfectly isolated / pure logic.\n\n' +
  '### Output\n' +
  'Fill: strengths (dependency injection, interfaces, pure functions, existing seams — empty if none), weaknesses (each ' +
  'tagged with the Feathers obstacle type and file), and required_changes — for every weakness that blocks testing, ' +
  'name the specific Feathers technique to apply (Extract Interface, Parameterize Constructor, Subclass and Override ' +
  'Method, Pass Null, Introduce Static Setter, Sprout Method/Class, Wrap Method/Class, or another seam technique) and ' +
  'explain exactly where and how to apply it to this specific code. Calibrate change_type correctly: drastic means it ' +
  'touches public API, many call sites, or carries real behavior risk — not just "this file is annoying".\n\n' +
  'Then: count how many entries in required_changes have change_type: "drastic" -> drastic_file_count. Set ' +
  `flagged_for_review: true if drastic_file_count >= ${DRASTIC_THRESHOLD} — that means this module is too risky to ` +
  'push through an automated bottom-up test loop and belongs in a human review backlog instead. Write guidance: a ' +
  'clear explanation for whoever acts next — what has to change, in what order, and WHY, phrased in terms of seams ' +
  'and sensing/separation, not generic advice.\n\n' +
  'Finally, produce file_test_order: every file this module’s testing work will touch (from key_files and ' +
  'required_changes), ordered by which to start with first. Foundational/least-dependent files first, so files ' +
  'tested later can lean on already-pinned behavior; highest-leverage seam-breaking changes before files that only ' +
  `need new tests written against them. The implementer will work through this list ${MAX_FILES_PER_IMPL} files at a ` +
  'time, so get the priority order right — whatever is first actually gets done first.';

const sweep = await pipeline(moduleMap.modules, (mod) =>
  agent(
    '## Testability Sweep\n\n' +
      TESTABILITY_SWEEP_PROMPT +
      '\n\n### Module under review\n' +
      '- name: ' +
      mod.name +
      '\n' +
      '- path: ' +
      mod.path +
      '\n' +
      '- description: ' +
      mod.description +
      '\n' +
      '- key files: ' +
      mod.key_files.join(', ') +
      '\n' +
      '- depends on: ' +
      (mod.depends_on.length
        ? mod.depends_on.join(', ')
        : 'nothing in this module list') +
      '\n' +
      '- already has tests: ' +
      (mod.has_any_tests ? 'yes' : 'no') +
      '\n\n' +
      'Read the key files (and anything they pull in) before scoring. Return structured output only.',
    {
      label: 'sweep:' + mod.name,
      phase: 'Sweep modules',
      schema: SWEEP_SCHEMA,
      model: 'opus',
      effort: 'high',
    },
  ),
);

const sweepedModules = sweep.filter(Boolean);
const flaggedModules = sweepedModules.filter((m) => m.flagged_for_review);
const testableModules = sweepedModules.filter((m) => !m.flagged_for_review);

log(
  'Validated ' +
    sweepedModules.length +
    '/' +
    moduleMap.modules.length +
    ' modules — ' +
    testableModules.length +
    ' proceed to the test loop, ' +
    flaggedModules.length +
    ' flagged for human review.',
);
flaggedModules.forEach((f) =>
  log(
    'FLAGGED: ' +
      f.module +
      ' — ' +
      f.drastic_file_count +
      ' drastic changes needed. ' +
      f.guidance,
  ),
);

// ─── Build dependency graph, restricted to testable modules; topological levels, leaves first ───

const byName = {};
moduleMap.modules.forEach((m) => (byName[m.name] = m));
const testableNames = new Set(testableModules.map((v) => v.module));

const levels = [];
const remaining = new Set(testableNames);
const satisfied = new Set(); // modules whose tests are done OR excluded (flagged/unmapped) — treated as resolved deps
moduleMap.modules.forEach((m) => {
  if (!testableNames.has(m.name)) satisfied.add(m.name); // flagged/unknown deps don't block leveling
});

let guardIterations = 0;
while (remaining.size > 0 && guardIterations < moduleMap.modules.length + 1) {
  guardIterations++;
  const level = [];
  remaining.forEach((name) => {
    const deps = (byName[name] && byName[name].depends_on) || [];
    const allSatisfied = deps.every(
      (d) => satisfied.has(d) || !remaining.has(d),
    );
    if (allSatisfied) level.push(name);
  });
  if (level.length === 0) {
    // circular dependency among remaining modules — take them all as one final level
    remaining.forEach((name) => level.push(name));
    log(
      'Dependency cycle detected among: ' +
        level.join(', ') +
        ' — testing them as one level.',
    );
  }
  level.forEach((name) => {
    remaining.delete(name);
    satisfied.add(name);
  });
  levels.push(level);
}

log(
  'Bottom-up test order (' +
    levels.length +
    ' levels): ' +
    levels.map((l) => '[' + l.join(', ') + ']').join(' -> '),
);

if (testableModules.length > MAX_TEST_LOOP_MODULES) {
  log(
    'NOTE: ' +
      testableModules.length +
      ' testable modules exceeds maxTestLoopModules=' +
      MAX_TEST_LOOP_MODULES +
      ' — running all of them anyway; raise or lower this via args if that was unintentional.',
  );
}

// ─── Phase 3: Bottom-Up Test Loop ───

phase('Bottom-Up Test Loop');

const moduleByName = {};
sweepedModules.forEach((m) => (moduleByName[m.module] = m));

function chunkFiles(files, size) {
  const out = [];
  for (let i = 0; i < files.length; i += size)
    out.push(files.slice(i, i + size));
  return out;
}

async function runModuleTestChain(moduleName) {
  const mod = byName[moduleName];
  const moduleToRun = moduleByName[moduleName];
  const changesByFile = {};
  moduleToRun.required_changes.forEach((c) => {
    changesByFile[c.file] = c;
  });

  // The sweep already decided which files matter and in what order. The code
  // batches that list into groups of MAX_FILES_PER_IMPL — no need to tell the
  // planner/implementer to stay under a cap in the prompt, since the batch
  // itself IS their scope for this pass.
  const orderedFiles =
    moduleToRun.file_test_order && moduleToRun.file_test_order.length
      ? moduleToRun.file_test_order
      : moduleToRun.required_changes.map((c) => c.file);
  const batches = orderedFiles.length
    ? chunkFiles(orderedFiles, MAX_FILES_PER_IMPL)
    : [[]]; // no files named at all — single unscoped pass, planner/implementer use judgement

  log(
    moduleName +
      ': ' +
      orderedFiles.length +
      ' file(s) from the sweep, split into ' +
      batches.length +
      ' batch(es) of up to ' +
      MAX_FILES_PER_IMPL,
  );

  const batchResults = [];

  for (let b = 0; b < batches.length; b++) {
    const batchFiles = batches[b];
    const batchLabel = batches.length > 1 ? ':batch' + (b + 1) : '';
    const batchChangesBlock = batchFiles
      .filter((f) => changesByFile[f])
      .map((f) => {
        const c = changesByFile[f];
        return (
          '- [' +
          c.change_type +
          '] `' +
          c.file +
          '` via ' +
          c.technique +
          ' — ' +
          c.why +
          ' HOW: ' +
          c.how
        );
      })
      .join('\n');

    const plan = await agent(
      '## Test Planner (Feathers bottom-up)\n\n' +
        'Module `' +
        moduleName +
        '` (' +
        mod.path +
        ') has been swept as testable.' +
        (batches.length > 1
          ? ' This is batch ' +
            (b + 1) +
            '/' +
            batches.length +
            ' of the sweep’s file order.'
          : '') +
        '\n\n### Files in scope for this pass\n' +
        (batchFiles.length
          ? batchFiles.map((f) => '- `' + f + '`').join('\n')
          : '(none named — use your judgement on this module)') +
        '\n\nRequired pre-changes among these files:\n' +
        (batchChangesBlock || '(none — already seamed)') +
        '\n\nGuidance from the sweep: ' +
        moduleToRun.guidance +
        '\n\n### Your job\n' +
        'Plan the test-writing work for the files listed above ONLY. Dependencies of this module that are also in scope ' +
        'have already had their tests written in an earlier level of this loop (and earlier batches of this same module, ' +
        'if any), so you may treat them as trustworthy collaborators rather than things that need re-faking — fake/mock ' +
        'only genuinely external or untested collaborators.\n' +
        '1. List the seams to introduce (from the required changes above, or additional ones you find necessary) — ' +
        'cover EVERY file listed above in "files in scope for this pass", not just the first one or two.\n' +
        '2. List test cases: start with CHARACTERIZATION tests that pin down current real behavior for anything unverified, ' +
        'then unit tests for behavior that’s already a clean contract, then edge cases. Do this for every file in scope, ' +
        'not only the most obvious one.\n' +
        '3. Describe the mocking approach and why each fake is needed at that seam specifically.\n' +
        '4. Give an exact ordered list of steps — the implementer will follow this literally with no further research.\n\n' +
        'Return structured output only.',
      {
        label: 'plan-tests:' + moduleName + batchLabel,
        phase: 'Bottom-Up Test Loop',
        schema: TEST_PLAN_SCHEMA,
        model: 'sonnet',
        effort: 'high',
      },
    );
    if (!plan) {
      batchResults.push({
        batch: b + 1,
        files: batchFiles,
        error: 'planning failed',
      });
      continue;
    }

    const seamFiles = plan.seams_to_introduce.map((s) => s.file);

    function buildImplPrompt(retryFeedback) {
      return (
        '## Test Implementer\n\n' +
        'Load the `tdd` skill and follow its red-green-refactor loop for everything you write.\n\n' +
        'Module `' +
        moduleName +
        '` (' +
        mod.path +
        ')' +
        (batches.length > 1
          ? ', batch ' + (b + 1) + '/' + batches.length
          : '') +
        '. Follow this plan exactly — do not redesign it:\n\n' +
        'Strategy: ' +
        plan.strategy +
        '\n\n' +
        'Seams to introduce:\n' +
        plan.seams_to_introduce
          .map((s) => '- `' + s.file + '` via ' + s.technique + ': ' + s.how)
          .join('\n') +
        '\n\nTest cases:\n' +
        plan.test_cases
          .map(
            (t) =>
              '- [' +
              t.kind +
              '] ' +
              t.name +
              ' — target: ' +
              t.target +
              ' — ' +
              t.why,
          )
          .join('\n') +
        '\n\nMocking approach: ' +
        plan.mocking_approach +
        '\n\nSteps, in order:\n' +
        plan.order_of_operations.map((s, i) => i + 1 + '. ' + s).join('\n') +
        (retryFeedback
          ? '\n\n### Previous attempt was rejected\n' + retryFeedback
          : '') +
        '\n\n### Scope for this pass\n' +
        '- The existing files you may edit are the seam files the planner named: ' +
        (seamFiles.length
          ? seamFiles.map((f) => '`' + f + '`').join(', ')
          : '(none — no existing file needs a seam change for this batch)') +
        '. Stay within this batch’s files — do not touch other unrelated existing files, even if you notice something ' +
        "you'd like to fix or clean up, that is out of scope for this run.\n" +
        '- Beyond those seam files, everything else you create must be a NEW test file. A small utility/test-helper file ' +
        "beyond what's listed is fine if genuinely needed — you don't need to ask permission for that.\n" +
        '- If you find you need to touch an unrelated existing file to make a test pass, stop and report it as a blocker instead of editing it.\n\n' +
        'After writing: run the test suite for this module and make sure everything passes before reporting done. ' +
        'Report exactly what changed and why in plain terms.\n\n' +
        'Return structured output only.'
      );
    }

    function buildValidatePrompt(impl) {
      return (
        '## Test Validator\n\n' +
        'A test-writer just finished a batch of module `' +
        moduleName +
        '`. Verify the work actually satisfies the plan and is not fake-green.\n\n' +
        '### Plan\n' +
        JSON.stringify(
          { strategy: plan.strategy, test_cases: plan.test_cases },
          null,
          2,
        ) +
        '\n\n### Reported implementation\n' +
        JSON.stringify(impl, null, 2) +
        '\n\n### Your job\n' +
        '1. Re-run the test suite for this module yourself; confirm `tests_passing` is actually true.\n' +
        '2. Read the new test files. Reject if tests are tautological (e.g. asserting a mock was called with no behavior check), ' +
        'if they test the mock instead of the real seam, or if a promised characterization test is missing.\n' +
        '3. Confirm every seam listed in the plan was actually introduced where claimed.\n' +
        '4. Re-run the project’s type checker (e.g. `tsc --noEmit`, or whatever this repo uses) across the files this batch ' +
        'touched. Reject if there are any type errors, even if the test suite itself passes — a passing test suite does not ' +
        'mean the surrounding code still type-checks.\n' +
        '5. Explain your reasoning either way — what would let a fake-green test slip through if you didn’t check for it.\n\n' +
        'Return structured output only.'
      );
    }

    let impl = null;
    let validated = null;
    let attempt = 0;
    let retryFeedback = '';

    while (attempt < MAX_IMPL_ATTEMPTS) {
      attempt++;
      const attemptSuffix = attempt > 1 ? ':attempt' + attempt : '';

      impl = await agent(buildImplPrompt(retryFeedback), {
        label: 'impl-tests:' + moduleName + batchLabel + attemptSuffix,
        phase: 'Bottom-Up Test Loop',
        schema: TEST_IMPL_SCHEMA,
        model: 'haiku',
      });
      if (!impl) break;

      validated = await agent(buildValidatePrompt(impl), {
        label: 'validate-tests:' + moduleName + batchLabel + attemptSuffix,
        phase: 'Bottom-Up Test Loop',
        schema: TEST_VALIDATE_SCHEMA,
        model: 'opus',
        effort: 'high',
      });

      if (validated && validated.approved) break;

      retryFeedback = validated
        ? 'Rejected: ' +
          validated.reasoning +
          (validated.fixes_needed && validated.fixes_needed.length
            ? '\nFixes needed:\n' +
              validated.fixes_needed.map((f) => '- ' + f).join('\n')
            : '')
        : 'Validator failed to run — re-attempt the same plan carefully.';
    }

    log(
      moduleName +
        batchLabel +
        ' (attempt ' +
        attempt +
        '/' +
        MAX_IMPL_ATTEMPTS +
        '): ' +
        (validated && validated.approved ? 'OK' : 'FAIL') +
        ' — ' +
        (impl
          ? impl.tests_added + ' tests, passing=' + impl.tests_passing
          : 'no impl') +
        (validated ? '. ' + validated.reasoning : ''),
    );

    batchResults.push({
      batch: b + 1,
      files: batchFiles,
      plan,
      impl,
      validation: validated,
      attempts: attempt,
    });
  }

  const doneBatches = batchResults.filter((b) => b.impl);
  return {
    module: moduleName,
    batches: batchResults,
    tests_added: doneBatches.reduce(
      (sum, b) => sum + (b.impl.tests_added || 0),
      0,
    ),
    tests_passing:
      doneBatches.length > 0 && doneBatches.every((b) => b.impl.tests_passing),
    approved:
      batchResults.length > 0 &&
      batchResults.every((b) => b.validation && b.validation.approved),
    notes: batchResults
      .map(
        (b) =>
          'batch ' +
          b.batch +
          ' [' +
          b.files.join(', ') +
          ']: ' +
          (b.impl ? b.impl.notes : b.error || 'no impl'),
      )
      .join('\n'),
  };
}

const testLoopResults = [];
for (let i = 0; i < levels.length; i++) {
  const level = levels[i];
  log(
    'Level ' + (i + 1) + '/' + levels.length + ': testing ' + level.join(', '),
  );
  const results = await parallel(
    level.map((name) => () => runModuleTestChain(name)),
  );
  results.filter(Boolean).forEach((r) => {
    testLoopResults.push(r);
    log(
      (r.approved ? 'OK  ' : 'FAIL') +
        ' ' +
        r.module +
        ' — ' +
        r.batches.length +
        ' batch(es), ' +
        r.tests_added +
        ' tests, passing=' +
        r.tests_passing,
    );
  });
}

// ─── Phase 4: Integration Tests ───

phase('Integration Tests');

const edgesSummary = moduleMap.modules
  .filter(
    (m) =>
      testableNames.has(m.name) &&
      m.depends_on.some((d) => testableNames.has(d)),
  )
  .map(
    (m) =>
      m.name +
      ' -> ' +
      m.depends_on.filter((d) => testableNames.has(d)).join(', '),
  );

const hasCrossModuleEdges = edgesSummary.length > 0;
const skipIntegration =
  !FORCE_INTEGRATION &&
  (testableModules.length < MIN_MODULES_FOR_CROSS_TESTS ||
    !hasCrossModuleEdges);

let integrationResult = null;
if (skipIntegration) {
  const reason =
    testableModules.length < MIN_MODULES_FOR_CROSS_TESTS
      ? testableModules.length +
        ' testable module(s) in scope (< ' +
        MIN_MODULES_FOR_CROSS_TESTS +
        ') — nothing to integrate.'
      : 'no dependency edges among testable modules in this scope — they don’t collaborate, so there’s no contract to test.';
  log(
    'Skipping integration tests: ' +
      reason +
      ' Pass forceIntegration:true to override.',
  );
  integrationResult = { skipped: true, reason };
} else {
  const integrationPlan = await agent(
    '## Integration Test Planner\n\n' +
      'Unit-level characterization/unit tests now exist for these modules (bottom-up, per Feathers): ' +
      testableModules.map((v) => v.module).join(', ') +
      '.\n\nDependency edges among them:\n' +
      (edgesSummary.length
        ? edgesSummary.join('\n')
        : '(no in-scope edges found)') +
      '\n\nModules flagged for human review and excluded from this pass: ' +
      (flaggedModules.length
        ? flaggedModules.map((f) => f.module).join(', ')
        : 'none') +
      '\n\n### Your job\n' +
      'Plan tests that verify the CONTRACTS between modules — real collaboration across the seams just established, ' +
      'not re-testing internals already covered at the unit level. Focus on the boundaries most load-bearing for the system ' +
      '(most depended-upon modules, or edges with the most complex data shape crossing them). Explain why each boundary matters.\n\n' +
      'Return structured output only.',
    {
      label: 'plan-integration',
      phase: 'Integration Tests',
      schema: CROSS_TEST_PLAN_SCHEMA,
      model: 'sonnet',
      effort: 'high',
    },
  );

  if (integrationPlan) {
    function buildIntegrationImplPrompt(retryFeedback) {
      return (
        '## Integration Test Implementer\n\n' +
        'Load the `tdd` skill for the red-green-refactor loop.\n\n' +
        'Implement exactly this integration test plan:\n\n' +
        'Strategy: ' +
        integrationPlan.strategy +
        '\n\n' +
        'Test cases:\n' +
        integrationPlan.test_cases
          .map(
            (t) =>
              '- ' +
              t.name +
              ' (modules: ' +
              t.modules_involved.join(', ') +
              ') — ' +
              t.why,
          )
          .join('\n') +
        '\n\nSteps, in order:\n' +
        integrationPlan.order_of_operations
          .map((s, i) => i + 1 + '. ' + s)
          .join('\n') +
        (retryFeedback
          ? '\n\n### Previous attempt was rejected\n' + retryFeedback
          : '') +
        '\n\n### Hard scope limits — do not violate these\n' +
        '- Do not edit any existing source file. Seams for these modules were already introduced in the unit-test phase; ' +
        "if collaboration through those seams doesn't work, report it as a blocker instead of patching source code.\n" +
        '- You may only CREATE new integration test files. No refactors, no fixes, no unrelated changes.\n\n' +
        'Run the full test suite after writing; all must pass. Return structured output only.'
      );
    }

    function buildIntegrationValidatePrompt(integrationImpl) {
      return (
        '## Integration Test Validator\n\n' +
        'Plan:\n' +
        JSON.stringify(integrationPlan.test_cases, null, 2) +
        '\n\nReported implementation:\n' +
        JSON.stringify(integrationImpl, null, 2) +
        '\n\nRe-run the suite yourself. Confirm these tests genuinely exercise cross-module collaboration ' +
        '(not everything mocked into a unit test in disguise) and actually pass. Also re-run the project’s type checker ' +
        '(e.g. `tsc --noEmit`) and reject if it reports any errors, even if the suite passes. Explain your reasoning.\n\n' +
        'Return structured output only.'
      );
    }

    let integrationImpl = null;
    let integrationValidation = null;
    let integrationAttempt = 0;
    let integrationRetryFeedback = '';

    while (integrationAttempt < MAX_IMPL_ATTEMPTS) {
      integrationAttempt++;
      const attemptSuffix =
        integrationAttempt > 1 ? ':attempt' + integrationAttempt : '';

      integrationImpl = await agent(
        buildIntegrationImplPrompt(integrationRetryFeedback),
        {
          label: 'impl-integration' + attemptSuffix,
          phase: 'Integration Tests',
          schema: CROSS_TEST_IMPL_SCHEMA,
          model: 'haiku',
        },
      );
      if (!integrationImpl) break;

      integrationValidation = await agent(
        buildIntegrationValidatePrompt(integrationImpl),
        {
          label: 'validate-integration' + attemptSuffix,
          phase: 'Integration Tests',
          schema: CROSS_TEST_VALIDATE_SCHEMA,
          model: 'opus',
          effort: 'high',
        },
      );

      if (integrationValidation && integrationValidation.approved) break;

      integrationRetryFeedback = integrationValidation
        ? 'Rejected: ' +
          integrationValidation.reasoning +
          (integrationValidation.fixes_needed &&
          integrationValidation.fixes_needed.length
            ? '\nFixes needed:\n' +
              integrationValidation.fixes_needed.map((f) => '- ' + f).join('\n')
            : '')
        : 'Validator failed to run — re-attempt the same plan carefully.';
    }

    integrationResult = {
      plan: integrationPlan,
      impl: integrationImpl,
      validation: integrationValidation,
      attempts: integrationAttempt,
    };
    log(
      'Integration tests (attempt ' +
        integrationAttempt +
        '/' +
        MAX_IMPL_ATTEMPTS +
        '): ' +
        (integrationImpl
          ? integrationImpl.tests_added + ' added'
          : 'implementation failed') +
        ' — ' +
        (integrationValidation
          ? integrationValidation.approved
            ? 'approved'
            : 'needs fixes'
          : 'not validated'),
    );
  }
}

// ─── Phase 5: E2E Tests ───

phase('E2E Tests');

const skipE2e =
  !FORCE_E2E &&
  (testableModules.length < MIN_MODULES_FOR_CROSS_TESTS ||
    !hasCrossModuleEdges);

let e2eResult = null;
if (skipE2e) {
  const reason =
    testableModules.length < MIN_MODULES_FOR_CROSS_TESTS
      ? testableModules.length +
        ' testable module(s) in scope (< ' +
        MIN_MODULES_FOR_CROSS_TESTS +
        ') — no end-to-end flow to exercise.'
      : 'no dependency edges among testable modules in this scope — an isolated module has no cross-boundary flow for an e2e test to walk.';
  log('Skipping e2e tests: ' + reason + ' Pass forceE2e:true to override.');
  e2eResult = { skipped: true, reason };
} else {
  const e2ePlan = await agent(
    '## E2E Test Planner\n\n' +
      'Unit and integration tests now exist across: ' +
      testableModules.map((v) => v.module).join(', ') +
      '.\n\n' +
      '### Your job\n' +
      'Plan a small set of end-to-end tests that exercise real user/system-facing flows through the whole application ' +
      '(entry point to entry point — e.g. an HTTP request through to its externally-visible effect), using real wiring ' +
      'wherever practical and faking only true external boundaries (third-party APIs, etc). Pick flows by business value, ' +
      'not by trying to cover every module again — explain why each flow was chosen.\n\n' +
      'Return structured output only.',
    {
      label: 'plan-e2e',
      phase: 'E2E Tests',
      schema: CROSS_TEST_PLAN_SCHEMA,
      model: 'sonnet',
      effort: 'high',
    },
  );

  if (e2ePlan) {
    function buildE2eImplPrompt(retryFeedback) {
      return (
        '## E2E Test Implementer\n\n' +
        'Load the `tdd` skill for the red-green-refactor loop.\n\n' +
        'Implement exactly this e2e test plan:\n\n' +
        'Strategy: ' +
        e2ePlan.strategy +
        '\n\n' +
        'Test cases:\n' +
        e2ePlan.test_cases
          .map((t) => '- ' + t.name + ' — ' + t.why)
          .join('\n') +
        '\n\nSteps, in order:\n' +
        e2ePlan.order_of_operations.map((s, i) => i + 1 + '. ' + s).join('\n') +
        (retryFeedback
          ? '\n\n### Previous attempt was rejected\n' + retryFeedback
          : '') +
        '\n\n### Hard scope limits — do not violate these\n' +
        "- Do not edit any existing source file. If wiring a real flow end-to-end doesn't work, report it as a blocker instead of patching source code.\n" +
        '- You may only CREATE new e2e test files. No refactors, no fixes, no unrelated changes.\n\n' +
        'Run the full suite after writing; all must pass. Return structured output only.'
      );
    }

    function buildE2eValidatePrompt(e2eImpl) {
      return (
        '## E2E Test Validator\n\n' +
        'Plan:\n' +
        JSON.stringify(e2ePlan.test_cases, null, 2) +
        '\n\nReported implementation:\n' +
        JSON.stringify(e2eImpl, null, 2) +
        '\n\nRe-run the suite yourself. Confirm these tests exercise real end-to-end flows and pass reliably ' +
        '(no flake-prone timing hacks). Also re-run the project’s type checker (e.g. `tsc --noEmit`) and reject if it ' +
        'reports any errors, even if the suite passes. Explain your reasoning.\n\n' +
        'Return structured output only.'
      );
    }

    let e2eImpl = null;
    let e2eValidation = null;
    let e2eAttempt = 0;
    let e2eRetryFeedback = '';

    while (e2eAttempt < MAX_IMPL_ATTEMPTS) {
      e2eAttempt++;
      const attemptSuffix = e2eAttempt > 1 ? ':attempt' + e2eAttempt : '';

      e2eImpl = await agent(buildE2eImplPrompt(e2eRetryFeedback), {
        label: 'impl-e2e' + attemptSuffix,
        phase: 'E2E Tests',
        schema: CROSS_TEST_IMPL_SCHEMA,
        model: 'haiku',
      });
      if (!e2eImpl) break;

      e2eValidation = await agent(buildE2eValidatePrompt(e2eImpl), {
        label: 'validate-e2e' + attemptSuffix,
        phase: 'E2E Tests',
        schema: CROSS_TEST_VALIDATE_SCHEMA,
        model: 'opus',
        effort: 'high',
      });

      if (e2eValidation && e2eValidation.approved) break;

      e2eRetryFeedback = e2eValidation
        ? 'Rejected: ' +
          e2eValidation.reasoning +
          (e2eValidation.fixes_needed && e2eValidation.fixes_needed.length
            ? '\nFixes needed:\n' +
              e2eValidation.fixes_needed.map((f) => '- ' + f).join('\n')
            : '')
        : 'Validator failed to run — re-attempt the same plan carefully.';
    }

    e2eResult = {
      plan: e2ePlan,
      impl: e2eImpl,
      validation: e2eValidation,
      attempts: e2eAttempt,
    };
    log(
      'E2E tests (attempt ' +
        e2eAttempt +
        '/' +
        MAX_IMPL_ATTEMPTS +
        '): ' +
        (e2eImpl ? e2eImpl.tests_added + ' added' : 'implementation failed') +
        ' — ' +
        (e2eValidation
          ? e2eValidation.approved
            ? 'approved'
            : 'needs fixes'
          : 'not validated'),
    );
  }
}

// ─── Final report ───

return {
  scope: SCOPE,
  modules_mapped: moduleMap.modules.length,
  flagged_for_human_review: flaggedModules.map((f) => ({
    module: f.module,
    drastic_file_count: f.drastic_file_count,
    guidance: f.guidance,
  })),
  test_order_levels: levels,
  module_test_results: testLoopResults.map((r) => ({
    module: r.module,
    tests_added: r.tests_added,
    tests_passing: r.tests_passing,
    approved: r.approved,
    batches: r.batches.map((b) => ({
      batch: b.batch,
      files: b.files,
      tests_added: b.impl ? b.impl.tests_added : 0,
      tests_passing: b.impl ? b.impl.tests_passing : false,
      approved: b.validation ? b.validation.approved : false,
      attempts: b.attempts || 0,
    })),
    notes: r.notes,
  })),
  integration: integrationResult && {
    skipped: !!integrationResult.skipped,
    reason: integrationResult.reason,
    tests_added: integrationResult.impl
      ? integrationResult.impl.tests_added
      : 0,
    approved: integrationResult.validation
      ? integrationResult.validation.approved
      : false,
    attempts: integrationResult.attempts || 0,
  },
  e2e: e2eResult && {
    skipped: !!e2eResult.skipped,
    reason: e2eResult.reason,
    tests_added: e2eResult.impl ? e2eResult.impl.tests_added : 0,
    approved: e2eResult.validation ? e2eResult.validation.approved : false,
    attempts: e2eResult.attempts || 0,
  },
};
