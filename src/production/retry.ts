import type {ProductionClient} from '../api/production'
import type {AttachmentCategory,ProductionBrief} from '../types/production'

const pending = new Map<string,string>()
async function digest(data:ArrayBuffer) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256',data))
  return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')
}

// Store opaque identifiers only. A failed or ambiguous request keeps its ID
// through navigation/reload in this tab. An acknowledged new intent gets a new ID.
export async function pendingRequest(scope:string) {
  const key='production-pending:'+await digest(new TextEncoder().encode(scope).buffer)
  let id=pending.get(key)
  try { id ??= sessionStorage.getItem(key) ?? undefined } catch { /* private mode */ }
  const retry=Boolean(id)
  id ??= crypto.randomUUID()
  pending.set(key,id)
  try { sessionStorage.setItem(key,id) } catch { /* retain in memory */ }
  return {id,retry,done:()=>{
    pending.delete(key)
    try {sessionStorage.removeItem(key)} catch { /* private mode */ }
  }}
}

export async function uploadBatch(
  client:Pick<ProductionClient,'get'|'attach'|'complete'>, brief:ProductionBrief, actor:string,
  files:File[], category:AttachmentCategory,
  transfer:(file:File,id:string,upload:Awaited<ReturnType<ProductionClient['attach']>>)=>Promise<void>
) {
  const entries=[]
  const occurrences=new Map<string,number>()
  for(const file of files){
    const key=JSON.stringify([brief.organizationId,actor,brief.id,category,file.name,file.type,await digest(await file.arrayBuffer())])
    const index=occurrences.get(key)??0
    occurrences.set(key,index+1)
    entries.push({file,request:await pendingRequest(key+':'+index)})
  }
  let current=entries.some(e=>e.request.retry)?await client.get(brief.id):brief
  const existing=new Map(current.attachments.map(a=>[a.id,a]))
  if(existing.size+entries.filter(e=>!existing.has(e.request.id)).length>20)throw new Error('A brief supports up to 20 attachments.')
  for(const {file,request:{id}} of entries){
    if(existing.get(id)?.status==='ready')continue
    const upload=await client.attach(brief.id,{id,name:file.name,contentType:file.type,size:file.size,category})
    await transfer(file,id,upload)
    current=await client.complete(brief.id,id)
  }
  for(const {request} of entries)request.done()
  return current
}
