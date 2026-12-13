import {act,cleanup,renderHook} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {useSharedDevice} from './sharedDevice'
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
