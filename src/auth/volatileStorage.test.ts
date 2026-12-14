import {afterEach,expect,it,vi} from 'vitest'
import {clearVolatileAuthState,volatileAuthStorage} from './volatileStorage'

afterEach(()=>{vi.unstubAllEnvs();localStorage.clear();sessionStorage.clear();clearVolatileAuthState()})
it('keeps normal sessions in persistent storage so they restore in a new tab',async()=>{
  await volatileAuthStorage.setItem('idToken','member')
  expect(localStorage.getItem('studiostack.cognito.idToken')).toBe('member')
  expect(sessionStorage.length).toBe(0)
})
it('keeps shared-device tokens in tab storage, so closing the tab leaves nothing behind',async()=>{
  vi.stubEnv('NEXT_PUBLIC_SHARED_DEVICE','true')
  await volatileAuthStorage.setItem('idToken','operator')
  expect(await volatileAuthStorage.getItem('idToken')).toBe('operator')
  expect(localStorage.length).toBe(0)
  sessionStorage.clear() // the browser drops tab storage when the tab closes
  expect(await volatileAuthStorage.getItem('idToken')).toBeNull()
})
it('clears tokens from both storages',async()=>{
  localStorage.setItem('studiostack.cognito.a','1');sessionStorage.setItem('studiostack.cognito.b','2')
  clearVolatileAuthState()
  expect(localStorage.getItem('studiostack.cognito.a')).toBeNull()
  expect(sessionStorage.getItem('studiostack.cognito.b')).toBeNull()
})
