import { API_BASE } from './api';

// What a section says when it can't show its answer.
export const PENDING_ANSWERS = {
  loading: 'Loading…',
  error: `Couldn’t reach the stats API at ${API_BASE}. Is the pipeline running?`,
  empty: 'No data in this time window yet. The pipeline may have only just started.',
};

// Why a section can't show its answer yet, or null when it can.
export const pendingReason = (status, isEmpty) =>
  status !== 'ready' ? status : isEmpty ? 'empty' : null;
