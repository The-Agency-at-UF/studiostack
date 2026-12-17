import { ApiError,object,text,uuid } from '../database/api-validation'
import type { ChangeMember,ChangeOrganization,InviteMember,VersionedRequest } from '../../src/types/accounts'
import { emailPattern } from '../../src/types/patterns'
import { checkInAreaProblem,normalizeCheckInArea,type CheckInArea } from '../../src/types/campus'
export function versioned(value:Record<string,unknown>):VersionedRequest {
  if(!Number.isSafeInteger(value.version)||Number(value.version)<1)throw new ApiError(400,'A positive record version is required')
  return {version:Number(value.version),requestId:uuid(value.requestId)}
}
function isInvitationRole(role:unknown):role is InviteMember['role'] {
  return role==='client_services'||role==='production'||role==='admin'
}
export function inviteMember(input:unknown):Required<InviteMember> {
  const v=object(input,['email','displayName','role','requestId']),email=text(v.email,254).toLowerCase()
  if(!emailPattern.test(email)||!isInvitationRole(v.role))throw new ApiError(400,'A valid email and invitation role are required')
  return {email,displayName:v.displayName===undefined?email.slice(0,120):text(v.displayName,120),role:v.role,requestId:uuid(v.requestId)}
}
export function changeMember(input:unknown):ChangeMember {
  const v=object(input,['role','status','version','requestId'])
  if((v.role!=='owner'&&!isInvitationRole(v.role))||!['active','suspended'].includes(String(v.status)))throw new ApiError(400,'Invalid member role or status')
  return {...versioned(v),role:v.role,status:v.status as ChangeMember['status']}
}
export function changeOrganization(input:unknown):ChangeOrganization {
  const v=object(input,['name','reservationDays','location','logoPhotoId','checkInArea','version','requestId'])
  if(!Number.isInteger(v.reservationDays)||Number(v.reservationDays)<1||Number(v.reservationDays)>90)throw new ApiError(400,'Reservation length must be between 1 and 90 days')
  // Location and logo are optional; leaving either out keeps the current one, and an empty location or null logo clears it.
  return {...versioned(v),name:text(v.name,120),reservationDays:Number(v.reservationDays),...(v.location===undefined?{}:{location:v.location===null||v.location===''?null:text(v.location,80)}),...(v.logoPhotoId===undefined?{}:{logoPhotoId:v.logoPhotoId===null?null:uuid(v.logoPhotoId)}),...(v.checkInArea===undefined?{}:{checkInArea:checkInArea(v.checkInArea)})}
}
function checkInArea(input:unknown):CheckInArea|null {
  if(input===null)return null
  const problem=checkInAreaProblem(input);if(problem)throw new ApiError(400,problem)
  return normalizeCheckInArea(input as CheckInArea)
}

// Older clients omit the role. They can only join with the lower-privilege role.
export function joinRole(value:unknown) {
  if(value===undefined)return 'production'
  if(value==='production'||value==='client_services')return value
  throw new ApiError(400,'Choose Production or Client Services')
}
