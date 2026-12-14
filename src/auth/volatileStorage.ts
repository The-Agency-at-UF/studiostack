/** Cognito SDK state is namespaced per website; no app data is stored here. */
const prefix='studiostack.cognito.'
const values=new Map<string,string>()
// Shared-device builds keep tokens in tab storage, so closing the tab signs the operator out.
const store=()=>process.env.NEXT_PUBLIC_SHARED_DEVICE==='true'?globalThis.sessionStorage:globalThis.localStorage
export const volatileAuthStorage={
 async getItem(key:string){try{const storage=store();return storage?storage.getItem(prefix+key):values.get(key)??null}catch{return values.get(key)??null}},
 async setItem(key:string,value:string){values.set(key,value);try{store()?.setItem(prefix+key,value)}catch{/* In-memory fallback */}},
 async removeItem(key:string){values.delete(key);try{store()?.removeItem(prefix+key)}catch{/* In-memory fallback */}},
 async clear(){clearVolatileAuthState()},
}
export function clearVolatileAuthState(){
 values.clear()
 for(const name of ['localStorage','sessionStorage'] as const)try{const storage=globalThis[name];for(let i=storage.length-1;i>=0;i--){const key=storage.key(i);if(key?.startsWith(prefix))storage.removeItem(key)}}catch{/* Storage unavailable */}
 if(typeof sessionStorage!=='undefined')for(const key of ['username','challengeName','signInSession','expiry'])sessionStorage.removeItem(`CognitoSignInState.${key}`)
}
