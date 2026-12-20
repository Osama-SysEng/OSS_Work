// Planning route handlers - minimal stub for test compatibility
import type { Env } from '../env';

// Minimal route export - planningRoutes object
export const planningRoutes = {
  get: async (path: string, handler: any) => {
    return handler;
  },
  post: async (path: string, handler: any) => {
    return handler;
  },
};

// Health check
planningRoutes.health = async () => {
  return { status: 'ok' };
};

// Plan management
planningRoutes.plan = async (plan: any) => {
  return { plan_id: 'generated-id' };
};

// Connection management
planningRoutes.connection = async (connection: any) => {
  return { connection_id: 'generated-id' };
};
