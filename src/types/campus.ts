export interface DeviceLocation {latitude:number;longitude:number;accuracy:number}
/** Where an organization's members may check equipment out and return it: within `radiusMeters` of the point. `label` names the place for members, e.g. "Weimer Hall". */
export interface CheckInArea {label:string;latitude:number;longitude:number;radiusMeters:number}
export const checkInRadiusLimits={min:50,max:20000} as const
/** Why an area can't be saved, or null when it can. Shared by the API, the preview workspace and the settings form. */
export function checkInAreaProblem(area:unknown):string|null{
  if(!area||typeof area!=='object'||Array.isArray(area))return 'Choose a check-in area'
  const v=area as Record<string,unknown>,finite=(n:unknown,min:number,max:number)=>typeof n==='number'&&Number.isFinite(n)&&n>=min&&n<=max
  if(Object.keys(v).some(key=>!['label','latitude','longitude','radiusMeters'].includes(key)))return 'Choose a check-in area'
  if(typeof v.label!=='string'||!v.label.trim()||v.label.trim().length>80||[...v.label].some(ch=>ch.charCodeAt(0)<32||ch.charCodeAt(0)===127))return 'Name the check-in area in up to 80 characters'
  if(!finite(v.latitude,-90,90)||!finite(v.longitude,-180,180))return 'Place the check-in area on the map'
  if(!Number.isInteger(v.radiusMeters)||!finite(v.radiusMeters,checkInRadiusLimits.min,checkInRadiusLimits.max))return `The check-in radius must be a whole number from ${checkInRadiusLimits.min.toLocaleString('en-US')} to ${checkInRadiusLimits.max.toLocaleString('en-US')} meters`
  return null
}
/** A valid area with a trimmed label and coordinates rounded to about 1 cm. */
export function normalizeCheckInArea(area:CheckInArea):CheckInArea{const round=(n:number)=>Math.round(n*1e7)/1e7;return {label:area.label.trim(),latitude:round(area.latitude),longitude:round(area.longitude),radiusMeters:area.radiusMeters}}
/** The Agency at UF's area: 1000 Weimer Hall, 1885 Stadium Rd, Gainesville, FL 32611 (OpenStreetMap way 150858520). The radius covers the core of main campus. Migration 041 stores it on the organization; the preview workspace uses it too. */
export const agencyCheckInArea:CheckInArea={label:'Weimer Hall',latitude:29.6478,longitude:-82.3473,radiusMeters:1600}
/** A fix less precise than this can't place a device inside the area. Small areas need a tighter fix, but never tighter than phones reliably give indoors. */
export function maxAccuracyMeters(area:CheckInArea){return Math.min(1000,Math.max(area.radiusMeters,100))}
export function distanceMeters(a:{latitude:number;longitude:number},b:{latitude:number;longitude:number}){const rad=(d:number)=>d*Math.PI/180,dLat=rad(b.latitude-a.latitude),dLng=rad(b.longitude-a.longitude),h=Math.sin(dLat/2)**2+Math.cos(rad(a.latitude))*Math.cos(rad(b.latitude))*Math.sin(dLng/2)**2;return 2*6371000*Math.asin(Math.min(1,Math.sqrt(h)))}
export type CheckInProximity={allowed:true;distanceMeters:number}|{allowed:false;distanceMeters:number;reason:'imprecise'|'too_far'}
export function checkInProximity(area:CheckInArea,location:DeviceLocation):CheckInProximity{const distance=Math.round(distanceMeters(location,area));if(location.accuracy>maxAccuracyMeters(area))return {allowed:false,distanceMeters:distance,reason:'imprecise'};return distance<=area.radiusMeters?{allowed:true,distanceMeters:distance}:{allowed:false,distanceMeters:distance,reason:'too_far'}}
/** "800 m" below a kilometer, otherwise miles to one decimal. */
export function formatDistance(meters:number){return meters<1000?`${Math.round(meters)} m`:`${(meters/1609.34).toFixed(1)} miles`}
export function checkInProximityMessage(area:CheckInArea,result:Exclude<CheckInProximity,{allowed:true}>){return result.reason==='imprecise'?`Your location is too imprecise to confirm you are near ${area.label}. Turn on precise location and try again.`:`Equipment can only be checked out or returned within ${formatDistance(area.radiusMeters)} of ${area.label}. You appear to be ${formatDistance(result.distanceMeters)} away.`}
