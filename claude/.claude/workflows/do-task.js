export const meta = {
  name: 'do-task',
  description: 'Plan → implement → review → commit a task from the backlog.',
  whenToUse:
    'When the user says "do task", "implement task", or passes a task reference. Pass the task reference as args.',
  phases: [
    {
      title: 'Plan',
      detail: 'Fetch task + PRD, explore codebase, produce implementation plan',
    },
    { title: 'Implement', detail: 'Write all code changes per the plan' },
    {
      title: 'Review',
      detail: '2 parallel reviewers — correctness + conventions',
    },
    {
      title: 'Commit',
      detail: 'Fix blocking issues, commit with conventional message',
    },
  ],
};

// ─── Schemas ───

const PLAN_SCHEMA = {
  type: 'object',
  required: ['summary', 'domain_skills', 'files', 'steps', 'test_required'],
  properties: {
    summary: { type: 'string' },
    domain_skills: {
      type: 'array',
      items: {
        enum: ['priority-api', 'monday-kit', 'tdd', 'bulletproof-react'],
      },
    },
    files: {
      type: 'array',
      items: {
        type: 'object',
        required: ['path', 'change_type', 'reason'],
        properties: {
          path: { type: 'string' },
          change_type: { enum: ['create', 'modify', 'delete'] },
          reason: { type: 'string' },
        },
      },
    },
    steps: {
      type: 'array',
      items: {
        type: 'object',
        required: ['step', 'description'],
        properties: {
          step: { type: 'number' },
          description: { type: 'string' },
        },
      },
    },
    test_required: { type: 'boolean' },
    caveats: { type: 'string' },
  },
};

const IMPL_SCHEMA = {
  type: 'object',
  required: ['files_changed', 'tests_written', 'summary'],
  properties: {
    files_changed: {
      type: 'array',
      items: {
        type: 'object',
        required: ['path', 'change_type'],
        properties: {
          path: { type: 'string' },
          change_type: { enum: ['created', 'modified', 'deleted'] },
        },
      },
    },
    tests_written: { type: 'boolean' },
    summary: { type: 'string' },
    blockers: { type: 'string' },
  },
};

const REVIEW_SCHEMA = {
  type: 'object',
  required: ['findings', 'approved', 'blocking_count'],
  properties: {
    approved: { type: 'boolean' },
    blocking_count: { type: 'number' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        required: ['file', 'severity', 'description', 'fix'],
        properties: {
          file: { type: 'string' },
          line_hint: { type: 'string' },
          severity: { enum: ['blocking', 'warning', 'nit'] },
          category: { type: 'string' },
          description: { type: 'string' },
          fix: { type: 'string' },
        },
      },
    },
  },
};

const COMMIT_SCHEMA = {
  type: 'object',
  required: ['status', 'commit_message'],
  properties: {
    status: {
      enum: [
        'committed',
        'nothing-to-commit',
        'fixes-applied-then-committed',
        'failed',
      ],
    },
    commit_message: { type: 'string' },
    fixes_applied: { type: 'number' },
    error: { type: 'string' },
  },
};

// ─── Arg guard ───

const TASK_REF =
  (typeof args === 'string' && args.trim()) ||
  (args !== undefined ? String(args) : '');
if (!TASK_REF) {
  return {
    error:
      "No task reference provided. Pass it as args — e.g. Workflow({name: 'do-task', args: '#42'}) or a spec path / monday board-id/item-id.",
  };
}

// ─── Phase 1: Plan ───

phase('Plan');
log('Task ref: ' + TASK_REF);

