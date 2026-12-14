import {act,cleanup,renderHook} from '@testing-library/react'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {setCached} from '../../api/cache'
import {useOverdueReservations} from './useOverdueReservations'
const m=vi.hoisted(()=>{const reservations=vi.fn();return {reservations,context:{api:{reservations},organization:{id:'org'}}}})
vi.mock('./live',async()=>({...await vi.importActual('./live'),useLiveOrganization:()=>m.context}))
const overdue={id:'late',status:'confirmed',fulfillmentStatus:'checked_out',endsAt:'2026-01-01T00:00:00Z'}
beforeEach(()=>{vi.useFakeTimers();m.reservations.mockReset().mockResolvedValue({items:[overdue,{...overdue,id:'late-2'}],nextCursor:null})})
afterEach(()=>{cleanup();vi.useRealTimers()})

it('reuses a reservation list a page loaded this minute, then refreshes once it goes stale',async()=>{
  setCached('reservations:org',{bookings:[overdue]})
  const {result}=renderHook(()=>useOverdueReservations())
  expect(result.current).toBe(1)
  expect(m.reservations).not.toHaveBeenCalled()
  await act(async()=>{await vi.advanceTimersByTimeAsync(60_000)})
  expect(m.reservations).toHaveBeenCalledTimes(1)
  expect(result.current).toBe(2)
})

it('falls back to the dashboard snapshot and fetches when nothing fresh is cached',async()=>{
  setCached('dashboard:org:bookings',[overdue])
  const first=renderHook(()=>useOverdueReservations())
  expect(first.result.current).toBe(1);first.unmount()
  vi.setSystemTime(Date.now()+61_000)
  const second=renderHook(()=>useOverdueReservations())
  await act(async()=>{await vi.advanceTimersByTimeAsync(0)})
  expect(m.reservations).toHaveBeenCalledTimes(1)
  expect(second.result.current).toBe(2)
})
