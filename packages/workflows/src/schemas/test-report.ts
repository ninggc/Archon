/**
 * Test report schemas for DAG workflow test assertions.
 *
 * Provides structured pass/fail tracking per node when bash nodes use
 * test assertion fields (expect_stdout, expect_failure, extract_output).
 */
import { z } from '@hono/zod-openapi';

// ---------------------------------------------------------------------------
// Individual assertion result
// ---------------------------------------------------------------------------

export const testAssertionResultSchema = z.object({
  /** Assertion type: 'expect_stdout' | 'expect_failure' | 'extract_output' */
  type: z.enum(['expect_stdout', 'expect_failure', 'extract_output']),
  /** Whether the assertion passed */
  passed: z.boolean(),
  /** Expected value (e.g. the expect_stdout substring) */
  expected: z.string().optional(),
  /** Actual value observed */
  actual: z.string().optional(),
  /** Human-readable message on failure */
  message: z.string().optional(),
});

export type TestAssertionResult = z.infer<typeof testAssertionResultSchema>;

// ---------------------------------------------------------------------------
// Per-node test result
// ---------------------------------------------------------------------------

export const testNodeResultSchema = z.object({
  /** Node ID from the DAG */
  nodeId: z.string(),
  /** Overall node test status */
  status: z.enum(['pass', 'fail', 'skip', 'error']),
  /** Individual assertion results for this node */
  assertions: z.array(testAssertionResultSchema),
  /** Captured stdout from the bash execution */
  stdout: z.string(),
  /** Captured stderr from the bash execution */
  stderr: z.string(),
  /** Execution duration in milliseconds */
  durationMs: z.number(),
  /** Exit code of the subprocess (null if not applicable) */
  exitCode: z.number().nullable(),
});

export type TestNodeResult = z.infer<typeof testNodeResultSchema>;

// ---------------------------------------------------------------------------
// Workflow-level test report
// ---------------------------------------------------------------------------

export const testReportSchema = z.object({
  /** Workflow run ID */
  workflowRunId: z.string(),
  /** Workflow name */
  workflowName: z.string().optional(),
  /** ISO 8601 timestamp when the test run started */
  startedAt: z.string(),
  /** ISO 8601 timestamp when the test run completed */
  completedAt: z.string().optional(),
  /** Total duration in milliseconds */
  durationMs: z.number().optional(),
  /** Per-node test results */
  results: z.array(testNodeResultSchema),
  /** Summary counts */
  summary: z.object({
    total: z.number(),
    passed: z.number(),
    failed: z.number(),
    skipped: z.number(),
    errors: z.number(),
  }),
});

export type TestReport = z.infer<typeof testReportSchema>;

// ---------------------------------------------------------------------------
// Helper: build summary from results array
// ---------------------------------------------------------------------------

/**
 * Compute summary counts from a list of node test results.
 */
export function buildTestSummary(results: TestNodeResult[]): TestReport['summary'] {
  return {
    total: results.length,
    passed: results.filter(r => r.status === 'pass').length,
    failed: results.filter(r => r.status === 'fail').length,
    skipped: results.filter(r => r.status === 'skip').length,
    errors: results.filter(r => r.status === 'error').length,
  };
}
