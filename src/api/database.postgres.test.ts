import {feedbackTask,emailHash,type FeedbackRequest} from '../../backend/email/feedback'
import {alertOutboxTask,type AlertOutboxRequest} from '../../backend/alerts/outbox'
import {reconcileAlertsTask} from '../../backend/alerts/reconciliation'
import {bugReportOutboxTask,type BugReportOutboxRequest} from '../../backend/bug-reports/outbox'
import type {AlertRequest} from '../../backend/alerts/routes'
import type {AppAlert,AlertPreferences} from '../types/alerts'
import type {ReportRequest} from '../../backend/equipment/report-routes'
import type {EquipmentRequest} from '../../backend/equipment/routes'
import type {EquipmentReservation,EquipmentReport,EquipmentAvailability} from '../types/equipment'
// @vitest-environment node
import { outboxTask } from '../../backend/production/outbox'
import { deliverNotifications } from '../../backend/production/notifications'
import { dispatchAccounts } from '../../backend/accounts/repository'
import { deletionTask } from '../../backend/accounts/deletion'
import {directoryTask,type DirectoryRequest} from '../../backend/accounts/directory'
import {joinCodeAlphabet,joinCodeHash} from '../../backend/accounts/join-codes'
import {invitationQueueRequest,invitationQueueTask,type InvitationQueueRequest} from '../../backend/accounts/queue'
import type {AccountRequest} from '../../backend/accounts/routes'
import type {JoinCode,ManagedMember,OnboardingOverview,OrganizationInvitation,OrganizationSettings,OwnAccessRequest,PendingAccessRequest,WorkspaceDomain} from '../types/accounts'
import type { ProductionRequest } from '../../backend/production/repository'
import { emptyBrief, type ProductionBrief, type BriefCommand, type ProductionSettings } from '../types/production'
import { randomUUID } from 'node:crypto'
import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import pg from 'pg'
import type { createDatabase, DatabaseClient } from '../../backend/database/client'
import { loadMigrations } from '../../backend/database/migrations'
import { databaseApiGrants } from '../../backend/database/api-grants'
import { retentionTask } from '../../backend/database/retention'
import { createApiRepository } from '../../backend/database/api-repository'
import type { Identity } from '../../backend/database/api-repository'
import type { ApiEquipment, ApiPage, ApiReservation, ApiUser, ApiOrganization } from '../types/database-api'

