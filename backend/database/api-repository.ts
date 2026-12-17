import { receipts } from '../database/receipts'
import {isServiceable} from '../../src/equipment/reservationPolicy'
import {dispatchAlerts} from '../alerts/repository'
import type {AlertRequest} from '../alerts/routes'
import {dispatchReports} from '../equipment/reports'
import type {ReportRequest} from '../equipment/report-routes'
import {dispatchEquipment, requireBookingEligibility} from '../equipment/repository'
import type {EquipmentRequest} from '../equipment/routes'
import {outstandingItem,reservationColumns} from '../equipment/columns'
import { dispatchProduction, type ProductionRequest } from '../production/repository'
import {dispatchAccounts} from '../accounts/repository'
import type {AccountRequest} from '../accounts/routes'
import type { BriefStorage } from '../production/storage'
import { randomUUID } from 'node:crypto'
import type { QueryResultRow } from 'pg'
import type { createDatabase, DatabaseClient } from './client'
import { ApiError, constraintError } from './api-validation'
import type { ApiOrganization, CreateEquipment, UpdateEquipment, CreateReservation, CreatePhotoUpload, FeedbackKind } from '../../src/types/database-api'
import type { PendingPhoto, PhotoStorage, StoredPhoto } from './photo-storage'
import { checkInAreaColumn, isAdmin, pageOf as page, requestHash } from './repository-utils'

export interface Identity { issuer: string; subject: string; email: string | null }
export type Page = { limit: number; after: string | null }
export type ApiRequest =
  | AlertRequest
  | ReportRequest
  | EquipmentRequest
  | AccountRequest
  | ProductionRequest
  | { operation: 'me' }
  | { operation: 'register'; displayName: string | null }
  | { operation: 'completeOnboarding' }
  | { operation: 'organizations'; page: Page }
  | { operation: 'members' | 'inventory'; organizationId: string; page: Page }
  | { operation: 'reservations'; organizationId: string; page: Page; open?: boolean }
  | { operation:'bugReports';organizationId:string;page:Page;kind:FeedbackKind }
  | { operation:'bugReport';organizationId:string;kind:FeedbackKind;title:string;description:string;pagePath:string;requestId:string }
  | { operation: 'createEquipment'; organizationId: string; input: CreateEquipment }
  | { operation: 'deleteEquipment'; organizationId: string; itemId: string; version: number }
  | { operation: 'updateEquipment'; organizationId: string; itemId: string; input: UpdateEquipment }
  | { operation: 'createReservation'; organizationId: string; input: CreateReservation }
  | { operation: 'reservation'; organizationId: string; reservationId: string }
  | { operation: 'cancelReservation'; organizationId: string; reservationId: string; version:number }
  | { operation: 'photoUpload'; organizationId: string; input: CreatePhotoUpload }
  | { operation: 'completePhoto'; organizationId: string; photoId: string }
  | { operation: 'downloadPhoto'; organizationId: string; itemId: string }
type User = QueryResultRow & { id: string; email: string | null; displayName: string | null; onboardedAt: string | null }
type Membership = QueryResultRow & Pick<ApiOrganization, 'role'>
type ReservationRow = QueryResultRow & { id: string; userId: string; status: string; requestHash?: string }
const userColumns = 'id, email, display_name AS "displayName", onboarded_at AS "onboardedAt"'
const equipmentColumns = 'id, equipment_code AS "equipmentCode", kit_components AS "kitComponents", name, category, color_tag AS "colorTag", status, created_at AS "createdAt", photo_id AS "photoId", condition, version, EXISTS(SELECT 1 FROM app.equipment_checkouts ec WHERE ec.organization_id=inventory.organization_id AND ec.equipment_id=inventory.id AND ec.returned_at IS NULL) AS "checkedOut"'


function admin(membership: Membership) {
  if (!isAdmin(membership.role)) throw new ApiError(403, 'Organization administrator required')
}

