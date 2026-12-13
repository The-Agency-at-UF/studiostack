import type { DatabaseClient } from './client'

/** Call only after resource authorization and existing key/hash validation.
 * The caller holds its mutation lock. All successful writes here return HTTP 200.
 * After expiry the permanent event still suppresses writes and returns current state.
 */
export function receipts(client: DatabaseClient, org: string, actor: string, scope: string) {
  return {
    async save<T>(id: string, response: T) {
      await client.query(`INSERT INTO app.mutation_receipts
        (organization_id,actor_id,scope,request_id,response) VALUES ($1,$2,$3,$4,$5)`,
        [org,actor,scope,id,JSON.stringify(response)])
      return response
    },
    async replay<T>(id: string, current: () => T | Promise<T>) {
      const result = await client.query(`SELECT response FROM app.mutation_receipts
        WHERE organization_id=$1 AND actor_id=$2 AND scope=$3 AND request_id=$4
        AND expires_at>now()`, [org,actor,scope,id])
      return result.rows[0]?.response ?? current()
    },
  }
}
