/**
 * AG-UI 1.0 SSE endpoint: POST /ag-ui/run (@ag-ui/core + @ag-ui/encoder).
 * Streams RUN_STARTED, STEP_*, TOOL_CALL_*, STATE_SNAPSHOT, and RUN_FINISHED (interrupt/success).
 * Owned by Claude 1 Pro (Full-Stack Engineer). Integrates with Neon's RecoveryWorkflowPort via WorkflowEventSink.
 */
export function registerAgUiRoutes(): never {
  throw new Error('TODO(Claude 1 Pro): implement POST /ag-ui/run with EventEncoder + interrupt/resume');
}