export function createApiRepository(database: Pick<ReturnType<typeof createDatabase>, 'withClient'>, now = Date.now, storage?: PhotoStorage, briefStorage?: BriefStorage) {
  async function checkAttachment(client: DatabaseClient, organizationId: string, photoId?: string | null) {
    if (!photoId) return
    const ready = await client.query('SELECT id FROM app.photo_uploads WHERE organization_id = $1 AND id = $2 AND status = $3 FOR UPDATE', [organizationId, photoId, 'ready'])
    const evidence=await client.query('SELECT 1 FROM app.equipment_checkouts WHERE organization_id=$1 AND return_photo_id=$2',[organizationId,photoId])
    if(evidence.rows.length)throw new ApiError(409,'Return evidence cannot be used as a catalog photo')
    if (!ready.rows.length) throw new ApiError(409, 'Complete a photo in this organization before attaching it')
  }
  // `photoStep` splits completePhoto so S3 finalization never runs with a transaction (and row lock) open.
  async function dispatch(client: DatabaseClient, identity: Identity, request: ApiRequest, photoStep?: 'intent' | StoredPhoto): Promise<unknown> {
    if (request.operation === 'register') {
      // Email is attached only by the verified directory claim, which keeps it unique per account.
      const result = await client.query<User>(`INSERT INTO app.users (cognito_issuer, cognito_subject, display_name) VALUES ($1, $2, $3)
        ON CONFLICT (cognito_issuer, cognito_subject) DO UPDATE SET
        display_name = COALESCE(EXCLUDED.display_name, app.users.display_name)
        WHERE app.users.deletion_requested_at IS NULL RETURNING ${userColumns}`,
      [identity.issuer, identity.subject, request.displayName])
      if(!result.rows.length)throw new ApiError(403,'This account has been retired')
      return result.rows[0]
    }
    const users = await client.query<User & {deletionRequestedAt?:Date}>(`SELECT ${userColumns}, deletion_requested_at AS "deletionRequestedAt" FROM app.users WHERE cognito_issuer = $1 AND cognito_subject = $2`, [identity.issuer, identity.subject])
    const record=users.rows[0]
    if(!record)throw new ApiError(404,'User profile not registered; POST /me first')
    const {deletionRequestedAt,...user}=record
    if(deletionRequestedAt)throw new ApiError(403,'This account has been retired')
    if (request.operation === 'me') return user
    if (request.operation === 'completeOnboarding') {
      const active = await client.query("SELECT 1 FROM app.organization_memberships WHERE user_id = $1 AND status = 'active' LIMIT 1", [user.id])
      if (!active.rows.length) throw new ApiError(409, 'Join an organization first')
      return (await client.query<User>(`UPDATE app.users SET onboarded_at = COALESCE(onboarded_at, now()) WHERE id = $1 RETURNING ${userColumns}`, [user.id])).rows[0]
    }
    if (request.operation === 'organizations') {
      const result = await client.query<QueryResultRow & { id: string; logoKey: string | null }>(`SELECT o.id, o.slug, o.name, m.role, o.logo_key AS "logoKey", ${checkInAreaColumn()} AS "checkInArea" FROM app.organizations o
        JOIN app.organization_memberships m ON m.organization_id = o.id WHERE m.user_id = $1 AND m.status = 'active'
        AND ($2::uuid IS NULL OR o.id > $2::uuid) ORDER BY o.id LIMIT $3`, [user.id, request.page.after, request.page.limit + 1])
      // Logos are private photos; members get an hour-long link the browser may cache.
      const rows = await Promise.all(result.rows.map(async ({ logoKey, ...organization }) => ({ ...organization,
        logoUrl: logoKey && storage ? (await storage.signDownload(logoKey, { expiresIn: 3600, cacheable: true })).url : null })))
      return page(rows, request.page.limit)
    }

    // Never authorize from an email, demo isAdmin flag, Cognito group, or request body.
    const organizationId = request.organizationId
    const memberships = await client.query<Membership>(`SELECT m.role FROM app.organization_memberships m
      WHERE m.organization_id = $1 AND m.user_id = $2 AND m.status = 'active'`, [organizationId, user.id])
    const membership = memberships.rows[0]
    if (!membership) throw new ApiError(403, 'Active organization membership required')
    await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId])
    const canReadOrganizationBookings = async () => isAdmin(membership.role) ||
      (await client.query('SELECT 1 FROM app.production_settings WHERE organization_id=$1 AND $2::uuid=ANY(reviewer_ids)',[organizationId,user.id])).rows.length > 0

    if (request.operation === 'production') return dispatchProduction(client, request, { organizationId, user, membership }, briefStorage, storage)
    if(request.operation==='alerts')return dispatchAlerts(client,request,{organizationId,user})
    if(request.operation==='reports')return dispatchReports(client,request,{organizationId,user,membership})
    if (request.operation === 'equipment')return dispatchEquipment(client,request,{organizationId,user,membership},now,storage)
    if (request.operation === 'accounts') return dispatchAccounts(client, request, { organizationId, user, membership })
    switch (request.operation) {
      case 'bugReports': {
        const result=await client.query<QueryResultRow & {id:string}>(`SELECT id,title,description,page_path AS "pagePath",created_at AS "createdAt" FROM app.bug_reports WHERE organization_id=$1 AND reported_by=$2 AND kind=$5 AND ($3::uuid IS NULL OR id>$3) ORDER BY id LIMIT $4`,[organizationId,user.id,request.page.after,request.page.limit+1,request.kind])
        return page(result.rows,request.page.limit)
      }
      case 'bugReport': {
        const fingerprint=requestHash({...(request.kind==='feature'?{kind:request.kind}:{}),title:request.title,description:request.description,pagePath:request.pagePath})
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`bug-report:${organizationId}:${user.id}:${request.requestId}`])
        const previous=(await client.query('SELECT id,request_hash FROM app.bug_reports WHERE organization_id=$1 AND reported_by=$2 AND request_id=$3',[organizationId,user.id,request.requestId])).rows[0]
        if(previous){if(previous.request_hash!==fingerprint)throw new ApiError(409,'Request ID already used');return {id:previous.id}}
        return (await client.query('INSERT INTO app.bug_reports(organization_id,reported_by,request_id,request_hash,title,description,page_path,kind) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',[organizationId,user.id,request.requestId,fingerprint,request.title,request.description,request.pagePath,request.kind])).rows[0]
      }
      case 'members': {
        admin(membership)
        const result = await client.query<QueryResultRow & { id: string }>(`SELECT u.id, u.email, u.display_name AS "displayName", m.role, m.status
          FROM app.organization_memberships m JOIN app.users u ON u.id = m.user_id WHERE m.organization_id = $1
          AND ($2::uuid IS NULL OR u.id > $2::uuid) ORDER BY u.id LIMIT $3`, [organizationId, request.page.after, request.page.limit + 1])
        return page(result.rows, request.page.limit)
      }
      case 'inventory': {
        const result = await client.query<QueryResultRow & { id: string }>(`SELECT ${equipmentColumns} FROM app.inventory WHERE organization_id = $1 AND ($2::uuid IS NULL OR id > $2::uuid) ORDER BY id LIMIT $3`, [organizationId, request.page.after, request.page.limit + 1])
        return page(result.rows, request.page.limit)
      }
      case 'createEquipment': {
        admin(membership)
        const { equipmentCode, name, category, photoId, colorTag } = request.input
        await checkAttachment(client, organizationId, photoId)
        return (await client.query(`INSERT INTO app.inventory (organization_id, equipment_code, name, category, photo_id, color_tag,kit_components) VALUES ($1, $2, $3, $4, $5, $6,$7) RETURNING ${equipmentColumns}`, [organizationId, equipmentCode, name, category, photoId ?? null, colorTag ?? null,request.input.kitComponents??[]])).rows[0]
      }
      case 'deleteEquipment': {
        admin(membership)
        const { rows } = await client.query('SELECT app.delete_unused_equipment($1, $2) AS result', [request.itemId, request.version])
        switch (rows[0].result) {
          case 'deleted': return { id: request.itemId }
          case 'missing': throw new ApiError(404, 'Equipment not found')
          case 'stale': throw new ApiError(409, 'Equipment changed. Refresh before deleting')
          default: throw new ApiError(409, 'This item has history. Archive it instead to keep its records.')
        }
      }
      case 'updateEquipment': {
        admin(membership)
        const locked = await client.query<{version:number;condition:string;status:string}>('SELECT id,version,condition,status FROM app.inventory WHERE organization_id = $1 AND id = $2 FOR UPDATE', [organizationId, request.itemId])
        if (!locked.rows.length) throw new ApiError(404, 'Equipment not found')
        if(locked.rows[0].version!==request.input.version)throw new ApiError(409,'Equipment changed. Refresh before saving')
        if(request.input.kitComponents!==undefined){
          const open=await client.query('SELECT 1 FROM app.equipment_checkouts WHERE organization_id=$1 AND equipment_id=$2 AND returned_at IS NULL',[organizationId,request.itemId])
          if(open.rows.length)throw new ApiError(409,'Return the kit before changing its contents')
        }
        if (request.input.status && request.input.status !== 'available') {
          const booked = await client.query(`SELECT 1 FROM app.reservation_items i JOIN app.reservations r ON r.organization_id = i.organization_id AND r.id = i.reservation_id
            WHERE i.organization_id = $1 AND i.equipment_id = $2 AND ${outstandingItem} AND r.status = 'confirmed' AND r.fulfillment_status<>'returned' AND (r.ends_at > now() OR r.fulfillment_status='checked_out') LIMIT 1`, [organizationId, request.itemId])
          if (booked.rows.length) throw new ApiError(409, 'Cancel active or future reservations before taking equipment out of service')
        }
        if(request.input.status==='available'){
          if(locked.rows[0].condition==='damaged')throw new ApiError(409,'Record a repaired condition before restoring service')
          const reports=await client.query("SELECT 1 FROM app.equipment_reports WHERE organization_id=$1 AND equipment_id=$2 AND severity='high' AND status<>'resolved' LIMIT 1",[organizationId,request.itemId])
          if(reports.rows.length)throw new ApiError(409,'Resolve high-severity reports before restoring service')
        }
        await checkAttachment(client, organizationId, request.input.photoId)
        const updated = (await client.query(`UPDATE app.inventory SET kit_components=COALESCE($10::text[],kit_components), name = COALESCE($3, name), category = COALESCE($4, category), status = COALESCE($5, status), version=version+1, photo_id = CASE WHEN $6::boolean THEN $7::uuid ELSE photo_id END, color_tag=CASE WHEN $8::boolean THEN $9::text ELSE color_tag END
          WHERE organization_id = $1 AND id = $2 RETURNING ${equipmentColumns}`, [organizationId, request.itemId, request.input.name ?? null, request.input.category ?? null, request.input.status ?? null, request.input.photoId !== undefined, request.input.photoId ?? null, request.input.colorTag !== undefined, request.input.colorTag ?? null,request.input.kitComponents??null])).rows[0]
        if (request.input.status && request.input.status !== locked.rows[0].status) {
          const details = { from: locked.rows[0].status, to: request.input.status, version: updated.version }
          await client.query(`INSERT INTO app.equipment_events
            (organization_id,actor_id,equipment_id,kind,details,request_id,request_hash)
            VALUES ($1,$2,$3,'equipment_status_changed',$4,$5,$6)`,
            [organizationId,user.id,request.itemId,details,randomUUID(),requestHash(details)])
        }
        return updated
      }
      case 'reservations': {
        const readOrganization = await canReadOrganizationBookings()
        const result = await client.query<QueryResultRow & { id: string }>(`SELECT ${reservationColumns} FROM app.reservations r WHERE r.organization_id = $1
          AND ($2::uuid IS NULL OR r.id > $2::uuid) AND ($4::boolean OR r.user_id = $5) AND (($4::boolean AND NOT $6::boolean) OR (r.status='confirmed' AND r.fulfillment_status<>'returned' AND (r.ends_at>now() OR r.fulfillment_status='checked_out'))) ORDER BY r.id LIMIT $3`,
        [organizationId, request.page.after, request.page.limit + 1, readOrganization, user.id, request.open === true])
        return page(result.rows.map(row=>({...row,readOnly:!isAdmin(membership.role)&&row.userId!==user.id})), request.page.limit)
      }
      case 'reservation':
      case 'cancelReservation': {
        const result = await client.query<ReservationRow>(`SELECT ${reservationColumns} FROM app.reservations r WHERE r.organization_id = $1 AND r.id = $2 FOR UPDATE OF r`, [organizationId, request.reservationId])
        const reservation = result.rows[0]
        if (!reservation) throw new ApiError(404, 'Reservation not found')
        const readOnly=!isAdmin(membership.role)&&reservation.userId!==user.id
        if(readOnly&&(request.operation!=='reservation'||!await canReadOrganizationBookings()))throw new ApiError(404,'Reservation not found')
        if (request.operation === 'reservation') {
          if(!await canReadOrganizationBookings()&&(reservation.status==='cancelled'||reservation.fulfillmentStatus==='returned'||Date.parse(reservation.endsAt)<=now()&&reservation.fulfillmentStatus!=='checked_out'))throw new ApiError(404,'Reservation history is restricted to leadership')
          return {...reservation,readOnly}
        }
        if(reservation.fulfillmentStatus&&reservation.fulfillmentStatus!=='reserved')throw new ApiError(409,'Return checked-out equipment before closing a reservation')
        if(reservation.status==='cancelled'&&reservation.version===request.version+1)return reservation
        if(reservation.version!==request.version||reservation.status==='cancelled')throw new ApiError(409,'Reservation changed. Refresh before cancelling')
        // Idempotent cancellation preserves the record/history; no hard deletion.
        const cancelled = { ...reservation, ...(await client.query('UPDATE app.reservations SET status = $3,version=version+1 WHERE organization_id = $1 AND id = $2 RETURNING status,version', [organizationId, request.reservationId, 'cancelled'])).rows[0] }
        const details = { from: reservation.status, to: cancelled.status, version: cancelled.version }
        await client.query(`INSERT INTO app.equipment_events
          (organization_id,actor_id,reservation_id,kind,details,request_id,request_hash)
          VALUES ($1,$2,$3,'reservation_cancelled',$4,$5,$6)`,
          [organizationId,user.id,request.reservationId,details,randomUUID(),requestHash(details)])
        return cancelled
      }
      case 'createReservation': {
        const receipt = receipts(client,organizationId,user.id,'reservation:create')
        const input = request.input
        const fingerprint = requestHash({clientAccountId:input.clientAccountId, name: input.name, startsAt: input.startsAt, endsAt: input.endsAt, equipmentIds: input.equipmentIds })
        // Serialize retries by caller+org+request ID, then lock equipment in ID order.
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`${organizationId}:${user.id}:${input.requestId}`])
        const previous = await client.query<ReservationRow>(`SELECT ${reservationColumns}, r.request_hash AS "requestHash" FROM app.reservations r WHERE r.organization_id = $1 AND r.user_id = $2 AND r.request_id = $3`, [organizationId, user.id, input.requestId])
        if (previous.rows.length) {
          const { requestHash, ...reservation } = previous.rows[0]
          if (requestHash !== fingerprint) throw new ApiError(409, 'Request ID was already used with different reservation details')
          return receipt.replay(input.requestId,()=>reservation)
        }
        const items = await client.query<{ id: string; status: string; condition: string }>('SELECT id, status, condition FROM app.inventory WHERE organization_id = $1 AND id = ANY($2::uuid[]) ORDER BY id FOR UPDATE', [organizationId, input.equipmentIds])
        if (items.rows.length !== input.equipmentIds.length || items.rows.some(item => !isServiceable(item))) throw new ApiError(409, 'Equipment is missing or out of service')
        const checkedAt = now()
        await requireBookingEligibility(client, organizationId, user.id, membership.role, checkedAt)
        const policy=(await client.query('SELECT reservation_days AS days FROM app.organizations WHERE id=$1',[organizationId])).rows[0]
        if(!policy||Date.parse(input.endsAt)-Date.parse(input.startsAt)>policy.days*86400000)throw new ApiError(400,'Reservation exceeds the organization maximum length')
        if (Date.parse(input.startsAt) < checkedAt) throw new ApiError(400, 'Reservations must start in the future')
        const conflicts = await client.query(`SELECT 1 FROM app.reservation_items i JOIN app.reservations r ON r.organization_id = i.organization_id AND r.id = i.reservation_id
          WHERE i.organization_id = $1 AND i.equipment_id = ANY($2::uuid[]) AND ${outstandingItem} AND r.status = 'confirmed' AND r.fulfillment_status<>'returned' AND ((least(r.starts_at,r.checked_out_at) < $4::timestamptz AND r.ends_at > $3::timestamptz) OR (r.fulfillment_status='checked_out' AND r.ends_at<$5)) LIMIT 1`, [organizationId, input.equipmentIds, input.startsAt, input.endsAt, new Date(checkedAt)])
        if (conflicts.rows.length) throw new ApiError(409, 'Equipment is already reserved for this time')
        if(input.clientAccountId){const c=await client.query('SELECT id FROM app.client_accounts WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL FOR SHARE',[organizationId,input.clientAccountId]);if(!c.rows.length)throw new ApiError(400,'Choose an active client account in this organization')}
        const inserted = await client.query<{ id: string }>('INSERT INTO app.reservations (organization_id, user_id, name, starts_at, ends_at, request_id, request_hash,client_account_id) VALUES ($1, $2, $3, $4, $5, $6, $7,$8) RETURNING id', [organizationId, user.id, input.name, input.startsAt, input.endsAt, input.requestId, fingerprint,input.clientAccountId??null])
        const id = inserted.rows[0].id
        await client.query('INSERT INTO app.reservation_items (organization_id, reservation_id, equipment_id) SELECT $1, $2, unnest($3::uuid[])', [organizationId, id, input.equipmentIds])
        return receipt.save(input.requestId,(await client.query(`SELECT ${reservationColumns} FROM app.reservations r WHERE r.organization_id = $1 AND r.id = $2`, [organizationId, id])).rows[0])
      }
      case 'photoUpload': {
        admin(membership)
        if (!storage) throw new Error('Private photo storage is not configured')
        const input = request.input
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`photo:${organizationId}:${user.id}:${input.requestId}`])
        const previous = await client.query('SELECT id, staging_key AS "stagingKey", content_type AS "contentType", input_size AS "inputSize", status, expires_at AS "expiresAt" FROM app.photo_uploads WHERE organization_id = $1 AND uploaded_by = $2 AND request_id = $3', [organizationId, user.id, input.requestId])
        let photo: PendingPhoto
        if (previous.rows.length) {
          const row = previous.rows[0]
          if (row.inputSize !== input.size || row.contentType !== input.contentType) throw new ApiError(409, 'Photo request ID was used for different content')
          if (row.status !== 'pending' || Date.parse(String(row.expiresAt)) <= now()) throw new ApiError(409, 'Start a new upload with a new request ID')
          photo = { id: row.id, organizationId, stagingKey: row.stagingKey, contentType: row.contentType, inputSize: row.inputSize }
        } else {
          const id = randomUUID(), stagingKey = `staging/${organizationId}/${id}.${input.contentType === 'image/jpeg' ? 'jpg' : 'webp'}`
          await client.query('INSERT INTO app.photo_uploads (id, organization_id, uploaded_by, request_id, content_type, input_size, staging_key) VALUES ($1, $2, $3, $4, $5, $6, $7)', [id, organizationId, user.id, input.requestId, input.contentType, input.size, stagingKey])
          photo = { id, organizationId, stagingKey, contentType: input.contentType, inputSize: input.size }
        }
        return { photoId: photo.id, ...await storage.signUpload(photo) }
      }
      case 'completePhoto': {
        admin(membership)
        if (!storage) throw new Error('Private photo storage is not configured')
        const result = await client.query('SELECT id, uploaded_by AS "uploadedBy", staging_key AS "stagingKey", content_type AS "contentType", input_size AS "inputSize", status, width, height, stored_size AS size, expires_at AS "expiresAt", finalization_started_at AS "finalizationStartedAt" FROM app.photo_uploads WHERE organization_id = $1 AND id = $2 FOR UPDATE', [organizationId, request.photoId])
        const photo = result.rows[0]
        if (!photo || photo.uploadedBy !== user.id) throw new ApiError(404, 'Photo upload not found')
        if (photo.status === 'ready') return { ready: { photoId: photo.id, width: photo.width, height: photo.height, size: photo.size } }
        if (photoStep && photoStep !== 'intent') {
          // A concurrent completion may have won; it stored the same sanitized object.
          await client.query('UPDATE app.photo_uploads SET status = $3, object_key = $4, width = $5, height = $6, stored_size = $7, sha256 = $8 WHERE organization_id = $1 AND id = $2 AND status = $9', [organizationId, photo.id, 'ready', photoStep.key, photoStep.width, photoStep.height, photoStep.size, photoStep.sha256, 'pending'])
          return { ready: { photoId: photo.id, width: photoStep.width, height: photoStep.height, size: photoStep.size } }
        }
        const expired=Date.parse(String(photo.expiresAt))<=now()
        if(expired&&!photo.finalizationStartedAt)throw new ApiError(409,'Photo upload expired; start a new upload')
        if(!photo.finalizationStartedAt)await client.query('UPDATE app.photo_uploads SET finalization_started_at=now() WHERE organization_id=$1 AND id=$2',[organizationId,photo.id])
        const pending: PendingPhoto = { id: photo.id, organizationId, stagingKey: photo.stagingKey, contentType: photo.contentType, inputSize: photo.inputSize }
        return { pending, expired }
      }
      case 'downloadPhoto': {
        if (!storage) throw new Error('Private photo storage is not configured')
        const result = await client.query('SELECT p.id, p.object_key AS "objectKey" FROM app.inventory i JOIN app.photo_uploads p ON p.organization_id = i.organization_id AND p.id = i.photo_id WHERE i.organization_id = $1 AND i.id = $2 AND p.status = $3', [organizationId, request.itemId, 'ready'])
        if (!result.rows.length) throw new ApiError(404, 'Attached photo not found')
        return { photoId: result.rows[0].id, ...await storage.signDownload(result.rows[0].objectKey) }
      }
    }
  }
  async function execute(identity: Identity, request: ApiRequest, photoStep?: 'intent' | StoredPhoto): Promise<unknown> {
      // Return deliberate HTTP failures outside withClient's driver-error redaction.
      // Roll back *before* returning an expected failure, including SQL conflicts.
      const outcome = await database.withClient(async client => {
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
        try {
          const value = await dispatch(client, identity, request, photoStep)
          await client.query('COMMIT')
          return { value, error: null }
        } catch (error) {
          await client.query('ROLLBACK').catch(() => undefined)
          if (error instanceof ApiError) return { value: null, error }
          const constraint = constraintError(error)
          if (constraint) return { value: null, error: constraint }
          throw error // The shared driver converts this to a generic unavailable error.
        }
      })
      if (outcome.error) throw outcome.error
      return outcome.value
  }
  return {
    async execute(identity:Identity,request:ApiRequest){
      if(request.operation==='completePhoto'){
        const intent=await execute(identity,request,'intent') as {ready:unknown}|{pending:PendingPhoto;expired:boolean}
        if('ready' in intent)return intent.ready
        const stored=await storage!.finalize(intent.pending,{recoverOnly:intent.expired})
        return (await execute(identity,request,stored) as {ready:unknown}).ready
      }
      return execute(identity,request)
    },
  }
}
