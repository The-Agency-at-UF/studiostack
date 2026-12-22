// The runtime opens at most one connection per invocation. Keep some of the restricted login's
// connections (set in backend/database/api-grants.ts) free for diagnostics/maintenance.
// shortcut: 10 executions because db.t4g.micro is short on memory, raise after moving to a larger instance.
export const productionCapacity = {
  databaseConnections: 12,
  reservedConcurrency: 10,
  routeSettings: { ThrottlingRateLimit: 25, ThrottlingBurstLimit: 50 },
} as const

export function assertProductionCapacity(accountConcurrency: number) {
  if (accountConcurrency < 100 + productionCapacity.reservedConcurrency) {
    throw new Error('Production capacity requires sufficient reservable Lambda concurrency')
  }
  if (productionCapacity.reservedConcurrency >= productionCapacity.databaseConnections) {
    throw new Error('Production runtime must leave database connection headroom')
  }
}
