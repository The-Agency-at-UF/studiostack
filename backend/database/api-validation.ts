import { equipmentCategories, equipmentColors } from '../../src/types/database-api'
import type { CreateEquipment, UpdateEquipment, CreateReservation, CreatePhotoUpload, FeedbackKind } from '../../src/types/database-api'

export class ApiError extends Error {
  constructor(public readonly status: 400 | 401 | 403 | 404 | 409 | 503, message: string) { super(message) }
}
/** Generic client error for an expected constraint failure; other driver errors stay a redacted 503. */
export function constraintError(error: unknown): ApiError | undefined {
  const code = (error as { code?: unknown })?.code
  if (code === '23P01') return new ApiError(409, 'Equipment is already reserved for this time. Choose another time or item.')
  if (code === '40001' || code === '40P01') return new ApiError(409, 'Another update conflicted with this request. Refresh and retry.')
  if (code === '23505') return new ApiError(409, 'A record with these unique details already exists')
  if (code === '23503') return new ApiError(409, 'A related record changed or no longer exists')
  if (code === '23514' || code === '22P02') return new ApiError(400, 'Invalid request values')
  return undefined
}
/** JSON Lambda proxy response that is never cached or content-sniffed. */
export function jsonResponse(statusCode: number, body: unknown, headers: Record<string, string> = {}) {
  return { statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers }, body: JSON.stringify(body) }
}
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function uuid(value: unknown): string {
  if (typeof value !== 'string' || !uuidPattern.test(value)) throw new ApiError(400, 'A valid UUID is required')
  return value.toLowerCase()
}
export function object(value: unknown, allowed: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) {
    throw new ApiError(400, 'Invalid request fields')
  }
  return value as Record<string, unknown>
}
export function text(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max || [...value].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) throw new ApiError(400, 'Invalid text field')
  return value.trim()
}
function category(value: unknown): CreateEquipment['category'] {
  if (!equipmentCategories.includes(value as CreateEquipment['category'])) throw new ApiError(400, 'Invalid equipment category')
  return value as CreateEquipment['category']
}
function colorTag(value: unknown) {
  if (value === null) return null
  if (!equipmentColors.includes(value as typeof equipmentColors[number])) throw new ApiError(400, 'Choose a valid equipment color')
  return value as typeof equipmentColors[number]
}
export function componentList(value:unknown):string[]{
  if(!Array.isArray(value)||value.length>30)throw new ApiError(400,'Specify up to 30 kit components')
  const names=value.map(name=>text(name,60))
  if(new Set(names.map(name=>name.toUpperCase())).size!==names.length)
    throw new ApiError(400,'Give each kit unit a distinct name, such as Battery 1 and Battery 2')
  return names
}
export function createEquipment(value: unknown): CreateEquipment {
  const body = object(value, ['equipmentCode', 'name', 'category', 'photoId', 'colorTag','kitComponents'])
  const equipmentCode = text(body.equipmentCode, 128)
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(equipmentCode)) throw new ApiError(400, 'Invalid equipment code')
  return { ...(body.kitComponents!==undefined?{kitComponents:componentList(body.kitComponents)}:{}),...(body.colorTag !== undefined ? {colorTag: colorTag(body.colorTag)} : {}), equipmentCode:equipmentCode.toUpperCase(), name: text(body.name, 120), category: category(body.category), ...(body.photoId !== undefined ? { photoId: uuid(body.photoId) } : {}) }
}
export function expectedVersion(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 2147483647) throw new ApiError(400,'A valid expected version is required')
  return value
}
export function updateEquipment(value: unknown): UpdateEquipment {
  const body = object(value, ['version', 'name', 'category', 'status', 'photoId', 'colorTag','kitComponents'])
  if (!Object.keys(body).some(key=>key!=='version')) throw new ApiError(400, 'At least one field is required')
  if (body.status !== undefined && !['available', 'maintenance', 'retired'].includes(String(body.status))) throw new ApiError(400, 'Invalid equipment status')
  return {
    version: expectedVersion(body.version),
    ...(body.kitComponents!==undefined?{kitComponents:componentList(body.kitComponents)}:{}),...(body.colorTag !== undefined ? {colorTag: colorTag(body.colorTag)} : {}),
    ...(body.name !== undefined ? { name: text(body.name, 120) } : {}),
    ...(body.category !== undefined ? { category: category(body.category) } : {}),
    ...(body.status !== undefined ? { status: body.status as UpdateEquipment['status'] } : {}),
    ...(body.photoId !== undefined ? { photoId: body.photoId === null ? null : uuid(body.photoId) } : {}),
  }
}
export function createPhotoUpload(value: unknown): CreatePhotoUpload {
  const body = object(value, ['organizationId', 'contentType', 'size', 'requestId'])
  if (!['image/jpeg', 'image/webp'].includes(String(body.contentType)) || !Number.isSafeInteger(body.size) || Number(body.size) < 1 || Number(body.size) > 10 * 1024 * 1024) throw new ApiError(400, 'Use a processed JPEG or WebP between 1 byte and 10 MiB')
  return { organizationId: uuid(body.organizationId), contentType: body.contentType as CreatePhotoUpload['contentType'], size: Number(body.size), requestId: uuid(body.requestId) }
}
export function date(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new ApiError(400, 'Dates must be ISO timestamps with a timezone')
  }
  const [year, month, day, hour, minute, second] = [value.slice(0, 4), value.slice(5, 7), value.slice(8, 10), value.slice(11, 13), value.slice(14, 16), value.slice(17, 19)].map(Number)
  if (year < 1970 || month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate() || hour > 23 || minute > 59 || second > 59) throw new ApiError(400, 'Invalid calendar date')
  return new Date(value).toISOString()
}
export function createReservation(value: unknown, now?: number): CreateReservation {
  const body = object(value, ['clientAccountId','name', 'startsAt', 'endsAt', 'equipmentIds', 'requestId'])
  const startsAt = date(body.startsAt), endsAt = date(body.endsAt)
  if ((now !== undefined && Date.parse(startsAt) < now) || Date.parse(endsAt) <= Date.parse(startsAt) || Date.parse(endsAt) - Date.parse(startsAt) > 90 * 86400_000) {
    throw new ApiError(400, 'Reservations must start in the future and last at most 90 days')
  }
  if (!Array.isArray(body.equipmentIds) || body.equipmentIds.length < 1 || body.equipmentIds.length > 50) throw new ApiError(400, 'Select 1 to 50 equipment items')
  const equipmentIds = body.equipmentIds.map(uuid).sort()
  if (new Set(equipmentIds).size !== equipmentIds.length) throw new ApiError(400, 'Equipment IDs must be unique')
  return { ...(body.clientAccountId===undefined?{}:{clientAccountId:body.clientAccountId===null?null:uuid(body.clientAccountId)}),name: text(body.name, 120), startsAt, endsAt, equipmentIds, requestId: uuid(body.requestId) }
}
/** Bug reports and feature requests share one table; omitting the kind keeps older clients filing bugs. */
export function feedbackKind(value: unknown): FeedbackKind {
  if (value === undefined || value === 'bug' || value === 'feature') return value ?? 'bug'
  throw new ApiError(400, 'Invalid feedback kind')
}
export function pagination(params: Record<string, string | undefined> = {}, filters: string[] = []) {
  if (Object.keys(params).some(key => !['limit', 'after', ...filters].includes(key))) throw new ApiError(400, 'Invalid query parameters')
  if (params.limit !== undefined && !/^[1-9]\d{0,2}$/.test(params.limit)) throw new ApiError(400, 'Invalid page size')
  const limit = Number(params.limit ?? 50)
  if (limit > 100) throw new ApiError(400, 'Page size must be at most 100')
  return { limit, after: params.after === undefined ? null : uuid(params.after) }
}
