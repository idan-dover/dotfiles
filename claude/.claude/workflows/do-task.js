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
      // Names of skills from the available-skills list that apply to this task.
      items: { type: 'string' },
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
      "No task reference provided. Pass it as args — e.g. Workflow({name: 'do-task', args: '#42'}) or a spec path.",
  };
}

// ─── Phase 1: Plan ───

phase('Plan');
log('Task ref: ' + TASK_REF);

const plan = await agent(
  '## Task Planner\n\n' +
    'You are a senior engineer planning an implementation for this project.\n\n' +
    '### Your job\n' +
    '1. Load the `backlog` skill and call **fetch** with this task reference: `' +
    TASK_REF +
    '`\n' +
    '2. Read the returned task AND its parent PRD in full.\n' +
    '3. Explore the codebase to understand the affected area:\n' +
    '   - Read CLAUDE.md / README for the architecture overview and conventions\n' +
    '   - Find the entry points and modules the task touches\n' +
    '   - Grep for existing patterns similar to what the task requires\n' +
    '4. Identify which of your available skills apply (return their names; empty if none):\n' +
    '   - Task has testable logic → `tdd`\n' +
    '   - Any other available skill whose description matches the task\n' +
    '5. Produce a precise implementation plan:\n' +
    '   - List every file to create/modify/delete with a one-line reason\n' +
    '   - Write ordered implementation steps (concrete enough to execute without re-reading the task)\n' +
    '   - Flag if tests are required\n' +
    '   - Note any caveats (external dependencies, unclear acceptance criteria, etc.)\n\n' +
    '### Conventions\n' +
    '- Follow the conventions documented in CLAUDE.md and shown by the surrounding code (structure, naming, imports, error handling, validation)\n' +
    '- Prefer extending existing patterns over introducing new ones\n\n' +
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

const skillsBlock = plan.domain_skills.length
  ? '\n### Skills to apply\n- Load and follow these skills: ' +
    plan.domain_skills.map((k) => '`' + k + '`').join(', ') +
    '\n'
  : '';

const impl = await agent(
  '## Implementer\n\n' +
    'You are a senior engineer implementing a task for this project.\n\n' +
    planBlock +
    '### Hard rules\n' +
    '- Follow the project conventions in CLAUDE.md and the surrounding code\n' +
    '- Guard clauses at the top — no deep nesting\n' +
    '- Validate input at the boundary; trust typed state inside the logic\n' +
    '- Throw descriptive errors on invalid state — use existing error types\n' +
    '- Functions must read like English sentences — no cryptic names\n' +
    skillsBlock +
    '\n### After writing code\n' +
    '1. Run the project lint/type-check command (find it in package.json, CLAUDE.md or the Makefile) — fix all errors before reporting done\n' +
    (plan.test_required
      ? '2. Write tests with the project test runner and run the test command — all must pass.\n'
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
        '` in this repo.\n\n' +
        diffContext +
        '### Your lens: correctness and bugs\n' +
        'Look for:\n' +
        '- Logic errors, off-by-one, null/undefined deref\n' +
        '- Missing error handling at system boundaries (external API calls, DB queries)\n' +
        '- Unhandled promise rejections\n' +
        '- Incorrect use of external APIs or libraries (wrong parameters, missing pagination, ignored return values)\n' +
        '- Race conditions or shared-state mutations\n' +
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
        '` in this repo.\n\n' +
        diffContext +
        '### Your lens: conventions and architecture\n' +
        'Look for:\n' +
        '- Violations of the conventions in CLAUDE.md or the surrounding code (structure, naming, imports, error handling, response shapes)\n' +
        '- Weak typing where the language allows stricter types\n' +
        '- Deep nesting instead of guard clauses\n' +
        '- Validation logic inside business code instead of at the boundary\n' +
        '- New code placed outside the folder or module convention\n' +
        '- New components not registered where the project expects them\n' +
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
    '` in this repo.\n\n' +
    findingsBlock +
    '### Your job\n' +
    '1. Apply ALL **blocking** and **warning** fixes from the review findings above.\n' +
    '2. Run the project lint/type-check command — must be clean before committing.\n' +
    (plan.test_required ? '3. Run the project test command — all tests must pass.\n' : '') +
    '3. Stage the changed files with `git add <file>` (never `git add -A`).\n' +
    '4. Commit using Conventional Commits format:\n' +
    '   - `feat:` new feature · `fix:` bug fix · `refactor:` no behavior change\n' +
    '   - Subject ≤50 chars, imperative mood ("add X" not "adds X")\n' +
    '   - Body only if the WHY is non-obvious\n' +
    '   - End with the Co-Authored-By trailer given in your instructions, if any\n' +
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
