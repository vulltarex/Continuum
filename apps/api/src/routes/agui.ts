/**
 * AG-UI 1.0 SSE endpoint: POST /ag-ui/run (@ag-ui/core + @ag-ui/encoder).
 * Streams RUN_STARTED, STEP_*, TOOL_CALL_*, STATE_SNAPSHOT, and RUN_FINISHED (interrupt/success).
 * Owned by Dev 1 (Issue #2).
 */
export function registerAgUiRoutes(): never {
  throw new Error('TODO(Issue #2 · Dev 1): implement POST /ag-ui/run with EventEncoder + interrupt/resume');
}