const plan = await agent(
  '## Task Planner\n\n' +
    'You are a senior engineer planning an implementation for this project: **monday-priority-integration** — an Express.js + TypeScript backend connecting monday.com with Priority ERP.\n\n' +
    '### Your job\n' +
    '1. Load the `backlog` skill and call **fetch** with this task reference: `' +
    TASK_REF +
    '`\n' +
    '2. Read the returned task AND its parent PRD in full.\n' +
    '3. Explore the codebase to understand the affected area:\n' +
    '   - Read CLAUDE.md for architecture overview\n' +
    '   - Read `src/workflow/workflow.routes.ts` to understand registered routes\n' +
    '   - Grep for existing patterns similar to what the task requires\n' +
    '4. Identify domain skills needed:\n' +
    '   - Task touches Priority ERP → `priority-api`\n' +
    '   - Task touches monday.com API → `monday-kit`\n' +
    '   - Task has testable logic → `tdd`\n' +
    '   - Task touches UI/views → `bulletproof-react`\n' +
    '5. Produce a precise implementation plan:\n' +
    '   - List every file to create/modify/delete with a one-line reason\n' +
    '   - Write ordered implementation steps (concrete enough to execute without re-reading the task)\n' +
    '   - Flag if tests are required\n' +
    '   - Note any caveats (external dependencies, unclear acceptance criteria, etc.)\n\n' +
    '### Project conventions to apply\n' +
    '- New workflow feature → `src/workflow/<name>/` with router + controller + strategy handler; register in `workflow.routes.ts`\n' +
    '- Validation via Zod in `dto/` folder; never validate deep in logic\n' +
    '- Errors extend from `src/common/errors/` or feature-local `errors/` folder\n' +
    '- `asyncHandler` wraps every async route handler\n' +
    '- `ServerResponse.success()` / `ServerResponse.failure()` for all responses\n' +
    '- Path alias `src/*` — never relative `../../`\n' +
    '- `unknown` not `any` — Biome enforces `noExplicitAny`\n\n' +
    'Return structured output only.',
  { label: 'plan', phase: 'Plan', schema: PLAN_SCHEMA },
);

if (!plan) {
  return { error: 'Plan agent returned no result — cannot proceed.' };
}

log('Plan: ' + plan.summary);
log('Files: ' + plan.files.map((f) => f.change_type + ' ' + f.path).join(', '));
log(
  'Domain skills: ' +
    (plan.domain_skills.length ? plan.domain_skills.join(', ') : 'none'),
);
if (plan.caveats) log('Caveats: ' + plan.caveats);

// ─── Phase 2: Implement ───

phase('Implement');

const planBlock =
  '## Implementation plan\n\n' +
  '**Summary:** ' +
  plan.summary +
  '\n\n' +
  '**Steps:**\n' +
  plan.steps.map((s) => s.step + '. ' + s.description).join('\n') +
  '\n\n' +
  '**Files:**\n' +
  plan.files
    .map((f) => '- ' + f.change_type + ': `' + f.path + '` — ' + f.reason)
    .join('\n') +
  '\n\n' +
  (plan.test_required ? '**Tests required: yes**\n\n' : '') +
  (plan.caveats ? '**Caveats:** ' + plan.caveats + '\n\n' : '');

const domainBlock = plan.domain_skills.includes('priority-api')
  ? '\n### Priority ERP rules\n- Use `Priority` class from `src/priority/priority-boost.ts`\n- Check entity/subform field names before writing — use the `priority-api` skill as reference\n- Paginate with BATCH_SIZE=100 pattern\n'
  : '';

const mondayBlock = plan.domain_skills.includes('monday-kit')
  ? '\n### monday.com API rules\n- Import from `@boostmoveo/monday-kit` only\n- Backend: `MondayApi` — never raw `monday-sdk-js`\n- Verify column value formats with `ask_developer_docs` before mutating\n- Use `for await` for paginated readers\n'
  : '';

