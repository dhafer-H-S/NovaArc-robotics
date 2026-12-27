import { Outlet } from '@remix-run/react';

/**
 * Layout parent for /agents/:agentId/* (detail index + edit). Must be a pure
 * Outlet so the child routes render — a Remix flat-routing requirement.
 */
export default function AgentDetailLayout() {
  return <Outlet />;
}
