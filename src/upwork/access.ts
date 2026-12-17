import type { Lane } from './lanes.ts';

const READS: Record<string, readonly string[]> = {
  find_jobs: ['search', 'get', 'smart_search'],
  get_freelancer_dashboard: ['check'],
  list_freelancer_proposals: ['list', 'invitations', 'get', 'list_highlights'],
  get_profile: ['get', 'list_highlights'],
  get_rate_insights: ['get'],
  get_messages: ['list_rooms', 'list_messages'],
  search_help_center: ['search'],
};

/**
 * The complete list of Upwork operations this service may perform.
 * Writes exist only on the interactive lane: preparing a proposal, adding a boost to a submitted one, confirming either, and
 * answering in a conversation that exists already.
 * A proposal never carries a boost.
 */
export function isAllowed(lane: Lane, tool: string, action: string, params: Record<string, unknown> = {}): boolean {
  if (READS[tool]?.includes(action)) return true;
  if (lane !== 'interactive') return false;
  if (tool === 'manage_proposals' && action === 'edit') return Object.keys(params).sort().join() === 'boost_connects,proposal_id';
  if (tool === 'manage_proposals') return action === 'create' && !('boost_connects' in params);
  if (tool === 'send_message') return action === 'send' && Object.keys(params).sort().join() === 'message,room_id';
  if (tool === 'confirm_preview') return action === 'confirm' && (params.type === 'proposal' || params.type === 'proposal_edit_terms');
  return false;
}