const impl = await agent(
  '## Implementer\n\n' +
    'You are a senior engineer implementing a task for **monday-priority-integration** (Express.js + TypeScript backend).\n\n' +
    planBlock +
    '### Hard rules\n' +
    '- `unknown` not `any` — Biome `noExplicitAny` will error\n' +
    '- Guard clauses at the top — no deep nesting\n' +
    '- Parse inputs with Zod at route boundary; trust typed state inside logic\n' +
    '- Throw descriptive errors on invalid state — use existing error classes\n' +
    '- Functions must read like English sentences — no cryptic names\n' +
    '- `asyncHandler` on every async route handler\n' +
    '- `ServerResponse.success()` / `ServerResponse.failure()` for all responses\n' +
    '- `src/*` path alias, never `../../`\n' +
    domainBlock +
    mondayBlock +
    '\n### After writing code\n' +
    '1. Run `npm run lint` — fix all Biome errors before reporting done\n' +
    (plan.test_required
      ? '2. Write tests using vitest. Run `npm test` — all must pass.\n'
      : '') +
    '\nUse the `backlog` skill **update-status** to set the task `' +
    TASK_REF +
    '` to `in-progress` as soon as you start, then `done` once all acceptance criteria pass.\n\n' +
    'Return structured output only.',
  { label: 'implement', phase: 'Implement', schema: IMPL_SCHEMA },
);

if (!impl) {
  return { plan, error: 'Implement agent returned no result.' };
}

log('Implemented: ' + impl.summary);
log(
  'Files changed: ' +
    impl.files_changed.map((f) => f.change_type + ' ' + f.path).join(', '),
);
if (impl.blockers) log('Blockers: ' + impl.blockers);

// ─── Phase 3: Review — 2 parallel reviewers ───

phase('Review');

const diffContext =
  'Run `git diff HEAD` and `git status` to see all changes before reviewing.\n' +
  'Changed files expected: ' +
  impl.files_changed.map((f) => f.path).join(', ') +
  '\n\n';

const [correctnessReview, conventionsReview] = await parallel([
  () =>
    agent(
      '## Code Reviewer — Correctness & Logic\n\n' +
        'Review the implementation of task `' +
        TASK_REF +
        '` in the **monday-priority-integration** repo.\n\n' +
        diffContext +
        '### Your lens: correctness and bugs\n' +
        'Look for:\n' +
        '- Logic errors, off-by-one, null/undefined deref\n' +
        '- Missing error handling at system boundaries (external API calls, DB queries)\n' +
        '- Unhandled promise rejections\n' +
        '- Incorrect use of Priority ERP API (wrong entity names, missing key fields, no pagination when needed)\n' +
        '- Incorrect use of monday.com API (wrong column value format, missing `for await` on paginated readers)\n' +
        '- Race conditions or state mutations that break `asyncHandler` guarantees\n' +
        '- Security issues: command injection, missing input validation at boundaries\n\n' +
        'For each finding: file path, line hint if possible, severity (blocking/warning/nit), description, concrete fix.\n' +
        'Be ruthless on blocking issues. Approve only if zero blocking issues remain.\n\n' +
        'Structured output only.',
      { label: 'review:correctness', phase: 'Review', schema: REVIEW_SCHEMA },
    ),
  () =>
    agent(
      '## Code Reviewer — Conventions & Architecture\n\n' +
        'Review the implementation of task `' +
        TASK_REF +
        '` in the **monday-priority-integration** repo.\n\n' +
        diffContext +
        '### Your lens: conventions and architecture\n' +
        'Look for:\n' +
        '- `any` types — must be `unknown` with narrowing (Biome `noExplicitAny`)\n' +
        '- Deep nesting instead of guard clauses\n' +
        '- Validation logic inside business code instead of Zod at the boundary\n' +
        '- Raw `monday-sdk-js` or `fetch` instead of `@boostmoveo/monday-kit`\n' +
        '- Relative `../../` imports instead of `src/*` path alias\n' +
        '- Missing `asyncHandler` wrapper on async route handlers\n' +
        '- Using raw response object instead of `ServerResponse.success()` / `ServerResponse.failure()`\n' +
        '- New feature placed outside `src/workflow/<name>/` folder convention\n' +
        '- Router not registered in `workflow.routes.ts`\n' +
        '- New error class not extending from `src/common/errors/`\n' +
        '- Unnecessary comments explaining WHAT code does (names should do that)\n\n' +
        'For each finding: file path, line hint if possible, severity (blocking/warning/nit), description, concrete fix.\n' +
        'Approve only if zero blocking issues remain.\n\n' +
        'Structured output only.',
      { label: 'review:conventions', phase: 'Review', schema: REVIEW_SCHEMA },
    ),
]);

