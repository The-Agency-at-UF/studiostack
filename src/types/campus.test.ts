// @vitest-environment node
import {describe,expect,it} from 'vitest'
import {agencyCheckInArea,checkInAreaProblem,checkInProximity,checkInProximityMessage,distanceMeters,formatDistance,maxAccuracyMeters,normalizeCheckInArea} from './campus'
const at=(latitude:number,longitude:number,accuracy=20)=>({latitude,longitude,accuracy})
const studio={label:'Studio B',latitude:40.7128,longitude:-74.006,radiusMeters:150}
describe('Check-in proximity',()=>{
 it('measures great-circle distance in meters',()=>{expect(distanceMeters(agencyCheckInArea,agencyCheckInArea)).toBe(0);expect(distanceMeters(at(29.6481,-82.3479),at(29.6571,-82.3479))).toBeCloseTo(1001,-1)})
 it('allows devices at The Agency and elsewhere on main campus',()=>{expect(checkInProximity(agencyCheckInArea,at(agencyCheckInArea.latitude,agencyCheckInArea.longitude))).toEqual({allowed:true,distanceMeters:0});expect(checkInProximity(agencyCheckInArea,at(29.6436,-82.3549)).allowed).toBe(true)})
 it('refuses devices outside the area with the distance',()=>{const result=checkInProximity(agencyCheckInArea,at(29.6516,-82.3248));expect(result).toMatchObject({allowed:false,reason:'too_far'});if(!result.allowed)expect(checkInProximityMessage(agencyCheckInArea,result)).toBe('Equipment can only be checked out or returned within 1.0 miles of Weimer Hall. You appear to be 1.4 miles away.')})
 it('uses any organization’s own area',()=>{expect(checkInProximity(studio,at(40.7135,-74.006)).allowed).toBe(true);const far=checkInProximity(studio,at(40.716,-74.006));expect(far).toMatchObject({allowed:false,reason:'too_far'});if(!far.allowed)expect(checkInProximityMessage(studio,far)).toMatch(/^Equipment can only be checked out or returned within 150 m of Studio B\. You appear to be 3\d\d m away\.$/)})
 it('refuses fixes too imprecise to place the device in the area',()=>{const result=checkInProximity(agencyCheckInArea,at(agencyCheckInArea.latitude,agencyCheckInArea.longitude,5000));expect(result).toMatchObject({allowed:false,reason:'imprecise'});if(!result.allowed)expect(checkInProximityMessage(agencyCheckInArea,result)).toContain('precise location')})
 it('needs a tighter fix for small areas, down to 100 m',()=>{expect(maxAccuracyMeters(agencyCheckInArea)).toBe(1000);expect(maxAccuracyMeters(studio)).toBe(150);expect(maxAccuracyMeters({...studio,radiusMeters:50})).toBe(100);expect(checkInProximity(studio,at(studio.latitude,studio.longitude,400))).toMatchObject({allowed:false,reason:'imprecise'})})
 it('formats short distances in meters and long ones in miles',()=>{expect(formatDistance(999.4)).toBe('999 m');expect(formatDistance(1609.34)).toBe('1.0 miles')})
})
describe('Check-in area validation',()=>{
 it('accepts a complete area and normalizes it',()=>{expect(checkInAreaProblem(studio)).toBeNull();expect(normalizeCheckInArea({...studio,label:'  Studio B ',latitude:40.712812345678})).toEqual({...studio,latitude:40.7128123})})
 it.each([
  [null,'Choose a check-in area'],[{...studio,extra:1},'Choose a check-in area'],[{...studio,label:' '},'Name the check-in area in up to 80 characters'],[{...studio,label:'x'.repeat(81)},'Name the check-in area in up to 80 characters'],
  [{...studio,latitude:91},'Place the check-in area on the map'],[{...studio,longitude:Number.NaN},'Place the check-in area on the map'],[{...studio,radiusMeters:49},/50 to 20,000 meters/],[{...studio,radiusMeters:100.5},/whole number/],
 ])('refuses %j',(area,message)=>{const problem=checkInAreaProblem(area);if(typeof message==='string')expect(problem).toBe(message);else expect(problem).toMatch(message)})
})
