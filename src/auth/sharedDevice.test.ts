import {act,cleanup,renderHook} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {expireIdleSharedDevice,useSharedDevice} from './sharedDevice'
import {pauseHandoff,pausedHandoff} from '../equipment/pausedHandoff'

afterEach(()=>{cleanup();vi.useRealTimers()})
it('warns, allows a continuation, then locks a forgotten device',()=>{
  vi.useFakeTimers()
  const expire=vi.fn()
  const hook=renderHook(()=>useSharedDevice(true,true,expire,vi.fn()))
  act(()=>vi.advanceTimersByTime(120000))
  expect(hook.result.current).toBe(true)
  act(()=>window.dispatchEvent(new Event('pointerdown')))
  expect(hook.result.current).toBe(false)
  act(()=>vi.advanceTimersByTime(180001))
  expect(expire).toHaveBeenCalledOnce()
})
it('discards paused scans on an operator switch',()=>{
  vi.useFakeTimers()
  pauseHandoff({subject:'a',org:'org',id:'r',version:1,conditions:[],scanned:{item:'ABC'}})
  expect(pausedHandoff('a','org')?.scanned.item).toBe('ABC')
  expect(pausedHandoff('b','org')).toBeUndefined()
  expect(pausedHandoff('a','org')).toBeUndefined()
})
it('records activity so a reopened, long-idle shared device is signed out before restore',()=>{
  vi.useFakeTimers()
  const hook=renderHook(()=>useSharedDevice(true,true,vi.fn(),vi.fn()))
  act(()=>window.dispatchEvent(new Event('keydown')))
  const last=Number(localStorage.getItem('studiostack.shared-device.last-activity'))
  expect(last).toBe(Date.now())
  localStorage.setItem('studiostack.cognito.token','operator-a')
  expect(expireIdleSharedDevice(last+179999)).toBe(false)
  expect(localStorage.getItem('studiostack.cognito.token')).toBe('operator-a')
  expect(expireIdleSharedDevice(last+180001)).toBe(true)
  expect(localStorage.getItem('studiostack.cognito.token')).toBeNull()
  expect(localStorage.getItem('studiostack.shared-device.last-activity')).toBeNull()
  hook.unmount()
})
it('keeps no activity marker for normal pages, so ordinary sessions restore',()=>{
  localStorage.setItem('studiostack.shared-device.last-activity','1')
  const hook=renderHook(()=>useSharedDevice(true,false,vi.fn(),vi.fn()))
  hook.unmount()
  localStorage.setItem('studiostack.cognito.token','member')
  expect(expireIdleSharedDevice()).toBe(false)
  expect(localStorage.getItem('studiostack.cognito.token')).toBe('member')
})