const connectionString = process.env.DATABASE_API_TEST_URL
const integration = connectionString ? describe : describe.skip
integration('real PostgreSQL: restricted role, tenant isolation and concurrent reservations', () => {
  let operator: pg.Client
  const organizationId = randomUUID(), otherOrganizationId = randomUUID()
  const issuer = 'https://cognito-idp.us-east-2.amazonaws.com/us-east-2_test'
  const owner: Identity = { issuer, subject: 'owner', email: null }
  const member: Identity = { issuer, subject: 'member', email: null }
  const secondMember: Identity = { issuer, subject: 'second-member', email: null }
  const outsider: Identity = { issuer, subject: 'outsider', email: null }
  const suspended: Identity = { issuer, subject: 'suspended', email: null }
  let profiles: Record<string, ApiUser>
  const repository = createApiRepository({
    async withClient<T>(operation: (client: DatabaseClient) => Promise<T>) {
      const client = new pg.Client({ connectionString, connectionTimeoutMillis: 2000 })
      try {
        await client.connect()
        // Local disposable DB only. Real SQL executes under the same restricted
        // role/grants as runtime; production TLS is covered by connection tests.
        await client.query('SET ROLE "studiostack_dev_app"')
        return await operation(client)
      } finally { await client.end() }
    },
  } as Pick<ReturnType<typeof createDatabase>, 'withClient'>, Date.now, {
    signUpload: async photo => ({ url: 'https://private.test', fields: { key: photo.stagingKey } }),
    finalize: async photo => ({ key: `photos/${photo.organizationId}/${photo.id}.jpg`, width: 80, height: 60, size: 400, sha256: 'a'.repeat(64) }),
    signDownload: async () => ({ url: 'https://private.test/signed', expiresIn: 60 }),
  }, { signUpload: async () => ({ url: 'https://files.test', fields: {} }), verify: async () => {}, signDownload: async () => ({ url: 'https://files.test/signed', expiresIn: 60 }) })
  const listPage = { limit: 100, after: null }
  const startsAt = new Date(Date.now() + 86400_000).toISOString()
  const endsAt = new Date(Date.parse(startsAt) + 3600_000).toISOString()
  async function equipment() {
    return await repository.execute(owner, { operation: 'createEquipment', organizationId, input: { equipmentCode: `QR-${randomUUID()}`, name: 'Test camera', category: 'Camera & Accessories' } }) as ApiEquipment
  }
  function booking(item: ApiEquipment, requestId = randomUUID()) {
    return { name: 'Test booking', startsAt, endsAt, equipmentIds: [item.id], requestId }
  }
  beforeAll(async () => {
    const target = new URL(connectionString!)
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) || target.pathname !== '/studiostack_api_test') throw new Error('Integration tests require a disposable localhost studiostack_api_test database')
    operator = new pg.Client({ connectionString, connectionTimeoutMillis: 2000 })
    await operator.connect()
    // Do not reset/drop an existing schema: tests require a fresh test database.
    for (const migration of await loadMigrations()) await operator.query(migration.sql)
    await operator.query('CREATE ROLE "studiostack_dev_app" NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT')
    await operator.query(databaseApiGrants('dev'))
    profiles = {}
    for (const identity of [owner, member, secondMember, outsider, suspended]) profiles[identity.subject] = await repository.execute(identity, { operation: 'register', displayName: identity.subject }) as ApiUser
    await operator.query('INSERT INTO app.organizations (id, slug, name) VALUES ($1, $2, $3), ($4, $5, $6)', [organizationId, 'test-org', 'Test Org', otherOrganizationId, 'other-org', 'Other Org'])
    // Handoff tests run inside a check-in area around Weimer Hall, like the Agency's.
    await operator.query("UPDATE app.organizations SET check_in_label='Weimer Hall',check_in_latitude=29.6478,check_in_longitude=-82.3473,check_in_radius_meters=1600 WHERE id=$1",[organizationId])
    for (const identity of [owner, member, secondMember, suspended]) await operator.query('INSERT INTO app.organization_memberships (organization_id, user_id, role, status) VALUES ($1, $2, $3, $4)', [organizationId, profiles[identity.subject].id, identity === owner ? 'owner' : identity === member ? 'client_services' : 'production', identity === suspended ? 'suspended' : 'active'])
    await operator.query('INSERT INTO app.organization_memberships (organization_id, user_id, role, status) VALUES ($1, $2, $3, $4)', [otherOrganizationId, profiles.outsider.id, 'owner', 'active'])
  }, 30_000)
  afterAll(async () => { await operator?.end() })
  it('upserts only the current user and lists only active organizations', async () => {
    expect(await repository.execute(member, { operation: 'register', displayName: 'Updated' })).toMatchObject({ id: profiles.member.id, email: null, displayName: 'Updated' })
    expect(await repository.execute(member, { operation: 'organizations', page: listPage })).toMatchObject({ items: [{ id: organizationId }], nextCursor: null })
    expect(await repository.execute(suspended, { operation: 'organizations', page: listPage })).toMatchObject({ items: [] })
  })
  it('persists submitted bug reports once and keeps other organizations out',async()=>{
    const input={operation:'bugReport' as const,organizationId,kind:'bug' as const,title:'Test issue',description:'Details\nwith context',pagePath:'/inventory/',requestId:randomUUID()}
    const first=await repository.execute(member,input) as {id:string}
    expect(await repository.execute(member,input)).toEqual(first)
    await expect(repository.execute(member,{...input,title:'Different'})).rejects.toMatchObject({status:409})
    await expect(repository.execute(outsider,input)).rejects.toMatchObject({status:403})
    const own=await repository.execute(member,{operation:'bugReports',organizationId,kind:'bug',page:listPage}) as ApiPage<{id:string}>;expect(own.items).toEqual([expect.objectContaining({id:first.id})])
    const other=await repository.execute(secondMember,{operation:'bugReports',organizationId,kind:'bug',page:listPage}) as ApiPage<{id:string}>;expect(other.items).toEqual([])
    const rows=await operator.query('SELECT count(*)::int AS count FROM app.bug_reports WHERE organization_id=$1 AND id=$2',[organizationId,first.id]);expect(rows.rows[0].count).toBe(1)

    const feature=await repository.execute(member,{...input,kind:'feature',requestId:randomUUID()}) as {id:string}
    const features=await repository.execute(member,{operation:'bugReports',organizationId,kind:'feature',page:listPage}) as ApiPage<{id:string}>;expect(features.items).toEqual([expect.objectContaining({id:feature.id})])
    const bugs=await repository.execute(member,{operation:'bugReports',organizationId,kind:'bug',page:listPage}) as ApiPage<{id:string}>;expect(bugs.items).toEqual([expect.objectContaining({id:first.id})])
  })
  it('only lets admins delete unused equipment at its current version', async () => {
    const item = await equipment()
    const remove = { operation: 'deleteEquipment' as const, organizationId, itemId: item.id, version: 1 }
    await expect(repository.execute(member, remove)).rejects.toMatchObject({status:403})
    await expect(repository.execute(outsider, {...remove, organizationId:otherOrganizationId})).rejects.toMatchObject({status:404})
    await expect(repository.execute(owner, {...remove, version:2})).rejects.toMatchObject({status:409})
    await expect(repository.execute(owner, remove)).resolves.toEqual({id:item.id})
    await expect(repository.execute(owner, remove)).rejects.toMatchObject({status:404})
    const booked = await equipment()
    const reservation=await repository.execute(owner, {operation:'createReservation',organizationId,input:booking(booked)}) as EquipmentReservation
    await expect(repository.execute(owner, {...remove,itemId:booked.id})).rejects.toThrow(/history/)
    await workflow(owner,reservation.id,'{reservationId}',{...booking(await equipment()),version:reservation.version},'PATCH')
    await expect(repository.execute(owner, {...remove,itemId:booked.id})).rejects.toThrow(/history/)
  })
  it('persists admin inventory changes and refuses member writes', async () => {
    const item = await equipment()
    expect(await repository.execute(owner, { operation: 'updateEquipment', organizationId, itemId: item.id, input: { name: 'Updated camera', version: 1 } })).toMatchObject({ id: item.id, name: 'Updated camera' })
    await expect(repository.execute(member, { operation: 'updateEquipment', organizationId, itemId: item.id, input: { status: 'retired', version: 1 } })).rejects.toMatchObject({ status: 403 })
    const list = await repository.execute(member, { operation: 'inventory', organizationId, page: { limit: 1, after: null } }) as ApiPage<ApiEquipment>
    expect(list.items).toHaveLength(1)
    if (list.nextCursor) expect((await repository.execute(member, { operation: 'inventory', organizationId, page: { limit: 1, after: list.nextCursor } }) as ApiPage<ApiEquipment>).items[0].id).not.toBe(list.items[0].id)
  })
  it('enforces admin-only member lists', async () => {
    await expect(repository.execute(member, { operation: 'members', organizationId, page: listPage })).rejects.toMatchObject({ status: 403 })
    expect((await repository.execute(owner, { operation: 'members', organizationId, page: listPage }) as ApiPage<ApiUser>).items).toHaveLength(4)
  })
  it('requires organization ownership, completion and attachment for private photos', async () => {
    const input = { organizationId, contentType: 'image/jpeg' as const, size: 500, requestId: randomUUID() }
    await expect(repository.execute(member, { operation: 'photoUpload', organizationId, input })).rejects.toMatchObject({ status: 403 })
    const uploaded = await repository.execute(owner, { operation: 'photoUpload', organizationId, input }) as { photoId: string }
    expect(await repository.execute(owner, { operation: 'photoUpload', organizationId, input })).toMatchObject({ photoId: uploaded.photoId })
    const item = await equipment()
    await expect(repository.execute(owner, { operation: 'updateEquipment', organizationId, itemId: item.id, input: { photoId: uploaded.photoId, version: 1 } })).rejects.toMatchObject({ status: 409 })
    expect(await repository.execute(owner, { operation: 'completePhoto', organizationId, photoId: uploaded.photoId })).toMatchObject({ photoId: uploaded.photoId, width: 80 })
    expect(await repository.execute(owner, { operation: 'updateEquipment', organizationId, itemId: item.id, input: { photoId: uploaded.photoId, version: 1 } })).toMatchObject({ photoId: uploaded.photoId })
    expect(await repository.execute(member, { operation: 'downloadPhoto', organizationId, itemId: item.id })).toMatchObject({ photoId: uploaded.photoId, expiresIn: 60 })
    await expect(repository.execute(outsider, { operation: 'downloadPhoto', organizationId, itemId: item.id })).rejects.toMatchObject({ status: 403 })
    const second = await equipment()
    await expect(repository.execute(owner, { operation: 'updateEquipment', organizationId, itemId: second.id, input: { photoId: uploaded.photoId, version: 1 } })).rejects.toMatchObject({ status: 409 })
    await repository.execute(owner, { operation: 'updateEquipment', organizationId, itemId: item.id, input: { photoId: null, version: 2 } })
    await expect(repository.execute(member, { operation: 'downloadPhoto', organizationId, itemId: item.id })).rejects.toMatchObject({ status: 404 })
  })
  it.each([outsider, suspended])('rejects unauthorized membership $subject', async identity => {
    await expect(repository.execute(identity, { operation: 'inventory', organizationId, page: listPage })).rejects.toMatchObject({ status: 403 })
  })
  it('permits exactly one of two simultaneous overlapping bookings', async () => {
    const item = await equipment()
    const results = await Promise.allSettled([member, secondMember].map(identity => repository.execute(identity, { operation: 'createReservation', organizationId, input: booking(item) })))
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter(result => result.status === 'rejected')).toEqual([expect.objectContaining({ reason: expect.objectContaining({ status: 409 }) })])
    const persisted = await operator.query('SELECT count(*)::int AS count FROM app.reservation_items WHERE equipment_id = $1', [item.id])
    expect(persisted.rows[0].count).toBe(1)
  })
  it('makes simultaneous retries idempotent and rejects changed content', async () => {
    const item = await equipment(), input = booking(item)
    const request = { operation: 'createReservation' as const, organizationId, input }
    const responses = await Promise.all([repository.execute(member, request), repository.execute(member, request)]) as ApiReservation[]
    expect(responses[0].id).toBe(responses[1].id)
    await expect(repository.execute(member, { ...request, input: { ...input, name: 'Changed' } })).rejects.toMatchObject({ status: 409 })
  })
  it('replays the original booking after cancellation and deduplicates beyond receipt expiry',async()=>{
    const item=await equipment(),input=booking(item)
    const create=()=>repository.execute(member,{operation:'createReservation',organizationId,input}) as Promise<ApiReservation>
    const first=await create()
    await repository.execute(owner,{operation:'cancelReservation',organizationId,reservationId:first.id,version:1})
    expect(await create()).toEqual(JSON.parse(JSON.stringify(first)))
    await operator.query("UPDATE app.mutation_receipts SET expires_at=now()-interval '1 minute' WHERE request_id=$1",[input.requestId])
    await operator.query('SELECT app.purge_expired_receipts()')
    expect(await create()).toMatchObject({id:first.id,status:'cancelled'})
  })
  it('allows adjacent half-open time intervals but refuses overlapping intervals', async () => {
    const item = await equipment()
    await repository.execute(member, { operation: 'createReservation', organizationId, input: booking(item) })
    await expect(repository.execute(secondMember, { operation: 'createReservation', organizationId, input: booking(item) })).rejects.toMatchObject({ status: 409 })
    expect(await repository.execute(secondMember, { operation: 'createReservation', organizationId, input: { ...booking(item), startsAt: endsAt, endsAt: new Date(Date.parse(endsAt) + 3600_000).toISOString() } })).toMatchObject({ status: 'confirmed' })
  })
  it('keeps member reservations private, permits admin cancellation, and retains history', async () => {
    const item = await equipment()
    const result = await repository.execute(member, { operation: 'createReservation', organizationId, input: booking(item) }) as ApiReservation
    await expect(repository.execute(secondMember, { operation: 'reservation', organizationId, reservationId: result.id })).rejects.toMatchObject({ status: 404 })
    const ownList = await repository.execute(secondMember, { operation: 'reservations', organizationId, page: listPage }) as ApiPage<ApiReservation>
    expect(ownList.items.every(reservation => reservation.userId === profiles[secondMember.subject].id)).toBe(true)
    expect(await repository.execute(owner, { operation: 'cancelReservation', organizationId, reservationId: result.id, version: 1 })).toMatchObject({ status: 'cancelled' })
    await expect(repository.execute(member, { operation: 'reservation', organizationId, reservationId: result.id })).rejects.toMatchObject({status:404})
    expect(await repository.execute(owner, { operation: 'reservation', organizationId, reservationId: result.id })).toMatchObject({ status: 'cancelled' })
    expect(await repository.execute(secondMember, { operation: 'createReservation', organizationId, input: booking(item) })).toMatchObject({ status: 'confirmed' })
  })
  it('refuses to retire an item with a future confirmed reservation', async () => {
    const item = await equipment()
    await repository.execute(member, { operation: 'createReservation', organizationId, input: booking(item) })
    await expect(repository.execute(owner, { operation: 'updateEquipment', organizationId, itemId: item.id, input: { status: 'retired', version: 1 } })).rejects.toMatchObject({ status: 409 })
  })
  it('enforces RLS without context and excludes other organizations with context', async () => {
    await equipment()
    const connection = new pg.Client({ connectionString })
    try {
      await connection.connect(); await connection.query('SET ROLE "studiostack_dev_app"')
      expect((await connection.query('SELECT id FROM app.inventory')).rows).toEqual([])
      await connection.query('BEGIN')
      await connection.query("SELECT set_config('app.organization_id', $1, true)", [otherOrganizationId])
      expect((await connection.query('SELECT id FROM app.inventory')).rows).toEqual([])
      await expect(connection.query('INSERT INTO app.inventory (organization_id, equipment_code, name, category) VALUES ($1, $2, $3, $4)', [organizationId, 'wrong-org', 'Bad', 'Audio'])).rejects.toMatchObject({ code: '42501' })
      await connection.query('ROLLBACK')
    } finally { await connection.end() }
  })
  it('does not grant schema migration, hard-deletion or identity-rewrite permissions to runtime', async () => {
    const connection = new pg.Client({ connectionString })
    try {
      await connection.connect(); await connection.query('SET ROLE "studiostack_dev_app"')
      for (const sql of ['CREATE TABLE app.forbidden (id int)', 'UPDATE app.organization_memberships SET user_id = user_id', 'UPDATE app.users SET cognito_subject = cognito_subject', 'DELETE FROM app.users', 'DELETE FROM app.inventory']) {
        await expect(connection.query(sql)).rejects.toMatchObject({ code: '42501' })
      }
    } finally { await connection.end() }
  })
  it('rejects cross-organization equipment through composite foreign keys as well as the API', async () => {
    const ownItem = await equipment()
    const otherItem = await repository.execute(outsider, { operation: 'createEquipment', organizationId: otherOrganizationId, input: { equipmentCode: 'OTHER-QR', name: 'Other camera', category: 'Audio' } }) as ApiEquipment
    await expect(repository.execute(member, { operation: 'createReservation', organizationId, input: booking(otherItem) })).rejects.toMatchObject({ status: 409 })
    const reservation = await repository.execute(member, { operation: 'createReservation', organizationId, input: booking(ownItem) }) as ApiReservation
    const connection = new pg.Client({ connectionString })
    try {
      await connection.connect(); await connection.query('SET ROLE "studiostack_dev_app"'); await connection.query('BEGIN')
      await connection.query("SELECT set_config('app.organization_id', $1, true)", [organizationId])
      await expect(connection.query('INSERT INTO app.reservation_items (organization_id, reservation_id, equipment_id) VALUES ($1, $2, $3)', [organizationId, reservation.id, otherItem.id])).rejects.toMatchObject({ code: '23503' })
      await connection.query('ROLLBACK')
    } finally { await connection.end() }
  })
  function production(identity: Identity, input: Omit<ProductionRequest, 'operation' | 'organizationId' | 'page'> & Partial<Pick<ProductionRequest,'organizationId'|'page'>>) {
    return repository.execute(identity,{ operation:'production',organizationId,page:listPage,...input })
  }
  it('lets Client Services and Production create briefs, each private to its author until submitted',async()=>{
    expect(await production(member,{resource:'access',method:'GET'})).toMatchObject({canCreateBrief:true,canAdminister:false})
    expect(await production(secondMember,{resource:'access',method:'GET'})).toMatchObject({canCreateBrief:true,canAdminister:false})
    const held=await draft(secondMember)
    expect(held).toMatchObject({status:'draft'})
    await expect(production(member,{resource:'briefs',method:'GET',briefId:held.id})).rejects.toMatchObject({status:404})
  })
  async function draft(author: Identity = member) {
    const data = { ...emptyBrief(), projectName:'Example shoot', client:'Example client',managers:'Account manager',deliveryDate:new Date(Date.now()+30*86400_000).toISOString().slice(0,10), productionTypes:['Videography' as const],fields:{ summary:'Film an interview.',objective:'Introduce the program.',audience:'Students',platform:'YouTube',deliverables:'One interview film.',location:'Campus',shootEstimate:'Next week',proposedStart:new Date(Date.now()+7*86400_000).toISOString().slice(0,10),proposedEnd:new Date(Date.now()+7*86400_000).toISOString().slice(0,10) } }
    return await production(author,{resource:'briefs',method:'POST',body:{data,requestId:randomUUID()}}) as ProductionBrief
  }
  async function command(identity:Identity,b:ProductionBrief,action:BriefCommand['action'],comment='') {
    return await production(identity,{resource:'actions',method:'POST',briefId:b.id,body:{action,version:b.version,requestId:randomUUID(),comment}}) as ProductionBrief
  }
  it('agency: client accounts stay tenant scoped and group briefs and bookings',async()=>{
    const c=await production(owner,{resource:'clients',method:'POST',body:{name:'Agency test client'}}) as {id:string}
    expect(await production(owner,{resource:'clients',method:'POST',body:{name:'agency TEST client'}})).toMatchObject({id:c.id})
    await expect(production(member,{resource:'clients',method:'POST',body:{name:'Unauthorized'}})).rejects.toMatchObject({status:403})
    const d=await draft()
    const saved=await production(member,{resource:'briefs',method:'PATCH',briefId:d.id,body:{version:d.version,requestId:randomUUID(),data:{...d.data,clientAccountId:c.id}}}) as ProductionBrief
    expect(saved.data).toMatchObject({clientAccountId:c.id,client:'Agency test client'})
    const storedCopy=async()=>(await operator.query('SELECT data ? \'clientAccountId\' AS copied,client_account_id AS "clientAccountId" FROM app.production_briefs WHERE id=$1',[saved.id])).rows[0]
    expect(await storedCopy()).toEqual({copied:false,clientAccountId:c.id})
    await operator.query("UPDATE app.production_briefs SET data=data||jsonb_build_object('clientAccountId',client_account_id) WHERE id=$1",[saved.id])
    await operator.query((await loadMigrations()).find(m=>m.name==='015_brief_client_account_single_source.sql')!.sql)
    expect(await storedCopy()).toEqual({copied:false,clientAccountId:c.id})
    expect((await production(member,{resource:'briefs',method:'GET',briefId:saved.id}) as ProductionBrief).data).toMatchObject({clientAccountId:c.id})
    const other=(await operator.query('INSERT INTO app.client_accounts(organization_id,name) VALUES($1,$2) RETURNING id',[otherOrganizationId,'Other tenant client'])).rows[0]
    await expect(production(member,{resource:'briefs',method:'PATCH',briefId:saved.id,body:{version:saved.version,requestId:randomUUID(),data:{...saved.data,clientAccountId:other.id}}})).rejects.toMatchObject({status:400})
    const item=await equipment(),r=await repository.execute(member,{operation:'createReservation',organizationId,input:{...booking(item),clientAccountId:c.id}}) as ApiReservation
    expect(r.clientAccountId).toBe(c.id)
  })
  it('agency: leadership assigns active crew and commits one private alert per assignment',async()=>{
    const b=await command(owner,await command(member,await draft(),'submit'),'approve')
    const crewCommand={version:b.version,requestId:randomUUID(),assignments:[{userId:profiles[secondMember.subject].id,role:'Videographer'}]}
    await expect(production(member,{resource:'crew',method:'POST',briefId:b.id,body:crewCommand})).rejects.toMatchObject({status:403})
    await expect(production(owner,{resource:'crew',method:'POST',briefId:b.id,body:{...crewCommand,assignments:[{userId:profiles.outsider.id,role:'Crew'}]}})).rejects.toMatchObject({status:400})
    const assigned=await production(owner,{resource:'crew',method:'POST',briefId:b.id,body:crewCommand}) as ProductionBrief
    expect(assigned.crew).toEqual([expect.objectContaining({userId:profiles[secondMember.subject].id,role:'Videographer'})])
    await production(owner,{resource:'crew',method:'POST',briefId:b.id,body:crewCommand})
    const inbox=await alerts<ApiPage<AppAlert>>(secondMember),matches=inbox.items.filter(a=>a.targetPath===`/production/?brief=${b.id}`)
    expect(matches).toHaveLength(1);expect(matches[0]).toMatchObject({kind:'production_assignment',emailStatus:'skipped'})
    expect((await alerts<ApiPage<AppAlert>>(member)).items.some(a=>a.id===matches[0].id)).toBe(false)
    expect(await production(secondMember,{resource:'briefs',method:'GET',briefId:b.id})).toMatchObject({id:b.id})
    await production(owner,{resource:'crew',method:'POST',briefId:b.id,body:{version:assigned.version,requestId:randomUUID(),assignments:[]}})
  })
  it('agency: concurrent shoots cannot assign the same person twice',async()=>{
    const a=await command(owner,await command(member,await draft(),'submit'),'approve'),b=await command(owner,await command(member,await draft(),'submit'),'approve')
    const outcomes=await Promise.allSettled([a,b].map(brief=>production(owner,{resource:'crew',method:'POST',briefId:brief.id,body:{version:brief.version,requestId:randomUUID(),assignments:[{userId:profiles[secondMember.subject].id,role:'Crew'}]}})))
    expect(outcomes.filter(r=>r.status==='fulfilled')).toHaveLength(1)
    expect(outcomes.find(r=>r.status==='rejected')).toMatchObject({reason:{status:409}})
    const winner=(outcomes.find(r=>r.status==='fulfilled') as PromiseFulfilledResult<ProductionBrief>).value
    await production(owner,{resource:'crew',method:'POST',briefId:winner.id,body:{version:winner.version,requestId:randomUUID(),assignments:[]}})
  })
  it('production: only admins assign active reviewers and ELT memberships',async()=>{
    const settings = {version:0,reviewerIds:[profiles[secondMember.subject].id],executiveIds:[],approvalConfirmsDates:true}
    await expect(production(member,{resource:'settings',method:'PATCH',body:settings})).rejects.toMatchObject({status:403})
    await expect(production(owner,{resource:'settings',method:'PATCH',body:{...settings,reviewerIds:[profiles.outsider.id]}})).rejects.toMatchObject({status:400})
    expect(await production(owner,{resource:'settings',method:'PATCH',body:settings})).toMatchObject({version:1})
    await expect(production(owner,{resource:'settings',method:'PATCH',body:settings})).rejects.toMatchObject({status:409})
    expect(await production(secondMember,{resource:'access',method:'GET'})).toMatchObject({canReview:true,canAdminister:false})
    expect(await production(owner,{resource:'access',method:'GET'})).toMatchObject({canReview:true,canAdminister:true})
  })
  it('agency: owners, administrators and the creator delete and restore client accounts; bookings keep their link',async()=>{
    type Client={id:string;name:string;version:number;createdBy:string|null;deletedAt:string|null}
    const patch=(who:Identity,c:Client,deleted:boolean)=>production(who,{resource:'clients',method:'PATCH',clientId:c.id,body:{name:c.name,deleted,version:c.version}}) as Promise<Client>
    // secondMember is Production leadership (previous test), not an administrator.
    const mine=await production(secondMember,{resource:'clients',method:'POST',body:{name:'Lead-created client'}}) as Client
    const owners=await production(owner,{resource:'clients',method:'POST',body:{name:'Owner-created client'}}) as Client
    expect(mine).toMatchObject({createdBy:profiles[secondMember.subject].id,deletedAt:null})
    const item=await equipment(),r=await repository.execute(member,{operation:'createReservation',organizationId,input:{...booking(item),clientAccountId:mine.id}}) as ApiReservation
    await expect(patch(member,mine,true)).rejects.toMatchObject({status:403})
    await expect(patch(secondMember,owners,true)).rejects.toMatchObject({status:403})
    const deleted=await patch(secondMember,mine,true)
    expect(deleted.deletedAt).toBeTruthy()
    expect((await operator.query('SELECT client_account_id,deleted_by FROM app.reservations r JOIN app.client_accounts c ON c.id=r.client_account_id WHERE r.id=$1',[r.id])).rows[0]).toEqual({client_account_id:mine.id,deleted_by:profiles[secondMember.subject].id})
    const listed=await production(member,{resource:'clients',method:'GET'}) as ApiPage<Client>
    expect(listed.items.find(c=>c.id===mine.id)).toMatchObject({deletedAt:expect.anything()})
    await expect(repository.execute(member,{operation:'createReservation',organizationId,input:{...booking(await equipment()),clientAccountId:mine.id}})).rejects.toMatchObject({status:400})
    await expect(production(owner,{resource:'clients',method:'POST',body:{name:'lead-created CLIENT'}})).rejects.toMatchObject({status:409})
    await expect(patch(member,deleted,false)).rejects.toMatchObject({status:403})
    const restored=await patch(secondMember,deleted,false)
    expect(restored).toMatchObject({deletedAt:null,version:deleted.version+1})
    await expect(patch(secondMember,deleted,true)).rejects.toMatchObject({status:409})
    const byOwner=await patch(owner,restored,true)
    expect(await patch(owner,byOwner,false)).toMatchObject({deletedAt:null})
    // Accounts from before creators were recorded: only owners and administrators.
    const legacy=(await operator.query('INSERT INTO app.client_accounts(organization_id,name) VALUES($1,$2) RETURNING id,name,version',[organizationId,'Legacy client'])).rows[0] as Client
    await expect(patch(secondMember,legacy,true)).rejects.toMatchObject({status:403})
    expect(await patch(owner,legacy,true)).toMatchObject({deletedAt:expect.anything()})
    // Runtime never hard-deletes client accounts, so their bookings cannot lose the link.
    await operator.query('SET ROLE "studiostack_dev_app"')
    try{await expect(operator.query('DELETE FROM app.client_accounts WHERE id=$1',[legacy.id])).rejects.toThrow(/permission denied/)}finally{await operator.query('RESET ROLE')}
  })
  it('agency: migration 027 turns archived client accounts into deleted ones',async()=>{
    const row=(await operator.query("INSERT INTO app.client_accounts(organization_id,name,archived_at) VALUES($1,'Archived before 027',now()) RETURNING id",[organizationId])).rows[0]
    await operator.query((await loadMigrations()).find(m=>m.name==='027_client_account_delete.sql')!.sql.replace(/ALTER TABLE[\s\S]*?deleted_by uuid;/,''))
    expect((await operator.query('SELECT deleted_at=archived_at AS same FROM app.client_accounts WHERE id=$1',[row.id])).rows[0]).toEqual({same:true})
  })
  it('production: persists drafts, hides them from reviewers, and enforces tenant membership',async()=>{
    const b=await draft()
    expect(await production(member,{resource:'briefs',method:'GET',briefId:b.id})).toMatchObject({data:{projectName:'Example shoot'},version:1})
    await expect(production(secondMember,{resource:'briefs',method:'GET',briefId:b.id})).rejects.toMatchObject({status:404})
    await expect(production(outsider,{resource:'briefs',method:'GET',briefId:b.id})).rejects.toMatchObject({status:403})
    await expect(production(outsider,{resource:'briefs',method:'GET',briefId:b.id,organizationId:otherOrganizationId})).rejects.toMatchObject({status:404})
  })
  it('production: validates submission and preserves an immutable submission snapshot',async()=>{
    let b=await draft()
    const missing={...b.data,client:''}
    b=await production(member,{resource:'briefs',method:'PATCH',briefId:b.id,body:{data:missing,version:b.version,requestId:randomUUID()}}) as ProductionBrief
    await expect(command(member,b,'submit')).rejects.toMatchObject({status:400})
    b=await production(member,{resource:'briefs',method:'PATCH',briefId:b.id,body:{data:{...missing,client:'Restored client'},version:b.version,requestId:randomUUID()}}) as ProductionBrief
    b=await command(member,b,'submit')
    expect(b.status).toBe('submitted');expect(b.events).toEqual([])
    const reviewed=await production(owner,{resource:'briefs',method:'GET',briefId:b.id}) as ProductionBrief
    expect(reviewed.events.at(-1)?.snapshot?.client).toBe('Restored client')
    await expect(production(member,{resource:'briefs',method:'PATCH',briefId:b.id,body:{data:b.data,version:b.version,requestId:randomUUID()}})).rejects.toMatchObject({status:403})
    const changed=await command(secondMember,b,'request_changes','Add more detail to the deliverables.')
    const saved=await production(member,{resource:'briefs',method:'PATCH',briefId:b.id,body:{data:{...changed.data,client:'New client'},version:changed.version,requestId:randomUUID()}}) as ProductionBrief
    expect(saved.events.every(e=>e.snapshot===null)).toBe(true)
    expect((await production(owner,{resource:'briefs',method:'GET',briefId:saved.id}) as ProductionBrief).events.find(e=>e.kind==='submitted')?.snapshot?.client).toBe('Restored client')
    const resubmitted=await command(member,saved,'submit');expect(resubmitted.submission).toBe(2)
  })
  it('production: approval confirms shoot dates, records the reviewer, and enqueues exactly one email',async()=>{
    const b=await command(member,await draft(),'submit'),body={action:'approve',version:b.version,requestId:randomUUID()}
    await expect(production(member,{resource:'actions',method:'POST',briefId:b.id,body})).rejects.toMatchObject({status:403})
    const approved=await production(secondMember,{resource:'actions',method:'POST',briefId:b.id,body}) as ProductionBrief
    expect(approved.status).toBe('approved');expect(approved.shootStartsAt).toBeTruthy()
    expect(approved.shootAllDay).toBe(true)
    expect(approved.events.at(-1)?.shootAllDay).toBe(true)
    expect(approved.events.at(-1)).toMatchObject({kind:'approved',actorId:profiles[secondMember.subject].id})
    expect(await production(secondMember,{resource:'actions',method:'POST',briefId:b.id,body})).toMatchObject({id:b.id,version:approved.version})
    const jobs=await operator.query('SELECT payload FROM app.production_outbox WHERE brief_id=$1',[b.id]);expect(jobs.rows).toHaveLength(1);expect(jobs.rows[0].payload).toMatchObject({reviewer:'second-member',decision:'approved'})
  })
  it('production: only one concurrent leadership decision can succeed',async()=>{
    const b=await command(member,await draft(),'submit')
    const results=await Promise.allSettled([command(secondMember,b,'approve'),command(secondMember,b,'deny','Scope is not feasible.')])
    expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1)
    expect(results.filter(r=>r.status==='rejected')).toEqual([expect.objectContaining({reason:expect.objectContaining({status:409})})])
    expect((await operator.query('SELECT id FROM app.production_outbox WHERE brief_id=$1',[b.id])).rows).toHaveLength(1)
  })
  it('production: a brief can be approved while concrete shoot dates are pending',async()=>{
    let b=await draft();const data={...b.data,fields:{...b.data.fields,proposedStart:'',proposedEnd:'',shootEstimate:'November'}}
    b=await production(member,{resource:'briefs',method:'PATCH',briefId:b.id,body:{data,version:b.version,requestId:randomUUID()}}) as ProductionBrief;b=await command(member,b,'submit')
    b=await command(secondMember,b,'approve');expect(b).toMatchObject({status:'approved',shootStartsAt:null})
    const start=new Date(Date.now()+86400_000).toISOString(),end=new Date(Date.now()+2*86400_000).toISOString()
    expect(await production(secondMember,{resource:'actions',method:'POST',briefId:b.id,body:{action:'schedule',version:b.version,requestId:randomUUID(),shootStartsAt:start,shootEndsAt:end}})).toMatchObject({status:'approved'})
  })
  it('production: stale saves fail, retries deduplicate, and changed request IDs conflict',async()=>{
    const b=await draft(),body={data:{...b.data,projectName:'Changed name'},version:b.version,requestId:randomUUID()}
    const saved=await production(member,{resource:'briefs',method:'PATCH',briefId:b.id,body}) as ProductionBrief
    expect(await production(member,{resource:'briefs',method:'PATCH',briefId:b.id,body})).toMatchObject({version:saved.version})
    await expect(production(member,{resource:'briefs',method:'PATCH',briefId:b.id,body:{...body,requestId:randomUUID()}})).rejects.toMatchObject({status:409})
    await expect(production(member,{resource:'briefs',method:'PATCH',briefId:b.id,body:{...body,data:b.data}})).rejects.toMatchObject({status:409})
  })
  it('production: withdrawing removes confirmation; reopening retains history',async()=>{
    const b=await command(secondMember,await command(member,await draft(),'submit'),'approve')
    const withdrawn=await command(member,b,'withdraw');expect(withdrawn.status).toBe('withdrawn');expect(withdrawn.shootStartsAt).toBeNull()
    expect(await command(member,withdrawn,'reopen')).toMatchObject({status:'draft',submission:1})
  })
  it('production: only authors delete inactive briefs, which are hidden rather than removed',async()=>{
    const b=await draft()
    await expect(production(secondMember,{resource:'briefs',method:'DELETE',briefId:b.id,body:{version:b.version}})).rejects.toMatchObject({status:404})
    expect(await production(member,{resource:'briefs',method:'DELETE',briefId:b.id,body:{version:b.version}})).toEqual({id:b.id})
    await expect(production(member,{resource:'briefs',method:'GET',briefId:b.id})).rejects.toMatchObject({status:404})
    expect((await production(member,{resource:'briefs',method:'GET'}) as {items:ProductionBrief[]}).items.some(x=>x.id===b.id)).toBe(false)
    const submitted=await command(member,await draft(),'submit')
    await expect(production(member,{resource:'briefs',method:'DELETE',briefId:submitted.id,body:{version:submitted.version}})).rejects.toMatchObject({status:409})
    await expect(production(secondMember,{resource:'briefs',method:'DELETE',briefId:submitted.id,body:{version:submitted.version}})).rejects.toMatchObject({status:403})
    const withdrawn=await command(member,submitted,'withdraw')
    await expect(production(owner,{resource:'briefs',method:'DELETE',briefId:withdrawn.id,body:{version:withdrawn.version}})).rejects.toMatchObject({status:403})
    expect(await production(member,{resource:'briefs',method:'DELETE',briefId:withdrawn.id,body:{version:withdrawn.version}})).toEqual({id:withdrawn.id})
    await expect(production(member,{resource:'briefs',method:'GET',briefId:withdrawn.id})).rejects.toMatchObject({status:404})
  })
  it('production: administrators can inspect another author’s draft but cannot edit it',async()=>{
    const b=await draft(),body={data:{...b.data,projectName:'Edited by owner'},version:b.version,requestId:randomUUID()}
    expect(await production(owner,{resource:'briefs',method:'GET',briefId:b.id})).toMatchObject({id:b.id})
    await expect(production(owner,{resource:'briefs',method:'PATCH',briefId:b.id,body})).rejects.toMatchObject({status:403})
    await expect(production(owner,{resource:'briefs',method:'DELETE',briefId:b.id,body:{version:b.version}})).rejects.toMatchObject({status:403})
    const hold={id:randomUUID(),startsAt:new Date(Date.now()+86400000).toISOString(),endsAt:new Date(Date.now()+90000000).toISOString()}
    await expect(production(owner,{resource:'actions',method:'POST',briefId:b.id,body:{action:'propose_dates',version:b.version,requestId:randomUUID(),softHolds:[hold]}})).rejects.toMatchObject({status:403})
    const returned=await command(owner,await command(member,b,'submit'),'request_changes','Update title')
    await expect(command(owner,returned,'withdraw')).rejects.toMatchObject({status:403})
    await expect(production(owner,{resource:'briefs',method:'PATCH',briefId:b.id,body:{...body,version:returned.version,requestId:randomUUID()}})).rejects.toMatchObject({status:403})
    const submitted=await command(member,await draft(),'submit')
    await expect(production(secondMember,{resource:'briefs',method:'PATCH',briefId:submitted.id,body:{data:submitted.data,version:submitted.version,requestId:randomUUID()}})).rejects.toMatchObject({status:403})
    await expect(production(owner,{resource:'briefs',method:'PATCH',briefId:submitted.id,body:{data:submitted.data,version:submitted.version,requestId:randomUUID()}})).rejects.toMatchObject({status:403})
  })
  it('production: only inactive briefs can be marked deleted',async()=>{
    const active=await command(member,await draft(),'submit')
    await expect(operator.query('UPDATE app.production_briefs SET deleted_at=now() WHERE id=$1',[active.id])).rejects.toMatchObject({code:'23514'})
    const withdrawn=await command(member,active,'withdraw')
    expect((await operator.query('UPDATE app.production_briefs SET deleted_at=now() WHERE id=$1',[withdrawn.id])).rowCount).toBe(1)
  })
  it('production: attachment completion is owner-scoped and blocks premature submission',async()=>{
    let b=await draft();const attachmentId=randomUUID(),body={id:attachmentId,name:'Reference.pdf',contentType:'application/pdf',size:120}
    expect(await production(member,{resource:'attachments',method:'POST',briefId:b.id,body})).toMatchObject({id:attachmentId})
    await expect(command(member,b,'submit')).rejects.toMatchObject({status:409})
    b=await production(member,{resource:'attachments',method:'POST',briefId:b.id,attachmentId,body:{}}) as ProductionBrief;expect(b).toMatchObject({attachments:[expect.objectContaining({status:'ready'})]})
    await command(member,b,'submit')
    expect(await production(secondMember,{resource:'attachments',method:'GET',briefId:b.id,attachmentId})).toMatchObject({expiresIn:60})
    await expect(production(secondMember,{resource:'attachments',method:'POST',briefId:b.id,attachmentId,body:{}})).rejects.toMatchObject({status:403})
  })
  it('production: queue leasing avoids duplicate claims and acknowledges only the current lease',async()=>{
    const connect=async()=>{const c=new pg.Client({connectionString});await c.connect();await c.query('SET ROLE "studiostack_dev_app"');return c}
    const a=await connect(),b=await connect()
    try {
      const [one,two]=await Promise.all([outboxTask(a,{action:'claim'}),outboxTask(b,{action:'claim'})]);const ids=[...(one.jobs??[]),...(two.jobs??[])].map(j=>j.id)
      expect(new Set(ids).size).toBe(ids.length)
      const job=one.jobs?.[0]??two.jobs?.[0];expect(job).toBeTruthy()
      expect(await outboxTask(a,{action:'ack',organizationId:job!.organizationId,id:job!.id,leaseToken:randomUUID(),outcome:'sent'})).toEqual({updated:false})
      expect(await outboxTask(a,{action:'ack',organizationId:job!.organizationId,id:job!.id,leaseToken:job!.leaseToken,outcome:'sent'})).toEqual({updated:true})
      expect(await outboxTask(a,{action:'ack',organizationId:job!.organizationId,id:job!.id,leaseToken:job!.leaseToken,outcome:'sent'})).toEqual({updated:false})
    } finally {await a.end();await b.end()}
  })
  it('production: database row security and append-only grants protect decision history',async()=>{
    const c=new pg.Client({connectionString});try {await c.connect();await c.query('SET ROLE "studiostack_dev_app"');expect((await c.query('SELECT id FROM app.production_briefs')).rows).toEqual([])
      for(const sql of ['UPDATE app.production_brief_events SET comment=\'tampered\'','DELETE FROM app.production_briefs','DELETE FROM app.production_outbox']) await expect(c.query(sql)).rejects.toMatchObject({code:'42501'})
    }finally{await c.end()}
  })

  function account<T>(identity:Identity,input:Omit<AccountRequest,'operation'|'organizationId'|'page'>&Partial<Pick<AccountRequest,'organizationId'>>) {
    return repository.execute(identity,{operation:'accounts',organizationId,page:listPage,...input}) as Promise<T>
  }
  async function accountMember(identity:Identity) {
    return (await account<ApiPage<ManagedMember>>(owner,{resource:'members',method:'GET'})).items.find(m=>m.id===profiles[identity.subject].id)!
  }
  it('accounts: members cannot administer people, teams or settings and foreign targets remain isolated',async()=>{
    await expect(account(member,{resource:'members',method:'GET'})).rejects.toMatchObject({status:403})
    await expect(account(member,{resource:'members',method:'PATCH',memberId:profiles.member.id,body:{role:'owner',status:'active',version:1,requestId:randomUUID()}})).rejects.toMatchObject({status:403})
    await expect(account(owner,{resource:'members',method:'PATCH',organizationId:otherOrganizationId,memberId:profiles.outsider.id,body:{role:'owner',status:'active',version:1,requestId:randomUUID()}})).rejects.toMatchObject({status:403})
    await expect(account(owner,{resource:'members',method:'PATCH',memberId:profiles.outsider.id,body:{role:'owner',status:'active',version:1,requestId:randomUUID()}})).rejects.toMatchObject({status:404})
    expect(await account<OrganizationSettings>(member,{resource:'settings',method:'GET'})).toMatchObject({name:'Test Org',role:'client_services'})
  })
  it('accounts: owners set the location shown in organization search, and omitting it keeps it',async()=>{
    const current=await account<OrganizationSettings>(owner,{resource:'settings',method:'GET'})
    const saved=await account<OrganizationSettings>(owner,{resource:'settings',method:'PATCH',body:{name:current.name,reservationDays:current.reservationDays,location:'Gainesville',version:current.version,requestId:randomUUID()}})
    expect(saved).toMatchObject({location:'Gainesville',version:current.version+1})
    const kept=await account<OrganizationSettings>(owner,{resource:'settings',method:'PATCH',body:{name:current.name,reservationDays:current.reservationDays,version:saved.version,requestId:randomUUID()}})
    expect(kept).toMatchObject({location:'Gainesville'})
    expect(await account<OrganizationSettings>(owner,{resource:'settings',method:'PATCH',body:{name:current.name,reservationDays:current.reservationDays,location:'',version:kept.version,requestId:randomUUID()}})).toMatchObject({location:null})
  })
  it('accounts: owners set, keep and lift the equipment check-in area, and members see it',async()=>{
    const save=(body:Record<string,unknown>,version:number)=>account<OrganizationSettings>(owner,{resource:'settings',method:'PATCH',body:{name:'Test Org',reservationDays:7,...body,version,requestId:randomUUID()}})
    const current=await account<OrganizationSettings>(owner,{resource:'settings',method:'GET'}),original=current.checkInArea
    expect(original).toEqual({label:'Weimer Hall',latitude:29.6478,longitude:-82.3473,radiusMeters:1600})
    await expect(save({checkInArea:{label:'Studio',latitude:29.6,longitude:-82.3,radiusMeters:10}},current.version)).rejects.toMatchObject({status:400})
    const studio={label:'Studio B',latitude:29.65,longitude:-82.34,radiusMeters:250},set=await save({checkInArea:{...studio,label:' Studio B '}},current.version)
    expect(set).toMatchObject({checkInArea:studio,version:current.version+1})
    const kept=await save({},set.version);expect(kept.checkInArea).toEqual(studio)
    const organizations=await repository.execute(member,{operation:'organizations',page:listPage}) as ApiPage<ApiOrganization>
    expect(organizations.items.find(o=>o.id===organizationId)?.checkInArea).toEqual(studio)
    const lifted=await save({checkInArea:null},kept.version);expect(lifted.checkInArea).toBeNull()
    expect((await operator.query("SELECT details->'checkInArea' AS area FROM app.organization_audit_events WHERE organization_id=$1 AND kind='organization_updated' ORDER BY created_at DESC LIMIT 1",[organizationId])).rows[0].area).toBeNull()
    await save({checkInArea:original},lifted.version)
  })
  it('accounts schema: a check-in area is all set or all empty',async()=>{
    await expect(operator.query('UPDATE app.organizations SET check_in_radius_meters=NULL WHERE id=$1',[organizationId])).rejects.toMatchObject({code:'23514'})
    await expect(operator.query('UPDATE app.organizations SET check_in_label=NULL,check_in_latitude=NULL,check_in_longitude=NULL,check_in_radius_meters=50 WHERE id=$1',[otherOrganizationId])).rejects.toMatchObject({code:'23514'})
  })
  it('accounts: active members see a names-only directory of active members in their organization',async()=>{
    const directory=await account<ApiPage<Record<string,unknown>>>(member,{resource:'directory',method:'GET'})
    expect(directory.items.map(m=>m.id)).toEqual(expect.arrayContaining([owner,member,secondMember].map(i=>profiles[i.subject].id)))
    expect(directory.items.map(m=>m.id)).not.toContain(profiles.suspended.id)
    for(const item of directory.items)expect(Object.keys(item).sort()).toEqual(['displayName','id','role'])
    expect(directory.items.find(m=>m.id===profiles.owner.id)).toMatchObject({role:'owner'})
    await expect(account(suspended,{resource:'directory',method:'GET'})).rejects.toMatchObject({status:403})
    await expect(account(outsider,{resource:'directory',method:'GET'})).rejects.toMatchObject({status:403})
    expect((await account<ApiPage<{id:string}>>(outsider,{resource:'directory',method:'GET',organizationId:otherOrganizationId})).items.map(m=>m.id)).toEqual([profiles.outsider.id])
  })
  it('accounts: nobody changes their own role or access, and only their own row is marked as theirs',async()=>{
    const m=await accountMember(owner)
    for(const changes of [{role:'production',status:'active'},{role:'owner',status:'suspended'},{role:'owner',status:'active'}])await expect(account(owner,{resource:'members',method:'PATCH',memberId:m.id,body:{...changes,version:m.version,requestId:randomUUID()}})).rejects.toMatchObject({status:403})
    expect(await accountMember(owner)).toMatchObject({role:'owner',status:'active',version:m.version,self:true})
    const others=(await account<ApiPage<ManagedMember>>(owner,{resource:'members',method:'GET'})).items.filter(item=>item.id!==m.id)
    expect(others.length).toBeGreaterThan(0);expect(others.every(item=>item.self===false)).toBe(true)
  })
  it('accounts: role changes are versioned, idempotent and cannot be escalated by administrators',async()=>{
    const target=await accountMember(secondMember),requestId=randomUUID(),body={role:'admin',status:'active',version:target.version,requestId}
    const updated=await account<ManagedMember>(owner,{resource:'members',method:'PATCH',memberId:target.id,body})
    expect(updated.role).toBe('admin');expect(updated.version).toBe(target.version+1)
    expect(await account(owner,{resource:'members',method:'PATCH',memberId:target.id,body})).toMatchObject({version:updated.version})
    await expect(account(owner,{resource:'members',method:'PATCH',memberId:target.id,body:{...body,requestId:randomUUID()}})).rejects.toMatchObject({status:409})
    const m=await accountMember(member)
    await expect(account(secondMember,{resource:'members',method:'PATCH',memberId:m.id,body:{role:'owner',status:'active',version:m.version,requestId:randomUUID()}})).rejects.toMatchObject({status:403})
    const suspendedMember=await account<ManagedMember>(secondMember,{resource:'members',method:'PATCH',memberId:m.id,body:{role:'production',status:'suspended',version:m.version,requestId:randomUUID()}})
    await expect(account(member,{resource:'settings',method:'GET'})).rejects.toMatchObject({status:403})
    await account(secondMember,{resource:'members',method:'PATCH',memberId:m.id,body:{role:m.role,status:'active',version:suspendedMember.version,requestId:randomUUID()}})
    await account(owner,{resource:'members',method:'PATCH',memberId:target.id,body:{role:'production',status:'active',version:updated.version,requestId:randomUUID()}})
    expect((await operator.query('SELECT id FROM app.organization_audit_events WHERE request_id=$1',[requestId])).rows).toHaveLength(1)
  })
  it('accounts: administrators manage other administrators but cannot alter owners or grant ownership',async()=>{
    const actor=await accountMember(secondMember),target=await accountMember(member),ownerBefore=await accountMember(owner)
    const change=async(identity:Identity,id:string,role:string,status:string,version:number)=>account<ManagedMember>(identity,{resource:'members',method:'PATCH',memberId:id,body:{role,status,version,requestId:randomUUID()}})
    const admin=await change(owner,actor.id,'admin','active',actor.version)
    let edited=target
    try {
      edited=await change(secondMember,target.id,'admin','active',target.version)
      expect(edited.role).toBe('admin')
      await expect(change(secondMember,ownerBefore.id,'production','active',ownerBefore.version)).rejects.toMatchObject({status:403})
      await expect(change(secondMember,ownerBefore.id,'owner','suspended',ownerBefore.version)).rejects.toMatchObject({status:403})
      await expect(change(secondMember,target.id,'owner','active',edited.version)).rejects.toMatchObject({status:403})
      // Neither keeping nor demoting the saved admin role may bypass removal permissions.
      for(const role of ['admin','production'])await expect(change(secondMember,target.id,role,'suspended',edited.version)).rejects.toMatchObject({status:403})
      expect(await accountMember(member)).toMatchObject(edited)
      edited=await change(owner,target.id,'admin','suspended',edited.version)
      await expect(account(member,{resource:'settings',method:'GET'})).rejects.toMatchObject({status:403})
      await expect(change(secondMember,target.id,'admin','active',edited.version)).rejects.toMatchObject({status:403})
      edited=await change(owner,target.id,'admin','active',edited.version)
      edited=await change(secondMember,target.id,'production','active',edited.version)
      expect(edited).toMatchObject({role:'production',status:'active'})
      expect(await accountMember(owner)).toMatchObject(ownerBefore)
    } finally {
      if(edited.role!==target.role||edited.status!==target.status)await change(owner,target.id,target.role,target.status,edited.version)
      await change(owner,actor.id,actor.role,actor.status,admin.version)
    }
  })
  it('accounts: organization policies use optimistic versions and retain an append-only audit',async()=>{
    const current=await account<OrganizationSettings>(owner,{resource:'settings',method:'GET'}),body={name:'Renamed studio',reservationDays:14,version:current.version,requestId:randomUUID()}
    expect(await account(owner,{resource:'settings',method:'PATCH',body})).toMatchObject({name:body.name,reservationDays:14,version:current.version+1})
    await expect(account(owner,{resource:'settings',method:'PATCH',body:{...body,requestId:randomUUID()}})).rejects.toMatchObject({status:409})
    const activity=await account<ApiPage<{id:string}>>(owner,{resource:'activity',method:'GET'});expect(activity.items.length).toBeGreaterThan(0)
    await expect(account(member,{resource:'activity',method:'GET'})).rejects.toMatchObject({status:403})
    const c=new pg.Client({connectionString});try{await c.connect();await c.query('SET ROLE "studiostack_dev_app"');for(const sql of ['UPDATE app.organization_audit_events SET details=\'{}\'','DELETE FROM app.organization_audit_events'])await expect(c.query(sql)).rejects.toMatchObject({code:'42501'})}finally{await c.end()}
  })
  it('accounts: a workspace logo must be a completed photo of the organization and is signed for members',async()=>{
    const upload=async()=>(await repository.execute(owner,{operation:'photoUpload',organizationId,input:{organizationId,contentType:'image/jpeg',size:500,requestId:randomUUID()}}) as {photoId:string}).photoId
    const save=async(logoPhotoId:string|null|undefined)=>{const current=await account<OrganizationSettings>(owner,{resource:'settings',method:'GET'});return account<OrganizationSettings>(owner,{resource:'settings',method:'PATCH',body:{name:current.name,reservationDays:current.reservationDays,version:current.version,requestId:randomUUID(),...(logoPhotoId===undefined?{}:{logoPhotoId})}})}
    const logos=async(identity:Identity)=>(await repository.execute(identity,{operation:'organizations',page:listPage}) as ApiPage<ApiOrganization>).items.find(o=>o.id===organizationId)?.logoUrl
    const pending=await upload()
    await expect(save(pending)).rejects.toMatchObject({status:409})
    await expect(save(randomUUID())).rejects.toMatchObject({status:409})
    const ready=await upload();await repository.execute(owner,{operation:'completePhoto',organizationId,photoId:ready})
    await expect(account(member,{resource:'settings',method:'PATCH',body:{name:'Test Org',reservationDays:14,version:1,requestId:randomUUID(),logoPhotoId:ready}})).rejects.toMatchObject({status:403})
    expect(await save(ready)).toMatchObject({logoPhotoId:ready})
    expect(await logos(member)).toBe('https://private.test/signed')
    expect(await save(undefined)).toMatchObject({logoPhotoId:ready})
    expect((await operator.query("SELECT details FROM app.organization_audit_events WHERE organization_id=$1 AND kind='organization_updated' ORDER BY created_at DESC, id DESC LIMIT 2",[organizationId])).rows.map(r=>r.details.logo)).toEqual([undefined,'updated'])
    expect(await save(null)).toMatchObject({logoPhotoId:null})
    expect(await logos(member)).toBeNull()
  })
  it('accounts: two owners demoting each other at once leave an active owner',async()=>{
    const a=await accountMember(owner),b=await accountMember(secondMember)
    const promoted=await account<ManagedMember>(owner,{resource:'members',method:'PATCH',memberId:b.id,body:{role:'owner',status:'active',version:b.version,requestId:randomUUID()}})
    const result=await Promise.allSettled([account(owner,{resource:'members',method:'PATCH',memberId:b.id,body:{role:'production',status:'active',version:promoted.version,requestId:randomUUID()}}),account(secondMember,{resource:'members',method:'PATCH',memberId:a.id,body:{role:'production',status:'active',version:a.version,requestId:randomUUID()}})])
    expect(result.filter(r=>r.status==='fulfilled')).toHaveLength(1)
    const owners=(await operator.query("SELECT user_id FROM app.organization_memberships WHERE organization_id=$1 AND role='owner' AND status='active'",[organizationId])).rows;expect(owners).toHaveLength(1)
    const actor=owners[0].user_id===a.id?owner:secondMember
    if(actor!==owner){const m=(await account<ApiPage<ManagedMember>>(actor,{resource:'members',method:'GET'})).items.find(m=>m.id===a.id)!;await account(actor,{resource:'members',method:'PATCH',memberId:a.id,body:{role:'owner',status:'active',version:m.version,requestId:randomUUID()}})}
    const last=await accountMember(secondMember);if(last.role==='owner')await account(owner,{resource:'members',method:'PATCH',memberId:last.id,body:{role:'production',status:'active',version:last.version,requestId:randomUUID()}})
  })
  async function directory(request:DirectoryRequest) {
    const c=new pg.Client({connectionString});try{await c.connect();await c.query('SET ROLE "studiostack_dev_app"');return await directoryTask(c,request)}finally{await c.end()}
  }
  async function invitation(email=`${randomUUID()}@example.org`,role:'production'|'admin'='production') {
    return account<OrganizationInvitation>(owner,{resource:'invitations',method:'POST',body:{email,displayName:'Invited person',role,requestId:randomUUID()}})
  }
  it('invitations: creation is authorized and idempotent for owners and administrators',async()=>{
    const body={email:`${randomUUID()}@example.org`,displayName:'New teammate',role:'production',requestId:randomUUID()}
    await expect(account(member,{resource:'invitations',method:'POST',body})).rejects.toMatchObject({status:403})
    const created=await account<OrganizationInvitation>(owner,{resource:'invitations',method:'POST',body})
    expect(created).toMatchObject({status:'pending',deliveryStatus:'queued',role:'production',version:1})
    expect(await account(owner,{resource:'invitations',method:'POST',body})).toMatchObject({id:created.id,version:1})
    await expect(account(owner,{resource:'invitations',method:'POST',body:{...body,role:'admin'}})).rejects.toMatchObject({status:409})
    const m=await accountMember(secondMember),admin=await account<ManagedMember>(owner,{resource:'members',method:'PATCH',memberId:m.id,body:{role:'admin',status:'active',version:m.version,requestId:randomUUID()}})
    try {
      const identity={issuer,subject:randomUUID(),email:`${randomUUID()}@example.org`}
      await repository.execute(identity,{operation:'register',displayName:'Administrator recipient'})
      const inviteBody={email:identity.email,role:'admin',requestId:randomUUID()}
      const invited=await account<OrganizationInvitation>(secondMember,{resource:'invitations',method:'POST',body:inviteBody})
      expect(invited).toMatchObject({role:'admin',displayName:identity.email,status:'pending'})
      expect(await account(secondMember,{resource:'invitations',method:'POST',body:inviteBody})).toMatchObject({id:invited.id,version:1})
      await operator.query("UPDATE app.organization_invitations SET delivery_status='failed' WHERE id=$1",[invited.id])
      const retried=await account<OrganizationInvitation>(secondMember,{resource:'invitations',method:'POST',invitationId:invited.id,action:'retry',body:{version:invited.version,requestId:randomUUID()}})
      const queueClient=new pg.Client({connectionString})
      try {
        await queueClient.connect();await queueClient.query('SET ROLE "studiostack_dev_app"')
        const claimed=await invitationQueueTask(queueClient,{action:'claim'})
        expect('jobs' in claimed&&claimed.jobs?.some(job=>job.id===invited.id)).toBe(true)
      } finally {await queueClient.end()}
      expect(await directory({action:'list',identity})).toMatchObject({items:[expect.objectContaining({id:invited.id})]})
      expect(await directory({action:'accept',identity,organizationId,invitationId:invited.id})).toEqual({organizationId})
      expect(await repository.execute(identity,{operation:'organizations',page:listPage})).toMatchObject({items:[expect.objectContaining({role:'admin',id:organizationId})]})
      const revoked=await account<OrganizationInvitation>(secondMember,{resource:'invitations',method:'POST',body:{email:`${randomUUID()}@example.org`,role:'admin',requestId:randomUUID()}})
      expect(await account(secondMember,{resource:'invitations',method:'POST',invitationId:revoked.id,action:'revoke',body:{version:revoked.version,requestId:randomUUID()}})).toMatchObject({status:'revoked'})
      expect(retried.deliveryStatus).toBe('queued')
    } finally {
      await account(owner,{resource:'members',method:'PATCH',memberId:m.id,body:{role:m.role,status:'active',version:admin.version,requestId:randomUUID()}})
    }
  })
  it('invitations: only the verified recipient can accept; membership and audit commit once',async()=>{
    const identity={issuer,subject:randomUUID(),email:`${randomUUID()}@example.org`}
    await repository.execute(identity,{operation:'register',displayName:'Invite recipient'})
    const created=await invitation(identity.email,'admin')
    expect(await directory({action:'accept',identity:{...identity,email:'wrong@example.org'},organizationId,invitationId:created.id})).toMatchObject({statusCode:404})
    expect(await directory({action:'list',identity})).toMatchObject({items:[expect.objectContaining({id:created.id,organizationId})]})
    const request={action:'accept' as const,identity,organizationId,invitationId:created.id}
    expect(await directory(request)).toEqual({organizationId});expect(await directory(request)).toEqual({organizationId})
    expect(await repository.execute(identity,{operation:'organizations',page:listPage})).toMatchObject({items:[expect.objectContaining({role:'admin',id:organizationId})]})
    expect((await operator.query("SELECT id FROM app.organization_audit_events WHERE target_id=$1 AND kind='invitation_accepted'",[created.id])).rows).toHaveLength(1)
  })
  it('delete account: anonymizes the user, suspends memberships, keeps history, and repeats safely',async()=>{
    const identity={issuer,subject:randomUUID(),email:`${randomUUID()}@example.org`}
    const user=await repository.execute(identity,{operation:'register',displayName:'Leaving soon'}) as ApiUser
    const created=await invitation(identity.email)
    expect(await directory({action:'accept',identity,organizationId,invitationId:created.id})).toEqual({organizationId})
    const request={action:'delete-account' as const,identity:{issuer,subject:identity.subject,email:''}}
    expect(await directory(request)).toEqual({deleted:true})
    expect((await operator.query('SELECT email,display_name FROM app.users WHERE id=$1',[user.id])).rows[0]).toEqual({email:null,display_name:null})
    expect((await operator.query('SELECT status FROM app.organization_memberships WHERE organization_id=$1 AND user_id=$2',[organizationId,user.id])).rows[0]).toEqual({status:'suspended'})
    expect((await operator.query("SELECT id FROM app.organization_audit_events WHERE organization_id=$1 AND actor_id=$2 AND kind='account_deleted'",[organizationId,user.id])).rows).toHaveLength(1)
    await expect(repository.execute(identity,{operation:'organizations',page:listPage})).rejects.toMatchObject({status:403})
    expect(await directory(request)).toEqual({deleted:true})
    expect((await operator.query("SELECT id FROM app.organization_audit_events WHERE actor_id=$1 AND kind='account_deleted'",[user.id])).rows).toHaveLength(1)
    // Signing up again with the same email starts a new account instead of claiming the deleted one.
    const again={issuer,subject:randomUUID(),email:identity.email}
    const fresh=await repository.execute(again,{operation:'register',displayName:'Back again'}) as ApiUser
    await directory({action:'list',identity:again})
    expect(fresh.id).not.toBe(user.id)
    expect((await operator.query('SELECT id FROM app.users WHERE email=$1',[identity.email])).rows).toEqual([{id:fresh.id}])
    expect((await operator.query('SELECT status FROM app.organization_memberships WHERE organization_id=$1 AND user_id=$2',[organizationId,user.id])).rows[0]).toEqual({status:'suspended'})
  })
  it('delete account: the last active owner must hand over ownership first',async()=>{
    expect(await directory({action:'delete-account',identity:{issuer,subject:owner.subject,email:''}})).toMatchObject({statusCode:409})
    expect(await repository.execute(owner,{operation:'me'})).toMatchObject({id:profiles.owner.id})
  })
  it('invitations: revoked and expired invitations cannot grant access; retry is versioned',async()=>{
    const identity={issuer,subject:randomUUID(),email:`${randomUUID()}@example.org`};await repository.execute(identity,{operation:'register',displayName:'Recipient'})
    const revoked=await invitation(identity.email)
    await expect(account(owner,{resource:'invitations',method:'POST',invitationId:revoked.id,action:'retry',body:{version:revoked.version,requestId:randomUUID()}})).rejects.toMatchObject({status:409})
    await operator.query("UPDATE app.organization_invitations SET delivery_status='uncertain' WHERE id=$1",[revoked.id])
    const retried=await account<OrganizationInvitation>(owner,{resource:'invitations',method:'POST',invitationId:revoked.id,action:'retry',body:{version:revoked.version,requestId:randomUUID()}})
    expect(retried).toMatchObject({version:2,deliveryStatus:'queued'})
    await account(owner,{resource:'invitations',method:'POST',invitationId:revoked.id,action:'revoke',body:{version:retried.version,requestId:randomUUID()}})
    expect(await directory({action:'accept',identity,organizationId,invitationId:revoked.id})).toMatchObject({statusCode:404})
    const expired=await invitation(identity.email)
    await operator.query("UPDATE app.organization_invitations SET created_at=now()-interval '8 days',expires_at=now()-interval '1 day' WHERE id=$1",[expired.id])
    expect(await directory({action:'accept',identity,organizationId,invitationId:expired.id})).toMatchObject({statusCode:404})
  })
  it('invitations: acceptance preserves existing roles and brings a removed member back with the invited role',async()=>{
    const identity={issuer,subject:randomUUID(),email:`${randomUUID()}@example.org`},profile=await repository.execute(identity,{operation:'register',displayName:'Existing person'}) as ApiUser
    const created=await invitation(identity.email)
    await operator.query("INSERT INTO app.organization_memberships(organization_id,user_id,role,status) VALUES($1,$2,'admin','active')",[organizationId,profile.id])
    expect(await directory({action:'accept',identity,organizationId,invitationId:created.id})).toEqual({organizationId})
    expect((await repository.execute(identity,{operation:'organizations',page:listPage}) as ApiPage<ApiOrganization>).items[0].role).toBe('admin')
    const nextIdentity={issuer,subject:randomUUID(),email:`${randomUUID()}@example.org`},next=await repository.execute(nextIdentity,{operation:'register',displayName:'Suspended person'}) as ApiUser
    await operator.query("INSERT INTO app.organization_memberships(organization_id,user_id,role,status) VALUES($1,$2,'owner','suspended')",[organizationId,next.id])
    // Removed people are invited like anyone else; active members are still managed in place.
    const pending=await invitation(nextIdentity.email,'admin')
    await expect(invitation(identity.email)).rejects.toMatchObject({status:409})
    expect(await directory({action:'accept',identity:nextIdentity,organizationId,invitationId:pending.id})).toEqual({organizationId})
    expect((await operator.query('SELECT role,status FROM app.organization_memberships WHERE organization_id=$1 AND user_id=$2',[organizationId,next.id])).rows[0]).toEqual({role:'admin',status:'active'})
    expect((await operator.query("SELECT details FROM app.organization_audit_events WHERE target_id=$1 AND kind='invitation_accepted'",[pending.id])).rows[0].details).toEqual({role:'admin',restored:true})
  })
  it('invitations: concurrent workers claim unique jobs and acknowledge only the current lease',async()=>{
    async function queue(request:InvitationQueueRequest){const c=new pg.Client({connectionString});try{await c.connect();await c.query('SET ROLE "studiostack_dev_app"');return await invitationQueueTask(c,request)}finally{await c.end()}}
    await invitation()
    const [one,two]=await Promise.all([queue({action:'claim'}),queue({action:'claim'})]),jobs=[...('jobs'in one?one.jobs??[]:[]),...('jobs'in two?two.jobs??[]:[])]
    expect(new Set(jobs.map(j=>j.id)).size).toBe(jobs.length);expect(jobs.length).toBeGreaterThan(0)
    const job=jobs[0],ack={action:'ack' as const,organizationId:job.organizationId,id:job.id,leaseToken:job.leaseToken,outcome:'sent' as const}
    expect(await queue({...ack,leaseToken:randomUUID()})).toEqual({updated:false})
    expect(await queue(ack)).toEqual({updated:true});expect(await queue(ack)).toEqual({updated:false})
  })
  it('invitations: administrator deletion revokes only that email\'s pending invitations, and a dry run changes nothing',async()=>{
    async function queue(request:InvitationQueueRequest){const c=new pg.Client({connectionString});try{await c.connect();await c.query('SET ROLE "studiostack_dev_app"');return await invitationQueueTask(c,request)}finally{await c.end()}}
    const email=`${randomUUID()}@example.org`,target=await invitation(email),other=await invitation()
    const status=async(id:string)=>(await operator.query('SELECT status FROM app.organization_invitations WHERE id=$1',[id])).rows[0].status
    expect(await queue(invitationQueueRequest({action:'revoke-email',email:email.toUpperCase(),apply:false}))).toEqual({pending:1,revoked:0})
    expect(await status(target.id)).toBe('pending')
    expect(await queue({action:'revoke-email',email,apply:true})).toEqual({pending:1,revoked:1})
    expect([await status(target.id),await status(other.id)]).toEqual(['revoked','pending'])
    expect(await queue({action:'revoke-email',email,apply:true})).toEqual({pending:0,revoked:0})
    for(const bad of [{action:'revoke-email',email:'not-an-email',apply:true},{action:'revoke-email',email,apply:'yes'},{action:'revoke-email',email,apply:true,organizationId:randomUUID()}])expect(()=>invitationQueueRequest(bad)).toThrow()
  })
  it('enforces case-insensitive label identity per organization', async () => {
    const item = await equipment()
    const input = {equipmentCode:item.equipmentCode.toLowerCase(),name:'Duplicate',category:item.category}
    await expect(repository.execute(owner,{operation:'createEquipment',organizationId,input})).rejects.toMatchObject({status:409})
    await operator.query('INSERT INTO app.inventory (organization_id,equipment_code,name,category) VALUES ($1,$2,$3,$4)',[otherOrganizationId,input.equipmentCode,input.name,input.category])
  })
  it('equipment schema: a returned reservation must have a real return timestamp',async()=>{
    const item=await equipment(),reservation=await repository.execute(member,{operation:'createReservation',organizationId,input:booking(item)}) as ApiReservation
    await expect(operator.query("UPDATE app.reservations SET fulfillment_status='returned',checked_out_at=now(),returned_at=NULL WHERE id=$1",[reservation.id])).rejects.toMatchObject({code:'23514'})
  })

  const onCampus={latitude:29.6478,longitude:-82.3473,accuracy:25}
  function workflow<T=EquipmentReservation>(actor:Identity,reservationId:string,resource:string,body?:unknown,method='POST',query:Record<string,string>={}){return repository.execute(actor,{operation:'equipment',organizationId,reservationId,resource,method,body,query} as EquipmentRequest) as Promise<T>}
  async function nearBooking(item:ApiEquipment,actor=member){const start=new Date(Date.now()+5*60000).toISOString();return await repository.execute(actor,{operation:'createReservation',organizationId,input:{...booking(item),startsAt:start,endsAt:new Date(Date.parse(start)+3600000).toISOString()}}) as EquipmentReservation}
  it('requires the kit manifest and quarantines a kit with a missing unit',async()=>{
    const item=await repository.execute(owner,{operation:'createEquipment',organizationId,input:{name:'Kit',equipmentCode:randomUUID(),category:'Audio',kitComponents:['Mic','Cable']}}) as ApiEquipment
    const r=await nearBooking(item)
    const c={equipmentId:item.id,label:item.equipmentCode,condition:'good'}
    const body={version:r.version,location:onCampus,requestId:randomUUID(),conditions:[c]}
    await expect(workflow(member,r.id,'checkout',body)).rejects.toMatchObject({status:400})
    const out=await workflow(member,r.id,'checkout',{...body,conditions:[{...c,present:['Mic','Cable']}]})
    const next=await repository.execute(owner,{operation:'createReservation',organizationId,input:booking(item)}) as EquipmentReservation
    await workflow(member,r.id,'return',{...body,version:out.version,requestId:randomUUID(),conditions:[{...c,present:['Mic'],missing:['Cable']}]})
    expect((await operator.query('SELECT status FROM app.inventory WHERE id=$1',[item.id])).rows[0].status).toBe('maintenance')
    expect((await operator.query('SELECT missing_components FROM app.equipment_checkouts WHERE reservation_id=$1',[r.id])).rows[0].missing_components).toEqual(['Cable'])
    await expect(nearBooking(item)).rejects.toMatchObject({status:409})
    await sweepAlerts()
    expect((await operator.query("SELECT 1 FROM app.user_alerts WHERE kind='reservation_conflict' AND target_path LIKE $1",['%'+next.id])).rows.length).toBeGreaterThan(0)
  })
  it('closes only scanned items, permits rebooking and replays a partial return once',async()=>{
    const items=await Promise.all(Array.from({length:5},()=>equipment()))
    const start=new Date(Date.now()+60000).toISOString()
    const input={...booking(items[0]),startsAt:start,endsAt:new Date(Date.parse(start)+3600000).toISOString(),equipmentIds:items.map(i=>i.id)}
    const r=await repository.execute(member,{operation:'createReservation',organizationId,input}) as EquipmentReservation
    const conditions=items.map(i=>({equipmentId:i.id,label:i.equipmentCode,condition:'good'}))
    const out=await workflow(member,r.id,'checkout',{version:r.version,requestId:randomUUID(),location:onCampus,conditions})
    const body={version:out.version,requestId:randomUUID(),location:onCampus,conditions:conditions.slice(0,4),partial:true}
    await expect(workflow(member,r.id,'return',{...body,partial:undefined})).rejects.toMatchObject({status:400})
    const partial=await workflow(member,r.id,'return',body)
    expect(partial).toMatchObject({equipmentIds:[items[4].id],fulfillmentStatus:'checked_out',returnedAt:null})
    expect(await workflow(member,r.id,'return',body)).toEqual(JSON.parse(JSON.stringify(partial)))
    await nearBooking(items[0],owner)
    await expect(nearBooking(items[4],owner)).rejects.toMatchObject({status:409})
    const done=await workflow(member,r.id,'return',{version:partial.version,requestId:randomUUID(),location:onCampus,conditions:conditions.slice(4)})
    expect(done.fulfillmentStatus).toBe('returned')
    expect(done.equipmentIds).toHaveLength(5)
  })
  it('limits private return photos to the admin history and keeps them separate from catalog images',async()=>{
    const item=await equipment(),r=await nearBooking(item)
    const c={equipmentId:item.id,label:item.equipmentCode,condition:'good'}
    const out=await workflow(member,r.id,'checkout',{version:r.version,location:onCampus,requestId:randomUUID(),conditions:[c]})
    const input={organizationId,contentType:'image/jpeg' as const,size:500,requestId:randomUUID()}
    const {photoId}=await repository.execute(owner,{operation:'photoUpload',organizationId,input}) as {photoId:string}
    const body={version:out.version,location:onCampus,requestId:randomUUID(),conditions:[{...c,returnPhotoId:photoId}]}
    await expect(workflow(owner,r.id,'return',body)).rejects.toMatchObject({status:409})
    await repository.execute(owner,{operation:'completePhoto',organizationId,photoId})
    await expect(workflow(member,r.id,'return',body)).rejects.toMatchObject({status:403})
    await workflow(owner,r.id,'return',body)
    await expect(repository.execute(owner,{operation:'updateEquipment',organizationId,itemId:item.id,input:{version:3,photoId}})).rejects.toMatchObject({status:409})
    const history=await workflow<ApiPage<{kind:string;details:unknown}>>(owner,r.id,'activity',undefined,'GET')
    expect(history.items.find(e=>e.kind==='returned')?.details).toMatchObject({conditions:[{returnPhotoUrl:'https://private.test/signed'}]})
    expect(JSON.stringify(history.items.find(e=>e.kind==='checked_out'))).not.toContain('private.test')
    const client=await production(owner,{resource:'clients',method:'POST',body:{name:'Private return test'}}) as import('../types/production').ClientAccount
    await expect(production(owner,{resource:'clients',method:'PATCH',clientId:client.id,body:{name:client.name,archived:false,version:client.version,logoPhotoId:photoId}})).rejects.toMatchObject({status:409})
  })
  it('equipment: checkout is owner-scoped, durable, idempotent and prevents cancellation',async()=>{
    const item=await equipment(),r=await nearBooking(item),body={version:r.version,requestId:randomUUID(),location:onCampus,conditions:[{equipmentId:item.id,label:item.equipmentCode,condition:'good',notes:'Ready'}]}
    for(const label of [undefined,'WRONG']){
      await expect(workflow(member,r.id,'checkout',{...body,conditions:[{...body.conditions[0],label}]})).rejects.toMatchObject({status:400})
    }
    await expect(workflow(secondMember,r.id,'checkout',body)).rejects.toMatchObject({status:404})
    await expect(workflow(member,r.id,'checkout',{...body,location:{latitude:28.5384,longitude:-81.3789,accuracy:25}})).rejects.toMatchObject({status:403})
    const out=await workflow(member,r.id,'checkout',body);expect(out).toMatchObject({fulfillmentStatus:'checked_out',version:r.version+1});expect(out.checkedOutAt).toBeTruthy()
    expect(await workflow(member,r.id,'checkout',{...body,location:{...onCampus,latitude:29.6482}})).toMatchObject({version:out.version})
    expect((await operator.query("SELECT details->>'checkInDistanceMeters' AS distance FROM app.equipment_events WHERE reservation_id=$1 AND kind='checked_out'",[r.id])).rows[0].distance).toBe('0')
    expect((await operator.query('SELECT id FROM app.equipment_checkouts WHERE reservation_id=$1',[r.id])).rows).toHaveLength(1)
    await expect(repository.execute(member,{operation:'cancelReservation',organizationId,reservationId:r.id,version:out.version})).rejects.toMatchObject({status:409})
    await expect(workflow(outsider,r.id,'checkout',body)).rejects.toMatchObject({status:403})
  })
  it('equipment: handoffs need a location only when the organization has a check-in area',async()=>{
    const item=await equipment(),r=await nearBooking(item),body={version:r.version,requestId:randomUUID(),conditions:[{equipmentId:item.id,label:item.equipmentCode,condition:'good'}]}
    await expect(workflow(member,r.id,'checkout',body)).rejects.toMatchObject({status:400,message:'Share your location to check equipment out or in'})
    await expect(workflow(member,r.id,'checkout',{...body,location:{latitude:28.5384,longitude:-81.3789,accuracy:25}})).rejects.toMatchObject({status:403,message:expect.stringMatching(/within 1\.0 miles of Weimer Hall\. You appear to be \d+\.\d miles away/)})
    const area=(await operator.query('SELECT check_in_label,check_in_latitude,check_in_longitude,check_in_radius_meters FROM app.organizations WHERE id=$1',[organizationId])).rows[0]
    await operator.query('UPDATE app.organizations SET check_in_label=NULL,check_in_latitude=NULL,check_in_longitude=NULL,check_in_radius_meters=NULL WHERE id=$1',[organizationId])
    try{
      const out=await workflow(member,r.id,'checkout',body);expect(out).toMatchObject({fulfillmentStatus:'checked_out'})
      expect((await operator.query("SELECT details->'checkInDistanceMeters' AS distance FROM app.equipment_events WHERE reservation_id=$1 AND kind='checked_out'",[r.id])).rows[0].distance).toBeNull()
      expect(await workflow(member,r.id,'return',{version:out.version,requestId:randomUUID(),location:{latitude:28.5384,longitude:-81.3789,accuracy:25},conditions:[{equipmentId:item.id,label:item.equipmentCode,condition:'good'}]})).toMatchObject({fulfillmentStatus:'returned'})
    }finally{await operator.query('UPDATE app.organizations SET check_in_label=$2,check_in_latitude=$3,check_in_longitude=$4,check_in_radius_meters=$5 WHERE id=$1',[organizationId,area.check_in_label,area.check_in_latitude,area.check_in_longitude,area.check_in_radius_meters])}
  })
  it('equipment: a damaged return creates one report and takes the item out of service atomically',async()=>{
    const item=await equipment(),r=await nearBooking(item),out=await workflow(member,r.id,'checkout',{version:r.version,requestId:randomUUID(),location:onCampus,conditions:[{equipmentId:item.id,label:item.equipmentCode,condition:'good'}]})
    await expect(workflow(member,r.id,'return',{version:out.version,requestId:randomUUID(),location:onCampus,conditions:[{equipmentId:randomUUID(),condition:'damaged'}]})).rejects.toMatchObject({status:400})
    for(const notes of [undefined,'   ']){
      await expect(workflow(member,r.id,'return',{version:out.version,requestId:randomUUID(),location:onCampus,conditions:[{equipmentId:item.id,label:item.equipmentCode,condition:'damaged',notes}]})).rejects.toMatchObject({status:400})
    }
    const body={version:out.version,requestId:randomUUID(),location:onCampus,conditions:[{equipmentId:item.id,label:item.equipmentCode,condition:'damaged',notes:'Broken mount during shoot.'}]},returned=await workflow(member,r.id,'return',body)
    expect(returned).toMatchObject({fulfillmentStatus:'returned',version:out.version+1});expect(returned.returnedAt).toBeTruthy()
    expect(await workflow(member,r.id,'return',body)).toMatchObject({version:returned.version})
    expect((await operator.query('SELECT status,condition FROM app.inventory WHERE id=$1',[item.id])).rows[0]).toEqual({status:'maintenance',condition:'damaged'})
    const reports=(await operator.query<EquipmentReport>('SELECT id,title,description FROM app.equipment_reports WHERE reservation_id=$1',[r.id])).rows;expect(reports).toHaveLength(1);expect(reports[0].description).toContain('Broken mount')
    expect((await operator.query('SELECT returned_at FROM app.equipment_checkouts WHERE reservation_id=$1',[r.id])).rows[0].returned_at).toBeTruthy()
  })
  it('equipment: overdue physical checkout prevents another borrower taking the same item',async()=>{
    const item=await equipment(),r=await nearBooking(item);await workflow(member,r.id,'checkout',{version:r.version,requestId:randomUUID(),location:onCampus,conditions:[{equipmentId:item.id,label:item.equipmentCode,condition:'good'}]})
    await operator.query("UPDATE app.reservations SET starts_at=now()-interval '1 hour',ends_at=now()-interval '1 second' WHERE id=$1",[r.id])
    await expect(nearBooking(item,secondMember)).rejects.toMatchObject({status:409})
    const fresh=await equipment();await expect(nearBooking(fresh,member)).rejects.toMatchObject({status:409})
    const out=await repository.execute(owner,{operation:'reservation',organizationId,reservationId:r.id}) as EquipmentReservation
    await workflow(member,r.id,'return',{version:out.version,requestId:randomUUID(),location:onCampus,conditions:[{equipmentId:item.id,label:item.equipmentCode,condition:'good'}]})
    expect(await nearBooking(fresh,member)).toMatchObject({status:'confirmed'})
  })
  it('equipment: edits and extensions preserve versions and reject conflicting bookings',async()=>{
    const item=await equipment(),r=await repository.execute(member,{operation:'createReservation',organizationId,input:booking(item)}) as EquipmentReservation
    const start=new Date(Date.parse(endsAt)+3600000).toISOString();await repository.execute(secondMember,{operation:'createReservation',organizationId,input:{...booking(item),startsAt:start,endsAt:new Date(Date.parse(start)+3600000).toISOString()}})
    const body={...booking(item),name:'Updated shoot',endsAt:new Date(Date.parse(endsAt)+1800000).toISOString(),version:r.version}
    const edited=await workflow(member,r.id,'{reservationId}',body,'PATCH');expect(edited).toMatchObject({name:'Updated shoot',version:r.version+1})
    expect(await workflow(member,r.id,'{reservationId}',body,'PATCH')).toMatchObject({version:edited.version})
    await expect(workflow(member,r.id,'{reservationId}',{...body,endsAt:new Date(Date.parse(start)+1800000).toISOString(),version:edited.version,requestId:randomUUID()},'PATCH')).rejects.toMatchObject({status:409})
    await expect(workflow(member,r.id,'{reservationId}',{...body,requestId:randomUUID()},'PATCH')).rejects.toMatchObject({status:409})
  })
  it('equipment: concurrent reservation edits cannot book the same free item twice',async()=>{
    const a=await equipment(),b=await equipment(),shared=await equipment(),r1=await repository.execute(member,{operation:'createReservation',organizationId,input:booking(a)}) as EquipmentReservation,r2=await repository.execute(secondMember,{operation:'createReservation',organizationId,input:booking(b)}) as EquipmentReservation
    const results=await Promise.allSettled([workflow(member,r1.id,'{reservationId}',{...booking(shared),version:r1.version},'PATCH'),workflow(secondMember,r2.id,'{reservationId}',{...booking(shared),version:r2.version},'PATCH')])
    expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect(results.find(r=>r.status==='rejected')).toMatchObject({reason:{status:409}})
  })
  it('equipment: availability hides project and borrower details from other members',async()=>{
    const item=await equipment(),r=await repository.execute(secondMember,{operation:'createReservation',organizationId,input:booking(item)}) as EquipmentReservation
    const page=await workflow<ApiPage<EquipmentAvailability>>(member,r.id,'availability',undefined,'GET',{startsAt,endsAt,limit:'100'}),row=page.items.find(row=>row.id===r.id)!
    expect(row.equipmentIds).toContain(item.id);expect(row).not.toHaveProperty('userId');expect(row).not.toHaveProperty('name')
    await expect(repository.execute(member,{operation:'reservation',organizationId,reservationId:r.id})).rejects.toMatchObject({status:404})
  })
  it('equipment: reservation creation respects the saved organization length policy',async()=>{
    const item=await equipment(),policy=(await operator.query('SELECT reservation_days FROM app.organizations WHERE id=$1',[organizationId])).rows[0]
    try{await operator.query('UPDATE app.organizations SET reservation_days=2 WHERE id=$1',[organizationId]);await expect(repository.execute(member,{operation:'createReservation',organizationId,input:{...booking(item),endsAt:new Date(Date.parse(startsAt)+3*86400000).toISOString()}})).rejects.toMatchObject({status:400})}finally{await operator.query('UPDATE app.organizations SET reservation_days=$2 WHERE id=$1',[organizationId,policy.reservation_days])}
  })

  function report<T=EquipmentReport>(actor:Identity,value:Partial<ReportRequest>){return repository.execute(actor,{operation:'reports',organizationId,method:'GET',activity:false,page:listPage,...value} as ReportRequest) as Promise<T>}
  async function issue(item:ApiEquipment,severity='high'){return report(member,{method:'POST',body:{equipmentId:item.id,title:'Equipment damage',description:'Mount needs inspection.',severity,requestId:randomUUID()}})}
  it('reports: creation is durable and idempotent and high-severity gear is quarantined',async()=>{
    const item=await equipment(),body={equipmentId:item.id,title:'Broken mount',description:'The camera mount is cracked.',severity:'high',requestId:randomUUID()},created=await report(member,{method:'POST',body})
    expect(created).toMatchObject({equipmentId:item.id,reportedBy:profiles.member.id,status:'open',version:1})
    expect(await report(member,{method:'POST',body})).toMatchObject({id:created.id})
    expect((await operator.query('SELECT status FROM app.inventory WHERE id=$1',[item.id])).rows[0].status).toBe('maintenance')
    expect((await report<ApiPage<EquipmentReport>>(secondMember,{})).items.some(r=>r.id===created.id)).toBe(true)
  })
  it('reports: tenant and reservation links do not disclose another borrower records',async()=>{
    const item=await equipment(),r=await repository.execute(secondMember,{operation:'createReservation',organizationId,input:booking(item)}) as EquipmentReservation
    await expect(report(member,{method:'POST',body:{equipmentId:item.id,reservationId:r.id,title:'Linked issue',description:'Something broke.',severity:'low',requestId:randomUUID()}})).rejects.toMatchObject({status:404})
    await expect(report(outsider,{method:'POST',body:{equipmentId:item.id,title:'Issue',description:'Foreign issue.',severity:'low',requestId:randomUUID()}})).rejects.toMatchObject({status:403})
    const foreign=await repository.execute(outsider,{operation:'createEquipment',organizationId:otherOrganizationId,input:{equipmentCode:'FOREIGN-REPORT',name:'Other studio camera',category:'Camera & Accessories'}}) as ApiEquipment
    const foreignIssue=await report(outsider,{organizationId:otherOrganizationId,method:'POST',body:{equipmentId:foreign.id,title:'Other studio issue',description:'Foreign issue.',severity:'low',requestId:randomUUID()}})
    await expect(report(owner,{reportId:foreignIssue.id})).rejects.toMatchObject({status:404})
  })
  it('reports: only administrators resolve, with versions, repair notes and explicit restoration',async()=>{
    const item=await equipment(),r=await issue(item),body={status:'resolved',resolution:'Replaced the mount and tested.',restoreService:true,condition:'good',version:r.version,requestId:randomUUID()}
    await expect(report(member,{method:'PATCH',reportId:r.id,body})).rejects.toMatchObject({status:403})
    await expect(report(owner,{method:'PATCH',reportId:r.id,body:{...body,resolution:''}})).rejects.toMatchObject({status:400})
    const resolved=await report(owner,{method:'PATCH',reportId:r.id,body});expect(resolved).toMatchObject({status:'resolved',version:2,resolvedBy:profiles.owner.id})
    expect(await report(owner,{method:'PATCH',reportId:r.id,body})).toMatchObject({version:2})
    expect((await operator.query('SELECT status,condition FROM app.inventory WHERE id=$1',[item.id])).rows[0]).toEqual({status:'available',condition:'good'})
    await expect(report(owner,{method:'PATCH',reportId:r.id,body:{...body,requestId:randomUUID()}})).rejects.toMatchObject({status:409})
  })
  it('reports: restoration waits until every high-severity issue is resolved and reopening quarantines again',async()=>{
    const item=await equipment(),a=await issue(item),b=await issue(item),body={status:'resolved',resolution:'Repaired.',restoreService:true,condition:'good',version:1,requestId:randomUUID()}
    await expect(report(owner,{method:'PATCH',reportId:a.id,body})).rejects.toMatchObject({status:409})
    await report(owner,{method:'PATCH',reportId:a.id,body:{...body,restoreService:false}})
    const resolved=await report(owner,{method:'PATCH',reportId:b.id,body:{...body,requestId:randomUUID()}})
    expect((await operator.query('SELECT status FROM app.inventory WHERE id=$1',[item.id])).rows[0].status).toBe('available')
    await report(owner,{method:'PATCH',reportId:b.id,body:{status:'open',resolution:'',restoreService:false,version:resolved.version,requestId:randomUUID()}})
    expect((await operator.query('SELECT status FROM app.inventory WHERE id=$1',[item.id])).rows[0].status).toBe('maintenance')
  })
  it('reports: collaboration comments are immutable and duplicate requests add only one event',async()=>{
    const item=await equipment(),r=await issue(item,'low'),body={message:'Inspected the mount.\nWaiting for a part.',requestId:randomUUID()},event=await report<{id:string;details:{message:string}}>(secondMember,{method:'POST',activity:true,reportId:r.id,body})
    expect(event.details.message).toBe(body.message);expect(await report(secondMember,{method:'POST',activity:true,reportId:r.id,body})).toMatchObject({id:event.id})
    const page=await report<ApiPage<{kind:string}>>(member,{activity:true,reportId:r.id});expect(page.items.filter(e=>e.kind==='report_comment')).toHaveLength(1)
    const c=new pg.Client({connectionString});try{await c.connect();await c.query('SET ROLE "studiostack_dev_app"');await expect(c.query('DELETE FROM app.equipment_events')).rejects.toMatchObject({code:'42501'})}finally{await c.end()}
  })
  it('reports: concurrent status changes cannot overwrite a newer resolution',async()=>{
    const item=await equipment(),r=await issue(item),body={status:'in_progress',resolution:'',restoreService:false,version:r.version,requestId:randomUUID()}
    const results=await Promise.allSettled([report(owner,{method:'PATCH',reportId:r.id,body}),report(owner,{method:'PATCH',reportId:r.id,body:{...body,status:'resolved',resolution:'Repaired.',requestId:randomUUID()}})])
    expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect(results.find(r=>r.status==='rejected')).toMatchObject({reason:{status:409}})
  })

  it('alert schema: optional email defaults off; deduplication and leases are constrained',async()=>{
    const pref=await operator.query('INSERT INTO app.alert_preferences(organization_id,user_id) VALUES($1,$2) RETURNING equipment_email',[organizationId,profiles.owner.id]);expect(pref.rows[0].equipment_email).toBe(false)
    const args=[organizationId,profiles.owner.id,'report_update','Repair update','A repair changed.','/report-summary/?report='+randomUUID(),'schema-check']
    const sql='INSERT INTO app.user_alerts(organization_id,recipient_id,kind,title,message,target_path,dedupe_key) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,email_status'
    const row=(await operator.query(sql,args)).rows[0];expect(row.email_status).toBe('skipped')
    await expect(operator.query(sql,args)).rejects.toMatchObject({code:'23505'})
    await expect(operator.query("UPDATE app.user_alerts SET email_status='sending' WHERE id=$1",[row.id])).rejects.toMatchObject({code:'23514'})
    await expect(operator.query(sql,[...args.slice(0,5),'https://external.invalid','bad-target'])).rejects.toMatchObject({code:'23514'})
    await operator.query('DELETE FROM app.user_alerts WHERE id=$1',[row.id]);await operator.query('DELETE FROM app.alert_preferences WHERE organization_id=$1 AND user_id=$2',[organizationId,profiles.owner.id])
  })

  function alerts<T=unknown>(identity:Identity,value:Partial<AlertRequest>={}){return repository.execute(identity,{operation:'alerts',organizationId,method:'GET',resource:'list',page:listPage,...value} as AlertRequest) as Promise<T>}
  it('alerts: report updates are private to recipients and read commands cannot target another member',async()=>{
    const item=await equipment(),r=await issue(item,'low')
    const own=await alerts<ApiPage<AppAlert>>(owner),notice=own.items.find(a=>a.targetPath.endsWith(r.id))!;expect(notice).toMatchObject({kind:'report_update',emailStatus:'skipped',readAt:null})
    expect((await alerts<ApiPage<AppAlert>>(secondMember)).items.some(a=>a.id===notice.id)).toBe(false)
    await expect(alerts(secondMember,{resource:'read',method:'POST',alertId:notice.id,body:{}})).rejects.toMatchObject({status:404})
    const read=await alerts<AppAlert>(owner,{resource:'read',method:'POST',alertId:notice.id,body:{}});expect(read.readAt).not.toBeNull();expect(await alerts(owner,{resource:'read',method:'POST',alertId:notice.id,body:{}})).toMatchObject({readAt:read.readAt})
    await expect(alerts(outsider)).rejects.toMatchObject({status:403})
  })
  it('alerts: optional email has versioned opt-in and turning it off cancels pending messages',async()=>{
    expect(await alerts(member,{resource:'preferences'})).toEqual({equipmentEmail:false,version:0})
    const pref=await alerts<AlertPreferences>(member,{resource:'preferences',method:'PATCH',body:{equipmentEmail:true,version:0}});expect(pref).toEqual({equipmentEmail:true,version:1})
    await expect(alerts(member,{resource:'preferences',method:'PATCH',body:{equipmentEmail:false,version:0}})).rejects.toMatchObject({status:409})
    const item=await equipment(),r=await issue(item,'low');await report(secondMember,{method:'POST',reportId:r.id,activity:true,body:{message:'Repair update',requestId:randomUUID()}})
    expect((await alerts<ApiPage<AppAlert>>(member)).items.find(a=>a.targetPath.endsWith(r.id))).toMatchObject({emailStatus:'pending'})
    await alerts(member,{resource:'preferences',method:'PATCH',body:{equipmentEmail:false,version:1}})
    expect((await alerts<ApiPage<AppAlert>>(member)).items.find(a=>a.targetPath.endsWith(r.id))).toMatchObject({emailStatus:'skipped'})
  })
  it('alerts: overdue checkouts and maintenance conflicts notify borrower and admins once',async()=>{
    const item=await equipment(),r=await repository.execute(member,{operation:'createReservation',organizationId,input:booking(item)}) as EquipmentReservation
    const older=await equipment(),old=await repository.execute(member,{operation:'createReservation',organizationId,input:booking(older)}) as EquipmentReservation
    await operator.query("UPDATE app.reservations SET starts_at=now()-interval '3 hours',ends_at=now()-interval '1 hour',fulfillment_status='checked_out',checked_out_at=now()-interval '2 hours' WHERE id=$1",[old.id])
    await issue(item,'high')
    await sweepAlerts()
    const first=await alerts<ApiPage<AppAlert>>(member),second=await alerts<ApiPage<AppAlert>>(member)
    for(const id of [r.id,old.id])expect(first.items.filter(a=>a.targetPath.endsWith(id))).toHaveLength(1)
    expect(second.items.filter(a=>a.targetPath.endsWith(old.id))).toHaveLength(1)
    expect(first.items.find(a=>a.targetPath.endsWith(r.id))?.kind).toBe('reservation_conflict')
    expect(first.items.find(a=>a.targetPath.endsWith(old.id))?.kind).toBe('overdue_equipment')
    expect((await alerts<ApiPage<AppAlert>>(owner)).items.some(a=>a.targetPath.endsWith(old.id))).toBe(true)
    expect((await alerts<ApiPage<AppAlert>>(secondMember)).items.some(a=>a.targetPath.endsWith(old.id))).toBe(false)
  })

  async function sweepAlerts(){const c=new pg.Client({connectionString});try{await c.connect();await c.query('SET ROLE "studiostack_dev_app"');return await reconcileAlertsTask(c,{})}finally{await c.end()}}
  async function alertQueue(r:AlertOutboxRequest){const c=new pg.Client({connectionString});try{await c.connect();await c.query('SET ROLE "studiostack_dev_app"');return await alertOutboxTask(c,r)}finally{await c.end()}}
  it('alerts: delivery claims once, validates current preferences and acknowledges only its lease',async()=>{
    await alerts(secondMember,{resource:'preferences',method:'PATCH',body:{equipmentEmail:true,version:0}})
    const item=await equipment(),r=await issue(item,'low');await report(secondMember,{method:'POST',reportId:r.id,activity:true,body:{message:'Inspecting.',requestId:randomUUID()}});await report(owner,{method:'POST',reportId:r.id,activity:true,body:{message:'Replacement ordered.',requestId:randomUUID()}})
    const results=await Promise.all([alertQueue({action:'claim'}),alertQueue({action:'claim'})]),jobs=results.flatMap(v=>v.jobs??[]);expect(jobs).toHaveLength(1)
    const job=jobs[0];expect(await alertQueue({action:'authorize',organizationId:job.organizationId,id:job.id,leaseToken:job.leaseToken})).toEqual({allowed:true})
    expect(await alertQueue({action:'ack',organizationId:job.organizationId,id:job.id,leaseToken:randomUUID(),outcome:'sent'})).toEqual({updated:false})
    await alerts(secondMember,{resource:'preferences',method:'PATCH',body:{equipmentEmail:false,version:1}})
    expect(await alertQueue({action:'authorize',organizationId:job.organizationId,id:job.id,leaseToken:job.leaseToken})).toEqual({allowed:false})
    expect(await alertQueue({action:'ack',organizationId:job.organizationId,id:job.id,leaseToken:job.leaseToken,outcome:'skipped'})).toEqual({updated:true})
  })
  async function bugReportQueue(r:BugReportOutboxRequest){const c=new pg.Client({connectionString});try{await c.connect();await c.query('SET ROLE "studiostack_dev_app"');return await bugReportOutboxTask(c,r)}finally{await c.end()}}
  it('bug reports: new reports are claimed once for email and acknowledged only by their lease',async()=>{
    const report=await repository.execute(member,{operation:'bugReport',organizationId,kind:'bug',title:'Email me',description:'Queued for support.',pagePath:'/reservations/',requestId:randomUUID()}) as {id:string}
    const results=await Promise.all([bugReportQueue({action:'claim'}),bugReportQueue({action:'claim'})]),jobs=results.flatMap(v=>v.jobs??[]).filter(j=>j.id===report.id);expect(jobs).toHaveLength(1)
    const job=jobs[0];expect(job).toMatchObject({organizationId,kind:'bug',title:'Email me',pagePath:'/reservations/'})
    expect(await bugReportQueue({action:'ack',organizationId,id:job.id,leaseToken:randomUUID(),outcome:'sent'})).toEqual({updated:false})
    expect(await bugReportQueue({action:'ack',organizationId,id:job.id,leaseToken:job.leaseToken,outcome:'sent'})).toEqual({updated:true})
    expect((await operator.query('SELECT email_status,sent_at IS NOT NULL AS sent FROM app.bug_reports WHERE id=$1',[job.id])).rows[0]).toEqual({email_status:'sent',sent:true})
    const feature=await repository.execute(member,{operation:'bugReport',organizationId,kind:'feature',title:'Email this idea',description:'Queued for support.',pagePath:'/reservations/',requestId:randomUUID()}) as {id:string}
    expect((await bugReportQueue({action:'claim'})).jobs?.find(j=>j.id===feature.id)).toMatchObject({kind:'feature',title:'Email this idea'})
  })
  it('alerts: expired leases become uncertain instead of sending duplicate messages',async()=>{
    await alerts(secondMember,{resource:'preferences',method:'PATCH',body:{equipmentEmail:true,version:2}})
    const item=await equipment(),r=await issue(item,'low');await report(secondMember,{method:'POST',reportId:r.id,activity:true,body:{message:'Tracking.',requestId:randomUUID()}});await report(owner,{method:'POST',reportId:r.id,activity:true,body:{message:'Repair booked.',requestId:randomUUID()}})
    const claimed=await alertQueue({action:'claim'}),job=claimed.jobs![0];expect(job).toBeDefined()
    await alertQueue({action:'authorize',organizationId:job.organizationId,id:job.id,leaseToken:job.leaseToken})
    await operator.query("UPDATE app.user_alerts SET lease_until=now()-interval '1 minute' WHERE id=$1",[job.id])
    expect((await alertQueue({action:'claim'})).jobs).toHaveLength(0);expect((await operator.query('SELECT email_status FROM app.user_alerts WHERE id=$1',[job.id])).rows[0].email_status).toBe('uncertain')
    await alerts(secondMember,{resource:'preferences',method:'PATCH',body:{equipmentEmail:false,version:3}})
  })
  it('LOGIC-015: an expired lease with no provider attempt is reclaimed',async()=>{
    const report=await repository.execute(member,{operation:'bugReport',organizationId,kind:'bug',title:'Unstarted message',description:'Safe to retry.',pagePath:'/reports/',requestId:randomUUID()}) as {id:string}
    const first=(await bugReportQueue({action:'claim'})).jobs!.find(job=>job.id===report.id)!
    await operator.query("UPDATE app.bug_reports SET lease_until=now()-interval '1 minute' WHERE id=$1",[report.id])
    const next=(await bugReportQueue({action:'claim'})).jobs!.find(job=>job.id===report.id)
    expect(next?.leaseToken).toBeDefined()
    expect(next?.leaseToken).not.toBe(first.leaseToken)
    expect((await operator.query('SELECT attempts FROM app.bug_reports WHERE id=$1',[report.id])).rows[0].attempts).toBe(1)
  })

  it('email feedback schema: recipient hashes are constrained and events deduplicated',async()=>{
    const event=randomUUID(),hash='a'.repeat(64);await operator.query("INSERT INTO app.email_feedback_events(id,kind,receipt_hash) VALUES($1,'bounce',$2)",[event,hash])
    await expect(operator.query("INSERT INTO app.email_suppressions(email_hash,reason,event_id) VALUES('raw@address.test','bounce',$1)",[event])).rejects.toMatchObject({code:'23514'})
    await operator.query("INSERT INTO app.email_suppressions(email_hash,reason,event_id) VALUES($1,'bounce',$2)",[hash,event])
    await expect(operator.query("INSERT INTO app.email_feedback_events(id,kind,receipt_hash) VALUES($1,'bounce',$2)",[event,hash])).rejects.toMatchObject({code:'23505'})
    await operator.query('DELETE FROM app.email_suppressions WHERE event_id=$1',[event]);await operator.query('DELETE FROM app.email_feedback_events WHERE id=$1',[event])
  })

  async function feedback(r:FeedbackRequest){const c=new pg.Client({connectionString});try{await c.connect();await c.query('SET ROLE "studiostack_dev_app"');return await feedbackTask(c,r)}finally{await c.end()}}
  it('feedback: permanent suppression is durable, private and idempotent',async()=>{
    const input={action:'record' as const,id:randomUUID(),kind:'bounce' as const,hashes:[emailHash('bounce@test.invalid')]}
    expect(await feedback(input)).toEqual({recorded:true,suppressed:1});expect(await feedback(input)).toEqual({recorded:false,suppressed:0});expect(await feedback({action:'check',emailHash:input.hashes[0]})).toEqual({allowed:false})
    expect(await feedback({action:'check',emailHash:emailHash('different@test.invalid')})).toEqual({allowed:true})
    await expect(feedback({...input,kind:'complaint'})).rejects.toThrow('changed')
  })
  it('feedback: bounce before equipment acknowledgement preserves suppression',async()=>{
    const pref=await alerts<AlertPreferences>(secondMember,{resource:'preferences'});await alerts(secondMember,{resource:'preferences',method:'PATCH',body:{equipmentEmail:true,version:pref.version}})
    const id=randomUUID();await operator.query("INSERT INTO app.user_alerts(id,organization_id,recipient_id,kind,title,message,target_path,dedupe_key,email_status) VALUES($1,$2,$3,'report_update','Fixture','Fixture',$4,$5,'pending')",[id,organizationId,profiles['second-member'].id,'/report-summary/?report='+id,id])
    const job=(await alertQueue({action:'claim'})).jobs!.find(j=>j.id===id)!;expect(job).toBeDefined()
    await feedback({action:'record',id:randomUUID(),kind:'bounce',hashes:[emailHash('equipment@test.invalid')],deliveryId:id})
    expect(await alertQueue({action:'ack',organizationId,id,leaseToken:job.leaseToken,outcome:'sent'})).toEqual({updated:true})
    expect((await operator.query('SELECT email_status FROM app.user_alerts WHERE id=$1',[id])).rows[0].email_status).toBe('suppressed')
    const current=await alerts<AlertPreferences>(secondMember,{resource:'preferences'});await alerts(secondMember,{resource:'preferences',method:'PATCH',body:{equipmentEmail:false,version:current.version}})
  })

  it('feedback: simultaneous provider events and acknowledgements always retain suppression',async()=>{
    for(let attempt=0;attempt<5;attempt++){
      const id=randomUUID(),leaseToken=randomUUID();await operator.query("INSERT INTO app.user_alerts(id,organization_id,recipient_id,kind,title,message,target_path,dedupe_key,email_status,lease_token,lease_until) VALUES($1,$2,$3,'report_update','Race fixture','Fixture',$4,$5,'sending',$6,now()+interval '5 minutes')",[id,organizationId,profiles.owner.id,'/report-summary/?report='+id,id,leaseToken])
      await Promise.all([feedback({action:'record',id:randomUUID(),kind:'complaint',hashes:[emailHash(id+'@test.invalid')],deliveryId:id}),alertQueue({action:'ack',organizationId,id,leaseToken,outcome:'sent'})])
      expect((await operator.query('SELECT email_status FROM app.user_alerts WHERE id=$1',[id])).rows[0].email_status).toBe('suppressed')
    }
  })


  async function asApp<T>(org:string|null,operation:(c:pg.Client)=>Promise<T>){const c=new pg.Client({connectionString});try{await c.connect();await c.query('SET ROLE "studiostack_dev_app"');await c.query('BEGIN');if(org)await c.query("SELECT set_config('app.organization_id',$1,true)",[org]);const value=await operation(c);await c.query('COMMIT');return value}catch(error){await c.query('ROLLBACK').catch(()=>undefined);throw error}finally{await c.end()}}
  it('onboarding: one organization owns a lowercase domain and others cannot read it',async()=>{
    const domain=`${randomUUID().slice(0,8)}.example.edu`
    await asApp(organizationId,c=>c.query('INSERT INTO app.organization_domains(domain,organization_id,created_by) VALUES($1,$2,$3)',[domain,organizationId,profiles.owner.id]))
    await expect(asApp(otherOrganizationId,c=>c.query('INSERT INTO app.organization_domains(domain,organization_id,created_by) VALUES($1,$2,$3)',[domain,otherOrganizationId,profiles.outsider.id]))).rejects.toMatchObject({code:'23505'})
    for(const bad of ['Upper.example.edu','no-dot','-bad.example.edu'])await expect(operator.query('INSERT INTO app.organization_domains(domain,organization_id,created_by) VALUES($1,$2,$3)',[bad,organizationId,profiles.owner.id])).rejects.toMatchObject({code:'23514'})
    await expect(operator.query('INSERT INTO app.organization_domains(domain,organization_id,created_by) VALUES($1,$2,$3)',[`${randomUUID().slice(0,8)}.example.edu`,organizationId,profiles.outsider.id])).rejects.toMatchObject({code:'23503'})
    expect((await asApp(null,c=>c.query('SELECT domain FROM app.organization_domains'))).rows).toEqual([])
    expect((await asApp(otherOrganizationId,c=>c.query('SELECT domain FROM app.organization_domains WHERE domain=$1',[domain]))).rows).toEqual([])
    expect((await asApp(organizationId,c=>c.query('SELECT domain FROM app.organization_domains WHERE domain=$1',[domain]))).rows).toEqual([{domain}])
  })
  it('onboarding: join codes cap their uses and runtime cannot rewrite the stored hash',async()=>{
    const hash=randomUUID().replace(/-/g,'').padEnd(64,'0')
    const id=(await asApp(organizationId,c=>c.query("INSERT INTO app.organization_join_codes(organization_id,code_hash,label,max_uses,created_by) VALUES($1,$2,'Fall crew',1,$3) RETURNING id",[organizationId,hash,profiles.owner.id]))).rows[0].id
    await asApp(organizationId,c=>c.query('UPDATE app.organization_join_codes SET uses=uses+1,version=version+1 WHERE id=$1',[id]))
    await expect(asApp(organizationId,c=>c.query('UPDATE app.organization_join_codes SET uses=uses+1 WHERE id=$1',[id]))).rejects.toMatchObject({code:'23514'})
    await expect(asApp(organizationId,c=>c.query("UPDATE app.organization_join_codes SET code_hash=$2 WHERE id=$1",[id,'f'.repeat(64)]))).rejects.toMatchObject({code:'42501'})
    await expect(operator.query("INSERT INTO app.organization_join_codes(organization_id,code_hash,label,created_by) VALUES($1,$2,'Duplicate',$3)",[organizationId,hash,profiles.owner.id])).rejects.toMatchObject({code:'23505'})
    await expect(operator.query("INSERT INTO app.organization_join_codes(organization_id,code_hash,label,created_by) VALUES($1,'not-a-hash','Plain',$2)",[organizationId,profiles.owner.id])).rejects.toMatchObject({code:'23514'})
  })
  it('onboarding: one pending access request per account and decisions need an organization member',async()=>{
    const request=(await asApp(organizationId,c=>c.query('INSERT INTO app.organization_access_requests(organization_id,user_id,message) VALUES($1,$2,$3) RETURNING id',[organizationId,profiles.outsider.id,'Joining the fall shoot']))).rows[0].id
    await expect(asApp(organizationId,c=>c.query('INSERT INTO app.organization_access_requests(organization_id,user_id) VALUES($1,$2)',[organizationId,profiles.outsider.id]))).rejects.toMatchObject({code:'23505'})
    await expect(asApp(organizationId,c=>c.query("UPDATE app.organization_access_requests SET status='approved' WHERE id=$1",[request]))).rejects.toMatchObject({code:'23514'})
    await expect(asApp(organizationId,c=>c.query("UPDATE app.organization_access_requests SET status='denied',decided_by=$2,decided_at=now() WHERE id=$1",[request,profiles.outsider.id]))).rejects.toMatchObject({code:'23503'})
    await asApp(organizationId,c=>c.query("UPDATE app.organization_access_requests SET status='denied',decided_by=$2,decided_at=now(),version=version+1 WHERE id=$1",[request,profiles.owner.id]))
    await asApp(organizationId,c=>c.query('INSERT INTO app.organization_access_requests(organization_id,user_id) VALUES($1,$2)',[organizationId,profiles.outsider.id]))
    expect((await asApp(otherOrganizationId,c=>c.query('SELECT id FROM app.organization_access_requests'))).rows).toEqual([])
    await expect(asApp(organizationId,c=>c.query('DELETE FROM app.organization_access_requests WHERE id=$1',[request]))).rejects.toMatchObject({code:'42501'})
  })
  it('onboarding: runtime records failed join code attempts but cannot erase them',async()=>{
    await asApp(null,c=>c.query('INSERT INTO app.join_code_attempts(user_id) VALUES($1)',[profiles.outsider.id]))
    expect(Number((await asApp(null,c=>c.query("SELECT count(*) FROM app.join_code_attempts WHERE user_id=$1 AND attempted_at>now()-interval '1 hour'",[profiles.outsider.id]))).rows[0].count)).toBeGreaterThan(0)
    await expect(asApp(null,c=>c.query('DELETE FROM app.join_code_attempts'))).rejects.toMatchObject({code:'42501'})
  })

  const freshDomain=()=>`${randomUUID().slice(0,8)}.example.edu`
  const freshCode=()=>Array.from({length:10},()=>joinCodeAlphabet[Math.floor(Math.random()*joinCodeAlphabet.length)]).join('')
  async function newcomer(email:string){const identity={issuer,subject:randomUUID(),email};await repository.execute(identity,{operation:'register',displayName:'Newcomer'});return identity}
  it('onboarding: a verified domain joins once with the selected role and parent domains match',async()=>{
    const domain=freshDomain();await operator.query('INSERT INTO app.organization_domains(domain,organization_id,created_by) VALUES($1,$2,$3)',[domain,organizationId,profiles.owner.id])
    const identity=await newcomer(`person@media.${domain}`)
    expect(await directory({action:'overview',identity})).toMatchObject({email:identity.email,displayName:'Newcomer',invitations:[],requests:[],domainMatches:[{organizationId,organizationName:expect.any(String),autoJoin:true}]})
    expect(await directory({action:'join-domain',identity,organizationId,role:'client_services'})).toEqual({organizationId})
    expect(await directory({action:'join-domain',identity,organizationId})).toEqual({organizationId})
    expect(await repository.execute(identity,{operation:'organizations',page:listPage})).toMatchObject({items:[expect.objectContaining({id:organizationId,role:'client_services'})]})
    expect((await operator.query("SELECT e.id FROM app.organization_audit_events e JOIN app.users u ON u.id=e.actor_id WHERE u.cognito_subject=$1 AND e.kind='member_joined_domain'",[identity.subject])).rows).toHaveLength(1)
    expect((await directory({action:'overview',identity}) as OnboardingOverview).domainMatches).toEqual([])
    const stranger=await newcomer(`person@${freshDomain()}`)
    expect(await directory({action:'join-domain',identity:stranger,organizationId})).toMatchObject({statusCode:404})
    expect(await directory({action:'join-domain',identity:{...stranger,email:`person@${domain}`},organizationId:otherOrganizationId})).toMatchObject({statusCode:404})
  })
  it('onboarding: domains without auto-join take one pending request that only the requester can withdraw',async()=>{
    const domain=freshDomain();await operator.query('INSERT INTO app.organization_domains(domain,organization_id,created_by,auto_join) VALUES($1,$2,$3,false)',[domain,organizationId,profiles.owner.id])
    const identity=await newcomer(`person@${domain}`)
    expect(await directory({action:'join-domain',identity,organizationId})).toMatchObject({statusCode:404})
    const first=await directory({action:'request-access',identity,organizationId,message:'Fall shoot crew'}) as OwnAccessRequest
    expect(first).toMatchObject({organizationId,organizationName:expect.any(String),status:'pending'})
    expect(await directory({action:'request-access',identity,organizationId})).toMatchObject({id:first.id})
    expect((await directory({action:'overview',identity}) as OnboardingOverview).requests).toEqual([expect.objectContaining({id:first.id,status:'pending'})])
    const other=await newcomer(`other@${domain}`)
    expect(await directory({action:'withdraw-request',identity:other,organizationId,requestId:first.id})).toMatchObject({statusCode:404})
    expect(await directory({action:'withdraw-request',identity,organizationId,requestId:first.id})).toEqual({id:first.id,status:'withdrawn'})
    expect((await directory({action:'overview',identity}) as OnboardingOverview).requests).toEqual([])
    expect(await directory({action:'request-access',identity:await newcomer(`person@${freshDomain()}`),organizationId})).toMatchObject({statusCode:404})
    expect(await directory({action:'request-access',identity:{issuer,subject:'member',email:`member@${domain}`},organizationId})).toMatchObject({statusCode:409})
  })
  it('onboarding: join codes respect revocation, expiry and use limits and answer every failure alike',async()=>{
    const [limited,revoked,expired]=[freshCode(),freshCode(),freshCode()]
    await operator.query("INSERT INTO app.organization_join_codes(organization_id,code_hash,label,max_uses,created_by) VALUES($1,$2,'Limited',1,$3)",[organizationId,joinCodeHash(limited),profiles.owner.id])
    await operator.query("INSERT INTO app.organization_join_codes(organization_id,code_hash,label,revoked_at,created_by) VALUES($1,$2,'Revoked',now(),$3)",[organizationId,joinCodeHash(revoked),profiles.owner.id])
    await operator.query("INSERT INTO app.organization_join_codes(organization_id,code_hash,label,created_at,expires_at,created_by) VALUES($1,$2,'Expired',now()-interval '2 days',now()-interval '1 day',$3)",[organizationId,joinCodeHash(expired),profiles.owner.id])
    const first=await newcomer(`first@${freshDomain()}`),second=await newcomer(`second@${freshDomain()}`)
    expect(await directory({action:'join-code',role:'client_services',identity:first,code:`${limited.slice(0,4).toLowerCase()}-${limited.slice(4)}`})).toEqual({organizationId})
    expect(await directory({action:'join-code',identity:first,code:limited,role:'production'})).toEqual({organizationId})
    expect(await repository.execute(first,{operation:'organizations',page:listPage})).toMatchObject({items:[expect.objectContaining({id:organizationId,role:'client_services'})]})
    expect((await operator.query('SELECT uses FROM app.organization_join_codes WHERE code_hash=$1',[joinCodeHash(limited)])).rows[0].uses).toBe(1)
    const failures=[]
    for(const code of [limited,revoked,expired,freshCode(),'not a code'])failures.push(await directory({action:'join-code',identity:second,code}))
    expect(new Set(failures.map(f=>JSON.stringify(f))).size).toBe(1);expect(failures[0]).toMatchObject({statusCode:404})
    expect(await repository.execute(second,{operation:'organizations',page:listPage})).toMatchObject({items:[]})
    expect((await operator.query("SELECT e.id FROM app.organization_audit_events e JOIN app.users u ON u.id=e.actor_id WHERE u.cognito_subject=$1 AND e.kind='member_joined_code'",[first.subject])).rows).toHaveLength(1)
  })
  it('onboarding: failed join codes are rate limited per account',async()=>{
    const identity=await newcomer(`guesser@${freshDomain()}`),code=freshCode()
    for(let i=0;i<10;i++)expect(await directory({action:'join-code',identity,code})).toMatchObject({statusCode:404})
    expect(await directory({action:'join-code',identity,code})).toMatchObject({statusCode:429})
    expect(await directory({action:'join-code',identity:await newcomer(`other@${freshDomain()}`),code})).toMatchObject({statusCode:404})
  })
  it('onboarding: a removed member comes back only by invitation, never by domain or code',async()=>{
    const domain=freshDomain(),code=freshCode(),identity={issuer,subject:'suspended',email:`suspended@${domain}`}
    await operator.query('INSERT INTO app.organization_domains(domain,organization_id,created_by) VALUES($1,$2,$3)',[domain,organizationId,profiles.owner.id])
    await operator.query("INSERT INTO app.organization_join_codes(organization_id,code_hash,label,created_by) VALUES($1,$2,'Open',$3)",[organizationId,joinCodeHash(code),profiles.owner.id])
    expect(await directory({action:'join-domain',identity,organizationId})).toMatchObject({statusCode:409})
    expect(await directory({action:'join-code',identity,code})).toMatchObject({statusCode:409})
    expect((await operator.query('SELECT status FROM app.organization_memberships WHERE organization_id=$1 AND user_id=$2',[organizationId,profiles.suspended.id])).rows[0].status).toBe('suspended')
  })

  it('onboarding admin: only owners on a domain can claim it, once, and free-mail is refused',async()=>{
    const domain=freshDomain();await operator.query('UPDATE app.users SET email=$2 WHERE id=$1',[profiles.owner.id,`owner@studio.${domain}`])
    const add=(identity:Identity,body:Record<string,unknown>,org=organizationId)=>account<WorkspaceDomain>(identity,{resource:'domains',method:'POST',organizationId:org,body:{autoJoin:true,requestId:randomUUID(),...body}})
    await expect(add(member,{domain})).rejects.toMatchObject({status:403})
    await expect(add(owner,{domain:'gmail.com'})).rejects.toMatchObject({status:400})
    await expect(add(owner,{domain:freshDomain()})).rejects.toMatchObject({status:403})
    const requestId=randomUUID(),created=await add(owner,{domain:`@${domain.toUpperCase()}`,requestId})
    expect(created).toMatchObject({domain,autoJoin:true,version:1})
    expect(await add(owner,{domain,requestId})).toMatchObject({domain,version:1})
    await operator.query('UPDATE app.users SET email=$2 WHERE id=$1',[profiles.outsider.id,`outsider@${domain}`])
    await expect(add(outsider,{domain},otherOrganizationId)).rejects.toMatchObject({status:409})
    const updated=await account<WorkspaceDomain>(owner,{resource:'domains',method:'PATCH',domain,action:'update',body:{autoJoin:false,version:1,requestId:randomUUID()}})
    expect(updated).toMatchObject({autoJoin:false,version:2})
    await expect(account(owner,{resource:'domains',method:'PATCH',domain,action:'update',body:{autoJoin:true,version:1,requestId:randomUUID()}})).rejects.toMatchObject({status:409})
    expect((await account<ApiPage<WorkspaceDomain>>(owner,{resource:'domains',method:'GET'})).items).toContainEqual(expect.objectContaining({domain}))
    expect(await account(owner,{resource:'domains',method:'POST',domain,action:'remove',body:{version:2,requestId:randomUUID()}})).toEqual({domain,removed:true})
    expect((await operator.query("SELECT kind FROM app.organization_audit_events WHERE details->>'domain'=$1 ORDER BY created_at",[domain])).rows.map(r=>r.kind)).toEqual(['domain_added','domain_updated','domain_removed'])
  })
  it('onboarding admin: reusable codes persist, replace atomically and remain admin only',async()=>{
    const created=await account<JoinCode>(owner,{resource:'join-codes',method:'POST',body:{label:'Organization code',reusable:true,requestId:randomUUID()}})
    const listed=(await account<ApiPage<JoinCode>>(owner,{resource:'join-codes',method:'GET'})).items.find(c=>c.id===created.id)!
    expect(listed.code).toBe(created.code)
    await expect(account(member,{resource:'join-codes',method:'GET'})).rejects.toMatchObject({status:403})
    await expect(account(owner,{resource:'join-codes',method:'POST',body:{label:'Duplicate',reusable:true,requestId:randomUUID()}})).rejects.toMatchObject({status:409})
    const nextRequest={resource:'join-codes',method:'POST',body:{label:'Replacement',reusable:true,replaces:created.id,requestId:randomUUID()}}
    const replacement=await account<JoinCode>(owner,nextRequest)
    expect(replacement.code).not.toBe(created.code)
    expect((await account<JoinCode>(owner,nextRequest)).code).toBe(replacement.code)
    const codes=(await account<ApiPage<JoinCode>>(owner,{resource:'join-codes',method:'GET'})).items
    expect(codes.find(c=>c.id===created.id)?.revokedAt).toBeTruthy()
    expect(codes.find(c=>c.id===created.id)).not.toHaveProperty('code')
    expect(await directory({action:'join-code',identity:await newcomer(`old-code@${freshDomain()}`),code:created.code!})).toMatchObject({statusCode:404})
    for(let i=0;i<2;i++)expect(await directory({action:'join-code',identity:await newcomer(`reusable-${i}@${freshDomain()}`),code:replacement.code!})).toEqual({organizationId})
    await account(owner,{resource:'join-codes',method:'POST',codeId:replacement.id,action:'revoke',body:{version:replacement.version+2,requestId:randomUUID()}})
  })

  it('provisions the Agency reusable code once without embedding a credential',async()=>{
    const migration=(await loadMigrations()).find(m=>m.name==='024_agency_reusable_join_code.sql')!
    const original=(await operator.query('SELECT slug FROM app.organizations WHERE id=$1',[organizationId])).rows[0].slug
    const joiner=await newcomer(`agency-seed@${freshDomain()}`)
    await operator.query("UPDATE app.organizations SET slug='agency-uf' WHERE id=$1",[organizationId])
    try {
      await operator.query(migration.sql)
      const first=(await account<ApiPage<JoinCode>>(owner,{resource:'join-codes',method:'GET'})).items.find(c=>c.code)!
      expect(first.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/)
      await operator.query(migration.sql)
      expect((await account<ApiPage<JoinCode>>(owner,{resource:'join-codes',method:'GET'})).items.filter(c=>c.code)).toHaveLength(1)
      expect(await directory({action:'join-code',identity:joiner,code:first.code!})).toEqual({organizationId})
      await account(owner,{resource:'join-codes',method:'POST',codeId:first.id,action:'revoke',body:{version:first.version+1,requestId:randomUUID()}})
    } finally { await operator.query('UPDATE app.organizations SET slug=$2 WHERE id=$1',[organizationId,original]) }
  })

  it('onboarding admin: join codes are shown once, never listed, and stop working when revoked',async()=>{
    await expect(account(member,{resource:'join-codes',method:'POST',body:{label:'Crew',requestId:randomUUID()}})).rejects.toMatchObject({status:403})
    await expect(account(owner,{resource:'join-codes',method:'POST',body:{label:'Crew',maxUses:0,requestId:randomUUID()}})).rejects.toMatchObject({status:400})
    const created=await account<JoinCode>(owner,{resource:'join-codes',method:'POST',body:{label:'Spring crew',maxUses:5,expiresInDays:14,requestId:randomUUID()}})
    expect(created.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/);expect(created).toMatchObject({label:'Spring crew',maxUses:5,uses:0,revokedAt:null})
    const listed=(await account<ApiPage<JoinCode>>(owner,{resource:'join-codes',method:'GET'})).items.find(c=>c.id===created.id)!
    expect(listed).toBeDefined();expect(listed).not.toHaveProperty('code')
    const joiner=await newcomer(`joiner@${freshDomain()}`)
    expect(await directory({action:'join-code',identity:joiner,code:created.code!})).toEqual({organizationId})
    const revoked=await account<JoinCode>(owner,{resource:'join-codes',method:'POST',codeId:created.id,action:'revoke',body:{version:listed.version+1,requestId:randomUUID()}})
    expect(revoked.revokedAt).toBeTruthy()
    expect(await directory({action:'join-code',identity:await newcomer(`late@${freshDomain()}`),code:created.code!})).toMatchObject({statusCode:404})
  })
  it('onboarding admin: access requests are approved or denied once by administrators',async()=>{
    const domain=freshDomain();await operator.query('INSERT INTO app.organization_domains(domain,organization_id,created_by,auto_join) VALUES($1,$2,$3,false)',[domain,organizationId,profiles.owner.id])
    const asker=await newcomer(`asker@${domain}`),first=await directory({action:'request-access',identity:asker,organizationId}) as OwnAccessRequest
    await expect(account(member,{resource:'access-requests',method:'GET'})).rejects.toMatchObject({status:403})
    const pending=(await account<ApiPage<PendingAccessRequest>>(owner,{resource:'access-requests',method:'GET'})).items.find(r=>r.id===first.id)!
    expect(pending).toMatchObject({email:asker.email,status:'pending',version:1})
    expect(await account(owner,{resource:'access-requests',method:'POST',accessRequestId:first.id,action:'deny',body:{version:1,requestId:randomUUID()}})).toMatchObject({status:'denied'})
    expect((await directory({action:'overview',identity:asker}) as OnboardingOverview).requests).toEqual([expect.objectContaining({id:first.id,status:'denied'})])
    const second=await directory({action:'request-access',role:'client_services',identity:asker,organizationId}) as OwnAccessRequest
    expect(second.id).not.toBe(first.id)
    const decide=(action:string,version=1)=>account<PendingAccessRequest>(owner,{resource:'access-requests',method:'POST',accessRequestId:second.id,action,body:{version,requestId:randomUUID()}})
    expect(await decide('approve')).toMatchObject({status:'approved',version:2})
    await expect(decide('approve',2)).rejects.toMatchObject({status:409})
    expect(await repository.execute(asker,{operation:'organizations',page:listPage})).toMatchObject({items:[expect.objectContaining({id:organizationId,role:'client_services'})]})
    await expect(account(outsider,{resource:'access-requests',method:'POST',organizationId:otherOrganizationId,accessRequestId:second.id,action:'deny',body:{version:2,requestId:randomUUID()}})).rejects.toMatchObject({status:404})
  })
  it('indexes tenant timelines, reports, attachments, audit pages and client groupings',async()=>{
    const {rows}=await operator.query("SELECT indexname FROM pg_indexes WHERE schemaname='app'")
    expect(rows.map(r=>r.indexname)).toEqual(expect.arrayContaining(['equipment_events_reservation','equipment_events_report','equipment_reports_equipment','production_attachments_brief','organization_audit_page','reservation_owner_page','reservation_client_account','production_briefs_client_account']))
  })
  it('production tables reject unknown event kinds, malformed hashes, excess attempts and stray leases',async()=>{
    expect(Number((await operator.query('SELECT count(*) FROM app.production_brief_events')).rows[0].count)).toBeGreaterThan(0)
    expect(Number((await operator.query('SELECT count(*) FROM app.production_outbox')).rows[0].count)).toBeGreaterThan(0)
    for(const sql of ["UPDATE app.production_brief_events SET kind='tampered'","UPDATE app.production_brief_events SET request_hash='not-a-hash'","UPDATE app.production_briefs SET request_hash='not-a-hash'","UPDATE app.production_outbox SET attempts=6","UPDATE app.production_outbox SET lease_token=gen_random_uuid(),lease_until=now() WHERE status<>'sending'"]){
      await operator.query('BEGIN')
      try{await expect(operator.query(sql)).rejects.toMatchObject({code:'23514'})}finally{await operator.query('ROLLBACK')}
    }
  })
  it('re-applying grants removes privileges that are no longer listed, including column grants',async()=>{
    const privileges=async()=>(await operator.query(`SELECT table_name||':'||privilege_type AS p FROM information_schema.role_table_grants WHERE grantee='studiostack_dev_app'
      UNION ALL SELECT table_name||'.'||column_name||':'||privilege_type FROM information_schema.column_privileges WHERE grantee='studiostack_dev_app' ORDER BY 1`)).rows.map(r=>r.p)
    const expected=await privileges()
    await operator.query('GRANT DELETE ON app.inventory TO "studiostack_dev_app"; GRANT UPDATE (equipment_code) ON app.inventory TO "studiostack_dev_app"; GRANT UPDATE ON app.users TO "studiostack_dev_app"')
    expect(await privileges()).toEqual(expect.arrayContaining(['inventory:DELETE','inventory.equipment_code:UPDATE','users:UPDATE']))
    await operator.query('BEGIN');await operator.query(databaseApiGrants('dev'));await operator.query('COMMIT')
    expect(await privileges()).toEqual(expected)
    expect(expected).not.toContain('inventory:DELETE')
  })
  it('accounts: suspending a member ends their production review and ELT roles for good',async()=>{
    const current=await production(owner,{resource:'settings',method:'GET'}) as ProductionSettings
    const body={version:current.version,reviewerIds:[...current.reviewerIds,profiles.member.id],executiveIds:[...current.executiveIds,profiles.member.id],approvalConfirmsDates:true}
    expect(await production(owner,{resource:'settings',method:'PATCH',body})).toMatchObject({version:current.version+1})
    expect(await production(member,{resource:'access',method:'GET'})).toMatchObject({canReview:true,isExecutive:true})
    const setStatus=async(status:'active'|'suspended')=>{const m=await accountMember(member);return account<ManagedMember>(owner,{resource:'members',method:'PATCH',memberId:m.id,body:{role:m.role,status,version:m.version,requestId:randomUUID()}})}
    await setStatus('suspended')
    expect(await production(owner,{resource:'settings',method:'GET'})).toMatchObject({version:current.version+2,reviewerIds:current.reviewerIds,executiveIds:current.executiveIds})
    expect((await operator.query("SELECT details FROM app.organization_audit_events WHERE organization_id=$1 AND target_id=$2 AND kind='member_updated' ORDER BY created_at DESC LIMIT 1",[organizationId,profiles.member.id])).rows[0].details).toMatchObject({status:'suspended',productionRolesRemoved:true})
    await setStatus('active')
    expect(await production(member,{resource:'access',method:'GET'})).toMatchObject({canReview:false,isExecutive:false})
    expect(await production(owner,{resource:'settings',method:'GET'})).toMatchObject({version:current.version+2})
    await operator.query('UPDATE app.production_settings SET reviewer_ids=reviewer_ids||$2::uuid,executive_ids=executive_ids||$2::uuid WHERE organization_id=$1',[organizationId,profiles.suspended.id])
    const prune=(await loadMigrations()).find(m=>m.name==='014_prune_inactive_production_roles.sql')!
    await operator.query(prune.sql)
    expect(await production(owner,{resource:'settings',method:'GET'})).toMatchObject({version:current.version+3,reviewerIds:current.reviewerIds,executiveIds:current.executiveIds})
  })
  it('retention purges only past-retention uploads, join attempts and read alerts through the runtime role',async()=>{
    const old="now()-interval '8 days'",ancient="now()-interval '181 days'"
    const upload=(expires:string)=>operator.query(`INSERT INTO app.photo_uploads(organization_id,uploaded_by,request_id,content_type,input_size,staging_key,expires_at) VALUES($1,$2,gen_random_uuid(),'image/jpeg',10,gen_random_uuid()::text,${expires}) RETURNING id`,[organizationId,profiles.owner.id])
    const expired=(await upload(old)).rows[0].id,recent=(await upload("now()-interval '1 day'")).rows[0].id
    await operator.query(`INSERT INTO app.join_code_attempts(user_id,attempted_at) VALUES($1,${old}),($1,now())`,[profiles.outsider.id])
    const alert=(read:string,status='skipped')=>operator.query(`INSERT INTO app.user_alerts(organization_id,recipient_id,kind,title,message,target_path,dedupe_key,read_at,email_status) VALUES($1,$2,'report_update','Old','Old alert','/reservations/?reservation='||gen_random_uuid(),gen_random_uuid()::text,${read},$3) RETURNING id`,[organizationId,profiles.owner.id,status])
    const purged=(await alert(ancient)).rows[0].id,kept=[(await alert("now()-interval '10 days'")).rows[0].id,(await alert(ancient,'pending')).rows[0].id]
    const feedback=(created:string,delivery:string|null=null)=>operator.query(`INSERT INTO app.email_feedback_events(id,kind,receipt_hash,delivery_id,created_at) VALUES(gen_random_uuid(),'bounce',repeat('a',64),$1,${created}) RETURNING id`,[delivery]).then(r=>r.rows[0].id as string)
    const staleFeedback=await feedback("now()-interval '91 days'"),recentFeedback=await feedback("now()-interval '89 days'"),suppressing=await feedback("now()-interval '91 days'")
    const activeFeedback=await feedback("now()-interval '91 days'",kept[1])
    const [finished,unresolved]=(await operator.query('SELECT id FROM app.production_outbox ORDER BY id LIMIT 2')).rows.map(r=>r.id as string)
    const age=(id:string,status:string)=>operator.query("UPDATE app.production_outbox SET status=$2,lease_token=NULL,lease_until=NULL,created_at=now()-interval '91 days' WHERE id=$1",[id,status])
    await age(finished,'sent');await age(unresolved,'uncertain')
    await operator.query("INSERT INTO app.email_suppressions(email_hash,reason,event_id) VALUES(encode(sha256(gen_random_uuid()::text::bytea),'hex'),'bounce',$1)",[suppressing])
    const connection=new pg.Client({connectionString})
    try{
      await connection.connect();await connection.query('SET ROLE "studiostack_dev_app"')
      await expect(connection.query('DELETE FROM app.join_code_attempts')).rejects.toMatchObject({code:'42501'})
      expect(await retentionTask(connection,{})).toMatchObject({photoUploads:1,joinCodeAttempts:1,readAlerts:1,productionDeliveries:1,emailFeedback:1})
      expect(await retentionTask(connection,{})).toEqual({photoUploads:0,joinCodeAttempts:0,readAlerts:0,productionDeliveries:0,bugReportDeliveries:0,emailFeedback:0})
    }finally{await connection.end()}
    expect((await operator.query('SELECT id FROM app.photo_uploads WHERE id=ANY($1::uuid[])',[[expired,recent]])).rows.map(r=>r.id)).toEqual([recent])
    expect((await operator.query('SELECT id FROM app.user_alerts WHERE id=ANY($1::uuid[]) ORDER BY id',[[purged,...kept]])).rows.map(r=>r.id)).toEqual([...kept].sort())
    expect(Number((await operator.query('SELECT count(*) FROM app.join_code_attempts WHERE user_id=$1',[profiles.outsider.id])).rows[0].count)).toBeGreaterThan(0)
    expect((await operator.query("SELECT has_function_privilege('public','app.purge_expired_rows()','EXECUTE') AS public")).rows[0].public).toBe(false)
    expect((await operator.query('SELECT id FROM app.production_outbox WHERE id=ANY($1::uuid[])',[[finished,unresolved]])).rows.map(r=>r.id)).toEqual([unresolved])
    expect((await operator.query('SELECT id FROM app.email_feedback_events WHERE id=ANY($1::uuid[]) ORDER BY id',[[staleFeedback,recentFeedback,suppressing,activeFeedback]])).rows.map(r=>r.id)).toEqual([recentFeedback,suppressing,activeFeedback].sort())
  })
  it('accounts: one account per verified email across deleted, moved and already-used sign-ins',async()=>{
    const email=`${randomUUID()}@example.org`,me=(who:Identity)=>repository.execute(who,{operation:'me'}),orgs=(who:Identity)=>repository.execute(who,{operation:'organizations',page:listPage})
    const signIn=async(displayName:string)=>{const identity={issuer,subject:randomUUID(),email};return {identity,profile:await repository.execute(identity,{operation:'register',displayName}) as ApiUser}}
    const first=await signIn('First sign-in')
    expect(await directory({action:'list',identity:first.identity})).toEqual({items:[]})
    await operator.query("INSERT INTO app.organization_memberships(organization_id,user_id,role,status) VALUES($1,$2,'production','active')",[organizationId,first.profile.id])
    // Cognito deleted the first sign-in and the same email signed up again.
    const second=await signIn('Second sign-in')
    expect(await directory({action:'list',identity:second.identity})).toMatchObject({statusCode:409,accountClaim:{previousSubject:first.identity.subject}})
    expect(await directory({action:'list',identity:second.identity,previousSignIn:{subject:randomUUID(),state:'deleted'}})).toMatchObject({statusCode:409,accountClaim:{previousSubject:first.identity.subject}})
    expect(await directory({action:'list',identity:second.identity,previousSignIn:{subject:first.identity.subject,state:'deleted'}})).toMatchObject({statusCode:409})
    expect(await me(second.identity)).toMatchObject({id:second.profile.id,email:null})
    expect(await orgs(second.identity)).toMatchObject({items:[]})
    expect(await me(first.identity)).toMatchObject({id:first.profile.id,email})
    expect(await orgs(first.identity)).toMatchObject({items:[expect.objectContaining({id:organizationId})]})
    // That sign-in moved to another email, and a different person now verifies this one.
    const third=await signIn('Third sign-in')
    expect(await directory({action:'list',identity:third.identity,previousSignIn:{subject:first.identity.subject,state:'active'}})).toEqual({items:[]})
    expect(await me(third.identity)).toMatchObject({id:third.profile.id,email})
    expect(await me(first.identity)).toMatchObject({id:first.profile.id,email:null})
    expect(await orgs(third.identity)).toMatchObject({items:[]})
    // A sign-in that already holds memberships is never folded into another account.
    const fourth=await signIn('Fourth sign-in')
    await operator.query("INSERT INTO app.organization_memberships(organization_id,user_id,role,status) VALUES($1,$2,'production','active')",[organizationId,fourth.profile.id])
    expect(await directory({action:'list',identity:fourth.identity,previousSignIn:{subject:third.identity.subject,state:'deleted'}})).toMatchObject({statusCode:409})
    expect(await me(fourth.identity)).toMatchObject({id:fourth.profile.id,email:null})
    expect((await operator.query('SELECT count(*)::int AS n FROM app.users WHERE email=$1',[email])).rows[0].n).toBe(1)
    await expect(operator.query('UPDATE app.users SET email=$2 WHERE id=$1',[fourth.profile.id,email])).rejects.toMatchObject({code:'23505'})
    await expect(operator.query('UPDATE app.users SET email=$2 WHERE id=$1',[fourth.profile.id,email.toUpperCase()])).rejects.toMatchObject({code:'23514'})
  })
  it('onboarding: existing accounts are onboarded and new ones finish only with an active membership',async()=>{
    const identity=await newcomer(`${randomUUID()}@example.org`)
    expect(await repository.execute(identity,{operation:'me'})).toMatchObject({onboardedAt:null})
    await expect(repository.execute(identity,{operation:'completeOnboarding'})).rejects.toMatchObject({status:409})
    const id=(await repository.execute(identity,{operation:'me'}) as {id:string}).id
    await operator.query("INSERT INTO app.organization_memberships(organization_id,user_id,role,status) VALUES($1,$2,'production','suspended')",[organizationId,id])
    await expect(repository.execute(identity,{operation:'completeOnboarding'})).rejects.toMatchObject({status:409})
    await operator.query("UPDATE app.organization_memberships SET status='active' WHERE organization_id=$1 AND user_id=$2",[organizationId,id])
    const done=await repository.execute(identity,{operation:'completeOnboarding'}) as {onboardedAt:string}
    expect(done.onboardedAt).toEqual(expect.any(Date))
    expect(await repository.execute(identity,{operation:'completeOnboarding'})).toMatchObject({onboardedAt:done.onboardedAt})
  })
  it('onboarding: search shows each organization with how this verified email can join it',async()=>{
    const tag=randomUUID().slice(0,8),domain=freshDomain()
    const named=async(name:string,location:string|null=null)=>(await operator.query('INSERT INTO app.organizations(slug,name,location) VALUES($1,$2,$3) RETURNING id',[`s-${randomUUID().slice(0,12)}`,name,location])).rows[0].id as string
    const open=await named(`${tag} Open Studio`,'Gainesville'),request=await named(`${tag} Request Club`),invite=await named(`${tag} Invite Lab`),wild=await named(`${tag} 100%_Wild`)
    await operator.query("INSERT INTO app.organization_memberships(organization_id,user_id,role,status) SELECT unnest($1::uuid[]),$2,'owner','active'",[[open,request],profiles.owner.id])
    await operator.query('INSERT INTO app.organization_domains(domain,organization_id,auto_join,created_by) VALUES($1,$2,true,$4),($3,$5,false,$4)',[domain,open,`club.${domain}`,profiles.owner.id,request])
    const identity=await newcomer(`person@club.${domain}`)
    const search=async(query:string)=>((await directory({action:'search',identity,query})) as {items:{organizationId:string;name:string;location:string|null;policy:string}[]}).items
    expect(await search(tag.toUpperCase())).toEqual([
      {organizationId:wild,name:`${tag} 100%_Wild`,location:null,policy:'invite'},
      {organizationId:invite,name:`${tag} Invite Lab`,location:null,policy:'invite'},
      {organizationId:open,name:`${tag} Open Studio`,location:'Gainesville',policy:'open'},
      {organizationId:request,name:`${tag} Request Club`,location:null,policy:'request'},
    ])
    expect((await search(`${tag} 100%`)).map(r=>r.organizationId)).toEqual([wild])
    expect(await search(`${tag} 1_0`)).toEqual([])
    await directory({action:'request-access',identity,organizationId:request})
    await directory({action:'join-domain',identity,organizationId:open})
    expect(Object.fromEntries((await search(tag)).map(r=>[r.organizationId,r.policy]))).toMatchObject({[open]:'member',[request]:'pending'})
    expect(await directory({action:'search',identity,query:' a '})).toMatchObject({statusCode:400})
    const id=(await repository.execute(identity,{operation:'me'}) as {id:string}).id
    await operator.query('INSERT INTO app.organization_search_attempts(user_id) SELECT $1 FROM generate_series(1,120)',[id])
    expect(await directory({action:'search',identity,query:tag})).toMatchObject({statusCode:429})
  })
  it('onboarding: new accounts join the Agency through its ufl.edu domain instead of at registration',async()=>{
    const agency=(await operator.query("INSERT INTO app.organizations(slug,name) VALUES('agency-uf','The Agency at UF') RETURNING id")).rows[0].id as string
    const owner=(await operator.query("INSERT INTO app.users(cognito_issuer,cognito_subject,display_name) VALUES($1,$2,'Agency owner') RETURNING id",[issuer,randomUUID()])).rows[0].id as string
    await operator.query("INSERT INTO app.organization_memberships(organization_id,user_id,role,status) VALUES($1,$2,'owner','active')",[agency,owner])
    const migration=(await loadMigrations()).find(m=>m.name==='021_agency_domain_join.sql')!
    await operator.query(migration.sql);await operator.query(migration.sql)
    expect((await operator.query('SELECT organization_id,auto_join,created_by FROM app.organization_domains WHERE domain=$1',['ufl.edu'])).rows).toEqual([{organization_id:agency,auto_join:true,created_by:owner}])
    const student=await newcomer(`${randomUUID()}@ufl.edu`)
    expect(await repository.execute(student,{operation:'organizations',page:listPage})).toMatchObject({items:[]})
    expect((await directory({action:'overview',identity:student}) as OnboardingOverview).domainMatches).toEqual([{organizationId:agency,organizationName:'The Agency at UF',autoJoin:true}])
    expect(await directory({action:'join-domain',identity:student,organizationId:agency})).toEqual({organizationId:agency})
    expect(await repository.execute(student,{operation:'organizations',page:listPage})).toMatchObject({items:[expect.objectContaining({id:agency,role:'production'})]})
    const outsider=await newcomer(`${randomUUID()}@gmail.com`)
    expect((await directory({action:'overview',identity:outsider}) as OnboardingOverview).domainMatches).toEqual([])
    await operator.query("DELETE FROM app.organization_domains WHERE domain='ufl.edu'")
  })
  it('preserves non-onsite schedules on an invalid hold and accepts a selected timed hold',async()=>{
    const b=await command(member,await draft(),'submit')
    await operator.query("UPDATE app.production_briefs SET data=jsonb_set(data,'{productionTypes}',$2::jsonb) WHERE id=$1",[b.id,JSON.stringify(['Video Editing'])])
    const hold={id:randomUUID(),startsAt,endsAt}
    const act=(version:number,fields:object)=>production(owner,{resource:'actions',method:'POST',briefId:b.id,body:{version,requestId:randomUUID(),...fields}}) as Promise<ProductionBrief>
    const proposed=await act(b.version,{action:'propose_dates',softHolds:[hold]})
    const scheduled=await act(proposed.version,{action:'schedule',softHoldId:hold.id})
    expect(new Date(scheduled.shootStartsAt!).toISOString()).toBe(startsAt)
    expect(scheduled.shootAllDay).toBe(false)
    await expect(act(scheduled.version,{action:'schedule',softHoldId:randomUUID()})).rejects.toMatchObject({status:400})
    await expect(operator.query('UPDATE app.production_briefs SET shoot_ends_at=NULL WHERE id=$1',[b.id])).rejects.toMatchObject({code:'23514'})
    expect(await production(owner,{resource:'briefs',method:'GET',briefId:b.id})).toMatchObject({version:scheduled.version,shootStartsAt:scheduled.shootStartsAt})
  })
  it('attributes a cancellation, service change and deletion exactly once',async()=>{
    const item=await equipment(),r=await nearBooking(item,secondMember)
    for(let i=0;i<2;i++)await repository.execute(owner,{operation:'cancelReservation',organizationId,reservationId:r.id,version:r.version})
    await repository.execute(owner,{operation:'updateEquipment',organizationId,itemId:item.id,input:{status:'maintenance',version:1}})
    const history=await operator.query('SELECT actor_id,kind FROM app.equipment_events WHERE reservation_id=$1 OR equipment_id=$2 ORDER BY kind',[r.id,item.id])
    expect(history.rows).toEqual(['equipment_status_changed','reservation_cancelled'].map(kind=>({kind,actor_id:profiles.owner.id})))
    const b=await draft(owner)
    for(let i=0;i<2;i++)await production(owner,{resource:'briefs',method:'DELETE',briefId:b.id,body:{version:b.version}})
    expect((await operator.query("SELECT actor_id FROM app.production_brief_events WHERE brief_id=$1 AND kind='brief_deleted'",[b.id])).rows).toEqual([{actor_id:profiles.owner.id}])
  })
  it('planning: proposes multiple visible soft holds and confirms one separately from brief approval',async()=>{
    let b=await command(member,await draft(),'submit')
    const hold={id:randomUUID(),startsAt:new Date(Date.now()+2*86400000).toISOString(),endsAt:new Date(Date.now()+2*86400000+3600000).toISOString()},alternative={...hold,id:randomUUID(),startsAt:new Date(Date.now()+3*86400000).toISOString(),endsAt:new Date(Date.now()+3*86400000+3600000).toISOString()}
    b=await production(member,{resource:'actions',method:'POST',briefId:b.id,body:{action:'propose_dates',version:b.version,requestId:randomUUID(),softHolds:[hold,alternative]}}) as ProductionBrief
    expect((await production(secondMember,{resource:'briefs',method:'GET',briefId:b.id}) as ProductionBrief).softHolds).toEqual([hold,alternative])
    await expect(production(member,{resource:'actions',method:'POST',briefId:b.id,body:{action:'schedule',version:b.version,requestId:randomUUID(),softHoldId:hold.id}})).rejects.toMatchObject({status:403})
    b=await command(owner,b,'approve');expect(b.shootStartsAt).toBeNull()
    b=await production(owner,{resource:'actions',method:'POST',briefId:b.id,body:{action:'schedule',version:b.version,requestId:randomUUID(),softHoldId:alternative.id}}) as ProductionBrief
    expect(new Date(b.shootStartsAt!).toISOString()).toBe(alternative.startsAt)
    const another=await command(member,await draft(),'submit')
    expect(await production(owner,{resource:'actions',method:'POST',briefId:another.id,body:{action:'schedule',version:another.version,requestId:randomUUID(),shootStartsAt:hold.startsAt,shootEndsAt:hold.endsAt}})).toMatchObject({status:'submitted'})
    expect((await operator.query('SELECT * FROM app.production_assignments WHERE brief_id=$1',[b.id])).rows).toEqual([])
  })
  it('planning: fulfills requested positions and rejects duplicate, foreign and overlapping crew assignments',async()=>{
    const identity={issuer,subject:randomUUID(),email:null},person=await repository.execute(identity,{operation:'register',displayName:'Requested crew'}) as ApiUser
    await operator.query("INSERT INTO app.organization_memberships(organization_id,user_id,role,status) VALUES($1,$2,'production','active')",[organizationId,person.id])
    let b=await draft()
    const requested={id:randomUUID(),role:'Videographer',startsAt:new Date(Date.now()+4*86400000).toISOString(),endsAt:new Date(Date.now()+4*86400000+3600000).toISOString(),location:'Campus studio'}
    b=await production(member,{resource:'briefs',method:'PATCH',briefId:b.id,body:{data:{...b.data,crewRequests:[requested]},version:b.version,requestId:randomUUID()}}) as ProductionBrief
    b=await command(owner,await command(member,b,'submit'),'approve')
    b=await production(owner,{resource:'actions',method:'POST',briefId:b.id,body:{action:'schedule',version:b.version,requestId:randomUUID(),shootStartsAt:new Date(new Date(b.shootStartsAt!).getTime()+123).toISOString(),shootEndsAt:new Date(new Date(b.shootEndsAt!).getTime()+123).toISOString()}}) as ProductionBrief
    const assign=(brief:ProductionBrief,assignments:unknown[])=>production(owner,{resource:'crew',method:'POST',briefId:brief.id,body:{version:brief.version,requestId:randomUUID(),assignments}})
    await expect(assign(b,[{userId:person.id,role:'Photographer',crewRequestId:requested.id}])).rejects.toMatchObject({status:400})
    await expect(assign(b,[{userId:person.id,role:'Videographer',crewRequestId:randomUUID()}])).rejects.toMatchObject({status:400})
    b=await assign(b,[{userId:person.id,role:'Videographer',crewRequestId:requested.id}]) as ProductionBrief
    expect(b.crew).toEqual([expect.objectContaining({userId:person.id,crewRequestId:requested.id})])
    const sameStart=new Date(b.shootStartsAt!).toISOString(),sameEnd=new Date(b.shootEndsAt!).toISOString(),sameShift=b.data.crewRequests![0].startsAt
    b=await production(owner,{resource:'actions',method:'POST',briefId:b.id,body:{action:'schedule',version:b.version,requestId:randomUUID(),shootStartsAt:sameStart,shootEndsAt:sameEnd}}) as ProductionBrief
    expect(b.crew).toHaveLength(1);expect(b.data.crewRequests![0].startsAt).toBe(sameShift)
    let overlap=await draft();overlap=await production(member,{resource:'briefs',method:'PATCH',briefId:overlap.id,body:{data:{...overlap.data,crewRequests:[{...b.data.crewRequests![0],id:randomUUID()}]},version:overlap.version,requestId:randomUUID()}}) as ProductionBrief
    overlap=await command(owner,await command(member,overlap,'submit'),'approve')
    await expect(assign(overlap,[{userId:person.id,role:'Videographer',crewRequestId:overlap.data.crewRequests![0].id}])).rejects.toMatchObject({status:409})
    const oldRequest=b.data.crewRequests![0],movedStart=new Date(new Date(b.shootStartsAt!).getTime()+86400000).toISOString(),movedEnd=new Date(new Date(b.shootEndsAt!).getTime()+86400000).toISOString()
    b=await production(owner,{resource:'actions',method:'POST',briefId:b.id,body:{action:'schedule',version:b.version,requestId:randomUUID(),shootStartsAt:movedStart,shootEndsAt:movedEnd}}) as ProductionBrief
    expect(b.crew).toEqual([]);expect(b.data.crewRequests![0].startsAt).toBe(new Date(Date.parse(oldRequest.startsAt)+86400000).toISOString())
    expect(await assign(overlap,[{userId:person.id,role:'Videographer',crewRequestId:overlap.data.crewRequests![0].id}])).toMatchObject({id:overlap.id})
    expect((await alerts<ApiPage<AppAlert>>(identity)).items.some(a=>a.kind==='production_assignment'&&a.targetPath.endsWith(b.id)&&a.title==='Production schedule updated')).toBe(true)
    b=await assign(b,[{userId:person.id,role:'Videographer',crewRequestId:requested.id}]) as ProductionBrief
    b=await command(owner,b,'request_changes','Update the shoot location.');expect(b.crew).toEqual([])
    b=await command(owner,await command(member,b,'submit'),'approve');expect(b.crew).toEqual([])
  })
  it('planning: ideas are shared, versioned and selectable only by leadership',async()=>{
    const body={id:randomUUID(),title:'Student voices',pitch:'A series of short interviews about student work.',clientAccountId:null}
    const idea=await production(member,{resource:'ideas',method:'POST',body}) as import('../types/production').ProductionIdea
    expect(await production(member,{resource:'ideas',method:'POST',body})).toMatchObject({id:idea.id,version:1})
    await expect(production(member,{resource:'ideas',method:'PATCH',ideaId:idea.id,body:{...body,id:undefined,status:'selected',version:1}})).rejects.toMatchObject({status:400})
    const {id,...input}=body
    await expect(production(member,{resource:'ideas',method:'PATCH',ideaId:id,body:{...input,status:'selected',version:1}})).rejects.toMatchObject({status:403})
    expect(await production(owner,{resource:'ideas',method:'PATCH',ideaId:id,body:{...input,status:'selected',version:1}})).toMatchObject({status:'selected',version:2})
    await expect(production(owner,{resource:'ideas',method:'PATCH',ideaId:id,body:{...input,status:'archived',version:1}})).rejects.toMatchObject({status:409})
    expect((await production(outsider,{resource:'ideas',method:'GET',organizationId:otherOrganizationId}) as ApiPage<unknown>).items).toEqual([])
    await expect(production(outsider,{resource:'ideas',method:'PATCH',organizationId:otherOrganizationId,ideaId:id,body:{...input,status:'selected',version:2}})).rejects.toMatchObject({status:404})
  })
  it('planning: categorized private files persist and enforce creative asset formats',async()=>{
    let b=await draft();const id=randomUUID(),body={id,name:'creative.pdf',contentType:'application/pdf',size:100,category:'creative_brief'}
    await production(member,{resource:'attachments',method:'POST',briefId:b.id,body})
    await expect(production(member,{resource:'attachments',method:'POST',briefId:b.id,body:{...body,id:randomUUID(),category:'creative_assets'}})).rejects.toMatchObject({status:400})
    b=await production(member,{resource:'attachments',method:'POST',briefId:b.id,attachmentId:id,body:{}}) as ProductionBrief
    expect(b.attachments).toEqual([expect.objectContaining({category:'creative_brief',status:'ready'})])
    expect(await production(member,{resource:'attachments',method:'GET',briefId:b.id,attachmentId:id})).toMatchObject({expiresIn:60})
  })
  it('planning: client logos reference ready private photos in the same organization',async()=>{
    const c=await production(owner,{resource:'clients',method:'POST',body:{name:'Logo client'}}) as import('../types/production').ClientAccount
    const upload=await repository.execute(owner,{operation:'photoUpload',organizationId,input:{organizationId,contentType:'image/jpeg',size:400,requestId:randomUUID()}}) as {photoId:string}
    await expect(production(owner,{resource:'clients',method:'PATCH',clientId:c.id,body:{name:c.name,archived:false,version:c.version,logoPhotoId:upload.photoId}})).rejects.toMatchObject({status:400})
    await repository.execute(owner,{operation:'completePhoto',organizationId,photoId:upload.photoId})
    const updated=await production(owner,{resource:'clients',method:'PATCH',clientId:c.id,body:{name:c.name,archived:false,version:c.version,logoPhotoId:upload.photoId}}) as import('../types/production').ClientAccount
    expect(updated.logoPhotoId).toBe(upload.photoId)
    await expect(production(member,{resource:'clients',method:'PATCH',clientId:c.id,body:{name:c.name,archived:false,version:updated.version,logoPhotoId:null}})).rejects.toMatchObject({status:403})
    expect(await production(member,{resource:'clients',method:'GET',clientId:c.id})).toMatchObject({expiresIn:60})
    await expect(production(outsider,{resource:'clients',method:'GET',organizationId:otherOrganizationId,clientId:c.id})).rejects.toMatchObject({status:404})
    expect(await production(owner,{resource:'clients',method:'PATCH',clientId:c.id,body:{name:c.name,archived:false,version:updated.version,logoPhotoId:null}})).toMatchObject({logoPhotoId:null})
  })
  it('planning: overdue members are locked, admins bypass the personal lock and returns restore booking',async()=>{
    const late={issuer,subject:randomUUID(),email:null},profile=await repository.execute(late,{operation:'register',displayName:'Late borrower'}) as ApiUser
    await operator.query("INSERT INTO app.organization_memberships(organization_id,user_id,role,status) VALUES($1,$2,'production','active')",[organizationId,profile.id])
    const item=await equipment(),fresh=await equipment(),r=await nearBooking(item,late)
    const missed=await nearBooking(await equipment(),late)
    await operator.query("UPDATE app.reservations SET starts_at=now()-interval '3 hours',ends_at=now()-interval '2 hours' WHERE id=$1",[missed.id])
    const reschedule={...booking(await equipment()),version:missed.version}
    const out=await workflow(late,r.id,'checkout',{version:r.version,requestId:randomUUID(),location:onCampus,conditions:[{equipmentId:item.id,label:item.equipmentCode,condition:'good'}]})
    await operator.query("UPDATE app.reservations SET starts_at=now()-interval '2 hours',ends_at=now()-interval '1 hour' WHERE id=$1",[r.id])
    await expect(nearBooking(fresh,late)).rejects.toMatchObject({status:409})
    await expect(workflow(late,missed.id,'{reservationId}',reschedule,'PATCH')).rejects.toMatchObject({status:409,message:expect.stringContaining('overdue')})
    const adminItem=await equipment(),adminOld=await nearBooking(adminItem,owner)
    const adminOut=await workflow(owner,adminOld.id,'checkout',{version:adminOld.version,requestId:randomUUID(),location:onCampus,conditions:[{equipmentId:adminItem.id,label:adminItem.equipmentCode,condition:'good'}]})
    await operator.query("UPDATE app.reservations SET starts_at=now()-interval '2 hours',ends_at=now()-interval '1 hour' WHERE id=$1",[adminOld.id])
    expect(await nearBooking(fresh,owner)).toMatchObject({status:'confirmed'})
    await workflow(late,r.id,'return',{version:out.version,requestId:randomUUID(),location:onCampus,conditions:[{equipmentId:item.id,label:item.equipmentCode,condition:'good'}]})
    await expect(workflow(late,missed.id,'{reservationId}',reschedule,'PATCH')).resolves.toMatchObject({equipmentIds:reschedule.equipmentIds})
    await workflow(owner,adminOld.id,'return',{version:adminOut.version,requestId:randomUUID(),location:onCampus,conditions:[{equipmentId:adminItem.id,label:adminItem.equipmentCode,condition:'good'}]})
    expect(await nearBooking(await equipment(),late)).toMatchObject({status:'confirmed'})
    const listed=async(open:boolean)=>((await repository.execute(owner,{operation:'reservations',organizationId,page:{limit:100,after:null},open}) as ApiPage<ApiReservation>).items.map(row=>row.id))
    expect(await listed(false)).toContain(adminOld.id)
    expect(await listed(true)).not.toContain(adminOld.id)
  })
  it('planning: readiness flags reach submitters and admins, retain denial reasons and hide member activity',async()=>{
    let b=await command(member,await draft(),'submit');const hold={id:randomUUID(),startsAt:new Date(Date.now()+86400000).toISOString(),endsAt:new Date(Date.now()+90000000).toISOString()}
    b=await production(member,{resource:'actions',method:'POST',briefId:b.id,body:{action:'propose_dates',version:b.version,requestId:randomUUID(),softHolds:[hold]}}) as ProductionBrief
    await sweepAlerts()
    for(const identity of [member,owner])expect((await alerts<ApiPage<AppAlert>>(identity)).items.some(a=>a.kind==='production_readiness'&&a.targetPath.endsWith(b.id))).toBe(true)
    const denied=await command(owner,b,'deny','Please provide location permission before resubmitting.')
    const own=await production(member,{resource:'briefs',method:'GET',briefId:b.id}) as ProductionBrief
    expect(own.events).toEqual([expect.objectContaining({kind:'denied',comment:'Please provide location permission before resubmitting.',snapshot:null})])
    const queued = await operator.query(`SELECT o.payload,e.comment FROM app.production_outbox o
      JOIN app.production_brief_events e ON e.id=o.event_id WHERE o.brief_id=$1 AND o.recipient_id=$2`,[denied.id,profiles.member.id])
    expect(queued.rows).toEqual([{payload:expect.objectContaining({decision:'denied'}),comment:'Please provide location permission before resubmitting.'}])
    expect(queued.rows[0].payload).not.toHaveProperty('comment')
  })

  it('LOGIC-002: concurrent promotion and retirement preserve an active owner', async () => {
    const org = randomUUID()
    const outgoing = {issuer, subject:randomUUID(), email:''}
    const incoming = {issuer, subject:randomUUID(), email:''}
    const outgoingProfile = await repository.execute(outgoing,{operation:'register',displayName:'Outgoing owner'}) as ApiUser
    const incomingProfile = await repository.execute(incoming,{operation:'register',displayName:'Incoming owner'}) as ApiUser
    await operator.query('INSERT INTO app.organizations (id,slug,name) VALUES ($1,$2,$3)',[org,org,'Owner transition'])
    await operator.query("INSERT INTO app.organization_memberships (organization_id,user_id,role,status) VALUES ($1,$2,'owner','active'),($1,$3,'production','active')",[org,outgoingProfile.id,incomingProfile.id])
    const transition = new pg.Client({connectionString})
    const deletion = new pg.Client({connectionString})
    const lock = `organization-admin:${org}`
    await Promise.all([transition.connect(),deletion.connect()])
    let retiring: Promise<unknown> | undefined
    try {
      const {rows:[{pid}]} = await deletion.query('SELECT pg_backend_pid() AS pid')
      await Promise.all([transition.query('SET ROLE "studiostack_dev_app"'),deletion.query('SET ROLE "studiostack_dev_app"')])
      await transition.query('SELECT pg_advisory_lock(hashtextextended($1,0))',[lock])
      retiring = directoryTask(deletion,{action:'delete-account',identity:incoming})
      for (let attempt = 0; ; attempt++) {
        const {rows:[{blocked}]} = await operator.query('SELECT cardinality(pg_blocking_pids($1)) > 0 AS blocked',[pid])
        if (blocked) break
        if (attempt === 100) throw new Error('Account retirement did not reach the organization lock')
        await new Promise(resolve => setTimeout(resolve,10))
      }
      await transition.query("UPDATE app.organization_memberships SET role='owner',version=version+1 WHERE organization_id=$1 AND user_id=$2",[org,incomingProfile.id])
      expect(await directoryTask(transition,{action:'delete-account',identity:outgoing})).toEqual({deleted:true})
      await transition.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',[lock])
      expect(await retiring).toMatchObject({statusCode:409})
      const active = await operator.query("SELECT user_id FROM app.organization_memberships WHERE organization_id=$1 AND role='owner' AND status='active'",[org])
      expect(active.rows).toEqual([{user_id:incomingProfile.id}])
    } finally {
      await transition.end()
      await retiring?.catch(() => undefined)
      await deletion.end()
    }
  })
  it('LOGIC-003: revoked recipients are skipped before claim and after leasing', async () => {
    const org = '00000000-0000-4000-8000-000000000061'
    const first = {issuer,subject:randomUUID(),email:null}
    const second = {issuer,subject:randomUUID(),email:null}
    const one = await repository.execute(first,{operation:'register',displayName:'Executive one'}) as ApiUser
    const two = await repository.execute(second,{operation:'register',displayName:'Executive two'}) as ApiUser
    const ownerId = profiles.owner.id
    await operator.query("INSERT INTO app.organizations (id,slug,name) VALUES ($1,'decision-authorization','Decision authorization')",[org])
    await operator.query("INSERT INTO app.organization_memberships (organization_id,user_id,role,status) VALUES ($1,$2,'owner','active'),($1,$3,'production','active'),($1,$4,'production','active')",[org,ownerId,one.id,two.id])
    await operator.query('INSERT INTO app.production_settings (organization_id,executive_ids) VALUES ($1,$2)',[org,[one.id,two.id]])
    const draftData = (await draft()).data
    const brief = await production(owner,{organizationId:org,resource:'briefs',method:'POST',body:{data:draftData,requestId:randomUUID()}}) as ProductionBrief
    const submitted = await production(owner,{organizationId:org,resource:'actions',method:'POST',briefId:brief.id,body:{action:'submit',version:brief.version,requestId:randomUUID()}}) as ProductionBrief
    await production(owner,{organizationId:org,resource:'actions',method:'POST',briefId:brief.id,body:{action:'approve',version:submitted.version,requestId:randomUUID()}})
    await operator.query('UPDATE app.production_settings SET executive_ids=ARRAY[$2]::uuid[] WHERE organization_id=$1',[org,two.id])
    const worker = new pg.Client({connectionString})
    await worker.connect()
    try {
      await worker.query('SET ROLE "studiostack_dev_app"')
      const claim = await outboxTask(worker,{action:'claim'})
      const testJobs = claim.jobs!.filter(job => job.organizationId===org)
      expect(testJobs.map(job=>job.recipientSubject)).toEqual(expect.arrayContaining([owner.subject,second.subject]))
      expect(testJobs).toHaveLength(2)
      expect(testJobs[0]).not.toHaveProperty('payload')
      await operator.query("UPDATE app.organization_memberships SET status='suspended' WHERE organization_id=$1 AND user_id=$2",[org,two.id])
      const recipients: string[] = []
      await deliverNotifications({
        store: input => input.action==='claim' ? Promise.resolve({jobs:testJobs}) : outboxTask(worker,input),
        resolveRecipient: async job => job.recipientSubject,
        send: async (_, recipient) => { recipients.push(recipient) },
      })
      expect(recipients).toEqual([owner.subject])
      const rows = (await operator.query('SELECT recipient_id,status FROM app.production_outbox WHERE brief_id=$1',[brief.id])).rows
      expect(rows).toEqual(expect.arrayContaining([{recipient_id:one.id,status:'skipped'},{recipient_id:two.id,status:'skipped'},{recipient_id:ownerId,status:'sent'}]))
    } finally { await worker.end() }
  })

  it('LOGIC-010: damage resolution preserves retirement and requires repair before restoring service', async () => {
    const retired = await equipment()
    await operator.query("UPDATE app.inventory SET status='retired' WHERE id=$1",[retired.id])
    const record = await issue(retired,'high')
    await report(owner,{method:'PATCH',reportId:record.id,body:{version:record.version,status:'resolved',resolution:'Repaired',restoreService:true,condition:'good',requestId:randomUUID()}})
    expect((await operator.query('SELECT status FROM app.inventory WHERE id=$1',[retired.id])).rows[0].status).toBe('retired')
    const damaged = await equipment()
    await operator.query("UPDATE app.inventory SET status='maintenance',condition='damaged' WHERE id=$1",[damaged.id])
    await expect(repository.execute(owner,{operation:'updateEquipment',organizationId,itemId:damaged.id,input:{status:'available',version:1}})).rejects.toMatchObject({status:409})
  })
  it('rechecks pickup time after the inventory row lock is released',async()=>{
    const item=await equipment()
    const start=Date.now()+600
    const input={...booking(item),startsAt:new Date(start).toISOString(),endsAt:new Date(start+60000).toISOString()}
    await operator.query('BEGIN')
    let blocked=false,committed=false
    try{
      await operator.query('SELECT id FROM app.inventory WHERE id=$1 FOR UPDATE',[item.id])
      const result=repository.execute(owner,{operation:'createReservation',organizationId,input})
      const rejection=expect(result).rejects.toMatchObject({status:400})
      while(Date.now() < start && !blocked) {
        blocked=(await operator.query('SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid()=ANY(pg_blocking_pids(pid))')).rows.length>0
        if(!blocked)await new Promise(resolve=>setTimeout(resolve,10))
      }
      await new Promise(resolve=>setTimeout(resolve,Math.max(0,start-Date.now()+30)))
      await operator.query('COMMIT')
      committed=true
      await rejection
      expect(blocked).toBe(true)
      expect((await operator.query('SELECT id FROM app.reservations WHERE request_id=$1',[input.requestId])).rows).toEqual([])
    }finally{
      if(!committed)await operator.query('ROLLBACK')
    }
  })
  it('replays a completed handoff after the return without reopening it',async()=>{
    const item=await equipment(),r=await nearBooking(item,owner)
    const body={version:r.version,requestId:randomUUID(),location:onCampus,conditions:[{equipmentId:item.id,label:item.equipmentCode,condition:'good'}]}
    const out=await workflow(owner,r.id,'checkout',body)
    await workflow(owner,r.id,'return',{...body,version:out.version,requestId:randomUUID()})
    expect(await workflow(owner,r.id,'checkout',body)).toEqual(JSON.parse(JSON.stringify(out)))
    expect((await operator.query('SELECT fulfillment_status FROM app.reservations WHERE id=$1',[r.id])).rows[0].fulfillment_status).toBe('returned')
  })
  it.each(['booking first','pickup first','concurrent'])('protects the entire early pickup interval (%s)',async order=>{
    const item=await equipment(),later=await nearBooking(item,secondMember)
    const earlier=()=>repository.execute(owner,{operation:'createReservation',organizationId,input:{
      ...booking(item),startsAt:new Date(Date.now()+60000).toISOString(),endsAt:new Date(later.startsAt).toISOString()
    }})
    const pickup=()=>workflow(secondMember,later.id,'checkout',{version:later.version,requestId:randomUUID(),location:onCampus,conditions:[{equipmentId:item.id,label:item.equipmentCode,condition:'good'}]})
    if(order==='booking first'){await earlier();await expect(pickup()).rejects.toMatchObject({status:409})}
    if(order==='pickup first'){await pickup();await expect(earlier()).rejects.toMatchObject({status:409})}
    if(order==='concurrent'){
      const results=await Promise.allSettled([earlier(),pickup()])
      expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1)
      expect(results.find(r=>r.status==='rejected')?.reason).toMatchObject({status:409})
    }
  })
  it('enforces occupancy on direct writes and releases cancelled windows',async()=>{
    const item=await equipment(),other=await equipment()
    const first=await nearBooking(item,owner),second=await nearBooking(other,owner)
    const insert=()=>operator.query('INSERT INTO app.reservation_items(organization_id,reservation_id,equipment_id) VALUES($1,$2,$3)',[organizationId,second.id,item.id])
    await expect(insert()).rejects.toMatchObject({code:'23P01'})
    await repository.execute(owner,{operation:'cancelReservation',organizationId,reservationId:first.id,version:first.version})
    await insert()
    await expect(operator.query("UPDATE app.reservations SET status='confirmed' WHERE id=$1",[first.id])).rejects.toMatchObject({code:'23P01'})
  })
  it('LOGIC-011: adjacent booking cannot check out during the current borrower’s slot', async () => {
    const item = await equipment()
    const later = await nearBooking(item,secondMember)
    const start = new Date(Date.now()+1000).toISOString()
    await repository.execute(owner,{operation:'createReservation',organizationId,input:{...booking(item),startsAt:start,endsAt:new Date(later.startsAt).toISOString()}})
    await operator.query("UPDATE app.reservations SET starts_at=now()-interval '1 minute' WHERE organization_id=$1 AND id<>$2 AND id IN (SELECT reservation_id FROM app.reservation_items WHERE equipment_id=$3)",[organizationId,later.id,item.id])
    await expect(workflow(secondMember,later.id,'checkout',{version:later.version,requestId:randomUUID(),location:onCampus,conditions:[{equipmentId:item.id,label:item.equipmentCode,condition:'good'}]})).rejects.toMatchObject({status:409})
  })
  it('LOGIC-012: a stale inventory edit cannot overwrite a newer revision', async () => {
    const item = await equipment()
    await repository.execute(owner,{operation:'updateEquipment',organizationId,itemId:item.id,input:{version:1,name:'New name'}})
    await expect(repository.execute(owner,{operation:'updateEquipment',organizationId,itemId:item.id,input:{version:1,name:'Old revision'}})).rejects.toMatchObject({status:409})
    expect((await operator.query('SELECT name FROM app.inventory WHERE id=$1',[item.id])).rows[0].name).toBe('New name')
  })
  it('LOGIC-013: an author can discard an administrator’s abandoned pending upload', async () => {
    const brief = await draft()
    const id = randomUUID()
    const body={id,name:'Reference.pdf',contentType:'application/pdf',size:120}
    await expect(production(owner,{resource:'attachments',method:'POST',briefId:brief.id,body})).rejects.toMatchObject({status:403})
    await production(member,{resource:'attachments',method:'POST',briefId:brief.id,body})
    // Simulate a pending upload from before the author-only rule.
    await operator.query('UPDATE app.production_attachments SET uploaded_by=$2 WHERE id=$1',[id,profiles[owner.subject].id])
    await expect(production(owner,{resource:'attachments',method:'DELETE',briefId:brief.id,attachmentId:id})).rejects.toMatchObject({status:403})
    await expect(production(member,{resource:'attachments',method:'POST',briefId:brief.id,attachmentId:id,body:{}})).rejects.toMatchObject({status:403})
    await expect(production(member,{resource:'attachments',method:'DELETE',briefId:brief.id,attachmentId:id})).resolves.toEqual({id})
    const updated = await production(member,{resource:'briefs',method:'GET',briefId:brief.id}) as ProductionBrief
    await expect(command(member,updated,'submit')).resolves.toMatchObject({status:'submitted'})
  })
  it('LOGIC-014: maximum-size multiline returns fit the activity event and keep history notes', async () => {
    const items = await Promise.all(Array.from({length:50},() => equipment()))
    const start = new Date(Date.now()+60_000).toISOString()
    const r = await repository.execute(owner,{operation:'createReservation',organizationId,input:{name:'Large return',startsAt:start,endsAt:new Date(Date.parse(start)+3600000).toISOString(),equipmentIds:items.map(i=>i.id),requestId:randomUUID()}}) as EquipmentReservation
    const checkedOut = await workflow(owner,r.id,'checkout',{version:r.version,requestId:randomUUID(),location:onCampus,conditions:items.map(i=>({equipmentId:i.id,label:i.equipmentCode,condition:'good'}))})
    const notes = 'a'.repeat(790)+'\n'.repeat(209)+'a'
    const payload = {version:checkedOut.version,requestId:randomUUID(),location:onCampus,conditions:items.map(i=>({equipmentId:i.id,label:i.equipmentCode,condition:'damaged',notes}))}
    expect(Buffer.byteLength(JSON.stringify(payload))).toBeLessThanOrEqual(384*1024)
    await expect(workflow(owner,r.id,'return',payload)).resolves.toMatchObject({fulfillmentStatus:'returned'})
    // 50 damaged items add 50 report events, so the default page of 50 can miss 'returned' (ids sort randomly).
    const history = await workflow<ApiPage<{kind:string;details:{conditions?:{notes:string}[]}}>>(owner,r.id,'activity',undefined,'GET',{limit:'100'})
    expect(history.items.find(event=>event.kind==='returned')?.details.conditions).toEqual(items.map(()=>expect.objectContaining({notes})))
  })
  it('LOGIC-006 and LOGIC-007: a pending provider deletion blocks profile reuse and prunes former Production roles', async () => {
    const identity={issuer,subject:randomUUID(),email:`${randomUUID()}@example.org`}
    const user=await repository.execute(identity,{operation:'register',displayName:'Retiring reviewer'}) as ApiUser
    const org=randomUUID()
    await operator.query('INSERT INTO app.organizations (id,slug,name) VALUES ($1,$2,$3)',[org,org,'Retirement workspace'])
    await operator.query("INSERT INTO app.organization_memberships (organization_id,user_id,role,status) VALUES ($1,$2,'owner','active'),($1,$3,'production','active')",[org,profiles.owner.id,user.id])
    await operator.query("INSERT INTO app.production_settings (organization_id,reviewer_ids,executive_ids) VALUES ($1,ARRAY[$2]::uuid[],ARRAY[$2]::uuid[])",[org,user.id])
    await directory({action:'delete-account',identity:{...identity,email:''}})
    const result=await Promise.allSettled([
      operator.query('SELECT reviewer_ids,executive_ids FROM app.production_settings WHERE organization_id=$1',[org]),
      repository.execute(identity,{operation:'register',displayName:'Changed after retirement'}),
    ])
    expect(result).toEqual([
      expect.objectContaining({status:'fulfilled',value:expect.objectContaining({rows:[{reviewer_ids:[],executive_ids:[]}]})}),
      expect.objectContaining({status:'rejected',reason:expect.objectContaining({status:403})}),
    ])
    expect(await directory({action:'list',identity})).toMatchObject({statusCode:403})
    const worker=new pg.Client({connectionString})
    try {
      await worker.connect()
      await worker.query('SET ROLE "studiostack_dev_app"')
      const claimed=await deletionTask(worker,{action:'claim'})
      const job='jobs'in claimed?claimed.jobs.find(job=>job.subject===identity.subject):undefined
      expect(job).toMatchObject({issuer,subject:identity.subject})
      expect(await deletionTask(worker,{action:'complete',issuer,subject:identity.subject})).toEqual({completed:true})
      expect(await deletionTask(worker,{action:'complete',issuer,subject:identity.subject})).toEqual({completed:true})
      const receipt=(await operator.query('SELECT deletion_completed_at,deletion_username FROM app.users WHERE id=$1',[user.id])).rows[0]
      expect(receipt).toEqual({deletion_completed_at:expect.any(Date),deletion_username:null})
    } finally { await worker.end() }
  })
  it('LOGIC-005: a committed applicant withdrawal wins over a pending administrator decision', async () => {
    const applicant={issuer,subject:randomUUID(),email:null}
    const user=await repository.execute(applicant,{operation:'register',displayName:'Applicant'}) as ApiUser
    const request=(await operator.query('INSERT INTO app.organization_access_requests (organization_id,user_id) VALUES ($1,$2) RETURNING id',[organizationId,user.id])).rows[0]
    const withdrawal=new pg.Client({connectionString}),decision=new pg.Client({connectionString})
    await Promise.all([withdrawal.connect(),decision.connect()])
    let deciding:Promise<unknown>|undefined
    try {
      const {rows:[{pid}]}=await decision.query('SELECT pg_backend_pid() AS pid')
      for(const client of [withdrawal,decision]){
        await client.query('SET ROLE "studiostack_dev_app"')
        await client.query('BEGIN')
        await client.query("SELECT set_config('app.organization_id',$1,true)",[organizationId])
      }
      await withdrawal.query("UPDATE app.organization_access_requests SET status='withdrawn',version=version+1 WHERE id=$1",[request.id])
      deciding=dispatchAccounts(decision,{operation:'accounts',organizationId,resource:'access-requests',method:'POST',accessRequestId:request.id,action:'approve',page:listPage,body:{version:1,requestId:randomUUID()}},{organizationId,user:{id:profiles.owner.id},membership:{role:'owner'}})
        .then(async value=>{await decision.query('COMMIT');return value},async error=>{await decision.query('ROLLBACK');return {status:error.status}})
      for(let attempt=0;;attempt++){
        if((await operator.query('SELECT cardinality(pg_blocking_pids($1))>0 AS blocked',[pid])).rows[0].blocked)break
        if(attempt===100)throw new Error('Decision did not wait for the withdrawal')
        await new Promise(resolve=>setTimeout(resolve,10))
      }
      await withdrawal.query('COMMIT')
      expect(await deciding).toEqual({status:409})
      expect((await operator.query('SELECT status FROM app.organization_access_requests WHERE id=$1',[request.id])).rows[0].status).toBe('withdrawn')
      expect((await operator.query('SELECT id FROM app.users WHERE id=$1 AND EXISTS (SELECT 1 FROM app.organization_memberships WHERE organization_id=$2 AND user_id=$1)',[user.id,organizationId])).rows).toEqual([])
    } finally {
      await withdrawal.end()
      await deciding?.catch(()=>undefined)
      await decision.end()
    }
  })
  it('LOGIC-012: cancellation and deletion reject stale revisions and replay a completed command', async () => {
    const item=await equipment(),reservation=await nearBooking(item,owner)
    const next=await workflow(owner,reservation.id,'{reservationId}',{name:'Updated reservation',startsAt:new Date(reservation.startsAt).toISOString(),endsAt:new Date(reservation.endsAt).toISOString(),equipmentIds:[item.id],version:reservation.version,requestId:randomUUID()},'PATCH')
    const cancel=(version:number)=>repository.execute(owner,{operation:'cancelReservation',organizationId,reservationId:reservation.id,version})
    await expect(cancel(reservation.version)).rejects.toMatchObject({status:409})
    await expect(cancel(next.version)).resolves.toMatchObject({status:'cancelled'})
    await expect(cancel(next.version)).resolves.toMatchObject({status:'cancelled',version:next.version+1})

    const brief=await draft()
    const edited=await production(member,{resource:'briefs',method:'PATCH',briefId:brief.id,body:{version:brief.version,data:{...brief.data,projectName:'Updated brief'},requestId:randomUUID()}}) as ProductionBrief
    const remove=(version:number)=>production(member,{resource:'briefs',method:'DELETE',briefId:brief.id,body:{version}})
    await expect(remove(brief.version)).rejects.toMatchObject({status:409})
    await expect(remove(edited.version)).resolves.toEqual({id:brief.id})
    await expect(remove(edited.version)).resolves.toEqual({id:brief.id})
  })
  it('LOGIC-018: finalization intent survives a failed commit and retains an expired upload for recovery',async()=>{
    const input={organizationId,contentType:'image/jpeg' as const,size:500,requestId:randomUUID()}
    const upload=await repository.execute(owner,{operation:'photoUpload',organizationId,input}) as {photoId:string}
    await operator.query(`CREATE FUNCTION app.fixture_fail_photo_commit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Fixture simulates a commit failure after the private object write'; END $$;
      CREATE CONSTRAINT TRIGGER fixture_fail_photo_commit AFTER UPDATE ON app.photo_uploads
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.status='ready') EXECUTE FUNCTION app.fixture_fail_photo_commit()`)
    const request={operation:'completePhoto' as const,organizationId,photoId:upload.photoId}
    try {
      await expect(repository.execute(owner,request)).rejects.toThrow('Fixture simulates a commit failure')
    } finally {
      await operator.query('DROP TRIGGER fixture_fail_photo_commit ON app.photo_uploads; DROP FUNCTION app.fixture_fail_photo_commit()')
    }
    await operator.query("UPDATE app.photo_uploads SET expires_at=now()-interval '8 days' WHERE id=$1",[upload.photoId])
    await retentionTask(operator,{})
    expect((await operator.query('SELECT status,finalization_started_at FROM app.photo_uploads WHERE id=$1',[upload.photoId])).rows).toEqual([
      {status:'pending',finalization_started_at:expect.any(Date)}
    ])
    await expect(repository.execute(owner,request)).resolves.toMatchObject({photoId:upload.photoId,width:80})
  })
  it('LOGIC-019: replayed attachment discard keeps the original revision and event',async()=>{
    const b=await draft(),id=randomUUID()
    await production(member,{resource:'attachments',method:'POST',briefId:b.id,body:{id,name:'Reference.pdf',contentType:'application/pdf',size:120}})
    const discard=()=>production(member,{resource:'attachments',method:'DELETE',briefId:b.id,attachmentId:id})
    await discard();await discard()
    const stored=(await operator.query('SELECT version FROM app.production_briefs WHERE id=$1',[b.id])).rows[0]
    expect(stored.version).toBe(b.version+1)
    expect((await operator.query("SELECT id FROM app.production_brief_events WHERE brief_id=$1 AND kind='attachment_removed'",[b.id])).rows).toHaveLength(1)
  })
  it('LOGIC-021: a projected window uses the same 31-day cap at confirmation',async()=>{
    let b=await draft()
    const now=Date.now(), day=(offset:number)=>new Date(now+offset*86400000).toISOString().slice(0,10)
    const data={...b.data,deliveryDate:day(75),fields:{...b.data.fields,proposedStart:day(4),proposedEnd:day(48)}}
    b=await production(member,{resource:'briefs',method:'PATCH',briefId:b.id,body:{data,version:b.version,requestId:randomUUID()}}) as ProductionBrief
    b=await command(member,b,'submit')
    await expect(command(owner,b,'approve')).rejects.toMatchObject({status:400})
  })
  it('LOGIC-022: archived client history survives idea edits and creation replay',async()=>{
    const c=await production(owner,{resource:'clients',method:'POST',body:{name:'Historical idea client'}}) as {id:string;name:string;version:number}
    const input={id:randomUUID(),title:'Pitch',pitch:'Make a short film',clientAccountId:c.id}
    await production(member,{resource:'ideas',method:'POST',body:input})
    await production(owner,{resource:'clients',method:'PATCH',clientId:c.id,body:{name:c.name,deleted:true,version:c.version}})
    await expect(production(member,{resource:'ideas',method:'POST',body:input})).resolves.toMatchObject({id:input.id})
    await expect(production(member,{resource:'ideas',method:'PATCH',ideaId:input.id,body:{title:'Revised pitch',pitch:input.pitch,clientAccountId:c.id,status:'pitched',version:1}})).resolves.toMatchObject({title:'Revised pitch',clientAccountId:c.id})
  })
  it('LOGIC-023: feedback only updates the corresponding delivery attempt',async()=>{
    const row=await repository.execute(member,{operation:'bugReport',organizationId,kind:'bug',title:'Attempt fixture',description:'Delivery test.',pagePath:'/reports/',requestId:randomUUID()}) as {id:string}
    const job=(await bugReportQueue({action:'claim'})).jobs!.find(candidate=>candidate.id===row.id)!
    await bugReportQueue({action:'begin',organizationId,id:row.id,leaseToken:job.leaseToken})
    const evidence={action:'record' as const,kind:'bounce' as const,deliveryId:row.id,hashes:[emailHash('old-attempt@example.org')],attemptId:randomUUID()}
    await feedback({...evidence,id:randomUUID()})
    await bugReportQueue({action:'ack',organizationId,id:row.id,leaseToken:job.leaseToken,outcome:'sent'})
    await feedback({...evidence,id:randomUUID()})
    expect((await operator.query('SELECT email_status FROM app.bug_reports WHERE id=$1',[row.id])).rows[0].email_status).toBe('sent')
    await feedback({...evidence,id:randomUUID(),attemptId:job.leaseToken})
    expect((await operator.query('SELECT email_status FROM app.bug_reports WHERE id=$1',[row.id])).rows[0].email_status).toBe('suppressed')
  })
  it('LOGIC-024: a revoked invitation cannot begin a provider send',async()=>{
    const i=await invitation(),leaseToken=randomUUID()
    await operator.query("UPDATE app.organization_invitations SET delivery_status='sending',lease_token=$2,lease_until=now()+interval '5 minutes' WHERE id=$1",[i.id,leaseToken])
    await account(owner,{resource:'invitations',method:'POST',invitationId:i.id,action:'revoke',body:{version:i.version,requestId:randomUUID()}})
    const worker=new pg.Client({connectionString})
    try {
      await worker.connect();await worker.query('SET ROLE "studiostack_dev_app"')
      expect(await invitationQueueTask(worker,{action:'begin',organizationId,id:i.id,leaseToken})).toEqual({updated:false})
    } finally { await worker.end() }
  })
  it('LOGIC-027: retention clears expired workspace-search attempts only',async()=>{
    const id=profiles.outsider.id
    const {rows:[expired,recent]}=await operator.query("INSERT INTO app.organization_search_attempts(user_id,attempted_at) VALUES($1,now()-interval '8 days'),($1,now()) RETURNING id",[id])
    const worker=new pg.Client({connectionString})
    try {
      await worker.connect();await worker.query('SET ROLE "studiostack_dev_app"')
      await retentionTask(worker,{})
      expect((await operator.query('SELECT id FROM app.organization_search_attempts WHERE id=ANY($1::uuid[])',[[expired.id,recent.id]])).rows).toEqual([recent])
    } finally { await worker.end() }
  })
  it('LOGIC-028: reading an alert page never creates overdue alerts',async()=>{
    const item=await equipment(),r=await nearBooking(item,owner)
    await workflow(owner,r.id,'checkout',{version:r.version,requestId:randomUUID(),location:onCampus,conditions:[{equipmentId:item.id,label:item.equipmentCode,condition:'good'}]})
    await operator.query("UPDATE app.reservations SET starts_at=now()-interval '2 hours',ends_at=now()-interval '1 hour' WHERE id=$1",[r.id])
    await alerts(owner)
    expect((await operator.query('SELECT id FROM app.user_alerts WHERE target_path=$1',['/check-in-out/?reservation='+r.id])).rows).toEqual([])
    expect((await sweepAlerts()).created).toBeGreaterThan(0)
    expect((await alerts<ApiPage<AppAlert>>(owner)).items.some(a=>a.targetPath.endsWith(r.id))).toBe(true)
    expect(await sweepAlerts()).toEqual({created:0})
  })
  it('LOGIC-029: status-only client authority leaves the client name protected',async()=>{
    const {rows:[c]}=await operator.query("INSERT INTO app.client_accounts(organization_id,name,created_by) VALUES($1,'Original title',$2) RETURNING id,version",[organizationId,profiles.member.id])
    await expect(production(member,{resource:'clients',method:'PATCH',clientId:c.id,body:{name:'Updated title',deleted:true,version:c.version}})).rejects.toMatchObject({status:403})
    await expect(production(member,{resource:'clients',method:'PATCH',clientId:c.id,body:{name:'Original title',deleted:true,version:c.version}})).resolves.toMatchObject({name:'Original title',deletedAt:expect.any(Date)})
  })

})