const allReviews = [correctnessReview, conventionsReview].filter(Boolean);
const allFindings = allReviews.flatMap((r) => r.findings);
const blockingFindings = allFindings.filter((f) => f.severity === 'blocking');
const approved = allReviews.every((r) => r.approved);

log(
  'Review: ' +
    allFindings.length +
    ' findings (' +
    blockingFindings.length +
    ' blocking) — ' +
    (approved ? 'approved' : 'needs fixes'),
);
if (blockingFindings.length > 0) {
  log(
    'Blocking: ' +
      blockingFindings.map((f) => f.file + ': ' + f.description).join(' | '),
  );
}

// ─── Phase 4: Commit ───

phase('Commit');

const findingsBlock =
  allFindings.length > 0
    ? '## Review findings\n\n' +
      allFindings
        .map(
          (f) =>
            '[' +
            f.severity.toUpperCase() +
            '] ' +
            f.file +
            (f.line_hint ? ':' + f.line_hint : '') +
            '\n  Issue: ' +
            f.description +
            '\n  Fix: ' +
            f.fix,
        )
        .join('\n\n') +
      '\n\n'
    : '## Review findings\n\nNone — implementation approved as-is.\n\n';

const commit = await agent(
  '## Committer\n\n' +
    'Finalize the implementation of task `' +
    TASK_REF +
    '` in **monday-priority-integration**.\n\n' +
    findingsBlock +
    '### Your job\n' +
    '1. Apply ALL **blocking** and **warning** fixes from the review findings above.\n' +
    '2. Run `npm run lint` — must be clean before committing.\n' +
    (plan.test_required ? '3. Run `npm test` — all tests must pass.\n' : '') +
    '3. Stage the changed files with `git add <file>` (never `git add -A`).\n' +
    '4. Commit using Conventional Commits format:\n' +
    '   - `feat:` new feature · `fix:` bug fix · `refactor:` no behavior change\n' +
    '   - Subject ≤50 chars, imperative mood ("add X" not "adds X")\n' +
    '   - Body only if the WHY is non-obvious\n' +
    '   - End with: `Co-Authored-By: Claude Sonnet 4.6 <noreply@anthropic.com>`\n' +
    '5. Report: status (committed / fixes-applied-then-committed / nothing-to-commit / failed), the commit message used, and how many review fixes were applied.\n\n' +
    'Do NOT push. Do NOT amend previous commits. Do NOT skip hooks (--no-verify).\n\n' +
    'Structured output only.',
  { label: 'commit', phase: 'Commit', schema: COMMIT_SCHEMA },
);

if (!commit) {
  return {
    plan,
    impl,
    reviews: allReviews,
    error: 'Commit agent returned no result.',
  };
}

log('Commit: ' + commit.status + ' — ' + commit.commit_message.split('\n')[0]);
if (commit.fixes_applied > 0) log('Fixes applied: ' + commit.fixes_applied);

return {
  task: TASK_REF,
  plan: {
    summary: plan.summary,
    files: plan.files.length,
    steps: plan.steps.length,
  },
  impl: {
    summary: impl.summary,
    files_changed: impl.files_changed.length,
    tests_written: impl.tests_written,
  },
  review: {
    findings: allFindings.length,
    blocking: blockingFindings.length,
    warnings: allFindings.filter((f) => f.severity === 'warning').length,
    approved,
  },
  commit: {
    status: commit.status,
    message: commit.commit_message.split('\n')[0],
    fixes_applied: commit.fixes_applied || 0,
  },
};
