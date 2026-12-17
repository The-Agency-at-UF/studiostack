import {isApplicationPagePath} from '../bug-reports/page-path'
import {reservationList} from '../equipment/validation'
import {alertRoutes,alertRequest} from '../alerts/routes'
import {reportRoutes,reportRequest} from '../equipment/report-routes'
import {equipmentRoutes,equipmentRequest} from '../equipment/routes'
import { productionRoutes, productionRequest } from '../production/routes'
import {accountRoutes,accountRequest,joinMethodRoutes} from '../accounts/routes'
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from 'aws-lambda'
import type { createApiRepository, ApiRequest, Identity } from './api-repository'
import { ApiError, jsonResponse, createEquipment, updateEquipment, createReservation, createPhotoUpload, pagination, uuid, object, text, feedbackKind, expectedVersion } from './api-validation'
import { DatabaseUnavailableError } from './client'
import { emailPattern, userPoolPattern } from '../../src/types/patterns'

export const databaseApiRoutes = [
  'GET /me', 'POST /me', 'GET /organizations',
  'GET /organizations/{organizationId}/members',
  'GET /organizations/{organizationId}/groups', 'POST /organizations/{organizationId}/groups',
  'GET /organizations/{organizationId}/inventory', 'POST /organizations/{organizationId}/inventory',
  'PATCH /organizations/{organizationId}/inventory/{itemId}',
  'GET /organizations/{organizationId}/reservations', 'POST /organizations/{organizationId}/reservations',
  'GET /organizations/{organizationId}/reservations/{reservationId}',
  'POST /organizations/{organizationId}/reservations/{reservationId}/cancel',
] as const
/** Routes removed with Teams. They keep their place in the route lists only so infra reserves their slots and later route resource IDs stay stable. */
export const retiredRoutes = new Set<string>([
  'GET /organizations/{organizationId}/groups', 'POST /organizations/{organizationId}/groups',
  'GET /organizations/{organizationId}/administration/teams', 'POST /organizations/{organizationId}/administration/teams', 'PATCH /organizations/{organizationId}/administration/teams/{teamId}',
])
/** Deployed after every earlier route so existing API Gateway route IDs stay stable. */
export const equipmentDeletionRoutes = ['POST /organizations/{organizationId}/inventory/{itemId}/delete'] as const
export const onboardingRoutes = ['POST /me/onboarding'] as const
export const bugReportRoutes = ['POST /organizations/{organizationId}/bug-reports','GET /organizations/{organizationId}/bug-reports'] as const
export const privatePhotoRoutes = ['POST /photos/uploads', 'POST /organizations/{organizationId}/photos/{photoId}/complete', 'GET /organizations/{organizationId}/inventory/{itemId}/photo'] as const
export const databaseApiScope = 'aws.cognito.signin.user.admin'
export interface ApiConfiguration { apiId: string; issuer: string; clientId: string }
export function apiConfiguration(env: Record<string, string | undefined> = process.env): ApiConfiguration {
  const environment = env.STUDIOSTACK_ENV
  const expectedApi = environment === 'dev' ? 'vugf6fpl4k' : environment === 'prod' ? 'ixzikwz8n5' : undefined
  if (!expectedApi || env.DATABASE_API_ID !== expectedApi) throw new Error('Database API environment mismatch')
  if (!userPoolPattern.test(env.COGNITO_USER_POOL_ID ?? '') || !/^[a-z0-9]{1,128}$/.test(env.COGNITO_APP_CLIENT_ID ?? '')) {
    throw new Error('Cognito user pool and app client must be explicitly configured')
  }
  return { apiId: expectedApi, issuer: `https://cognito-idp.us-east-2.amazonaws.com/${env.COGNITO_USER_POOL_ID}`, clientId: env.COGNITO_APP_CLIENT_ID! }
}
export function trustedIdentity(event: APIGatewayProxyEventV2WithJWTAuthorizer, config: ApiConfiguration, now: number): Identity {
  const claims = event.requestContext?.authorizer?.jwt?.claims
  if (event.version !== '2.0' || event.requestContext?.apiId !== config.apiId || !claims || claims.iss !== config.issuer || claims.client_id !== config.clientId ||
      claims.token_use !== 'access' || typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 256 ||
      !Number.isFinite(Number(claims.exp)) || Number(claims.exp) <= now / 1000 ||
      typeof claims.scope !== 'string' || !claims.scope.split(' ').includes(databaseApiScope)) {
    throw new ApiError(401, 'A valid access token is required')
  }
  // Standard Cognito access tokens normally do not include email; keep it null.
  const email = claims.email_verified === 'true' && typeof claims.email === 'string' && claims.email.length <= 254 && emailPattern.test(claims.email) ? claims.email : null
  return { issuer: config.issuer, subject: claims.sub, email }
}
function json(event: APIGatewayProxyEventV2WithJWTAuthorizer): unknown {
  // Up to 50 labels and multiline condition notes in one atomic handoff.
  const limit = equipmentRoutes.includes(event.routeKey) && /\/(checkout|return)$/.test(event.routeKey) ? 384 * 1024 : 65_536
  const maxLength = event.isBase64Encoded ? 4 * Math.ceil(limit / 3) : limit
  if (typeof event.body !== 'string' || event.body.length > maxLength) throw new ApiError(400, 'Request body is too large or missing')
  const body = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body
  if (Buffer.byteLength(body) > limit) throw new ApiError(400, 'Request body is too large')
  try { return JSON.parse(body) } catch { throw new ApiError(400, 'Invalid JSON') }
}
function request(event: APIGatewayProxyEventV2WithJWTAuthorizer): ApiRequest {
  if (![...equipmentDeletionRoutes, ...databaseApiRoutes, ...privatePhotoRoutes, ...bugReportRoutes, ...productionRoutes, ...accountRoutes, ...joinMethodRoutes, ...equipmentRoutes, ...reportRoutes, ...alertRoutes, ...onboardingRoutes].some(route => route === event.routeKey) || retiredRoutes.has(event.routeKey) || event.requestContext.http.method !== event.routeKey.split(' ')[0]) throw new ApiError(404, 'Route not found')
  if(alertRoutes.includes(event.routeKey))return alertRequest(event,()=>json(event))
  if(reportRoutes.includes(event.routeKey))return reportRequest(event,()=>json(event))
  if(equipmentRoutes.includes(event.routeKey))return equipmentRequest(event,()=>json(event))
  if (accountRoutes.includes(event.routeKey)||joinMethodRoutes.includes(event.routeKey)) return accountRequest(event, () => json(event))
  if (productionRoutes.includes(event.routeKey)) return productionRequest(event, () => json(event))
  const params = event.queryStringParameters ?? {}
  if (event.routeKey === 'POST /photos/uploads') {
    object(params, [])
    const input = createPhotoUpload(json(event))
    return { operation: 'photoUpload', organizationId: input.organizationId, input }
  }
  if (event.routeKey === 'GET /me') {
    object(params, [])
    return { operation: 'me' }
  }
  if (event.routeKey === 'POST /me') {
    object(params, [])
    const body = object(json(event), ['displayName'])
    return { operation: 'register', displayName: body.displayName === undefined ? null : text(body.displayName, 120) }
  }
  if (event.routeKey === 'POST /me/onboarding') {
    object(params, [])
    object(json(event), [])
    return { operation: 'completeOnboarding' }
  }
  if (event.routeKey === 'GET /organizations') return { operation: 'organizations', page: pagination(params) }
  const organizationId = uuid(event.pathParameters?.organizationId)
  if (event.routeKey === 'GET /organizations/{organizationId}/bug-reports') { const {kind,...rest}=params; return {operation:'bugReports',organizationId,kind:feedbackKind(kind),page:pagination(rest)} }
  if (event.routeKey === 'GET /organizations/{organizationId}/members') return { operation: 'members', organizationId, page: pagination(params) }
  if (event.routeKey === 'GET /organizations/{organizationId}/inventory') return { operation: 'inventory', organizationId, page: pagination(params) }
  if (event.routeKey === 'GET /organizations/{organizationId}/reservations') return { operation: 'reservations', organizationId, ...reservationList(params) }
  object(params, [])
  switch (event.routeKey) {
    case 'POST /organizations/{organizationId}/bug-reports': { const body=object(json(event),['kind','title','description','pagePath','requestId']); if(typeof body.description!=='string'||!body.description.trim()||body.description.trim().length>4000||[...body.description].some(c=>{const n=c.charCodeAt(0);return n===127||n<32&&![9,10,13].includes(n)}))throw new ApiError(400,'Invalid report description');const pagePath=text(body.pagePath,255);if(!isApplicationPagePath(pagePath))throw new ApiError(400,'Invalid page path');return {operation:'bugReport',organizationId,kind:feedbackKind(body.kind),title:text(body.title,160),description:body.description.trim(),pagePath,requestId:uuid(body.requestId)} }
    case 'POST /organizations/{organizationId}/inventory': return { operation: 'createEquipment', organizationId, input: createEquipment(json(event)) }
    case 'POST /organizations/{organizationId}/inventory/{itemId}/delete': {
      const body = object(json(event), ['version'])
      return { operation: 'deleteEquipment', organizationId, itemId: uuid(event.pathParameters?.itemId), version: expectedVersion(body.version) }
    }
    case 'PATCH /organizations/{organizationId}/inventory/{itemId}': return { operation: 'updateEquipment', organizationId, itemId: uuid(event.pathParameters?.itemId), input: updateEquipment(json(event)) }
    case 'POST /organizations/{organizationId}/reservations': return { operation: 'createReservation', organizationId, input: createReservation(json(event)) }
    case 'GET /organizations/{organizationId}/reservations/{reservationId}': return { operation: 'reservation', organizationId, reservationId: uuid(event.pathParameters?.reservationId) }
    case 'POST /organizations/{organizationId}/reservations/{reservationId}/cancel': {
      const body = object(json(event), ['version'])
      return { operation: 'cancelReservation', organizationId, reservationId: uuid(event.pathParameters?.reservationId), version: expectedVersion(body.version) }
    }
    case 'POST /organizations/{organizationId}/photos/{photoId}/complete':
      object(json(event), [])
      return { operation: 'completePhoto', organizationId, photoId: uuid(event.pathParameters?.photoId) }
    case 'GET /organizations/{organizationId}/inventory/{itemId}/photo': return { operation: 'downloadPhoto', organizationId, itemId: uuid(event.pathParameters?.itemId) }
    default: throw new ApiError(404, 'Route not found')
  }
}
export function createDatabaseApiHandler(repository: Pick<ReturnType<typeof createApiRepository>, 'execute'>, config: ApiConfiguration, now = Date.now) {
  return async (event: APIGatewayProxyEventV2WithJWTAuthorizer): Promise<APIGatewayProxyStructuredResultV2> => {
    try {
      const identity = trustedIdentity(event, config, now())
      const parsed = request(event)
      const value = await repository.execute(identity, parsed)
      if(parsed.operation==='reports'&&parsed.method!=='GET'||parsed.operation==='equipment'&&parsed.method!=='GET'||parsed.operation==='updateEquipment')console.log(JSON.stringify({type:'app-alert-queued'}))
      if(parsed.operation==='bugReport')console.log(JSON.stringify({type:'bug-report-queued'}))
      if(parsed.operation==='accounts'&&parsed.resource==='invitations'&&parsed.method==='POST'&&(!parsed.invitationId||parsed.action==='retry'))console.log(JSON.stringify({type:'account-invitation-queued'}))
      if (parsed.operation === 'production' && (
        (parsed.resource === 'actions' && ['approve','request_changes','deny','withdraw','schedule'].includes(String((parsed.body as {action?:string})?.action))) ||
        (parsed.resource === 'deliveries' && parsed.method === 'POST' && parsed.deliveryId)
      )) {
        // Emitted only after the transaction commits. CloudWatch delivers this
        // small wake-up signal to the outside-VPC sender; no customer data logged.
        console.log(JSON.stringify({type:'production-decision-queued'}))
      }
      return jsonResponse(200, value)
    } catch (error) {
      if (error instanceof ApiError) return jsonResponse(error.status, { error: error.message })
      // Never return raw SQL, credentials, AWS details, or customer data in errors.
      if (error instanceof DatabaseUnavailableError && error.diagnosticStage === 'connection') {
        return jsonResponse(503, { error: 'Database connection is initializing; please retry shortly' }, { 'Retry-After': '2' })
      }
      return jsonResponse(503, { error: 'Database API temporarily unavailable' })
    }
  }
}
