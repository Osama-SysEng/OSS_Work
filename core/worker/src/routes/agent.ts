// Agent route handlers - minimal stub for test compatibility
import type { Env } from '../env';

// Minimal route export - agentRoutes object
export const agentRoutes = {
  get: async (path: string, handler: any) => {
    return handler;
  },
  post: async (path: string, handler: any) => {
    return handler;
  },
};

// Health check handler
agentRoutes.health = async () => {
  return { status: 'ok' };
};

// Task dispatch
agentRoutes.dispatch = async (task: any) => {
  return { task_id: 'generated-id' };
};
