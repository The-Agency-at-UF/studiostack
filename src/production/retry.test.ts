// @vitest-environment node
import {expect,it,vi} from 'vitest'
import {pendingRequest,uploadBatch} from './retry'
import type {ProductionBrief} from '../types/production'

it('keeps a conversion key until the response is acknowledged',async()=>{
  const a=await pendingRequest('idea:1')
  expect((await pendingRequest('idea:1')).id).toBe(a.id)
  expect((await pendingRequest('idea:2')).id).not.toBe(a.id)
  a.done()
  expect((await pendingRequest('idea:1')).id).not.toBe(a.id)
})

it('reconciles a lost completion response and resumes a partial batch',async()=>{
  const files=['a','b'].map(n=>new File([n],n+'.pdf',{type:'application/pdf'}))
  const original={id:'brief',organizationId:'org',attachments:[]} as unknown as ProductionBrief
  const current=structuredClone(original)
  const client={
    get:async()=>current,
    attach:vi.fn(async(_brief:string,{id}:{id:string})=>({id,url:'',fields:{}})),
    complete:vi.fn(async(_brief:string,id:string)=>{
      current.attachments.push({id,status:'ready'} as ProductionBrief['attachments'][number])
      if(current.attachments.length===1)throw new Error('lost response')
      return current
    })
  }
  const retry=()=>uploadBatch(client,original,'actor',files,'reference',async()=>{})
  await expect(retry()).rejects.toThrow('lost response')
  expect((await retry()).attachments).toHaveLength(2)
  expect(client.attach).toHaveBeenCalledTimes(2)
  expect(client.complete).toHaveBeenCalledTimes(2)
})
